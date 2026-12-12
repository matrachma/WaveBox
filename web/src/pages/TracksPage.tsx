import { Clock, Heart, Library, RefreshCw } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import type { Track } from '../api/types';
import { FilterInput, LibraryTabs, PlayShuffleButtons } from '../components/Common';
import { PageHeader, useDocumentTitle } from '../components/Shell';
import { TrackList } from '../components/TrackList';
import { Button, EmptyState, Spinner } from '../components/ui';
import { formatDuration, plural, totalDuration } from '../lib/format';
import { useLibrary } from '../store/library';

export type TrackPageKind = 'all' | 'favorites' | 'recent';

const TITLES: Record<TrackPageKind, string> = { all: 'Tracks', favorites: 'Favorites', recent: 'Recently played' };

export function matchesQuery(t: Track, words: string[]) {
  if (!words.length) return true;
  const hay = `${t.title}\n${t.artist}\n${t.album}\n${t.album_artist}\n${t.genre}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function TracksPage({ kind }: { kind: TrackPageKind }) {
  const tracks = useLibrary((s) => s.tracks);
  const favorites = useLibrary((s) => s.favorites);
  const loaded = useLibrary((s) => s.loaded);
  const error = useLibrary((s) => s.error);
  const scan = useLibrary((s) => s.scan);
  const startScan = useLibrary((s) => s.startScan);
  const [filter, setFilter] = useState('');
  const deferred = useDeferredValue(filter);
  useDocumentTitle(TITLES[kind]);

  const list = useMemo(() => {
    let base = tracks;
    if (kind === 'favorites') base = tracks.filter((t) => favorites[t.id] ?? t.is_favorite);
    if (kind === 'recent')
      base = tracks
        .filter((t) => t.last_played_at > 0)
        .sort((a, b) => b.last_played_at - a.last_played_at)
        .slice(0, 500);
    const words = deferred.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? base.filter((t) => matchesQuery(t, words)) : base;
  }, [tracks, favorites, kind, deferred]);

  const subtitle = loaded ? `${plural(list.length, 'track')} · ${formatDuration(totalDuration(list))}` : undefined;

  return (
    <>
      <PageHeader
        title={TITLES[kind]}
        subtitle={subtitle}
        actions={<div className="hidden md:block"><PlayShuffleButtons tracks={list} compact /></div>}
      >
        <div className="flex flex-col gap-3">
          <LibraryTabs />
          <div className="flex items-center gap-2">
            <FilterInput value={filter} onChange={setFilter} placeholder={`Filter ${TITLES[kind].toLowerCase()}`} global className="flex-1 md:max-w-sm" />
            <div className="md:hidden">
              <PlayShuffleButtons tracks={list} compact />
            </div>
          </div>
        </div>
      </PageHeader>

      {!loaded && !error && (
        <div className="flex justify-center py-20">
          <Spinner className="h-8 w-8 text-subtle" />
        </div>
      )}
      {error && (
        <EmptyState icon={<Library size={28} />} title="Couldn't load your library">
          {error}
        </EmptyState>
      )}
      {loaded && tracks.length === 0 && kind === 'all' && (
        <EmptyState icon={<Library size={28} />} title={scan?.scanning ? 'Scanning your music…' : 'Your library is empty'}>
          {scan?.scanning ? (
            <p>
              {scan.scanned_count} / {scan.total_count} files processed.
            </p>
          ) : (
            <>
              <p>Add audio files to your music folder, then scan the library.</p>
              <Button variant="primary" className="mt-4" icon={<RefreshCw size={16} />} onClick={startScan}>
                Scan library
              </Button>
            </>
          )}
        </EmptyState>
      )}
      {loaded && list.length === 0 && kind === 'favorites' && !filter && (
        <EmptyState icon={<Heart size={28} />} title="No favorites yet">
          Tap the heart on any track to keep it here.
        </EmptyState>
      )}
      {loaded && list.length === 0 && kind === 'recent' && !filter && (
        <EmptyState icon={<Clock size={28} />} title="Nothing played yet">
          Tracks you listen to will show up here.
        </EmptyState>
      )}
      {loaded && list.length === 0 && filter && (
        <EmptyState icon={<Library size={28} />} title="No matches">
          Nothing matches “{filter}”.
        </EmptyState>
      )}
      {list.length > 0 && (
        <div className="pb-4 md:px-2">
          <TrackList tracks={list} sortable={kind !== 'recent'} />
        </div>
      )}
    </>
  );
}
