import { useCallback, useMemo, useState } from 'react';
import { Activity, GitCommitHorizontal, Navigation2 } from 'lucide-react';
import { computeKpFromXM, computeSeabedAndPipeProfile } from '../../lib/sim/domainHelpers';
import { stepVelocityPhysics } from '../../lib/sim/engineMath';
import { RovPhysicsPose } from '../../lib/sim/engineTypes';
import { PIPELINE_SCENE_CONFIG } from '../../lib/sim/sceneConfigs';
import { SeverityBadge } from '../SeverityBadge';
import { SharedSceneCanvas, SceneTargetMarker } from './SharedSceneCanvas';
import { SharedSimLayout } from './SharedSimLayout';
import { CustomPoseStepperContext, DEFAULT_CANVAS_BOUNDS, useSimulationEngine } from './useSimulationEngine';

export function PipelineRouteScene() {
  const [followLineAssist, setFollowLineAssist] = useState(true);

  const seabedDepthAtX = useCallback(
    (xM: number) => computeSeabedAndPipeProfile(computeKpFromXM(xM)).seabedDepthM,
    [],
  );

  const stepCustomPose = useCallback(
    (prev: RovPhysicsPose, ctx: CustomPoseStepperContext) => {
      const next = stepVelocityPhysics(prev, {
        inputX: ctx.inputX,
        inputY: followLineAssist ? 0 : ctx.inputY,
        dtSec: ctx.dtSec,
        config: ctx.config,
        altitudeGuardEnabled: ctx.altitudeGuardEnabled,
        seabedDepthAtX: ctx.seabedDepthAtX,
      });
      if (followLineAssist) {
        const targetHoldDepth = 8.1;
        const blendedDepth = next.depthM + (targetHoldDepth - next.depthM) * Math.min(1, ctx.dtSec * 4.5);
        const prof = computeSeabedAndPipeProfile(computeKpFromXM(next.xM));
        const altM = Number(Math.max(0.2, prof.seabedDepthM - blendedDepth).toFixed(2));
        return { ...next, depthM: Number(blendedDepth.toFixed(4)), altitudeM: altM };
      }
      return next;
    },
    [followLineAssist],
  );

  const surfaceHitCheck = useCallback((pose: { xM: number; depthM: number }) => {
    const kp = computeKpFromXM(pose.xM);
    const prof = computeSeabedAndPipeProfile(kp);
    const standoffM = Number(Math.max(0.08, prof.pipeDepthM - pose.depthM - 1.0).toFixed(2));
    return {
      hit: pose.depthM >= 7.2 && standoffM <= 0.55,
      standoffM,
    };
  }, []);

  const engine = useSimulationEngine({
    config: PIPELINE_SCENE_CONFIG,
    stepCustomPose,
    seabedDepthAtX,
    surfaceHitCheck,
  });

  const kp = computeKpFromXM(engine.pose.xM);
  const profile = computeSeabedAndPipeProfile(kp);

  const mapX = (xM: number) =>
    DEFAULT_CANVAS_BOUNDS.waterLeft + xM * (DEFAULT_CANVAS_BOUNDS.waterRight - DEFAULT_CANVAS_BOUNDS.waterLeft);
  const mapY = (d: number) =>
    DEFAULT_CANVAS_BOUNDS.surfaceY + (d / 12) * (DEFAULT_CANVAS_BOUNDS.floorY - DEFAULT_CANVAS_BOUNDS.surfaceY);

  const targetPositions = useMemo(
    () =>
      Object.fromEntries(
        PIPELINE_SCENE_CONFIG.targets.map((t) => [t.code, { x: mapX(t.xM), y: mapY(t.depthM) }]),
      ),
    [],
  );

  // Parallax seabed markers shift smoothly with ROV xM
  const parallaxShift = ((engine.pose.xM * 260) % 70) * -1;
  const pipeSvgY = mapY(9.35);

  // Seabed profile SVG path with scour trench at xM = 0.50 and cable exposure at xM = 0.78
  const seabedPoints = Array.from({ length: 45 }, (_, idx) => {
    const frac = idx / 44;
    const xM = 0.06 + frac * 0.88;
    const k = computeKpFromXM(xM);
    const p = computeSeabedAndPipeProfile(k);
    return `${mapX(xM).toFixed(1)},${mapY(p.seabedDepthM).toFixed(1)}`;
  }).join(' ');

  return (
    <SharedSimLayout
      config={PIPELINE_SCENE_CONFIG}
      pose={engine.pose}
      laser={engine.laser}
      acoustic={engine.acoustic}
      demoState={engine.demoState}
      demoFrame={engine.demoFrame}
      onStartDemo={engine.startGuidedDemo}
      onPauseResumeDemo={engine.pauseResumeGuidedDemo}
      onSkipBeat={engine.skipToNextBeat}
      onRestartDemo={engine.restartGuidedDemo}
      onResetRov={engine.resetRov}
      setDpadHold={engine.setDpadHold}
      nudgePose={engine.nudgePose}
      pinnedDetails={engine.pinnedDetails}
      onCloseInspector={() => engine.setPinnedPartId(null)}
      altitudeGuardEnabled={engine.altitudeGuardEnabled}
      onToggleAltitudeGuard={() => engine.setAltitudeGuardEnabled((v) => !v)}
      guardEngaged={engine.guardEngaged}
      siltRisk={engine.siltRisk}
      pilotControlsSlot={
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => setFollowLineAssist((v) => !v)}
            aria-pressed={followLineAssist}
            className={`w-full min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer ${
              followLineAssist
                ? 'border-emerald-500 bg-emerald-500/20 text-emerald-900 dark:text-emerald-200'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-800 dark:text-slate-200'
            }`}
          >
            <Navigation2 className="h-4 w-4" aria-hidden="true" />
            <span>{followLineAssist ? 'Follow-the-line Assist: ON' : 'Manual Altitude Control'}</span>
          </button>
          <div className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
            <span>Chainage (SIM)</span>
            <span className="font-mono font-bold text-cyan-700 dark:text-cyan-300">
              KP {kp.toFixed(2)}
            </span>
          </div>
        </div>
      }
      extraCardSlot={
        <section
          aria-label="Live Cross-Section Pipe vs Seabed Inset"
          className="rounded-xl border border-slate-300 dark:border-slate-800 bg-[#0B1220] p-4 space-y-2"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-100 inline-flex items-center gap-1.5">
              <GitCommitHorizontal className="h-4 w-4 text-cyan-400" aria-hidden="true" />
              Cross-Section Inset (SIM)
            </span>
            <span className="font-mono font-bold text-cyan-300">KP {kp.toFixed(2)}</span>
          </div>
          <svg viewBox="0 0 260 96" className="w-full h-24 rounded border border-slate-800 bg-[#070B12]">
            {/* Seabed cross-section trench */}
            <path
              d={`M 0 60 L 75 60 Q 130 ${profile.burialM > 0.2 ? 88 : 54}, 185 60 L 260 60 L 260 96 L 0 96 Z`}
              fill="#44403C"
              stroke="#78716C"
              strokeWidth="1.4"
            />
            {/* Pipe / Power cable cross-section */}
            <circle
              cx="130"
              cy={kp > 0.7 ? 56 : 50}
              r={kp > 0.7 ? 8 : 13}
              fill={profile.burialM >= 0 ? '#F43F5E' : '#38BDF8'}
              stroke="#E2E8F0"
              strokeWidth="2"
            />
            <text x="10" y="18" fontSize="10" fontFamily="JetBrains Mono, monospace" fill="#CBD5E1">
              {profile.burialM > 0.2
                ? `FREE SPAN (+${profile.burialM.toFixed(2)} m gap)`
                : profile.burialM >= 0
                  ? 'EXPOSED ON SEABED'
                  : `BURIED (${Math.abs(profile.burialM).toFixed(2)} m cover)`}
            </text>
          </svg>
        </section>
      }
      canvasSlot={
        <SharedSceneCanvas
          config={PIPELINE_SCENE_CONFIG}
          pose={engine.pose}
          rovSvgPos={engine.rovSvgPos}
          laser={engine.laser}
          tether={engine.tether}
          acousticScore={engine.acoustic.score}
          isMoving={engine.isMoving}
          prefersReducedMotion={engine.prefersReducedMotion}
          altitudeGuardEnabled={engine.altitudeGuardEnabled}
          siltRisk={engine.siltRisk}
          hoveredPartId={engine.hoveredPartId}
          pinnedPartId={engine.pinnedPartId}
          hoveredDetails={engine.hoveredDetails}
          onSelectPart={engine.setPinnedPartId}
          onHoverPart={engine.setHoveredPartId}
          targetPositions={targetPositions}
          customDepthChipLabel={`KP ${kp.toFixed(2)} · BURIAL ${profile.burialM.toFixed(2)} m (SIM)`}
        >
          {/* KP 0.0 -> KP 1.0 Chainage Ruler */}
          {[0.0, 0.25, 0.5, 0.75, 1.0].map((val) => {
            const rx = mapX(0.06 + val * 0.88);
            return (
              <g key={`kp-${val}`}>
                <line x1={rx} y1="148" x2={rx} y2="492" stroke="rgba(148,163,184,0.16)" strokeDasharray="4 4" />
                <text x={rx} y="516" textAnchor="middle" fontSize="10.5" fontFamily="JetBrains Mono, monospace" fill="#CBD5E1">
                  KP {val.toFixed(2)}
                </text>
              </g>
            );
          })}

          {/* Scrolling Seabed Parallax Markers */}
          <g className="pointer-events-none" opacity="0.45">
            {Array.from({ length: 12 }, (_, idx) => {
              const px = 110 + idx * 70 + parallaxShift;
              return <circle key={idx} cx={px} cy="482" r="2.5" fill="#A8A29E" />;
            })}
          </g>

          {/* Seabed Scour Trench Profile */}
          <polyline points={seabedPoints} fill="none" stroke="#A8A29E" strokeWidth="2.2" />

          {/* Main Subsea Pipeline (KP 0.0 - 0.70) & Power Cable (KP 0.70 - 1.0) */}
          <line x1={mapX(0.06)} y1={pipeSvgY} x2={mapX(0.68)} y2={pipeSvgY} stroke="#64748B" strokeWidth="14" strokeLinecap="round" />
          <line x1={mapX(0.06)} y1={pipeSvgY} x2={mapX(0.68)} y2={pipeSvgY} stroke="#94A3B8" strokeWidth="4" strokeDasharray="16 10" />
          <line x1={mapX(0.68)} y1={pipeSvgY + 4} x2={mapX(0.94)} y2={pipeSvgY + 4} stroke="#F59E0B" strokeWidth="6" strokeLinecap="round" />

          {/* Targets along KP */}
          {PIPELINE_SCENE_CONFIG.targets.map((target, idx) => {
            const cx = mapX(target.xM);
            const cy = mapY(target.depthM);
            const staggeredDy = idx % 2 === 0 ? -62 : -106;
            const dxShift = target.code === 'DB-05' ? -136 : -68;
            return (
              <g key={target.id}>
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx + dxShift + 70}
                  y2={cy + staggeredDy + 32}
                  stroke="rgba(148,163,184,0.45)"
                  strokeWidth="1"
                  strokeDasharray="3 2"
                />
                <SceneTargetMarker
                  target={target}
                  cx={cx}
                  cy={cy}
                  labelDx={dxShift}
                  labelDy={staggeredDy}
                  hoveredPartId={engine.hoveredPartId}
                  pinnedPartId={engine.pinnedPartId}
                  isAligned={engine.alignedTarget?.id === target.id}
                  prefersReducedMotion={engine.prefersReducedMotion}
                  onSelectPart={engine.setPinnedPartId}
                  onHoverPart={engine.setHoveredPartId}
                  customSubline={`KP ${Number(target.meta?.kp ?? 0).toFixed(2)} · ${target.severity}`}
                />
              </g>
            );
          })}
        </SharedSceneCanvas>
      }
      belowCanvasSlot={
        <div className="space-y-4">
          {/* Strip Chart (Burial Depth vs KP + Free Span Bars) */}
          <section
            aria-label="Pipeline Burial Depth Strip Chart"
            className="rounded-xl border border-slate-300 dark:border-slate-800 bg-[#0B1220] p-4 space-y-2"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono font-bold text-cyan-300 inline-flex items-center gap-1.5">
                <Activity className="h-4 w-4" aria-hidden="true" />
                BURIAL DEPTH &amp; FREE-SPAN STRIP CHART (KP 0.0 → 1.0 SIM)
              </span>
              <span className="font-mono text-slate-400">Exposed / Free-span highlighted in rose</span>
            </div>
            <svg viewBox="0 0 800 88" className="w-full h-22 rounded border border-slate-800 bg-[#050A14]">
              <line x1="20" y1="42" x2="780" y2="42" stroke="#475569" strokeDasharray="4 4" />
              {/* Free-span highlight bar near KP 0.50 */}
              <rect x="360" y="10" width="80" height="68" fill="rgba(244,63,94,0.16)" />
              <rect x="592" y="24" width="60" height="44" fill="rgba(245,158,11,0.14)" />
              <polyline
                fill="none"
                stroke="#38BDF8"
                strokeWidth="2.2"
                points={Array.from({ length: 41 }, (_, i) => {
                  const k = i / 40;
                  const p = computeSeabedAndPipeProfile(k);
                  const x = 20 + k * 760;
                  const y = 42 - p.burialM * 26;
                  return `${x.toFixed(1)},${y.toFixed(1)}`;
                }).join(' ')}
              />
              {/* Active ROV KP cursor */}
              <line x1={20 + kp * 760} y1="6" x2={20 + kp * 760} y2="82" stroke="#22D3EE" strokeWidth="2" />
              <text x="26" y="18" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#FDA4AF">
                FREE SPAN (&gt;0 m)
              </text>
              <text x="26" y="78" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#94A3B8">
                BURIED COVER (&lt;0 m)
              </text>
            </svg>
          </section>

          {/* Findings Table */}
          <section
            aria-label="Route Findings Table"
            className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-2.5"
          >
            <h2 className="text-sm font-semibold text-slate-950 dark:text-slate-50">
              KP 0.0 → 1.0 Route Findings (SIMULATED)
            </h2>
            <div className="grid gap-2 sm:grid-cols-2">
              {PIPELINE_SCENE_CONFIG.targets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => engine.setPinnedPartId(`target-${t.id}`)}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-300 dark:border-slate-800 bg-white dark:bg-[#070B12] px-3 py-2 text-left hover:border-cyan-500 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-950 dark:text-slate-100">
                        {t.code}
                      </span>
                      <SeverityBadge severity={t.severity} size="sm" />
                    </div>
                    <p className="truncate text-xs text-slate-700 dark:text-slate-300">{t.label}</p>
                  </div>
                  <span className="font-mono text-[11px] text-cyan-700 dark:text-cyan-300 shrink-0">
                    KP {Number(t.meta?.kp ?? 0).toFixed(2)}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      }
    />
  );
}
