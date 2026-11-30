import { RovPhysicsPose, SceneTarget } from './engineTypes';

/**
 * 1. Offshore Jacket Platform Helpers
 */
export const OFFSHORE_LEG_FACE_XM = 0.74;
export const OFFSHORE_BRACE_RECTS = [
  { minXM: 0.44, maxXM: 0.74, minDepthM: 9.2, maxDepthM: 10.6 },
  { minXM: 0.44, maxXM: 0.74, minDepthM: 19.2, maxDepthM: 20.6 },
] as const;

export function getOffshoreDepthBand(depthM: number): 'Splash zone' | 'Submerged' | 'Seabed' {
  if (depthM <= 3.5) return 'Splash zone';
  if (depthM >= 25.5) return 'Seabed';
  return 'Submerged';
}

export function computeSimulatedCpReadingMv(depthM: number): { mv: number; status: string } {
  // Anode A-03 is near 7.4 m and depleted (~70%), causing localized under-protection shift
  const distFromDepletedAnode = Math.abs(depthM - 7.4);
  const depletionShift = Math.round(145 * Math.exp(-(distFromDepletedAnode * distFromDepletedAnode) / 9));
  const mv = -940 + depletionShift; // Normal ~ -940 mV vs Ag/AgCl; rises toward -795 mV near depleted anode
  const status = mv > -820 ? 'Under-protected (near depleted A-03)' : 'Protected (-800 to -1100 mV band)';
  return { mv, status };
}

/**
 * 2. Seabed Search & Lawnmower Grid Helpers (200 m x 120 m)
 */
export function computeSwathWidthM(altitudeM: number): number {
  return Number(Math.min(28, Math.max(8, altitudeM * 5.2)).toFixed(1));
}

export function stepTopDownPlanPose(
  pose: RovPhysicsPose,
  speedInput: number, // Up/Down (-1..1)
  turnInput: number, // Left/Right (-1..1)
  dtSec: number,
): RovPhysicsPose {
  const dt = Math.min(0.1, Math.max(0.001, dtSec));
  const nextHeading = (pose.headingDeg + turnInput * 115 * dt + 360) % 360;
  const rad = (nextHeading * Math.PI) / 180;
  const targetSpeed = speedInput * 0.16;
  const damping = Math.exp(-5.0 * dt);
  const speed = pose.vx * damping + targetSpeed * (1 - damping);

  const nextXM = Math.min(0.92, Math.max(0.08, pose.xM + Math.cos(rad) * speed * dt));
  // depthM doubles cleanly as 0..12 map lane Y (0..120 m scaled / 10)
  const nextDepthM = Math.min(11.4, Math.max(1.0, pose.depthM + Math.sin(rad) * speed * 12 * dt));

  return {
    ...pose,
    xM: Number(nextXM.toFixed(4)),
    depthM: Number(nextDepthM.toFixed(4)),
    vx: Number(speed.toFixed(4)),
    vy: 0,
    headingDeg: Number(nextHeading.toFixed(1)),
  };
}

export function evaluateLawnmowerPose(elapsedSec: number): RovPhysicsPose {
  const waypoints = [
    { xM: 0.14, depthM: 2.2, headingDeg: 0 },
    { xM: 0.86, depthM: 2.2, headingDeg: 0 },
    { xM: 0.86, depthM: 4.4, headingDeg: 180 },
    { xM: 0.14, depthM: 4.4, headingDeg: 180 },
    { xM: 0.14, depthM: 6.6, headingDeg: 0 },
    { xM: 0.86, depthM: 6.6, headingDeg: 0 },
    { xM: 0.86, depthM: 9.2, headingDeg: 180 },
    { xM: 0.14, depthM: 9.2, headingDeg: 180 },
  ];
  const cycleSec = 36;
  const t = (elapsedSec % cycleSec) / cycleSec;
  const segFloat = t * (waypoints.length - 1);
  const idx = Math.min(waypoints.length - 2, Math.floor(segFloat));
  const localT = segFloat - idx;
  const a = waypoints[idx];
  const b = waypoints[idx + 1];
  return {
    xM: Number((a.xM + (b.xM - a.xM) * localT).toFixed(4)),
    depthM: Number((a.depthM + (b.depthM - a.depthM) * localT).toFixed(4)),
    vx: 0.12,
    vy: 0,
    headingDeg: b.headingDeg,
    altitudeM: 2.0,
  };
}

