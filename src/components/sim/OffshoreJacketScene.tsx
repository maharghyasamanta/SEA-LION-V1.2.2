import { useMemo, useState } from 'react';
import { Wind, Zap } from 'lucide-react';
import {
  OFFSHORE_BRACE_RECTS,
  OFFSHORE_LEG_FACE_XM,
  computeSimulatedCpReadingMv,
  getOffshoreDepthBand,
} from '../../lib/sim/domainHelpers';
import { OFFSHORE_SCENE_CONFIG } from '../../lib/sim/sceneConfigs';
import { SharedSceneCanvas, SceneTargetMarker } from './SharedSceneCanvas';
import { SharedSimLayout } from './SharedSimLayout';
import { DEFAULT_CANVAS_BOUNDS, defaultMapPoseToSvg, useSimulationEngine } from './useSimulationEngine';

const LEG_SVG_X =
  DEFAULT_CANVAS_BOUNDS.waterLeft +
  OFFSHORE_LEG_FACE_XM * (DEFAULT_CANVAS_BOUNDS.waterRight - DEFAULT_CANVAS_BOUNDS.waterLeft);

export function OffshoreJacketScene() {
  const [currentPct, setCurrentPct] = useState(35);

  const solidSurfaceAtDepth = useMemo(
    () => (depthM: number) => ({
      hasSurface: depthM >= 1.0 && depthM <= 29.0,
      surfaceXM: OFFSHORE_LEG_FACE_XM,
      standoffM: Math.max(0.05, OFFSHORE_LEG_FACE_XM - 0.1),
    }),
    [],
  );

  const engine = useSimulationEngine({
    config: OFFSHORE_SCENE_CONFIG,
    surfaceXM: OFFSHORE_LEG_FACE_XM,
    currentPushX: -(currentPct / 100) * 0.24,
    solidSurfaceAtDepth,
    obstacleRects: OFFSHORE_BRACE_RECTS,
  });

  const depthBand = getOffshoreDepthBand(engine.pose.depthM);
  const cpReading = computeSimulatedCpReadingMv(engine.pose.depthM);

  const mapTargetY = (depthM: number) => {
    const { surfaceY, floorY } = DEFAULT_CANVAS_BOUNDS;
    return surfaceY + (depthM / 30) * (floorY - surfaceY);
  };

  const targetPositions = useMemo(
    () =>
      Object.fromEntries(
        OFFSHORE_SCENE_CONFIG.targets.map((t) => [
          t.code,
          { x: LEG_SVG_X, y: mapTargetY(t.depthM) },
        ]),
      ),
    [],
  );

  // Depth band pixel boundaries
  const splashBottomY = mapTargetY(3.5);
  const seabedTopY = mapTargetY(25.5);

  return (
    <SharedSimLayout
      config={OFFSHORE_SCENE_CONFIG}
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
          <div className="flex items-center justify-between text-xs font-medium text-slate-800 dark:text-slate-200">
            <span className="inline-flex items-center gap-1.5">
              <Wind className="h-3.5 w-3.5 text-cyan-500" aria-hidden="true" />
              Lateral Tidal Current (SIM)
            </span>
            <span className="font-mono font-bold">{currentPct}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={currentPct}
            onChange={(e) => setCurrentPct(Number(e.target.value))}
            aria-label="Lateral tidal current strength"
            className="w-full accent-cyan-500 cursor-pointer"
          />
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span>Active Zone</span>
            <span className="font-mono font-semibold text-sky-800 dark:text-cyan-300">
              {depthBand}
            </span>
          </div>
        </div>
      }
      extraCardSlot={
        <section
          aria-label="Simulated Cathodic Protection Probe"
          className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-950 dark:text-slate-50">
              <Zap className="h-4 w-4 text-amber-500" aria-hidden="true" />
              CP Potential (SIM)
            </span>
            <span className="font-mono text-sm font-bold text-slate-950 dark:text-cyan-300">
              {cpReading.mv} mV
            </span>
          </div>
          <p className="text-xs text-slate-700 dark:text-slate-300">
            vs Ag/AgCl · {cpReading.status}
          </p>
        </section>
      }
      canvasSlot={
        <SharedSceneCanvas
          config={OFFSHORE_SCENE_CONFIG}
          pose={engine.pose}
          rovSvgPos={engine.rovSvgPos}
          laser={engine.laser}
          laserTargetX={LEG_SVG_X}
          surfaceLabelX={LEG_SVG_X - 18}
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
          customDepthChipLabel={`SIM DEPTH: ${engine.pose.depthM.toFixed(1)} m (${depthBand})`}
        >
          {/* Depth Band Highlight Dividers */}
          <line x1="86" y1={splashBottomY} x2={LEG_SVG_X} y2={splashBottomY} stroke="rgba(251,191,36,0.28)" strokeDasharray="6 4" />
          <text x={LEG_SVG_X - 14} y={splashBottomY - 6} textAnchor="end" fontSize="10.5" fontFamily="JetBrains Mono, monospace" fill="#FCD34D">
            Splash zone (0–3.5 m)
          </text>
          <text x={LEG_SVG_X - 14} y={splashBottomY + 15} textAnchor="end" fontSize="10.5" fontFamily="JetBrains Mono, monospace" fill="#7DD3FC">
            Submerged zone (3.5–25.5 m)
          </text>
          <line x1="86" y1={seabedTopY} x2={LEG_SVG_X} y2={seabedTopY} stroke="rgba(168,162,158,0.35)" strokeDasharray="6 4" />
          <text x={LEG_SVG_X - 14} y={seabedTopY + 15} textAnchor="end" fontSize="10.5" fontFamily="JetBrains Mono, monospace" fill="#D6D3D1">
            Seabed mudmat zone (25.5–30 m)
          </text>

          {/* Animated Lateral Current Arrows */}
          {currentPct > 4 && (
            <g className="pointer-events-none" opacity={0.25 + (currentPct / 100) * 0.65}>
              {[220, 315, 410].map((cy, idx) => (
                <g
                  key={cy}
                  transform={`translate(${240 + ((engine.timeSec * (25 + currentPct * 0.5) + idx * 65) % 160) * -0.45}, ${cy})`}
                >
                  <line x1="48" y1="0" x2="0" y2="0" stroke="#38BDF8" strokeWidth="2" />
                  <polygon points="0,0 9,-4 9,4" fill="#38BDF8" />
                </g>
              ))}
              <text x="190" y="202" fontSize="10" fontFamily="JetBrains Mono, monospace" fill="#38BDF8">
                ← Tidal Current ({currentPct}% SIM)
              </text>
            </g>
          )}

          {/* Top Platform Deck */}
          <rect x={LEG_SVG_X - 36} y="66" width="230" height="34" rx="4" fill="#334155" stroke="#64748B" strokeWidth="1.5" />
          <text x={LEG_SVG_X - 24} y="87" fontSize="12" fontWeight="700" fill="#F8FAFC">
            Jacket Platform Deck
          </text>

          {/* Steel Jacket Leg (Right) */}
          <rect x={LEG_SVG_X} y="100" width="54" height="398" fill="#475569" stroke="#94A3B8" strokeWidth="1.8" />
          <text x={LEG_SVG_X + 64} y="128" fontSize="12" fontWeight="700" fill="#E2E8F0">
            Steel Leg B1
          </text>

          {/* Blocking K-Braces */}
          {OFFSHORE_BRACE_RECTS.map((rect, idx) => {
            const bx =
              DEFAULT_CANVAS_BOUNDS.waterLeft +
              rect.minXM * (DEFAULT_CANVAS_BOUNDS.waterRight - DEFAULT_CANVAS_BOUNDS.waterLeft);
            const bw =
              (rect.maxXM - rect.minXM) * (DEFAULT_CANVAS_BOUNDS.waterRight - DEFAULT_CANVAS_BOUNDS.waterLeft);
            const by = mapTargetY(rect.minDepthM);
            const bh = mapTargetY(rect.maxDepthM) - by;
            return (
              <g key={`brace-${idx}`}>
                <line
                  x1={bx}
                  y1={by - 18}
                  x2={LEG_SVG_X}
                  y2={by + bh * 0.5}
                  stroke="#64748B"
                  strokeWidth="12"
                  strokeLinecap="round"
                />
                <rect
                  x={bx}
                  y={by}
                  width={bw}
                  height={bh}
                  rx="4"
                  fill="#475569"
                  stroke="#94A3B8"
                  strokeWidth="1.5"
                />
                <text x={bx + 10} y={by + 12} fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#F1F5F9">
                  K-BRACE (obstacle)
                </text>
              </g>
            );
          })}

          {/* Scour trench dip around base */}
          <path
            d={`M ${LEG_SVG_X - 65} 492 Q ${LEG_SVG_X - 18} 516, ${LEG_SVG_X + 65} 492`}
            fill="#0F172A"
            stroke="#F43F5E"
            strokeWidth="1.4"
            strokeDasharray="4 3"
          />

          {/* Interactive Targets */}
          {OFFSHORE_SCENE_CONFIG.targets.map((target) => {
            const cy = mapTargetY(target.depthM);
            return (
              <SceneTargetMarker
                key={target.id}
                target={target}
                cx={LEG_SVG_X}
                cy={cy}
                labelDx={64}
                labelDy={-16}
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
    />
  );
}
