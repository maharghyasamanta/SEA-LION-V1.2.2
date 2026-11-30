import { ChangeEvent, DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BatteryCharging,
  Camera,
  CheckCircle2,
  Eye,
  GitCompare,
  History as HistoryIcon,
  Image as ImageIcon,
  KeyRound,
  OctagonAlert,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sliders,
  Upload,
  Video,
  Waves,
  X,
} from 'lucide-react';
import {
  DEFAULT_THRESHOLDS,
  DEMO_DAM_CRACKS,
  SeverityThresholds,
  classifySeverity,
} from '../lib/crackAnalysis';
import {
  ASSET_ID_RE,
  AllowedContentType,
  ComparisonResult,
  HealthResponse,
  HealthStatusKind,
  INFRASTRUCTURE_LABELS,
  INGESTION_SOURCE_LABELS,
  InfrastructureType,
  IngestionSource,
  MAX_IMAGE_DIMENSION,
  MAX_UPLOAD_BYTES,
  RealInspectionResult,
  RiskTier,
  TelemetryPacket,
  resolveImageContentType,
  validateUploadCandidate,
} from '../lib/inspectionContract';
import {
  compareInspections,
  fetchInspectionById,
  fetchLatestTelemetry,
  ingestTelemetryPacket,
  presignAndAnalyzeInspection,
  simulateEdgeDropFrame,
} from '../lib/realApi';
import {
  HISTORY_CATEGORY_OPTIONS,
  HistoryCategoryId,
  UnifiedHistoryEntry,
  buildUnifiedHistoryEntries,
  filterUnifiedHistoryEntries,
} from '../lib/historyCatalog';
import { SceneId } from '../lib/sim/engineTypes';
import { CrackTraceEditor } from './CrackTraceEditor';
import { SeverityBadge } from './SeverityBadge';

function RiskTierBadge({ tier, index }: { tier?: RiskTier; index?: number }) {
  if (!tier) return <span className="font-mono text-xs text-slate-500">—</span>;
  const cls =
    tier === 'CRITICAL'
      ? 'border-rose-500 bg-rose-100 text-rose-900 dark:border-rose-700 dark:bg-rose-950/60 dark:text-rose-200'
      : tier === 'MODERATE'
        ? 'border-amber-500 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200'
        : 'border-emerald-500 bg-emerald-100 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-xs font-semibold ${cls}`}>
      <span>{tier}</span>
      {index !== undefined && <span className="tabular-nums">({index.toFixed(1)})</span>}
    </span>
  );
}

function ImageResultPreview({ result }: { result: RealInspectionResult }) {
  const [viewMode, setViewMode] = useState<'annotated' | 'raw'>(
    result.annotated_image_url ? 'annotated' : 'raw',
  );

  useEffect(() => {
    setViewMode(result.annotated_image_url ? 'annotated' : 'raw');
  }, [result.id, result.annotated_image_url]);

  const activeUrl =
    viewMode === 'annotated' && result.annotated_image_url
      ? result.annotated_image_url
      : result.raw_image_url ?? result.imageUrl;

  if (!activeUrl) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
          {viewMode === 'annotated' ? 'Annotated CV Overlay (Cyan Centerline · Orange Ticks · Green Lasers)' : 'Raw Captured Frame'}
        </span>
        {result.annotated_image_url && (
          <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0F1623] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('annotated')}
              className={`min-h-[34px] rounded-md px-2.5 py-1 font-semibold cursor-pointer ${
                viewMode === 'annotated'
                  ? 'bg-sky-700 text-white dark:bg-cyan-500 dark:text-slate-950'
                  : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              Annotated
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`min-h-[34px] rounded-md px-2.5 py-1 font-semibold cursor-pointer ${
                viewMode === 'raw'
                  ? 'bg-sky-700 text-white dark:bg-cyan-500 dark:text-slate-950'
                  : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              Raw Frame
            </button>
          </div>
        )}
      </div>

      <div className="relative overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950">
        <img
          src={activeUrl}
          alt={`${viewMode} inspection frame ${result.filename}`}
          className="block w-full h-auto max-h-[340px] object-contain mx-auto"
        />
      </div>
    </div>
  );
}

interface InspectTabProps {
  thresholds: SeverityThresholds;
  onThresholdsChange: (next: SeverityThresholds) => void;
  apiBase: string;
  accessToken: string;
  onAccessTokenChange: (token: string) => void;
  authConfigured: boolean;
  recentRecords: RealInspectionResult[];
  onRealAnalysisComplete: (result: RealInspectionResult) => void;
}

const SAMPLE_FRAMES = [
  { label: 'C-01 Hairline (Minor)', path: '/samples/crack-c01-minor.jpg' },
  { label: 'C-02 Lift Joint (Moderate)', path: '/samples/crack-c02-moderate.jpg' },
  { label: 'C-03 Active Seepage (Critical)', path: '/samples/crack-c03-leak.jpg' },
  { label: 'C-04 Toe Spall (Critical)', path: '/samples/crack-c04-critical.jpg' },
] as const;

