import { MouseEvent, useRef } from 'react';
import { Crosshair, RotateCcw, Undo2 } from 'lucide-react';

interface CrackTraceEditorProps {
  imageSrc: string;
  alt: string;
  points: [number, number][];
  onChange: (next: [number, number][]) => void;
  disabled?: boolean;
}

export function CrackTraceEditor({
  imageSrc,
  alt,
  points,
  onChange,
  disabled = false,
}: CrackTraceEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (disabled || points.length >= 64) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, Number(((e.clientX - rect.left) / rect.width).toFixed(4))));
    const ny = Math.max(0, Math.min(1, Number(((e.clientY - rect.top) / rect.height).toFixed(4))));
    onChange([...points, [nx, ny]]);
  };

  const svgPoints = points.map(([x, y]) => `${(x * 100).toFixed(2)},${(y * 100).toFixed(2)}`).join(' ');

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
          <Crosshair className="h-3.5 w-3.5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
          <span>
            Click along crack centerline ({points.length}/64 points)
          </span>
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={disabled || points.length === 0}
            onClick={() => onChange(points.slice(0, -1))}
            className="inline-flex min-h-[36px] items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            disabled={disabled || points.length === 0}
            onClick={() => onChange([])}
            className="inline-flex min-h-[36px] items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Clear</span>
          </button>
        </div>
      </div>

      <div
        className="flex justify-center overflow-hidden rounded-lg border border-slate-400 dark:border-slate-700 bg-slate-950 select-none"
      >
        <div
          ref={containerRef}
          onClick={handleClick}
          role="button"
          tabIndex={0}
          aria-label="Interactive crack centerline trace canvas. Click points along the crack."
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && points.length > 0) {
              onChange(points.slice(0, -1));
            }
          }}
          className={`relative inline-block max-w-full ${
            disabled ? 'opacity-70 cursor-not-allowed' : 'cursor-crosshair'
          }`}
        >
          <img
            src={imageSrc}
            alt={alt}
            draggable={false}
            className="block max-h-72 max-w-full w-auto h-auto pointer-events-none"
          />
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            {points.length >= 2 && (
              <polyline
                points={svgPoints}
                fill="none"
                stroke="#22D3EE"
                strokeWidth="2.2"
                vectorEffect="non-scaling-stroke"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {points.map(([x, y], idx) => (
              <circle
                key={`${idx}-${x}-${y}`}
                cx={x * 100}
                cy={y * 100}
                r="1.6"
                fill={idx === 0 ? '#4ADE80' : '#22D3EE'}
                stroke="#070B12"
                strokeWidth="0.6"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
        </div>
      </div>
      {points.length === 1 && (
        <p className="font-mono text-[11px] text-amber-700 dark:text-amber-300">
          1 point placed — click at least 1 more point along the crack to complete the centerline.
        </p>
      )}
    </div>
  );
}
