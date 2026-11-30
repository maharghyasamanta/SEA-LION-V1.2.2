import fs from 'node:fs';
import path from 'node:path';
import {
  AllowedContentType,
  DataSourceType,
  InfrastructureType,
  InspectionStatus,
  RealInspectionResult,
  TelemetryPacket,
} from '../src/lib/inspectionContract';
import { ScreeningOutput } from './imageScreening';

const SAFE_ID_RE = /^insp_[a-zA-Z0-9_-]{4,64}$/;
const SAFE_KEY_RE = /^[A-Za-z0-9._/-]{1,240}$/;

export interface ListInspectionFilters {
  infrastructureType?: string;
  dataSource?: string;
  ingestion_source?: string;
  asset_id?: string;
  status?: string;
  search?: string;
}

interface StorePayload {
  inspections: RealInspectionResult[];
  telemetry: TelemetryPacket[];
}

export class InspectionStore {
  private readonly rootDir: string;
  private readonly storeFile: string;
  private readonly uploadsDir: string;
  private readonly imagesDir: string;

  constructor(baseDir = path.resolve(process.cwd(), '.sealion-local-data')) {
    this.rootDir = path.resolve(baseDir);
    this.storeFile = path.join(this.rootDir, 'store.json');
    this.uploadsDir = path.join(this.rootDir, 'uploads');
    this.imagesDir = path.join(this.rootDir, 'images');
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    fs.mkdirSync(this.imagesDir, { recursive: true });
    if (!fs.existsSync(this.storeFile)) {
      this.writeStore({ inspections: [], telemetry: [] });
    }
  }

  private assertSafeId(id: string): string {
    if (!SAFE_ID_RE.test(id)) {
      throw new Error('Invalid inspection ID format.');
    }
    return id;
  }

  assertSafeKey(key: string): string {
    const clean = key.replace(/^\/+/, '');
    if (!SAFE_KEY_RE.test(clean) || clean.includes('..') || clean.startsWith('/')) {
      throw new Error('Invalid storage key.');
    }
    const resolved = path.resolve(this.imagesDir, clean);
    if (!resolved.startsWith(this.imagesDir + path.sep)) {
      throw new Error('Unsafe storage key rejected.');
    }
    return clean;
  }

  resolveImageKeyPath(key: string): string {
    const clean = this.assertSafeKey(key);
    return path.resolve(this.imagesDir, clean);
  }

  private resolveSafePath(...segments: string[]): string {
    const resolved = path.resolve(this.rootDir, ...segments);
    if (!resolved.startsWith(this.rootDir + path.sep)) {
      throw new Error('Unsafe storage path rejected.');
    }
    return resolved;
  }

