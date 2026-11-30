export type InfrastructureType =
  | 'water-tank'
  | 'irrigation-canal'
  | 'dam-wall'
  | 'bridge-pier'
  | 'culvert'
  | 'other';

export type DataSourceType = 'real-upload' | 'demo-synthetic';

export type InspectionStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export type CalibrationMode = 'laser-50mm-calibrated' | 'uncalibrated-px';

export type ProcessingOrigin = 'local-node-cv' | 'aws-lambda-cv';

export type HealthStatusKind =
  | 'CONNECTING'
  | 'LOCAL_DEMO'
  | 'AWS_LIVE'
  | 'AWS_UNAVAILABLE'
  | 'ERROR';

export const MIN_UPLOAD_BYTES = 1024;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const MIN_IMAGE_DIMENSION = 160;
export const MAX_IMAGE_DIMENSION = 4096;
export const ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png'] as const;
export type AllowedContentType = (typeof ALLOWED_CONTENT_TYPES)[number];

export const INFRASTRUCTURE_LABELS: Record<InfrastructureType, string> = {
  'water-tank': 'Civic / Municipal Water Tank',
  'irrigation-canal': 'Irrigation Canal Lining',
  'dam-wall': 'Dam / Reservoir Wall',
  'bridge-pier': 'Bridge Pier / Abutment',
  culvert: 'Culvert / Aqueduct Wall',
  other: 'Other Submerged Concrete',
};

export interface UploadUrlRequest {
  filename: string;
  contentType: AllowedContentType;
  fileSizeBytes: number;
  inspectionName: string;
  infrastructureType: InfrastructureType;
  locationLabel: string;
  notes?: string;
  dataSource: DataSourceType;
}

export interface UploadUrlResponse {
  inspectionId: string;
  uploadMethod: 'POST';
  uploadUrl: string;
  uploadFields: Record<string, string>;
  expiresInSeconds: number;
  maxFileSizeBytes: number;
}

export interface ImageQualityMetrics {
  widthPx: number;
  heightPx: number;
  meanBrightness: number; // 0..255 Rec.601 luminance
  contrastP95MinusP5: number; // 0..255
  sharpnessGradient: number; // mean Sobel edge energy
  qualityFlag: 'GOOD' | 'LOW_CONTRAST' | 'DARK' | 'BLURRY';
}

export interface CandidateRegion {
  id: string;
  xPx: number;
  yPx: number;
  wPx: number;
  hPx: number;
  /** Normalized 0..1 coordinates for crisp SVG overlay scaling */
  xNorm: number;
  yNorm: number;
  wNorm: number;
  hNorm: number;
  areaPx: number;
  estimatedWidthPx: number;
  confidenceScore: number; // 0..1 deterministic screening score
}

export interface RealInspectionResult {
  id: string;
  status: InspectionStatus;
  filename: string;
  contentType?: AllowedContentType;
  fileSizeBytes?: number;
  inspectionName?: string;
  infrastructureType?: InfrastructureType;
  locationLabel?: string;
  notes?: string;
  dataSource?: DataSourceType;
  processingOrigin?: ProcessingOrigin;
  calibrationMode?: CalibrationMode;
  screeningLabel?: string;
  dotDistancePx?: number;
  scaleMmPerPx?: number;
  crackWidthPx?: number;
  maxCandidateWidthPx?: number;
  widthMm?: number;
  candidateCount?: number;
  totalCandidateAreaPx?: number;
  candidates?: CandidateRegion[];
  quality?: ImageQualityMetrics;
  imageUrl?: string;
  errorMessage?: string;
  depthM?: number;
  createdAt: string;
  updatedAt?: string;
  source: 'real-api';
}

export interface HealthResponse {
  ok: boolean;
  service: string;
  stage: string;
  region: string;
  mode: string;
  timestamp: string;
  dependencies?: {
    s3Configured?: boolean;
    dynamoConfigured?: boolean;
    authConfigured?: boolean;
  };
}

export function validateUploadCandidate(
  file: { name: string; type: string; size: number },
  dimensions?: { width: number; height: number },
): string | null {
  if (!ALLOWED_CONTENT_TYPES.includes(file.type as AllowedContentType)) {
    return 'Only JPEG (.jpg, .jpeg) and PNG (.png) images are accepted.';
  }
  if (file.size < MIN_UPLOAD_BYTES) {
    return `Image is too small (${file.size} bytes). Minimum size is 1 KB.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `Image exceeds the 5 MB upload limit (${(file.size / (1024 * 1024)).toFixed(2)} MB).`;
  }
  if (dimensions) {
    if (dimensions.width < MIN_IMAGE_DIMENSION || dimensions.height < MIN_IMAGE_DIMENSION) {
      return `Image dimensions (${dimensions.width}×${dimensions.height}) are below the ${MIN_IMAGE_DIMENSION}×${MIN_IMAGE_DIMENSION} px minimum.`;
    }
    if (dimensions.width > MAX_IMAGE_DIMENSION || dimensions.height > MAX_IMAGE_DIMENSION) {
      return `Image dimensions (${dimensions.width}×${dimensions.height}) exceed the ${MAX_IMAGE_DIMENSION}×${MAX_IMAGE_DIMENSION} px limit.`;
    }
  }
  return null;
}

export function sanitizeSingleLineText(value: string, maxLen: number): string {
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}
