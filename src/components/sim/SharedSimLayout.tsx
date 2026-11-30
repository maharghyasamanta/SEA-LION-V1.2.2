import { ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Cloud,
  Info,
  OctagonAlert,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  Volume2,
  X,
} from 'lucide-react';
import { GUIDED_DEMO_DURATION_SEC, SceneGuidedDemoFrame } from '../../lib/sim/engineMath';
import {
  LaserCalibrationResult,
  RovPhysicsPose,
  SceneConfig,
  ScenePartDetails,
} from '../../lib/sim/engineTypes';
import { SeverityBadge } from '../SeverityBadge';
import { GuidedDemoPlaybackState } from './useSimulationEngine';

export interface SharedSimLayoutProps {
  config: SceneConfig;
  pose: RovPhysicsPose;
  laser: LaserCalibrationResult;
  acoustic: { score: number; status: 'Ambient' | 'Elevated Hiss' | 'Active Leak Detected'; sourceId: string | null };
  demoState: GuidedDemoPlaybackState;
  demoFrame: SceneGuidedDemoFrame | null;
  onStartDemo: () => void;
  onPauseResumeDemo: () => void;
  onSkipBeat: () => void;
  onRestartDemo: () => void;
  onResetRov: () => void;
  setDpadHold: (x: number, y: number) => void;
  nudgePose: (dxM: number, dDepthM: number) => void;
  pinnedDetails: ScenePartDetails | null;
  onCloseInspector: () => void;
  canvasSlot: ReactNode;
  belowCanvasSlot?: ReactNode;
  pilotControlsSlot?: ReactNode;
  extraCardSlot?: ReactNode;
  customDpadLabels?: { up?: string; down?: string; left?: string; right?: string };
  altitudeGuardEnabled?: boolean;
  onToggleAltitudeGuard?: () => void;
  guardEngaged?: boolean;
  siltRisk?: boolean;
}

