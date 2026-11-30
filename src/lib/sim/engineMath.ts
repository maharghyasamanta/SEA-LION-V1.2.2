import {
  ATMOSPHERIC_PRESSURE_KPA,
  LASER_SPACING_MM,
  SEABED_GUARD_CLEARANCE_M,
  SeverityLevel,
  SeverityThresholds,
  classifySeverity,
  computeDepthFromPressureKpa,
  computePressureKpaFromDepth,
  computeScaleMmPerPx,
  computeThrusterPwm,
} from '../crackAnalysis';
import {
  CorePartId,
  DemoBeatKeyframe,
  LaserCalibrationResult,
  RovPhysicsPose,
  SceneConfig,
  SceneInspectableId,
  ScenePartDetails,
  SceneTarget,
} from './engineTypes';

export const GUIDED_DEMO_DURATION_SEC = 90;

export interface SolidSurfaceProbe {
  hasSurface: boolean;
  surfaceXM: number;
  standoffM: number;
}

export interface StepPhysicsOptions {
  inputX: number; // -1..1
  inputY: number; // -1..1
  dtSec: number;
  config: SceneConfig;
  currentPushX?: number; // signed lateral push in normalized X/s
  dragCoeff?: number;
  snagged?: boolean;
  altitudeGuardEnabled?: boolean;
  minAltitudeClearanceM?: number;
  positiveBuoyancyTrim?: boolean;
  seabedDepthAtX?: (xM: number) => number;
  solidSurfaceAtDepth?: (depthM: number) => SolidSurfaceProbe;
  obstacleRects?: readonly { minXM: number; maxXM: number; minDepthM: number; maxDepthM: number }[];
}

/**
 * Smooth velocity + water drag integration with water-column clamping,
 * GPIO18 sonar seabed altitude guard, slight positive buoyancy trim,
 * solid-surface minimum standoff enforcement, and optional obstacle rejection.
 */
