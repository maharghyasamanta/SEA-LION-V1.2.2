import { KeyboardEvent, MouseEvent } from 'react';
import { motion } from 'motion/react';
import { LaserCalibrationResult, SceneInspectableId } from '../../lib/sim/engineTypes';

export interface SharedRovSpriteProps {
  x: number;
  y: number;
  headingDeg?: number;
  orientationMode?: 'side' | 'plan';
  laser: LaserCalibrationResult;
  laserTargetX?: number;
  coneEndX?: number;
  coneRangePx?: number;
  coneOpacity?: number;
  spotlightOn?: boolean;
  acousticScore: number;
  isMoving: boolean;
  prefersReducedMotion: boolean;
  altitudeGuardEnabled?: boolean;
  siltRisk?: boolean;
  hoveredPartId: SceneInspectableId | null;
  pinnedPartId: SceneInspectableId | null;
  onSelectPart: (id: SceneInspectableId | null) => void;
  onHoverPart: (id: SceneInspectableId | null) => void;
}

export function SharedRovSprite({
  x,
  y,
  headingDeg = 0,
  orientationMode = 'side',
  laser,
  laserTargetX,
  coneEndX,
  coneRangePx = 180,
  coneOpacity = 1,
  spotlightOn = false,
  acousticScore,
  isMoving,
  prefersReducedMotion,
  altitudeGuardEnabled = true,
  siltRisk = false,
  hoveredPartId,
  pinnedPartId,
  onSelectPart,
  onHoverPart,
}: SharedRovSpriteProps) {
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

  const targetX = laserTargetX ?? Math.min(840, x + coneRangePx);
  const coneReachX = coneEndX ?? Math.min(targetX, x + 34 + coneRangePx);
  const distToConeEnd = Math.max(26, coneReachX - (x + 34));
  const coneHalfH = Math.min(78, Math.max(24, distToConeEnd * 0.25));
  const dotHalfGap = 11;

  if (orientationMode === 'plan') {
    return (
      <g transform={`translate(${x}, ${y}) rotate(${headingDeg})`}>
        {/* Plan-view forward optical / sonar swath */}
        <polygon
          points={`22,0 ${coneRangePx},-${coneRangePx * 0.42} ${coneRangePx},${coneRangePx * 0.42}`}
          fill="url(#sharedConeGrad)"
          opacity={coneOpacity}
          stroke={isHighlighted('camera') ? '#22D3EE' : 'rgba(34, 211, 238, 0.35)'}
          strokeWidth={isHighlighted('camera') ? '2' : '1'}
          {...partProps('camera', 'Camera and Sonar Swath')}
        />
        {/* Plan-view PVC top rails */}
        <rect x="-24" y="-14" width="44" height="5" rx="2" fill="#E2E8F0" stroke="#475569" strokeWidth="1.2" />
        <rect x="-24" y="9" width="44" height="5" rx="2" fill="#E2E8F0" stroke="#475569" strokeWidth="1.2" />
        <rect x="-18" y="-13" width="5" height="26" rx="1.5" fill="#CBD5E1" stroke="#475569" strokeWidth="1" />
        <rect x="12" y="-13" width="5" height="26" rx="1.5" fill="#CBD5E1" stroke="#475569" strokeWidth="1" />
        {/* Port & Starboard horizontal thrusters */}
        <g {...partProps('thrusters', 'Three Propulsion Thrusters')}>
          <rect x="-32" y="-13" width="11" height="7" rx="2" className="fill-cyan-600 stroke-slate-950" strokeWidth="1" />
          <rect x="-32" y="6" width="11" height="7" rx="2" className="fill-cyan-600 stroke-slate-950" strokeWidth="1" />
          <circle cx="-3" cy="0" r="6" className="fill-slate-800 stroke-cyan-300" strokeWidth="1" />
          <rect x="-36" y="-16" width="42" height="32" fill="transparent" />
        </g>
        {/* Downward sonar altimeter sensor port (clickable in plan view) */}
        <g {...partProps('altimeter', 'Downward Underwater Sonar Altimeter')}>
          <rect
            x="-16"
            y="-10"
            width="9"
            height="6"
            rx="1.5"
            fill={siltRisk ? '#E11D48' : '#0891B2'}
            stroke="#0F172A"
            strokeWidth="1"
          />
          {isHighlighted('altimeter') && (
            <circle cx="-11.5" cy="-7" r="10" fill="none" stroke="#22D3EE" strokeWidth="2" strokeDasharray="3 2" />
          )}
          <rect x="-20" y="-14" width="18" height="14" fill="transparent" />
        </g>
        {/* Front camera + heading chevron */}
        <rect x="16" y="-5" width="12" height="10" rx="2" className="fill-slate-800 stroke-cyan-300" strokeWidth="1.2" />
        <polygon points="30,0 24,-4 24,4" fill="#22D3EE" />
      </g>
    );
  }

  return (
    <motion.g
      animate={prefersReducedMotion ? undefined : { y: [-2.2, 2.2, -2.2] }}
      transition={prefersReducedMotion ? undefined : { duration: 2.9, repeat: Infinity, ease: 'easeInOut' }}
    >
      {/* 1. Camera View-Cone + Optional Worklight */}
      <g {...partProps('camera', 'Epoxy-Sealed USB Endoscope Camera and View-Cone')}>
        {spotlightOn && (
          <polygon
            points={`${x + 30},${y - 4} ${coneReachX},${y - coneHalfH * 1.15} ${coneReachX},${y + coneHalfH * 1.15}`}
            fill="rgba(254, 240, 138, 0.14)"
            opacity={coneOpacity}
          />
        )}
        <polygon
          points={`${x + 34},${y} ${coneReachX},${y - coneHalfH} ${coneReachX},${y + coneHalfH}`}
          fill="url(#sharedConeGrad)"
          opacity={coneOpacity}
          stroke={isHighlighted('camera') ? '#22D3EE' : 'rgba(34, 211, 238, 0.4)'}
          strokeWidth={isHighlighted('camera') ? '2.2' : '1'}
          strokeDasharray={isHighlighted('camera') ? '6 3' : undefined}
        />
        <rect
          x={x + 20}
          y={y - 5.5}
          width="14"
          height="11"
          rx="2.5"
          className="fill-slate-800 stroke-cyan-300"
          strokeWidth="1.4"
        />
        <circle cx={x + 33} cy={y} r="3" fill={spotlightOn ? '#FEF08A' : '#0EA5E9'} stroke="#E0F2FE" strokeWidth="1" />
        {isHighlighted('camera') && (
          <circle cx={x + 28} cy={y} r="18" fill="none" stroke="#22D3EE" strokeWidth="2.2" strokeDasharray="4 3" />
        )}
        <circle cx={x + 28} cy={y} r="18" fill="transparent" />
      </g>

      {/* 2. Twin 50 mm Calibration Lasers (show wall dots & 50 mm callout ONLY when laser.onSurface is true) */}
      <g className="pointer-events-none">
        <line
          x1={x + 25}
          y1={y - 12}
          x2={laser.onSurface ? targetX : Math.min(890, x + 150)}
          y2={y - dotHalfGap}
          stroke="#22C55E"
          strokeWidth={isHighlighted('lasers') ? '2' : '1.3'}
          strokeOpacity={laser.onSurface ? 0.9 : 0.45}
          strokeDasharray="5 3"
        />
        <line
          x1={x + 25}
          y1={y - 8}
          x2={laser.onSurface ? targetX : Math.min(890, x + 150)}
          y2={y + dotHalfGap}
          stroke="#22C55E"
          strokeWidth={isHighlighted('lasers') ? '2' : '1.3'}
          strokeOpacity={laser.onSurface ? 0.9 : 0.45}
          strokeDasharray="5 3"
        />
      </g>

      {/* Laser Pen Barrel Pod */}
      <g {...partProps('lasers', 'Twin 50 mm Calibration Lasers')}>
        <rect x={x + 8} y={y - 26} width="22" height="14" rx="4" fill="transparent" />
        <rect x={x + 9} y={y - 20} width="16" height="7" rx="2" className="fill-slate-700 stroke-slate-400" strokeWidth="1" />
        <circle cx={x + 25} cy={y - 16.5} r="2.2" fill="#4ADE80" />

        {laser.onSurface && (
          <>
            <rect x={targetX - 54} y={y - 22} width="60" height="44" rx="6" fill="transparent" />
            {isHighlighted('lasers') && (
              <circle cx={targetX} cy={y} r="24" fill="none" stroke="#22D3EE" strokeWidth="2" strokeDasharray="4 3" />
            )}
            <circle cx={targetX} cy={y - dotHalfGap} r="4.5" fill="#4ADE80" stroke="#052E16" strokeWidth="1" />
            <circle cx={targetX} cy={y + dotHalfGap} r="4.5" fill="#4ADE80" stroke="#052E16" strokeWidth="1" />
            <path
              d={`M ${targetX - 10} ${y - dotHalfGap} L ${targetX - 15} ${y - dotHalfGap} L ${targetX - 15} ${y + dotHalfGap} L ${targetX - 10} ${y + dotHalfGap}`}
              fill="none"
              stroke="#4ADE80"
              strokeWidth="1.3"
            />
            <text
              x={targetX - 20}
              y={y + 4}
              textAnchor="end"
              fontSize="11"
              fontFamily="JetBrains Mono, monospace"
              fontWeight="700"
              fill="#6EE7B7"
            >
              50 mm
            </text>
          </>
        )}
      </g>

      {/* 3. Free-Flooding Open 1/2" PVC Frame + Bottom Skids + Sensors + Upper-Rail T3 */}
      <g transform={`translate(${x}, ${y})`}>
        <rect x="-30" y="-13" width="52" height="5" rx="2" fill="#E2E8F0" stroke="#475569" strokeWidth="1.2" />
        <rect x="-32" y="10" width="56" height="5" rx="2" fill="#E2E8F0" stroke="#475569" strokeWidth="1.2" />
        <rect x="-34" y="15.5" width="60" height="3.2" rx="1.5" fill="#94A3B8" stroke="#334155" strokeWidth="1" />
        <rect x="-26" y="-14" width="5" height="30" rx="1.5" fill="#CBD5E1" stroke="#475569" strokeWidth="1.1" />
        <rect x="15" y="-14" width="5" height="30" rx="1.5" fill="#CBD5E1" stroke="#475569" strokeWidth="1.1" />
        <rect x="-3" y="-16" width="6" height="4" rx="1" fill="#CBD5E1" stroke="#475569" strokeWidth="0.9" />
        {/* Drain holes */}
        <circle cx="-14" cy="12.5" r="1.4" fill="#0F172A" />
        <circle cx="0" cy="12.5" r="1.4" fill="#0F172A" />
        <circle cx="11" cy="12.5" r="1.4" fill="#0F172A" />

        <text
          x="-5"
          y="2.5"
          textAnchor="middle"
          fontSize="7.5"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
          fill="#E2E8F0"
        >
          SEA LION PVC
        </text>

        {/* Thruster exhaust bubbles */}
        {isMoving && !prefersReducedMotion && (
          <g opacity="0.7" className="pointer-events-none">
            <circle cx="-46" cy="-4" r="2.8" fill="#BAE6FD">
              <animate attributeName="cx" values="-44;-64" dur="0.65s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.85;0" dur="0.65s" repeatCount="indefinite" />
            </circle>
            <circle cx="-46" cy="5" r="2.2" fill="#BAE6FD">
              <animate attributeName="cx" values="-44;-58" dur="0.52s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.75;0" dur="0.52s" repeatCount="indefinite" />
            </circle>
          </g>
        )}

        {/* 3 Thrusters (2 Horizontal + High-Mounted Upper-Rail T3 Vertical) */}
        <g {...partProps('thrusters', 'Three Propulsion Thrusters (Upper-Rail T3 Vertical and 2 Horizontal)')}>
          <rect x="-42" y="-10" width="12" height="8" rx="2" className="fill-cyan-600 stroke-slate-950" strokeWidth="1.1" />
          <rect x="-42" y="2" width="12" height="8" rx="2" className="fill-cyan-600 stroke-slate-950" strokeWidth="1.1" />
          <rect x="-6" y="-25" width="12" height="11" rx="2" className="fill-slate-800 stroke-cyan-300" strokeWidth="1.1" />
          {isMoving && !prefersReducedMotion && (
            <g className="pointer-events-none" stroke="#67E8F9" strokeWidth="1.2">
              <line x1="-40" y1="-6" x2="-34" y2="-6">
                <animate attributeName="opacity" values="1;0.2;1" dur="0.2s" repeatCount="indefinite" />
              </line>
              <line x1="-40" y1="6" x2="-34" y2="6">
                <animate attributeName="opacity" values="0.2;1;0.2" dur="0.2s" repeatCount="indefinite" />
              </line>
            </g>
          )}
          {isHighlighted('thrusters') && (
            <>
              <rect x="-45" y="-13" width="18" height="26" rx="5" fill="none" stroke="#22D3EE" strokeWidth="2" strokeDasharray="4 3" />
              <rect x="-9" y="-28" width="18" height="16" rx="4" fill="none" stroke="#22D3EE" strokeWidth="2" strokeDasharray="4 3" />
            </>
          )}
          <rect x="-46" y="-13" width="18" height="26" rx="5" fill="transparent" />
          <rect x="-9" y="-28" width="18" height="17" rx="4" fill="transparent" />
        </g>

        {/* Pressure Sensor (GPIO35) */}
        <g {...partProps('pressure', 'Pressure and Depth Sensor (GPIO35)')}>
          <rect x="-26" y="-20" width="11" height="7" rx="2" className="fill-cyan-500 stroke-slate-900" strokeWidth="1" />
          {isHighlighted('pressure') && (
            <circle cx="-20.5" cy="-16.5" r="11" fill="none" stroke="#22D3EE" strokeWidth="2.2" strokeDasharray="4 3" />
          )}
          <rect x="-30" y="-26" width="19" height="16" rx="4" fill="transparent" />
        </g>

        {/* Downward Underwater Sonar Altimeter */}
        <g {...partProps('altimeter', 'Downward Underwater Sonar Altimeter')}>
          <polygon
            points="-14,21 -28,46 0,46"
            fill={
              siltRisk
                ? 'rgba(244, 63, 94, 0.28)'
                : altitudeGuardEnabled
                  ? 'rgba(34, 211, 238, 0.22)'
                  : 'rgba(148, 163, 184, 0.16)'
            }
            className="pointer-events-none"
          />
          <rect
            x="-20"
            y="16"
            width="12"
            height="6"
            rx="1.8"
            fill={siltRisk ? '#E11D48' : '#0891B2'}
            stroke="#0F172A"
            strokeWidth="1"
          />
          {isHighlighted('altimeter') && (
            <circle cx="-14" cy="19" r="13" fill="none" stroke="#22D3EE" strokeWidth="2.2" strokeDasharray="4 3" />
          )}
          <rect x="-27" y="13" width="26" height="24" rx="5" fill="transparent" />
        </g>

        {/* Piezo Hydrophone (ADC1) */}
        <g {...partProps('piezo', 'Piezo Hydrophone Sensor')}>
          <circle
            cx="12"
            cy="19.5"
            r="4.2"
            fill={acousticScore >= 55 ? '#F43F5E' : '#38BDF8'}
            stroke="#0F172A"
            strokeWidth="1.2"
          />
          {isHighlighted('piezo') && (
            <circle cx="12" cy="19.5" r="13" fill="none" stroke="#22D3EE" strokeWidth="2.2" strokeDasharray="4 3" />
          )}
          <rect x="2" y="13" width="22" height="22" rx="5" fill="transparent" />
        </g>
      </g>
    </motion.g>
  );
}