export function InspectTab({
  thresholds,
  onThresholdsChange,
  apiBase,
  accessToken,
  onAccessTokenChange,
  authConfigured,
  recentRecords,
  onRealAnalysisComplete,
}: InspectTabProps) {
  // Automated Pipeline state
  const [assetId, setAssetId] = useState('DAM-SPILLWAY-01');
  const [waterDepthM, setWaterDepthM] = useState(3.2);
  const [streamSource, setStreamSource] = useState<'rov-sim-stream' | 'usb-camera'>('rov-sim-stream');
  const [captureIntervalSec, setCaptureIntervalSec] = useState<4 | 8 | 15>(8);
  const [autoCaptureActive, setAutoCaptureActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<string>('Simulated ROV camera stream ready');
  const [simulatingDrop, setSimulatingDrop] = useState(false);
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const sampleCycleIdxRef = useRef(0);

  // Manual Frame & Judge Calibration state
  const [mode, setMode] = useState<'real-upload' | 'demo-sample'>('real-upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preparedUpload, setPreparedUpload] = useState<{
    blob: Blob;
    contentType: AllowedContentType;
    resized: boolean;
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageDims, setImageDims] = useState<{ width: number; height: number } | null>(null);
  const [selectedSamplePath, setSelectedSamplePath] = useState<string>(SAMPLE_FRAMES[2].path);

  const [traceMode, setTraceMode] = useState<'auto' | 'manual'>('auto');
  const [tracePoints, setTracePoints] = useState<[number, number][]>([]);
  const [manualScaleOverride, setManualScaleOverride] = useState<string>('');
  const [inspectionName, setInspectionName] = useState('');
  const [infrastructureType, setInfrastructureType] = useState<InfrastructureType>('dam-wall');
  const [locationLabel, setLocationLabel] = useState('Khadakwasla Spillway Bay 3');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<RealInspectionResult | null>(null);
  const [showPasscodeInput, setShowPasscodeInput] = useState(authConfigured);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resultCardRef = useRef<HTMLDivElement | null>(null);
  const traceSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (authConfigured) setShowPasscodeInput(true);
  }, [authConfigured]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Clean up camera stream on unmount or switch
  useEffect(() => {
    if (streamSource !== 'usb-camera') {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
      setCameraStatus('Simulated ROV sample stream active');
      return;
    }

    let cancelled = false;
    const initCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraStatus('Browser camera unavailable — falling back to simulated ROV stream');
        setStreamSource('rov-sim-stream');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setCameraStatus('USB / Webcam live stream locked');
      } catch {
        if (!cancelled) {
          setCameraStatus('Camera permission denied or no USB endoscope detected — using simulated ROV stream');
          setStreamSource('rov-sim-stream');
        }
      }
    };
    void initCamera();

    return () => {
      cancelled = true;
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
    };
  }, [streamSource]);

  const captureAndUploadFrame = useCallback(async () => {
    if (!ASSET_ID_RE.test(assetId.trim())) {
      setPipelineError('Asset ID must match letters, numbers, dots, underscores, or hyphens.');
      setAutoCaptureActive(false);
      return;
    }
    setPipelineError(null);

    try {
      let blob: Blob;
      let filename: string;

      if (streamSource === 'usb-camera' && videoRef.current && videoRef.current.videoWidth >= 160) {
        const canvas = document.createElement('canvas');
        canvas.width = videoRef.current.videoWidth;
        canvas.height = videoRef.current.videoHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable for frame capture.');
        ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
        blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Failed to encode webcam JPEG.'))),
            'image/jpeg',
            0.9,
          );
        });
        filename = `rov_cam_${Date.now()}.jpg`;
      } else {
        const idx = sampleCycleIdxRef.current % SAMPLE_FRAMES.length;
        sampleCycleIdxRef.current += 1;
        const samplePath = SAMPLE_FRAMES[idx].path;
        const resp = await fetch(samplePath);
        if (!resp.ok) throw new Error(`Unable to read ${samplePath}`);
        blob = await resp.blob();
        filename = samplePath.split('/').pop() ?? 'rov_frame.jpg';
      }

      const result = await presignAndAnalyzeInspection({
        file: blob,
        filename,
        contentType: 'image/jpeg',
        inspectionName: `Auto-Capture · ${filename}`,
        infrastructureType: 'dam-wall',
        locationLabel: assetId.trim(),
        dataSource: 'real-upload',
        assetId: assetId.trim(),
        waterDepthM,
        autoDetect: true,
        ingestionSource: 'browser_auto',
        apiBase,
        accessToken,
      });
      onRealAnalysisComplete(result);
      setLastResult(result);
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : 'Auto-capture pipeline error');
    }
  }, [accessToken, apiBase, assetId, onRealAnalysisComplete, streamSource, waterDepthM]);

  useEffect(() => {
    if (!autoCaptureActive) return;
    void captureAndUploadFrame();
    const timer = window.setInterval(() => {
      void captureAndUploadFrame();
    }, captureIntervalSec * 1000);
    return () => window.clearInterval(timer);
  }, [autoCaptureActive, captureIntervalSec, captureAndUploadFrame]);

  const handleSimulateEdgeDrop = async () => {
    if (!ASSET_ID_RE.test(assetId.trim())) {
      setPipelineError('Enter a valid Asset ID (1–64 alphanumeric, ., _, -).');
      return;
    }
    setSimulatingDrop(true);
    setPipelineError(null);
    try {
      const idx = sampleCycleIdxRef.current % SAMPLE_FRAMES.length;
      sampleCycleIdxRef.current += 1;
      const sampleName = SAMPLE_FRAMES[idx].path.split('/').pop();
      const rec = await simulateEdgeDropFrame({
        apiBase,
        accessToken,
        assetId: assetId.trim(),
        sample: sampleName,
        waterDepthM,
      });
      onRealAnalysisComplete(rec);
      setLastResult(rec);
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : 'Simulate edge drop failed.');
    } finally {
      setSimulatingDrop(false);
    }
  };

  const processSelectedFile = useCallback(
    (file: File | null) => {
      setError(null);
      setLastResult(null);
      setTracePoints([]);
      setPreparedUpload(null);
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
      setImageDims(null);

      if (!file) {
        setSelectedFile(null);
        return;
      }

      const resolvedType = resolveImageContentType(file);
      if (!resolvedType) {
        setSelectedFile(null);
        setError('Only JPEG (.jpg, .jpeg), PNG (.png), and WebP (.webp) images are accepted.');
        return;
      }

      if (file.size < 1024) {
        setSelectedFile(null);
        setError(`Image is too small (${file.size} bytes). Minimum size is 1 KB.`);
        return;
      }

      const objUrl = URL.createObjectURL(file);
      setSelectedFile(file);
      setPreviewUrl(objUrl);
      if (!inspectionName.trim()) {
        setInspectionName(file.name.replace(/\.[^.]+$/, ''));
      }

      const img = new window.Image();
      img.onload = async () => {
        const naturalW = img.naturalWidth;
        const naturalH = img.naturalHeight;
        setImageDims({ width: naturalW, height: naturalH });

        if (naturalW < 160 || naturalH < 160) {
          setError(`Image dimensions (${naturalW}×${naturalH}) are below the 160×160 px minimum.`);
          return;
        }

        const needsResize =
          naturalW > MAX_IMAGE_DIMENSION ||
          naturalH > MAX_IMAGE_DIMENSION ||
          file.size > MAX_UPLOAD_BYTES;

        if (needsResize) {
          try {
            const maxTarget = 2048;
            const scale = Math.min(1, maxTarget / Math.max(naturalW, naturalH));
            const outW = Math.max(160, Math.round(naturalW * scale));
            const outH = Math.max(160, Math.round(naturalH * scale));
            const canvas = document.createElement('canvas');
            canvas.width = outW;
            canvas.height = outH;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas unavailable');
            ctx.drawImage(img, 0, 0, outW, outH);
            const blob = await new Promise<Blob>((resolve, reject) => {
              canvas.toBlob(
                (b) => (b ? resolve(b) : reject(new Error('Failed to compress oversized photo.'))),
                'image/jpeg',
                0.9,
              );
            });
            if (blob.size > MAX_UPLOAD_BYTES) {
              setError(`Compressed image still exceeds the 12 MB upload limit (${(blob.size / (1024 * 1024)).toFixed(2)} MB).`);
              return;
            }
            setImageDims({ width: outW, height: outH });
            setPreparedUpload({ blob, contentType: 'image/jpeg', resized: true });
          } catch (resizeErr) {
            setError(
              resizeErr instanceof Error
                ? resizeErr.message
                : `Image exceeds ${MAX_IMAGE_DIMENSION} px or 12 MB limit and could not be resized.`,
            );
          }
          return;
        }

        const basicError = validateUploadCandidate(file, { width: naturalW, height: naturalH });
        if (basicError) {
          setError(basicError);
        } else {
          setPreparedUpload({ blob: file, contentType: resolvedType, resized: false });
        }
      };
      img.onerror = () => {
        setError('Could not decode selected file as a valid JPEG, PNG, or WebP image.');
      };
      img.src = objUrl;
    },
    [inspectionName, previewUrl],
  );

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    processSelectedFile(e.target.files?.[0] ?? null);
  };

  const handleDropFile = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    if (dropped) {
      setMode('real-upload');
      processSelectedFile(dropped);
    }
  };

  const handleSubmitManual = async () => {
    setError(null);
    if (!ASSET_ID_RE.test(assetId.trim())) {
      setError('Asset ID must contain 1–64 alphanumeric, dot, underscore, or hyphen characters.');
      return;
    }
    if (traceMode === 'manual' && tracePoints.length < 2) {
      setError('Manual Trace Override requires at least 2 points along the crack centerline.');
      return;
    }

    let calOverride: number | undefined;
    if (manualScaleOverride.trim()) {
      const parsed = Number(manualScaleOverride.trim());
      if (!Number.isFinite(parsed) || parsed < 0.01 || parsed > 5.0) {
        setError('Optional scale override must be between 0.01 and 5.00 mm/px.');
        return;
      }
      calOverride = parsed;
    }

    if (mode === 'real-upload' && !selectedFile) {
      setError('No image selected yet — choose a JPEG, PNG, or WebP frame above, or load a Judge Reference Frame.');
      fileInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setProgress('Preparing presigned upload & deterministic analysis...');
    try {
      let fileBlob: Blob;
      let filename: string;
      let contentType: AllowedContentType = 'image/jpeg';
      let ingestionSource: IngestionSource = 'manual_upload';

      if (mode === 'real-upload') {
        if (!selectedFile) {
          throw new Error('Choose a JPEG, PNG, or WebP concrete/underwater image first.');
        }
        if (preparedUpload) {
          fileBlob = preparedUpload.blob;
          contentType = preparedUpload.contentType;
        } else {
          const fallbackType = resolveImageContentType(selectedFile);
          if (!fallbackType) {
            throw new Error('Only JPEG (.jpg, .jpeg), PNG (.png), and WebP (.webp) images are accepted.');
          }
          const validationError = validateUploadCandidate(selectedFile, imageDims ?? undefined);
          if (validationError) throw new Error(validationError);
          fileBlob = selectedFile;
          contentType = fallbackType;
        }
        filename = selectedFile.name;
      } else {
        const resp = await fetch(selectedSamplePath);
        if (!resp.ok) throw new Error(`Could not load ${selectedSamplePath}`);
        fileBlob = await resp.blob();
        filename = selectedSamplePath.split('/').pop() ?? 'sample.jpg';
        contentType = filename.endsWith('.png') ? 'image/png' : 'image/jpeg';
        ingestionSource = 'demo_sample';
      }

      const result = await presignAndAnalyzeInspection({
        file: fileBlob,
        filename,
        contentType,
        inspectionName: inspectionName.trim() || filename,
        infrastructureType,
        locationLabel: locationLabel.trim() || assetId.trim(),
        notes: notes.trim() || undefined,
        dataSource: ingestionSource === 'demo_sample' ? 'demo-synthetic' : 'real-upload',
        assetId: assetId.trim(),
        waterDepthM,
        trace: traceMode === 'manual' ? tracePoints : undefined,
        autoDetect: traceMode === 'auto',
        calibrationMmPerPx: calOverride,
        ingestionSource,
        apiBase,
        accessToken,
        onProgress: (msg) => setProgress(msg),
      });

      setLastResult(result);
      setProgress(null);
      onRealAnalysisComplete(result);
      window.requestAnimationFrame(() => {
        resultCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run inspection analysis.';
      setError(msg);
      if (/passcode|unauthorized|401|403/i.test(msg)) {
        setShowPasscodeInput(true);
      }
      setProgress(null);
    } finally {
      setSubmitting(false);
    }
  };

  const activeManualImageSrc = mode === 'real-upload' ? previewUrl : selectedSamplePath;
  const cliCommand = `python3 scripts/watch_rov_frames.py --folder ./rov_incoming --asset-id ${assetId || 'DAM-SPILLWAY-01'} --api-base ${apiBase || 'http://localhost:3000'} --depth-m ${waterDepthM}`;

  return (
    <div className="space-y-6">
      {/* TOP CARD: Automated ROV Visual Inspection Pipeline */}
      <section
        aria-label="Automated ROV Visual Inspection Pipeline"
        className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Video className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-950 dark:text-slate-50">
                Automated ROV Visual Inspection Pipeline
              </h1>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              Captures frames automatically via ROV folder watcher (<span className="font-mono">watch_rov_frames.py</span>) or browser camera stream &rarr; <span className="font-mono">POST /api/uploads/presign</span> &rarr; <span className="font-mono">PUT</span> &rarr; <span className="font-mono">POST /api/inspections/analyze</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoCaptureActive((prev) => !prev)}
              data-testid="toggle-auto-capture-btn"
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                autoCaptureActive
                  ? 'bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-500 dark:text-slate-950'
                  : 'bg-sky-700 text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400'
              }`}
            >
              {autoCaptureActive ? (
                <>
                  <Pause className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Stop Auto-Capture</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Start Auto-Capture</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleSimulateEdgeDrop()}
              disabled={simulatingDrop}
              data-testid="simulate-edge-drop-btn"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-4 py-2 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Radio className="h-4 w-4 shrink-0 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
              <span>{simulatingDrop ? 'Dropping Frame...' : 'Simulate Edge Drop Frame'}</span>
            </button>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="pipeline-asset-id" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Asset ID (for Longitudinal Compare)
              </label>
              <input
                id="pipeline-asset-id"
                type="text"
                value={assetId}
                onChange={(e) => setAssetId(e.target.value)}
                maxLength={64}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 font-mono text-sm text-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="pipeline-depth-m" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Water Head Depth (m · Torricelli Seepage)
              </label>
              <input
                id="pipeline-depth-m"
                type="number"
                min={0.1}
                max={50}
                step={0.1}
                value={waterDepthM}
                onChange={(e) => setWaterDepthM(Number(e.target.value) || 2.5)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 font-mono tabular-nums text-sm text-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="pipeline-stream-src" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Auto-Capture Source
              </label>
              <select
                id="pipeline-stream-src"
                value={streamSource}
                onChange={(e) => setStreamSource(e.target.value as 'rov-sim-stream' | 'usb-camera')}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
              >
                <option value="rov-sim-stream">ROV Sample Stream (50 mm Lasers)</option>
                <option value="usb-camera">Live USB Endoscope / Webcam</option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="pipeline-interval" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Capture Interval
              </label>
              <select
                id="pipeline-interval"
                value={captureIntervalSec}
                onChange={(e) => setCaptureIntervalSec(Number(e.target.value) as 4 | 8 | 15)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 font-mono text-sm text-slate-950 dark:text-slate-100"
              >
                <option value={4}>Every 4 seconds</option>
                <option value={8}>Every 8 seconds</option>
                <option value={15}>Every 15 seconds</option>
              </select>
            </div>

            <div className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Edge CLI Watcher Command (Pure Python Stdlib)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(cliCommand);
                    setCopiedCli(true);
                    window.setTimeout(() => setCopiedCli(false), 1800);
                  }}
                  className="font-mono text-xs font-semibold text-sky-700 dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  {copiedCli ? 'Copied' : 'Copy CLI'}
                </button>
              </div>
              <pre className="overflow-x-auto font-mono text-[11px] text-slate-700 dark:text-slate-300">
                {cliCommand}
              </pre>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Live Ingestion Queue
              </span>
              <span className="font-mono text-xs text-sky-700 dark:text-cyan-400">
                {cameraStatus}
              </span>
            </div>

            {streamSource === 'usb-camera' && (
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                className="w-full max-h-36 rounded border border-slate-700 bg-black object-cover"
              />
            )}

            {recentRecords.length === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-400 py-3">
                No ingested frames yet. Click <strong>Simulate Edge Drop Frame</strong> or <strong>Start Auto-Capture</strong> to ingest frames automatically.
              </p>
            ) : (
              <ul className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {recentRecords.slice(0, 5).map((rec) => (
                  <li
                    key={rec.id}
                    className="flex items-center justify-between gap-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0F1623] px-2.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-950 dark:text-slate-100 truncate">
                        {rec.asset_id ?? 'UNASSIGNED'} · {rec.filename}
                      </p>
                      <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {rec.ingestion_source ? INGESTION_SOURCE_LABELS[rec.ingestion_source] : 'Manual'} ·{' '}
                        {rec.crack_max_width_mm !== undefined
                          ? `${rec.crack_max_width_mm.toFixed(2)} mm`
                          : `${rec.crackWidthPx?.toFixed(1) ?? '—'} px`}
                      </p>
                    </div>
                    <RiskTierBadge tier={rec.risk_tier} index={rec.risk_index} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {pipelineError && (
          <div role="alert" className="rounded-lg border border-rose-400 dark:border-rose-700 bg-rose-100 dark:bg-rose-950/50 p-3 text-xs sm:text-sm text-rose-950 dark:text-rose-200">
            {pipelineError}
          </div>
        )}
      </section>

      {/* BOTTOM SPLIT: Manual Frame & Judge Calibration + Aperture Severity Thresholds */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <section className="lg:col-span-7 rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-950 dark:text-slate-50">
                Manual Frame &amp; Judge Calibration
              </h2>
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                Inspect a local JPEG/PNG/WebP or judge reference frame with optional manual trace override.
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-sky-800 dark:text-cyan-300">
              JPEG / PNG / WebP · Max 12 MB
            </span>
          </div>

          <div
            role="group"
            aria-label="Manual Input Source"
            className="grid grid-cols-2 gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-1"
          >
            <button
              type="button"
              onClick={() => {
                setMode('real-upload');
                setError(null);
              }}
              aria-pressed={mode === 'real-upload'}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                mode === 'real-upload'
                  ? 'bg-sky-700 text-white dark:bg-cyan-500 dark:text-slate-950'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Upload Real Frame</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('demo-sample');
                setError(null);
                setTracePoints([]);
              }}
              aria-pressed={mode === 'demo-sample'}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                mode === 'demo-sample'
                  ? 'bg-sky-700 text-white dark:bg-cyan-500 dark:text-slate-950'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Judge Reference Frame</span>
            </button>
          </div>

          {mode === 'real-upload' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDropFile}
              className={`space-y-3 rounded-lg border-2 border-dashed p-3.5 transition-colors ${
                dragActive
                  ? 'border-sky-600 bg-sky-50/70 dark:border-cyan-400 dark:bg-cyan-950/30'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12]'
              }`}
            >
              <label htmlFor="real-image-file-input" className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                Select or Drop Concrete / Underwater Image
              </label>
              <input
                ref={fileInputRef}
                id="real-image-file-input"
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                onChange={handleFileChange}
                className="block w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0F1623] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 file:mr-3 file:rounded-md file:border-0 file:bg-sky-700 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white dark:file:bg-cyan-500 dark:file:text-slate-950 cursor-pointer"
              />
              {selectedFile ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-600 dark:text-slate-400">
                  <span>
                    Selected: {selectedFile.name} · {( (preparedUpload?.blob.size ?? selectedFile.size) / 1024).toFixed(1)} KB
                    {imageDims ? ` · ${imageDims.width}×${imageDims.height} px` : ''}
                    {preparedUpload?.resized ? ' (auto-optimized)' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      processSelectedFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
                  >
                    Clear file
                  </button>
                </div>
              ) : (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Drag &amp; drop a photo here, choose a file above, or{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('demo-sample');
                      setError(null);
                    }}
                    className="font-semibold text-sky-700 dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    switch to a Judge Reference Frame
                  </button>
                  .
                </p>
              )}
              {previewUrl && traceMode === 'auto' && (
                <div className="overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950">
                  <img
                    src={previewUrl}
                    alt="Selected inspection frame preview"
                    className="block max-h-48 w-auto max-w-full object-contain mx-auto"
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <label htmlFor="inspect-sample-select" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                Select Reference Frame from <span className="font-mono">/samples/</span>
              </label>
              <select
                id="inspect-sample-select"
                value={selectedSamplePath}
                onChange={(e) => {
                  setSelectedSamplePath(e.target.value);
                  setTracePoints([]);
                }}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
              >
                {SAMPLE_FRAMES.map((item) => (
                  <option key={item.path} value={item.path}>
                    {item.path} ({item.label})
                  </option>
                ))}
              </select>
              {traceMode === 'auto' && (
                <div className="overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950">
                  <img
                    src={selectedSamplePath}
                    alt="Selected reference frame preview"
                    className="block max-h-44 w-auto max-w-full object-contain mx-auto"
                  />
                </div>
              )}
            </div>
          )}

          {/* Centerline Trace Mode Toggle + CrackTraceEditor */}
          <div
            ref={traceSectionRef}
            className="space-y-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Centerline Mode
              </span>
              <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-700 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTraceMode('auto')}
                  className={`min-h-[34px] rounded-md px-3 py-1 font-semibold cursor-pointer ${
                    traceMode === 'auto'
                      ? 'bg-sky-700 text-white dark:bg-cyan-500 dark:text-slate-950'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Auto-Centerline
                </button>
                <button
                  type="button"
                  onClick={() => setTraceMode('manual')}
                  className={`min-h-[34px] rounded-md px-3 py-1 font-semibold cursor-pointer ${
                    traceMode === 'manual'
                      ? 'bg-sky-700 text-white dark:bg-cyan-500 dark:text-slate-950'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Manual Trace Override
                </button>
              </div>
            </div>

            {traceMode === 'manual' && activeManualImageSrc && (
              <CrackTraceEditor
                imageSrc={activeManualImageSrc}
                alt="Crack centerline manual tracing workspace"
                points={tracePoints}
                onChange={setTracePoints}
                disabled={submitting}
              />
            )}

            {traceMode === 'manual' && !activeManualImageSrc && (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Select an image above to trace its centerline manually.
              </p>
            )}
          </div>

          {/* Metadata & Optional Scale Override */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="inspection-name-input" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Inspection Label
              </label>
              <input
                id="inspection-name-input"
                type="text"
                maxLength={100}
                value={inspectionName}
                onChange={(e) => setInspectionName(e.target.value)}
                placeholder="e.g., Spillway Pier 3 North"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="infrastructure-type-select" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Infrastructure Type
              </label>
              <select
                id="infrastructure-type-select"
                value={infrastructureType}
                onChange={(e) => setInfrastructureType(e.target.value as InfrastructureType)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
              >
                {(Object.entries(INFRASTRUCTURE_LABELS) as [InfrastructureType, string][]).map(
                  ([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ),
                )}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="location-label-input" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Site Location
              </label>
              <input
                id="location-label-input"
                type="text"
                maxLength={100}
                value={locationLabel}
                onChange={(e) => setLocationLabel(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="scale-override-input" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Scale Override (mm/px · Optional)
              </label>
              <input
                id="scale-override-input"
                type="text"
                value={manualScaleOverride}
                onChange={(e) => setManualScaleOverride(e.target.value)}
                placeholder="Auto 50 mm laser dots"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 font-mono text-sm text-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Optional In-Memory Passcode */}
          <div>
            {!showPasscodeInput ? (
              <button
                type="button"
                onClick={() => setShowPasscodeInput(true)}
                className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-medium text-sky-800 dark:text-cyan-300 hover:underline cursor-pointer"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Enter Inspector Access Passcode (for protected AWS API)</span>
              </button>
            ) : (
              <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-3 space-y-1.5">
                <label htmlFor="inspector-passcode-input" className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <KeyRound className="h-3.5 w-3.5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
                  <span>Inspector Access Passcode (kept in memory only)</span>
                </label>
                <input
                  id="inspector-passcode-input"
                  type="password"
                  autoComplete="off"
                  value={accessToken}
                  onChange={(e) => onAccessTokenChange(e.target.value)}
                  placeholder={authConfigured ? 'Required by active API authorizer' : 'Leave blank in open local sandbox'}
                  className="w-full min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0F1623] px-3 py-2 text-sm font-mono text-slate-950 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleSubmitManual()}
              disabled={submitting}
              data-testid="run-manual-analysis-btn"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{submitting ? 'Analyzing Frame...' : 'Upload & Run Deterministic Analysis'}</span>
            </button>
            <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
              Asset: {assetId || 'DAM-SPILLWAY-01'} · Depth: {waterDepthM.toFixed(1)} m
            </span>
          </div>

          {progress && (
            <p className="font-mono text-xs text-sky-800 dark:text-cyan-300" role="status">
              {progress}
            </p>
          )}

          {error && (
            <div role="alert" className="rounded-lg border border-rose-400 dark:border-rose-700 bg-rose-100 dark:bg-rose-950/50 p-4 text-sm text-rose-950 dark:text-rose-200 flex items-start gap-2.5">
              <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-2">
                <p className="font-semibold">Analysis Not Started</p>
                <p>{error}</p>
                {mode === 'real-upload' && !selectedFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('demo-sample');
                      setError(null);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-rose-400 dark:border-rose-600 bg-white dark:bg-[#070B12] px-3 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Load Judge Reference Frame Instead</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {lastResult && (
            <div
              ref={resultCardRef}
              data-testid="screening-result-card"
              className="rounded-xl border border-emerald-500 dark:border-emerald-700 bg-white dark:bg-[#070B12] p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <h3 className="text-base font-bold text-slate-950 dark:text-slate-50">
                    Measurement Output · <span className="font-mono">{lastResult.id}</span>
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <RiskTierBadge tier={lastResult.risk_tier} index={lastResult.risk_index} />
                  {lastResult.crack_max_width_mm !== undefined && (
                    <SeverityBadge
                      severity={classifySeverity(lastResult.crack_max_width_mm, thresholds)}
                      size="sm"
                    />
                  )}
                </div>
              </div>

              <ImageResultPreview result={lastResult} />

              {lastResult.calibration_source === 'default_fallback' && (
                <div className="rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-100/80 dark:bg-amber-950/50 p-3 text-xs text-amber-950 dark:text-amber-200">
                  Fallback 0.25 mm/px scale applied (no twin 50 mm green laser dots detected). Physical laser calibration is required before engineering sign-off.
                </div>
              )}

              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs">
                <div>
                  <dt className="text-slate-600 dark:text-slate-400">Median Width (P50)</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-base font-bold text-slate-950 dark:text-slate-50">
                    {lastResult.crack_median_width_mm?.toFixed(2) ?? '—'} mm
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-600 dark:text-slate-400">Max Width (P90)</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-base font-bold text-slate-950 dark:text-slate-50">
                    {lastResult.crack_max_width_mm?.toFixed(2) ?? '—'} mm
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-600 dark:text-slate-400">Length / Area</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-sm font-bold text-slate-950 dark:text-slate-50">
                    {lastResult.crack_total_length_cm?.toFixed(1) ?? '—'} cm · {lastResult.crack_area_cm2?.toFixed(2) ?? '—'} cm²
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-600 dark:text-slate-400">Est. Seepage Loss</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-sm font-bold text-sky-800 dark:text-cyan-300">
                    {lastResult.water_loss_liters_per_day?.toFixed(0) ?? '—'} L/d (₹{lastResult.annual_loss_inr?.toLocaleString() ?? '0'}/yr)
                  </dd>
                </div>
              </dl>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-600 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>File: {lastResult.filename}</span>
                  <span>Cal: {lastResult.calibration_source ?? '—'} ({lastResult.calibration_mm_per_px?.toFixed(4) ?? '—'} mm/px)</span>
                  <span>Trace: {lastResult.trace_source ?? '—'}</span>
                  <span>Confidence: {lastResult.confidence ?? 0}%</span>
                  <span>Status: {lastResult.status}</span>
                </div>
                {activeManualImageSrc && (
                  <button
                    type="button"
                    onClick={() => {
                      setTraceMode('manual');
                      traceSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}
                    className="font-sans text-xs font-semibold text-sky-700 dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    Refine with Manual Trace
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Right: Aperture Severity Thresholds */}
        <section className="lg:col-span-5 rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-slate-950 dark:text-slate-50">
                Aperture Severity Thresholds
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onThresholdsChange(DEFAULT_THRESHOLDS)}
              className="min-h-[44px] px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              Reset Defaults
            </button>
          </div>

          <p className="text-sm text-slate-700 dark:text-slate-300">
            Applies across calibrated inspection outputs, History aperture bands, and Simulation scenes.
          </p>

          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="minor-max-input" className="font-medium text-slate-900 dark:text-slate-100">
                  Minor Max Width (mm)
                </label>
                <span className="font-mono tabular-nums font-semibold text-slate-950 dark:text-slate-50">
                  &le; {thresholds.minorMaxMm.toFixed(2)} mm
                </span>
              </div>
              <input
                id="minor-max-input"
                type="range"
                min="0.1"
                max="0.8"
                step="0.05"
                value={thresholds.minorMaxMm}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  onThresholdsChange({
                    minorMaxMm: val,
                    moderateMaxMm: Math.max(val + 0.1, thresholds.moderateMaxMm),
                  });
                }}
                className="mt-2 w-full accent-sky-700 dark:accent-cyan-400 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="moderate-max-input" className="font-medium text-slate-900 dark:text-slate-100">
                  Moderate Max Width (mm)
                </label>
                <span className="font-mono tabular-nums font-semibold text-slate-950 dark:text-slate-50">
                  &le; {thresholds.moderateMaxMm.toFixed(2)} mm
                </span>
              </div>
              <input
                id="moderate-max-input"
                type="range"
                min="0.4"
                max="2.0"
                step="0.05"
                value={thresholds.moderateMaxMm}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  onThresholdsChange({
                    minorMaxMm: Math.min(thresholds.minorMaxMm, val - 0.1),
                    moderateMaxMm: val,
                  });
                }}
                className="mt-2 w-full accent-sky-700 dark:accent-cyan-400 cursor-pointer"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-slate-300 dark:border-slate-800 pt-4 text-xs">
            <SeverityBadge severity="Minor" size="sm" />
            <span className="font-mono text-slate-700 dark:text-slate-300">
              &le; {thresholds.minorMaxMm.toFixed(2)} mm
            </span>
            <SeverityBadge severity="Moderate" size="sm" />
            <span className="font-mono text-slate-700 dark:text-slate-300">
              {thresholds.minorMaxMm.toFixed(2)}–{thresholds.moderateMaxMm.toFixed(2)} mm
            </span>
            <SeverityBadge severity="Critical" size="sm" />
            <span className="font-mono text-slate-700 dark:text-slate-300">
              &gt; {thresholds.moderateMaxMm.toFixed(2)} mm
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}

interface HistoryTabProps {
  records: RealInspectionResult[];
  thresholds: SeverityThresholds;
  apiBase: string;
  accessToken: string;
  onRefresh: () => void;
  loading: boolean;
  autoSyncActive: boolean;
  onCompareRecord?: (record: RealInspectionResult) => void;
  onOpenSimulationScene?: (sceneId: SceneId) => void;
}

export function HistoryTab({
  records,
  thresholds,
  apiBase,
  accessToken,
  onRefresh,
  loading,
  autoSyncActive,
  onCompareRecord,
  onOpenSimulationScene,
}: HistoryTabProps) {
  const [category, setCategory] = useState<HistoryCategoryId>('all');
  const [search, setSearch] = useState('');
  const [infraFilter, setInfraFilter] = useState<string>('all');
  const [ingestionFilter, setIngestionFilter] = useState<string>('all');
  const [telemetryPackets, setTelemetryPackets] = useState<TelemetryPacket[]>([]);
  const [selectedRecord, setSelectedRecord] = useState<RealInspectionResult | null>(null);
  const [selectedEntry, setSelectedEntry] = useState<UnifiedHistoryEntry | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadTelemetryHistory = useCallback(async () => {
    try {
      const res = await fetchLatestTelemetry({ apiBase, accessToken });
      setTelemetryPackets(res.packets);
    } catch {
      // Keep existing telemetry packets if offline
    }
  }, [accessToken, apiBase]);

  useEffect(() => {
    void loadTelemetryHistory();
  }, [loadTelemetryHistory]);

  const allEntries = buildUnifiedHistoryEntries({
    records,
    telemetryPackets,
    thresholds,
  });

  const countsByCategory = new Map<HistoryCategoryId, number>();
  for (const entry of allEntries) {
    countsByCategory.set(entry.category, (countsByCategory.get(entry.category) ?? 0) + 1);
  }

  const filtered = filterUnifiedHistoryEntries(allEntries, {
    category,
    infraFilter,
    sourceFilter: ingestionFilter,
    search,
  });

  const handleSelectEntry = async (entry: UnifiedHistoryEntry) => {
    if (entry.cvRecord) {
      setSelectedEntry(null);
      setSelectedRecord(entry.cvRecord);
      setDetailLoading(true);
      try {
        const fresh = await fetchInspectionById({ id: entry.cvRecord.id, apiBase, accessToken });
        setSelectedRecord(fresh);
      } catch {
        // Fall back to already loaded record
      } finally {
        setDetailLoading(false);
      }
      return;
    }
    setSelectedRecord(null);
    setSelectedEntry(entry);
  };

  return (
    <div className="space-y-6">
      <section
        aria-label="Persisted Inspection History"
        className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-4"
        data-testid="history-panel"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HistoryIcon className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
            <h1 className="text-xl font-bold text-slate-950 dark:text-slate-50">
              Inspection &amp; Mission History
            </h1>
            <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
              {autoSyncActive ? '· Auto-Sync 4s' : '· Auto-Sync Paused'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onRefresh();
              void loadTelemetryHistory();
            }}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3.5 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        {/* All History Types Selector Strip */}
        <div
          role="group"
          aria-label="History Type Filter"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-800 bg-white dark:bg-[#070B12] p-2.5"
        >
          <span className="font-mono text-xs uppercase tracking-wider text-slate-600 dark:text-slate-400 px-1">
            HISTORY TYPE:
          </span>
          {HISTORY_CATEGORY_OPTIONS.map((opt) => {
            const active = category === opt.id;
            const count = opt.id === 'all' ? allEntries.length : (countsByCategory.get(opt.id) ?? 0);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCategory(opt.id)}
                aria-pressed={active}
                data-history-type={opt.id}
                className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-sky-700 bg-sky-700 text-white dark:border-cyan-400 dark:bg-cyan-500 dark:text-slate-950'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0F1623] text-slate-800 dark:text-slate-200 hover:border-sky-600 dark:hover:border-cyan-400'
                }`}
              >
                {opt.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-500 absolute left-3 top-3.5" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search asset, ID, target, scene..."
              aria-label="Search inspections"
              className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] pl-9 pr-3 py-2 text-sm text-slate-950 dark:text-slate-100"
            />
          </div>

          <select
            aria-label="Filter by infrastructure type"
            value={infraFilter}
            onChange={(e) => setInfraFilter(e.target.value)}
            className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
          >
            <option value="all">All Infrastructure Types</option>
            {(Object.entries(INFRASTRUCTURE_LABELS) as [InfrastructureType, string][]).map(
              ([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ),
            )}
          </select>

          <select
            aria-label="Filter by ingestion source"
            value={ingestionFilter}
            onChange={(e) => setIngestionFilter(e.target.value)}
            className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
          >
            <option value="all">All Ingestion &amp; Log Sources</option>
            {(Object.entries(INGESTION_SOURCE_LABELS) as [IngestionSource, string][]).map(
              ([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ),
            )}
            <option value="telemetry">ROV Telemetry Feed</option>
            <option value="simulation">Simulation Scene (Fictional)</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-400 dark:border-slate-700 bg-white dark:bg-[#070B12] p-6 space-y-2">
            <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
              No history entries match your current filters.
            </p>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              Switch History Type or reset filters to view persisted CV inspections, ROV telemetry packets, and all 7 simulation domain logs.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-300 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                  <th className="py-2 pr-4">Asset / Target / Packet</th>
                  <th className="py-2 pr-4">Source &amp; Provenance</th>
                  <th className="py-2 pr-4">Reading &amp; Severity</th>
                  <th className="py-2 pr-4">Risk / Context</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry) => {
                  const rec = entry.cvRecord;
                  const provCls =
                    entry.provenanceLabel === 'PERSISTED'
                      ? 'border-emerald-500/70 bg-emerald-100 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200'
                      : entry.provenanceLabel === 'TELEMETRY'
                        ? 'border-sky-500/70 bg-sky-100 text-sky-900 dark:border-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-200'
                        : 'border-amber-500/70 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200';
                  return (
                    <tr
                      key={entry.uid}
                      className="border-b border-slate-200 dark:border-slate-800/60 hover:bg-white/60 dark:hover:bg-slate-800/40"
                    >
                      <td className="py-3 pr-4">
                        <p className="font-semibold text-slate-950 dark:text-slate-50">
                          {entry.title}
                        </p>
                        <p className="font-mono text-xs text-slate-600 dark:text-slate-400">
                          {entry.subtitle}
                        </p>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-col items-start gap-1">
                          <span className="font-mono text-xs text-slate-800 dark:text-slate-200">
                            {entry.sourceLabel}
                          </span>
                          <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${provCls}`}>
                            {entry.provenanceLabel}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums text-xs sm:text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{entry.primaryMetric}</span>
                          {entry.severity && (
                            <SeverityBadge severity={entry.severity} size="sm" />
                          )}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-col gap-1">
                          {rec ? (
                            <RiskTierBadge tier={rec.risk_tier} index={rec.risk_index} />
                          ) : null}
                          <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                            {entry.secondaryLabel}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs">{entry.statusLabel}</td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSelectEntry(entry)}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:border-sky-600 dark:hover:border-cyan-400 cursor-pointer whitespace-nowrap"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>View</span>
                          </button>
                          {rec && onCompareRecord && (
                            <button
                              type="button"
                              onClick={() => onCompareRecord(rec)}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-1.5 text-xs font-semibold text-sky-700 dark:text-cyan-400 hover:border-sky-600 dark:hover:border-cyan-400 cursor-pointer whitespace-nowrap"
                            >
                              <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Compare</span>
                            </button>
                          )}
                          {entry.simulationTarget && onOpenSimulationScene && (
                            <button
                              type="button"
                              onClick={() => onOpenSimulationScene(entry.simulationTarget!.sceneId)}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:border-amber-500 cursor-pointer whitespace-nowrap"
                            >
                              <Play className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Open Scene</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedRecord && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Inspection Record Detail"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1220] p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-950 dark:text-slate-50">
                  {selectedRecord.asset_id ?? 'UNASSIGNED'} · {selectedRecord.inspectionName || selectedRecord.filename}
                </h2>
                <p className="font-mono text-xs text-slate-600 dark:text-slate-400">
                  {selectedRecord.id} · {selectedRecord.createdAt}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                aria-label="Close detail modal"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {detailLoading && (
              <p className="font-mono text-xs text-sky-700 dark:text-cyan-400">Refreshing record...</p>
            )}

            <ImageResultPreview result={selectedRecord} />

            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs">
              <div>
                <dt className="text-slate-500">P50 / P90 Width</dt>
                <dd className="font-mono tabular-nums font-bold text-slate-950 dark:text-slate-50 mt-0.5">
                  {selectedRecord.crack_median_width_mm?.toFixed(2) ?? '—'} / {selectedRecord.crack_max_width_mm?.toFixed(2) ?? '—'} mm
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Seepage Loss</dt>
                <dd className="font-mono tabular-nums font-bold text-sky-700 dark:text-cyan-300 mt-0.5">
                  {selectedRecord.water_loss_liters_per_day?.toFixed(0) ?? '—'} L/day
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Composite Risk</dt>
                <dd className="mt-0.5">
                  <RiskTierBadge tier={selectedRecord.risk_tier} index={selectedRecord.risk_index} />
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Calibration</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                  {selectedRecord.calibration_source ?? '—'}
                </dd>
              </div>
            </dl>

            {selectedRecord.limitations && selectedRecord.limitations.length > 0 && (
              <div className="rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-1 text-xs text-amber-950 dark:text-amber-200">
                <p className="font-semibold">Recorded Measurement Limitations:</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {selectedRecord.limitations.map((lim) => (
                    <li key={lim}>{lim}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {selectedEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="History Entry Detail"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1220] p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-950 dark:text-slate-50">
                  {selectedEntry.title}
                </h2>
                <p className="font-mono text-xs text-slate-600 dark:text-slate-400">
                  {selectedEntry.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                aria-label="Close entry detail modal"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {selectedEntry.telemetryPacket && (
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs">
                <div>
                  <dt className="text-slate-500">Depth &amp; Pressure</dt>
                  <dd className="font-mono tabular-nums font-bold text-slate-950 dark:text-slate-50 mt-0.5">
                    {selectedEntry.telemetryPacket.depth_m.toFixed(2)} m · {selectedEntry.telemetryPacket.pressure_kpa.toFixed(1)} kPa
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Piezo Acoustic Hiss</dt>
                  <dd className="font-mono tabular-nums font-bold text-slate-950 dark:text-slate-50 mt-0.5">
                    {selectedEntry.telemetryPacket.acoustic_hiss_pct.toFixed(1)}% ({selectedEntry.telemetryPacket.acoustic_state})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Topside Shore Power</dt>
                  <dd className="font-mono tabular-nums font-bold text-slate-950 dark:text-slate-50 mt-0.5">
                    {selectedEntry.telemetryPacket.battery_voltage_v.toFixed(2)} V
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Thruster PWM (P/S/V)</dt>
                  <dd className="font-mono tabular-nums font-bold text-slate-950 dark:text-slate-50 mt-0.5">
                    {selectedEntry.telemetryPacket.thruster_port_pct}% / {selectedEntry.telemetryPacket.thruster_stbd_pct}% / {selectedEntry.telemetryPacket.thruster_vert_pct}%
                  </dd>
                </div>
              </dl>
            )}

            {selectedEntry.simulationTarget && (
              <div className="space-y-4">
                <div className="rounded-lg border border-amber-500/70 bg-amber-100/80 dark:bg-amber-950/50 p-3 text-xs font-mono text-amber-950 dark:text-amber-200">
                  SIMULATED — {selectedEntry.simulationTarget.sceneName}, fictional target log (not real measurements).
                </div>

                {selectedEntry.simulationTarget.sampleImagePath && (
                  <div className="overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950">
                    <img
                      src={selectedEntry.simulationTarget.sampleImagePath}
                      alt={selectedEntry.simulationTarget.label}
                      className="block w-full h-auto max-h-[260px] object-contain mx-auto"
                    />
                  </div>
                )}

                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs">
                  <div>
                    <dt className="text-slate-500">Mission Scene</dt>
                    <dd className="font-semibold text-slate-950 dark:text-slate-50 mt-0.5">
                      {selectedEntry.simulationTarget.sceneShortLabel}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Target Class</dt>
                    <dd className="font-semibold text-slate-950 dark:text-slate-50 mt-0.5">
                      {selectedEntry.simulationTarget.targetClass}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Depth &amp; Reading</dt>
                    <dd className="font-mono text-slate-950 dark:text-slate-50 mt-0.5">
                      {selectedEntry.simulationTarget.depthM.toFixed(2)} m · {selectedEntry.simulationTarget.sizeLabel}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Severity</dt>
                    <dd className="mt-0.5">
                      <SeverityBadge severity={selectedEntry.simulationTarget.severity} size="sm" />
                    </dd>
                  </div>
                </dl>

                <p className="text-sm text-slate-700 dark:text-slate-300">
                  {selectedEntry.simulationTarget.note}
                </p>
                {selectedEntry.simulationTarget.recommendation && (
                  <p className="text-xs font-medium text-sky-800 dark:text-cyan-300">
                    Suggested follow-up: {selectedEntry.simulationTarget.recommendation}
                  </p>
                )}

                {onOpenSimulationScene && (
                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        const sid = selectedEntry.simulationTarget!.sceneId;
                        setSelectedEntry(null);
                        onOpenSimulationScene(sid);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 cursor-pointer"
                    >
                      <Play className="h-4 w-4" aria-hidden="true" />
                      <span>Open {selectedEntry.simulationTarget.sceneShortLabel} Simulation</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface CompareTabProps {
  records: RealInspectionResult[];
  apiBase: string;
  accessToken: string;
  initialFollowupId?: string;
}

export function CompareTab({
  records,
  apiBase,
  accessToken,
  initialFollowupId,
}: CompareTabProps) {
  const completed = records.filter(
    (r) => r.status === 'COMPLETED' || r.status === 'REVIEW_REQUIRED',
  );
  const [baselineId, setBaselineId] = useState<string>('');
  const [followupId, setFollowupId] = useState<string>(initialFollowupId ?? '');
  const [elapsedDaysOverride, setElapsedDaysOverride] = useState<string>('');
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [comparison, setComparison] = useState<ComparisonResult | null>(null);

  // Pair two records sharing the same asset_id whenever possible
  const groupsByAsset = new Map<string, RealInspectionResult[]>();
  for (const rec of completed) {
    const key = rec.asset_id ?? 'UNASSIGNED';
    const list = groupsByAsset.get(key) ?? [];
    list.push(rec);
    groupsByAsset.set(key, list);
  }
  const comparableGroup =
    Array.from(groupsByAsset.values()).find((group) => group.length >= 2) ?? null;

  useEffect(() => {
    if (!initialFollowupId) return;
    const target = completed.find((r) => r.id === initialFollowupId);
    setFollowupId(initialFollowupId);
    setCompareError(null);
    if (target) {
      const sameAsset = groupsByAsset.get(target.asset_id ?? 'UNASSIGNED') ?? [];
      const matchingBaseline = [...sameAsset].reverse().find((r) => r.id !== target.id);
      if (matchingBaseline) {
        setBaselineId(matchingBaseline.id);
      }
    }
  }, [initialFollowupId, records]);

  const defaultFollowup =
    comparableGroup?.[0] ?? completed[0];
  const defaultBaseline =
    (comparableGroup ? comparableGroup[comparableGroup.length - 1] : undefined) ??
    completed[completed.length - 1];

  const resolvedBaselineId =
    completed.find((r) => r.id === baselineId)?.id ??
    defaultBaseline?.id ??
    '';
  const resolvedFollowupId =
    completed.find((r) => r.id === followupId)?.id ??
    defaultFollowup?.id ??
    '';

  const baselineRecord = completed.find((r) => r.id === resolvedBaselineId);
  const followupRecord = completed.find((r) => r.id === resolvedFollowupId);
  const isSameRecord = Boolean(resolvedBaselineId && resolvedBaselineId === resolvedFollowupId);
  const isAssetMismatch = Boolean(
    baselineRecord &&
      followupRecord &&
      (baselineRecord.asset_id ?? 'UNASSIGNED') !== (followupRecord.asset_id ?? 'UNASSIGNED'),
  );
  const canCompare = Boolean(
    resolvedBaselineId && resolvedFollowupId && !isSameRecord && !isAssetMismatch,
  );

  const handleRunComparison = async () => {
    setCompareError(null);
    if (!resolvedBaselineId || !resolvedFollowupId || isSameRecord) {
      setCompareError('Select two distinct inspections from the same asset_id to compare.');
      return;
    }
    if (isAssetMismatch && baselineRecord && followupRecord) {
      setCompareError(
        `Asset mismatch: select two frames from the same asset_id (${baselineRecord.asset_id ?? 'UNASSIGNED'} vs ${followupRecord.asset_id ?? 'UNASSIGNED'}).`,
      );
      return;
    }

    let elapsedDays: number | undefined;
    if (elapsedDaysOverride.trim()) {
      const val = Number(elapsedDaysOverride.trim());
      if (!Number.isFinite(val) || val <= 0) {
        setCompareError('Elapsed days must be a positive number.');
        return;
      }
      elapsedDays = val;
    }

    setComparing(true);
    try {
      const res = await compareInspections({
        apiBase,
        accessToken,
        baselineId: resolvedBaselineId,
        followupId: resolvedFollowupId,
        elapsedDays,
      });
      setComparison(res);
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : 'Unable to compare inspections.');
      setComparison(null);
    } finally {
      setComparing(false);
    }
  };

  return (
    <section
      aria-label="Re-Inspection Comparison"
      className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-5"
      data-testid="compare-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <GitCompare className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
          <h1 className="text-xl font-bold text-slate-950 dark:text-slate-50">
            Longitudinal Crack Growth &amp; Seepage Comparison
          </h1>
        </div>
      </div>

      {completed.length < 2 ? (
        <div className="rounded-lg border border-dashed border-slate-400 dark:border-slate-700 bg-white dark:bg-[#070B12] p-6 space-y-2">
          <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
            At least two completed inspections are required to compare readings.
          </p>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            Showcase simulation data is isolated and never mixed into persisted comparison records.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-12 items-end">
            <div className="sm:col-span-5 space-y-1.5">
              <label htmlFor="compare-baseline-select" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Baseline Inspection
              </label>
              <select
                id="compare-baseline-select"
                value={resolvedBaselineId}
                onChange={(e) => {
                  setBaselineId(e.target.value);
                  setCompareError(null);
                }}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] pl-3 pr-8 py-2 text-sm text-slate-950 dark:text-slate-100 truncate"
              >
                {completed.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.asset_id ?? 'UNASSIGNED'} · {r.inspectionName || r.filename} ({r.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-5 space-y-1.5">
              <label htmlFor="compare-followup-select" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Follow-Up Inspection
              </label>
              <select
                id="compare-followup-select"
                value={resolvedFollowupId}
                onChange={(e) => {
                  setFollowupId(e.target.value);
                  setCompareError(null);
                }}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] pl-3 pr-8 py-2 text-sm text-slate-950 dark:text-slate-100 truncate"
              >
                {completed.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.asset_id ?? 'UNASSIGNED'} · {r.inspectionName || r.filename} ({r.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <label htmlFor="compare-elapsed-days" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Elapsed Days
              </label>
              <input
                id="compare-elapsed-days"
                type="number"
                min={0.01}
                step={0.1}
                value={elapsedDaysOverride}
                onChange={(e) => setElapsedDaysOverride(e.target.value)}
                placeholder="Auto"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 font-mono text-sm text-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {!comparableGroup && (
            <div className="rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-100/70 dark:bg-amber-950/40 p-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200">
              No single Asset ID has two completed inspections yet. Ingest or simulate a second frame with the same Asset ID to run a comparison.
            </div>
          )}

          {comparableGroup && isAssetMismatch && baselineRecord && followupRecord && (
            <div className="rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-100/70 dark:bg-amber-950/40 p-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200">
              Selected frames belong to different assets ({baselineRecord.asset_id ?? 'UNASSIGNED'} vs {followupRecord.asset_id ?? 'UNASSIGNED'}). Choose two inspections sharing the same Asset ID.
            </div>
          )}

          <div>
            <button
              type="button"
              onClick={() => void handleRunComparison()}
              disabled={comparing || !canCompare}
              data-testid="run-comparison-btn"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <GitCompare className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{comparing ? 'Computing Change...' : 'Run Change Comparison'}</span>
            </button>
          </div>

          {compareError && (
            <div role="alert" className="rounded-lg border border-rose-400 dark:border-rose-700 bg-rose-100 dark:bg-rose-950/50 p-3 text-xs sm:text-sm text-rose-950 dark:text-rose-200">
              {compareError}
            </div>
          )}

          {comparison && (
            <div className="space-y-4">
              {comparison.scale_mismatch_warning && (
                <div
                  role="alert"
                  data-testid="scale-mismatch-warning"
                  className="rounded-lg border border-amber-500 dark:border-amber-600 bg-amber-100 dark:bg-amber-950/60 p-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200 space-y-1"
                >
                  <p className="font-bold">Calibration Scale Mismatch Warning</p>
                  <p>{comparison.scale_mismatch_reason}</p>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
                  <p className="text-xs text-slate-600 dark:text-slate-400">P90 Width Delta</p>
                  <p className="font-mono tabular-nums text-lg font-bold text-sky-800 dark:text-cyan-300">
                    {comparison.width_delta_mm >= 0 ? '+' : ''}
                    {comparison.width_delta_mm.toFixed(2)} mm
                  </p>
                  <p className="font-mono text-xs text-slate-500">
                    {comparison.width_growth_pct >= 0 ? '+' : ''}
                    {comparison.width_growth_pct.toFixed(1)}% · {comparison.width_rate_mm_per_day >= 0 ? '+' : ''}
                    {comparison.width_rate_mm_per_day.toFixed(3)} mm/day
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
                  <p className="text-xs text-slate-600 dark:text-slate-400">Area Delta</p>
                  <p className="font-mono tabular-nums text-lg font-bold text-slate-950 dark:text-slate-50">
                    {comparison.area_delta_cm2 >= 0 ? '+' : ''}
                    {comparison.area_delta_cm2.toFixed(2)} cm²
                  </p>
                  <p className="font-mono text-xs text-slate-500">
                    Over {comparison.elapsed_days} days
                  </p>
                </div>

                <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
                  <p className="text-xs text-slate-600 dark:text-slate-400">Seepage Delta</p>
                  <p className="font-mono tabular-nums text-lg font-bold text-slate-950 dark:text-slate-50">
                    {comparison.water_loss_delta_l_day >= 0 ? '+' : ''}
                    {comparison.water_loss_delta_l_day.toFixed(0)} L/day
                  </p>
                  <p className="font-mono text-xs text-slate-500">Torricelli flow change</p>
                </div>

                <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
                  <p className="text-xs text-slate-600 dark:text-slate-400">Risk Index Delta</p>
                  <p className="font-mono tabular-nums text-lg font-bold text-slate-950 dark:text-slate-50">
                    {comparison.risk_delta >= 0 ? '+' : ''}
                    {comparison.risk_delta.toFixed(1)}
                  </p>
                  <p className="font-mono text-xs text-slate-500">
                    {comparison.baseline.risk_tier ?? '—'} &rarr; {comparison.followup.risk_tier ?? '—'}
                  </p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-3 space-y-2">
                  <p className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Baseline ({comparison.baseline.id})
                  </p>
                  {(comparison.baseline.annotated_image_url || comparison.baseline.imageUrl) && (
                    <img
                      src={comparison.baseline.annotated_image_url ?? comparison.baseline.imageUrl}
                      alt="Baseline annotated overlay"
                      className="w-full max-h-60 object-contain rounded bg-slate-950"
                    />
                  )}
                </div>

                <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-3 space-y-2">
                  <p className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Follow-Up ({comparison.followup.id})
                  </p>
                  {(comparison.followup.annotated_image_url || comparison.followup.imageUrl) && (
                    <img
                      src={comparison.followup.annotated_image_url ?? comparison.followup.imageUrl}
                      alt="Follow-up annotated overlay"
                      className="w-full max-h-60 object-contain rounded bg-slate-950"
                    />
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

interface TelemetryTabProps {
  health: HealthResponse | null;
  statusKind: HealthStatusKind;
  latencyMs: number | null;
  loading: boolean;
  error: string | null;
  endpointDisplay: string;
  apiBase: string;
  accessToken: string;
  onOpenOverview?: () => void;
}

export function TelemetryTab({
  health,
  statusKind,
  latencyMs,
  loading,
  error,
  endpointDisplay,
  apiBase,
  accessToken,
  onOpenOverview,
}: TelemetryTabProps) {
  const [latestPacket, setLatestPacket] = useState<TelemetryPacket | null>(null);
  const [packetHistory, setPacketHistory] = useState<TelemetryPacket[]>([]);
  const [sendingTest, setSendingTest] = useState(false);
  const [telemetryErr, setTelemetryErr] = useState<string | null>(null);

  const pollTelemetry = useCallback(async () => {
    try {
      const data = await fetchLatestTelemetry({ apiBase, accessToken });
      setLatestPacket(data.latest);
      setPacketHistory(data.packets);
      setTelemetryErr(null);
    } catch (err) {
      setTelemetryErr(err instanceof Error ? err.message : 'Telemetry polling unavailable.');
    }
  }, [accessToken, apiBase]);

  useEffect(() => {
    void pollTelemetry();
    const timer = window.setInterval(() => {
      void pollTelemetry();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [pollTelemetry]);

  const handleSendTestPacket = async () => {
    setSendingTest(true);
    setTelemetryErr(null);
    try {
      const depthM = Number((2.4 + Math.random() * 1.8).toFixed(2));
      const altitudeM = Number(Math.max(0.35, 5.2 - depthM).toFixed(2));
      const hissPct = Math.round(28 + Math.random() * 55);
      const pkt = await ingestTelemetryPacket({
        apiBase,
        accessToken,
        packet: {
          asset_id: 'DAM-SPILLWAY-01',
          depth_m: depthM,
          altitude_m: altitudeM,
          altitude_guard_active: true,
          buoyancy_trim: 'Slight Positive',
          acoustic_hiss_pct: hissPct,
          battery_voltage_v: 14.7,
          thruster_port_pct: 48,
          thruster_stbd_pct: 48,
          thruster_vert_pct: 22,
          tether_ok: true,
          source: 'test_packet',
        },
      });
      setLatestPacket(pkt);
      setPacketHistory((prev) => [pkt, ...prev].slice(0, 20));
    } catch (err) {
      setTelemetryErr(err instanceof Error ? err.message : 'Unable to ingest test packet.');
    } finally {
      setSendingTest(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Live ROV Tether Telemetry Feed */}
      <section className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Waves className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
              <h1 className="text-xl sm:text-2xl font-bold text-slate-950 dark:text-slate-50">
                Live ROV Telemetry &amp; Acoustic Hiss Feed
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              Polls <span className="font-mono">GET /api/telemetry/latest</span> every 4s. Thresholds: &lt;26 Ambient Flow · 26–61 Elevated Hiss · &ge;62 Active Leak Detected · GPIO18 Guard min 0.35 m seabed altitude.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSendTestPacket()}
              disabled={sendingTest}
              data-testid="send-test-telemetry-btn"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{sendingTest ? 'Sending...' : 'Send Test Telemetry Packet'}</span>
            </button>
            <button
              type="button"
              onClick={() => void pollTelemetry()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3.5 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {telemetryErr && (
          <div role="alert" className="rounded-lg border border-rose-400 dark:border-rose-700 bg-rose-100 dark:bg-rose-950/50 p-3 text-xs text-rose-950 dark:text-rose-200">
            {telemetryErr}
          </div>
        )}

        {latestPacket ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
              <p className="text-xs text-slate-600 dark:text-slate-400">Depth &amp; Pressure</p>
              <p className="font-mono tabular-nums text-xl font-bold text-slate-950 dark:text-cyan-300">
                {latestPacket.depth_m.toFixed(2)} m
              </p>
              <p className="font-mono tabular-nums text-xs text-slate-500">
                {latestPacket.pressure_kpa.toFixed(1)} kPa · {latestPacket.asset_id}
              </p>
            </div>

            <div
              data-testid="telemetry-altitude-card"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1"
            >
              <p className="text-xs text-slate-600 dark:text-slate-400">Seabed Altitude &amp; Guard</p>
              <p className="font-mono tabular-nums text-xl font-bold text-emerald-800 dark:text-emerald-300">
                {latestPacket.altitude_m !== undefined ? `${latestPacket.altitude_m.toFixed(2)} m` : '—'}
              </p>
              <p className="font-mono text-xs text-slate-500">
                GPIO18 Guard: {latestPacket.altitude_guard_active ? 'Armed' : 'Standby'} ·{' '}
                {latestPacket.buoyancy_trim ?? 'Slight Positive'}
              </p>
            </div>

            <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
              <p className="text-xs text-slate-600 dark:text-slate-400">Piezo Acoustic Hiss</p>
              <p className="font-mono tabular-nums text-xl font-bold text-slate-950 dark:text-slate-50">
                {latestPacket.acoustic_hiss_pct.toFixed(1)}%
              </p>
              <p
                className={`font-mono text-xs font-semibold ${
                  latestPacket.acoustic_state === 'Active Leak Detected'
                    ? 'text-rose-700 dark:text-rose-400'
                    : latestPacket.acoustic_state === 'Elevated Hiss'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {latestPacket.acoustic_state}
              </p>
            </div>

            <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
              <p className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                <BatteryCharging className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Topside Shore Power (14.8V 4S LiPo)</span>
              </p>
              <p className="font-mono tabular-nums text-xl font-bold text-slate-950 dark:text-slate-50">
                {latestPacket.battery_voltage_v.toFixed(2)} V
              </p>
              <p className="font-mono text-xs text-slate-500">
                Dry shore tether: {latestPacket.tether_ok ? 'OK' : 'FAULT'}
              </p>
            </div>

            <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
              <p className="text-xs text-slate-600 dark:text-slate-400">Thruster PWM (P / S / V)</p>
              <p className="font-mono tabular-nums text-lg font-bold text-slate-950 dark:text-slate-50">
                {latestPacket.thruster_port_pct}% · {latestPacket.thruster_stbd_pct}% · {latestPacket.thruster_vert_pct}%
              </p>
              <p className="font-mono text-xs text-slate-500">
                {latestPacket.packet_id} · {new Date(latestPacket.timestamp).toLocaleTimeString()}
              </p>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-400 dark:border-slate-700 bg-white dark:bg-[#070B12] p-5 text-sm text-slate-700 dark:text-slate-300">
            No live telemetry packets ingested yet. Click <strong>Send Test Telemetry Packet</strong> or run{' '}
            <span className="font-mono">python3 scripts/stream_telemetry.py --once</span>.
          </div>
        )}

        {packetHistory.length > 0 && (
          <div className="text-xs font-mono text-slate-600 dark:text-slate-400">
            Buffered packets: {packetHistory.length} (latest source: {latestPacket?.source ?? '—'})
          </div>
        )}
      </section>

      {/* API Health & Provenance */}
      <section className="grid gap-8 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7 space-y-4">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 dark:text-slate-50 [text-wrap:balance]">
            API Health &amp; Telemetry Provenance
          </h2>
          <p className="text-base leading-relaxed text-slate-700 dark:text-slate-300 max-w-2xl">
            S.E.A.-L.I.O.N. separates persisted screening records and ingested ROV tether telemetry
            from local interactive simulations so engineers and judges always see verified data provenance.
          </p>
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700 dark:text-slate-300">
              <span>Target Region: ap-south-1</span>
              <span aria-hidden="true">·</span>
              <span>S3 + CloudFront (OAC)</span>
              <span aria-hidden="true">·</span>
              <span>Python 3.12 SAM Stack</span>
            </div>
            {onOpenOverview && (
              <div>
                <button
                  type="button"
                  onClick={onOpenOverview}
                  className="text-sm font-semibold text-sky-700 dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  View Hardware BOM &amp; Architecture Overview
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Activity className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
              <h3 className="text-lg font-semibold text-slate-950 dark:text-slate-50">
                API Health Status
              </h3>
            </div>

            {loading ? (
              <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                Checking...
              </span>
            ) : statusKind === 'AWS_LIVE' ? (
              <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>AWS Live</span>
              </span>
            ) : statusKind === 'LOCAL_DEMO' ? (
              <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold text-amber-800 dark:text-amber-300">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Local Demo Sandbox</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold text-rose-800 dark:text-rose-300">
                <OctagonAlert className="h-4 w-4" aria-hidden="true" />
                <span>Offline</span>
              </span>
            )}
          </div>

          <dl className="grid grid-cols-2 gap-4 border-t border-slate-300 dark:border-slate-800 pt-4 text-sm">
            <div>
              <dt className="text-xs font-medium text-slate-600 dark:text-slate-400">Endpoint</dt>
              <dd className="mt-1 font-mono text-xs sm:text-sm font-medium text-slate-950 dark:text-slate-100 break-all">
                {endpointDisplay}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Round-Trip Latency
              </dt>
              <dd className="mt-1 font-mono tabular-nums text-lg font-bold text-slate-950 dark:text-slate-50">
                {latencyMs !== null ? `${latencyMs} ms` : '—'}
              </dd>
            </div>
          </dl>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-400 dark:border-rose-700 bg-rose-100 dark:bg-rose-950/50 p-3 text-sm text-rose-900 dark:text-rose-200">
              {error}
            </div>
          )}

          {health && (
            <pre className="overflow-x-auto rounded-lg border border-slate-300 dark:border-slate-800 bg-white dark:bg-[#070B12] p-3 font-mono text-xs leading-relaxed text-slate-900 dark:text-slate-200">
              {JSON.stringify(health, null, 2)}
            </pre>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-3">
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="h-5 w-5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <h3 className="text-lg font-semibold text-slate-950 dark:text-slate-50">
            Engineering Scope &amp; Screening Limits
          </h3>
        </div>
        <ul className="list-disc pl-5 space-y-1.5 text-sm sm:text-base text-slate-700 dark:text-slate-300">
          <li>
            Optical scale (<span className="font-mono">mm/px = 50 / dot_distance_px</span>) requires
            two parallel green 50 mm laser dots captured perpendicular to the concrete wall.
          </li>
          <li>
            Intended for shallow-water preliminary visual screening and hackathon demonstration; not a substitute for certified civil engineers or ultrasonic/NDT testing.
          </li>
        </ul>
      </section>
    </div>
  );
}
