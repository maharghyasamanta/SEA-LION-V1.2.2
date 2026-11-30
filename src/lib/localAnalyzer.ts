import sharp from 'sharp';
import {
  CalibrationSource,
  CandidateRegion,
  ComparisonResult,
  ImageQualityMetrics,
  MAX_IMAGE_DIMENSION,
  MIN_IMAGE_DIMENSION,
  RealInspectionResult,
  RiskTier,
  TraceSource,
} from './inspectionContract';

export interface AnalyzeImageOptions {
  trace?: [number, number][];
  auto_detect?: boolean;
  calibration_mm_per_px?: number;
  water_depth_m?: number;
}

export interface LocalAnalysisOutput {
  status: 'COMPLETED' | 'REVIEW_REQUIRED';
  calibrationMode: 'laser-50mm-calibrated' | 'uncalibrated-px';
  calibration_source: CalibrationSource;
  calibration_mm_per_px: number;
  dotDistancePx?: number;
  laser_dots_px: [[number, number], [number, number]] | null;
  trace_source: TraceSource;
  centerline: [number, number][];
  crack_median_width_mm: number;
  crack_max_width_mm: number;
  crack_total_length_cm: number;
  crack_area_cm2: number;
  median_width_px: number;
  p90_width_px: number;
  valid_profile_ratio: number;
  confidence: number;
  water_depth_m: number;
  water_loss_liters_per_day: number;
  annual_loss_inr: number;
  risk_index: number;
  risk_tier: RiskTier;
  candidateCount: number;
  totalCandidateAreaPx: number;
  candidates: CandidateRegion[];
  quality: ImageQualityMetrics;
  screeningLabel: string;
  limitations: string[];
  annotatedBuffer: Buffer;
}

export function computeTorricelliHydraulics(crackAreaCm2: number, waterDepthM: number): {
  water_loss_liters_per_day: number;
  annual_loss_inr: number;
} {
  const safeDepth = Math.max(0.1, Number.isFinite(waterDepthM) ? waterDepthM : 2.5);
  const safeAreaCm2 = Math.max(0, Number.isFinite(crackAreaCm2) ? crackAreaCm2 : 0);
  const effectiveAreaM2 = Math.max(1e-6, safeAreaCm2 * 1e-4 * 0.15);
  const flowM3PerSec = 0.62 * effectiveAreaM2 * Math.sqrt(2 * 9.81 * safeDepth);
  const litersPerDay = Number((flowM3PerSec * 1000 * 86400).toFixed(1));
  const annualLossInr = Math.round(litersPerDay * 365 * 0.05);
  return {
    water_loss_liters_per_day: litersPerDay,
    annual_loss_inr: annualLossInr,
  };
}

export function computeCompositeRiskIndex(params: {
  maxWidthMm: number;
  waterLossLitersPerDay: number;
  crackAreaCm2: number;
  waterDepthM: number;
}): { risk_index: number; risk_tier: RiskTier } {
  const wTerm = Math.min(100, (Math.max(0, params.maxWidthMm) / 2.0) * 100);
  const lTerm = Math.min(100, (Math.max(0, params.waterLossLitersPerDay) / 15000.0) * 100);
  const aTerm = Math.min(100, (Math.max(0, params.crackAreaCm2) / 40.0) * 100);
  const dTerm = Math.min(100, (Math.max(0, params.waterDepthM) / 8.0) * 100);

  const riskIndex = Number((0.45 * wTerm + 0.25 * lTerm + 0.15 * aTerm + 0.15 * dTerm).toFixed(1));
  const riskTier: RiskTier =
    riskIndex <= 35 ? 'LOW' : riskIndex <= 70 ? 'MODERATE' : 'CRITICAL';
  return { risk_index: riskIndex, risk_tier: riskTier };
}

