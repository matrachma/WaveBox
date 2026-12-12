import { ArrowDown, ArrowUp, Clock, Ellipsis, GripVertical, Heart, Play } from 'lucide-react';
import { memo, useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import type { Track } from '../api/types';
import { useIsDesktop } from '../hooks/useMediaQuery';
import { useScrollContainer, useVirtualList } from '../hooks/useVirtualList';
import { formatTime } from '../lib/format';
import { useIsFavorite, useLibrary } from '../store/library';
import { usePlayer } from '../store/player';
import { useUI, type MenuContext } from '../store/ui';
import { Cover, cx } from './ui';

export type SortKey = 'index' | 'title' | 'artist' | 'album' | 'format' | 'duration';
export interface SortState {
  key: SortKey;
  dir: 'asc' | 'desc';
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

function sortTracks(tracks: Track[], s: SortState): Track[] {
  if (s.key === 'index') return s.dir === 'asc' ? tracks : tracks.slice().reverse();
  const m = s.dir === 'asc' ? 1 : -1;
  const by: Record<Exclude<SortKey, 'index'>, (a: Track, b: Track) => number> = {
    title: (a, b) => collator.compare(a.title, b.title),
    artist: (a, b) =>
      collator.compare(a.artist, b.artist) || collator.compare(a.album, b.album) || a.track_num - b.track_num,
    album: (a, b) => collator.compare(a.album, b.album) || a.disc_num - b.disc_num || a.track_num - b.track_num,
    format: (a, b) => collator.compare(a.format, b.format),
    duration: (a, b) => a.duration_sec - b.duration_sec,
  };
  const cmp = by[s.key as Exclude<SortKey, 'index'>];
  return tracks.slice().sort((a, b) => cmp(a, b) * m);
}

export interface TrackListProps {
  tracks: Track[];
  /** Number column: position in list, or the track's own track number. */
  numbering?: 'index' | 'track';
  showAlbum?: boolean;
  showArt?: boolean;
  sortable?: boolean;
  /** Enables drag handles; called with indices into `tracks`. */
  onReorder?: (from: number, to: number) => void;
  onPlay?: (index: number, ordered: Track[]) => void;
  menuContext?: (track: Track, index: number) => MenuContext;
  /** Override "current" detection (queue drawer uses item uids). */
  isCurrent?: (track: Track, index: number) => boolean;
  scrollRef?: RefObject<HTMLElement> | null;
  compact?: boolean;
}

export function TrackList({
  tracks,
  numbering = 'index',
  showAlbum = true,
  showArt = true,
  sortable = false,
  onReorder,
  onPlay,
  menuContext,
  isCurrent,
  scrollRef,
  compact,
}: TrackListProps) {
  const desktop = useIsDesktop() && !compact;
  const [sort, setSort] = useState<SortState>({ key: 'index', dir: 'asc' });
  const ordered = useMemo(() => (sortable ? sortTracks(tracks, sort) : tracks), [tracks, sort, sortable]);
  const rowH = desktop ? 52 : 64;
  const listRef = useRef<HTMLDivElement>(null);
  const ctxScroll = useScrollContainer();
  const scroller = scrollRef ?? ctxScroll;
  const { start, end } = useVirtualList(ordered.length, rowH, listRef, scroller);
  const playTracks = usePlayer((s) => s.playTracks);
  const currentId = usePlayer((s) => s.queue[s.index]?.track.id);
  const isPlaying = usePlayer((s) => s.isPlaying);

  const play = useCallback(
    (i: number) => (onPlay ? onPlay(i, ordered) : playTracks(ordered, i)),
    [onPlay, ordered, playTracks],
  );

  // ---- drag to reorder (fixed row height makes the math simple) ---------
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const dragRef = useRef<{ from: number; to: number } | null>(null);
  const autoScroll = useRef<number>(0);
  const reorderable = !!onReorder && (!sortable || sort.key === 'index');

  const onHandleDown = (e: React.PointerEvent, index: number) => {
    if (!reorderable) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { from: index, to: index };
    setDrag(dragRef.current);
  };
  const onHandleMove = (e: React.PointerEvent) => {
    if (!dragRef.current || !listRef.current) return;
    const r = listRef.current.getBoundingClientRect();
    const to = Math.max(0, Math.min(ordered.length - 1, Math.floor((e.clientY - r.top) / rowH)));
    if (to !== dragRef.current.to) {
      dragRef.current = { ...dragRef.current, to };
      setDrag(dragRef.current);
    }
    // Auto-scroll near the edges of the scroll container.
    const sc = scroller?.current;
    if (sc) {
      const sr = sc.getBoundingClientRect();
      const edge = 56;
      cancelAnimationFrame(autoScroll.current);
      const dy = e.clientY < sr.top + edge ? -8 : e.clientY > sr.bottom - edge ? 8 : 0;
      if (dy) {
        const step = () => {
          sc.scrollTop += dy;
          autoScroll.current = requestAnimationFrame(step);
        };
        autoScroll.current = requestAnimationFrame(step);
      }
    }
  };
  const onHandleUp = () => {
    cancelAnimationFrame(autoScroll.current);
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (d && d.from !== d.to) onReorder?.(d.from, d.to);
  };

  const cols = desktop
    ? [
        reorderable ? '28px' : null,
        '44px',
        'minmax(0,5fr)',
        showAlbum ? 'minmax(0,3fr)' : null,
        '64px',
        '64px',
        '44px',
        '44px',
      ]
        .filter(Boolean)
        .join(' ')
    : undefined;

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));

  return (
    <div role="table" aria-rowcount={ordered.length} className="w-full">
      {desktop && (
        <div
          role="row"
          className="sticky top-[var(--header-h,0px)] z-10 grid items-center gap-3 border-b border-line bg-canvas/95 px-4 text-xs font-medium uppercase tracking-wider text-subtle backdrop-blur"
          style={{ gridTemplateColumns: cols, height: 36 }}
        >
          {reorderable && <span />}
          <HeaderCell label="#" k="index" sort={sort} onSort={sortable ? toggleSort : undefined} center />
          <HeaderCell label="Title" k="title" sort={sort} onSort={sortable ? toggleSort : undefined} />
          {showAlbum && <HeaderCell label="Album" k="album" sort={sort} onSort={sortable ? toggleSort : undefined} />}
          <HeaderCell label="Format" k="format" sort={sort} onSort={sortable ? toggleSort : undefined} />
          <HeaderCell
            label={<Clock size={14} aria-label="Duration" />}
            k="duration"
            sort={sort}
            onSort={sortable ? toggleSort : undefined}
            right
          />
          <span className="sr-only" role="columnheader">
            Favorite
          </span>
          <span className="sr-only" role="columnheader">
            Actions
          </span>
        </div>
      )}
      <div
        ref={listRef}
        role="rowgroup"
        className="relative"
        style={{ height: ordered.length * rowH }}
        onPointerMove={drag ? onHandleMove : undefined}
        onPointerUp={drag ? onHandleUp : undefined}
        onPointerCancel={drag ? onHandleUp : undefined}
      >
        {ordered.slice(start, end).map((t, k) => {
          const i = start + k;
          const current = isCurrent ? isCurrent(t, i) : t.id === currentId;
          return (
            <TrackRow
              key={`${t.id}-${i}`}
              track={t}
              index={i}
              top={i * rowH}
              height={rowH}
              desktop={desktop}
              cols={cols}
              number={numbering === 'track' ? t.track_num || i + 1 : i + 1}
              showAlbum={showAlbum}
              showArt={showArt}
              current={current}
              playing={current && isPlaying}
              dragging={drag?.from === i}
              reorderable={reorderable}
              onPlay={play}
              onHandleDown={onHandleDown}
              menuContext={menuContext}
            />
          );
        })}
        {drag && drag.from !== drag.to && (
          <div
            className="pointer-events-none absolute left-2 right-2 z-20 h-0.5 rounded bg-accent"
            style={{ top: (drag.to > drag.from ? drag.to + 1 : drag.to) * rowH - 1 }}
          />
        )}
      </div>
    </div>
  );
}

