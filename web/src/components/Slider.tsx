import { useRef, useState } from 'react';
import { clamp } from '../lib/format';
import { cx } from './ui';

interface SliderProps {
  value: number;
  max: number;
  label: string;
  /** Fires continuously while dragging (optional). */
  onInput?: (v: number) => void;
  /** Fires once when the user releases (or on keyboard step). */
  onCommit: (v: number) => void;
  step?: number;
  valueText?: (v: number) => string;
  className?: string;
  /** Visual thickness of the track. */
  size?: 'thin' | 'normal' | 'thick';
  disabled?: boolean;
  /** Live dragging value reporter (for showing time labels while scrubbing). */
  onDragValue?: (v: number | null) => void;
}

/**
 * Accessible slider with local drag state: the parent value is ignored while
 * dragging and the seek is committed on release, so audio doesn't stutter.
 */
export function Slider({
  value,
  max,
  label,
  onInput,
  onCommit,
  step,
  valueText,
  className,
  size = 'normal',
  disabled,
  onDragValue,
}: SliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const safeMax = max > 0 && Number.isFinite(max) ? max : 0;
  const shown = drag ?? clamp(value, 0, safeMax || 0);
  const pct = safeMax ? (shown / safeMax) * 100 : 0;
  const kbStep = step ?? (safeMax > 60 ? 5 : safeMax / 20);

  const fromEvent = (clientX: number) => {
    const r = trackRef.current!.getBoundingClientRect();
    return clamp(((clientX - r.left) / r.width) * safeMax, 0, safeMax);
  };

  const update = (v: number | null) => {
    setDrag(v);
    onDragValue?.(v);
  };

  const h = size === 'thin' ? 'h-1' : size === 'thick' ? 'h-1.5' : 'h-1';

  return (
    <div
      className={cx(
        'group relative flex h-6 cursor-pointer touch-none select-none items-center',
        disabled && 'pointer-events-none opacity-50',
        className,
      )}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(safeMax * 100) / 100}
      aria-valuenow={Math.round(shown * 100) / 100}
      aria-valuetext={valueText ? valueText(shown) : undefined}
      aria-disabled={disabled || undefined}
      onPointerDown={(e) => {
        if (!safeMax || (e.pointerType === 'mouse' && e.button !== 0)) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const v = fromEvent(e.clientX);
        update(v);
        onInput?.(v);
      }}
      onPointerMove={(e) => {
        if (drag === null) return;
        const v = fromEvent(e.clientX);
        update(v);
        onInput?.(v);
      }}
      onPointerUp={(e) => {
        if (drag === null) return;
        const v = fromEvent(e.clientX);
        update(null);
        onCommit(v);
      }}
      onPointerCancel={() => update(null)}
      onKeyDown={(e) => {
        if (!safeMax) return;
        let v: number | null = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') v = value + kbStep;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') v = value - kbStep;
        else if (e.key === 'PageUp') v = value + kbStep * 4;
        else if (e.key === 'PageDown') v = value - kbStep * 4;
        else if (e.key === 'Home') v = 0;
        else if (e.key === 'End') v = safeMax;
        if (v === null) return;
        e.preventDefault();
        e.stopPropagation();
        onCommit(clamp(v, 0, safeMax));
      }}
    >
      <div ref={trackRef} className={cx('relative w-full overflow-hidden rounded-full bg-fg/15', h)}>
        <div className="absolute inset-y-0 left-0 rounded-full bg-fg group-hover:bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <div
        className={cx(
          'pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg shadow transition-opacity',
          drag !== null ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100',
          size === 'thick' && 'opacity-100',
        )}
        style={{ left: `${pct}%` }}
      />
    </div>
  );
}