export function computeComparisonMetrics(
  baseline: RealInspectionResult,
  followup: RealInspectionResult,
  explicitElapsedDays?: number,
): Omit<ComparisonResult, 'baseline' | 'followup'> {
  const baseWidth = baseline.crack_max_width_mm ?? baseline.widthMm ?? 0;
  const followWidth = followup.crack_max_width_mm ?? followup.widthMm ?? 0;
  const baseArea = baseline.crack_area_cm2 ?? 0;
  const followArea = followup.crack_area_cm2 ?? 0;
  const baseLoss = baseline.water_loss_liters_per_day ?? 0;
  const followLoss = followup.water_loss_liters_per_day ?? 0;
  const baseRisk = baseline.risk_index ?? 0;
  const followRisk = followup.risk_index ?? 0;

  let elapsedDays = explicitElapsedDays;
  if (elapsedDays === undefined) {
    const t0 = Date.parse(baseline.createdAt);
    const t1 = Date.parse(followup.createdAt);
    const diffDays = Number.isFinite(t0) && Number.isFinite(t1) ? Math.abs(t1 - t0) / 86400000 : 1;
    elapsedDays = Number(Math.max(0.01, diffDays).toFixed(3));
  }

  const widthDeltaMm = Number((followWidth - baseWidth).toFixed(3));
  const widthGrowthPct =
    baseWidth > 0 ? Number(((widthDeltaMm / baseWidth) * 100).toFixed(1)) : 0;
  const widthRateMmPerDay = Number((widthDeltaMm / elapsedDays).toFixed(4));
  const areaDeltaCm2 = Number((followArea - baseArea).toFixed(3));
  const waterLossDeltaLDay = Number((followLoss - baseLoss).toFixed(1));
  const riskDelta = Number((followRisk - baseRisk).toFixed(1));

  const scaleA = baseline.calibration_mm_per_px ?? baseline.scaleMmPerPx;
  const scaleB = followup.calibration_mm_per_px ?? followup.scaleMmPerPx;
  let scaleMismatchWarning = false;
  let scaleMismatchReason: string | null = null;

  if (
    baseline.calibration_source === 'default_fallback' ||
    followup.calibration_source === 'default_fallback'
  ) {
    scaleMismatchWarning = true;
    scaleMismatchReason =
      'One or both frames used the uncalibrated 0.25 mm/px fallback scale (missing twin 50 mm green laser dots).';
  } else if (scaleA && scaleB) {
    const relDiff = Math.abs(scaleA - scaleB) / Math.max(scaleA, scaleB);
    if (relDiff > 0.15) {
      scaleMismatchWarning = true;
      scaleMismatchReason = `Calibration scale changed by ${(relDiff * 100).toFixed(1)}% between shots (${scaleA.toFixed(4)} vs ${scaleB.toFixed(4)} mm/px), indicating standoff drift.`;
    }
  }

  return {
    asset_id: baseline.asset_id ?? followup.asset_id ?? 'UNASSIGNED',
    elapsed_days: elapsedDays,
    width_delta_mm: widthDeltaMm,
    width_growth_pct: widthGrowthPct,
    width_rate_mm_per_day: widthRateMmPerDay,
    area_delta_cm2: areaDeltaCm2,
    water_loss_delta_l_day: waterLossDeltaLDay,
    risk_delta: riskDelta,
    scale_mismatch_warning: scaleMismatchWarning,
    scale_mismatch_reason: scaleMismatchReason,
  };
}

interface LaserBlob {
  x: number;
  y: number;
  area: number;
  peakGreen: number;
}

