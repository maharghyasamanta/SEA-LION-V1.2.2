import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_THRESHOLDS } from '../crackAnalysis';
import {
  CORE_PART_IDS,
  GUIDED_DEMO_DURATION_SEC,
  buildScenePartDetails,
  computeLaserCalibration,
  computeQuadraticTetherPath,
  evaluateSceneGuidedDemo,
  evaluateTargetSeverity,
  stepVelocityPhysics,
} from './engineMath';
import {
  OFFSHORE_BRACE_RECTS,
  OFFSHORE_LEG_FACE_XM,
  checkDebrisSnagHazard,
  computeCameraZoomViewBox,
  computeGridCoveragePct,
  computeKpFromXM,
  computeSeabedAndPipeProfile,
  computeSimulatedCpReadingMv,
  computeSwathWidthM,
  computeTurbidityRangeM,
  getHullSectionForX,
  getOffshoreDepthBand,
  sortDebrisByPriority,
  stepTopDownPlanPose,
} from './domainHelpers';
import {
  DEBRIS_SCENE_CONFIG,
  DOMAIN_SCENE_CONFIGS,
  OFFSHORE_SCENE_CONFIG,
  PIPELINE_SCENE_CONFIG,
} from './sceneConfigs';

test('computeLaserCalibration returns Uncalibrated when off surface or out of standoff range', () => {
  const offSurface = computeLaserCalibration(0.22, false, OFFSHORE_SCENE_CONFIG);
  assert.equal(offSurface.onSurface, false);
  assert.equal(offSurface.scaleMmPerPx, null);
  assert.match(offSurface.statusLabel, /Uncalibrated/i);

  const tooFar = computeLaserCalibration(0.85, true, OFFSHORE_SCENE_CONFIG);
  assert.equal(tooFar.onSurface, false);
  assert.equal(tooFar.scaleMmPerPx, null);
  assert.match(tooFar.statusLabel, /Uncalibrated/i);

  const calibrated = computeLaserCalibration(0.25, true, OFFSHORE_SCENE_CONFIG);
  assert.equal(calibrated.onSurface, true);
  assert.ok(calibrated.dotDistancePx && calibrated.dotDistancePx > 100);
  assert.ok(calibrated.scaleMmPerPx !== null);
  assert.ok(Math.abs(calibrated.scaleMmPerPx - 50 / calibrated.dotDistancePx) < 0.002);
});

test('stepVelocityPhysics clamps to water column, preserves solid surface standoff, and rejects brace obstacles', () => {
  const start = { xM: 0.7, depthM: 12.0, vx: 0.6, vy: 0, headingDeg: 0, altitudeM: 18 };
  const clampedSurface = stepVelocityPhysics(start, {
    inputX: 1,
    inputY: 0,
    dtSec: 0.05,
    config: OFFSHORE_SCENE_CONFIG,
    solidSurfaceAtDepth: () => ({
      hasSurface: true,
      surfaceXM: OFFSHORE_LEG_FACE_XM,
      standoffM: 0.05,
    }),
  });
  assert.ok(
    clampedSurface.xM <= OFFSHORE_LEG_FACE_XM - OFFSHORE_SCENE_CONFIG.bounds.minStandoffM + 1e-6,
    `Expected xM <= leg standoff limit, got ${clampedSurface.xM}`,
  );

  // Clamp top and bottom water column
  const topAttempt = stepVelocityPhysics(
    { xM: 0.3, depthM: 0.9, vx: 0, vy: -5, headingDeg: 0, altitudeM: 29 },
    { inputX: 0, inputY: -1, dtSec: 0.08, config: OFFSHORE_SCENE_CONFIG },
  );
  assert.ok(topAttempt.depthM >= OFFSHORE_SCENE_CONFIG.bounds.minDepthM);

  const bottomAttempt = stepVelocityPhysics(
    { xM: 0.3, depthM: 28.7, vx: 0, vy: 5, headingDeg: 0, altitudeM: 1 },
    { inputX: 0, inputY: 1, dtSec: 0.08, config: OFFSHORE_SCENE_CONFIG },
  );
  assert.ok(bottomAttempt.depthM <= OFFSHORE_SCENE_CONFIG.bounds.maxDepthM);

  // Brace obstacle push-out
  const insideBrace = stepVelocityPhysics(
    { xM: 0.56, depthM: 9.8, vx: 0.1, vy: 0, headingDeg: 0, altitudeM: 20 },
    {
      inputX: 0,
      inputY: 0,
      dtSec: 0.02,
      config: OFFSHORE_SCENE_CONFIG,
      obstacleRects: OFFSHORE_BRACE_RECTS,
    },
  );
  const brace = OFFSHORE_BRACE_RECTS[0];
  const stillInside =
    insideBrace.xM >= brace.minXM &&
    insideBrace.xM <= brace.maxXM &&
    insideBrace.depthM >= brace.minDepthM &&
    insideBrace.depthM <= brace.maxDepthM;
  assert.equal(stillInside, false);
});

