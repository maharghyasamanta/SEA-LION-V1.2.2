import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Compass, RotateCw, ZoomIn } from 'lucide-react';
import { computeCameraZoomViewBox } from '../../lib/sim/domainHelpers';
import { HULL_SCENE_CONFIG } from '../../lib/sim/sceneConfigs';
import { SharedSceneCanvas, SceneTargetMarker } from './SharedSceneCanvas';
import { SharedSimLayout } from './SharedSimLayout';
import { DEFAULT_CANVAS_BOUNDS, useSimulationEngine } from './useSimulationEngine';

const PLATE_CELLS = ['B1', 'B2', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4'] as const;

export function ShipHullScene() {
  const [zoom, setZoom] = useState<1 | 1.8 | 2.5>(1);
  const [rotateProp, setRotateProp] = useState(false);
  const [inspectedBlades, setInspectedBlades] = useState<Record<number, 'ok' | 'issue'>>({ 1: 'ok' });
  const [visitedPlates, setVisitedPlates] = useState<Set<string>>(() => new Set(['B1']));

  const surfaceHitCheck = useMemo(
    () => (pose: { xM: number; depthM: number }) => {
      const onHull = pose.xM >= 0.14 && pose.xM <= 0.78 && pose.depthM >= 1.8 && pose.depthM <= 6.2;
      const standoffM = onHull ? 0.22 : 0.68;
      return { hit: onHull, standoffM };
    },
    [],
  );

  const engine = useSimulationEngine({
    config: HULL_SCENE_CONFIG,
    surfaceHitCheck,
  });

  // Track plate cells & propeller blades inspected based on ROV proximity
  useEffect(() => {
    for (const t of HULL_SCENE_CONFIG.targets) {
      const close = Math.hypot(t.xM - engine.pose.xM, (t.depthM - engine.pose.depthM) / 8) < 0.09;
      if (!close) continue;
      const plate = t.meta?.plateCell as string | undefined;
      if (plate && plate !== 'STERN') {
        setVisitedPlates((prev) => (prev.has(plate) ? prev : new Set(prev).add(plate)));
      }
      const blade = t.meta?.bladeIndex as number | undefined;
      if (blade) {
        setInspectedBlades((prev) => (prev[blade] ? prev : { ...prev, [blade]: 'issue' }));
      }
    }
    if (engine.pose.xM > 0.66 && engine.pose.depthM >= 4.0 && engine.pose.depthM <= 5.9) {
      setInspectedBlades((prev) => ({
        1: prev[1] ?? 'ok',
        4: prev[4] ?? 'ok',
        ...prev,
      }));
    }
  }, [engine.pose.depthM, engine.pose.xM]);

  const bladeWarning = engine.pose.xM > 0.66 && engine.pose.depthM > 3.8 && engine.pose.depthM < 6.2;
  const propAngle = rotateProp && !engine.prefersReducedMotion ? (engine.timeSec * 55) % 360 : 22;

  const mapX = (xM: number) =>
    DEFAULT_CANVAS_BOUNDS.waterLeft + xM * (DEFAULT_CANVAS_BOUNDS.waterRight - DEFAULT_CANVAS_BOUNDS.waterLeft);
  const mapY = (d: number) =>
    DEFAULT_CANVAS_BOUNDS.surfaceY + (d / 9) * (DEFAULT_CANVAS_BOUNDS.floorY - DEFAULT_CANVAS_BOUNDS.surfaceY);

  const targetPositions = useMemo(
    () =>
      Object.fromEntries(
        HULL_SCENE_CONFIG.targets.map((t) => [t.code, { x: mapX(t.xM), y: mapY(t.depthM) }]),
      ),
    [],
  );

  const viewBox = computeCameraZoomViewBox(engine.rovSvgPos.x, engine.rovSvgPos.y, zoom);

  return (
    <SharedSimLayout
      config={HULL_SCENE_CONFIG}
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
        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-800 dark:text-slate-200">
              <span className="inline-flex items-center gap-1.5">
                <ZoomIn className="h-3.5 w-3.5 text-cyan-500" aria-hidden="true" />
                Camera Zoom + ROV Pan
              </span>
              <span className="font-mono font-bold">{zoom}x</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {([1, 1.8, 2.5] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoom(z)}
                  className={`min-h-[40px] rounded-lg border text-xs font-mono font-bold cursor-pointer ${
                    zoom === z
                      ? 'border-cyan-500 bg-cyan-500/20 text-sky-950 dark:text-cyan-200'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {z}x
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setRotateProp((v) => !v)}
            aria-pressed={rotateProp}
            className={`w-full min-h-[44px] rounded-lg border px-3 py-2 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer ${
              rotateProp
                ? 'border-cyan-500 bg-cyan-500/20 text-sky-950 dark:text-cyan-200'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-800 dark:text-slate-200'
            }`}
          >
            <RotateCw className={`h-3.5 w-3.5 ${rotateProp ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{rotateProp ? 'Rotate propeller view: ON' : 'Rotate propeller view: OFF'}</span>
          </button>

          {bladeWarning && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/70 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-900 dark:text-rose-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Blade Standoff Warning — maintain safe clearance near stern propeller.</span>
            </div>
          )}
        </div>
      }
      extraCardSlot={
        <section
          aria-label="4-Blade Propeller Status and Ultrasonic Note"
          className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-950 dark:text-slate-50">
              4-Blade Propeller Diagram (SIM)
            </h2>
            <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
              {Object.keys(inspectedBlades).length}/4 checked
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {[1, 2, 3, 4].map((idx) => {
              const st = inspectedBlades[idx];
              return (
                <div
                  key={idx}
                  className={`rounded-lg border px-2 py-2 text-center font-mono text-xs font-bold ${
                    st === 'issue'
                      ? 'border-rose-500 bg-rose-500/20 text-rose-900 dark:text-rose-200'
                      : st === 'ok'
                        ? 'border-emerald-500 bg-emerald-500/20 text-emerald-900 dark:text-emerald-200'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] text-slate-500'
                  }`}
                >
                  B{idx}
                  <div className="text-[10px] font-normal">
                    {st === 'issue' ? 'Flagged' : st === 'ok' ? 'Clear' : 'Unchecked'}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-950 dark:text-amber-200">
            Plate thickness needs ultrasonic gauging — camera screening cannot measure it.
          </p>
        </section>
      }
      canvasSlot={
        <SharedSceneCanvas
          config={HULL_SCENE_CONFIG}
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
          viewBox={viewBox}
          targetPositions={targetPositions}
          customDepthChipLabel={`HULL DEPTH: ${engine.pose.depthM.toFixed(2)} m · ZOOM ${zoom}x (SIM)`}
        >
          {/* Cargo Vessel Hull Side Elevation */}
          <path
            d="M 160 112 L 735 112 L 705 268 L 650 365 L 220 365 L 185 245 Z"
            fill="#1E293B"
            stroke="#64748B"
            strokeWidth="2"
          />
          {/* Waterline boot-top stripe */}
          <rect x="172" y="146" width="552" height="14" fill="#991B1B" opacity="0.85" />
          {/* Plating seam lines */}
          {[225, 295].map((py) => (
            <line key={py} x1="190" y1={py} x2="690" y2={py} stroke="rgba(148,163,184,0.28)" strokeWidth="1" />
          ))}
          {[280, 380, 480, 580].map((px) => (
            <line key={px} x1={px} y1="160" x2={px} y2="365" stroke="rgba(148,163,184,0.25)" strokeWidth="1" />
          ))}
          {/* Sea chest grille */}
          <rect x="386" y="328" width="44" height="22" rx="3" fill="#0F172A" stroke="#94A3B8" strokeWidth="1.2" />
          <text x="408" y="343" textAnchor="middle" fontSize="8.5" fontFamily="JetBrains Mono, monospace" fill="#CBD5E1">
            SEA CHEST
          </text>

          {/* Rudder & Stern Tube */}
          <rect x="708" y="295" width="24" height="92" rx="3" fill="#334155" stroke="#94A3B8" strokeWidth="1.4" />
          <rect x="650" y="322" width="46" height="16" rx="4" fill="#475569" stroke="#94A3B8" strokeWidth="1.2" />

          {/* 4-Blade Stern Propeller */}
          <g transform={`translate(692, 330) rotate(${propAngle})`}>
            {[0, 90, 180, 270].map((deg, idx) => (
              <ellipse
                key={deg}
                cx="0"
                cy="-24"
                rx="9"
                ry="22"
                transform={`rotate(${deg})`}
                fill={
                  inspectedBlades[idx + 1] === 'issue'
                    ? '#F43F5E'
                    : inspectedBlades[idx + 1] === 'ok'
                      ? '#10B981'
                      : '#94A3B8'
                }
                opacity="0.88"
                stroke="#0F172A"
                strokeWidth="1.2"
              />
            ))}
            <circle cx="0" cy="0" r="8" fill="#E2E8F0" stroke="#0F172A" strokeWidth="1.4" />
          </g>

          {/* Blade Standoff Safety Ring */}
          <circle
            cx="692"
            cy="330"
            r="56"
            fill="none"
            stroke={bladeWarning ? '#F43F5E' : 'rgba(251,191,36,0.35)'}
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />

          {/* Targets */}
          {HULL_SCENE_CONFIG.targets.map((target) => {
            const cx = mapX(target.xM);
            const cy = mapY(target.depthM);
            const dyMap: Record<string, number> = {
              'P-01': -42,
              'PT-02': 14,
              'C-03': -42,
              'D-04': -42,
              'SC-07': 16,
              'PR-05': -42,
              'E-06': 16,
            };
            return (
              <SceneTargetMarker
                key={target.id}
                target={target}
                cx={cx}
                cy={cy}
                labelDx={target.code === 'SC-07' ? 12 : 14}
                labelDy={dyMap[target.code] ?? -18}
                align={target.code === 'SC-07' ? 'end' : 'start'}
                hoveredPartId={engine.hoveredPartId}
                pinnedPartId={engine.pinnedPartId}
                isAligned={engine.alignedTarget?.id === target.id}
                prefersReducedMotion={engine.prefersReducedMotion}
                onSelectPart={engine.setPinnedPartId}
                onHoverPart={engine.setHoveredPartId}
              />
            );
          })}
        </SharedSceneCanvas>
      }
      belowCanvasSlot={
        <section
          aria-label="Hull Plate-Grid Inspection Map"
          className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-950 dark:text-slate-50">
              <Compass className="h-4 w-4 text-cyan-500" aria-hidden="true" />
              Plate-Grid Hull Map (Strakes B1–C4, SIM)
            </h2>
            <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
              {visitedPlates.size}/{PLATE_CELLS.length} plates swept
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {PLATE_CELLS.map((cell) => {
              const swept = visitedPlates.has(cell);
              const defect = HULL_SCENE_CONFIG.targets.find((t) => t.meta?.plateCell === cell);
              return (
                <div
                  key={cell}
                  className={`rounded-lg border px-3 py-2 font-mono text-xs ${
                    defect && swept
                      ? 'border-amber-500 bg-amber-500/15 text-amber-950 dark:text-amber-200'
                      : swept
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200'
                        : 'border-slate-300 dark:border-slate-800 bg-white dark:bg-[#070B12] text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="font-bold">{cell}</div>
                  <div className="text-[10px] truncate">{defect ? defect.code : swept ? 'Swept' : 'Pending'}</div>
                </div>
              );
            })}
          </div>
        </section>
      }
    />
  );
}
