import { useState } from 'react';
import { formatTime } from '../lib/format';
import { usePlayer } from '../store/player';
import { Slider } from './Slider';
import { cx } from './ui';

/** Progress bar with elapsed / remaining timestamps. */
export function SeekBar({ layout = 'inline', className }: { layout?: 'inline' | 'stacked'; className?: string }) {
  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const seek = usePlayer((s) => s.seek);
  const hasTrack = usePlayer((s) => s.index >= 0);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const t = dragValue ?? currentTime;

  const slider = (
    <Slider
      value={currentTime}
      max={duration}
      label="Seek"
      valueText={(v) => `${formatTime(v)} of ${formatTime(duration)}`}
      onCommit={seek}
      onDragValue={setDragValue}
      disabled={!hasTrack || !duration}
      size={layout === 'stacked' ? 'thick' : 'normal'}
      className="flex-1"
    />
  );

  if (layout === 'stacked') {
    return (
      <div className={cx('w-full', className)}>
        {slider}
        <div className="mt-1 flex justify-between text-xs tabular text-muted">
          <span>{formatTime(t)}</span>
          <span>-{formatTime(Math.max(0, duration - t))}</span>
        </div>
      </div>
    );
  }
  return (
    <div className={cx('flex w-full items-center gap-2 text-[11px] tabular text-muted', className)}>
      <span className="w-10 text-right">{formatTime(t)}</span>
      {slider}
      <span className="w-10">{formatTime(duration)}</span>
    </div>
  );
}

/** Thin, non-interactive progress line (mini-player). */
export function ProgressLine({ className }: { className?: string }) {
  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  return (
    <div className={cx('h-[2px] w-full bg-fg/10', className)} aria-hidden="true">
      <div className="h-full bg-accent transition-[width] duration-300 ease-linear" style={{ width: `${pct}%` }} />
    </div>
  );
}
