export type InfrastructureType =
  | 'water-tank'
  | 'irrigation-canal'
  | 'dam-wall'
  | 'bridge-pier'
  | 'culvert'
  | 'other';

export type DataSourceType = 'real-upload' | 'demo-synthetic';

export type IngestionSource =
  | 'manual_upload'
  | 'edge_watcher'
  | 'browser_auto'
  | 'demo_sample';

export type InspectionStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'REVIEW_REQUIRED'
  | 'FAILED';

export type CalibrationMode = 'laser-50mm-calibrated' | 'uncalibrated-px';
export type CalibrationSource = 'laser_50mm_auto' | 'operator_scale' | 'default_fallback';
export type TraceSource = 'auto_centerline' | 'operator_trace';
export type RiskTier = 'LOW' | 'MODERATE' | 'CRITICAL';

export type ProcessingOrigin = 'local-node-cv' | 'aws-lambda-cv';

export type HealthStatusKind =
  | 'CONNECTING'
  | 'LOCAL_DEMO'
  | 'AWS_LIVE'
  | 'AWS_UNAVAILABLE'
  | 'ERROR';

export const MIN_UPLOAD_BYTES = 1024;
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024; // 12 MB
export const MIN_IMAGE_DIMENSION = 160;
export const MAX_IMAGE_DIMENSION = 4096;
export const ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedContentType = (typeof ALLOWED_CONTENT_TYPES)[number];

export const ASSET_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export const INFRASTRUCTURE_LABELS: Record<InfrastructureType, string> = {
  'water-tank': 'Civic / Municipal Water Tank',
  'irrigation-canal': 'Irrigation Canal Lining',
  'dam-wall': 'Dam / Reservoir Wall',
  'bridge-pier': 'Bridge Pier / Abutment',
  culvert: 'Culvert / Aqueduct Wall',
  other: 'Other Submerged Concrete',
};

export const INGESTION_SOURCE_LABELS: Record<IngestionSource, string> = {
  manual_upload: 'Manual Upload',
  edge_watcher: 'ROV Edge Watcher',
  browser_auto: 'Browser Auto-Capture',
  demo_sample: 'Judge Sample',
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
  asset_id?: string;
  ingestion_source?: IngestionSource;
}

export interface UploadUrlResponse {
  inspectionId: string;
  uploadMethod: 'POST' | 'PUT';
  uploadUrl: string;
  uploadFields?: Record<string, string>;
  key?: string;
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
  inspection_id?: string;
  asset_id?: string;
  status: InspectionStatus;
  filename: string;
  contentType?: AllowedContentType;
  fileSizeBytes?: number;
  inspectionName?: string;
  infrastructureType?: InfrastructureType;
  locationLabel?: string;
  notes?: string;
  dataSource?: DataSourceType;
  ingestion_source?: IngestionSource;
  processingOrigin?: ProcessingOrigin;
  calibrationMode?: CalibrationMode;
  calibration_source?: CalibrationSource;
  calibration_mm_per_px?: number;
  laser_dots_px?: [[number, number], [number, number]] | null;
  trace_source?: TraceSource;
  centerline?: [number, number][];
  screeningLabel?: string;
  dotDistancePx?: number;
  scaleMmPerPx?: number;
  crackWidthPx?: number;
  maxCandidateWidthPx?: number;
  widthMm?: number;
  crack_median_width_mm?: number;
  crack_max_width_mm?: number;
  crack_total_length_cm?: number;
  crack_area_cm2?: number;
  confidence?: number;
  water_depth_m?: number;
  water_loss_liters_per_day?: number;
  annual_loss_inr?: number;
  risk_index?: number;
  risk_tier?: RiskTier;
  candidateCount?: number;
  totalCandidateAreaPx?: number;
  candidates?: CandidateRegion[];
  quality?: ImageQualityMetrics;
  imageUrl?: string;
  raw_image_key?: string;
  raw_image_url?: string;
  annotated_image_key?: string;
  annotated_image_url?: string;
  limitations?: string[];
  errorMessage?: string;
  depthM?: number;
  createdAt: string;
  updatedAt?: string;
  source: 'real-api';
}

export interface ComparisonResult {
  baseline: RealInspectionResult;
  followup: RealInspectionResult;
  asset_id: string;
  elapsed_days: number;
  width_delta_mm: number;
  width_growth_pct: number;
  width_rate_mm_per_day: number;
  area_delta_cm2: number;
  water_loss_delta_l_day: number;
  risk_delta: number;
  scale_mismatch_warning: boolean;
  scale_mismatch_reason: string | null;
}

export interface TelemetryPacket {
  packet_id: string;
  asset_id: string;
  timestamp: string;
  depth_m: number;
  pressure_kpa: number;
  altitude_m?: number;
  altitude_guard_active?: boolean;
  buoyancy_trim?: string;
  acoustic_hiss_pct: number;
  acoustic_state: 'Ambient Flow' | 'Elevated Hiss' | 'Active Leak Detected';
  battery_voltage_v: number;
  power_source_label: string;
  thruster_port_pct: number;
  thruster_stbd_pct: number;
  thruster_vert_pct: number;
  tether_ok: boolean;
  source: 'esp32_tether' | 'test_packet' | 'cli_stream';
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

export function resolveImageContentType(
  file: { name: string; type?: string },
): AllowedContentType | null {
  const rawType = (file.type ?? '').toLowerCase().trim();
  if (rawType === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_CONTENT_TYPES.includes(rawType as AllowedContentType)) {
    return rawType as AllowedContentType;
  }
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  return null;
}

export function validateUploadCandidate(
  file: { name: string; type: string; size: number },
  dimensions?: { width: number; height: number },
): string | null {
  if (!resolveImageContentType(file)) {
    return 'Only JPEG (.jpg, .jpeg), PNG (.png), and WebP (.webp) images are accepted.';
  }
  if (file.size < MIN_UPLOAD_BYTES) {
    return `Image is too small (${file.size} bytes). Minimum size is 1 KB.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `Image exceeds the 12 MB upload limit (${(file.size / (1024 * 1024)).toFixed(2)} MB).`;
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

export function classifyAcousticState(
  hissPct: number,
): 'Ambient Flow' | 'Elevated Hiss' | 'Active Leak Detected' {
  if (hissPct >= 62) return 'Active Leak Detected';
  if (hissPct >= 26) return 'Elevated Hiss';
  return 'Ambient Flow';
}