export function stepVelocityPhysics(
  pose: RovPhysicsPose,
  opts: StepPhysicsOptions,
): RovPhysicsPose {
  const {
    inputX,
    inputY,
    dtSec,
    config,
    currentPushX = 0,
    dragCoeff = 5.4,
    snagged = false,
    altitudeGuardEnabled = true,
    minAltitudeClearanceM = SEABED_GUARD_CLEARANCE_M,
    positiveBuoyancyTrim = true,
    seabedDepthAtX,
    solidSurfaceAtDepth,
    obstacleRects = [],
  } = opts;

  const dt = Math.min(0.1, Math.max(0.001, dtSec));
  const depthSpan = Math.max(1, config.depthRangeM[1] - config.depthRangeM[0]);

  // If tether is snagged, only reverse/upward escape inputs gently pull free
  const effInputX = snagged ? Math.min(0, inputX) * 0.45 : inputX;
  const effInputY = snagged ? Math.min(0, inputY) * 0.45 : inputY;

  const localFloorDepth = seabedDepthAtX ? seabedDepthAtX(pose.xM) : config.depthRangeM[1];
  const minSafeDepth = Math.max(config.bounds.minDepthM, localFloorDepth - minAltitudeClearanceM);
  const currentAltM = Math.max(0, localFloorDepth - pose.depthM);

  // Firmware auto-altitude guard (GPIO18): block downward dive below min clearance
  let guardedInputY = effInputY;
  let recoveryAccelY = 0;
  if (altitudeGuardEnabled) {
    if (currentAltM < minAltitudeClearanceM - 0.01) {
      guardedInputY = Math.min(0, effInputY);
      recoveryAccelY = -(depthSpan * 0.36);
    } else if (currentAltM <= minAltitudeClearanceM + 0.02 && effInputY > 0) {
      guardedInputY = 0;
    }
  }

  // Slight positive buoyancy trim: when vertical input is idle, ROV drifts very slowly upward
  const buoyancyAccelY =
    positiveBuoyancyTrim && Math.abs(effInputY) < 0.01 && recoveryAccelY === 0
      ? -Math.min(0.32, depthSpan * 0.03)
      : 0;

  const accelX = effInputX * 1.45 + currentPushX;
  const accelY = guardedInputY * (depthSpan * 0.68) + recoveryAccelY + buoyancyAccelY;

  const damping = Math.exp(-dragCoeff * dt);
  let nextVx = pose.vx * damping + accelX * dt;
  let nextVy = pose.vy * damping + accelY * dt;

  // Snap near-zero residual drift cleanly
  if (Math.abs(effInputX) < 0.01 && Math.abs(currentPushX) < 0.005 && Math.abs(nextVx) < 0.004) {
    nextVx = 0;
  }
  if (Math.abs(guardedInputY) < 0.01 && recoveryAccelY === 0 && !positiveBuoyancyTrim && Math.abs(nextVy) < 0.004) {
    nextVy = 0;
  }

  let nextXM = pose.xM + nextVx * dt;
  let nextDepthM = pose.depthM + nextVy * dt;

  // Clamp to water column bounds
  if (nextXM < config.bounds.minXM) {
    nextXM = config.bounds.minXM;
    nextVx = Math.max(0, nextVx);
  }
  if (nextXM > config.bounds.maxXM) {
    nextXM = config.bounds.maxXM;
    nextVx = Math.min(0, nextVx);
  }
  if (nextDepthM < config.bounds.minDepthM) {
    nextDepthM = config.bounds.minDepthM;
    nextVy = Math.max(0, nextVy);
  }

  const nextFloorDepth = seabedDepthAtX ? seabedDepthAtX(nextXM) : config.depthRangeM[1];
  const maxAllowedDepth = altitudeGuardEnabled
    ? Math.min(config.bounds.maxDepthM, Math.max(config.bounds.minDepthM, nextFloorDepth - minAltitudeClearanceM))
    : Math.min(config.bounds.maxDepthM, nextFloorDepth - 0.02);

  if (nextDepthM > maxAllowedDepth) {
    nextDepthM = maxAllowedDepth;
    nextVy = Math.min(0, nextVy);
  }

  // Enforce minimum standoff from solid vertical target surface
  if (solidSurfaceAtDepth) {
    const probe = solidSurfaceAtDepth(nextDepthM);
    if (probe.hasSurface) {
      const maxAllowedX = probe.surfaceXM - config.bounds.minStandoffM;
      if (nextXM > maxAllowedX) {
        nextXM = maxAllowedX;
        nextVx = Math.min(0, nextVx);
      }
    }
  }

  // Push out of solid obstacle rectangles (e.g. jacket braces or berth piles)
  for (const rect of obstacleRects) {
    if (
      nextXM >= rect.minXM &&
      nextXM <= rect.maxXM &&
      nextDepthM >= rect.minDepthM &&
      nextDepthM <= rect.maxDepthM
    ) {
      const dLeft = Math.abs(nextXM - rect.minXM);
      const dRight = Math.abs(rect.maxXM - nextXM);
      const dTop = Math.abs(nextDepthM - rect.minDepthM);
      const dBottom = Math.abs(rect.maxDepthM - nextDepthM);
      const m = Math.min(dLeft, dRight, dTop, dBottom);
      if (m === dLeft) {
        nextXM = rect.minXM - 0.006;
        nextVx = Math.min(0, nextVx);
      } else if (m === dRight) {
        nextXM = rect.maxXM + 0.006;
        nextVx = Math.max(0, nextVx);
      } else if (m === dTop) {
        nextDepthM = rect.minDepthM - 0.015;
        nextVy = Math.min(0, nextVy);
      } else {
        nextDepthM = rect.maxDepthM + 0.015;
        nextVy = Math.max(0, nextVy);
      }
    }
  }

  const finalAltitudeM = Math.max(0, (seabedDepthAtX ? seabedDepthAtX(nextXM) : config.depthRangeM[1]) - nextDepthM);

  return {
    ...pose,
    xM: Number(nextXM.toFixed(4)),
    depthM: Number(nextDepthM.toFixed(4)),
    vx: Number(nextVx.toFixed(4)),
    vy: Number(nextVy.toFixed(4)),
    altitudeM: Number(finalAltitudeM.toFixed(2)),
  };
}

