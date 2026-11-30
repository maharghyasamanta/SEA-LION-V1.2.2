import crypto from 'node:crypto';
import fs from 'node:fs';
import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  ALLOWED_CONTENT_TYPES,
  AllowedContentType,
  DataSourceType,
  INFRASTRUCTURE_LABELS,
  InfrastructureType,
  MAX_UPLOAD_BYTES,
  MIN_UPLOAD_BYTES,
  UploadUrlRequest,
  sanitizeSingleLineText,
} from './src/lib/inspectionContract';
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

  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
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
  });

  app.post('/api/upload-url', requireOptionalAccessToken, (req, res) => {
    const body = (req.body ?? {}) as Partial<UploadUrlRequest>;
    const filename = sanitizeSingleLineText(String(body.filename ?? ''), 120);
    const contentType = String(body.contentType ?? '') as AllowedContentType;
    const fileSizeBytes = Number(body.fileSizeBytes ?? 0);
    const inspectionName =
      sanitizeSingleLineText(String(body.inspectionName ?? ''), 100) ||
      filename ||
      'Untitled Inspection';
    const infrastructureTypeRaw = String(body.infrastructureType ?? 'other');
    const infrastructureType: InfrastructureType = isValidInfrastructureType(infrastructureTypeRaw)
      ? infrastructureTypeRaw
      : 'other';
    const locationLabel =
      sanitizeSingleLineText(String(body.locationLabel ?? ''), 100) || 'Unspecified Site';
    const notes = sanitizeSingleLineText(String(body.notes ?? ''), 280) || undefined;
    const dataSourceRaw = String(body.dataSource ?? 'real-upload');
    const dataSource: DataSourceType = isValidDataSource(dataSourceRaw)
      ? dataSourceRaw
      : 'real-upload';

    if (!filename) {
      res.status(400).json({ error: 'filename is required.' });
      return;
    }
    if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
      res.status(400).json({ error: 'contentType must be image/jpeg or image/png.' });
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
  });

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
    (req, res) => {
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
        store.saveCompletedInspection(
          inspectionId,
          req.file.buffer.length,
          decoded.contentType,
          screening,
        );
        res.status(201).json({ ok: true, inspectionId });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Image decoding failed.';
        store.updateStatus(inspectionId, 'FAILED', message);
        res.status(400).json({ error: message });
      }
    },
  );

  app.get('/api/inspections', requireOptionalAccessToken, (req, res) => {
    const items = store.listInspections({
      infrastructureType:
        typeof req.query.infrastructureType === 'string'
          ? req.query.infrastructureType
          : undefined,
      dataSource:
        typeof req.query.dataSource === 'string' ? req.query.dataSource : undefined,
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
