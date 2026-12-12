import { Search } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { Album, Artist, Track } from '../api/types';
import { AlbumGrid, ArtistRow, FilterInput, SectionTitle } from '../components/Common';
import { PageHeader, useDocumentTitle } from '../components/Shell';
import { TrackList } from '../components/TrackList';
import { EmptyState, Spinner } from '../components/ui';
import { navigate, useQueryParam } from '../lib/router';
import { useIsDesktop } from '../hooks/useMediaQuery';

interface Results {
  q: string;
  tracks: Track[];
  totalTracks: number;
  albums: Album[];
  artists: Artist[];
}

export function SearchPage() {
  const initial = useQueryParam('q');
  const [q, setQ] = useState(initial);
  const deferred = useDeferredValue(q.trim());
  const [results, setResults] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const desktop = useIsDesktop();
  useDocumentTitle('Search');

  // Keep the query in the URL (replace, so typing doesn't spam history).
  useEffect(() => {
    const t = setTimeout(() => {
      const url = deferred ? `/search?q=${encodeURIComponent(deferred)}` : '/search';
      if (location.pathname + location.search !== url) navigate(url, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [deferred]);

  useEffect(() => {
    if (!deferred) {
      setResults(null);
      return;
    }
    const ac = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const [tracks, albums, artists] = await Promise.all([
          api.tracks({ q: deferred, limit: 100 }, ac.signal),
          api.albums({ q: deferred }, ac.signal),
          api.artists({ q: deferred }, ac.signal),
        ]);
        setResults({ q: deferred, tracks: tracks.items, totalTracks: tracks.total, albums: albums.items, artists: artists.items });
      } catch {
        /* aborted or failed */
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [deferred]);

  const empty = results && !results.tracks.length && !results.albums.length && !results.artists.length;
  const albums = useMemo(() => results?.albums.slice(0, desktop ? 10 : 6) ?? [], [results, desktop]);

  return (
    <>
      <PageHeader title="Search">
        <FilterInput
          value={q}
          onChange={setQ}
          placeholder="Songs, artists, albums"
          global
          autoFocus={desktop || !initial}
          className="md:max-w-lg"
        />
      </PageHeader>
      {loading && !results && (
        <div className="flex justify-center py-16">
          <Spinner className="h-7 w-7 text-subtle" />
        </div>
      )}
      {!q.trim() && (
        <EmptyState icon={<Search size={28} />} title="Search your library">
          Find tracks by title, artist, album or genre.
        </EmptyState>
      )}
      {empty && (
        <EmptyState icon={<Search size={28} />} title="No results">
          Nothing matches “{results.q}”.
        </EmptyState>
      )}
      {results && results.artists.length > 0 && (
        <>
          <SectionTitle>Artists</SectionTitle>
          <div className="grid grid-cols-1 lg:grid-cols-2">
            {results.artists.slice(0, 6).map((a) => (
              <ArtistRow key={a.name} artist={a} />
            ))}
          </div>
        </>
      )}
      {albums.length > 0 && (
        <>
          <SectionTitle>Albums</SectionTitle>
          <AlbumGrid albums={albums} />
        </>
      )}
      {results && results.tracks.length > 0 && (
        <>
          <SectionTitle>
            Tracks
            {results.totalTracks > results.tracks.length && (
              <span className="ml-2 text-sm font-normal text-muted">
                showing {results.tracks.length} of {results.totalTracks}
              </span>
            )}
          </SectionTitle>
          <div className="pb-4 md:px-2">
            <TrackList tracks={results.tracks} />
          </div>
        </>
      )}
    </>
  );
}