test('evaluateTargetSeverity applies threshold classification to Crack targets and respects explicit severities', () => {
  const crackModerate = OFFSHORE_SCENE_CONFIG.targets.find((t) => t.id === 'C-01')!;
  assert.equal(evaluateTargetSeverity(crackModerate, DEFAULT_THRESHOLDS), 'Moderate');
  assert.equal(
    evaluateTargetSeverity(crackModerate, { minorMaxMm: 0.5, moderateMaxMm: 1.0 }),
    'Minor',
  );

  const anodeCritical = OFFSHORE_SCENE_CONFIG.targets.find((t) => t.id === 'A-03')!;
  assert.equal(evaluateTargetSeverity(anodeCritical, DEFAULT_THRESHOLDS), 'Critical');
});

test('computeQuadraticTetherPath sags more with depth and signals SNAGGED tension', () => {
  const shallow = computeQuadraticTetherPath(150, 100, 420, 180, 0.1, 1.0, false, true);
  const deep = computeQuadraticTetherPath(150, 100, 420, 420, 0.9, 1.0, false, true);
  assert.ok(deep.midY > shallow.midY);

  const snagged = computeQuadraticTetherPath(150, 100, 420, 320, 0.6, 1.0, true, true);
  assert.equal(snagged.tensionPct, 92);
});

test('all 6 domain configs have 6 guided demo beats covering Approach -> Return and reset cleanly', () => {
  assert.equal(DOMAIN_SCENE_CONFIGS.length, 6);
  for (const cfg of DOMAIN_SCENE_CONFIGS) {
    assert.ok(cfg.guidedDemoBeats.length >= 6, `${cfg.id} must have >= 6 beats`);
    const start = evaluateSceneGuidedDemo(cfg.guidedDemoBeats, 0);
    assert.equal(start.stage, 'Approach');
    assert.equal(start.completed, false);

    const mid = evaluateSceneGuidedDemo(cfg.guidedDemoBeats, 45);
    assert.ok(mid.progressPct > 40 && mid.progressPct < 60);

    const end = evaluateSceneGuidedDemo(cfg.guidedDemoBeats, GUIDED_DEMO_DURATION_SEC);
    assert.equal(end.stage, 'Return');
    assert.equal(end.completed, true);
  }
});

test('domain helpers cover offshore CP/bands, seabed plan/coverage, port turbidity/sections, hull zoom, debris snag, pipeline KP', () => {
  assert.equal(getOffshoreDepthBand(2.0), 'Splash zone');
  assert.equal(getOffshoreDepthBand(15.0), 'Submerged');
  assert.equal(getOffshoreDepthBand(27.0), 'Seabed');
  assert.ok(computeSimulatedCpReadingMv(7.4).mv > -850);

  const swathLow = computeSwathWidthM(1.5);
  const swathHigh = computeSwathWidthM(4.5);
  assert.ok(swathHigh > swathLow);
  const movedPlan = stepTopDownPlanPose(
    { xM: 0.3, depthM: 4.0, vx: 0, vy: 0, headingDeg: 0, altitudeM: 2.0 },
    1,
    0,
    0.08,
  );
  assert.ok(movedPlan.xM > 0.3);
  assert.equal(computeGridCoveragePct(new Set(['0,0', '1,0']), 10, 10), 2);

  assert.ok(computeTurbidityRangeM(85) < computeTurbidityRangeM(10));
  assert.equal(getHullSectionForX(0.24), 'A');
  assert.equal(getHullSectionForX(0.75), 'F');

  assert.equal(computeCameraZoomViewBox(460, 280, 1), '0 0 920 560');
  assert.notEqual(computeCameraZoomViewBox(680, 320, 2), '0 0 920 560');

  const snag = checkDebrisSnagHazard(
    { xM: 0.64, depthM: 6.1, vx: 0, vy: 0, headingDeg: 0, altitudeM: 3 },
    DEBRIS_SCENE_CONFIG.targets,
  );
  assert.equal(snag.inSnagZone, true);
  assert.equal(snag.hazardId, 'GN-01');
  const sortedDebris = sortDebrisByPriority(DEBRIS_SCENE_CONFIG.targets);
  assert.equal(sortedDebris[0].meta?.risk, 'High');

  const kpMid = computeKpFromXM(0.5);
  assert.ok(Math.abs(kpMid - 0.5) <= 0.02);
  const profileMid = computeSeabedAndPipeProfile(0.5);
  assert.ok(profileMid.burialM > 0.3, 'KP 0.50 should expose free-span pipe');

  const details = buildScenePartDetails(
    'lasers',
    PIPELINE_SCENE_CONFIG,
    { xM: 0.5, depthM: 8.1, vx: 0, vy: 0, headingDeg: 0, altitudeM: 1.5 },
    computeLaserCalibration(0.9, false, PIPELINE_SCENE_CONFIG),
    { vx: 0, vy: 0 },
    32,
  );
  assert.ok(details.readings.some((r) => r.value === 'Uncalibrated'));
});

