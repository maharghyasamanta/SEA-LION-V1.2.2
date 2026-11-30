import {
  DataSourceType,
  HealthResponse,
  HealthStatusKind,
  InfrastructureType,
  RealInspectionResult,
  UploadUrlRequest,
  UploadUrlResponse,
} from './inspectionContract';

export type { RealInspectionResult };

export interface UploadAndAnalyzeOptions {
  file: Blob;
  filename: string;
  contentType?: 'image/jpeg' | 'image/png';
  inspectionName: string;
  infrastructureType: InfrastructureType;
  locationLabel: string;
  notes?: string;
  dataSource: DataSourceType;
  apiBase: string;
  accessToken?: string;
  fetchFn?: typeof fetch;
  pollIntervalMs?: number;
  maxPolls?: number;
  onProgress?: (stage: string) => void;
}

export interface RunRealAnalysisOptions {
  sampleImagePath: string;
  filename: string;
  apiBase: string;
  accessToken?: string;
  fetchFn?: typeof fetch;
  pollIntervalMs?: number;
  maxPolls?: number;
  onProgress?: (stage: string) => void;
}

export interface HealthProbeOutcome {
  statusKind: HealthStatusKind;
  health: HealthResponse | null;
  latencyMs: number | null;
  error: string | null;
}

async function parseJsonError(res: Response, fallback: string): Promise<string> {
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      return body.error ?? body.message ?? `${fallback} (HTTP ${res.status})`;
    } catch {
      return `${fallback} (HTTP ${res.status})`;
    }
  }
  return `${fallback} (HTTP ${res.status} non-JSON response)`;
}

function buildAuthHeaders(accessToken?: string): Record<string, string> {
  const trimmed = accessToken?.trim();
  return trimmed ? { Authorization: `Bearer ${trimmed}` } : {};
}

export async function probeHealthStatus({
  apiBase,
  fetchFn = fetch,
}: {
  apiBase: string;
  fetchFn?: typeof fetch;
}): Promise<HealthProbeOutcome> {
  const cleanBase = apiBase.replace(/\/$/, '');
  const isRemote = cleanBase.length > 0;
  const endpoint = isRemote ? `${cleanBase}/health` : '/api/health';
  const started = Date.now();

  try {
    const response = await fetchFn(endpoint, { headers: { Accept: 'application/json' } });
    const latencyMs = Math.max(1, Date.now() - started);
    if (!response.ok) {
      return {
        statusKind: isRemote ? 'AWS_UNAVAILABLE' : 'ERROR',
        health: null,
        latencyMs,
        error: `HTTP ${response.status} from ${endpoint}`,
      };
    }

    const data = (await response.json()) as HealthResponse;
    if (!data?.ok || data.service !== 'sea-lion-api') {
      return {
        statusKind: isRemote ? 'AWS_UNAVAILABLE' : 'ERROR',
        health: data ?? null,
        latencyMs,
        error: 'Unexpected /health payload.',
      };
    }

    if (isRemote && data.mode === 'aws') {
      return { statusKind: 'AWS_LIVE', health: data, latencyMs, error: null };
    }
    if (!isRemote && (data.mode === 'local' || data.mode === 'SAMPLE')) {
      return { statusKind: 'LOCAL_DEMO', health: data, latencyMs, error: null };
    }
    return {
      statusKind: isRemote ? 'AWS_UNAVAILABLE' : 'LOCAL_DEMO',
      health: data,
      latencyMs,
      error: isRemote ? `Remote health reported mode="${data.mode}", expected "aws".` : null,
    };
  } catch (err) {
    return {
      statusKind: isRemote ? 'AWS_UNAVAILABLE' : 'ERROR',
      health: null,
      latencyMs: null,
      error: err instanceof Error ? err.message : 'Unable to reach /health endpoint',
    };
  }
}

