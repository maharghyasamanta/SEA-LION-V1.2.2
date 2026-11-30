import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  ALLOWED_CONTENT_TYPES,
  ASSET_ID_RE,
  AllowedContentType,
  DataSourceType,
  INFRASTRUCTURE_LABELS,
  InfrastructureType,
  IngestionSource,
  MAX_UPLOAD_BYTES,
  MIN_UPLOAD_BYTES,
  RealInspectionResult,
  TelemetryPacket,
  UploadUrlRequest,
  classifyAcousticState,
  sanitizeSingleLineText,
} from './src/lib/inspectionContract';
import { analyzeImageBuffer, computeComparisonMetrics } from './src/lib/localAnalyzer';
import { decodeAndValidateImage, runDeterministicImageScreening } from './server/imageScreening';
import { InspectionStore } from './server/inspectionStore';

const PORT = 3000;
const ACCESS_CODE = process.env.SEALION_ACCESS_CODE?.trim() ?? '';

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function requireOptionalAccessToken(req: Request, res: Response, next: NextFunction) {
  if (!ACCESS_CODE) {
    next();
    return;
  }
  const header = req.header('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match || !timingSafeMatch(match[1].trim(), ACCESS_CODE)) {
    res.status(401).json({
      error: 'Valid Inspector Access Passcode required in Authorization: Bearer header.',
    });
    return;
  }
  next();
}

function isValidInfrastructureType(value: string): value is InfrastructureType {
  return value in INFRASTRUCTURE_LABELS;
}

function isValidDataSource(value: string): value is DataSourceType {
  return value === 'real-upload' || value === 'demo-synthetic';
}

function isValidIngestionSource(value: string): value is IngestionSource {
  return (
    value === 'manual_upload' ||
    value === 'edge_watcher' ||
    value === 'browser_auto' ||
    value === 'demo_sample'
  );
}

