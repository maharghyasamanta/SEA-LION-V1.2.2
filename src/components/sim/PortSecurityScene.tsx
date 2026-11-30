import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Droplets, FileText } from 'lucide-react';
import { computeTurbidityRangeM, getHullSectionForX } from '../../lib/sim/domainHelpers';
import { PORT_SCENE_CONFIG } from '../../lib/sim/sceneConfigs';
import { SharedSceneCanvas, SceneTargetMarker } from './SharedSceneCanvas';
import { SharedSimLayout } from './SharedSimLayout';
import { DEFAULT_CANVAS_BOUNDS, useSimulationEngine } from './useSimulationEngine';

const SECTIONS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
const QUAY_SVG_X = 770;
const HULL_BOTTOM_SVG_Y = 216;

export function PortSecurityScene() {
  const [turbidityPct, setTurbidityPct] = useState(25);
  const [checkedSections, setCheckedSections] = useState<Record<string, string>>({ A: '00:02 (SIM)' });
  const [reportGenerated, setReportGenerated] = useState(false);

  const visibleRangeM = computeTurbidityRangeM(turbidityPct);

  const surfaceHitCheck = useMemo(
    () => (pose: { xM: number; depthM: number }) => {
      const nearHull = pose.xM >= 0.2 && pose.xM <= 0.7 && pose.depthM <= 2.65;
      const nearQuay = pose.xM >= 0.72;
      const standoffM = nearHull
        ? Math.max(0.08, Math.abs(pose.depthM - 2.1))
        : Math.max(0.08, 0.84 - pose.xM);
      return {
        hit: (nearHull || nearQuay) && standoffM <= visibleRangeM,
        standoffM,
      };
    },
    [visibleRangeM],
  );

  const engine = useSimulationEngine({
    config: PORT_SCENE_CONFIG,
    surfaceXM: 0.84,
    surfaceHitCheck,
    // Gentle stern prop-wash current near sections E-F
    currentPushX: 0,
  });

  // Record Hull Sections A-F visited timestamps
  useEffect(() => {
    if (engine.pose.depthM <= 3.6) {
      const sec = getHullSectionForX(engine.pose.xM);
      setCheckedSections((prev) => {
        if (prev[sec]) return prev;
        const t = Math.round(engine.timeSec);
        const stamp = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')} (SIM)`;
        return { ...prev, [sec]: stamp };
      });
    }
  }, [engine.pose.depthM, engine.pose.xM, engine.timeSec]);

  const inHullShadow = engine.pose.xM >= 0.2 && engine.pose.xM <= 0.72 && engine.pose.depthM <= 3.4;

  const mapY = (d: number) =>
    DEFAULT_CANVAS_BOUNDS.surfaceY + (d / 8) * (DEFAULT_CANVAS_BOUNDS.floorY - DEFAULT_CANVAS_BOUNDS.surfaceY);
  const mapX = (xM: number) =>
    DEFAULT_CANVAS_BOUNDS.waterLeft + xM * (DEFAULT_CANVAS_BOUNDS.waterRight - DEFAULT_CANVAS_BOUNDS.waterLeft);

  const targetPositions = useMemo(
    () =>
      Object.fromEntries(
        PORT_SCENE_CONFIG.targets.map((t) => [t.code, { x: mapX(t.xM), y: mapY(t.depthM) }]),
      ),
    [],
  );

  const anomalies = PORT_SCENE_CONFIG.targets.filter((t) => t.targetClass !== 'Fouling' && t.targetClass !== 'Debris');
  const foulingCount = PORT_SCENE_CONFIG.targets.length - anomalies.length;

  return (
    <SharedSimLayout
      config={PORT_SCENE_CONFIG}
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
              <Droplets className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
              Water Turbidity (SIM)
            </span>
            <span className="font-mono font-bold">
              {turbidityPct}% ({visibleRangeM} m cone)
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={turbidityPct}
            onChange={(e) => setTurbidityPct(Number(e.target.value))}
            aria-label="Port water turbidity percentage"
            className="w-full accent-amber-500 cursor-pointer"
          />
          <button
            type="button"
            onClick={() => setReportGenerated((v) => !v)}
            className="w-full min-h-[44px] rounded-lg bg-sky-700 dark:bg-cyan-500 text-white dark:text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer hover:opacity-95"
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            Generate screening report (SIM)
          </button>
        </div>
      }
      extraCardSlot={
        reportGenerated ? (
          <section
            aria-label="Security Officer Screening Report Hand-off"
            data-testid="port-security-report-card"
            className="rounded-xl border-2 border-amber-500/70 bg-amber-500/10 p-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-950 dark:text-amber-200">
                Screening Report (SIM) → Security Officer
              </h3>
            </div>
            <p className="text-xs text-slate-800 dark:text-slate-200">
              Hull Sections Checked: {Object.keys(checkedSections).length}/6 · Flagged Anomalies: {anomalies.length} · Fouling (No Action): {foulingCount}
            </p>
            <ul className="space-y-1 text-xs text-slate-800 dark:text-slate-200">
              {anomalies.map((a) => (
                <li key={a.id} className="font-mono">
                  • {a.code}: Anomaly — flag for human security review
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-amber-900 dark:text-amber-300">
              Visual screening only — never asserts an object is dangerous. Escalate anomalies to certified Security Officer.
            </p>
          </section>
        ) : null
      }
      canvasSlot={
        <SharedSceneCanvas
          config={PORT_SCENE_CONFIG}
          pose={engine.pose}
          rovSvgPos={engine.rovSvgPos}
          laser={engine.laser}
          surfaceLabelX={QUAY_SVG_X - 18}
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
          coneRangePx={Math.round(45 + visibleRangeM * 30)}
          coneOpacity={Math.max(0.22, 1 - turbidityPct * 0.0068)}
          spotlightOn={inHullShadow}
          targetPositions={targetPositions}
          customDepthChipLabel={`DEPTH: ${engine.pose.depthM.toFixed(2)} m · ${inHullShadow ? 'LIGHTS ON' : 'CLEAR'} (SIM)`}
        >
          {/* Vessel Hull Profile at Surface (Sections A-F) */}
          <path
            d={`M 230 92 L 690 92 L 675 ${HULL_BOTTOM_SVG_Y} L 260 ${HULL_BOTTOM_SVG_Y} Z`}
            fill="#1E293B"
            stroke="#64748B"
            strokeWidth="2"
          />
          <rect x="258" y={HULL_BOTTOM_SVG_Y} width="418" height="46" fill="rgba(2, 6, 23, 0.52)" />
          {SECTIONS.map((sec, idx) => {
            const sx = 266 + idx * 66;
            const visited = Boolean(checkedSections[sec]);
            return (
              <g key={sec}>
                <line x1={sx} y1="148" x2={sx} y2={HULL_BOTTOM_SVG_Y} stroke="rgba(148,163,184,0.3)" strokeDasharray="3 3" />
                <text
                  x={sx + 28}
                  y="198"
                  textAnchor="middle"
                  fontSize="11"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="700"
                  fill={visited ? '#34D399' : '#CBD5E1'}
                >
                  SEC {sec}
                </text>
              </g>
            );
          })}

          {/* Stern Prop-Wash Turbulence */}
          <g className="pointer-events-none" opacity="0.6">
            <text x="650" y="254" fontSize="10" fontFamily="JetBrains Mono, monospace" fill="#38BDF8">
              Prop-wash current →
            </text>
          </g>

          {/* Concrete Berth Pile Row (Tether snag zone) */}
          <rect x="462" y="148" width="22" height="344" fill="#475569" stroke="#94A3B8" strokeWidth="1.2" opacity="0.7" />
          <text x="473" y="344" textAnchor="middle" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#FDE68A" transform="rotate(-90 473 344)">
            BERTH PILE (SNAG RISK)
          </text>

          {/* Quay Wall (Right) */}
          <rect x={QUAY_SVG_X} y="74" width="150" height="422" fill="#334155" stroke="#64748B" strokeWidth="1.8" />
          <text x={QUAY_SVG_X + 16} y="106" fontSize="13" fontWeight="700" fill="#F8FAFC">
            Quay Wall
          </text>

          {/* Turbidity Silt Fog Overlay */}
          {turbidityPct > 5 && (
            <rect
              x="86"
              y="148"
              width="834"
              height="344"
              fill="#78716C"
              opacity={(turbidityPct / 100) * 0.36}
              className="pointer-events-none"
            />
          )}

          {/* Port Security Targets */}
          {PORT_SCENE_CONFIG.targets.map((target) => {
            const cx = mapX(target.xM);
            const cy = mapY(target.depthM);
            const isQuay = target.code === 'QS-07';
            const dyMap: Record<string, number> = {
              'FG-04': -48,
              'AN-01': 16,
              'FG-05': -48,
              'AN-02': 56,
              'AN-03': 16,
              'PD-06': -44,
              'QS-07': -16,
            };
            const dxMap: Record<string, number> = {
              'FG-04': -82,
              'AN-01': -30,
              'FG-05': -54,
              'AN-02': -60,
              'AN-03': 12,
              'PD-06': -78,
              'QS-07': 12,
            };
            return (
              <SceneTargetMarker
                key={target.id}
                target={target}
                cx={isQuay ? QUAY_SVG_X : cx}
                cy={cy}
                labelDx={dxMap[target.code] ?? -72}
                labelDy={dyMap[target.code] ?? -18}
                align={isQuay ? 'end' : 'start'}
                hoveredPartId={engine.hoveredPartId}
                pinnedPartId={engine.pinnedPartId}
                prefersReducedMotion={engine.prefersReducedMotion}
                onSelectPart={engine.setPinnedPartId}
                onHoverPart={engine.setHoveredPartId}
                customSubline={
                  target.targetClass === 'Anomaly' || target.code === 'QS-07'
                    ? 'Anomaly · Review'
                    : 'Fouling · No action'
                }
              />
            );
          })}
        </SharedSceneCanvas>
      }
      belowCanvasSlot={
        <section
          aria-label="Hull Underside Sections A to F Checklist"
          className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-950 dark:text-slate-50">
              <ClipboardCheck className="h-4 w-4 text-cyan-500" aria-hidden="true" />
              Hull Sections A–F Screening Checklist (SIM)
            </h2>
            <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
              {Object.keys(checkedSections).length}/6 screened
            </span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {SECTIONS.map((sec) => {
              const stamp = checkedSections[sec];
              return (
                <div
                  key={sec}
                  className={`rounded-lg border px-2.5 py-2 text-center ${
                    stamp
                      ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                      : 'border-slate-300 dark:border-slate-800 bg-white dark:bg-[#070B12] text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="flex items-center justify-center gap-1 font-mono text-xs font-bold">
                    {stamp && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
                    Section {sec}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px]">
                    {stamp ?? 'Pending'}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      }
    />
  );
}
