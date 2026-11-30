import { useCallback, useMemo, useState } from 'react';
import { Compass, Layers, Navigation, Radar } from 'lucide-react';
import {
  computeGridCoveragePct,
  computeSwathWidthM,
  evaluateLawnmowerPose,
  stepTopDownPlanPose,
} from '../../lib/sim/domainHelpers';
import { stepVelocityPhysics } from '../../lib/sim/engineMath';
import { RovPhysicsPose, SceneTarget } from '../../lib/sim/engineTypes';
import { SEABED_SCENE_CONFIG } from '../../lib/sim/sceneConfigs';
import { SeverityBadge } from '../SeverityBadge';
import { SharedSceneCanvas, SceneTargetMarker } from './SharedSceneCanvas';
import { SharedSimLayout } from './SharedSimLayout';
import { CustomPoseStepperContext, useSimulationEngine } from './useSimulationEngine';

const PLAN_LEFT = 86;
const PLAN_TOP = 64;
const PLAN_WIDTH = 790;
const PLAN_HEIGHT = 430;

function mapPlanToSvg(xM: number, depthM: number): { x: number; y: number } {
  const normY = Math.min(1, Math.max(0, (depthM - 1.0) / 10.4));
  return {
    x: PLAN_LEFT + ((xM - 0.08) / 0.84) * PLAN_WIDTH,
    y: PLAN_TOP + normY * PLAN_HEIGHT,
  };
}