function HeaderCell({
  label,
  k,
  sort,
  onSort,
  center,
  right,
}: {
  label: React.ReactNode;
  k: SortKey;
  sort: SortState;
  onSort?: (k: SortKey) => void;
  center?: boolean;
  right?: boolean;
}) {
  const active = sort.key === k && (k !== 'index' || sort.dir === 'desc');
  const content = (
    <span className={cx('inline-flex items-center gap-1', center && 'justify-center', right && 'justify-end')}>
      {label}
      {active && (sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </span>
  );
  if (!onSort) {
    return (
      <span role="columnheader" className={cx(center && 'text-center', right && 'text-right')}>
        {content}
      </span>
    );
  }
  return (
    <span
      role="columnheader"
      aria-sort={sort.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cx(center && 'text-center', right && 'text-right')}
    >
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cx('uppercase tracking-wider hover:text-fg', active && 'text-fg', right && 'ml-auto block')}
      >
        {content}
      </button>
    </span>
  );
}

interface RowProps {
  track: Track;
  index: number;
  top: number;
  height: number;
  desktop: boolean;
  cols?: string;
  number: number;
  showAlbum: boolean;
  showArt: boolean;
  current: boolean;
  playing: boolean;
  dragging: boolean;
  reorderable: boolean;
  onPlay: (i: number) => void;
  onHandleDown: (e: React.PointerEvent, i: number) => void;
  menuContext?: (t: Track, i: number) => MenuContext;
}

export function Equalizer({ className }: { className?: string }) {
  return (
    <span className={cx('inline-flex h-3.5 items-end gap-[2px]', className)} aria-label="Now playing">
      {[0, 200, 400].map((d) => (
        <span
          key={d}
          className="h-full w-[3px] origin-bottom animate-eq rounded-sm bg-accent"
          style={{ animationDelay: `${d}ms` }}
        />
      ))}
    </span>
  );
}

const TrackRow = memo(function TrackRow({
  track: t,
  index,
  top,
  height,
  desktop,
  cols,
  number,
  showAlbum,
  showArt,
  current,
  playing,
  dragging,
  reorderable,
  onPlay,
  onHandleDown,
  menuContext,
}: RowProps) {
  const fav = useIsFavorite(t);
  const toggleFavorite = useLibrary((s) => s.toggleFavorite);
  const openMenu = useUI((s) => s.openMenu);

  const menu = (anchor?: { x: number; y: number }) => openMenu(t, menuContext?.(t, index) ?? {}, anchor);

  const common = {
    role: 'row' as const,
    'aria-rowindex': index + 1,
    'aria-selected': current,
    tabIndex: 0,
    style: { top, height, ...(cols ? { gridTemplateColumns: cols } : {}) },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        onPlay(index);
      } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        menu({ x: r.right - 240, y: r.bottom });
      }
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      menu({ x: e.clientX, y: e.clientY });
    },
  };

  const handle = reorderable && (
    <button
      type="button"
      aria-label={`Reorder ${t.title}`}
      className="flex h-11 w-7 shrink-0 cursor-grab touch-none items-center justify-center text-subtle hover:text-fg active:cursor-grabbing"
      onPointerDown={(e) => onHandleDown(e, index)}
      onClick={(e) => e.stopPropagation()}
    >
      <GripVertical size={16} />
    </button>
  );

  if (desktop) {
    return (
      <div
        {...common}
        onDoubleClick={() => onPlay(index)}
        className={cx(
          'group absolute left-0 right-0 grid select-none items-center gap-3 rounded-md px-4 text-sm outline-none',
          'hover:bg-hover/50 focus-visible:bg-hover/60 focus-visible:ring-2 focus-visible:ring-accent/60',
          current && 'bg-hover/40',
          dragging && 'opacity-40',
        )}
      >
        {handle}
        <div role="cell" className="flex items-center justify-center text-muted tabular">
          <span className={cx('group-hover:hidden', current && 'text-accent')}>
            {playing ? <Equalizer /> : number}
          </span>
          <button
            type="button"
            aria-label={`Play ${t.title}`}
            onClick={() => onPlay(index)}
            className="hidden h-8 w-8 items-center justify-center rounded-full text-fg hover:bg-hover group-hover:flex"
          >
            <Play size={15} fill="currentColor" />
          </button>
        </div>
        <div role="cell" className="flex min-w-0 items-center gap-3">
          {showArt && <Cover hash={t.art_hash} className="h-9 w-9" rounded="rounded" iconSize={14} />}
          <div className="min-w-0">
            <div className={cx('truncate font-medium', current ? 'text-accent' : 'text-fg')}>{t.title}</div>
            <div className="truncate text-[13px] text-muted">{t.artist}</div>
          </div>
        </div>
        {showAlbum && (
          <div role="cell" className="truncate text-muted">
            {t.album}
          </div>
        )}
        <div role="cell">
          <span className="rounded border border-line px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
            {t.format}
          </span>
        </div>
        <div role="cell" className="text-right tabular text-muted">
          {t.duration_sec ? formatTime(t.duration_sec) : '—'}
        </div>
        <div role="cell" className="flex justify-center">
          <button
            type="button"
            aria-label={fav ? `Remove ${t.title} from favorites` : `Add ${t.title} to favorites`}
            aria-pressed={fav}
            onClick={() => toggleFavorite(t)}
            className={cx(
              'flex h-8 w-8 items-center justify-center rounded-full hover:bg-hover',
              fav ? 'text-accent' : 'text-subtle opacity-0 focus-visible:opacity-100 group-hover:opacity-100',
            )}
          >
            <Heart size={16} fill={fav ? 'currentColor' : 'none'} />
          </button>
        </div>
        <div role="cell" className="flex justify-center">
          <button
            type="button"
            aria-label={`More options for ${t.title}`}
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              menu({ x: r.right - 220, y: r.bottom + 4 });
            }}
            className="flex h-8 w-8 items-center justify-center rounded-full text-muted opacity-60 hover:bg-hover hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
          >
            <Ellipsis size={18} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      {...common}
      onClick={() => onPlay(index)}
      className={cx(
        'absolute left-0 right-0 flex items-center gap-3 px-4 outline-none active:bg-hover/60',
        'focus-visible:bg-hover/60',
        dragging && 'opacity-40',
      )}
    >
      {handle}
      {showArt ? (
        <div className="relative">
          <Cover hash={t.art_hash} className="h-12 w-12" iconSize={18} />
          {current && (
            <div className="absolute inset-0 flex items-center justify-center rounded-md bg-black/50">
              {playing ? <Equalizer /> : <Play size={16} className="text-accent" fill="currentColor" />}
            </div>
          )}
        </div>
      ) : (
        <div className="w-7 text-center text-sm tabular text-muted">
          {current && playing ? <Equalizer /> : number}
        </div>
      )}
      <div role="cell" className="min-w-0 flex-1">
        <div className={cx('truncate text-[15px] font-medium', current ? 'text-accent' : 'text-fg')}>
          {fav && <Heart size={12} className="mr-1 inline -translate-y-px text-accent" fill="currentColor" />}
          {t.title}
        </div>
        <div className="truncate text-[13px] text-muted">
          {t.artist}
          {showAlbum && t.album ? ` · ${t.album}` : ''}
        </div>
      </div>
      <button
        type="button"
        aria-label={`More options for ${t.title}`}
        aria-haspopup="menu"
        onClick={(e) => {
          e.stopPropagation();
          menu();
        }}
        className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted active:bg-hover"
      >
        <Ellipsis size={20} />
      </button>
    </div>
  );
});