/**
 * Computes twin 50 mm laser calibration metrics ONLY when both laser dots land
 * cleanly on a solid surface within optical standoff bounds. Otherwise returns Uncalibrated.
 */
export function computeLaserCalibration(
  standoffM: number,
  surfaceHit: boolean,
  config: SceneConfig,
): LaserCalibrationResult {
  const { minLaserStandoffM, maxLaserStandoffM, nominalPixelSpanAtQuarterM } = config.sensorModel;
  const clampedStandoff = Math.max(0.02, standoffM);

  if (!surfaceHit || clampedStandoff < minLaserStandoffM || clampedStandoff > maxLaserStandoffM) {
    return {
      onSurface: false,
      dotDistancePx: null,
      scaleMmPerPx: null,
      standoffM: Number(clampedStandoff.toFixed(2)),
      statusLabel: !surfaceHit
        ? 'Uncalibrated (lasers not on target surface)'
        : clampedStandoff > maxLaserStandoffM
          ? 'Uncalibrated (move closer to target)'
          : 'Uncalibrated (too close for dual-dot spread)',
    };
  }

  const rawPx = (0.25 / Math.max(0.06, clampedStandoff)) * nominalPixelSpanAtQuarterM;
  const dotDistancePx = Math.round(Math.min(420, Math.max(70, rawPx)));
  const scaleMmPerPx = Number(computeScaleMmPerPx(dotDistancePx).toFixed(3));

  return {
    onSurface: true,
    dotDistancePx,
    scaleMmPerPx,
    standoffM: Number(clampedStandoff.toFixed(2)),
    statusLabel: `${scaleMmPerPx.toFixed(3)} mm/px (${dotDistancePx} px)`,
  };
}

/**
 * Generates a quadratic Bezier umbilical tether path whose control point sags
 * dynamically with cable slack/depth and gently sways with time.
 */
export function computeQuadraticTetherPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  depthRatio: number,
  timeSec: number,
  snagged = false,
  reducedMotion = false,
): { path: string; midX: number; midY: number; tensionPct: number } {
  const midBaseX = (startX + endX) * 0.5;
  const dx = Math.abs(endX - startX);
  const sagFactor = snagged ? 18 : 42 + depthRatio * 95 + Math.max(0, 220 - dx) * 0.16;
  const swayX = reducedMotion || snagged ? 0 : Math.sin(timeSec * 1.4) * (5 + depthRatio * 6);
  const swayY = reducedMotion || snagged ? 0 : Math.cos(timeSec * 1.1) * 4;

  const ctrlX = Math.max(40, Math.min(860, midBaseX - 36 + swayX));
  const ctrlY = Math.min(505, Math.max(startY + 24, (startY + endY) * 0.5 + sagFactor + swayY));

  // Quadratic midpoint at t = 0.5: 0.25*P0 + 0.5*C + 0.25*P1
  const midX = 0.25 * startX + 0.5 * ctrlX + 0.25 * endX;
  const midY = 0.25 * startY + 0.5 * ctrlY + 0.25 * endY;

  const distPx = Math.hypot(endX - startX, endY - startY);
  const tensionPct = snagged
    ? 92
    : Math.min(82, Math.round(18 + (distPx / 720) * 44 + depthRatio * 18));

  return {
    path: `M ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`,
    midX,
    midY,
    tensionPct,
  };
}

/**
 * Classifies crack/defect width against thresholds or preserves explicit scene severity.
 */
