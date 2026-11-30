import { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import {
  LaserCalibrationResult,
  RovPhysicsPose,
  SceneConfig,
  SceneInspectableId,
  ScenePartDetails,
  SceneTarget,
} from '../../lib/sim/engineTypes';
import { evaluateTargetSeverity } from '../../lib/sim/engineMath';
import { SharedRovSprite } from './SharedRovSprite';

export interface SharedSceneCanvasProps {
  config: SceneConfig;
  pose: RovPhysicsPose;
  rovSvgPos: { x: number; y: number };
  laser: LaserCalibrationResult;
  tether: { path: string; midX: number; midY: number; tensionPct: number };
  acousticScore: number;
  isMoving: boolean;
  prefersReducedMotion: boolean;
  hoveredPartId: SceneInspectableId | null;
  pinnedPartId: SceneInspectableId | null;
  hoveredDetails: ScenePartDetails | null;
  onSelectPart: (id: SceneInspectableId | null) => void;
  onHoverPart: (id: SceneInspectableId | null) => void;
  viewBox?: string;
  hideWaterColumnChrome?: boolean;
  orientationMode?: 'side' | 'plan';
  laserTargetX?: number;
  coneEndX?: number;
  coneRangePx?: number;
  coneOpacity?: number;
  spotlightOn?: boolean;
  snagged?: boolean;
  altitudeGuardEnabled?: boolean;
  siltRisk?: boolean;
  shoreUnitPos?: { x: number; y: number };
  surfaceLabelX?: number;
  targetPositions?: Record<string, { x: number; y: number }>;
  customDepthChipLabel?: string;
  hideDefaultRov?: boolean;
  children?: ReactNode;
  overlayChildren?: ReactNode;
}

export function severityHexColor(severity: 'Minor' | 'Moderate' | 'Critical'): string {
  if (severity === 'Critical') return '#F43F5E';
  if (severity === 'Moderate') return '#F59E0B';
  return '#10B981';
}

export function SharedSceneCanvas({
  config,
  pose,
  rovSvgPos,
  laser,
  tether,
  acousticScore,
  isMoving,
  prefersReducedMotion,
  hoveredPartId,
  pinnedPartId,
  hoveredDetails,
  onSelectPart,
  onHoverPart,
  viewBox = '0 0 920 560',
  hideWaterColumnChrome = false,
  orientationMode = 'side',
  laserTargetX,
  coneEndX,
  coneRangePx,
  coneOpacity,
  spotlightOn = false,
  snagged = false,
  altitudeGuardEnabled = true,
  siltRisk = false,
  shoreUnitPos = { x: 108, y: 78 },
  surfaceLabelX = 904,
  targetPositions,
  customDepthChipLabel,
  hideDefaultRov = false,
  children,
  overlayChildren,
}: SharedSceneCanvasProps) {
  const waterLeft = 86;
  const surfaceY = 148;
  const floorY = 492;
  const depthSpanPx = floorY - surfaceY;
  const [minD, maxD] = config.depthRangeM;
  const depthRange = Math.max(0.1, maxD - minD);

  const isHighlighted = (id: SceneInspectableId) => hoveredPartId === id || pinnedPartId === id;

  const partProps = (id: SceneInspectableId, label: string) => ({
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': `Inspect ${label}`,
    'aria-pressed': pinnedPartId === id,
    'data-part-target': id,
    className: 'cursor-pointer focus:outline-none',
    onMouseEnter: () => onHoverPart(id),
    onMouseLeave: () => onHoverPart(null),
    onFocus: () => onHoverPart(id),
    onBlur: () => onHoverPart(null),
    onClick: (e: MouseEvent<SVGGElement>) => {
      e.stopPropagation();
      onSelectPart(pinnedPartId === id ? null : id);
    },
    onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        onSelectPart(id);
      }
    },
  });

  // Depth ruler major ticks (6 evenly spaced ticks)
  const majorTicks = Array.from({ length: 6 }, (_, idx) => {
    const frac = idx / 5;
    return {
      depth: minD + frac * depthRange,
      y: surfaceY + frac * depthSpanPx,
    };
  });

  // Compute safe tooltip position inside active viewBox
  const vbParts = viewBox.split(/\s+/).map(Number);
  const vbX = Number.isFinite(vbParts[0]) ? vbParts[0] : 0;
  const vbY = Number.isFinite(vbParts[1]) ? vbParts[1] : 0;
  const vbW = Number.isFinite(vbParts[2]) ? vbParts[2] : 920;
  const vbH = Number.isFinite(vbParts[3]) ? vbParts[3] : 560;
  const hudScale = Math.min(1, Math.max(0.38, vbW / 920));

  const getRawTooltipAnchor = (id: SceneInspectableId): { x: number; y: number } => {
    if (id === 'shore-unit') return { x: shoreUnitPos.x + 20, y: shoreUnitPos.y + 42 };
    if (id === 'tether') return { x: tether.midX - 40, y: tether.midY - 56 };
    if (id === 'camera') return { x: rovSvgPos.x + 42, y: rovSvgPos.y - 72 };
    if (id === 'lasers') return { x: (laserTargetX ?? rovSvgPos.x + 120) - 130, y: rovSvgPos.y - 72 };
    if (id === 'piezo') return { x: rovSvgPos.x - 80, y: rovSvgPos.y + 26 };
    if (id === 'altimeter') return { x: rovSvgPos.x - 135, y: rovSvgPos.y + 26 };
    if (id === 'pressure') return { x: rovSvgPos.x - 95, y: rovSvgPos.y - 76 };
    if (id === 'thrusters') return { x: rovSvgPos.x - 135, y: rovSvgPos.y - 80 };

    const code = id.replace('target-', '');
    const custom = targetPositions?.[code];
    if (custom) return { x: custom.x - 140, y: custom.y - 68 };
    const t = config.targets.find((item) => item.id === code || item.code === code);
    if (t) {
      const ty = surfaceY + ((t.depthM - minD) / depthRange) * depthSpanPx;
      const tx = waterLeft + t.xM * (840 - waterLeft);
      return { x: tx - 140, y: ty - 64 };
    }
    return { x: 320, y: 200 };
  };

  const tooltipAnchor = hoveredPartId
    ? (() => {
        const raw = getRawTooltipAnchor(hoveredPartId);
        return {
          x: Math.max(vbX + 12, Math.min(vbX + vbW - 284, raw.x)),
          y: Math.max(vbY + 54, Math.min(vbY + vbH - 72, raw.y)),
        };
      })()
    : null;

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-slate-700/80 bg-[#0B1220] shadow-lg">
      <svg
        viewBox={viewBox}
        className="block w-full h-auto select-none"
        role="img"
        aria-label={`Interactive simulation of ${config.sceneName}. ROV at ${pose.depthM.toFixed(2)} meters depth.`}
        data-testid={`scene-svg-${config.id}`}
        data-depth={pose.depthM.toFixed(2)}
        onClick={() => onSelectPart(null)}
      >
        <defs>
          <linearGradient id="sharedWaterGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.22" />
            <stop offset="50%" stopColor="#0369A1" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#09111E" stopOpacity="0.72" />
          </linearGradient>
          <linearGradient id="sharedConeGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#22D3EE" stopOpacity="0.06" />
          </linearGradient>
          <linearGradient id="sharedLightShaftGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.0" />
          </linearGradient>
          <clipPath id="sharedWaterClip">
            <rect x={waterLeft} y={surfaceY} width={920 - waterLeft} height={depthSpanPx} />
          </clipPath>
        </defs>

        {!hideWaterColumnChrome ? (
          <>
            {/* Top air / deck strip */}
            <rect x="0" y="0" width="920" height={surfaceY} fill="#0F172A" />

            {/* Left ruler margin */}
            <rect x="0" y={surfaceY} width={waterLeft} height={560 - surfaceY} fill="#0B1220" />

            {/* Water column */}
            <rect
              x={waterLeft}
              y={surfaceY}
              width={920 - waterLeft}
              height={depthSpanPx}
              fill="url(#sharedWaterGrad)"
            />

            {/* Subtle slow-moving underwater light shafts */}
            <g clipPath="url(#sharedWaterClip)" className="pointer-events-none">
              <polygon points="180,148 250,148 310,492 210,492" fill="url(#sharedLightShaftGrad)" />
              <polygon points="440,148 530,148 615,492 490,492" fill="url(#sharedLightShaftGrad)" />
              {!prefersReducedMotion && (
                <>
                  <circle cx="240" cy="260" r="1.6" fill="#BAE6FD" opacity="0.35">
                    <animate attributeName="cy" values="260;242;260" dur="6s" repeatCount="indefinite" />
                  </circle>
                  <circle cx="480" cy="340" r="1.4" fill="#BAE6FD" opacity="0.28">
                    <animate attributeName="cy" values="340;360;340" dur="7s" repeatCount="indefinite" />
                  </circle>
                  <circle cx="620" cy="220" r="1.8" fill="#BAE6FD" opacity="0.3">
                    <animate attributeName="cy" values="220;236;220" dur="5.5s" repeatCount="indefinite" />
                  </circle>
                </>
              )}
            </g>

            {/* Horizontal depth guide lines */}
            {majorTicks.map((tick, i) => (
              <line
                key={`guide-${i}`}
                x1={waterLeft}
                y1={tick.y}
                x2="920"
                y2={tick.y}
                stroke="rgba(103, 232, 249, 0.10)"
                strokeDasharray="4 6"
                strokeWidth="1"
              />
            ))}

            {/* Shore Deck */}
            <path
              d={`M 0 ${surfaceY - 14} L 236 ${surfaceY - 14} L 214 ${surfaceY + 4} L 0 ${surfaceY + 4} Z`}
              fill="#1E293B"
              stroke="#475569"
              strokeWidth="1.5"
            />
            <text x="14" y={surfaceY - 22} fontSize="11.5" fontWeight="600" fill="#CBD5E1">
              Shore Deck
            </text>

            {/* Surface Level Wave + Datum Line */}
            <g clipPath="url(#sharedWaterClip)">
              <path
                d={`M ${waterLeft} ${surfaceY + 3} Q ${waterLeft + 150} ${surfaceY - 3}, ${waterLeft + 310} ${surfaceY + 3} T 920 ${surfaceY + 3}`}
                fill="none"
                stroke="#22D3EE"
                strokeWidth="2.2"
              >
                {!prefersReducedMotion && (
                  <animateTransform
                    attributeName="transform"
                    type="translate"
                    values="0,0; -16,0; 0,0"
                    dur="4.5s"
                    repeatCount="indefinite"
                  />
                )}
              </path>
            </g>
            <line
              x1={waterLeft}
              y1={surfaceY}
              x2="920"
              y2={surfaceY}
              stroke="#22D3EE"
              strokeWidth="1.4"
              strokeDasharray="6 4"
            />
            <text x={surfaceLabelX} y={surfaceY - 10} textAnchor="end" fontSize="12" fontWeight="600" fill="#67E8F9">
              Surface Level (0.00 m datum)
            </text>

            {/* Seabed / Silt Base */}
            <path
              d={`M ${waterLeft} ${floorY} Q 250 ${floorY - 6}, 450 ${floorY + 3} T 920 ${floorY} L 920 560 L ${waterLeft} 560 Z`}
              fill="#292524"
              stroke="#57534E"
              strokeWidth="1.4"
            />
            {orientationMode === 'side' && altitudeGuardEnabled && (() => {
              const offsetPx = Math.min(44, Math.max(10, (0.35 / depthRange) * depthSpanPx));
              const guardY = floorY - offsetPx;
              return (
                <g className="pointer-events-none">
                  <line
                    x1={waterLeft}
                    y1={guardY}
                    x2="920"
                    y2={guardY}
                    stroke="rgba(34, 211, 238, 0.55)"
                    strokeWidth="1.2"
                    strokeDasharray="6 4"
                  />
                  <text
                    x={waterLeft + 14}
                    y={guardY - 5}
                    textAnchor="start"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight="700"
                    fill="#67E8F9"
                  >
                    GPIO18 Guard (0.35 m clr)
                  </text>
                </g>
              );
            })()}

            {/* Left Depth Scale Ruler */}
            <line x1={waterLeft} y1={surfaceY} x2={waterLeft} y2={floorY} stroke="#94A3B8" strokeWidth="1.8" />
            {majorTicks.map((tick, idx) => (
              <g key={`tick-${idx}`}>
                <line x1={waterLeft - 10} y1={tick.y} x2={waterLeft} y2={tick.y} stroke="#E2E8F0" strokeWidth="1.8" />
                <text
                  x={waterLeft - 14}
                  y={tick.y + 4}
                  textAnchor="end"
                  fontSize="11.5"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="600"
                  fill="#CBD5E1"
                >
                  {tick.depth.toFixed(1)} m
                </text>
              </g>
            ))}
          </>
        ) : (
          <rect x="0" y="0" width="920" height="560" fill="#0B1220" />
        )}

        {/* Domain-specific structures, hazards, targets */}
        {children}

        {/* Interactive Tether Cable */}
        {!hideWaterColumnChrome && (
          <g {...partProps('tether', 'Umbilical Tether Cable')}>
            {isHighlighted('tether') && (
              <path
                d={tether.path}
                fill="none"
                stroke="#22D3EE"
                strokeWidth="8"
                strokeOpacity="0.45"
                strokeLinecap="round"
              />
            )}
            <path
              d={tether.path}
              fill="none"
              stroke={snagged ? '#FB7185' : '#FBBF24'}
              strokeWidth={snagged ? '3.2' : '2.5'}
              strokeDasharray={snagged ? '6 4' : undefined}
              strokeLinecap="round"
            />
            <path d={tether.path} fill="none" stroke="transparent" strokeWidth="42" strokeLinecap="round" />
          </g>
        )}

        {/* Interactive Shore Unit (Laptop + ESP32) */}
        {!hideWaterColumnChrome && (
          <g
            transform={`translate(${shoreUnitPos.x}, ${shoreUnitPos.y})`}
            {...partProps('shore-unit', 'Shore Unit (Laptop and ESP32)')}
          >
            <rect x="-12" y="-12" width="210" height="54" rx="8" fill="transparent" />
            {isHighlighted('shore-unit') && (
              <rect
                x="-10"
                y="-9"
                width="206"
                height="50"
                rx="8"
                fill="none"
                stroke="#22D3EE"
                strokeWidth="2.2"
                strokeDasharray="5 3"
              />
            )}
            <rect x="0" y="0" width="40" height="26" rx="3" fill="#020617" stroke="#22D3EE" strokeWidth="1.3" />
            <rect x="4" y="4" width="32" height="17" rx="1.5" fill="rgba(34,211,238,0.18)" />
            <path d="M 8 15 L 15 11 L 22 15 L 30 8" fill="none" stroke="#22D3EE" strokeWidth="1.4" />
            <path d="M -4 27 L 44 27 L 48 33 L -8 33 Z" fill="#475569" />
            <rect x="54" y="6" width="28" height="24" rx="2.5" fill="#064E3B" stroke="#10B981" strokeWidth="1.3" />
            <rect x="61" y="11" width="12" height="11" rx="1" fill="#1E293B" stroke="#94A3B8" strokeWidth="0.8" />
            <circle cx="78" cy="11" r="2" fill="#FBBF24" />
            <text x="90" y="22" fontSize="11.5" fontWeight="600" fill="#F1F5F9">
              Laptop + ESP32
            </text>
          </g>
        )}

        {/* Shared Animated ROV Sprite */}
        {!hideDefaultRov && (
          <SharedRovSprite
            x={rovSvgPos.x}
            y={rovSvgPos.y}
            headingDeg={pose.headingDeg}
            orientationMode={orientationMode}
            laser={laser}
            laserTargetX={laserTargetX}
            coneEndX={coneEndX}
            coneRangePx={coneRangePx}
            coneOpacity={coneOpacity}
            spotlightOn={spotlightOn}
            acousticScore={acousticScore}
            isMoving={isMoving}
            prefersReducedMotion={prefersReducedMotion}
            altitudeGuardEnabled={altitudeGuardEnabled}
            siltRisk={siltRisk}
            hoveredPartId={hoveredPartId}
            pinnedPartId={pinnedPartId}
            onSelectPart={onSelectPart}
            onHoverPart={onHoverPart}
          />
        )}

        {overlayChildren}

        {/* Bottom-left live SIMULATED depth & altitude chip */}
        <g
          transform={`translate(${vbX + 98 * hudScale}, ${vbY + vbH - 42 * hudScale}) scale(${hudScale})`}
          className="pointer-events-none"
        >
          <rect
            x="0"
            y="0"
            width="380"
            height="28"
            rx="5"
            fill="rgba(2, 6, 23, 0.9)"
            stroke="#334155"
            strokeWidth="1"
          />
          <text
            x="11"
            y="18.5"
            fontSize="11"
            fontFamily="JetBrains Mono, monospace"
            fontWeight="700"
            fill="#67E8F9"
          >
            {customDepthChipLabel
              ? orientationMode === 'side' && !customDepthChipLabel.includes('ALT')
                ? `${customDepthChipLabel} · ALT ${pose.altitudeM.toFixed(2)} m`
                : customDepthChipLabel
              : `DEPTH: ${pose.depthM.toFixed(2)} m · ALT: ${pose.altitudeM.toFixed(2)} m (SIM)`}
          </text>
        </g>

        {/* Non-blocking SVG hover tooltip */}
        {hoveredPartId && hoveredDetails && tooltipAnchor && (
          <g transform={`translate(${tooltipAnchor.x}, ${tooltipAnchor.y}) scale(${hudScale})`} className="pointer-events-none">
            <rect
              x="0"
              y="0"
              width="270"
              height="62"
              rx="6"
              fill="rgba(2, 6, 23, 0.96)"
              stroke="#22D3EE"
              strokeWidth="1.4"
            />
            <text x="10" y="18" fontSize="11" fontWeight="700" fill="#F8FAFC">
              {hoveredDetails.name.slice(0, 36)}
            </text>
            <text x="10" y="34" fontSize="10" fill="#CBD5E1">
              {hoveredDetails.whatItIs.slice(0, 44)}
            </text>
            <text
              x="10"
              y="50"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
              fill="#67E8F9"
            >
              {hoveredDetails.readings[0]?.value ?? hoveredDetails.status} · Tap/Enter to pin (SIM)
            </text>
          </g>
        )}

        {/* Permanent Top Amber SIMULATION Banner */}
        <g
          transform={`translate(${vbX + 14 * hudScale}, ${vbY + 12 * hudScale}) scale(${hudScale})`}
          className="pointer-events-none"
        >
          <rect
            x="0"
            y="0"
            width="478"
            height="30"
            rx="6"
            fill="#451A03"
            stroke="#F59E0B"
            strokeWidth="1.4"
          />
          <text
            x="12"
            y="19.5"
            fontSize="11.5"
            fontFamily="JetBrains Mono, monospace"
            fontWeight="700"
            fill="#FDE68A"
          >
            SIMULATION — {config.siteBannerName}, not real measurements
          </text>
        </g>

        {/* Optional Concept Scale Pill (e.g. Offshore 0–30 m) */}
        {config.conceptScaleBadge && (
          <g
            transform={`translate(${vbX + 504 * hudScale}, ${vbY + 12 * hudScale}) scale(${hudScale})`}
            className="pointer-events-none"
          >
            <rect
              x="0"
              y="0"
              width="284"
              height="30"
              rx="6"
              fill="#1E1B4B"
              stroke="#818CF8"
              strokeWidth="1.2"
            />
            <text
              x="12"
              y="19.5"
              fontSize="11"
              fontFamily="JetBrains Mono, monospace"
              fontWeight="700"
              fill="#C7D2FE"
            >
              {config.conceptScaleBadge}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}

export interface TargetPinProps {
  target: SceneTarget;
  cx: number;
  cy: number;
  labelDx?: number;
  labelDy?: number;
  align?: 'start' | 'end';
  hoveredPartId: SceneInspectableId | null;
  pinnedPartId: SceneInspectableId | null;
  isAligned?: boolean;
  prefersReducedMotion: boolean;
  onSelectPart: (id: SceneInspectableId | null) => void;
  onHoverPart: (id: SceneInspectableId | null) => void;
  customSubline?: string;
}

export function SceneTargetMarker({
  target,
  cx,
  cy,
  labelDx = 16,
  labelDy = -12,
  align = 'start',
  hoveredPartId,
  pinnedPartId,
  isAligned = false,
  prefersReducedMotion,
  onSelectPart,
  onHoverPart,
  customSubline,
}: TargetPinProps) {
  const partId = `target-${target.id}` as SceneInspectableId;
  const severity = evaluateTargetSeverity(target, { minorMaxMm: 0.3, moderateMaxMm: 1.0 });
  const color = severityHexColor(severity);
  const highlighted = hoveredPartId === partId || pinnedPartId === partId;
  const boxX = align === 'end' ? cx - labelDx - 146 : cx + labelDx;
  const boxY = cy + labelDy;

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`Inspect ${target.code} ${target.label}, ${severity}`}
      aria-pressed={pinnedPartId === partId}
      data-part-target={partId}
      className="cursor-pointer focus:outline-none"
      onMouseEnter={() => onHoverPart(partId)}
      onMouseLeave={() => onHoverPart(null)}
      onFocus={() => onHoverPart(partId)}
      onBlur={() => onHoverPart(null)}
      onClick={(e) => {
        e.stopPropagation();
        onSelectPart(pinnedPartId === partId ? null : partId);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onSelectPart(partId);
        }
      }}
    >
      {/* 44px+ hit box */}
      <circle cx={cx} cy={cy} r="22" fill="transparent" />
      <rect x={boxX - 4} y={boxY - 4} width="154" height="40" fill="transparent" />

      {/* Leak wave arcs */}
      {target.hasLeak && (
        <g className="pointer-events-none">
          {[14, 24].map((r, idx) => (
            <circle
              key={`leak-${r}`}
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke="#38BDF8"
              strokeWidth="1.4"
              strokeDasharray="4 3"
              strokeOpacity={0.75 - idx * 0.25}
            >
              {!prefersReducedMotion && (
                <animate
                  attributeName="stroke-opacity"
                  values="0.85;0.2;0.85"
                  dur={`${1.3 + idx * 0.4}s`}
                  repeatCount="indefinite"
                />
              )}
            </circle>
          ))}
        </g>
      )}

      {/* Highlight / Alignment ring */}
      {(highlighted || isAligned) && (
        <circle
          cx={cx}
          cy={cy}
          r="15"
          fill={isAligned ? 'rgba(34,211,238,0.14)' : 'none'}
          stroke="#22D3EE"
          strokeWidth={highlighted ? '2.2' : '1.4'}
          strokeDasharray={highlighted ? '4 3' : undefined}
        />
      )}

      {/* Jagged crack glyph or target ring */}
      {target.targetClass === 'Crack' ? (
        <path
          d={`M ${cx - 8} ${cy} L ${cx - 2} ${cy - 4} L ${cx + 3} ${cy + 4} L ${cx + 9} ${cy - 2}`}
          fill="none"
          stroke={color}
          strokeWidth="2.8"
          strokeLinecap="round"
        />
      ) : (
        <circle cx={cx} cy={cy} r="6.5" fill={color} stroke="#020617" strokeWidth="1.5" />
      )}

      {/* Compact Callout Label */}
      <rect
        x={boxX}
        y={boxY}
        width="156"
        height="32"
        rx="4"
        fill="rgba(2, 6, 23, 0.92)"
        stroke={highlighted ? '#22D3EE' : color}
        strokeWidth="1.1"
      />
      <text
        x={boxX + 7}
        y={boxY + 13}
        fontSize="10"
        fontFamily="JetBrains Mono, monospace"
        fontWeight="700"
        fill="#F8FAFC"
      >
        {(target.sizeMm !== undefined ? `${target.code} · ${target.sizeMm.toFixed(2)} mm` : `${target.code} · ${target.targetClass}`).slice(0, 22)}
      </text>
      <text x={boxX + 7} y={boxY + 26} fontSize="9.5" fontWeight="700" fill={color}>
        {(customSubline ?? `${severity}${target.hasLeak ? ' · Leak' : ''}`).slice(0, 24)}
      </text>
    </g>
  );
}
