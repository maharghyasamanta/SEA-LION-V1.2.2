import fs from 'node:fs';
import path from 'node:path';
import {
  AllowedContentType,
  DataSourceType,
  InfrastructureType,
  InspectionStatus,
  RealInspectionResult,
} from '../src/lib/inspectionContract';
import { ScreeningOutput } from './imageScreening';

const SAFE_ID_RE = /^insp_[a-zA-Z0-9_-]{4,64}$/;

export interface ListInspectionFilters {
  infrastructureType?: string;
  dataSource?: string;
  status?: string;
  search?: string;
}

export class InspectionStore {
  private readonly rootDir: string;
  private readonly indexFile: string;
  private readonly uploadsDir: string;

  constructor(baseDir = path.resolve(process.cwd(), '.sea-lion-data')) {
    this.rootDir = path.resolve(baseDir);
    this.indexFile = path.join(this.rootDir, 'inspections.json');
    this.uploadsDir = path.join(this.rootDir, 'uploads');
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    if (!fs.existsSync(this.indexFile)) {
      this.writeAll([]);
    }
  }

  private assertSafeId(id: string): string {
    if (!SAFE_ID_RE.test(id)) {
      throw new Error('Invalid inspection ID format.');
    }
    return id;
  }

  private resolveSafePath(...segments: string[]): string {
    const resolved = path.resolve(this.rootDir, ...segments);
    if (!resolved.startsWith(this.rootDir + path.sep)) {
      throw new Error('Unsafe storage path rejected.');
    }
    return resolved;
  }

  private readAll(): RealInspectionResult[] {
    try {
      const raw = fs.readFileSync(this.indexFile, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as RealInspectionResult[]) : [];
    } catch {
      return [];
    }
  }

  private writeAll(items: RealInspectionResult[]): void {
    fs.mkdirSync(this.rootDir, { recursive: true });
    const tmp = `${this.indexFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(items, null, 2), 'utf8');
    fs.renameSync(tmp, this.indexFile);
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
  }): RealInspectionResult {
    const safeId = this.assertSafeId(input.id);
    const now = new Date().toISOString();
    const record: RealInspectionResult = {
      id: safeId,
      status: 'PENDING',
      filename: input.filename,
      contentType: input.contentType,
      fileSizeBytes: input.fileSizeBytes,
      inspectionName: input.inspectionName,
      infrastructureType: input.infrastructureType,
      locationLabel: input.locationLabel,
      notes: input.notes,
      dataSource: input.dataSource,
      processingOrigin: 'local-node-cv',
      createdAt: now,
      updatedAt: now,
      source: 'real-api',
    };

    const items = this.readAll().filter((r) => r.id !== safeId);
    items.unshift(record);
    this.writeAll(items);
    return record;
  }

  saveUploadedImage(id: string, contentType: AllowedContentType, buffer: Buffer): string {
    const safeId = this.assertSafeId(id);
    const ext = contentType === 'image/png' ? 'png' : 'jpg';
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
    return null;
  }

  updateStatus(id: string, status: InspectionStatus, errorMessage?: string): RealInspectionResult | null {
    const safeId = this.assertSafeId(id);
    const items = this.readAll();
    const idx = items.findIndex((r) => r.id === safeId);
    if (idx === -1) return null;
    items[idx] = {
      ...items[idx],
      status,
      errorMessage,
      updatedAt: new Date().toISOString(),
    };
    this.writeAll(items);
    return items[idx];
  }

  saveCompletedInspection(
    id: string,
    actualBytes: number,
    actualContentType: AllowedContentType,
    screening: ScreeningOutput,
  ): RealInspectionResult | null {
    const safeId = this.assertSafeId(id);
    const items = this.readAll();
    const idx = items.findIndex((r) => r.id === safeId);
    if (idx === -1) return null;

    items[idx] = {
      ...items[idx],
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
    };
    this.writeAll(items);
    return items[idx];
  }

  getInspection(id: string): RealInspectionResult | null {
    if (!SAFE_ID_RE.test(id)) return null;
    return this.readAll().find((r) => r.id === id) ?? null;
  }

  listInspections(filters: ListInspectionFilters = {}): RealInspectionResult[] {
    const q = filters.search?.trim().toLowerCase() ?? '';
    return this.readAll().filter((item) => {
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
      if (filters.status && filters.status !== 'all' && item.status !== filters.status) {
        return false;
      }
      if (q) {
        const hay = `${item.id} ${item.filename} ${item.inspectionName ?? ''} ${item.locationLabel ?? ''} ${item.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }
}