export function evaluateTargetSeverity(
  target: SceneTarget,
  thresholds: SeverityThresholds,
): SeverityLevel {
  if (target.sizeMm !== undefined && target.targetClass === 'Crack') {
    return classifySeverity(target.sizeMm, thresholds);
  }
  return target.severity;
}

/**
 * Finds the nearest inspectable target within laser alignment range.
 */
export function findAlignedSceneTarget(
  pose: RovPhysicsPose,
  config: SceneConfig,
  laserResult: LaserCalibrationResult,
): SceneTarget | null {
  if (!laserResult.onSurface) return null;
  const depthTol = config.sensorModel.verticalMatchToleranceM;
  const maxHorizDelta = 0.34;

  let best: SceneTarget | null = null;
  let bestScore = Infinity;

  for (const t of config.targets) {
    const dx = Math.abs(t.xM - pose.xM);
    const dy = Math.abs(t.depthM - pose.depthM);
    if (dx <= maxHorizDelta && dy <= depthTol) {
      const score = dy / Math.max(0.01, depthTol) + dx;
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }
  }
  return best;
}

/**
 * Computes SIMULATED acoustic hiss score (0-100) from proximity to leaking targets
 * or noisy mechanical zones (prop-wash, debris flutter).
 */
export function computeSceneAcousticScore(
  pose: RovPhysicsPose,
  config: SceneConfig,
): { score: number; status: 'Ambient' | 'Elevated Hiss' | 'Active Leak Detected'; sourceId: string | null } {
  const depthSpan = Math.max(1, config.depthRangeM[1] - config.depthRangeM[0]);
  const leakTargets = config.targets.filter((t) => t.hasLeak);

  let maxScore = 8;
  let sourceId: string | null = null;

  for (const t of leakTargets) {
    const dx = (t.xM - pose.xM) * 1.1;
    const dy = (t.depthM - pose.depthM) / Math.max(1, depthSpan * 0.25);
    const d = Math.hypot(dx, dy);
    const s = Math.round(8 + 86 * Math.exp(-(d * d) / 0.14));
    if (s > maxScore) {
      maxScore = s;
      sourceId = t.code;
    }
  }

  const clamped = Math.min(100, Math.max(0, maxScore));
  const status =
    clamped >= 62
      ? 'Active Leak Detected'
      : clamped >= 26
        ? 'Elevated Hiss'
        : 'Ambient';

  return { score: clamped, status, sourceId };
}

export interface SceneGuidedDemoFrame {
  elapsedSec: number;
  progressPct: number;
  stage: DemoBeatKeyframe['stage'];
  caption: string;
  xM: number;
  depthM: number;
  headingDeg: number;
  highlightTargetId: string | null;
  completed: boolean;
}