function formatTimer(seconds: number): string {
  const whole = Math.floor(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function SharedSimLayout({
  config,
  pose,
  laser,
  acoustic,
  demoState,
  demoFrame,
  onStartDemo,
  onPauseResumeDemo,
  onSkipBeat,
  onRestartDemo,
  onResetRov,
  setDpadHold,
  nudgePose,
  pinnedDetails,
  onCloseInspector,
  canvasSlot,
  belowCanvasSlot,
  pilotControlsSlot,
  extraCardSlot,
  customDpadLabels,
  altitudeGuardEnabled = true,
  onToggleAltitudeGuard,
  guardEngaged = false,
  siltRisk = false,
}: SharedSimLayoutProps) {
  const bindHold = (dx: number, dy: number) => ({
    onPointerDown: () => {
      setDpadHold(dx, dy);
      nudgePose(dx * 0.02, dy * 0.25);
    },
    onPointerUp: () => setDpadHold(0, 0),
    onPointerLeave: () => setDpadHold(0, 0),
    onPointerCancel: () => setDpadHold(0, 0),
  });

  return (
    <div className="space-y-5" onClick={onCloseInspector}>
      {/* Title Row + Guided Demo Controls */}
      <section
        aria-label="Scene Header and Guided Demo Controls"
        onClick={(e) => e.stopPropagation()}
        className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-950 dark:text-slate-50">
                {config.sceneName}
              </h1>
              <span className="inline-flex items-center rounded border border-emerald-500/60 bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-bold text-emerald-800 dark:text-emerald-300">
                SIMULATED
              </span>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300">{config.instructions}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {demoState === 'idle' || demoState === 'completed' ? (
              <button
                type="button"
                onClick={onStartDemo}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{demoState === 'completed' ? 'Replay Guided Demo' : 'Guided Demo (90s)'}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onPauseResumeDemo}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {demoState === 'playing' ? (
                    <>
                      <Pause className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Resume</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onSkipBeat}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <SkipForward className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Skip Beat</span>
                </button>
              </>
            )}

            {demoState !== 'idle' && (
              <button
                type="button"
                onClick={onRestartDemo}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Restart</span>
              </button>
            )}
          </div>
        </div>

        {/* Guided Demo Timeline & 6-Beat Caption */}
        {demoFrame && (
          <div className="space-y-2.5 border-t border-slate-300 dark:border-slate-800 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span className="font-mono font-semibold text-sky-800 dark:text-cyan-300">
                Stage: {demoFrame.stage}
              </span>
              <span
                className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200"
                data-testid="sim-guided-timer"
              >
                {formatTimer(demoFrame.elapsedSec)} / {formatTimer(GUIDED_DEMO_DURATION_SEC)}
              </span>
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-300 dark:bg-slate-800">
              <div
                className="h-full bg-sky-700 dark:bg-cyan-400 transition-all duration-150 motion-reduce:transition-none"
                style={{ width: `${demoFrame.progressPct}%` }}
              />
            </div>

            <p
              className="rounded-lg bg-white dark:bg-[#070B12] border border-slate-300 dark:border-slate-800 px-3.5 py-2.5 text-sm font-medium text-slate-950 dark:text-slate-100"
              data-testid="sim-guided-caption"
            >
              {demoFrame.caption}
            </p>
          </div>
        )}
      </section>

      {/* Main Two-Column Split (Left 2/3 SVG + Right 1/3 Cards) */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-8 space-y-3">
          {canvasSlot}

          <div className="flex items-start gap-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300 px-1">
            <Info className="h-4 w-4 text-sky-700 dark:text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Interactive parts: tap or press Enter on Camera, 50 mm Lasers, Piezo Hydrophone, Sonar Altimeter, Pressure Sensor, Thrusters, Tether, Shore Unit, or any defect.
            </span>
          </div>

          {belowCanvasSlot && (
            <div onClick={(e) => e.stopPropagation()} className="space-y-4 pt-1">
              {belowCanvasSlot}
            </div>
          )}
        </div>

        {/* Right Column (1/3) */}
        <div
          className="lg:col-span-4 space-y-4"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Pinned Part / Defect Inspector */}
          {pinnedDetails && (
            <aside
              aria-label={`Part Inspector: ${pinnedDetails.name}`}
              data-testid="sim-part-inspector"
              className="rounded-xl border-2 border-sky-700 dark:border-cyan-500 bg-white dark:bg-[#0B1220] p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] font-bold text-amber-900 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/80 border border-amber-500 px-2 py-0.5 rounded">
                      SIMULATED
                    </span>
                    <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold border border-cyan-600/60 bg-cyan-500/10 text-cyan-800 dark:text-cyan-300">
                      <Activity className="h-3 w-3" aria-hidden="true" />
                      {pinnedDetails.status}
                    </span>
                    {pinnedDetails.severity && (
                      <SeverityBadge severity={pinnedDetails.severity} size="sm" />
                    )}
                  </div>
                  <h3 className="text-base font-bold text-slate-950 dark:text-slate-50 leading-snug">
                    {pinnedDetails.name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={onCloseInspector}
                  aria-label="Close part inspector"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0F1623] text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                <p>
                  <strong className="text-slate-950 dark:text-slate-100">What it is:</strong>{' '}
                  {pinnedDetails.whatItIs}
                </p>
                <p>
                  <strong className="text-slate-950 dark:text-slate-100">How it works:</strong>{' '}
                  {pinnedDetails.howItWorks}
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-2.5 border-y border-slate-200 dark:border-slate-800 py-3">
                {pinnedDetails.readings.map((row) => (
                  <div key={row.label} className={row.value.length > 20 ? 'col-span-2' : ''}>
                    <dt className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {row.label}
                    </dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-xs sm:text-sm font-semibold text-slate-950 dark:text-slate-100">
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>

              <div className="flex items-start gap-2 text-xs text-slate-800 dark:text-slate-200">
                <Cloud className="h-4 w-4 text-sky-700 dark:text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <span className="font-semibold">AWS Pipeline: </span>
                  <span className="font-mono">{pinnedDetails.awsService}</span>
                </div>
              </div>

              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                {pinnedDetails.honestyNote}
              </p>
            </aside>
          )}

          {/* ROV Pilot & Depth Card */}
          <section
            aria-label="ROV Pilot and Depth"
            className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-950 dark:text-slate-50">
                ROV Pilot &amp; Depth
              </h2>
              <button
                type="button"
                onClick={onResetRov}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset ROV</span>
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-3 border-y border-slate-300 dark:border-slate-800 py-3">
              <div>
                <dt className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Depth (SIM)
                </dt>
                <dd
                  className="mt-0.5 font-mono tabular-nums text-base sm:text-lg font-bold text-slate-950 dark:text-cyan-300"
                  data-testid="sim-depth-readout"
                >
                  {pose.depthM.toFixed(2)} m
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Altitude (SIM)
                </dt>
                <dd
                  className={`mt-0.5 font-mono tabular-nums text-base sm:text-lg font-bold ${
                    siltRisk
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-emerald-800 dark:text-emerald-300'
                  }`}
                  data-testid="sim-altitude-readout"
                >
                  {pose.altitudeM.toFixed(2)} m
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Standoff (SIM)
                </dt>
                <dd className="mt-0.5 font-mono tabular-nums text-sm font-bold text-slate-950 dark:text-slate-100">
                  {laser.standoffM.toFixed(2)} m
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Scale (SIM)
                </dt>
                <dd
                  className={`mt-0.5 font-mono tabular-nums text-xs sm:text-sm font-bold ${
                    laser.scaleMmPerPx !== null
                      ? 'text-emerald-800 dark:text-emerald-300'
                      : 'text-amber-800 dark:text-amber-300'
                  }`}
                  data-testid="sim-scale-readout"
                >
                  {laser.scaleMmPerPx !== null ? `${laser.scaleMmPerPx.toFixed(3)} mm/px` : 'Uncalibrated'}
                </dd>
              </div>
            </dl>

            {/* 44px+ Touch & Hold D-Pad */}
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                aria-label={customDpadLabels?.up ?? 'Pilot ROV Up'}
                {...bindHold(0, -1)}
                onClick={() => nudgePose(0, -0.3)}
                className="inline-flex min-h-[44px] min-w-[68px] items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-900 dark:text-slate-100 hover:border-sky-600 dark:hover:border-cyan-400 active:bg-sky-100 dark:active:bg-cyan-950 cursor-pointer"
              >
                <ArrowUp className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label={customDpadLabels?.left ?? 'Pilot ROV Left'}
                  {...bindHold(-1, 0)}
                  onClick={() => nudgePose(-0.04, 0)}
                  className="inline-flex min-h-[44px] min-w-[68px] items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-900 dark:text-slate-100 hover:border-sky-600 dark:hover:border-cyan-400 active:bg-sky-100 dark:active:bg-cyan-950 cursor-pointer"
                >
                  <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={customDpadLabels?.down ?? 'Pilot ROV Down'}
                  {...bindHold(0, 1)}
                  onClick={() => nudgePose(0, 0.3)}
                  className="inline-flex min-h-[44px] min-w-[68px] items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-900 dark:text-slate-100 hover:border-sky-600 dark:hover:border-cyan-400 active:bg-sky-100 dark:active:bg-cyan-950 cursor-pointer"
                >
                  <ArrowDown className="h-5 w-5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={customDpadLabels?.right ?? 'Pilot ROV Right'}
                  {...bindHold(1, 0)}
                  onClick={() => nudgePose(0.04, 0)}
                  className="inline-flex min-h-[44px] min-w-[68px] items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-900 dark:text-slate-100 hover:border-sky-600 dark:hover:border-cyan-400 active:bg-sky-100 dark:active:bg-cyan-950 cursor-pointer"
                >
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Arrow keys / WASD or hold D-pad
              </p>
            </div>

            {onToggleAltitudeGuard && (
              <div className="border-t border-slate-300 dark:border-slate-800 pt-3 space-y-2">
                <button
                  type="button"
                  onClick={onToggleAltitudeGuard}
                  aria-pressed={altitudeGuardEnabled}
                  data-testid={`toggle-altitude-guard-${config.id}`}
                  className={`w-full min-h-[42px] rounded-lg border px-3 py-2 text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    altitudeGuardEnabled
                      ? 'border-emerald-600/70 bg-emerald-500/15 text-emerald-950 dark:text-emerald-200'
                      : 'border-rose-500/70 bg-rose-500/15 text-rose-950 dark:text-rose-200'
                  }`}
                >
                  <span>GPIO18 Seabed Guard</span>
                  <span className="font-mono font-bold">
                    {altitudeGuardEnabled ? 'ON (0.35 m clr)' : 'OFF (Bypassed)'}
                  </span>
                </button>
                {siltRisk ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-500/70 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-900 dark:text-rose-200"
                  >
                    Silt Contact Risk: Altitude below 0.35 m minimum clearance.
                  </div>
                ) : guardEngaged ? (
                  <div
                    role="status"
                    className="rounded-lg border border-cyan-600/70 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-sky-950 dark:text-cyan-200"
                  >
                    GPIO18 Auto-Guard blocking downward dive at 0.35 m clearance.
                  </div>
                ) : null}
              </div>
            )}

            {pilotControlsSlot && (
              <div className="border-t border-slate-300 dark:border-slate-800 pt-3 space-y-3">
                {pilotControlsSlot}
              </div>
            )}
          </section>

          {/* Acoustic Hiss Sensor Card */}
          <section
            aria-label="Simulated Acoustic Hiss Sensor"
            className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 sm:p-5 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Volume2 className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-950 dark:text-slate-50">
                  Acoustic Hiss (SIM)
                </h2>
              </div>
              <span className="font-mono tabular-nums text-base font-bold text-slate-950 dark:text-slate-50">
                {acoustic.score}%
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-300 dark:bg-slate-800">
              <div
                className={`h-full transition-all duration-200 ${
                  acoustic.status === 'Active Leak Detected'
                    ? 'bg-rose-600 dark:bg-rose-500'
                    : acoustic.status === 'Elevated Hiss'
                      ? 'bg-amber-600 dark:bg-amber-400'
                      : 'bg-sky-700 dark:bg-cyan-400'
                }`}
                style={{ width: `${acoustic.score}%` }}
              />
            </div>
            <div className="text-xs font-semibold">
              {acoustic.status === 'Active Leak Detected' ? (
                <span className="inline-flex items-center gap-1.5 text-rose-800 dark:text-rose-300">
                  <OctagonAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Elevated acoustic source near {acoustic.sourceId}</span>
                </span>
              ) : acoustic.status === 'Elevated Hiss' ? (
                <span className="inline-flex items-center gap-1.5 text-amber-900 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Elevated Hiss (SIM)</span>
                </span>
              ) : (
                <span className="text-slate-700 dark:text-slate-300">Ambient Background Flow</span>
              )}
            </div>
          </section>

          {extraCardSlot}

          {/* Preliminary Screening Readout Honesty Card */}
          <section
            aria-label="Preliminary Screening Readout and Limits"
            className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-2"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-950 dark:text-slate-50">
                Preliminary Screening Readout
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {laser.onSurface
                ? `Dual 50 mm laser dots calibrated on surface (${laser.scaleMmPerPx?.toFixed(3)} mm/px SIM). All findings remain candidates for engineering review — never a structural diagnosis.`
                : 'Uncalibrated pixel screening only — move within 50 mm laser standoff on a solid target surface for calibrated mm sizing (SIM).'}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