export function SeabedSearchScene() {
  const [viewMode, setViewMode] = useState<'plan' | 'side'>('plan');
  const [lawnmowerOn, setLawnmowerOn] = useState(false);
  const [altitudeM, setAltitudeM] = useState(2.2);
  const [filterChip, setFilterChip] = useState<'All' | 'Candidate' | 'Low Interest'>('All');
  const [revisitTarget, setRevisitTarget] = useState<SceneTarget | null>(null);
  const [visitedCells, setVisitedCells] = useState<Set<string>>(() => new Set(['2,2']));
  const [swathTrail, setSwathTrail] = useState<{ x: number; y: number }[]>([]);

  const recordCoverage = useCallback((xM: number, depthM: number, altM: number) => {
    const col = Math.min(19, Math.max(0, Math.floor(((xM - 0.08) / 0.84) * 20)));
    const row = Math.min(11, Math.max(0, Math.floor(((depthM - 1.0) / 10.4) * 12)));
    const halfSpanRows = altM >= 3.2 ? 1 : 0;
    setVisitedCells((prev) => {
      const next = new Set(prev);
      for (let dr = -halfSpanRows; dr <= halfSpanRows; dr++) {
        const rr = Math.min(11, Math.max(0, row + dr));
        next.add(`${col},${rr}`);
      }
      return next.size === prev.size ? prev : next;
    });
    const pt = mapPlanToSvg(xM, depthM);
    setSwathTrail((prev) => {
      const last = prev[prev.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 10) return prev;
      return [...prev.slice(-85), pt];
    });
  }, []);

  const stepCustomPose = useCallback(
    (prev: RovPhysicsPose, ctx: CustomPoseStepperContext) => {
      if (revisitTarget) {
        const dx = revisitTarget.xM - prev.xM;
        const dy = revisitTarget.depthM - prev.depthM;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.03) {
          setRevisitTarget(null);
          return { ...prev, vx: 0, vy: 0, altitudeM };
        }
        const nx = prev.xM + (dx / dist) * 0.18 * ctx.dtSec;
        const ny = prev.depthM + (dy / dist) * 1.8 * ctx.dtSec;
        const headingDeg = (Math.atan2(dy, dx * 10) * 180) / Math.PI;
        recordCoverage(nx, ny, altitudeM);
        return { ...prev, xM: nx, depthM: ny, headingDeg, vx: 0.14, vy: 0, altitudeM };
      }

      if (lawnmowerOn) {
        const next = evaluateLawnmowerPose(ctx.timeSec);
        recordCoverage(next.xM, next.depthM, altitudeM);
        return { ...next, altitudeM };
      }

      if (viewMode === 'plan') {
        const next = stepTopDownPlanPose(prev, -ctx.inputY, ctx.inputX, ctx.dtSec);
        recordCoverage(next.xM, next.depthM, altitudeM);
        return { ...next, altitudeM };
      }

      const next = stepVelocityPhysics(prev, {
        inputX: ctx.inputX,
        inputY: ctx.inputY,
        dtSec: ctx.dtSec,
        config: ctx.config,
        altitudeGuardEnabled: ctx.altitudeGuardEnabled,
      });
      recordCoverage(next.xM, next.depthM, altitudeM);
      return next;
    },
    [altitudeM, lawnmowerOn, recordCoverage, revisitTarget, viewMode],
  );

  const mapPoseToSvg = useCallback(
    (pose: { xM: number; depthM: number }) => {
      if (viewMode === 'plan') {
        return mapPlanToSvg(pose.xM, pose.depthM);
      }
      return {
        x: 86 + pose.xM * (840 - 86),
        y: 148 + ((pose.depthM - 0) / 12) * (492 - 148),
      };
    },
    [viewMode],
  );

  const surfaceHitCheck = useCallback(
    (pose: { xM: number; depthM: number }) => {
      const near = SEABED_SCENE_CONFIG.targets.some(
        (t) => Math.hypot(t.xM - pose.xM, (t.depthM - pose.depthM) / 10) < 0.08,
      );
      return { hit: near, standoffM: Number((altitudeM * 0.16).toFixed(2)) };
    },
    [altitudeM],
  );

  const engine = useSimulationEngine({
    config: SEABED_SCENE_CONFIG,
    stepCustomPose,
    mapPoseToSvg,
    surfaceHitCheck,
    onDemoPoseFrame: (p) => recordCoverage(p.xM, p.depthM, altitudeM),
  });

  const swathWidthM = computeSwathWidthM(altitudeM);
  const coveragePct = computeGridCoveragePct(visitedCells);

  const filteredTargets = useMemo(() => {
    if (filterChip === 'All') return SEABED_SCENE_CONFIG.targets;
    if (filterChip === 'Low Interest') {
      return SEABED_SCENE_CONFIG.targets.filter((t) => t.severity === 'Minor');
    }
    return SEABED_SCENE_CONFIG.targets.filter((t) => t.severity !== 'Minor');
  }, [filterChip]);

  const targetPositions = useMemo(
    () =>
      Object.fromEntries(
        SEABED_SCENE_CONFIG.targets.map((t) => [
          t.code,
          viewMode === 'plan'
            ? mapPlanToSvg(t.xM, t.depthM)
            : { x: 86 + t.xM * 754, y: 148 + (t.depthM / 12) * 344 },
        ]),
      ),
    [viewMode],
  );

  const handleReset = () => {
    setLawnmowerOn(false);
    setRevisitTarget(null);
    setVisitedCells(new Set(['2,2']));
    setSwathTrail([]);
    engine.resetRov();
  };

  const scrollOffsetPx = Math.round((engine.pose.xM * 320 + engine.timeSec * 12) % 64);

  return (
    <SharedSimLayout
      config={SEABED_SCENE_CONFIG}
      pose={engine.pose}
      laser={engine.laser}
      acoustic={engine.acoustic}
      demoState={engine.demoState}
      demoFrame={engine.demoFrame}
      onStartDemo={engine.startGuidedDemo}
      onPauseResumeDemo={engine.pauseResumeGuidedDemo}
      onSkipBeat={engine.skipToNextBeat}
      onRestartDemo={engine.restartGuidedDemo}
      onResetRov={handleReset}
      setDpadHold={engine.setDpadHold}
      nudgePose={engine.nudgePose}
      pinnedDetails={engine.pinnedDetails}
      onCloseInspector={() => engine.setPinnedPartId(null)}
      altitudeGuardEnabled={engine.altitudeGuardEnabled}
      onToggleAltitudeGuard={() => engine.setAltitudeGuardEnabled((v) => !v)}
      guardEngaged={engine.guardEngaged}
      siltRisk={viewMode === 'side' ? engine.siltRisk : false}
      customDpadLabels={
        viewMode === 'plan'
          ? { up: 'Forward Speed', down: 'Reverse Speed', left: 'Turn Port Left', right: 'Turn Starboard Right' }
          : undefined
      }
      pilotControlsSlot={
        <div className="space-y-3">
          {/* Top-Down vs Side View Toggle */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setViewMode('plan')}
              className={`min-h-[44px] rounded-lg border px-2.5 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                viewMode === 'plan'
                  ? 'border-cyan-500 bg-cyan-500/20 text-sky-950 dark:text-cyan-200'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-700 dark:text-slate-300'
              }`}
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              Top-Down Plan
            </button>
            <button
              type="button"
              onClick={() => setViewMode('side')}
              className={`min-h-[44px] rounded-lg border px-2.5 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                viewMode === 'side'
                  ? 'border-cyan-500 bg-cyan-500/20 text-sky-950 dark:text-cyan-200'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-700 dark:text-slate-300'
              }`}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Side Elevation
            </button>
          </div>

          {/* Lawnmower Auto-Survey Toggle */}
          <button
            type="button"
            onClick={() => {
              setRevisitTarget(null);
              setLawnmowerOn((v) => !v);
            }}
            aria-pressed={lawnmowerOn}
            className={`w-full min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer ${
              lawnmowerOn
                ? 'border-emerald-500 bg-emerald-500/20 text-emerald-900 dark:text-emerald-200'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-800 dark:text-slate-200'
            }`}
          >
            <Radar className="h-4 w-4" aria-hidden="true" />
            <span>{lawnmowerOn ? 'Lawnmower Auto-Survey: ON' : 'Lawnmower Auto-Survey: OFF'}</span>
          </button>

          {/* Altitude Slider */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-800 dark:text-slate-200">
              <span>Altitude (SIM)</span>
              <span className="font-mono font-bold">
                {altitudeM.toFixed(1)} m → {swathWidthM} m swath
              </span>
            </div>
            <input
              type="range"
              min={1.0}
              max={5.0}
              step={0.2}
              value={altitudeM}
              onChange={(e) => setAltitudeM(Number(e.target.value))}
              aria-label="ROV Altitude above seabed"
              className="w-full accent-cyan-500 cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Sonar Swath Coverage (SIM)</span>
              <span className="font-mono font-bold text-cyan-700 dark:text-cyan-300">{coveragePct}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-300 dark:bg-slate-800 overflow-hidden">
              <div className="h-full bg-cyan-500 transition-all" style={{ width: `${coveragePct}%` }} />
            </div>
          </div>
        </div>
      }
      canvasSlot={
        <SharedSceneCanvas
          config={SEABED_SCENE_CONFIG}
          pose={engine.pose}
          rovSvgPos={engine.rovSvgPos}
          laser={engine.laser}
          tether={engine.tether}
          acousticScore={engine.acoustic.score}
          isMoving={engine.isMoving}
          prefersReducedMotion={engine.prefersReducedMotion}
          altitudeGuardEnabled={engine.altitudeGuardEnabled}
          siltRisk={viewMode === 'side' ? engine.siltRisk : false}
          hoveredPartId={engine.hoveredPartId}
          pinnedPartId={engine.pinnedPartId}
          hoveredDetails={engine.hoveredDetails}
          onSelectPart={engine.setPinnedPartId}
          onHoverPart={engine.setHoveredPartId}
          hideWaterColumnChrome={viewMode === 'plan'}
          orientationMode={viewMode}
          coneRangePx={Math.round(55 + altitudeM * 26)}
          targetPositions={targetPositions}
          customDepthChipLabel={
            viewMode === 'plan'
              ? `PLAN GRID 200×120 m · HDG ${Math.round(engine.pose.headingDeg)}° (SIM)`
              : `SIDE DEPTH: ${engine.pose.depthM.toFixed(2)} m · ALT: ${engine.pose.altitudeM.toFixed(2)} m (SIM)`
          }
        >
          {viewMode === 'plan' ? (
            <>
              {/* 200 m x 120 m Metric Search Grid */}
              <rect
                x={PLAN_LEFT}
                y={PLAN_TOP}
                width={PLAN_WIDTH}
                height={PLAN_HEIGHT}
                fill="#071324"
                stroke="#1E293B"
                strokeWidth="1.5"
              />
              {Array.from({ length: 11 }, (_, i) => {
                const gx = PLAN_LEFT + (i / 10) * PLAN_WIDTH;
                return (
                  <g key={`gx-${i}`}>
                    <line x1={gx} y1={PLAN_TOP} x2={gx} y2={PLAN_TOP + PLAN_HEIGHT} stroke="rgba(56,189,248,0.12)" />
                    <text x={gx} y={PLAN_TOP + PLAN_HEIGHT + 16} textAnchor="middle" fontSize="10" fontFamily="JetBrains Mono, monospace" fill="#94A3B8">
                      {i * 20}m
                    </text>
                  </g>
                );
              })}
              {Array.from({ length: 7 }, (_, i) => {
                const gy = PLAN_TOP + (i / 6) * PLAN_HEIGHT;
                return (
                  <g key={`gy-${i}`}>
                    <line x1={PLAN_LEFT} y1={gy} x2={PLAN_LEFT + PLAN_WIDTH} y2={gy} stroke="rgba(56,189,248,0.12)" />
                    <text x={PLAN_LEFT - 8} y={gy + 4} textAnchor="end" fontSize="10" fontFamily="JetBrains Mono, monospace" fill="#94A3B8">
                      {i * 20}m
                    </text>
                  </g>
                );
              })}

              {/* Fading Sonar Swath Trail */}
              {swathTrail.length > 1 && (
                <polyline
                  points={swathTrail.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                  fill="none"
                  stroke="rgba(34, 211, 238, 0.22)"
                  strokeWidth={Math.round(swathWidthM * 2.1)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {/* Plan-view Seabed Contacts */}
              {SEABED_SCENE_CONFIG.targets.map((target) => {
                const pt = mapPlanToSvg(target.xM, target.depthM);
                const conf = target.meta?.confidencePct ?? 80;
                return (
                  <SceneTargetMarker
                    key={target.id}
                    target={target}
                    cx={pt.x}
                    cy={pt.y}
                    labelDx={14}
                    labelDy={-14}
                    hoveredPartId={engine.hoveredPartId}
                    pinnedPartId={engine.pinnedPartId}
                    prefersReducedMotion={engine.prefersReducedMotion}
                    onSelectPart={engine.setPinnedPartId}
                    onHoverPart={engine.setHoveredPartId}
                    customSubline={
                      target.meta?.falsePositive
                        ? `unknown ${conf}% (SIM)`
                        : `${conf}% score (SIM)`
                    }
                  />
                );
              })}
            </>
          ) : (
            <>
              {/* Side-view Seabed Floor Objects */}
              {SEABED_SCENE_CONFIG.targets.map((target) => {
                const sx = 86 + target.xM * 754;
                const sy = 486;
                return (
                  <SceneTargetMarker
                    key={target.id}
                    target={target}
                    cx={sx}
                    cy={sy - (target.id === 'CT-03' ? 16 : 6)}
                    labelDx={-72}
                    labelDy={-48}
                    hoveredPartId={engine.hoveredPartId}
                    pinnedPartId={engine.pinnedPartId}
                    prefersReducedMotion={engine.prefersReducedMotion}
                    onSelectPart={engine.setPinnedPartId}
                    onHoverPart={engine.setHoveredPartId}
                  />
                );
              })}
            </>
          )}
        </SharedSceneCanvas>
      }
      belowCanvasSlot={
        <div className="space-y-4">
          {/* Live Scrolling Side-Scan Waterfall Strip */}
          <section
            aria-label="Simulated Side-Scan Sonar Waterfall"
            className="rounded-xl border border-slate-300 dark:border-slate-800 bg-[#0B1220] p-4 space-y-2"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono font-bold text-cyan-300">
                SIDE-SCAN WATERFALL STRIP (SIMULATED)
              </span>
              <span className="font-mono text-slate-400">
                Swath {swathWidthM} m · Model-style scores (SIM)
              </span>
            </div>
            <svg viewBox="0 0 800 68" className="w-full h-16 rounded border border-slate-800 bg-[#050A14]">
              <line x1="400" y1="0" x2="400" y2="68" stroke="#0E7490" strokeWidth="1.5" strokeDasharray="3 3" />
              {Array.from({ length: 14 }, (_, idx) => {
                const bx = (idx * 64 + scrollOffsetPx) % 800;
                const h = 14 + ((idx * 17) % 28);
                return (
                  <g key={`wf-${idx}`}>
                    <rect x={bx} y={34 - h / 2} width="10" height={h} rx="2" fill="rgba(251, 191, 36, 0.55)" />
                    <rect x={bx + 12} y={34 - h / 2} width="14" height={h} rx="2" fill="rgba(2, 6, 23, 0.9)" />
                  </g>
                );
              })}
              <text x="12" y="16" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#94A3B8">
                PORT SWATH
              </text>
              <text x="788" y="16" textAnchor="end" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#94A3B8">
                STBD SWATH
              </text>
            </svg>
          </section>

          {/* Detected Objects Filterable List + Revisit */}
          <section
            aria-label="Seabed Target List"
            className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-950 dark:text-slate-50">
                Sonar Contacts (SIMULATED)
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {(['All', 'Candidate', 'Low Interest'] as const).map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setFilterChip(chip)}
                    className={`min-h-[36px] rounded-md px-3 py-1 text-xs font-semibold cursor-pointer border ${
                      filterChip === chip
                        ? 'border-cyan-500 bg-cyan-500/20 text-sky-950 dark:text-cyan-200'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {filteredTargets.map((t) => {
                const conf = t.meta?.confidencePct ?? 80;
                return (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-300 dark:border-slate-800 bg-white dark:bg-[#070B12] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-950 dark:text-slate-100">
                          {t.code}
                        </span>
                        <SeverityBadge severity={t.severity} size="sm" />
                      </div>
                      <p className="truncate text-xs text-slate-700 dark:text-slate-300">
                        {t.label} · {conf}% model-style (SIM)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLawnmowerOn(false);
                        setViewMode('plan');
                        setRevisitTarget(t);
                        engine.setPinnedPartId(`target-${t.id}`);
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded border border-cyan-600/50 bg-cyan-500/15 px-2.5 py-1 text-xs font-semibold text-sky-900 dark:text-cyan-200 hover:bg-cyan-500/25 cursor-pointer shrink-0"
                    >
                      <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                      Revisit
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      }
    />
  );
}
