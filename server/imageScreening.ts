import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import {
  AllowedContentType,
  CandidateRegion,
  ImageQualityMetrics,
  MAX_IMAGE_DIMENSION,
  MAX_UPLOAD_BYTES,
  MIN_IMAGE_DIMENSION,
  MIN_UPLOAD_BYTES,
} from '../src/lib/inspectionContract';

export interface DecodedImage {
  width: number;
  height: number;
  /** RGBA flat buffer: 4 bytes per pixel */
  data: Uint8Array;
  contentType: AllowedContentType;
}

export interface ScreeningOutput {
  calibrationMode: 'laser-50mm-calibrated' | 'uncalibrated-px';
  screeningLabel: string;
  dotDistancePx?: number;
  scaleMmPerPx?: number;
  crackWidthPx: number;
  maxCandidateWidthPx: number;
  widthMm?: number;
  candidateCount: number;
  totalCandidateAreaPx: number;
  candidates: CandidateRegion[];
  quality: ImageQualityMetrics;
}

export function detectImageMagicType(buffer: Buffer): AllowedContentType | null {
  if (buffer.length < 12) return null;
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG SOI + marker: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

export function decodeAndValidateImage(
  buffer: Buffer,
  expectedContentType?: AllowedContentType,
): DecodedImage {
  if (buffer.length < MIN_UPLOAD_BYTES) {
    throw new Error(`Uploaded file is below minimum ${MIN_UPLOAD_BYTES} bytes.`);
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`Uploaded file exceeds maximum ${MAX_UPLOAD_BYTES} bytes.`);
  }

  const magicType = detectImageMagicType(buffer);
  if (!magicType) {
    throw new Error('File magic bytes do not match a valid PNG or JPEG image.');
  }
  if (expectedContentType && magicType !== expectedContentType) {
    throw new Error(`Declared Content-Type (${expectedContentType}) does not match file signature (${magicType}).`);
  }

  let width = 0;
  let height = 0;
  let data: Uint8Array;

  if (magicType === 'image/png') {
    const parsed = PNG.sync.read(buffer);
    width = parsed.width;
    height = parsed.height;
    data = new Uint8Array(parsed.data.buffer, parsed.data.byteOffset, parsed.data.byteLength);
  } else {
    const decoded = jpeg.decode(buffer, { useTArray: true, formatAsRGBA: true });
    width = decoded.width;
    height = decoded.height;
    data = decoded.data;
  }

  if (
    width < MIN_IMAGE_DIMENSION ||
    height < MIN_IMAGE_DIMENSION ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION
  ) {
    throw new Error(
      `Image resolution ${width}×${height} is outside the allowed ${MIN_IMAGE_DIMENSION}–${MAX_IMAGE_DIMENSION} px range.`,
    );
  }

  return { width, height, data, contentType: magicType };
}

interface LaserDotCentroid {
  x: number;
  y: number;
  area: number;
  peakGreen: number;
}

/**
 * Looks for genuine twin green 50 mm laser dots inside the full-resolution RGBA buffer.
 * Returns null unless two distinct bright green centroids are detected cleanly.
 */
