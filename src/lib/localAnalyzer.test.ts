import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {
  analyzeImageBuffer,
  computeComparisonMetrics,
  computeCompositeRiskIndex,
  computeTorricelliHydraulics,
} from './localAnalyzer';
import { RealInspectionResult } from './inspectionContract';

async function buildConcreteTestJpeg(options: {
  width: number;
  height: number;
  crackHalfWidthPx: number;
  withGreenLasers: boolean;
  dotSeparationPx?: number;
}): Promise<Buffer> {
  const { width, height, crackHalfWidthPx, withGreenLasers, dotSeparationPx = 100 } = options;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      const tex = ((x * 13 + y * 29) % 12) - 6;
      const base = 165 + tex;
      raw[idx] = base;
      raw[idx + 1] = base - 2;
      raw[idx + 2] = base - 4;
    }
  }

  // Dark horizontal crack across middle
  for (let x = 24; x < width - 24; x++) {
    const cy = height / 2;
    for (let y = Math.floor(cy - crackHalfWidthPx); y <= Math.ceil(cy + crackHalfWidthPx); y++) {
      if (y < 0 || y >= height) continue;
      const idx = (y * width + x) * 3;
      raw[idx] = 20;
      raw[idx + 1] = 22;
      raw[idx + 2] = 24;
    }
  }

  if (withGreenLasers) {
    const cx = Math.floor(width / 2);
    const y1 = Math.floor(height / 2 - dotSeparationPx / 2);
    const y2 = Math.floor(height / 2 + dotSeparationPx / 2);
    for (const dy of [y1, y2]) {
      for (let y = dy - 4; y <= dy + 4; y++) {
        for (let x = cx - 4; x <= cx + 4; x++) {
          if (Math.hypot(x - cx, y - dy) <= 3.6 && y >= 0 && y < height) {
            const idx = (y * width + x) * 3;
            raw[idx] = 15;
            raw[idx + 1] = 250;
            raw[idx + 2] = 35;
          }
        }
      }
    }
  }

  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

test('analyzeImageBuffer detects twin 50 mm green laser dots and measures half-prominence width + Torricelli seepage', async () => {
  const buf = await buildConcreteTestJpeg({
    width: 320,
    height: 240,
    crackHalfWidthPx: 2.0,
    withGreenLasers: true,
    dotSeparationPx: 100,
  });

  const out = await analyzeImageBuffer(buf, { water_depth_m: 4.0 });
  assert.equal(out.calibration_source, 'laser_50mm_auto');
  assert.ok(out.dotDistancePx && Math.abs(out.dotDistancePx - 100) <= 2);
  assert.ok(Math.abs(out.calibration_mm_per_px - 0.5) <= 0.02);
  assert.equal(out.trace_source, 'auto_centerline');
  assert.equal(out.status, 'COMPLETED');
  assert.ok(out.crack_median_width_mm > 1.0 && out.crack_median_width_mm < 4.0);
  assert.ok(out.crack_max_width_mm >= out.crack_median_width_mm);
  assert.ok(out.water_loss_liters_per_day > 0);
  assert.ok(out.risk_index > 0 && out.risk_index <= 100);
  assert.ok(out.annotatedBuffer.length > 500);
  // JPEG SOI marker check
  assert.equal(out.annotatedBuffer[0], 0xff);
  assert.equal(out.annotatedBuffer[1], 0xd8);
});

test('analyzeImageBuffer falls back to 0.25 mm/px and supports explicit operator trace override', async () => {
  const buf = await buildConcreteTestJpeg({
    width: 320,
    height: 240,
    crackHalfWidthPx: 2.0,
    withGreenLasers: false,
  });

  const out = await analyzeImageBuffer(buf, {
    trace: [
      [0.15, 0.5],
      [0.5, 0.5],
      [0.85, 0.5],
    ],
    water_depth_m: 2.5,
  });

  assert.equal(out.calibration_source, 'default_fallback');
  assert.equal(out.calibration_mm_per_px, 0.25);
  assert.equal(out.trace_source, 'operator_trace');
  assert.equal(out.status, 'COMPLETED');
  assert.ok(out.limitations.some((l) => /0\.25 mm\/px fallback/i.test(l)));
});