export function computeGridCoveragePct(visitedCells: ReadonlySet<string>, totalCols = 20, totalRows = 12): number {
  return Math.min(100, Number(((visitedCells.size / (totalCols * totalRows)) * 100).toFixed(1)));
}

/**
 * 3. Port Security Helpers
 */
export function computeTurbidityRangeM(turbidityPct: number): number {
  // 0% turbidity -> 4.8 m clear; 100% turbidity -> 0.55 m heavy silt
  return Number(Math.max(0.55, 4.8 - (turbidityPct / 100) * 4.25).toFixed(2));
}

export function getHullSectionForX(xM: number): 'A' | 'B' | 'C' | 'D' | 'E' | 'F' {
  if (xM < 0.28) return 'A';
  if (xM < 0.39) return 'B';
  if (xM < 0.5) return 'C';
  if (xM < 0.61) return 'D';
  if (xM < 0.72) return 'E';
  return 'F';
}

/**
 * 4. Ship Hull & Propeller Helpers
 */
export function computeCameraZoomViewBox(
  rovXSvg: number,
  rovYSvg: number,
  zoom: number,
): string {
  const z = Math.max(1, Math.min(2.6, zoom));
  if (z <= 1.01) return '0 0 920 560';
  const w = 920 / z;
  const h = 560 / z;
  const minX = Math.max(0, Math.min(920 - w, rovXSvg - w * 0.45));
  const minY = Math.max(0, Math.min(560 - h, rovYSvg - h * 0.5));
  return `${minX.toFixed(1)} ${minY.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`;
}

/**
 * 5. Marine Debris Snag & Priority Helpers
 */
export function checkDebrisSnagHazard(
  pose: RovPhysicsPose,
  targets: readonly SceneTarget[],
): { inSnagZone: boolean; hazardId: string | null } {
  for (const t of targets) {
    const snagRadius = Number(t.meta?.snagRadiusXM ?? 0);
    if (snagRadius <= 0) continue;
    const dx = Math.abs(pose.xM - t.xM);
    const dy = Math.abs(pose.depthM - t.depthM) / 10;
    if (Math.hypot(dx, dy) <= snagRadius) {
      return { inSnagZone: true, hazardId: t.code };
    }
  }
  return { inSnagZone: false, hazardId: null };
}

export function sortDebrisByPriority(targets: readonly SceneTarget[]): SceneTarget[] {
  const rank: Record<string, number> = { High: 3, Med: 2, Low: 1 };
  return [...targets].sort((a, b) => {
    const ra = rank[String(a.meta?.risk ?? 'Low')] ?? 1;
    const rb = rank[String(b.meta?.risk ?? 'Low')] ?? 1;
    return rb - ra;
  });
}

/**
 * 6. Subsea Pipeline & Cable Route Helpers
 */
export function computeKpFromXM(xM: number): number {
  return Number(Math.min(1.0, Math.max(0.0, (xM - 0.06) / 0.88)).toFixed(2));
}

export function computeSeabedAndPipeProfile(kp: number): {
  seabedDepthM: number;
  pipeDepthM: number;
  burialM: number;
} {
  // Normal seabed around 9.6 m, scour trench dip near KP 0.50 down to 10.6 m
  const scour = 1.05 * Math.exp(-Math.pow((kp - 0.5) / 0.09, 2));
  const exposureDip = 0.35 * Math.exp(-Math.pow((kp - 0.78) / 0.07, 2));
  const seabedDepthM = Number((9.55 + scour + exposureDip).toFixed(2));
  const pipeDepthM = 9.35;
  // Positive = exposed / free span gap; negative = buried cover depth
  const burialM = Number((seabedDepthM - pipeDepthM - 0.45).toFixed(2));
  return { seabedDepthM, pipeDepthM, burialM };
}