function detectLaserDots(
  width: number,
  height: number,
  rgba: Uint8Array,
): { dots: [[number, number], [number, number]]; distancePx: number } | null {
  const total = width * height;
  const mask = new Uint8Array(total);
  let greenCount = 0;

  for (let i = 0; i < total; i++) {
    const off = i * 4;
    const r = rgba[off];
    const g = rgba[off + 1];
    const b = rgba[off + 2];
    if (g > 165 && g - r > 35 && g - b > 20) {
      mask[i] = 1;
      greenCount++;
    }
  }
  if (greenCount < 8) return null;

  const maxBlobArea = Math.max(20, Math.floor(total * 0.01));
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const blobs: LaserBlob[] = [];
  const dx8 = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy8 = [-1, -1, -1, 0, 0, 1, 1, 1];

  for (let idx = 0; idx < total; idx++) {
    if (mask[idx] === 0 || visited[idx] === 1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = idx;
    visited[idx] = 1;

    let sumX = 0;
    let sumY = 0;
    let area = 0;
    let peakGreen = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;

    while (head < tail) {
      const cur = queue[head++];
      const x = cur % width;
      const y = (cur - x) / width;
      sumX += x;
      sumY += y;
      area++;
      const gv = rgba[cur * 4 + 1];
      if (gv > peakGreen) peakGreen = gv;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (area > maxBlobArea * 2) break;

      for (let d = 0; d < 8; d++) {
        const nx = x + dx8[d];
        const ny = y + dy8[d];
        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
          const nIdx = ny * width + nx;
          if (mask[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
    if (area >= 4 && area <= maxBlobArea && aspect <= 3.2) {
      blobs.push({
        x: sumX / area,
        y: sumY / area,
        area,
        peakGreen,
      });
    }
  }

  if (blobs.length < 2) return null;
  blobs.sort((a, b) => b.area * b.peakGreen - a.area * a.peakGreen);
  const top = blobs.slice(0, 8);
  const minSep = Math.max(20, 0.04 * Math.min(width, height));
  const maxSep = 0.9 * Math.max(width, height);

  let bestPair: [LaserBlob, LaserBlob] | null = null;
  let bestScore = -1;

  for (let i = 0; i < top.length; i++) {
    for (let j = i + 1; j < top.length; j++) {
      const a = top[i];
      const b = top[j];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const ratio = Math.min(a.area, b.area) / Math.max(a.area, b.area);
      if (dist >= minSep && dist <= maxSep && ratio >= 0.3) {
        const score = (a.area + b.area) * ratio;
        if (score > bestScore) {
          bestScore = score;
          bestPair = [a, b];
        }
      }
    }
  }

  if (!bestPair) return null;
  const dist = Math.hypot(bestPair[0].x - bestPair[1].x, bestPair[0].y - bestPair[1].y);
  return {
    dots: [
      [Number(bestPair[0].x.toFixed(1)), Number(bestPair[0].y.toFixed(1))],
      [Number(bestPair[1].x.toFixed(1)), Number(bestPair[1].y.toFixed(1))],
    ],
    distancePx: Number(dist.toFixed(1)),
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function sampleBilinear(gray: Float32Array, width: number, height: number, x: number, y: number): number {
  const cx = Math.max(0, Math.min(width - 1.0001, x));
  const cy = Math.max(0, Math.min(height - 1.0001, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const v00 = gray[y0 * width + x0];
  const v10 = gray[y0 * width + x1];
  const v01 = gray[y1 * width + x0];
  const v11 = gray[y1 * width + x1];

  const top = v00 + (v10 - v00) * fx;
  const bot = v01 + (v11 - v01) * fx;
  return top + (bot - top) * fy;
}

function resamplePolylinePx(pointsPx: [number, number][], stepPx = 3): [number, number][] {
  if (pointsPx.length < 2) return pointsPx;
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < pointsPx.length - 1; i++) {
    const d = Math.hypot(pointsPx[i + 1][0] - pointsPx[i][0], pointsPx[i + 1][1] - pointsPx[i][1]);
    segLens.push(d);
    totalLen += d;
  }
  if (totalLen < 2) return pointsPx;
  const count = Math.max(8, Math.min(280, Math.round(totalLen / stepPx)));
  const out: [number, number][] = [];

  for (let k = 0; k <= count; k++) {
    const target = (k / count) * totalLen;
    let acc = 0;
    let placed = false;
    for (let i = 0; i < segLens.length; i++) {
      const seg = segLens[i];
      if (acc + seg >= target && seg > 0) {
        const t = (target - acc) / seg;
        out.push([
          pointsPx[i][0] + (pointsPx[i + 1][0] - pointsPx[i][0]) * t,
          pointsPx[i][1] + (pointsPx[i + 1][1] - pointsPx[i][1]) * t,
        ]);
        placed = true;
        break;
      }
      acc += seg;
    }
    if (!placed) {
      out.push([...pointsPx[pointsPx.length - 1]]);
    }
  }
  return out;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function analyzeImageBuffer(
  imageBuffer: Buffer,
  options: AnalyzeImageOptions = {},
): Promise<LocalAnalysisOutput> {
  const rotatedPipeline = sharp(imageBuffer).rotate();
  const meta = await rotatedPipeline.metadata();
  const origWidth = meta.width ?? 0;
  const origHeight = meta.height ?? 0;

  if (origWidth < MIN_IMAGE_DIMENSION || origHeight < MIN_IMAGE_DIMENSION) {
    throw new Error(
      `Image resolution ${origWidth}x${origHeight} is below the ${MIN_IMAGE_DIMENSION} px minimum.`,
    );
  }

  const maxAnalyzeDim = 1600;
  const workingPipeline =
    origWidth > maxAnalyzeDim || origHeight > maxAnalyzeDim
      ? rotatedPipeline.resize({
          width: maxAnalyzeDim,
          height: maxAnalyzeDim,
          fit: 'inside',
          withoutEnlargement: true,
        })
      : rotatedPipeline;

  const workingPngBuffer = await workingPipeline.png().toBuffer();

  const { data, info } = await sharp(workingPngBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const downscaleFactor = origWidth > 0 && width > 0 ? origWidth / width : 1;

  if (
    width < MIN_IMAGE_DIMENSION ||
    height < MIN_IMAGE_DIMENSION ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION
  ) {
    throw new Error(
      `Image resolution ${width}x${height} is outside the ${MIN_IMAGE_DIMENSION}..${MAX_IMAGE_DIMENSION} px bounds.`,
    );
  }

  const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const totalPx = width * height;
  const rawGray = new Float32Array(totalPx);
  const hist = new Int32Array(256);
  let lumSum = 0;

  for (let i = 0; i < totalPx; i++) {
    const off = i * 4;
    const yVal = 0.299 * rgba[off] + 0.587 * rgba[off + 1] + 0.114 * rgba[off + 2];
    rawGray[i] = yVal;
    lumSum += yVal;
    hist[Math.max(0, Math.min(255, Math.round(yVal)))]++;
  }

  let minLum = 255;
  for (let i = 0; i < totalPx; i++) {
    if (rawGray[i] < minLum) minLum = rawGray[i];
  }

  const meanBrightness = lumSum / totalPx;
  let cum = 0;
  let p5 = 0;
  let p95 = 255;
  let p98 = 255;
  let gotP5 = false;
  let gotP95 = false;
  for (let b = 0; b < 256; b++) {
    cum += hist[b];
    if (!gotP5 && cum >= totalPx * 0.05) {
      p5 = b;
      gotP5 = true;
    }
    if (!gotP95 && cum >= totalPx * 0.95) {
      p95 = b;
      gotP95 = true;
    }
    if (cum >= totalPx * 0.98) {
      p98 = b;
      break;
    }
  }
  const contrastP95MinusP5 = Math.max(0, p95 - p5);

  // Preserve full dark-crack dynamic range by anchoring floor at minLum (never clipping at P2)
  const enhancedGray = new Float32Array(totalPx);
  const floorLum = Math.min(minLum, p5 * 0.35);
  const stretchDenom = Math.max(96, p98 - floorLum);
  for (let i = 0; i < totalPx; i++) {
    enhancedGray[i] = Math.max(0, Math.min(255, ((rawGray[i] - floorLum) / stretchDenom) * 255));
  }

  // Sobel sharpness metric
  let gradSum = 0;
  let gradCount = 0;
  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const i = y * width + x;
      const gx =
        -rawGray[i - width - 1] +
        rawGray[i - width + 1] -
        2 * rawGray[i - 1] +
        2 * rawGray[i + 1] -
        rawGray[i + width - 1] +
        rawGray[i + width + 1];
      const gy =
        -rawGray[i - width - 1] -
        2 * rawGray[i - width] -
        rawGray[i - width + 1] +
        rawGray[i + width - 1] +
        2 * rawGray[i + width] +
        rawGray[i + width + 1];
      gradSum += Math.hypot(gx, gy) * 0.25;
      gradCount++;
    }
  }
  const sharpnessGradient = gradCount > 0 ? gradSum / gradCount : 0;

  let qualityFlag: ImageQualityMetrics['qualityFlag'] = 'GOOD';
  if (meanBrightness < 42) qualityFlag = 'DARK';
  else if (contrastP95MinusP5 < 32) qualityFlag = 'LOW_CONTRAST';
  else if (sharpnessGradient < 4.5) qualityFlag = 'BLURRY';

  // 1. Laser dot detection & scale calibration
  const laser = detectLaserDots(width, height, rgba);
  const laserScale = laser ? 50.0 / laser.distancePx : null;
  const laserValid = laserScale !== null && laserScale >= 0.01 && laserScale <= 5.0;

  let calibrationSource: CalibrationSource = 'default_fallback';
  let calibrationMmPerPx = 0.25 * downscaleFactor;
  if (
    options.calibration_mm_per_px !== undefined &&
    Number.isFinite(options.calibration_mm_per_px) &&
    options.calibration_mm_per_px >= 0.01 &&
    options.calibration_mm_per_px <= 5.0
  ) {
    calibrationSource = 'operator_scale';
    calibrationMmPerPx = Number((options.calibration_mm_per_px * downscaleFactor).toFixed(4));
  } else if (laserValid && laserScale !== null) {
    calibrationSource = 'laser_50mm_auto';
    calibrationMmPerPx = Number(laserScale.toFixed(4));
  } else {
    calibrationMmPerPx = Number(calibrationMmPerPx.toFixed(4));
  }

  // 2. Auto dark-ridge detection on integral image (4% border mask + laser halo exclusion)
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += enhancedGray[y * width + x];
      integral[(y + 1) * (width + 1) + (x + 1)] =
        integral[y * (width + 1) + (x + 1)] + rowSum;
    }
  }
  const boxMean = (x: number, y: number, r: number): number => {
    const x0 = Math.max(0, x - r);
    const y0 = Math.max(0, y - r);
    const x1 = Math.min(width - 1, x + r);
    const y1 = Math.min(height - 1, y + r);
    const area = (x1 - x0 + 1) * (y1 - y0 + 1);
    const stride = width + 1;
    const sum =
      integral[(y1 + 1) * stride + (x1 + 1)] -
      integral[y0 * stride + (x1 + 1)] -
      integral[(y1 + 1) * stride + x0] +
      integral[y0 * stride + x0];
    return sum / area;
  };

  const marginX = Math.max(2, Math.floor(width * 0.04));
  const marginY = Math.max(2, Math.floor(height * 0.04));
  const boxRadius = Math.max(10, Math.min(28, Math.round(Math.min(width, height) * 0.035)));
  const laserExclR = Math.max(12, Math.round(Math.min(width, height) * 0.055));
  const laserExclR2 = laserExclR * laserExclR;

  const darkMask = new Uint8Array(totalPx);
  const darkThresh = Math.max(22, Math.min(54, contrastP95MinusP5 * 0.45));

  for (let y = marginY; y < height - marginY; y++) {
    for (let x = marginX; x < width - marginX; x++) {
      if (laser) {
        const d0 = (x - laser.dots[0][0]) ** 2 + (y - laser.dots[0][1]) ** 2;
        const d1 = (x - laser.dots[1][0]) ** 2 + (y - laser.dots[1][1]) ** 2;
        if (d0 <= laserExclR2 || d1 <= laserExclR2) continue;
      }
      const i = y * width + x;
      const localM = boxMean(x, y, boxRadius);
      if (
        localM - enhancedGray[i] >= darkThresh &&
        enhancedGray[i] < Math.min(185, localM * 0.78)
      ) {
        darkMask[i] = 1;
      }
    }
  }

  // Extract 8-connected components and rank by elongated span * sqrt(area)
  const visited = new Uint8Array(totalPx);
  const queue = new Int32Array(totalPx);
  const dx8 = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy8 = [-1, -1, -1, 0, 0, 1, 1, 1];
  const minCompArea = Math.max(16, Math.round(totalPx * 0.0002));

  interface CompInfo {
    coords: number[];
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    score: number;
  }
  const components: CompInfo[] = [];

  for (let idx = 0; idx < totalPx; idx++) {
    if (darkMask[idx] === 0 || visited[idx] === 1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = idx;
    visited[idx] = 1;
    const coords: number[] = [];
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;

    while (head < tail) {
      const cur = queue[head++];
      coords.push(cur);
      const cx = cur % width;
      const cy = (cur - cx) / width;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      for (let d = 0; d < 8; d++) {
        const nx = cx + dx8[d];
        const ny = cy + dy8[d];
        if (nx >= marginX && nx < width - marginX && ny >= marginY && ny < height - marginY) {
          const nIdx = ny * width + nx;
          if (darkMask[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }
    }

    if (coords.length < minCompArea || coords.length > totalPx * 0.3) continue;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const fill = coords.length / Math.max(1, bw * bh);
    const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
    if (fill > 0.78 && aspect < 1.8) continue;

    const span = Math.hypot(bw, bh);
    const elongationBoost = 0.65 + 0.35 * Math.min(3.5, aspect / 2);
    components.push({
      coords,
      minX,
      maxX,
      minY,
      maxY,
      score: span * Math.sqrt(coords.length) * elongationBoost,
    });
  }

  components.sort((a, b) => b.score - a.score);

  const candidates: CandidateRegion[] = components.slice(0, 6).map((c, idx) => {
    const wPx = Math.max(4, c.maxX - c.minX + 1);
    const hPx = Math.max(4, c.maxY - c.minY + 1);
    const estWidth = Number((c.coords.length / Math.max(1, Math.max(wPx, hPx))).toFixed(2));
    return {
      id: `CAND-${idx + 1}`,
      xPx: c.minX,
      yPx: c.minY,
      wPx,
      hPx,
      xNorm: Number((c.minX / width).toFixed(4)),
      yNorm: Number((c.minY / height).toFixed(4)),
      wNorm: Number((wPx / width).toFixed(4)),
      hNorm: Number((hPx / height).toFixed(4)),
      areaPx: c.coords.length,
      estimatedWidthPx: estWidth,
      confidenceScore: Number(Math.min(0.96, Math.max(0.25, c.score / 2500)).toFixed(2)),
    };
  });
  const totalCandidateAreaPx = components.reduce((acc, c) => acc + c.coords.length, 0);

  // 3. Centerline Selection (operator trace OR multi-bin median polyline)
  let traceSource: TraceSource = 'auto_centerline';
  let centerlineNorm: [number, number][] = [];

  if (options.trace && options.trace.length >= 2 && options.trace.length <= 64) {
    traceSource = 'operator_trace';
    centerlineNorm = options.trace.map(([nx, ny]) => [
      Math.max(0, Math.min(1, Number(nx))),
      Math.max(0, Math.min(1, Number(ny))),
    ]);
  } else if (components.length > 0 && options.auto_detect !== false) {
    const best = components[0];
    const bw = best.maxX - best.minX + 1;
    const bh = best.maxY - best.minY + 1;
    const horiz = bw >= bh;
    const spanLen = Math.max(1, horiz ? bw : bh);
    const bins = Math.min(20, Math.max(12, Math.round(spanLen / 18)));
    const spanStart = horiz ? best.minX : best.minY;
    const buckets: number[][] = Array.from({ length: bins }, () => []);

    for (const cIdx of best.coords) {
      const cx = cIdx % width;
      const cy = (cIdx - cx) / width;
      const majorVal = horiz ? cx : cy;
      const minorVal = horiz ? cy : cx;
      const b = Math.min(bins - 1, Math.max(0, Math.floor(((majorVal - spanStart) / spanLen) * bins)));
      buckets[b].push(minorVal);
    }

    for (let b = 0; b < bins; b++) {
      if (buckets[b].length === 0) continue;
      buckets[b].sort((a, c) => a - c);
      const medMinor = percentile(buckets[b], 0.5);
      const centerMajor = spanStart + ((b + 0.5) / bins) * spanLen;
      const px = horiz ? centerMajor : medMinor;
      const py = horiz ? medMinor : centerMajor;
      centerlineNorm.push([
        Number(Math.max(0, Math.min(1, px / width)).toFixed(4)),
        Number(Math.max(0, Math.min(1, py / height)).toFixed(4)),
      ]);
    }
  }

  if (centerlineNorm.length < 2) {
    // Graceful horizontal centerline fallback across mid-frame if no prominent ridge isolated
    centerlineNorm = [
      [0.2, 0.5],
      [0.8, 0.5],
    ];
  }

  const centerlinePx: [number, number][] = centerlineNorm.map(([nx, ny]) => [
    nx * (width - 1),
    ny * (height - 1),
  ]);
  const resampledPx = resamplePolylinePx(centerlinePx, 3);

  // Compute total physical arc length in pixels
  let totalLengthPx = 0;
  for (let i = 0; i < centerlinePx.length - 1; i++) {
    totalLengthPx += Math.hypot(
      centerlinePx[i + 1][0] - centerlinePx[i][0],
      centerlinePx[i + 1][1] - centerlinePx[i][1],
    );
  }

  // 4. Perpendicular half-prominence width profiling
  const halfSearch = Math.max(12, Math.min(48, Math.round(0.06 * Math.min(width, height))));
  const minDepthProminence = traceSource === 'operator_trace' ? 8 : 12;
  const validWidthsPx: number[] = [];
  const depthsProm: number[] = [];
  const validTickCoords: { x1: number; y1: number; x2: number; y2: number }[] = [];

  for (let i = 0; i < resampledPx.length; i++) {
    const prev = resampledPx[Math.max(0, i - 1)];
    const next = resampledPx[Math.min(resampledPx.length - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const dLen = Math.hypot(dx, dy);
    if (dLen < 1e-4) continue;
    const tx = dx / dLen;
    const ty = dy / dLen;
    const nx = -ty;
    const ny = tx;

    const cx = resampledPx[i][0];
    const cy = resampledPx[i][1];

    const samples: number[] = [];
    for (let s = -halfSearch; s <= halfSearch; s++) {
      samples.push(sampleBilinear(enhancedGray, width, height, cx + nx * s, cy + ny * s));
    }

    const outerCount = Math.max(2, Math.floor(halfSearch * 0.25));
    const shoulders = [
      ...samples.slice(0, outerCount),
      ...samples.slice(samples.length - outerCount),
    ].sort((a, b) => a - b);
    const shoulderLevel = percentile(shoulders, 0.5);

    const centerIdx = halfSearch;
    const searchRadius = Math.max(3, Math.floor(halfSearch * 0.45));
    let minIdx = centerIdx;
    let trough = samples[centerIdx];
    for (let k = centerIdx - searchRadius; k <= centerIdx + searchRadius; k++) {
      if (samples[k] < trough) {
        trough = samples[k];
        minIdx = k;
      }
    }

    const depth = shoulderLevel - trough;
    if (depth < minDepthProminence) continue;

    const target = trough + 0.5 * depth;

    let sLeft = -(minIdx - centerIdx);
    let foundLeft = false;
    for (let k = minIdx - 1; k >= 0; k--) {
      if (samples[k] >= target) {
        const denom = Math.max(1e-4, samples[k] - samples[k + 1]);
        const frac = (target - samples[k + 1]) / denom;
        const idxCrossing = k + 1 - Math.max(0, Math.min(1, frac));
        sLeft = idxCrossing - centerIdx;
        foundLeft = true;
        break;
      }
    }

    let sRight = minIdx - centerIdx;
    let foundRight = false;
    for (let k = minIdx + 1; k < samples.length; k++) {
      if (samples[k] >= target) {
        const denom = Math.max(1e-4, samples[k] - samples[k - 1]);
        const frac = (target - samples[k - 1]) / denom;
        const idxCrossing = k - 1 + Math.max(0, Math.min(1, frac));
        sRight = idxCrossing - centerIdx;
        foundRight = true;
        break;
      }
    }

    if (!foundLeft || !foundRight) continue;
    const widthPx = Math.max(0.5, sRight - sLeft);
    validWidthsPx.push(widthPx);
    depthsProm.push(depth);

    if (i % 3 === 0) {
      validTickCoords.push({
        x1: cx + nx * sLeft,
        y1: cy + ny * sLeft,
        x2: cx + nx * sRight,
        y2: cy + ny * sRight,
      });
    }
  }

  const validRatio = resampledPx.length > 0 ? validWidthsPx.length / resampledPx.length : 0;
  const sortedWidths = [...validWidthsPx].sort((a, b) => a - b);
  const medianWidthPx = sortedWidths.length > 0 ? Number(percentile(sortedWidths, 0.5).toFixed(2)) : 0;
  const p90WidthPx = sortedWidths.length > 0 ? Number(percentile(sortedWidths, 0.9).toFixed(2)) : 0;

  const crackMedianWidthMm = Number((medianWidthPx * calibrationMmPerPx).toFixed(3));
  const crackMaxWidthMm = Number((p90WidthPx * calibrationMmPerPx).toFixed(3));
  const crackTotalLengthCm = Number(((totalLengthPx * calibrationMmPerPx) / 10).toFixed(2));
  const crackAreaCm2 = Number(((crackMedianWidthMm / 10) * crackTotalLengthCm).toFixed(3));

  const meanDepth =
    depthsProm.length > 0 ? depthsProm.reduce((a, b) => a + b, 0) / depthsProm.length : 0;
  const confidence = Math.round(
    Math.max(
      5,
      Math.min(
        99,
        validRatio * 45 +
          Math.min(1, meanDepth / 60) * 30 +
          (calibrationSource === 'laser_50mm_auto' ? 15 : 5) +
          Math.min(1, validWidthsPx.length / 20) * 10,
      ),
    ),
  );

  const status: LocalAnalysisOutput['status'] =
    validRatio >= 0.3 && medianWidthPx >= 0.8 && resampledPx.length >= 3
      ? 'COMPLETED'
      : 'REVIEW_REQUIRED';

  const waterDepthM = Number(
    Math.max(0.1, Math.min(50, options.water_depth_m ?? 2.5)).toFixed(2),
  );
  const hydraulics = computeTorricelliHydraulics(crackAreaCm2, waterDepthM);
  const risk = computeCompositeRiskIndex({
    maxWidthMm: crackMaxWidthMm,
    waterLossLitersPerDay: hydraulics.water_loss_liters_per_day,
    crackAreaCm2,
    waterDepthM,
  });

  const limitations: string[] = [];
  if (calibrationSource === 'default_fallback') {
    limitations.push(
      'No twin 50 mm green laser dots detected; using 0.25 mm/px fallback scale — physical laser calibration required before engineering sign-off.',
    );
  }
  if (status === 'REVIEW_REQUIRED') {
    limitations.push(
      `Low valid perpendicular profile ratio (${(validRatio * 100).toFixed(0)}%) — trace centerline manually or improve underwater lighting.`,
    );
  }
  if (qualityFlag !== 'GOOD') {
    limitations.push(`Image quality flag: ${qualityFlag} (mean luminance ${meanBrightness.toFixed(1)}).`);
  }
  limitations.push(
    'Preliminary visual screening only; does not replace certified civil engineering inspection or ultrasonic NDT.',
  );

  // 5. Annotated JPEG Overlay via sharp SVG composite on normalized dimensions
  const polylineSvgPts = centerlinePx.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const ticksSvg = validTickCoords
    .map(
      (t) =>
        `<line x1="${t.x1.toFixed(1)}" y1="${t.y1.toFixed(1)}" x2="${t.x2.toFixed(1)}" y2="${t.y2.toFixed(1)}" stroke="#F97316" stroke-width="1.8" stroke-linecap="round" />`,
    )
    .join('');

  const laserSvg = laser
    ? `
      <line x1="${laser.dots[0][0]}" y1="${laser.dots[0][1]}" x2="${laser.dots[1][0]}" y2="${laser.dots[1][1]}" stroke="#4ADE80" stroke-width="1.5" stroke-dasharray="4 3" />
      <circle cx="${laser.dots[0][0]}" cy="${laser.dots[0][1]}" r="8" fill="none" stroke="#4ADE80" stroke-width="2" />
      <circle cx="${laser.dots[1][0]}" cy="${laser.dots[1][1]}" r="8" fill="none" stroke="#4ADE80" stroke-width="2" />
    `
    : '';

  const calTag =
    calibrationSource === 'laser_50mm_auto'
      ? '50mm Laser'
      : calibrationSource === 'operator_scale'
        ? 'Manual Cal'
        : 'Est 0.25/px';
  const hudText = `${risk.risk_tier} (${risk.risk_index}) | P90 ${crackMaxWidthMm.toFixed(2)}mm | ${hydraulics.water_loss_liters_per_day.toFixed(0)} L/d | ${calTag}`;
  const maxHudW = Math.max(120, width - 16);
  const hudFontSize = Math.max(8, Math.min(15, Math.floor((maxHudW - 14) / Math.max(1, hudText.length * 0.62))));
  const hudBoxW = Math.min(width - 12, Math.round(hudText.length * hudFontSize * 0.62 + 16));
  const hudBoxH = hudFontSize + 10;
  const overlaySvg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      ${laserSvg}
      <polyline points="${polylineSvgPts}" fill="none" stroke="#22D3EE" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      ${ticksSvg}
      <rect x="6" y="${height - hudBoxH - 4}" width="${hudBoxW}" height="${hudBoxH}" rx="4" fill="#070B12" fill-opacity="0.86" />
      <text x="12" y="${height - 9}" font-family="monospace" font-size="${hudFontSize}" font-weight="bold" fill="#F8FAFC">${escapeXml(hudText)}</text>
    </svg>
  `;

  const annotatedBuffer = await sharp(workingPngBuffer)
    .composite([{ input: Buffer.from(overlaySvg), top: 0, left: 0 }])
    .jpeg({ quality: 88 })
    .toBuffer();

  return {
    status,
    calibrationMode: calibrationSource === 'laser_50mm_auto' ? 'laser-50mm-calibrated' : 'uncalibrated-px',
    calibration_source: calibrationSource,
    calibration_mm_per_px: calibrationMmPerPx,
    dotDistancePx: laser?.distancePx,
    laser_dots_px: laser?.dots ?? null,
    trace_source: traceSource,
    centerline: centerlineNorm,
    crack_median_width_mm: crackMedianWidthMm,
    crack_max_width_mm: crackMaxWidthMm,
    crack_total_length_cm: crackTotalLengthCm,
    crack_area_cm2: crackAreaCm2,
    median_width_px: medianWidthPx,
    p90_width_px: p90WidthPx,
    valid_profile_ratio: Number(validRatio.toFixed(3)),
    confidence,
    water_depth_m: waterDepthM,
    water_loss_liters_per_day: hydraulics.water_loss_liters_per_day,
    annual_loss_inr: hydraulics.annual_loss_inr,
    risk_index: risk.risk_index,
    risk_tier: risk.risk_tier,
    candidateCount: components.length,
    totalCandidateAreaPx,
    candidates,
    quality: {
      widthPx: width,
      heightPx: height,
      meanBrightness: Number(meanBrightness.toFixed(1)),
      contrastP95MinusP5: Number(contrastP95MinusP5.toFixed(1)),
      sharpnessGradient: Number(sharpnessGradient.toFixed(2)),
      qualityFlag,
    },
    screeningLabel:
      components.length > 0
        ? `Measured P90 ${crackMaxWidthMm.toFixed(2)} mm (${risk.risk_tier} risk, ${hydraulics.water_loss_liters_per_day.toFixed(0)} L/day est. seepage).`
        : 'Preliminary visual screening: low ridge prominence; trace manually if a crack is visible.',
    limitations,
    annotatedBuffer,
  };
}
