import { useMemo, useState } from 'react';
import { AlertOctagon, Anchor, CheckSquare, ShieldAlert } from 'lucide-react';
import { checkDebrisSnagHazard, sortDebrisByPriority } from '../../lib/sim/domainHelpers';
import { DEBRIS_SCENE_CONFIG } from '../../lib/sim/sceneConfigs';
import { SeverityBadge } from '../SeverityBadge';
import { SharedSceneCanvas, SceneTargetMarker } from './SharedSceneCanvas';
import { SharedSimLayout } from './SharedSimLayout';
import { DEFAULT_CANVAS_BOUNDS, useSimulationEngine } from './useSimulationEngine';

export function MarineDebrisScene() {
  const [poseCheck, setPoseCheck] = useState({ xM: 0.22, depthM: 3.2 });
  const [reportedIds, setReportedIds] = useState<Set<string>>(() => new Set(['GN-01']));

  const snagResult = useMemo(
    () =>
      checkDebrisSnagHazard(
        { xM: poseCheck.xM, depthM: poseCheck.depthM, vx: 0, vy: 0, headingDeg: 0, altitudeM: 2 },
        DEBRIS_SCENE_CONFIG.targets,
      ),
    [poseCheck.depthM, poseCheck.xM],
  );

  const surfaceHitCheck = useMemo(
    () => (pose: { xM: number; depthM: number }) => {
      if (pose.xM !== poseCheck.xM || pose.depthM !== poseCheck.depthM) {
        setPoseCheck({ xM: pose.xM, depthM: pose.depthM });
      }
      const nearWreck = pose.xM >= 0.52 && pose.xM <= 0.78 && pose.depthM >= 5.2 && pose.depthM <= 8.8;
      return { hit: nearWreck, standoffM: nearWreck ? 0.24 : 0.72 };
    },
    [poseCheck.depthM, poseCheck.xM],
  );

  const engine = useSimulationEngine({
    config: DEBRIS_SCENE_CONFIG,
    snagged: snagResult.inSnagZone,
    surfaceHitCheck,
  });

  const sortedDebris = useMemo(() => sortDebrisByPriority(DEBRIS_SCENE_CONFIG.targets), []);
  const totalNetAreaM2 = useMemo(
    () =>
      DEBRIS_SCENE_CONFIG.targets
        .filter((t) => t.targetClass === 'Ghost Net' || t.targetClass === 'Fishing Line')
        .reduce((sum, t) => sum + Number(t.meta?.areaM2 ?? 0), 0),
    [],
  );

  const mapX = (xM: number) =>
    DEFAULT_CANVAS_BOUNDS.waterLeft + xM * (DEFAULT_CANVAS_BOUNDS.waterRight - DEFAULT_CANVAS_BOUNDS.waterLeft);
  const mapY = (d: number) =>
    DEFAULT_CANVAS_BOUNDS.surfaceY + (d / 10) * (DEFAULT_CANVAS_BOUNDS.floorY - DEFAULT_CANVAS_BOUNDS.surfaceY);

  const targetPositions = useMemo(
    () =>
      Object.fromEntries(
        DEBRIS_SCENE_CONFIG.targets.map((t) => [t.code, { x: mapX(t.xM), y: mapY(t.depthM) }]),
      ),
    [],
  );

  const swayPx = engine.prefersReducedMotion ? 0 : Math.sin(engine.timeSec * 1.5) * 6;

  const toggleReport = (id: string) => {
    setReportedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <SharedSimLayout
      config={DEBRIS_SCENE_CONFIG}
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
          {snagResult.inSnagZone ? (
            <div
              role="alert"
              data-testid="debris-snagged-banner"
              className="rounded-lg border-2 border-rose-500 bg-rose-500/20 p-3 space-y-1 text-xs text-rose-950 dark:text-rose-100"
            >
              <div className="flex items-center gap-1.5 font-bold">
                <AlertOctagon className="h-4 w-4 text-rose-500 shrink-0" aria-hidden="true" />
                <span>SNAGGED IN {snagResult.hazardId}</span>
              </div>
              <p>Tether tension spiked ({engine.tether.tensionPct}% SIM). Hold Left or Up to pull free.</p>
            </div>
          ) : (
            <div className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
              <span>Tether Tension (SIM)</span>
              <span className="font-mono font-bold text-cyan-700 dark:text-cyan-300">
                {engine.tether.tensionPct}% (Clear)
              </span>
            </div>
          )}
        </div>
      }
      extraCardSlot={
        <section
          aria-label="Debris Summary and Honesty Notes"
          className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-950 dark:text-slate-50">
              <Anchor className="h-4 w-4 text-cyan-500" aria-hidden="true" />
              Net Area (SIM)
            </span>
            <span className="font-mono text-sm font-bold text-rose-700 dark:text-rose-300">
              {totalNetAreaM2.toFixed(1)} m²
            </span>
          </div>
          <p className="text-xs text-slate-700 dark:text-slate-300">
            Items Queued for Removal: <strong className="font-mono">{reportedIds.size}</strong> / {DEBRIS_SCENE_CONFIG.targets.length}
          </p>
          <p className="text-[11px] text-amber-900 dark:text-amber-300">
            Sizes scale-estimated ONLY when 50 mm lasers hit a solid surface. Generic habitat shapes only — no species claims.
          </p>
        </section>
      }
      canvasSlot={
        <SharedSceneCanvas
          config={DEBRIS_SCENE_CONFIG}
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
          snagged={snagResult.inSnagZone}
          targetPositions={targetPositions}
          customDepthChipLabel={
            snagResult.inSnagZone
              ? `SNAGGED (${snagResult.hazardId}) · REVERSE LEFT/UP`
              : `REEF DEPTH: ${engine.pose.depthM.toFixed(2)} m (SIM)`
          }
        >
          {/* Rocky Reef Outcrops & Simple Coral Shapes (no species claims) */}
          <path d="M 140 492 L 220 442 L 320 462 L 390 492 Z" fill="#44403C" stroke="#78716C" strokeWidth="1.4" />
          <path d="M 690 492 L 750 432 L 850 450 L 900 492 Z" fill="#44403C" stroke="#78716C" strokeWidth="1.4" />
          {/* Generic organic reef mounds */}
          <ellipse cx="235" cy="442" rx="18" ry="12" fill="#0D9488" opacity="0.65" />
          <ellipse cx="775" cy="434" rx="22" ry="14" fill="#EA580C" opacity="0.55" />

          {/* Sunken Wreck Silhouette */}
          <path
            d="M 505 486 L 540 340 L 665 316 L 710 388 L 690 490 Z"
            fill="#334155"
            stroke="#64748B"
            strokeWidth="1.8"
          />
          <text x="615" y="458" textAnchor="middle" fontSize="11" fontWeight="700" fill="#CBD5E1">
            Sunken Wreck
          </text>

          {/* Ghost Net GN-01 Mesh-Pattern Contour Overlay */}
          <g transform={`translate(${swayPx * 0.5}, 0)`}>
            <path
              d="M 548 334 Q 585 304, 634 328 T 658 395 L 552 404 Z"
              fill="rgba(244, 63, 94, 0.22)"
              stroke="#FB7185"
              strokeWidth="1.6"
              strokeDasharray="4 3"
            />
            {[0, 1, 2, 3].map((row) => (
              <line
                key={`mesh-h-${row}`}
                x1="552"
                y1={338 + row * 15}
                x2="650"
                y2={334 + row * 16}
                stroke="rgba(251, 113, 133, 0.55)"
                strokeWidth="1"
              />
            ))}
          </g>

          {/* Swaying Longline FL-02 & Plastic Sheet PS-03 */}
          <path
            d={`M 412 405 Q ${425 + swayPx} 355, ${418 + swayPx} 290`}
            fill="none"
            stroke="#F43F5E"
            strokeWidth="2"
            strokeDasharray="5 3"
          />
          <path
            d={`M ${328 + swayPx} 308 L ${356 + swayPx} 298 L ${362 + swayPx} 322 L ${334 + swayPx} 326 Z`}
            fill="rgba(251, 191, 36, 0.45)"
            stroke="#F59E0B"
            strokeWidth="1.3"
          />

          {/* Interactive Debris Targets */}
          {DEBRIS_SCENE_CONFIG.targets.map((target) => {
            const cx = mapX(target.xM);
            const cy = mapY(target.depthM);
            const posMap: Record<string, { dx: number; dy: number; align: 'start' | 'end' }> = {
              'PS-03': { dx: 14, dy: -42, align: 'end' },
              'FL-02': { dx: 14, dy: -26, align: 'end' },
              'BC-04': { dx: 14, dy: 10, align: 'end' },
              'RP-06': { dx: 14, dy: -46, align: 'start' },
              'GN-01': { dx: 16, dy: -16, align: 'start' },
              'TY-05': { dx: 14, dy: -42, align: 'end' },
            };
            const pos = posMap[target.code] ?? { dx: 14, dy: -18, align: 'start' as const };
            return (
              <SceneTargetMarker
                key={target.id}
                target={target}
                cx={cx}
                cy={cy}
                labelDx={pos.dx}
                labelDy={pos.dy}
                align={pos.align}
                hoveredPartId={engine.hoveredPartId}
                pinnedPartId={engine.pinnedPartId}
                isAligned={engine.alignedTarget?.id === target.id}
                prefersReducedMotion={engine.prefersReducedMotion}
                onSelectPart={engine.setPinnedPartId}
                onHoverPart={engine.setHoveredPartId}
                customSubline={`Risk: ${String(target.meta?.risk ?? 'Med')} · ${String(target.meta?.debrisType ?? target.targetClass)}`}
              />
            );
          })}
        </SharedSceneCanvas>
      }
      belowCanvasSlot={
        <section
          aria-label="Cleanup Priority Debris Table"
          className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-950 dark:text-slate-50">
              <ShieldAlert className="h-4 w-4 text-rose-500" aria-hidden="true" />
              Cleanup-Priority Debris Tally (SIM)
            </h2>
            <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
              Sorted High → Low Entanglement Risk
            </span>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {sortedDebris.map((item) => {
              const queued = reportedIds.has(item.id);
              const risk = String(item.meta?.risk ?? 'Low');
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-300 dark:border-slate-800 bg-white dark:bg-[#070B12] px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-950 dark:text-slate-100">
                        {item.code}
                      </span>
                      <SeverityBadge severity={item.severity} size="sm" />
                      <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400">
                        Risk: {risk}
                      </span>
                    </div>
                    <p className="truncate text-xs text-slate-700 dark:text-slate-300">
                      {item.label} ({item.sizeLabel})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleReport(item.id)}
                    aria-pressed={queued}
                    className={`min-h-[38px] rounded border px-2.5 py-1 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 ${
                      queued
                        ? 'border-emerald-500 bg-emerald-500/20 text-emerald-900 dark:text-emerald-200'
                        : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    {queued ? 'Queued' : 'Report for removal'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      }
    />
  );
}