test('stepVelocityPhysics enforces 0.35 m GPIO18 seabed clearance, slight positive buoyancy drift, and altimeter inspection details', () => {
  assert.ok(CORE_PART_IDS.includes('altimeter'));

  const floorDepth = OFFSHORE_SCENE_CONFIG.depthRangeM[1]; // 30 m seabed
  let pose = { xM: 0.4, depthM: 29.4, vx: 0, vy: 1.2, headingDeg: 0, altitudeM: 0.6 };
  for (let i = 0; i < 20; i++) {
    pose = stepVelocityPhysics(pose, {
      inputX: 0,
      inputY: 1,
      dtSec: 0.04,
      config: OFFSHORE_SCENE_CONFIG,
      altitudeGuardEnabled: true,
    });
  }
  assert.ok(pose.depthM <= floorDepth - 0.35 + 1e-4, `Guard failed: depth ${pose.depthM}`);
  assert.ok(pose.altitudeM >= 0.35 - 1e-2, `Altitude fell below 0.35 m: ${pose.altitudeM}`);

  // When bypassed (OFF), ROV can descend closer to seabed
  let bypassed = { xM: 0.4, depthM: 29.6, vx: 0, vy: 0.5, headingDeg: 0, altitudeM: 0.4 };
  for (let i = 0; i < 20; i++) {
    bypassed = stepVelocityPhysics(bypassed, {
      inputX: 0,
      inputY: 1,
      dtSec: 0.04,
      config: OFFSHORE_SCENE_CONFIG,
      altitudeGuardEnabled: false,
    });
  }
  assert.ok(bypassed.depthM > floorDepth - 0.35, `Expected deeper dive when guard OFF, got ${bypassed.depthM}`);

  // Uneven seabed profile clamping
  const ridgePose = stepVelocityPhysics(
    { xM: 0.5, depthM: 8.4, vx: 0, vy: 1, headingDeg: 0, altitudeM: 0.4 },
    {
      inputX: 0,
      inputY: 1,
      dtSec: 0.05,
      config: PIPELINE_SCENE_CONFIG,
      altitudeGuardEnabled: true,
      seabedDepthAtX: () => 8.6,
    },
  );
  assert.ok(ridgePose.depthM <= 8.6 - 0.35 + 1e-4);

  // Idle slight positive buoyancy floats slowly upward
  let idlePose = { xM: 0.4, depthM: 12.0, vx: 0, vy: 0, headingDeg: 0, altitudeM: 18 };
  for (let i = 0; i < 15; i++) {
    idlePose = stepVelocityPhysics(idlePose, {
      inputX: 0,
      inputY: 0,
      dtSec: 0.05,
      config: OFFSHORE_SCENE_CONFIG,
      positiveBuoyancyTrim: true,
    });
  }
  assert.ok(idlePose.depthM < 12.0, 'Slight positive buoyancy should drift gently upward when idle');

  const altDetails = buildScenePartDetails(
    'altimeter',
    OFFSHORE_SCENE_CONFIG,
    pose,
    computeLaserCalibration(0.9, false, OFFSHORE_SCENE_CONFIG),
    { vx: 0, vy: 1 },
    30,
    false,
    true,
  );
  assert.equal(altDetails.status, 'Alert');
  assert.ok(altDetails.readings.some((r) => r.value.includes('ENGAGED')));
});