export async function uploadAndAnalyzeInspection({
  file,
  filename,
  contentType,
  inspectionName,
  infrastructureType,
  locationLabel,
  notes,
  dataSource,
  apiBase,
  accessToken,
  fetchFn = fetch,
  pollIntervalMs = 1000,
  maxPolls = 24,
  onProgress,
}: UploadAndAnalyzeOptions): Promise<RealInspectionResult> {
  const cleanBase = apiBase.replace(/\/$/, '');
  const uploadUrlEndpoint = cleanBase ? `${cleanBase}/upload-url` : '/api/upload-url';
  const inspectionEndpoint = (id: string) =>
    cleanBase
      ? `${cleanBase}/inspections/${encodeURIComponent(id)}`
      : `/api/inspections/${encodeURIComponent(id)}`;

  const resolvedType: 'image/jpeg' | 'image/png' =
    contentType ??
    (file.type === 'image/jpeg' || filename.toLowerCase().endsWith('.jpg') || filename.toLowerCase().endsWith('.jpeg')
      ? 'image/jpeg'
      : 'image/png');

  const reqPayload: UploadUrlRequest = {
    filename,
    contentType: resolvedType,
    fileSizeBytes: file.size,
    inspectionName,
    infrastructureType,
    locationLabel,
    notes,
    dataSource,
  };

  onProgress?.(`Requesting presigned POST policy from ${uploadUrlEndpoint}...`);
  let metaRes: Response;
  try {
    metaRes = await fetchFn(uploadUrlEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...buildAuthHeaders(accessToken),
      },
      body: JSON.stringify(reqPayload),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    throw new Error(`Inspection API unreachable at ${uploadUrlEndpoint}: ${detail}`);
  }

  if (!metaRes.ok) {
    const msg = await parseJsonError(metaRes, `Upload authorization failed at ${uploadUrlEndpoint}`);
    throw new Error(msg);
  }

  const resType = metaRes.headers.get('content-type') ?? '';
  if (!resType.includes('application/json')) {
    throw new Error(`Expected JSON from ${uploadUrlEndpoint}, received "${resType || 'unknown'}".`);
  }

  const uploadMeta = (await metaRes.json()) as UploadUrlResponse;
  if (!uploadMeta.uploadUrl || !uploadMeta.inspectionId || !uploadMeta.uploadFields) {
    throw new Error('API response missing uploadUrl, uploadFields, or inspectionId.');
  }

  onProgress?.('Uploading image via multipart POST policy...');
  const formData = new FormData();
  for (const [k, v] of Object.entries(uploadMeta.uploadFields)) {
    formData.append(k, v);
  }
  formData.append('file', file, filename);

  const isLocalUpload = uploadMeta.uploadUrl.startsWith('/');
  const postRes = await fetchFn(uploadMeta.uploadUrl, {
    method: 'POST',
    // Never forward API Bearer token to external S3 presigned POST URL
    headers: isLocalUpload ? buildAuthHeaders(accessToken) : undefined,
    body: formData,
  });

  if (!postRes.ok) {
    const errText = await parseJsonError(postRes, 'Image upload failed');
    throw new Error(errText);
  }

  for (let attempt = 1; attempt <= maxPolls; attempt++) {
    onProgress?.(
      `Screening pixels & polling /inspections/${uploadMeta.inspectionId} (${attempt}/${maxPolls})...`,
    );
    const pollRes = await fetchFn(inspectionEndpoint(uploadMeta.inspectionId), {
      headers: {
        Accept: 'application/json',
        ...buildAuthHeaders(accessToken),
      },
    });

    if (!pollRes.ok) {
      const msg = await parseJsonError(pollRes, `Polling failed for ${uploadMeta.inspectionId}`);
      throw new Error(msg);
    }

    const record = (await pollRes.json()) as RealInspectionResult;
    if (record.status === 'COMPLETED') {
      return { ...record, source: 'real-api' };
    }
    if (record.status === 'FAILED') {
      throw new Error(
        record.errorMessage || `Inspection ${uploadMeta.inspectionId} failed during screening.`,
      );
    }

    if (attempt < maxPolls && pollIntervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  throw new Error(`Timed out waiting for /inspections/${uploadMeta.inspectionId} to complete.`);
}

export async function fetchInspections({
  apiBase,
  accessToken,
  infrastructureType,
  dataSource,
  status,
  search,
  fetchFn = fetch,
}: {
  apiBase: string;
  accessToken?: string;
  infrastructureType?: string;
  dataSource?: string;
  status?: string;
  search?: string;
  fetchFn?: typeof fetch;
}): Promise<RealInspectionResult[]> {
  const cleanBase = apiBase.replace(/\/$/, '');
  const baseEndpoint = cleanBase ? `${cleanBase}/inspections` : '/api/inspections';
  const params = new URLSearchParams();
  if (infrastructureType && infrastructureType !== 'all') {
    params.set('infrastructureType', infrastructureType);
  }
  if (dataSource && dataSource !== 'all') {
    params.set('dataSource', dataSource);
  }
  if (status && status !== 'all') {
    params.set('status', status);
  }
  if (search?.trim()) {
    params.set('search', search.trim());
  }
  const url = params.toString() ? `${baseEndpoint}?${params.toString()}` : baseEndpoint;

  const res = await fetchFn(url, {
    headers: {
      Accept: 'application/json',
      ...buildAuthHeaders(accessToken),
    },
  });

  if (!res.ok) {
    const msg = await parseJsonError(res, `Failed to load inspections from ${baseEndpoint}`);
    throw new Error(msg);
  }

  const data = (await res.json()) as { items?: RealInspectionResult[] };
  return (data.items ?? []).map((item) => ({ ...item, source: 'real-api' }));
}

export async function fetchInspectionById({
  id,
  apiBase,
  accessToken,
  fetchFn = fetch,
}: {
  id: string;
  apiBase: string;
  accessToken?: string;
  fetchFn?: typeof fetch;
}): Promise<RealInspectionResult> {
  const cleanBase = apiBase.replace(/\/$/, '');
  const endpoint = cleanBase
    ? `${cleanBase}/inspections/${encodeURIComponent(id)}`
    : `/api/inspections/${encodeURIComponent(id)}`;

  const res = await fetchFn(endpoint, {
    headers: {
      Accept: 'application/json',
      ...buildAuthHeaders(accessToken),
    },
  });
  if (!res.ok) {
    const msg = await parseJsonError(res, `Failed to load inspection ${id}`);
    throw new Error(msg);
  }
  const item = (await res.json()) as RealInspectionResult;
  return { ...item, source: 'real-api' };
}

/**
 * Convenience wrapper used by the Showcase Camera Inset to send a synthetic sample
 * frame through the real upload & screening API while tagging it explicitly as demo-synthetic.
 */
export async function runRealCrackAnalysis({
  sampleImagePath,
  filename,
  apiBase,
  accessToken,
  fetchFn = fetch,
  pollIntervalMs = 1000,
  maxPolls = 18,
  onProgress,
}: RunRealAnalysisOptions): Promise<RealInspectionResult> {
  onProgress?.('Loading synthetic sample frame from /samples/...');
  const sampleRes = await fetchFn(sampleImagePath);
  if (!sampleRes.ok) {
    throw new Error(`Could not load sample image (${sampleImagePath}): HTTP ${sampleRes.status}`);
  }
  const imageBlob = await sampleRes.blob();

  return uploadAndAnalyzeInspection({
    file: imageBlob,
    filename,
    contentType: imageBlob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
    inspectionName: `Showcase Sample (${filename})`,
    infrastructureType: 'dam-wall',
    locationLabel: 'Demo Dam Simulation',
    notes: 'Synthetic frame submitted from Showcase simulation.',
    dataSource: 'demo-synthetic',
    apiBase,
    accessToken,
    fetchFn,
    pollIntervalMs,
    maxPolls,
    onProgress,
  });
}
