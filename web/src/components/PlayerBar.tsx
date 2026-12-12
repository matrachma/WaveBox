import { ChevronUp, ListPlus } from 'lucide-react';
import { albumArtistOf } from '../lib/format';
import { albumPath, artistPath, navigate } from '../lib/router';
import { useCurrentTrack } from '../store/player';
import { useUI } from '../store/ui';
import {
  FavoriteButton,
  PlayPauseButton,
  QueueButton,
  SleepTimerButton,
  SpeedButton,
  TransportControls,
  VolumeControl,
} from './PlayerControls';
import { ProgressLine, SeekBar } from './SeekBar';
import { Cover, IconButton } from './ui';

/** Desktop persistent bottom bar (80px, 3 columns). */
export function PlayerBar() {
  const track = useCurrentTrack();
  const openFull = useUI((s) => s.setFullPlayer);
  const openAdd = useUI((s) => s.openAddToPlaylist);
  return (
    <footer
      aria-label="Player"
      className="grid h-20 shrink-0 grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] items-center gap-4 border-t border-line bg-surface px-4"
    >
      <div className="flex min-w-0 items-center gap-3">
        {track ? (
          <>
            <button
              type="button"
              aria-label="Open Now Playing"
              onClick={() => openFull(true)}
              className="group relative shrink-0"
            >
              <Cover hash={track.art_hash} className="h-14 w-14" iconSize={20} />
              <span className="absolute inset-0 hidden items-center justify-center rounded-md bg-black/50 text-white group-hover:flex">
                <ChevronUp size={20} />
              </span>
            </button>
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => navigate(albumPath(track.album, albumArtistOf(track)))}
                className="block max-w-full truncate text-left text-sm font-medium hover:underline"
              >
                {track.title}
              </button>
              <button
                type="button"
                onClick={() => navigate(artistPath(track.artist))}
                className="block max-w-full truncate text-left text-xs text-muted hover:text-fg hover:underline"
              >
                {track.artist}
              </button>
            </div>
            <FavoriteButton track={track} size="sm" />
          </>
        ) : (
          <span className="text-sm text-subtle">Nothing playing</span>
        )}
      </div>
      <div className="flex min-w-0 flex-col items-center gap-0.5">
        <TransportControls />
        <SeekBar className="max-w-2xl" />
      </div>
      <div className="flex min-w-0 items-center justify-end gap-1">
        {track && (
          <IconButton label="Add to playlist" size="sm" onClick={() => openAdd([track.id])}>
            <ListPlus size={18} />
          </IconButton>
        )}
        <SleepTimerButton />
        <SpeedButton />
        <QueueButton />
        <VolumeControl />
      </div>
    </footer>
  );
}

/** Mobile mini-player that sits above the bottom navigation. */
export function MiniPlayer() {
  const track = useCurrentTrack();
  const openFull = useUI((s) => s.setFullPlayer);
  if (!track) return null;
  return (
    <div className="px-2 pb-1">
      <div
        role="button"
        tabIndex={0}
        aria-label={`Now playing: ${track.title} by ${track.artist}. Open player`}
        onClick={() => openFull(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openFull(true);
          }
        }}
        className="relative overflow-hidden rounded-xl border border-line bg-elevated shadow-lg"
      >
        <ProgressLine className="absolute inset-x-0 top-0" />
        <div className="flex h-[60px] items-center gap-3 pl-2 pr-1">
          <Cover hash={track.art_hash} className="h-11 w-11" iconSize={16} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{track.title}</div>
            <div className="truncate text-xs text-muted">{track.artist}</div>
          </div>
          <FavoriteButton track={track} />
          <PlayPauseButton size="sm" />
        </div>
      </div>
    </div>
  );
}