function detectTwinGreenLaserDots(
  width: number,
  height: number,
  rgba: Uint8Array,
): { dotDistancePx: number; pair: [LaserDotCentroid, LaserDotCentroid] } | null {
  const total = width * height;
  const mask = new Uint8Array(total);

  for (let i = 0; i < total; i++) {
    const off = i * 4;
    const r = rgba[off];
    const g = rgba[off + 1];
    const b = rgba[off + 2];
    // Green laser spots have strong green channel clearly dominating red and blue
    if (g >= 165 && g - Math.max(r, b) >= 50) {
      mask[i] = 1;
    }
  }

  const visited = new Uint8Array(total);
  const blobs: LaserDotCentroid[] = [];
  const queue = new Int32Array(total);

  for (let idx = 0; idx < total; idx++) {
    if (mask[idx] === 0 || visited[idx] === 1) continue;

    let qHead = 0;
    let qTail = 0;
    queue[qTail++] = idx;
    visited[idx] = 1;

    let sumX = 0;
    let sumY = 0;
    let area = 0;
    let peakGreen = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;

    while (qHead < qTail) {
      const cur = queue[qHead++];
      const x = cur % width;
      const y = (cur - x) / width;

      sumX += x;
      sumY += y;
      area += 1;
      const gVal = rgba[cur * 4 + 1];
      if (gVal > peakGreen) peakGreen = gVal;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (area > 1200) break;

      const neighbors = [
        x > 0 ? cur - 1 : -1,
        x + 1 < width ? cur + 1 : -1,
        y > 0 ? cur - width : -1,
        y + 1 < height ? cur + width : -1,
      ];
      for (const n of neighbors) {
        if (n >= 0 && mask[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          queue[qTail++] = n;
        }
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
    if (area >= 6 && area <= 900 && aspect <= 2.6) {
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
  const top = blobs.slice(0, 6);

  let bestPair: [LaserDotCentroid, LaserDotCentroid] | null = null;
  let bestScore = -1;

  for (let i = 0; i < top.length; i++) {
    for (let j = i + 1; j < top.length; j++) {
      const a = top[i];
      const b = top[j];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const areaRatio = Math.min(a.area, b.area) / Math.max(a.area, b.area);
      if (dist >= 25 && dist <= Math.max(width, height) * 0.85 && areaRatio >= 0.35) {
        const score = (a.area + b.area) * areaRatio;
        if (score > bestScore) {
          bestScore = score;
          bestPair = [a, b];
        }
      }
    }
  }

  if (!bestPair) return null;
  const dist = Math.hypot(bestPair[0].x - bestPair[1].x, bestPair[0].y - bestPair[1].y);
  return { dotDistancePx: Math.round(dist * 10) / 10, pair: bestPair };
}

/**
 * Deterministic pixel-level underwater structural visual screening.
 * Computes quality metrics, local-contrast dark-ridge segmentation, 8-connected components,
 * width percentiles in pixels, and optional 50 mm laser-dot scale calibration.
 */
export function runDeterministicImageScreening(decoded: DecodedImage): ScreeningOutput {
  const { width, height, data } = decoded;
  const maxWorkDim = 640;
  const scaleFactor = Math.max(1, Math.max(width, height) / maxWorkDim);
  const workW = Math.max(64, Math.round(width / scaleFactor));
  const workH = Math.max(64, Math.round(height / scaleFactor));
  const pxScaleX = width / workW;
  const pxScaleY = height / workH;
  const avgPxScale = (pxScaleX + pxScaleY) / 2;

  const workTotal = workW * workH;
  const lum = new Float32Array(workTotal);
  const hist = new Int32Array(256);

  let lumSum = 0;
  for (let wy = 0; wy < workH; wy++) {
    const sy = Math.min(height - 1, Math.floor((wy + 0.5) * pxScaleY));
    for (let wx = 0; wx < workW; wx++) {
      const sx = Math.min(width - 1, Math.floor((wx + 0.5) * pxScaleX));
      const off = (sy * width + sx) * 4;
      const yVal = 0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2];
      const idx = wy * workW + wx;
      lum[idx] = yVal;
      lumSum += yVal;
      const bin = Math.max(0, Math.min(255, Math.round(yVal)));
      hist[bin] += 1;
    }
  }

  const meanBrightness = lumSum / workTotal;

  // Contrast (P95 - P5)
  const p5Target = Math.floor(workTotal * 0.05);
  const p95Target = Math.floor(workTotal * 0.95);
  let cum = 0;
  let p5 = 0;
  let p95 = 255;
  let foundP5 = false;
  for (let b = 0; b < 256; b++) {
    cum += hist[b];
    if (!foundP5 && cum >= p5Target) {
      p5 = b;
      foundP5 = true;
    }
    if (cum >= p95Target) {
      p95 = b;
      break;
    }
  }
  const contrastP95MinusP5 = Math.max(0, p95 - p5);

  // Integral image for O(1) 11x11 local background mean
  const integral = new Float64Array((workW + 1) * (workH + 1));
  for (let y = 0; y < workH; y++) {
    let rowSum = 0;
    for (let x = 0; x < workW; x++) {
      rowSum += lum[y * workW + x];
      integral[(y + 1) * (workW + 1) + (x + 1)] =
        integral[y * (workW + 1) + (x + 1)] + rowSum;
    }
  }

  const boxMean = (x: number, y: number, radius: number): number => {
    const x0 = Math.max(0, x - radius);
    const y0 = Math.max(0, y - radius);
    const x1 = Math.min(workW - 1, x + radius);
    const y1 = Math.min(workH - 1, y + radius);
    const area = (x1 - x0 + 1) * (y1 - y0 + 1);
    const stride = workW + 1;
    const sum =
      integral[(y1 + 1) * stride + (x1 + 1)] -
      integral[y0 * stride + (x1 + 1)] -
      integral[(y1 + 1) * stride + x0] +
      integral[y0 * stride + x0];
    return sum / area;
  };

  // Sobel gradient energy + dark-ridge candidate mask
  const gradSumCount = { sum: 0, count: 0 };
  const candidateMask = new Uint8Array(workTotal);
  const localDarkThreshold = Math.max(11, Math.min(26, contrastP95MinusP5 * 0.16));

  for (let y = 1; y < workH - 1; y++) {
    for (let x = 1; x < workW - 1; x++) {
      const i = y * workW + x;
      const gx =
        -lum[i - workW - 1] +
        lum[i - workW + 1] -
        2 * lum[i - 1] +
        2 * lum[i + 1] -
        lum[i + workW - 1] +
        lum[i + workW + 1];
      const gy =
        -lum[i - workW - 1] -
        2 * lum[i - workW] -
        lum[i - workW + 1] +
        lum[i + workW - 1] +
        2 * lum[i + workW] +
        lum[i + workW + 1];
      const mag = Math.hypot(gx, gy) * 0.25;
      gradSumCount.sum += mag;
      gradSumCount.count += 1;

      const localMean = boxMean(x, y, 7);
      const localDrop = localMean - lum[i];
      if (localDrop >= localDarkThreshold && lum[i] < Math.min(205, localMean * 0.88)) {
        candidateMask[i] = 1;
      }
    }
  }

  const sharpnessGradient =
    gradSumCount.count > 0 ? gradSumCount.sum / gradSumCount.count : 0;

  let qualityFlag: ImageQualityMetrics['qualityFlag'] = 'GOOD';
  if (meanBrightness < 42) {
    qualityFlag = 'DARK';
  } else if (contrastP95MinusP5 < 32) {
    qualityFlag = 'LOW_CONTRAST';
  } else if (sharpnessGradient < 4.5) {
    qualityFlag = 'BLURRY';
  }

  // 8-connected components on candidateMask
  const visited = new Uint8Array(workTotal);
  const queue = new Int32Array(workTotal);
  const minAreaWork = Math.max(10, Math.round(18 / (avgPxScale * avgPxScale)));

  interface RawComponent {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    areaWork: number;
    widthSamplesWork: number[];
    meanDarkDrop: number;
  }

  const rawComponents: RawComponent[] = [];
  const dx8 = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy8 = [-1, -1, -1, 0, 0, 1, 1, 1];

  for (let idx = 0; idx < workTotal; idx++) {
    if (candidateMask[idx] === 0 || visited[idx] === 1) continue;

    let qHead = 0;
    let qTail = 0;
    queue[qTail++] = idx;
    visited[idx] = 1;

    const coords: number[] = [];
    let minX = workW;
    let maxX = 0;
    let minY = workH;
    let maxY = 0;
    let darkDropSum = 0;

    while (qHead < qTail) {
      const cur = queue[qHead++];
      coords.push(cur);
      const cx = cur % workW;
      const cy = (cur - cx) / workW;

      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      darkDropSum += Math.max(0, boxMean(cx, cy, 7) - lum[cur]);

      for (let d = 0; d < 8; d++) {
        const nx = cx + dx8[d];
        const ny = cy + dy8[d];
        if (nx >= 0 && nx < workW && ny >= 0 && ny < workH) {
          const nIdx = ny * workW + nx;
          if (candidateMask[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[qTail++] = nIdx;
          }
        }
      }
    }

    const bboxW = maxX - minX + 1;
    const bboxH = maxY - minY + 1;
    // Filter out tiny isolated speckles or massive uniform shadow blocks (>35% of frame)
    if (coords.length < minAreaWork || coords.length > workTotal * 0.35) continue;

    const fillRatio = coords.length / Math.max(1, bboxW * bboxH);
    const aspectRatio = Math.max(bboxW, bboxH) / Math.max(1, Math.min(bboxW, bboxH));
    // Keep crack-like elongated or irregular thin structures; ignore solid rectangles
    if (fillRatio > 0.78 && aspectRatio < 1.8) continue;

    // Estimate transverse thickness along dominant axis
    const horizontalMajor = bboxW >= bboxH;
    const sliceRuns = new Map<number, number>();
    for (const cIdx of coords) {
      const cx = cIdx % workW;
      const cy = (cIdx - cx) / workW;
      const sliceKey = horizontalMajor ? cx : cy;
      sliceRuns.set(sliceKey, (sliceRuns.get(sliceKey) ?? 0) + 1);
    }
    const widthSamplesWork = Array.from(sliceRuns.values()).filter((v) => v >= 1);

    rawComponents.push({
      minX,
      maxX,
      minY,
      maxY,
      areaWork: coords.length,
      widthSamplesWork,
      meanDarkDrop: darkDropSum / coords.length,
    });
  }

  rawComponents.sort((a, b) => b.areaWork - a.areaWork);

  const allWidthSamplesPx: number[] = [];
  let totalCandidateAreaPx = 0;

  const candidates: CandidateRegion[] = rawComponents.slice(0, 6).map((comp, index) => {
    const sortedSamples = [...comp.widthSamplesWork].sort((a, b) => a - b);
    const p95Work =
      sortedSamples[Math.min(sortedSamples.length - 1, Math.floor(sortedSamples.length * 0.95))] ??
      1;
    const estimatedWidthPx = Number((p95Work * avgPxScale).toFixed(2));

    for (const s of comp.widthSamplesWork) {
      allWidthSamplesPx.push(Number((s * avgPxScale).toFixed(2)));
    }
    const areaOriginalPx = Math.round(comp.areaWork * pxScaleX * pxScaleY);
    totalCandidateAreaPx += areaOriginalPx;

    const xPx = Math.round(comp.minX * pxScaleX);
    const yPx = Math.round(comp.minY * pxScaleY);
    const wPx = Math.max(4, Math.round((comp.maxX - comp.minX + 1) * pxScaleX));
    const hPx = Math.max(4, Math.round((comp.maxY - comp.minY + 1) * pxScaleY));

    const aspectScore = Math.min(
      1,
      Math.max(wPx, hPx) / Math.max(1, Math.min(wPx, hPx)) / 4,
    );
    const contrastScore = Math.min(1, comp.meanDarkDrop / 45);
    const confidenceScore = Number(
      Math.max(0.2, Math.min(0.96, 0.45 * contrastScore + 0.55 * aspectScore)).toFixed(2),
    );

    return {
      id: `CAND-${index + 1}`,
      xPx,
      yPx,
      wPx,
      hPx,
      xNorm: Number((xPx / width).toFixed(4)),
      yNorm: Number((yPx / height).toFixed(4)),
      wNorm: Number((wPx / width).toFixed(4)),
      hNorm: Number((hPx / height).toFixed(4)),
      areaPx: areaOriginalPx,
      estimatedWidthPx,
      confidenceScore,
    };
  });

  for (const comp of rawComponents.slice(6)) {
    totalCandidateAreaPx += Math.round(comp.areaWork * pxScaleX * pxScaleY);
    for (const s of comp.widthSamplesWork) {
      allWidthSamplesPx.push(Number((s * avgPxScale).toFixed(2)));
    }
  }

  allWidthSamplesPx.sort((a, b) => a - b);
  const crackWidthPx =
    allWidthSamplesPx.length > 0
      ? allWidthSamplesPx[
          Math.min(allWidthSamplesPx.length - 1, Math.floor(allWidthSamplesPx.length * 0.95))
        ]
      : 0;
  const maxCandidateWidthPx =
    allWidthSamplesPx.length > 0 ? allWidthSamplesPx[allWidthSamplesPx.length - 1] : 0;

  // Check for real 50 mm green laser dots
  const laserPair = detectTwinGreenLaserDots(width, height, data);
  const calibrationMode: ScreeningOutput['calibrationMode'] = laserPair
    ? 'laser-50mm-calibrated'
    : 'uncalibrated-px';
  const scaleMmPerPx = laserPair
    ? Number((50 / laserPair.dotDistancePx).toFixed(4))
    : undefined;
  const widthMm =
    laserPair && scaleMmPerPx !== undefined && crackWidthPx > 0
      ? Number((crackWidthPx * scaleMmPerPx).toFixed(2))
      : undefined;

  return {
    calibrationMode,
    screeningLabel:
      rawComponents.length > 0
        ? 'Preliminary visual screening: crack-like dark linear candidates detected (requires engineering review).'
        : 'Preliminary visual screening: no prominent crack-like dark linear candidates isolated above local background.',
    dotDistancePx: laserPair?.dotDistancePx,
    scaleMmPerPx,
    crackWidthPx,
    maxCandidateWidthPx,
    widthMm,
    candidateCount: rawComponents.length,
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
  };
}