test('analyzeImageBuffer processes reference crack-c01-minor.jpg and crack-c04-critical.jpg accurately', async () => {
  const minor = await analyzeImageBuffer(
    fs.readFileSync(path.resolve(process.cwd(), 'public/samples/crack-c01-minor.jpg')),
    { water_depth_m: 2.0 },
  );
  const critical = await analyzeImageBuffer(
    fs.readFileSync(path.resolve(process.cwd(), 'public/samples/crack-c04-critical.jpg')),
    { water_depth_m: 6.0 },
  );

  assert.equal(minor.calibration_source, 'laser_50mm_auto');
  assert.equal(critical.calibration_source, 'laser_50mm_auto');
  assert.ok(
    critical.crack_max_width_mm > minor.crack_max_width_mm,
    `Expected critical P90 width (${critical.crack_max_width_mm}) > minor (${minor.crack_max_width_mm})`,
  );
  assert.ok(critical.risk_index > minor.risk_index);
});

test('Torricelli hydraulics, composite risk tiers, and comparison deltas compute deterministically', () => {
  const h = computeTorricelliHydraulics(2.0, 5.0);
  assert.ok(h.water_loss_liters_per_day > 100);
  assert.equal(h.annual_loss_inr, Math.round(h.water_loss_liters_per_day * 365 * 0.05));

  const lowRisk = computeCompositeRiskIndex({
    maxWidthMm: 0.2,
    waterLossLitersPerDay: 200,
    crackAreaCm2: 0.5,
    waterDepthM: 1.0,
  });
  assert.equal(lowRisk.risk_tier, 'LOW');

  const critRisk = computeCompositeRiskIndex({
    maxWidthMm: 2.2,
    waterLossLitersPerDay: 16000,
    crackAreaCm2: 45,
    waterDepthM: 9.0,
  });
  assert.equal(critRisk.risk_tier, 'CRITICAL');

  const base: RealInspectionResult = {
    id: 'insp_base',
    asset_id: 'DAM-WALL-A',
    status: 'COMPLETED',
    filename: 'a.jpg',
    crack_max_width_mm: 1.0,
    crack_area_cm2: 1.0,
    water_loss_liters_per_day: 1000,
    risk_index: 40,
    calibration_mm_per_px: 0.2,
    calibration_source: 'laser_50mm_auto',
    createdAt: '2026-11-01T00:00:00Z',
    source: 'real-api',
  };
  const follow: RealInspectionResult = {
    ...base,
    id: 'insp_follow',
    crack_max_width_mm: 1.5,
    crack_area_cm2: 1.6,
    water_loss_liters_per_day: 1600,
    risk_index: 58,
    calibration_mm_per_px: 0.3, // +50% scale drift
    createdAt: '2026-11-11T00:00:00Z',
  };

  const cmp = computeComparisonMetrics(base, follow);
  assert.equal(cmp.elapsed_days, 10);
  assert.equal(cmp.width_delta_mm, 0.5);
  assert.equal(cmp.width_growth_pct, 50);
  assert.equal(cmp.scale_mismatch_warning, true);
});

test('analyzeImageBuffer preserves minor crack accuracy on C-01 and handles high-resolution (>1600px) images cleanly', async () => {
  const c01 = await analyzeImageBuffer(
    fs.readFileSync(path.resolve(process.cwd(), 'public/samples/crack-c01-minor.jpg')),
    { water_depth_m: 3.2 },
  );
  assert.ok(
    c01.crack_max_width_mm < 1.1,
    `Expected C-01 minor P90 width (<1.1 mm), got ${c01.crack_max_width_mm}`,
  );
  assert.equal(c01.risk_tier, 'LOW');

  const highResBuf = await buildConcreteTestJpeg({
    width: 2400,
    height: 1800,
    crackHalfWidthPx: 8.0,
    withGreenLasers: true,
    dotSeparationPx: 600,
  });
  const highResOut = await analyzeImageBuffer(highResBuf, { water_depth_m: 2.5 });
  assert.equal(highResOut.status, 'COMPLETED');
  assert.equal(highResOut.calibration_source, 'laser_50mm_auto');
  assert.ok(highResOut.crack_max_width_mm > 0.5 && highResOut.crack_max_width_mm < 4.0);
  assert.equal(highResOut.annotatedBuffer[0], 0xff);
  assert.equal(highResOut.annotatedBuffer[1], 0xd8);
});

