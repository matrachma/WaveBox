import {
  Check,
  Gauge,
  Heart,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Timer,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Track } from '../api/types';
import { formatTime } from '../lib/format';
import { useIsFavorite, useLibrary } from '../store/library';
import { SLEEP_OPTIONS, SPEEDS, usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { Slider } from './Slider';
import { AdaptiveMenu, IconButton, MenuItem, Spinner, cx } from './ui';

export function PlayPauseButton({ size = 'md', className }: { size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string }) {
  const isPlaying = usePlayer((s) => s.isPlaying);
  const buffering = usePlayer((s) => s.buffering);
  const toggle = usePlayer((s) => s.togglePlay);
  const disabled = usePlayer((s) => s.index < 0);
  const dims = { sm: 'h-11 w-11', md: 'h-10 w-10', lg: 'h-14 w-14', xl: 'h-[72px] w-[72px]' }[size];
  const icon = { sm: 22, md: 20, lg: 26, xl: 32 }[size];
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        toggle();
      }}
      disabled={disabled}
      aria-label={isPlaying ? 'Pause' : 'Play'}
      title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
      className={cx(
        'relative inline-flex shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 disabled:opacity-40',
        size === 'sm' ? 'text-fg' : 'bg-fg text-canvas hover:scale-105',
        dims,
        className,
      )}
    >
      {buffering && isPlaying && size !== 'sm' ? (
        <Spinner className="h-1/2 w-1/2" />
      ) : isPlaying ? (
        <Pause size={icon} fill="currentColor" strokeWidth={1.5} />
      ) : (
        <Play size={icon} fill="currentColor" strokeWidth={1.5} className="translate-x-[1px]" />
      )}
    </button>
  );
}

export function TransportControls({ large }: { large?: boolean }) {
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const toggleShuffle = usePlayer((s) => s.toggleShuffle);
  const cycleRepeat = usePlayer((s) => s.cycleRepeat);
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);
  const disabled = usePlayer((s) => s.index < 0);
  const iconSize = large ? 26 : 18;
  const btn = large ? 'lg' : 'md';
  return (
    <div className={cx('flex items-center', large ? 'justify-between' : 'justify-center gap-2')}>
      <IconButton
        label={shuffle ? 'Shuffle on' : 'Shuffle off'}
        aria-pressed={shuffle}
        active={shuffle}
        onClick={toggleShuffle}
        size={large ? 'md' : 'sm'}
      >
        <Shuffle size={large ? 22 : 16} />
      </IconButton>
      <IconButton label="Previous (Shift+←)" onClick={previous} disabled={disabled} size={btn} className="text-fg">
        <SkipBack size={iconSize} fill="currentColor" />
      </IconButton>
      <PlayPauseButton size={large ? 'xl' : 'md'} />
      <IconButton label="Next (Shift+→)" onClick={() => next()} disabled={disabled} size={btn} className="text-fg">
        <SkipForward size={iconSize} fill="currentColor" />
      </IconButton>
      <IconButton
        label={repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one'}
        aria-pressed={repeat !== 'off'}
        active={repeat !== 'off'}
        onClick={cycleRepeat}
        size={large ? 'md' : 'sm'}
      >
        {repeat === 'one' ? <Repeat1 size={large ? 22 : 16} /> : <Repeat size={large ? 22 : 16} />}
      </IconButton>
    </div>
  );
}

export function FavoriteButton({ track, size = 'md' }: { track: Track | null; size?: 'sm' | 'md' }) {
  const fav = useIsFavorite(track);
  const toggle = useLibrary((s) => s.toggleFavorite);
  if (!track) return null;
  return (
    <IconButton
      label={fav ? 'Remove from favorites' : 'Add to favorites'}
      aria-pressed={fav}
      active={fav}
      size={size}
      onClick={(e) => {
        e.stopPropagation();
        toggle(track);
      }}
    >
      <Heart size={size === 'sm' ? 16 : 22} fill={fav ? 'currentColor' : 'none'} />
    </IconButton>
  );
}

function anchorFrom(e: React.MouseEvent<HTMLElement>, width = 220) {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: Math.max(8, r.left + r.width / 2 - width / 2), y: r.top - 8 };
}

function useCountdown(endsAt: number | null) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!endsAt) return;
    const id = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [endsAt]);
  return endsAt ? Math.max(0, (endsAt - Date.now()) / 1000) : 0;
}