  private readStore(): StorePayload {
    try {
      const raw = fs.readFileSync(this.storeFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return { inspections: parsed as RealInspectionResult[], telemetry: [] };
      }
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Partial<StorePayload>;
        return {
          inspections: Array.isArray(obj.inspections) ? obj.inspections : [],
          telemetry: Array.isArray(obj.telemetry) ? obj.telemetry : [],
        };
      }
      return { inspections: [], telemetry: [] };
    } catch {
      return { inspections: [], telemetry: [] };
    }
  }

  private writeStore(payload: StorePayload): void {
    fs.mkdirSync(this.rootDir, { recursive: true });
    const tmp = `${this.storeFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, this.storeFile);
  }

  saveImageByKey(key: string, buffer: Buffer): string {
    const filePath = this.resolveImageKeyPath(key);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, buffer);
    return filePath;
  }

  readImageByKey(key: string): Buffer | null {
    const filePath = this.resolveImageKeyPath(key);
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath);
  }

  getImageFileByKey(key: string): { filePath: string; contentType: AllowedContentType } | null {
    const filePath = this.resolveImageKeyPath(key);
    if (!fs.existsSync(filePath)) return null;
    const lower = filePath.toLowerCase();
    const contentType: AllowedContentType = lower.endsWith('.png')
      ? 'image/png'
      : lower.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    return { filePath, contentType };
  }

  saveAnalyzedRecord(record: RealInspectionResult): RealInspectionResult {
    const safeId = this.assertSafeId(record.id);
    const data = this.readStore();
    const filtered = data.inspections.filter((r) => r.id !== safeId);
    filtered.unshift({ ...record, id: safeId, inspection_id: safeId, source: 'real-api' });
    this.writeStore({ ...data, inspections: filtered });
    return filtered[0];
  }

  saveTelemetryPacket(packet: TelemetryPacket): TelemetryPacket {
    const data = this.readStore();
    const next = [packet, ...data.telemetry].slice(0, 100);
    this.writeStore({ ...data, telemetry: next });
    return packet;
  }

  getTelemetryLatest(): { latest: TelemetryPacket | null; packets: TelemetryPacket[] } {
    const data = this.readStore();
    return {
      latest: data.telemetry[0] ?? null,
      packets: data.telemetry.slice(0, 20),
    };
  }

  createPendingInspection(input: {
    id: string;
    filename: string;
    contentType: AllowedContentType;
    fileSizeBytes: number;
    inspectionName: string;
    infrastructureType: InfrastructureType;
    locationLabel: string;
    notes?: string;
    dataSource: DataSourceType;
    asset_id?: string;
    ingestion_source?: RealInspectionResult['ingestion_source'];
  }): RealInspectionResult {
    const safeId = this.assertSafeId(input.id);
    const now = new Date().toISOString();
    const record: RealInspectionResult = {
      id: safeId,
      inspection_id: safeId,
      asset_id: input.asset_id ?? 'ASSET-UNSPECIFIED',
      status: 'PENDING',
      filename: input.filename,
      contentType: input.contentType,
      fileSizeBytes: input.fileSizeBytes,
      inspectionName: input.inspectionName,
      infrastructureType: input.infrastructureType,
      locationLabel: input.locationLabel,
      notes: input.notes,
      dataSource: input.dataSource,
      ingestion_source: input.ingestion_source ?? (input.dataSource === 'demo-synthetic' ? 'demo_sample' : 'manual_upload'),
      processingOrigin: 'local-node-cv',
      createdAt: now,
      updatedAt: now,
      source: 'real-api',
    };

    const data = this.readStore();
    const items = data.inspections.filter((r) => r.id !== safeId);
    items.unshift(record);
    this.writeStore({ ...data, inspections: items });
    return record;
  }

  saveUploadedImage(id: string, contentType: AllowedContentType, buffer: Buffer): string {
    const safeId = this.assertSafeId(id);
    const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
    const itemDir = this.resolveSafePath('uploads', safeId);
    fs.mkdirSync(itemDir, { recursive: true });
    const filePath = this.resolveSafePath('uploads', safeId, `original.${ext}`);
    fs.writeFileSync(filePath, buffer);
    return filePath;
  }

  getUploadedImagePath(id: string): { filePath: string; contentType: AllowedContentType } | null {
    const safeId = this.assertSafeId(id);
    const pngPath = this.resolveSafePath('uploads', safeId, 'original.png');
    if (fs.existsSync(pngPath)) {
      return { filePath: pngPath, contentType: 'image/png' };
    }
    const jpgPath = this.resolveSafePath('uploads', safeId, 'original.jpg');
    if (fs.existsSync(jpgPath)) {
      return { filePath: jpgPath, contentType: 'image/jpeg' };
    }
    const webpPath = this.resolveSafePath('uploads', safeId, 'original.webp');
    if (fs.existsSync(webpPath)) {
      return { filePath: webpPath, contentType: 'image/webp' };
    }
    const rec = this.getInspection(safeId);
    if (rec?.raw_image_key) {
      return this.getImageFileByKey(rec.raw_image_key);
    }
    return null;
  }

  updateStatus(id: string, status: InspectionStatus, errorMessage?: string): RealInspectionResult | null {
    const safeId = this.assertSafeId(id);
    const data = this.readStore();
    const idx = data.inspections.findIndex((r) => r.id === safeId);
    if (idx === -1) return null;
    data.inspections[idx] = {
      ...data.inspections[idx],
      status,
      errorMessage,
      updatedAt: new Date().toISOString(),
    };
    this.writeStore(data);
    return data.inspections[idx];
  }

  saveCompletedInspection(
    id: string,
    actualBytes: number,
    actualContentType: AllowedContentType,
    screening: ScreeningOutput,
    extra?: Partial<RealInspectionResult>,
  ): RealInspectionResult | null {
    const safeId = this.assertSafeId(id);
    const data = this.readStore();
    const idx = data.inspections.findIndex((r) => r.id === safeId);
    if (idx === -1) return null;

    data.inspections[idx] = {
      ...data.inspections[idx],
      status: 'COMPLETED',
      contentType: actualContentType,
      fileSizeBytes: actualBytes,
      processingOrigin: 'local-node-cv',
      calibrationMode: screening.calibrationMode,
      screeningLabel: screening.screeningLabel,
      dotDistancePx: screening.dotDistancePx,
      scaleMmPerPx: screening.scaleMmPerPx,
      crackWidthPx: screening.crackWidthPx,
      maxCandidateWidthPx: screening.maxCandidateWidthPx,
      widthMm: screening.widthMm,
      candidateCount: screening.candidateCount,
      totalCandidateAreaPx: screening.totalCandidateAreaPx,
      candidates: screening.candidates,
      quality: screening.quality,
      imageUrl: `/api/uploads/${encodeURIComponent(safeId)}/image`,
      errorMessage: undefined,
      updatedAt: new Date().toISOString(),
      source: 'real-api',
      ...extra,
    };
    this.writeStore(data);
    return data.inspections[idx];
  }

  getInspection(id: string): RealInspectionResult | null {
    if (!SAFE_ID_RE.test(id)) return null;
    return this.readStore().inspections.find((r) => r.id === id) ?? null;
  }

  listInspections(filters: ListInspectionFilters = {}): RealInspectionResult[] {
    const q = filters.search?.trim().toLowerCase() ?? '';
    return this.readStore().inspections.filter((item) => {
      if (
        filters.infrastructureType &&
        filters.infrastructureType !== 'all' &&
        item.infrastructureType !== filters.infrastructureType
      ) {
        return false;
      }
      if (filters.dataSource && filters.dataSource !== 'all' && item.dataSource !== filters.dataSource) {
        return false;
      }
      if (
        filters.ingestion_source &&
        filters.ingestion_source !== 'all' &&
        item.ingestion_source !== filters.ingestion_source
      ) {
        return false;
      }
      if (filters.asset_id && filters.asset_id !== 'all' && item.asset_id !== filters.asset_id) {
        return false;
      }
      if (filters.status && filters.status !== 'all' && item.status !== filters.status) {
        return false;
      }
      if (q) {
        const hay = `${item.id} ${item.asset_id ?? ''} ${item.filename} ${item.inspectionName ?? ''} ${item.locationLabel ?? ''} ${item.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }
}
