import { ChangeEvent, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Eye,
  GitCompare,
  History as HistoryIcon,
  Image as ImageIcon,
  KeyRound,
  OctagonAlert,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Sliders,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_THRESHOLDS,
  DEMO_DAM_CRACKS,
  SeverityThresholds,
  classifySeverity,
} from '../lib/crackAnalysis';
import {
  DataSourceType,
  HealthResponse,
  HealthStatusKind,
  INFRASTRUCTURE_LABELS,
  InfrastructureType,
  RealInspectionResult,
  validateUploadCandidate,
} from '../lib/inspectionContract';
import {
  fetchInspectionById,
  runRealCrackAnalysis,
  uploadAndAnalyzeInspection,
} from '../lib/realApi';
import { SeverityBadge } from './SeverityBadge';

interface InspectTabProps {
  thresholds: SeverityThresholds;
  onThresholdsChange: (next: SeverityThresholds) => void;
  apiBase: string;
  accessToken: string;
  onAccessTokenChange: (token: string) => void;
  authConfigured: boolean;
  onRealAnalysisComplete: (result: RealInspectionResult) => void;
}

function ImageCandidateOverlay({
  imageSrc,
  result,
  alt,
}: {
  imageSrc: string;
  result: RealInspectionResult;
  alt: string;
}) {
  const candidates = result.candidates ?? [];
  return (
    <div className="relative overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950">
      <img src={imageSrc} alt={alt} className="block w-full h-auto max-h-[340px] object-contain mx-auto" />
      {candidates.length > 0 && (
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {candidates.map((c) => (
            <g key={c.id}>
              <rect
                x={c.xNorm * 100}
                y={c.yNorm * 100}
                width={Math.max(1.5, c.wNorm * 100)}
                height={Math.max(1.5, c.hNorm * 100)}
                fill="rgba(34, 211, 238, 0.12)"
                stroke="#22D3EE"
                strokeWidth="0.6"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

export function InspectTab({
  thresholds,
  onThresholdsChange,
  apiBase,
  accessToken,
  onAccessTokenChange,
  authConfigured,
  onRealAnalysisComplete,
}: InspectTabProps) {
  const [mode, setMode] = useState<DataSourceType>('real-upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageDims, setImageDims] = useState<{ width: number; height: number } | null>(null);

  const [selectedSamplePath, setSelectedSamplePath] = useState(DEMO_DAM_CRACKS[2].sampleImagePath);
  const [inspectionName, setInspectionName] = useState('');
  const [infrastructureType, setInfrastructureType] = useState<InfrastructureType>('water-tank');
  const [locationLabel, setLocationLabel] = useState('');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<RealInspectionResult | null>(null);
  const [showPasscodeInput, setShowPasscodeInput] = useState(authConfigured);

  useEffect(() => {
    if (authConfigured) setShowPasscodeInput(true);
  }, [authConfigured]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setLastResult(null);
    const file = e.target.files?.[0] ?? null;
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setImageDims(null);

    if (!file) {
      setSelectedFile(null);
      return;
    }

    const basicError = validateUploadCandidate(file);
    if (basicError) {
      setSelectedFile(null);
      setError(basicError);
      return;
    }

    const objUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(objUrl);
    if (!inspectionName.trim()) {
      setInspectionName(file.name.replace(/\.[^.]+$/, ''));
    }

    const img = new window.Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      setImageDims(dims);
      const dimError = validateUploadCandidate(file, dims);
      if (dimError) {
        setError(dimError);
      }
    };
    img.onerror = () => {
      setError('Could not decode selected file as a valid JPEG or PNG image.');
    };
    img.src = objUrl;
  };

  const handleSubmit = async () => {
    setError(null);
    setLastResult(null);

    if (mode === 'real-upload') {
      if (!selectedFile) {
        setError('Choose a JPEG or PNG underwater/concrete image first.');
        return;
      }
      const validationError = validateUploadCandidate(selectedFile, imageDims ?? undefined);
      if (validationError) {
        setError(validationError);
        return;
      }

      setSubmitting(true);
      setProgress('Preparing image upload...');
      try {
        const result = await uploadAndAnalyzeInspection({
          file: selectedFile,
          filename: selectedFile.name,
          contentType: selectedFile.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
          inspectionName: inspectionName.trim() || selectedFile.name,
          infrastructureType,
          locationLabel: locationLabel.trim() || 'Field Site (Unspecified)',
          notes: notes.trim() || undefined,
          dataSource: 'real-upload',
          apiBase,
          accessToken,
          onProgress: (msg) => setProgress(msg),
        });
        setLastResult(result);
        setProgress(null);
        onRealAnalysisComplete(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reach screening API';
        setError(msg);
        if (/passcode|unauthorized|401|403/i.test(msg)) {
          setShowPasscodeInput(true);
        }
        setProgress(null);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Demo / Synthetic sample mode
    setSubmitting(true);
    setProgress('Loading synthetic sample frame...');
    try {
      const filename = selectedSamplePath.split('/').pop() ?? 'sample.png';
      const result = await runRealCrackAnalysis({
        sampleImagePath: selectedSamplePath,
        filename,
        apiBase,
        accessToken,
        onProgress: (msg) => setProgress(msg),
      });
      setLastResult(result);
      setProgress(null);
      onRealAnalysisComplete(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach screening API';
      setError(msg);
      if (/passcode|unauthorized|401|403/i.test(msg)) {
        setShowPasscodeInput(true);
      }
      setProgress(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12 items-start">
      <section className="lg:col-span-7 rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-slate-50">
              Structural Visual Screening Upload
            </h1>
            <span className="font-mono text-xs font-semibold text-sky-800 dark:text-cyan-300">
              JPEG / PNG · 160–4096 px · Max 5 MB
            </span>
          </div>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            Uploads to <span className="font-mono">POST /upload-url</span> &rarr; size-bounded
            multipart <span className="font-mono">POST</span> &rarr; deterministic pixel screening.
          </p>
        </div>

        {/* Mode Toggle: Real Upload vs Demo / Synthetic */}
        <div
          role="group"
          aria-label="Inspection Input Mode"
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
            <span>Real Image Upload</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('demo-synthetic');
              setError(null);
            }}
            aria-pressed={mode === 'demo-synthetic'}
            className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              mode === 'demo-synthetic'
                ? 'bg-sky-700 text-white dark:bg-cyan-500 dark:text-slate-950'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Demo / Synthetic Sample</span>
          </button>
        </div>

        {mode === 'real-upload' ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <label
                htmlFor="real-image-file-input"
                className="block text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Choose Concrete / Underwater Image (JPEG or PNG)
              </label>
              <input
                id="real-image-file-input"
                type="file"
                accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                onChange={handleFileChange}
                className="block w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 file:mr-3 file:rounded-md file:border-0 file:bg-sky-700 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white dark:file:bg-cyan-500 dark:file:text-slate-950 cursor-pointer"
              />
              {selectedFile && (
                <p className="font-mono text-xs text-slate-600 dark:text-slate-400">
                  Selected: {selectedFile.name} · {(selectedFile.size / 1024).toFixed(1)} KB
                  {imageDims ? ` · ${imageDims.width}×${imageDims.height} px` : ''}
                </p>
              )}
            </div>

            {previewUrl && !lastResult && (
              <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950 p-2">
                <img
                  src={previewUrl}
                  alt="Selected inspection upload preview"
                  className="max-h-56 w-auto mx-auto object-contain rounded"
                />
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="inspection-name-input"
                  className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
                >
                  Inspection Label
                </label>
                <input
                  id="inspection-name-input"
                  type="text"
                  maxLength={100}
                  value={inspectionName}
                  onChange={(e) => setInspectionName(e.target.value)}
                  placeholder="e.g., Ward 14 OHT North Wall"
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="infrastructure-type-select"
                  className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
                >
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
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="location-label-input"
                  className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
                >
                  Site / District Location
                </label>
                <input
                  id="location-label-input"
                  type="text"
                  maxLength={100}
                  value={locationLabel}
                  onChange={(e) => setLocationLabel(e.target.value)}
                  placeholder="e.g., Pune / Canal Km 14.2"
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="inspection-notes-input"
                  className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
                >
                  Field Notes (Optional)
                </label>
                <input
                  id="inspection-notes-input"
                  type="text"
                  maxLength={280}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g., Turbidity moderate, no lasers mounted"
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <label
              htmlFor="inspect-sample-select"
              className="block text-sm font-medium text-slate-900 dark:text-slate-100"
            >
              Select Synthetic Sample Frame from <span className="font-mono">/samples/</span>
            </label>
            <select
              id="inspect-sample-select"
              value={selectedSamplePath}
              onChange={(e) => setSelectedSamplePath(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
            >
              {DEMO_DAM_CRACKS.map((crack) => (
                <option key={crack.id} value={crack.sampleImagePath}>
                  {crack.sampleImagePath} ({crack.label})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Optional In-Memory Inspector Access Passcode */}
        <div className="space-y-2">
          {!showPasscodeInput ? (
            <button
              type="button"
              onClick={() => setShowPasscodeInput(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-sky-800 dark:text-cyan-300 hover:underline cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Enter Inspector Access Passcode (for protected AWS API)</span>
            </button>
          ) : (
            <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-3 space-y-1.5">
              <label
                htmlFor="inspector-passcode-input"
                className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200"
              >
                <KeyRound className="h-3.5 w-3.5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
                <span>Inspector Access Passcode (kept in memory only)</span>
              </label>
              <input
                id="inspector-passcode-input"
                type="password"
                autoComplete="off"
                value={accessToken}
                onChange={(e) => onAccessTokenChange(e.target.value)}
                placeholder={
                  authConfigured
                    ? 'Required by active API authorizer'
                    : 'Leave blank in open local sandbox'
                }
                className="w-full min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0F1623] px-3 py-2 text-sm font-mono text-slate-950 dark:text-slate-100"
              />
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={submitting}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {submitting
              ? 'Screening Image...'
              : mode === 'real-upload'
                ? 'Upload & Screen Image'
                : 'Screen Synthetic Sample'}
          </span>
        </button>

        {progress && (
          <p className="font-mono text-xs text-sky-800 dark:text-cyan-300" role="status">
            {progress}
          </p>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-400 dark:border-rose-700 bg-rose-100 dark:bg-rose-950/50 p-4 text-sm text-rose-950 dark:text-rose-200 flex items-start gap-2.5"
          >
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">Screening Request Failed</p>
              <p className="mt-1">{error}</p>
            </div>
          </div>
        )}

        {lastResult && (
          <div
            data-testid="screening-result-card"
            className="rounded-xl border border-emerald-500 dark:border-emerald-700 bg-white dark:bg-[#070B12] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-950 dark:text-slate-50">
                  Screening Complete · <span className="font-mono">{lastResult.id}</span>
                </h2>
              </div>
              <span className="font-mono text-xs font-semibold text-sky-800 dark:text-cyan-300">
                {lastResult.processingOrigin === 'aws-lambda-cv'
                  ? 'AWS LAMBDA CV'
                  : 'LOCAL SANDBOX CV'}
                {' · '}
                {lastResult.dataSource === 'demo-synthetic' ? 'DEMO / SYNTHETIC' : 'REAL UPLOAD'}
              </span>
            </div>

            {lastResult.imageUrl && (
              <ImageCandidateOverlay
                imageSrc={lastResult.imageUrl}
                result={lastResult}
                alt={`Screened image ${lastResult.filename} with candidate crack boxes`}
              />
            )}

            {/* Calibration Honesty Banner */}
            {lastResult.calibrationMode === 'laser-50mm-calibrated' &&
            lastResult.widthMm !== undefined ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-400 dark:border-emerald-700 bg-emerald-100/80 dark:bg-emerald-950/50 p-3 text-xs sm:text-sm">
                <div>
                  <p className="font-semibold text-emerald-950 dark:text-emerald-200">
                    Twin 50 mm Green Laser Dots Detected ({lastResult.dotDistancePx} px separation)
                  </p>
                  <p className="font-mono text-emerald-900 dark:text-emerald-300 mt-0.5">
                    Estimated P95 Candidate Width: {lastResult.widthMm.toFixed(2)} mm (
                    {lastResult.crackWidthPx?.toFixed(1)} px &times; {lastResult.scaleMmPerPx} mm/px)
                  </p>
                </div>
                <SeverityBadge
                  severity={classifySeverity(lastResult.widthMm, thresholds)}
                  size="sm"
                />
              </div>
            ) : (
              <div className="rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-100/80 dark:bg-amber-950/50 p-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200">
                <p className="font-semibold">
                  Uncalibrated Pixel Screening Only — No Twin 50 mm Green Laser Dots Detected
                </p>
                <p className="mt-0.5">
                  Millimeter width cannot be claimed without physical scale markers in the frame.
                  Reporting pixel measurements only for engineering review.
                </p>
              </div>
            )}

            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              {lastResult.screeningLabel}
            </p>

            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs">
              <div>
                <dt className="text-slate-600 dark:text-slate-400">Candidates</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-base font-bold text-slate-950 dark:text-slate-50">
                  {lastResult.candidateCount ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-slate-600 dark:text-slate-400">P95 Width (px)</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-base font-bold text-slate-950 dark:text-slate-50">
                  {lastResult.crackWidthPx?.toFixed(1) ?? '0.0'} px
                </dd>
              </div>
              <div>
                <dt className="text-slate-600 dark:text-slate-400">Max Width (px)</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-base font-bold text-slate-950 dark:text-slate-50">
                  {lastResult.maxCandidateWidthPx?.toFixed(1) ?? '0.0'} px
                </dd>
              </div>
              <div>
                <dt className="text-slate-600 dark:text-slate-400">Image Quality</dt>
                <dd className="mt-0.5 font-mono text-sm font-bold text-slate-950 dark:text-slate-50">
                  {lastResult.quality?.qualityFlag ?? '—'}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </section>

      {/* Configurable Severity Thresholds shared with calibrated mm & Showcase */}
      <section className="lg:col-span-5 rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sliders className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-slate-950 dark:text-slate-50">
              Configurable Severity Thresholds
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
          Applies to laser-calibrated millimeter results and the Showcase dam simulation.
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
  );
}

interface HistoryTabProps {
  records: RealInspectionResult[];
  thresholds: SeverityThresholds;
  apiBase: string;
  accessToken: string;
  onRefresh: () => void;
  loading: boolean;
}

export function HistoryTab({
  records,
  thresholds,
  apiBase,
  accessToken,
  onRefresh,
  loading,
}: HistoryTabProps) {
  const [search, setSearch] = useState('');
  const [infraFilter, setInfraFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [selectedRecord, setSelectedRecord] = useState<RealInspectionResult | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const filtered = records.filter((rec) => {
    if (infraFilter !== 'all' && rec.infrastructureType !== infraFilter) return false;
    if (sourceFilter !== 'all' && rec.dataSource !== sourceFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = `${rec.id} ${rec.filename} ${rec.inspectionName ?? ''} ${rec.locationLabel ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const handleSelectRow = async (rec: RealInspectionResult) => {
    setSelectedRecord(rec);
    setDetailLoading(true);
    try {
      const fresh = await fetchInspectionById({ id: rec.id, apiBase, accessToken });
      setSelectedRecord(fresh);
    } catch {
      // Fall back to already loaded record
    } finally {
      setDetailLoading(false);
    }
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
              Persisted Inspection History
            </h1>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3.5 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        {/* Search & Filters */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-500 absolute left-3 top-3.5" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search site, ID, filename..."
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
            aria-label="Filter by data source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
          >
            <option value="all">All Sources (Real + Synthetic)</option>
            <option value="real-upload">Real Image Uploads Only</option>
            <option value="demo-synthetic">Demo / Synthetic Samples Only</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-400 dark:border-slate-700 bg-white dark:bg-[#070B12] p-6 space-y-2">
            <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {records.length === 0
                ? 'No inspection records stored yet.'
                : 'No records match your current filters.'}
            </p>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              Upload an image in the Inspect tab to run pixel screening and persist records across page refreshes.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-300 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                  <th className="py-2 pr-4">Inspection / Site</th>
                  <th className="py-2 pr-4">Source</th>
                  <th className="py-2 pr-4">Screening Output</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((rec) => (
                  <tr
                    key={rec.id}
                    className="border-b border-slate-200 dark:border-slate-800/60 hover:bg-white/60 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-3 pr-4">
                      <p className="font-semibold text-slate-950 dark:text-slate-50">
                        {rec.inspectionName || rec.filename}
                      </p>
                      <p className="font-mono text-xs text-slate-600 dark:text-slate-400">
                        {rec.locationLabel || 'Unspecified'} · {rec.id}
                      </p>
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs">
                      <span
                        className={
                          rec.dataSource === 'demo-synthetic'
                            ? 'text-amber-800 dark:text-amber-300 font-semibold'
                            : 'text-emerald-800 dark:text-emerald-300 font-semibold'
                        }
                      >
                        {rec.dataSource === 'demo-synthetic' ? 'SYNTHETIC' : 'REAL UPLOAD'}
                      </span>
                    </td>
                    <td className="py-3 pr-4 font-mono tabular-nums text-xs sm:text-sm">
                      {rec.widthMm !== undefined ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{rec.widthMm.toFixed(2)} mm</span>
                          <SeverityBadge
                            severity={classifySeverity(rec.widthMm, thresholds)}
                            size="sm"
                          />
                        </div>
                      ) : rec.crackWidthPx !== undefined ? (
                        <span>
                          {rec.crackWidthPx.toFixed(1)} px{' '}
                          <span className="text-slate-500 dark:text-slate-400">(uncalibrated)</span>
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs">{rec.status}</td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleSelectRow(rec)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:border-sky-600 dark:hover:border-cyan-400 cursor-pointer whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>View</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedRecord && (
        <section
          aria-label="Inspection Record Detail"
          className="rounded-xl border-2 border-sky-700 dark:border-cyan-500 bg-white dark:bg-[#0B1220] p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-950 dark:text-slate-50">
                {selectedRecord.inspectionName || selectedRecord.filename}
              </h2>
              <p className="font-mono text-xs text-slate-600 dark:text-slate-400">
                {selectedRecord.id} · {selectedRecord.createdAt}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedRecord(null)}
              className="min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Close Detail
            </button>
          </div>

          {detailLoading && (
            <p className="font-mono text-xs text-sky-700 dark:text-cyan-400">Loading preview...</p>
          )}

          {selectedRecord.imageUrl && (
            <ImageCandidateOverlay
              imageSrc={selectedRecord.imageUrl}
              result={selectedRecord}
              alt={`Inspection ${selectedRecord.id}`}
            />
          )}

          <p className="text-sm text-slate-700 dark:text-slate-300">
            {selectedRecord.screeningLabel}
          </p>

          {selectedRecord.notes && (
            <p className="rounded-lg bg-slate-100 dark:bg-[#0F1623] px-3 py-2 text-xs text-slate-700 dark:text-slate-300">
              Notes: {selectedRecord.notes}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

interface CompareTabProps {
  records: RealInspectionResult[];
}

export function CompareTab({ records }: CompareTabProps) {
  const completed = records.filter((r) => r.status === 'COMPLETED');
  const [baselineId, setBaselineId] = useState<string>('');
  const [followupId, setFollowupId] = useState<string>('');

  const baseline =
    completed.find((r) => r.id === baselineId) ?? completed[completed.length - 1] ?? null;
  const followup = completed.find((r) => r.id === followupId) ?? completed[0] ?? null;

  const bothCalibrated =
    baseline?.calibrationMode === 'laser-50mm-calibrated' &&
    followup?.calibrationMode === 'laser-50mm-calibrated' &&
    baseline.widthMm !== undefined &&
    followup.widthMm !== undefined;

  const mixedSources =
    baseline && followup && baseline.dataSource !== followup.dataSource;

  const deltaPx =
    baseline?.crackWidthPx !== undefined && followup?.crackWidthPx !== undefined
      ? followup.crackWidthPx - baseline.crackWidthPx
      : null;

  const deltaMm =
    bothCalibrated && baseline?.widthMm !== undefined && followup?.widthMm !== undefined
      ? followup.widthMm - baseline.widthMm
      : null;

  return (
    <section
      aria-label="Re-Inspection Comparison"
      className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-5"
      data-testid="compare-panel"
    >
      <div className="flex items-center gap-2.5">
        <GitCompare className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
        <h1 className="text-xl font-bold text-slate-950 dark:text-slate-50">
          Baseline vs. Follow-Up Crack Screening Comparison
        </h1>
      </div>

      {completed.length < 2 ? (
        <div className="rounded-lg border border-dashed border-slate-400 dark:border-slate-700 bg-white dark:bg-[#070B12] p-6 space-y-2">
          <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
            At least two completed inspections are required to compare readings.
          </p>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            Showcase simulation data is never mixed into persisted comparison records.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="compare-baseline-select"
                className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
              >
                Baseline Inspection
              </label>
              <select
                id="compare-baseline-select"
                value={baseline?.id ?? ''}
                onChange={(e) => setBaselineId(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
              >
                {completed.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.inspectionName || r.filename} ({r.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="compare-followup-select"
                className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
              >
                Follow-Up Inspection
              </label>
              <select
                id="compare-followup-select"
                value={followup?.id ?? ''}
                onChange={(e) => setFollowupId(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm text-slate-950 dark:text-slate-100"
              >
                {completed.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.inspectionName || r.filename} ({r.id})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {mixedSources && (
            <div className="rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-100 dark:bg-amber-950/50 p-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200">
              Warning: comparing a Real Upload against a Demo/Synthetic sample. Keep sources consistent for field decisions.
            </div>
          )}

          {!bothCalibrated && (
            <div className="rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-100 dark:bg-amber-950/50 p-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200">
              One or both selected frames are uncalibrated (no twin 50 mm green laser dots). Pixel delta is shown for visual reference only; millimeter delta requires calibrated laser scale in both shots.
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
              <p className="text-xs text-slate-600 dark:text-slate-400">Baseline</p>
              <p className="font-mono tabular-nums text-lg font-bold text-slate-950 dark:text-slate-50">
                {baseline?.widthMm !== undefined
                  ? `${baseline.widthMm.toFixed(2)} mm`
                  : `${baseline?.crackWidthPx?.toFixed(1) ?? '—'} px`}
              </p>
              <p className="font-mono text-xs text-slate-500">
                Candidates: {baseline?.candidateCount ?? 0}
              </p>
            </div>

            <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
              <p className="text-xs text-slate-600 dark:text-slate-400">Follow-Up</p>
              <p className="font-mono tabular-nums text-lg font-bold text-slate-950 dark:text-slate-50">
                {followup?.widthMm !== undefined
                  ? `${followup.widthMm.toFixed(2)} mm`
                  : `${followup?.crackWidthPx?.toFixed(1) ?? '—'} px`}
              </p>
              <p className="font-mono text-xs text-slate-500">
                Candidates: {followup?.candidateCount ?? 0}
              </p>
            </div>

            <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] p-4 space-y-1">
              <p className="text-xs text-slate-600 dark:text-slate-400">Measured Delta</p>
              <p className="font-mono tabular-nums text-lg font-bold text-sky-800 dark:text-cyan-300">
                {deltaMm !== null
                  ? `${deltaMm >= 0 ? '+' : ''}${deltaMm.toFixed(2)} mm`
                  : deltaPx !== null
                    ? `${deltaPx >= 0 ? '+' : ''}${deltaPx.toFixed(1)} px`
                    : '—'}
              </p>
              <p className="font-mono text-xs text-slate-500">
                {bothCalibrated ? 'Calibrated 50 mm delta' : 'Pixel screening delta only'}
              </p>
            </div>
          </div>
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
}

export function TelemetryTab({
  health,
  statusKind,
  latencyMs,
  loading,
  error,
  endpointDisplay,
}: TelemetryTabProps) {
  return (
    <div className="space-y-8">
      <section className="grid gap-8 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7 space-y-4">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-950 dark:text-slate-50 [text-wrap:balance]">
            API Health &amp; Telemetry Provenance
          </h1>
          <p className="text-base leading-relaxed text-slate-700 dark:text-slate-300 max-w-2xl">
            Sea Lion separates real backend health and persisted screening records from simulated
            ROV telemetry so judges and engineers always know which readings are real vs. simulated.
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2 text-sm text-slate-700 dark:text-slate-300">
            <span>Target Region: ap-south-1</span>
            <span aria-hidden="true">·</span>
            <span>S3 + CloudFront (OAC)</span>
            <span aria-hidden="true">·</span>
            <span>Python 3.12 SAM Stack</span>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Activity className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-slate-950 dark:text-slate-50">
                API Health Status
              </h2>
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
            <div>
              <dt className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Reported Region
              </dt>
              <dd className="mt-1 font-mono text-sm text-slate-950 dark:text-slate-100">
                {health?.region ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Payload Mode
              </dt>
              <dd className="mt-1 font-mono text-sm text-slate-950 dark:text-slate-100">
                {health?.mode ?? '—'}
              </dd>
            </div>
          </dl>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-400 dark:border-rose-700 bg-rose-100 dark:bg-rose-950/50 p-3 text-sm text-rose-900 dark:text-rose-200"
            >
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

      {/* Three-Lane Telemetry Provenance Breakdown */}
      <section className="space-y-4">
        <h2 className="text-xl font-semibold text-slate-950 dark:text-slate-50">
          Telemetry Source Clarity
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-5 space-y-2">
            <p className="text-xs font-mono font-semibold text-amber-800 dark:text-amber-300">
              01. HARDWARE ROV STREAM
            </p>
            <p className="text-base font-semibold text-slate-950 dark:text-slate-50">
              Not Connected in Browser
            </p>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              No physical ESP32 or submersible sensor rig is attached to this session. Pinouts in the 3D tab remain marked planned wiring, to be confirmed.
            </p>
          </div>

          <div className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-5 space-y-2">
            <p className="text-xs font-mono font-semibold text-sky-700 dark:text-cyan-400">
              02. SIMULATED TELEMETRY
            </p>
            <p className="text-base font-semibold text-slate-950 dark:text-slate-50">
              Showcase &amp; 3D Rotor Test
            </p>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              Depth, acoustic hiss, PWM % and Demo Dam cracks are generated interactively for visual explanation and never stored as real field history.
            </p>
          </div>

          <div className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-5 space-y-2">
            <p className="text-xs font-mono font-semibold text-emerald-800 dark:text-emerald-300">
              03. PERSISTENT SCREENING DATA
            </p>
            <p className="text-base font-semibold text-slate-950 dark:text-slate-50">
              Real Image Screening API
            </p>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              Uploaded JPEG/PNG frames undergo actual pixel decoding and candidate detection locally or via AWS S3 + Python 3.12 Lambda + DynamoDB.
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-3">
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="h-5 w-5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-slate-950 dark:text-slate-50">
            Engineering Scope &amp; Screening Limits
          </h2>
        </div>
        <ul className="list-disc pl-5 space-y-1.5 text-sm sm:text-base text-slate-700 dark:text-slate-300">
          <li>
            Optical scale (<span className="font-mono">mm/px = 50 / dot_distance_px</span>) requires
            two parallel green 50 mm laser dots captured perpendicular to the concrete wall.
          </li>
          <li>
            Intended for shallow-water preliminary visual screening (~1 m depth) and hackathon
            demonstration; not a substitute for certified civil engineers or ultrasonic/NDT testing.
          </li>
        </ul>
      </section>
    </div>
  );
}