function detectImageTypeFromMagic(buffer: Buffer): AllowedContentType | null {
  if (buffer.length < 12) return null;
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
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function extensionForContentType(ct: AllowedContentType): string {
  if (ct === 'image/png') return 'png';
  if (ct === 'image/webp') return 'webp';
  return 'jpg';
}

async function startDevServer() {
  const app = express();
  const store = new InspectionStore();

  const uploadMiddleware = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 1,
    },
  });

  app.use(express.json({ limit: '128kb' }));

  const healthHandler = (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      service: 'sea-lion-api',
      stage: 'local-dev-sandbox',
      region: 'local-node-sandbox',
      mode: 'local',
      timestamp: new Date().toISOString(),
      dependencies: {
        s3Configured: false,
        dynamoConfigured: false,
        authConfigured: Boolean(ACCESS_CODE),
      },
    });
  };
  app.get('/api/health', healthHandler);
  app.get('/health', healthHandler);

  // Presign endpoint supporting both new PUT pipeline and legacy POST policy
  const handlePresign = (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const isPutPipeline =
      body.content_type !== undefined || body.asset_id !== undefined || body.content_length !== undefined;

    if (isPutPipeline) {
      const assetId = String(body.asset_id ?? 'DAM-SPILLWAY-01').trim();
      if (!ASSET_ID_RE.test(assetId)) {
        res.status(400).json({ error: 'asset_id must match ^[A-Za-z0-9._-]{1,64}$.' });
        return;
      }
      const contentType = String(body.content_type ?? '').trim() as AllowedContentType;
      if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
        res.status(400).json({ error: 'content_type must be image/jpeg, image/png, or image/webp.' });
        return;
      }
      const contentLength = Number(body.content_length ?? 0);
      if (!Number.isFinite(contentLength) || contentLength < 128 || contentLength > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: `content_length must be between 128 and ${MAX_UPLOAD_BYTES} bytes.` });
        return;
      }

      const ext = extensionForContentType(contentType);
      const key = `raw/${assetId}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
      const uploadUrl = `/api/dev-upload?key=${encodeURIComponent(key)}`;
      res.status(200).json({
        upload_url: uploadUrl,
        uploadUrl,
        uploadMethod: 'PUT',
        key,
        expiresInSeconds: 120,
        maxFileSizeBytes: MAX_UPLOAD_BYTES,
      });
      return;
    }

    const legacy = body as Partial<UploadUrlRequest>;
    const filename = sanitizeSingleLineText(String(legacy.filename ?? ''), 120);
    const contentType = String(legacy.contentType ?? '') as AllowedContentType;
    const fileSizeBytes = Number(legacy.fileSizeBytes ?? 0);
    const inspectionName =
      sanitizeSingleLineText(String(legacy.inspectionName ?? ''), 100) ||
      filename ||
      'Untitled Inspection';
    const infrastructureTypeRaw = String(legacy.infrastructureType ?? 'other');
    const infrastructureType: InfrastructureType = isValidInfrastructureType(infrastructureTypeRaw)
      ? infrastructureTypeRaw
      : 'other';
    const locationLabel =
      sanitizeSingleLineText(String(legacy.locationLabel ?? ''), 100) || 'Unspecified Site';
    const notes = sanitizeSingleLineText(String(legacy.notes ?? ''), 280) || undefined;
    const dataSourceRaw = String(legacy.dataSource ?? 'real-upload');
    const dataSource: DataSourceType = isValidDataSource(dataSourceRaw)
      ? dataSourceRaw
      : 'real-upload';

    if (!filename) {
      res.status(400).json({ error: 'filename is required.' });
      return;
    }
    if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
      res.status(400).json({ error: 'contentType must be image/jpeg, image/png, or image/webp.' });
      return;
    }
    if (
      !Number.isFinite(fileSizeBytes) ||
      fileSizeBytes < MIN_UPLOAD_BYTES ||
      fileSizeBytes > MAX_UPLOAD_BYTES
    ) {
      res.status(400).json({
        error: `fileSizeBytes must be between ${MIN_UPLOAD_BYTES} and ${MAX_UPLOAD_BYTES} bytes.`,
      });
      return;
    }

    const inspectionId = `insp_${crypto.randomBytes(6).toString('hex')}`;
    store.createPendingInspection({
      id: inspectionId,
      filename,
      contentType,
      fileSizeBytes,
      inspectionName,
      infrastructureType,
      locationLabel,
      notes,
      dataSource,
    });

    res.status(200).json({
      inspectionId,
      uploadMethod: 'POST',
      uploadUrl: '/api/local-upload',
      uploadFields: {
        key: `uploads/${inspectionId}/original`,
        'Content-Type': contentType,
        'x-amz-meta-inspection-id': inspectionId,
        success_action_status: '201',
      },
      expiresInSeconds: 60,
      maxFileSizeBytes: MAX_UPLOAD_BYTES,
    });
  };

  app.post('/api/uploads/presign', requireOptionalAccessToken, handlePresign);
  app.post('/api/upload-url', requireOptionalAccessToken, handlePresign);
  app.post('/upload-url', requireOptionalAccessToken, handlePresign);

  app.put(
    '/api/dev-upload',
    requireOptionalAccessToken,
    express.raw({ type: '*/*', limit: `${MAX_UPLOAD_BYTES}b` }),
    (req, res) => {
      const key = String(req.query.key ?? '').trim();
      if (!key) {
        res.status(400).json({ error: 'Missing ?key= query parameter.' });
        return;
      }
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buffer.length < 128 || buffer.length > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'Uploaded payload size out of bounds.' });
        return;
      }
      const magic = detectImageTypeFromMagic(buffer);
      if (!magic) {
        res.status(400).json({ error: 'File magic bytes do not match a valid JPEG, PNG, or WebP image.' });
        return;
      }
      try {
        const cleanKey = store.assertSafeKey(key);
        store.saveImageByKey(cleanKey, buffer);
        res.status(200).json({ ok: true, key: cleanKey, contentType: magic, bytes: buffer.length });
      } catch {
        res.status(400).json({ error: 'Invalid upload key.' });
      }
    },
  );

  app.get('/api/dev-image', (req, res) => {
    const key = String(req.query.key ?? '').trim();
    if (!key) {
      res.status(400).json({ error: 'Missing ?key= query parameter.' });
      return;
    }
    try {
      const asset = store.getImageFileByKey(key);
      if (!asset) {
        res.status(404).json({ error: 'Image not found.' });
        return;
      }
      res.setHeader('Content-Type', asset.contentType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      fs.createReadStream(asset.filePath).pipe(res);
    } catch {
      res.status(400).json({ error: 'Invalid image key.' });
    }
  });

  app.post(
    '/api/inspections/analyze',
    requireOptionalAccessToken,
    async (req, res) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const imageKey = String(body.image_key ?? '').trim();
        const assetId = String(body.asset_id ?? 'DAM-SPILLWAY-01').trim();
        if (!imageKey) {
          res.status(400).json({ error: 'image_key is required.' });
          return;
        }
        if (!ASSET_ID_RE.test(assetId)) {
          res.status(400).json({ error: 'asset_id must match ^[A-Za-z0-9._-]{1,64}$.' });
          return;
        }

        let rawBuffer: Buffer | null = null;
        try {
          rawBuffer = store.readImageByKey(imageKey);
        } catch {
          res.status(400).json({ error: 'Invalid image_key.' });
          return;
        }
        if (!rawBuffer) {
          res.status(404).json({ error: 'Referenced image_key not found in local store.' });
          return;
        }

        let trace: [number, number][] | undefined;
        if (body.trace !== undefined && body.trace !== null) {
          if (!Array.isArray(body.trace) || body.trace.length < 2 || body.trace.length > 64) {
            res.status(400).json({ error: 'trace must contain between 2 and 64 normalized [x, y] points.' });
            return;
          }
          const parsedTrace: [number, number][] = [];
          for (const pt of body.trace) {
            if (!Array.isArray(pt) || pt.length !== 2) {
              res.status(400).json({ error: 'Each trace point must be a [x, y] pair.' });
              return;
            }
            const x = Number(pt[0]);
            const y = Number(pt[1]);
            if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
              res.status(400).json({ error: 'Trace coordinates must be normalized in [0..1].' });
              return;
            }
            parsedTrace.push([x, y]);
          }
          trace = parsedTrace;
        }

        const waterDepthM =
          body.water_depth_m !== undefined ? Number(body.water_depth_m) : 2.5;
        if (!Number.isFinite(waterDepthM) || waterDepthM < 0.1 || waterDepthM > 50) {
          res.status(400).json({ error: 'water_depth_m must be between 0.1 and 50 meters.' });
          return;
        }

        const calOverride =
          body.calibration_mm_per_px !== undefined && body.calibration_mm_per_px !== null
            ? Number(body.calibration_mm_per_px)
            : undefined;
        if (
          calOverride !== undefined &&
          (!Number.isFinite(calOverride) || calOverride < 0.01 || calOverride > 5.0)
        ) {
          res.status(400).json({ error: 'calibration_mm_per_px must be between 0.01 and 5.0.' });
          return;
        }

        const autoDetect = body.auto_detect !== false;
        const ingestionRaw = String(body.ingestion_source ?? 'manual_upload');
        const ingestionSource: IngestionSource = isValidIngestionSource(ingestionRaw)
          ? ingestionRaw
          : 'manual_upload';

        const infraRaw = String(body.infrastructureType ?? 'dam-wall');
        const infrastructureType: InfrastructureType = isValidInfrastructureType(infraRaw)
          ? infraRaw
          : 'dam-wall';

        const analysis = await analyzeImageBuffer(rawBuffer, {
          trace,
          auto_detect: autoDetect,
          calibration_mm_per_px: calOverride,
          water_depth_m: waterDepthM,
        });

        const inspectionId = `insp_${crypto.randomBytes(6).toString('hex')}`;
        const annotatedKey = `annotated/${assetId}/${inspectionId}.jpg`;
        store.saveImageByKey(annotatedKey, analysis.annotatedBuffer);

        const rawImageUrl = `/api/dev-image?key=${encodeURIComponent(imageKey)}`;
        const annotatedImageUrl = `/api/dev-image?key=${encodeURIComponent(annotatedKey)}`;
        const filename =
          sanitizeSingleLineText(String(body.filename ?? ''), 120) ||
          sanitizeSingleLineText(path.basename(imageKey), 120) ||
          `${inspectionId}.jpg`;
        const inspectionName =
          sanitizeSingleLineText(String(body.inspection_name ?? ''), 100) ||
          `${assetId} · ${filename}`;
        const locationLabel =
          sanitizeSingleLineText(String(body.location_label ?? ''), 100) || assetId;
        const notes = sanitizeSingleLineText(String(body.notes ?? ''), 280) || undefined;
        const nowIso = new Date().toISOString();

        const record: RealInspectionResult = {
          id: inspectionId,
          inspection_id: inspectionId,
          asset_id: assetId,
          status: analysis.status,
          filename,
          contentType: detectImageTypeFromMagic(rawBuffer) ?? 'image/jpeg',
          fileSizeBytes: rawBuffer.length,
          inspectionName,
          infrastructureType,
          locationLabel,
          notes,
          dataSource: ingestionSource === 'demo_sample' ? 'demo-synthetic' : 'real-upload',
          ingestion_source: ingestionSource,
          processingOrigin: 'local-node-cv',
          calibrationMode: analysis.calibrationMode,
          calibration_source: analysis.calibration_source,
          calibration_mm_per_px: analysis.calibration_mm_per_px,
          scaleMmPerPx: analysis.calibration_mm_per_px,
          dotDistancePx: analysis.dotDistancePx,
          laser_dots_px: analysis.laser_dots_px,
          trace_source: analysis.trace_source,
          centerline: analysis.centerline,
          crackWidthPx: analysis.p90_width_px,
          maxCandidateWidthPx: analysis.p90_width_px,
          widthMm: analysis.crack_max_width_mm,
          crack_median_width_mm: analysis.crack_median_width_mm,
          crack_max_width_mm: analysis.crack_max_width_mm,
          crack_total_length_cm: analysis.crack_total_length_cm,
          crack_area_cm2: analysis.crack_area_cm2,
          confidence: analysis.confidence,
          water_depth_m: analysis.water_depth_m,
          depthM: analysis.water_depth_m,
          water_loss_liters_per_day: analysis.water_loss_liters_per_day,
          annual_loss_inr: analysis.annual_loss_inr,
          risk_index: analysis.risk_index,
          risk_tier: analysis.risk_tier,
          candidateCount: analysis.candidateCount,
          totalCandidateAreaPx: analysis.totalCandidateAreaPx,
          candidates: analysis.candidates,
          quality: analysis.quality,
          screeningLabel: analysis.screeningLabel,
          limitations: analysis.limitations,
          raw_image_key: imageKey,
          raw_image_url: rawImageUrl,
          imageUrl: rawImageUrl,
          annotated_image_key: annotatedKey,
          annotated_image_url: annotatedImageUrl,
          createdAt: nowIso,
          updatedAt: nowIso,
          source: 'real-api',
        };

        store.saveAnalyzedRecord(record);
        res.status(200).json(record);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Image analysis failed.';
        res.status(400).json({ error: msg });
      }
    },
  );

  // Legacy multipart upload handler (preserved for backward compatibility + Showcase CameraInsetCard)
  app.post(
    '/api/local-upload',
    requireOptionalAccessToken,
    (req, res, next) => {
      uploadMiddleware.single('file')(req, res, (err: unknown) => {
        if (err) {
          const message =
            err instanceof Error ? err.message : 'Multipart upload rejected.';
          res.status(400).json({ error: message });
          return;
        }
        next();
      });
    },
    async (req, res) => {
      const inspectionId = String(
        req.body?.['x-amz-meta-inspection-id'] ?? '',
      ).trim();
      const record = store.getInspection(inspectionId);
      if (!record) {
        res.status(404).json({ error: 'Unknown or expired inspectionId.' });
        return;
      }
      if (!req.file || !req.file.buffer) {
        store.updateStatus(inspectionId, 'FAILED', 'Missing uploaded image file field.');
        res.status(400).json({ error: 'Missing file in multipart POST upload.' });
        return;
      }

      try {
        store.updateStatus(inspectionId, 'PROCESSING');
        const decoded = decodeAndValidateImage(req.file.buffer, record.contentType);
        store.saveUploadedImage(inspectionId, decoded.contentType, req.file.buffer);
        const screening = runDeterministicImageScreening(decoded);
        let extra: Partial<RealInspectionResult> = {};
        try {
          const analysis = await analyzeImageBuffer(req.file.buffer, { water_depth_m: 2.5 });
          const annKey = `annotated/${record.asset_id ?? 'ASSET-UNSPECIFIED'}/${inspectionId}.jpg`;
          store.saveImageByKey(annKey, analysis.annotatedBuffer);
          extra = {
            calibration_source: analysis.calibration_source,
            calibration_mm_per_px: analysis.calibration_mm_per_px,
            laser_dots_px: analysis.laser_dots_px,
            trace_source: analysis.trace_source,
            centerline: analysis.centerline,
            crack_median_width_mm: analysis.crack_median_width_mm,
            crack_max_width_mm: analysis.crack_max_width_mm,
            crack_total_length_cm: analysis.crack_total_length_cm,
            crack_area_cm2: analysis.crack_area_cm2,
            confidence: analysis.confidence,
            water_depth_m: analysis.water_depth_m,
            water_loss_liters_per_day: analysis.water_loss_liters_per_day,
            annual_loss_inr: analysis.annual_loss_inr,
            risk_index: analysis.risk_index,
            risk_tier: analysis.risk_tier,
            limitations: analysis.limitations,
            annotated_image_key: annKey,
            annotated_image_url: `/api/dev-image?key=${encodeURIComponent(annKey)}`,
          };
        } catch {
          // Keep legacy screening result if full analysis overlay fails
        }
        store.saveCompletedInspection(
          inspectionId,
          req.file.buffer.length,
          decoded.contentType,
          screening,
          extra,
        );
        res.status(201).json({ ok: true, inspectionId });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Image decoding failed.';
        store.updateStatus(inspectionId, 'FAILED', message);
        res.status(400).json({ error: message });
      }
    },
  );

  app.post('/api/inspections/compare', requireOptionalAccessToken, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const baselineId = String(body.baseline_id ?? '').trim();
    const followupId = String(body.followup_id ?? '').trim();
    if (!baselineId || !followupId) {
      res.status(400).json({ error: 'baseline_id and followup_id are required.' });
      return;
    }
    if (baselineId === followupId) {
      res.status(400).json({ error: 'baseline_id and followup_id must be distinct inspections.' });
      return;
    }

    const baseline = store.getInspection(baselineId);
    const followup = store.getInspection(followupId);
    if (!baseline || !followup) {
      res.status(404).json({ error: 'One or both selected inspections were not found.' });
      return;
    }

    const assetA = baseline.asset_id ?? 'UNASSIGNED';
    const assetB = followup.asset_id ?? 'UNASSIGNED';
    if (assetA !== assetB) {
      res.status(400).json({
        error: `Asset mismatch: cannot compare ${assetA} against ${assetB}. Select two frames from the same asset_id.`,
      });
      return;
    }

    let explicitElapsedDays: number | undefined;
    if (body.elapsed_days !== undefined && body.elapsed_days !== null) {
      explicitElapsedDays = Number(body.elapsed_days);
      if (!Number.isFinite(explicitElapsedDays) || explicitElapsedDays <= 0) {
        res.status(400).json({ error: 'elapsed_days must be a positive finite number.' });
        return;
      }
    }

    const metrics = computeComparisonMetrics(baseline, followup, explicitElapsedDays);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      baseline,
      followup,
      ...metrics,
    });
  });

  app.post('/api/telemetry/ingest', requireOptionalAccessToken, (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const assetId = String(body.asset_id ?? 'DAM-SPILLWAY-01').trim();
    if (!ASSET_ID_RE.test(assetId)) {
      res.status(400).json({ error: 'Invalid asset_id.' });
      return;
    }

    const depthM = Number(body.depth_m);
    const hissPct = Number(body.acoustic_hiss_pct);
    const pressureKpa =
      body.pressure_kpa !== undefined
        ? Number(body.pressure_kpa)
        : Number((101.325 + (997 * 9.81 * Math.max(0, depthM)) / 1000).toFixed(2));
    const batteryV =
      body.battery_voltage_v !== undefined ? Number(body.battery_voltage_v) : 14.8;
    const thrP = body.thruster_port_pct !== undefined ? Number(body.thruster_port_pct) : 0;
    const thrS = body.thruster_stbd_pct !== undefined ? Number(body.thruster_stbd_pct) : 0;
    const thrV = body.thruster_vert_pct !== undefined ? Number(body.thruster_vert_pct) : 0;

    if (!Number.isFinite(depthM) || depthM < 0 || depthM > 100) {
      res.status(400).json({ error: 'depth_m must be between 0 and 100 m.' });
      return;
    }
    if (!Number.isFinite(pressureKpa) || pressureKpa < 80 || pressureKpa > 1200) {
      res.status(400).json({ error: 'pressure_kpa must be between 80 and 1200 kPa.' });
      return;
    }
    if (!Number.isFinite(hissPct) || hissPct < 0 || hissPct > 100) {
      res.status(400).json({ error: 'acoustic_hiss_pct must be between 0 and 100.' });
      return;
    }
    if (!Number.isFinite(batteryV) || batteryV < 8 || batteryV > 28) {
      res.status(400).json({ error: 'battery_voltage_v must be between 8 and 28 V.' });
      return;
    }
    for (const p of [thrP, thrS, thrV]) {
      if (!Number.isFinite(p) || p < 0 || p > 100) {
        res.status(400).json({ error: 'Thruster PWM % must be between 0 and 100.' });
        return;
      }
    }

    const sourceRaw = String(body.source ?? 'esp32_tether');
    const source: TelemetryPacket['source'] =
      sourceRaw === 'test_packet' || sourceRaw === 'cli_stream' ? sourceRaw : 'esp32_tether';

    const rawAltitude = body.altitude_m !== undefined ? Number(body.altitude_m) : Math.max(0.35, 1.8 - depthM * 0.25);
    const altitudeM = Number.isFinite(rawAltitude)
      ? Number(Math.min(100, Math.max(0, rawAltitude)).toFixed(2))
      : 0.45;
    const altitudeGuardActive = body.altitude_guard_active !== false;
    const buoyancyTrim = sanitizeSingleLineText(String(body.buoyancy_trim ?? 'Slight Positive'), 40) || 'Slight Positive';

    const packet: TelemetryPacket = {
      packet_id: `pkt_${crypto.randomBytes(5).toString('hex')}`,
      asset_id: assetId,
      timestamp: new Date().toISOString(),
      depth_m: Number(depthM.toFixed(2)),
      pressure_kpa: Number(pressureKpa.toFixed(2)),
      altitude_m: altitudeM,
      altitude_guard_active: altitudeGuardActive,
      buoyancy_trim: buoyancyTrim,
      acoustic_hiss_pct: Number(hissPct.toFixed(1)),
      acoustic_state: classifyAcousticState(hissPct),
      battery_voltage_v: Number(batteryV.toFixed(2)),
      power_source_label: 'Topside Shore Power (14.8V 4S LiPo)',
      thruster_port_pct: Math.round(thrP),
      thruster_stbd_pct: Math.round(thrS),
      thruster_vert_pct: Math.round(thrV),
      tether_ok: body.tether_ok !== false,
      source,
    };

    store.saveTelemetryPacket(packet);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(packet);
  });

  app.get('/api/telemetry/latest', requireOptionalAccessToken, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(store.getTelemetryLatest());
  });

  app.post('/api/dev-watch/simulate-frame', requireOptionalAccessToken, async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const assetId = String(body.asset_id ?? 'DAM-SPILLWAY-01').trim();
      if (!ASSET_ID_RE.test(assetId)) {
        res.status(400).json({ error: 'Invalid asset_id.' });
        return;
      }
      const samples = [
        'crack-c01-minor.jpg',
        'crack-c02-moderate.jpg',
        'crack-c03-leak.jpg',
        'crack-c04-critical.jpg',
      ];
      const requestedSample = path.basename(String(body.sample ?? ''));
      const chosen = samples.includes(requestedSample)
        ? requestedSample
        : samples[Math.floor(Date.now() / 1000) % samples.length];
      const samplePath = path.resolve(process.cwd(), 'public', 'samples', chosen);
      if (!fs.existsSync(samplePath)) {
        res.status(404).json({ error: 'Reference sample frame missing.' });
        return;
      }
      const rawBuffer = fs.readFileSync(samplePath);
      const key = `raw/${assetId}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.jpg`;
      store.saveImageByKey(key, rawBuffer);

      const waterDepthM =
        body.water_depth_m !== undefined ? Number(body.water_depth_m) : 3.2;
      const analysis = await analyzeImageBuffer(rawBuffer, {
        auto_detect: true,
        water_depth_m: Number.isFinite(waterDepthM) ? waterDepthM : 3.2,
      });

      const inspectionId = `insp_${crypto.randomBytes(6).toString('hex')}`;
      const annotatedKey = `annotated/${assetId}/${inspectionId}.jpg`;
      store.saveImageByKey(annotatedKey, analysis.annotatedBuffer);
      const rawUrl = `/api/dev-image?key=${encodeURIComponent(key)}`;
      const annUrl = `/api/dev-image?key=${encodeURIComponent(annotatedKey)}`;
      const nowIso = new Date().toISOString();

      const record: RealInspectionResult = {
        id: inspectionId,
        inspection_id: inspectionId,
        asset_id: assetId,
        status: analysis.status,
        filename: chosen,
        contentType: 'image/jpeg',
        fileSizeBytes: rawBuffer.length,
        inspectionName: `ROV Auto-Drop · ${chosen}`,
        infrastructureType: 'dam-wall',
        locationLabel: assetId,
        dataSource: 'real-upload',
        ingestion_source: 'edge_watcher',
        processingOrigin: 'local-node-cv',
        calibrationMode: analysis.calibrationMode,
        calibration_source: analysis.calibration_source,
        calibration_mm_per_px: analysis.calibration_mm_per_px,
        scaleMmPerPx: analysis.calibration_mm_per_px,
        dotDistancePx: analysis.dotDistancePx,
        laser_dots_px: analysis.laser_dots_px,
        trace_source: analysis.trace_source,
        centerline: analysis.centerline,
        crackWidthPx: analysis.p90_width_px,
        maxCandidateWidthPx: analysis.p90_width_px,
        widthMm: analysis.crack_max_width_mm,
        crack_median_width_mm: analysis.crack_median_width_mm,
        crack_max_width_mm: analysis.crack_max_width_mm,
        crack_total_length_cm: analysis.crack_total_length_cm,
        crack_area_cm2: analysis.crack_area_cm2,
        confidence: analysis.confidence,
        water_depth_m: analysis.water_depth_m,
        depthM: analysis.water_depth_m,
        water_loss_liters_per_day: analysis.water_loss_liters_per_day,
        annual_loss_inr: analysis.annual_loss_inr,
        risk_index: analysis.risk_index,
        risk_tier: analysis.risk_tier,
        candidateCount: analysis.candidateCount,
        totalCandidateAreaPx: analysis.totalCandidateAreaPx,
        candidates: analysis.candidates,
        quality: analysis.quality,
        screeningLabel: analysis.screeningLabel,
        limitations: analysis.limitations,
        raw_image_key: key,
        raw_image_url: rawUrl,
        imageUrl: rawUrl,
        annotated_image_key: annotatedKey,
        annotated_image_url: annUrl,
        createdAt: nowIso,
        updatedAt: nowIso,
        source: 'real-api',
      };

      store.saveAnalyzedRecord(record);
      res.status(201).json(record);
    } catch {
      res.status(500).json({ error: 'Unable to process simulated edge drop frame.' });
    }
  });

  app.get('/api/inspections', requireOptionalAccessToken, (req, res) => {
    const items = store.listInspections({
      infrastructureType:
        typeof req.query.infrastructureType === 'string'
          ? req.query.infrastructureType
          : undefined,
      dataSource:
        typeof req.query.dataSource === 'string' ? req.query.dataSource : undefined,
      ingestion_source:
        typeof req.query.ingestion_source === 'string'
          ? req.query.ingestion_source
          : undefined,
      asset_id: typeof req.query.asset_id === 'string' ? req.query.asset_id : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items, total: items.length });
  });

  app.get('/api/inspections/:id', requireOptionalAccessToken, (req, res) => {
    const id = String(req.params.id);
    const record = store.getInspection(id);
    if (!record) {
      res.status(404).json({ error: `Inspection ${id} not found.` });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(record);
  });

  app.get('/api/uploads/:id/image', (req, res) => {
    const id = String(req.params.id);
    let asset: { filePath: string; contentType: AllowedContentType } | null = null;
    try {
      asset = store.getUploadedImagePath(id);
    } catch {
      res.status(400).json({ error: 'Invalid inspection ID.' });
      return;
    }
    if (!asset) {
      res.status(404).json({ error: 'Uploaded image not found.' });
      return;
    }
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(asset.filePath).pipe(res);
  });

  // Never expose raw stack traces in API responses
  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: 'Internal server error.' });
  });

  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });

  app.use(vite.middlewares);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sea Lion dev server listening on http://localhost:${PORT}`);
  });
}

startDevServer();
