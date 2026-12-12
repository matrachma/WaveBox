import { ChevronDown, Ellipsis, ListMusic, ListPlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useIsDesktop } from '../hooks/useMediaQuery';
import { useSwipe } from '../hooks/useSwipe';
import { albumArtistOf } from '../lib/format';
import { albumPath, artistPath, navigate, useBackDismiss } from '../lib/router';
import { useCurrentTrack, usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { FavoriteButton, SleepTimerButton, SpeedButton, TransportControls } from './PlayerControls';
import { SeekBar } from './SeekBar';
import { Cover, IconButton, cx } from './ui';
import { api } from '../api/client';

/** Scrolls overflowing text back and forth (disabled for reduced motion via CSS). */
function Marquee({ text, className }: { text: string; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useEffect(() => {
    const measure = () => {
      if (!outer.current || !inner.current) return;
      const overflow = inner.current.scrollWidth - outer.current.clientWidth;
      setShift(overflow > 4 ? overflow : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (outer.current) ro.observe(outer.current);
    return () => ro.disconnect();
  }, [text]);
  return (
    <div ref={outer} className={cx('overflow-hidden whitespace-nowrap', className)} title={text}>
      <span
        ref={inner}
        className={cx('inline-block', shift > 0 && 'animate-marquee')}
        style={{ ['--marquee-shift' as string]: `-${shift}px` }}
      >
        {text}
      </span>
    </div>
  );
}

/** Full-screen "Now Playing" sheet. */
export function FullPlayerSheet() {
  const open = useUI((s) => s.fullPlayerOpen);
  const setOpen = useUI((s) => s.setFullPlayer);
  const toggleQueue = useUI((s) => s.toggleQueue);
  const openMenu = useUI((s) => s.openMenu);
  const openAdd = useUI((s) => s.openAddToPlaylist);
  const track = useCurrentTrack();
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);
  const desktop = useIsDesktop();
  const [dragY, setDragY] = useState(0);
  const close = () => setOpen(false);
  useBackDismiss(open && !!track, close);

  useEffect(() => {
    if (open && !track) setOpen(false);
  }, [open, track, setOpen]);

  const headerSwipe = useSwipe({ onSwipeDown: close, onDragY: setDragY });
  const artSwipe = useSwipe({ onSwipeLeft: () => next(), onSwipeRight: previous, onSwipeDown: close, onDragY: setDragY });

  if (!open || !track) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Now playing"
      className="fixed inset-0 z-40 flex animate-slide-up flex-col overflow-hidden bg-canvas text-fg"
      style={{ transform: dragY ? `translateY(${dragY}px)` : undefined, transition: dragY ? 'none' : undefined }}
    >
      {/* Softly tinted, blurred artwork backdrop with a scrim for legibility. */}
      {track.art_hash && (
        <div
          aria-hidden="true"
          className="absolute inset-0 scale-125 bg-cover bg-center opacity-50 blur-3xl"
          style={{ backgroundImage: `url(${api.artUrl(track.art_hash)})` }}
        />
      )}
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-canvas/60 via-canvas/80 to-canvas" />

      <div className="relative flex h-full flex-col pt-safe pb-safe">
        <header {...headerSwipe} className="flex shrink-0 touch-none items-center justify-between px-3 py-2">
          <IconButton label="Close Now Playing" onClick={close} className="text-fg">
            <ChevronDown size={26} />
          </IconButton>
          <div className="min-w-0 px-2 text-center">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-muted">Now playing</div>
            <button
              type="button"
              onClick={() => navigate(albumPath(track.album, albumArtistOf(track)))}
              className="block max-w-[60vw] truncate text-sm font-medium hover:underline"
            >
              {track.album}
            </button>
          </div>
          <IconButton
            label="More options"
            className="text-fg"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openMenu(track, {}, desktop ? { x: r.right - 240, y: r.bottom + 4 } : undefined);
            }}
          >
            <Ellipsis size={24} />
          </IconButton>
        </header>

        <div
          className={cx(
            'mx-auto flex w-full min-h-0 flex-1 flex-col justify-center gap-6 px-6',
            desktop ? 'max-w-5xl md:flex-row md:items-center md:gap-14' : 'max-w-md',
          )}
        >
          <div {...artSwipe} className="flex min-h-0 flex-1 touch-pan-y items-center justify-center md:flex-none">
            <Cover
              key={track.id}
              hash={track.art_hash}
              alt={`${track.album} cover`}
              className={cx(
                'aspect-square w-full animate-fade-in object-cover shadow-2xl shadow-black/50',
                desktop ? 'max-w-[420px]' : 'max-h-[42dvh] max-w-[42dvh]',
              )}
              rounded="rounded-2xl"
              iconSize={72}
            />
          </div>

          <div className="flex w-full shrink-0 flex-col gap-5 md:flex-1">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Marquee text={track.title} className="text-2xl font-bold md:text-3xl" />
                <button
                  type="button"
                  onClick={() => navigate(artistPath(track.artist))}
                  className="mt-0.5 block max-w-full truncate text-left text-base text-muted hover:text-fg hover:underline"
                >
                  {track.artist}
                </button>
              </div>
              <FavoriteButton track={track} />
            </div>

            <SeekBar layout="stacked" />
            <TransportControls large />

            <div className="flex items-center justify-between">
              <IconButton label="Queue" onClick={toggleQueue}>
                <ListMusic size={22} />
              </IconButton>
              <SleepTimerButton size="md" />
              <SpeedButton size="md" />
              <IconButton label="Add to playlist" onClick={() => openAdd([track.id])}>
                <ListPlus size={22} />
              </IconButton>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