function smoothstep(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

export function evaluateSceneGuidedDemo(
  beats: readonly DemoBeatKeyframe[],
  elapsedSec: number,
  durationSec = GUIDED_DEMO_DURATION_SEC,
): SceneGuidedDemoFrame {
  const clamped = Math.min(durationSec, Math.max(0, elapsedSec));
  if (beats.length === 0) {
    return {
      elapsedSec: clamped,
      progressPct: 100,
      stage: 'Return',
      caption: 'Simulation ready.',
      xM: 0.4,
      depthM: 0.5,
      headingDeg: 0,
      highlightTargetId: null,
      completed: true,
    };
  }

  let prev = beats[0];
  let next = beats[beats.length - 1];

  for (let i = 0; i < beats.length - 1; i++) {
    if (clamped >= beats[i].timeSec && clamped <= beats[i + 1].timeSec) {
      prev = beats[i];
      next = beats[i + 1];
      break;
    }
  }

  const span = next.timeSec - prev.timeSec;
  const rawT = span > 0 ? (clamped - prev.timeSec) / span : 1;
  const eased = smoothstep(rawT);
  const active = rawT >= 0.8 ? next : prev;

  return {
    elapsedSec: clamped,
    progressPct: Number(((clamped / durationSec) * 100).toFixed(1)),
    stage: active.stage,
    caption: active.caption,
    xM: Number((prev.xM + (next.xM - prev.xM) * eased).toFixed(4)),
    depthM: Number((prev.depthM + (next.depthM - prev.depthM) * eased).toFixed(4)),
    headingDeg: Number(
      ((prev.headingDeg ?? 0) + ((next.headingDeg ?? 0) - (prev.headingDeg ?? 0)) * eased).toFixed(1),
    ),
    highlightTargetId: active.highlightTargetId,
    completed: clamped >= durationSec,
  };
}

export function buildScenePartDetails(
  partId: SceneInspectableId,
  config: SceneConfig,
  pose: RovPhysicsPose,
  laser: LaserCalibrationResult,
  inputVec: { vx: number; vy: number },
  tetherTensionPct: number,
  snagged = false,
  altitudeGuardEnabled = true,
): ScenePartDetails {
  const acoustic = computeSceneAcousticScore(pose, config);
  const pressureKpa = computePressureKpaFromDepth(pose.depthM, ATMOSPHERIC_PRESSURE_KPA);
  const computedDepth = computeDepthFromPressureKpa(pressureKpa, ATMOSPHERIC_PRESSURE_KPA);
  const pwm = computeThrusterPwm(inputVec, Math.abs(pose.vx) > 0.02 || Math.abs(pose.vy) > 0.02);

  if (partId === 'camera') {
    return {
      id: partId,
      name: 'Epoxy-Sealed USB Endoscope Camera',
      whatItIs: 'Front-mounted waterproof USB 2.0 camera protected above bottom PVC skid runners (no acrylic dome).',
      howItWorks: 'Streams raw inspection frames up the umbilical tether for dark-ridge visual candidate screening.',
      status: laser.onSurface ? 'Active' : 'Idle',
      readings: [
        { label: 'Resolution', value: '1920 × 1080 px' },
        { label: 'Standoff (SIM)', value: `${laser.standoffM.toFixed(2)} m` },
        { label: 'Laser Dots Visible', value: laser.onSurface ? 'Yes (on target)' : 'No (Uncalibrated)' },
      ],
      awsService: 'Amazon S3 (raw frame) → AWS Lambda (Pillow + NumPy CV)',
      honestyNote: 'Candidates require certified structural or marine engineer review.',
    };
  }

  if (partId === 'lasers') {
    return {
      id: partId,
      name: 'Twin 50 mm Calibration Lasers',
      whatItIs: 'Two parallel green laser diodes potted in epoxy-sealed plastic pen barrels.',
      howItWorks: `Projects two dots ${LASER_SPACING_MM} mm apart (verify spacing with calipers) to derive mm/px scale = 50 / dot_distance_px.`,
      status: laser.onSurface ? 'Active' : 'Idle',
      readings: [
        { label: 'Design Spacing', value: `${LASER_SPACING_MM} mm (caliper verify)` },
        {
          label: 'Dot Distance (SIM)',
          value: laser.dotDistancePx !== null ? `${laser.dotDistancePx} px` : 'Off target',
        },
        {
          label: 'Scale (SIM)',
          value: laser.scaleMmPerPx !== null ? `${laser.scaleMmPerPx.toFixed(3)} mm/px` : 'Uncalibrated',
        },
      ],
      awsService: 'AWS Lambda (dual green-dot separation check)',
      honestyNote: 'Millimeter sizing is shown ONLY when both dots land on the target surface.',
    };
  }

  if (partId === 'piezo') {
    return {
      id: partId,
      name: 'Piezo Hydrophone Sensor (ADC1)',
      whatItIs: 'Submersible piezoelectric disc cradled above the bottom PVC skid runners.',
      howItWorks: 'Samples high-frequency seepage hiss or flow vibration along the inspected surface.',
      status:
        acoustic.status === 'Active Leak Detected'
          ? 'Alert'
          : acoustic.status === 'Elevated Hiss'
            ? 'Active'
            : 'Idle',
      readings: [
        { label: 'Acoustic Score (SIM)', value: `${acoustic.score}%` },
        { label: 'Signal State', value: acoustic.status },
        { label: 'Nearest Source', value: acoustic.sourceId ?? 'None isolated' },
      ],
      awsService: 'AWS IoT Core → Amazon DynamoDB (planned hardware telemetry)',
      honestyNote: 'All acoustic percentages here are SIMULATED.',
    };
  }

  if (partId === 'pressure') {
    return {
      id: partId,
      name: 'Pressure / Depth Sensor (GPIO35)',
      whatItIs: 'Hydrostatic pressure transducer measuring depth below the water surface ((P − P₀)/(997 × 9.81)).',
      howItWorks: 'Tracks surface-zeroed depth; cannot see sloping seabeds or rocks alone (use flat-tank floor fallback only if depth is fixed).',
      status: pose.depthM >= config.bounds.maxDepthM * 0.9 ? 'Alert' : 'Active',
      readings: [
        { label: 'Pressure P (SIM)', value: `${pressureKpa.toFixed(2)} kPa` },
        { label: 'Depth (SIM)', value: `${computedDepth.toFixed(2)} m` },
        { label: 'Scene Range', value: `${config.depthRangeM[0]}–${config.depthRangeM[1]} m` },
      ],
      awsService: 'AWS IoT Core → Amazon DynamoDB',
      honestyNote: config.conceptScaleBadge ?? 'Depth readings in this scene are SIMULATED.',
    };
  }

  if (partId === 'altimeter') {
    const lowClearance = pose.altitudeM <= SEABED_GUARD_CLEARANCE_M + 0.02;
    return {
      id: partId,
      name: 'Downward Underwater Sonar Altimeter',
      whatItIs: 'Single-beam underwater echosounder (UART/I²C/analog) calibrated for ~1480 m/s sound speed in water.',
      howItWorks: 'Feeds the ESP32 GPIO18 auto-altitude guard to block downward dive below 0.35 m clearance even in turbid silt (unlike IR/optical VL53L0X or uncalibrated air HC-SR04).',
      status: pose.altitudeM < SEABED_GUARD_CLEARANCE_M - 0.01 || (altitudeGuardEnabled && lowClearance) ? 'Alert' : 'Active',
      readings: [
        { label: 'Seabed Altitude (SIM)', value: `${pose.altitudeM.toFixed(2)} m` },
        {
          label: 'GPIO18 Auto-Guard',
          value: altitudeGuardEnabled
            ? lowClearance
              ? 'ENGAGED (Min 0.35 m)'
              : 'Armed (Min 0.35 m)'
            : 'Bypassed (OFF)',
        },
        { label: 'Speed of Sound', value: '~1480 m/s water' },
      ],
      awsService: 'AWS IoT Core → Amazon DynamoDB (seabed clearance telemetry)',
      honestyNote: 'Altitude guard threshold & seabed profile shown here are SIMULATED.',
    };
  }

  if (partId === 'thrusters') {
    const moving = Math.abs(pose.vx) > 0.02 || Math.abs(pose.vy) > 0.02;
    const guardBlocking = altitudeGuardEnabled && pose.altitudeM <= SEABED_GUARD_CLEARANCE_M + 0.01 && inputVec.vy > 0;
    return {
      id: partId,
      name: '3-Thruster Array (Upper-Rail T3 + Skids)',
      whatItIs: 'High-mounted vertical thruster (GPIO18) on the upper PVC rail plus twin horizontal pump thrusters.',
      howItWorks: 'Upper-rail vertical mounting prevents downward prop wash from stirring seabed silt into the camera; frame trims slightly positive-buoyant.',
      status: snagged || guardBlocking ? 'Alert' : moving ? 'Active' : 'Idle',
      readings: [
        { label: 'Port Horizontal (SIM)', value: `${pwm.portHorizontalPct}% PWM` },
        { label: 'Starboard Horizontal (SIM)', value: `${pwm.starboardHorizontalPct}% PWM` },
        {
          label: 'Vertical T3 (GPIO18)',
          value: guardBlocking ? '0% DIVE (Guard active)' : `${pwm.verticalDivePct}% PWM`,
        },
      ],
      awsService: 'AWS IoT Core (planned actuator logs)',
      honestyNote: 'Prototype bench frame is ~1 m shallow-water rated with slight positive buoyancy.',
    };
  }

  if (partId === 'tether') {
    return {
      id: partId,
      name: 'Wired Umbilical Tether Cable',
      whatItIs: 'Bundled underwater umbilical connecting the ROV to the dry topside bench.',
      howItWorks: 'Carries USB camera video, sensor signals, and thruster power because Wi-Fi/RF cannot penetrate water.',
      status: snagged ? 'Alert' : 'Active',
      readings: [
        { label: 'Signal Path', value: 'USB Video · Sensors · Power' },
        { label: 'Wireless Underwater', value: 'None — no wireless underwater' },
        { label: 'Tether Tension (SIM)', value: snagged ? `SNAGGED (${tetherTensionPct}%)` : `${tetherTensionPct}%` },
      ],
      awsService: 'Shore Bridge → AWS IoT Core & Amazon S3',
      honestyNote: 'Tether drag and snag dynamics shown here are SIMULATED.',
    };
  }

  if (partId === 'shore-unit') {
    return {
      id: partId,
      name: 'Dry Topside Shore Unit (Laptop + ESP32)',
      whatItIs: 'Dry surface control laptop paired with an ESP32 microcontroller above the waterline.',
      howItWorks: 'Aggregates sensor packets over the tether and uploads frames/telemetry to AWS over surface Wi-Fi/LTE.',
      status: snagged ? 'Alert' : 'Active',
      readings: [
        { label: 'Placement', value: 'Dry topside: not underwater' },
        { label: 'MQTT Publish (SIM)', value: `sealion/${config.id}/telemetry` },
        { label: 'Current Depth (SIM)', value: `${pose.depthM.toFixed(2)} m` },
      ],
      awsService: 'HTTP API Gateway + AWS IoT Core',
      honestyNote: 'No live physical ESP32 hardware is attached in this browser preview.',
    };
  }

  // Target defect inspection
  const targetCode = partId.replace('target-', '');
  const target =
    config.targets.find((t) => t.id === targetCode || t.code === targetCode) ?? config.targets[0];
  const severity = evaluateTargetSeverity(target, config.thresholds);

  return {
    id: `target-${target.id}`,
    name: `${target.code} · ${target.label}`,
    whatItIs: `${target.targetClass} candidate flagged at ${target.depthM.toFixed(2)} m (SIM).`,
    howItWorks: target.note,
    status: severity === 'Critical' ? 'Alert' : severity === 'Moderate' ? 'Active' : 'Idle',
    severity,
    readings: [
      { label: 'Reported Size / Metric (SIM)', value: target.sizeLabel },
      { label: 'Depth (SIM)', value: `${target.depthM.toFixed(2)} m` },
      { label: 'Screening Status', value: 'Candidate for engineering review' },
    ],
    awsService: 'Amazon DynamoDB (record) & Amazon S3 (frame)',
    honestyNote:
      'Preliminary visual screening candidate only — never a structural diagnosis.',
  };
}

export const CORE_PART_IDS: readonly CorePartId[] = [
  'camera',
  'lasers',
  'piezo',
  'pressure',
  'altimeter',
  'thrusters',
  'tether',
  'shore-unit',
];