export function SleepTimerButton({ size = 'sm', showLabel }: { size?: 'sm' | 'md'; showLabel?: boolean }) {
  const mode = usePlayer((s) => s.sleepMode);
  const endsAt = usePlayer((s) => s.sleepEndsAt);
  const setSleep = usePlayer((s) => s.setSleep);
  const remaining = useCountdown(endsAt);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | undefined>();
  const [open, setOpen] = useState(false);
  const label =
    mode === 'time' ? `Sleep timer: ${formatTime(remaining)} left` : mode === 'end' ? 'Sleep timer: end of track' : 'Sleep timer';
  const choose = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        onClick={(e) => {
          setAnchor(anchorFrom(e));
          setOpen(true);
        }}
        className={cx(
          'inline-flex shrink-0 items-center justify-center gap-1 rounded-full transition-colors hover:bg-hover/60',
          size === 'sm' ? 'h-9 min-w-9 px-2' : 'h-11 min-w-11 px-2',
          mode !== 'off' ? 'text-accent' : 'text-muted hover:text-fg',
        )}
      >
        <Timer size={size === 'sm' ? 18 : 22} />
        {(showLabel || mode === 'time') && (
          <span className="text-xs font-medium tabular">
            {mode === 'time' ? formatTime(remaining) : mode === 'end' ? 'End' : showLabel ? 'Sleep' : ''}
          </span>
        )}
      </button>
      <AdaptiveMenu
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        label="Sleep timer"
        title={<span className="text-sm font-semibold">Sleep timer</span>}
      >
        {SLEEP_OPTIONS.map((m) => (
          <MenuItem key={m} onClick={choose(() => setSleep('time', m))} icon={<Timer size={18} />}>
            {m} minutes
          </MenuItem>
        ))}
        <MenuItem
          onClick={choose(() => setSleep('end'))}
          icon={<Timer size={18} />}
          active={mode === 'end'}
          hint={mode === 'end' ? <Check size={16} /> : undefined}
        >
          End of track
        </MenuItem>
        {mode !== 'off' && (
          <MenuItem danger onClick={choose(() => setSleep('off'))}>
            Turn off timer
          </MenuItem>
        )}
      </AdaptiveMenu>
    </>
  );
}

export function SpeedButton({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const rate = usePlayer((s) => s.rate);
  const setRate = usePlayer((s) => s.setRate);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | undefined>();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={`Playback speed ${rate}×`}
        title="Playback speed"
        aria-haspopup="menu"
        onClick={(e) => {
          setAnchor(anchorFrom(e, 180));
          setOpen(true);
        }}
        className={cx(
          'inline-flex shrink-0 items-center justify-center gap-1 rounded-full px-2 text-xs font-semibold tabular transition-colors hover:bg-hover/60',
          size === 'sm' ? 'h-9 min-w-9' : 'h-11 min-w-11',
          rate !== 1 ? 'text-accent' : 'text-muted hover:text-fg',
        )}
      >
        {rate === 1 ? <Gauge size={size === 'sm' ? 18 : 22} /> : `${rate}×`}
      </button>
      <AdaptiveMenu
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        label="Playback speed"
        title={<span className="text-sm font-semibold">Playback speed</span>}
      >
        {SPEEDS.map((s) => (
          <MenuItem
            key={s}
            active={s === rate}
            hint={s === rate ? <Check size={16} /> : undefined}
            onClick={() => {
              setRate(s);
              setOpen(false);
            }}
          >
            {s === 1 ? 'Normal (1×)' : `${s}×`}
          </MenuItem>
        ))}
      </AdaptiveMenu>
    </>
  );
}

export function QueueButton({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const open = useUI((s) => s.queueOpen);
  const toggle = useUI((s) => s.toggleQueue);
  return (
    <IconButton label="Queue" aria-pressed={open} active={open} onClick={toggle} size={size}>
      <ListMusic size={size === 'sm' ? 18 : 22} />
    </IconButton>
  );
}

export function VolumeControl() {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const setVolume = usePlayer((s) => s.setVolume);
  const toggleMute = usePlayer((s) => s.toggleMute);
  const Icon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  return (
    <div className="flex items-center gap-1">
      <IconButton label={muted ? 'Unmute (M)' : 'Mute (M)'} aria-pressed={muted} onClick={toggleMute} size="sm">
        <Icon size={18} />
      </IconButton>
      <Slider
        value={muted ? 0 : volume}
        max={1}
        step={0.05}
        label="Volume"
        valueText={(v) => `${Math.round(v * 100)}%`}
        onInput={setVolume}
        onCommit={setVolume}
        className="w-24"
      />
    </div>
  );
}
