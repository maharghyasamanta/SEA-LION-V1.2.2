import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  decodeAndValidateImage,
  runDeterministicImageScreening,
} from './imageScreening';
import { InspectionStore } from './inspectionStore';

function buildSyntheticConcretePng(options: {
  width: number;
  height: number;
  crackWidthPx: number;
  withGreenDots: boolean;
  dotSeparationPx?: number;
}): Buffer {
  const { width, height, crackWidthPx, withGreenDots, dotSeparationPx = 100 } = options;
  const png = new PNG({ width, height });

  // Mid-tone concrete surface
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const noise = ((x * 17 + y * 31) % 15) - 7;
      const base = 158 + noise;
      png.data[idx] = base;
      png.data[idx + 1] = base - 2;
      png.data[idx + 2] = base - 5;
      png.data[idx + 3] = 255;
    }
  }

  // Draw a jagged horizontal dark crack across the frame
  if (crackWidthPx > 0) {
    const half = crackWidthPx / 2;
    for (let x = 20; x < width - 20; x++) {
      const cy = height / 2 + Math.sin(x * 0.05) * 4;
      for (let y = Math.floor(cy - half - 1); y <= Math.ceil(cy + half + 1); y++) {
        if (y < 0 || y >= height) continue;
        if (Math.abs(y - cy) <= half) {
          const idx = (y * width + x) * 4;
          png.data[idx] = 24;
          png.data[idx + 1] = 26;
          png.data[idx + 2] = 28;
        }
      }
    }
  }

  // Optional twin 50 mm green laser dots vertically centered around the crack
  if (withGreenDots) {
    const cx = Math.floor(width / 2);
    const y1 = Math.floor(height / 2 - dotSeparationPx / 2);
    const y2 = Math.floor(height / 2 + dotSeparationPx / 2);
    for (const dyCenter of [y1, y2]) {
      for (let y = dyCenter - 4; y <= dyCenter + 4; y++) {
        for (let x = cx - 4; x <= cx + 4; x++) {
          if (Math.hypot(x - cx, y - dyCenter) <= 3.6 && y >= 0 && y < height) {
            const idx = (y * width + x) * 4;
            png.data[idx] = 20;
            png.data[idx + 1] = 248;
            png.data[idx + 2] = 45;
          }
        }
      }
    }
  }

  return PNG.sync.write(png);
}

test('rejects invalid file magic bytes and oversized/undersized buffers', () => {
  assert.throws(
    () => decodeAndValidateImage(Buffer.alloc(500, 0)),
    /below minimum/i,
  );

  const fakeTxt = Buffer.from('not a real image '.repeat(100), 'utf8');
  assert.throws(
    () => decodeAndValidateImage(fakeTxt, 'image/png'),
    /magic bytes/i,
  );
});

test('real sample PNGs decode and produce deterministic candidate metrics without fabricated mm when uncalibrated', () => {
  const minorPath = path.resolve(process.cwd(), 'public/samples/crack-c01-minor.png');
  const criticalPath = path.resolve(process.cwd(), 'public/samples/crack-c04-critical.png');

  const minorBuf = fs.readFileSync(minorPath);
  const criticalBuf = fs.readFileSync(criticalPath);

  const minorResult = runDeterministicImageScreening(decodeAndValidateImage(minorBuf, 'image/png'));
  const criticalResult = runDeterministicImageScreening(
    decodeAndValidateImage(criticalBuf, 'image/png'),
  );

  assert.ok(minorResult.quality.widthPx >= 160);
  assert.ok(criticalResult.quality.widthPx >= 160);
  assert.ok(criticalResult.crackWidthPx > 0);
  assert.ok(criticalResult.candidateCount >= 1);
  assert.ok(
    criticalResult.crackWidthPx >= minorResult.crackWidthPx,
    `Expected critical px width (${criticalResult.crackWidthPx}) >= minor (${minorResult.crackWidthPx})`,
  );
});

test('synthetic uncalibrated photo omits widthMm while twin-green-dot calibrated photo computes 50/dot_distance_px', () => {
  const uncalibratedBuf = buildSyntheticConcretePng({
    width: 320,
    height: 240,
    crackWidthPx: 4,
    withGreenDots: false,
  });
  const uncal = runDeterministicImageScreening(
    decodeAndValidateImage(uncalibratedBuf, 'image/png'),
  );
  assert.equal(uncal.calibrationMode, 'uncalibrated-px');
  assert.equal(uncal.widthMm, undefined);
  assert.equal(uncal.dotDistancePx, undefined);
  assert.ok(uncal.candidateCount >= 1);
  assert.ok(uncal.crackWidthPx >= 3 && uncal.crackWidthPx <= 7);

  const calibratedBuf = buildSyntheticConcretePng({
    width: 320,
    height: 240,
    crackWidthPx: 4,
    withGreenDots: true,
    dotSeparationPx: 100,
  });
  const cal = runDeterministicImageScreening(
    decodeAndValidateImage(calibratedBuf, 'image/png'),
  );
  assert.equal(cal.calibrationMode, 'laser-50mm-calibrated');
  assert.ok(cal.dotDistancePx && Math.abs(cal.dotDistancePx - 100) <= 2);
  assert.ok(cal.scaleMmPerPx && Math.abs(cal.scaleMmPerPx - 0.5) <= 0.02);
  assert.ok(cal.widthMm !== undefined && cal.widthMm > 1.0);
});

test('InspectionStore persists records and uploaded images across store re-instantiation', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sea-lion-store-'));
  try {
    const store1 = new InspectionStore(tempRoot);
    const pngBuf = buildSyntheticConcretePng({
      width: 240,
      height: 180,
      crackWidthPx: 3,
      withGreenDots: false,
    });
    const decoded = decodeAndValidateImage(pngBuf, 'image/png');
    const screening = runDeterministicImageScreening(decoded);

    store1.createPendingInspection({
      id: 'insp_test_001',
      filename: 'tank-wall.png',
      contentType: 'image/png',
      fileSizeBytes: pngBuf.length,
      inspectionName: 'Municipal OHT Wall Check',
      infrastructureType: 'water-tank',
      locationLabel: 'Pune Ward 14 OHT',
      dataSource: 'real-upload',
    });
    store1.saveUploadedImage('insp_test_001', 'image/png', pngBuf);
    store1.saveCompletedInspection('insp_test_001', pngBuf.length, 'image/png', screening);

    // Simulate server restart / new store instance reading from disk
    const store2 = new InspectionStore(tempRoot);
    const loaded = store2.getInspection('insp_test_001');
    assert.ok(loaded);
    assert.equal(loaded.status, 'COMPLETED');
    assert.equal(loaded.locationLabel, 'Pune Ward 14 OHT');
    assert.equal(loaded.dataSource, 'real-upload');
    assert.ok(store2.getUploadedImagePath('insp_test_001'));
    assert.equal(store2.listInspections({ dataSource: 'real-upload' }).length, 1);
    assert.equal(store2.listInspections({ dataSource: 'demo-synthetic' }).length, 0);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
