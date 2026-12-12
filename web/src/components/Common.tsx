import { ChevronLeft, Play, Search, Shuffle, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Album, Artist, Track } from '../api/types';
import { useIsDesktop } from '../hooks/useMediaQuery';
import { plural } from '../lib/format';
import { albumPath, artistPath, back, navigate, useRouter } from '../lib/router';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { Button, Chip, Cover, IconButton, cx } from './ui';

export function BackButton() {
  return (
    <IconButton label="Back" onClick={() => (history.length > 1 ? back() : navigate('/'))} className="-ml-2 text-fg">
      <ChevronLeft size={24} />
    </IconButton>
  );
}

/** Search/filter input. `global` inputs respond to the "/" shortcut. */
export function FilterInput({
  value,
  onChange,
  placeholder = 'Filter',
  global,
  autoFocus,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  global?: boolean;
  autoFocus?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const tick = useUI((s) => s.searchFocusTick);
  useEffect(() => {
    if (global && tick > 0) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [tick, global]);
  return (
    <label className={cx('relative flex items-center', className)}>
      <Search size={16} className="pointer-events-none absolute left-3 text-subtle" aria-hidden="true" />
      <input
        ref={ref}
        type="search"
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.stopPropagation();
            onChange('');
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        data-global-search={global ? '' : undefined}
        className="min-h-[40px] w-full rounded-full border border-line bg-elevated pl-9 pr-9 text-[15px] text-fg placeholder:text-subtle focus:border-accent focus:outline-none md:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear"
          onClick={() => onChange('')}
          className="absolute right-1 flex h-8 w-8 items-center justify-center rounded-full text-subtle hover:text-fg"
        >
          <X size={14} />
        </button>
      )}
    </label>
  );
}

export function PlayShuffleButtons({ tracks, compact }: { tracks: Track[]; compact?: boolean }) {
  const playTracks = usePlayer((s) => s.playTracks);
  const disabled = tracks.length === 0;
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="primary"
        icon={<Play size={16} fill="currentColor" />}
        disabled={disabled}
        onClick={() => playTracks(tracks, 0, { shuffle: false })}
        className={compact ? 'px-4' : ''}
      >
        Play
      </Button>
      <Button
        icon={<Shuffle size={16} />}
        disabled={disabled}
        onClick={() => playTracks(tracks, 0, { shuffle: true })}
        className={compact ? 'px-4' : ''}
      >
        Shuffle
      </Button>
    </div>
  );
}

const LIB_TABS = [
  { to: '/', label: 'Tracks' },
  { to: '/albums', label: 'Albums' },
  { to: '/artists', label: 'Artists' },
  { to: '/folders', label: 'Folders' },
  { to: '/favorites', label: 'Favorites' },
  { to: '/recent', label: 'Recent' },
];

/** Mobile-only library section switcher. */
export function LibraryTabs() {
  const path = useRouter((s) => s.path);
  const desktop = useIsDesktop();
  if (desktop) return null;
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4" role="tablist" aria-label="Library sections">
      {LIB_TABS.map((t) => {
        const active = t.to === '/' ? path === '/' || path === '/tracks' : path.startsWith(t.to);
        return (
          <Chip key={t.to} active={active} onClick={() => navigate(t.to, { replace: true })}>
            {t.label}
          </Chip>
        );
      })}
    </div>
  );
}

export function AlbumCard({ album }: { album: Album }) {
  const to = albumPath(album.name, album.artist);
  return (
    <a
      href={to}
      onClick={(e) => {
        e.preventDefault();
        navigate(to);
      }}
      className="group flex min-w-0 flex-col gap-2 rounded-xl p-2 transition-colors hover:bg-hover/50 focus-visible:bg-hover/50"
    >
      <Cover hash={album.art_hash} alt="" className="aspect-square w-full shadow-md" rounded="rounded-lg" iconSize={36} />
      <div className="min-w-0 px-0.5">
        <div className="truncate text-sm font-semibold">{album.name}</div>
        <div className="truncate text-xs text-muted">
          {album.artist}
          {album.year ? ` · ${album.year}` : ''}
        </div>
      </div>
    </a>
  );
}

export function AlbumGrid({ albums }: { albums: Album[] }) {
  return (
    <div className="grid grid-cols-2 gap-1 px-2 sm:grid-cols-3 md:gap-2 md:px-4 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
      {albums.map((a) => (
        <AlbumCard key={`${a.name}\u0000${a.artist}`} album={a} />
      ))}
    </div>
  );
}

export function ArtistRow({ artist }: { artist: Artist }) {
  const to = artistPath(artist.name);
  return (
    <a
      href={to}
      onClick={(e) => {
        e.preventDefault();
        navigate(to);
      }}
      className="flex min-h-[64px] items-center gap-3 rounded-lg px-4 transition-colors hover:bg-hover/50 focus-visible:bg-hover/50 md:px-6"
    >
      <Cover hash={artist.art_hash} className="h-12 w-12" rounded="rounded-full" iconSize={18} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-medium">{artist.name}</div>
        <div className="truncate text-xs text-muted">
          {plural(artist.album_count, 'album')} · {plural(artist.track_count, 'track')}
        </div>
      </div>
    </a>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="px-4 pb-2 pt-6 text-lg font-bold tracking-tight md:px-6">{children}</h2>;
}
