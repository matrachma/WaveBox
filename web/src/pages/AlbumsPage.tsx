import { Disc3, MicVocal } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { Album, Artist, Track } from '../api/types';
import {
  AlbumGrid,
  ArtistRow,
  BackButton,
  FilterInput,
  LibraryTabs,
  PlayShuffleButtons,
  SectionTitle,
} from '../components/Common';
import { PageHeader, useDocumentTitle } from '../components/Shell';
import { TrackList } from '../components/TrackList';
import { Chip, Cover, EmptyState, Spinner } from '../components/ui';
import { formatDuration, plural, totalDuration } from '../lib/format';
import { artistPath, navigate } from '../lib/router';
import { useLibrary } from '../store/library';

function useLibraryVersion() {
  return useLibrary((s) => s.version);
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function AlbumsPage() {
  const [albums, setAlbums] = useState<Album[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<'name' | 'artist' | 'year'>('name');
  const deferred = useDeferredValue(filter);
  const version = useLibraryVersion();
  useDocumentTitle('Albums');

  useEffect(() => {
    const ac = new AbortController();
    api
      .albums({}, ac.signal)
      .then((r) => setAlbums(r.items))
      .catch((e) => !ac.signal.aborted && setError(e.message));
    return () => ac.abort();
  }, [version]);

  const list = useMemo(() => {
    if (!albums) return [];
    const words = deferred.toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = words.length
      ? albums.filter((a) => words.every((w) => `${a.name}\n${a.artist}`.toLowerCase().includes(w)))
      : albums.slice();
    if (sort === 'artist') filtered.sort((a, b) => collator.compare(a.artist, b.artist) || collator.compare(a.name, b.name));
    if (sort === 'year') filtered.sort((a, b) => b.year - a.year || collator.compare(a.name, b.name));
    return filtered;
  }, [albums, deferred, sort]);

  return (
    <>
      <PageHeader title="Albums" subtitle={albums ? plural(list.length, 'album') : undefined}>
        <div className="flex flex-col gap-3">
          <LibraryTabs />
          <div className="flex flex-wrap items-center gap-2">
            <FilterInput value={filter} onChange={setFilter} placeholder="Filter albums" global className="min-w-[200px] flex-1 md:max-w-sm" />
            <div className="flex gap-1.5" role="group" aria-label="Sort albums">
              {(['name', 'artist', 'year'] as const).map((s) => (
                <Chip key={s} active={sort === s} onClick={() => setSort(s)}>
                  {s === 'name' ? 'A–Z' : s === 'artist' ? 'Artist' : 'Year'}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      </PageHeader>
      {!albums && !error && <Loading />}
      {error && <EmptyState icon={<Disc3 size={28} />} title="Couldn't load albums">{error}</EmptyState>}
      {albums && list.length === 0 && <EmptyState icon={<Disc3 size={28} />} title="No albums" />}
      <div className="py-3">
        <AlbumGrid albums={list} />
      </div>
    </>
  );
}

export function Loading() {
  return (
    <div className="flex justify-center py-20">
      <Spinner className="h-8 w-8 text-subtle" />
    </div>
  );
}

function Hero({
  art,
  round,
  kicker,
  title,
  subtitle,
  tracks,
  extra,
}: {
  art?: string;
  round?: boolean;
  kicker: string;
  title: string;
  subtitle: React.ReactNode;
  tracks: Track[];
  extra?: React.ReactNode;
}) {
  return (
    <div className="relative overflow-hidden">
      {art && (
        <div
          aria-hidden="true"
          className="absolute inset-0 scale-150 bg-cover bg-center opacity-30 blur-3xl"
          style={{ backgroundImage: `url(${api.artUrl(art)})` }}
        />
      )}
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-transparent to-canvas" />
      <div className="relative flex flex-col items-center gap-5 px-4 pb-4 pt-6 text-center md:flex-row md:items-end md:px-6 md:pt-8 md:text-left">
        <Cover
          hash={art}
          className="h-48 w-48 shadow-2xl md:h-52 md:w-52"
          rounded={round ? 'rounded-full' : 'rounded-xl'}
          iconSize={56}
        />
        <div className="flex min-w-0 flex-col gap-3">
          <div className="text-xs font-semibold uppercase tracking-widest text-muted">{kicker}</div>
          <h2 className="break-words text-2xl font-extrabold tracking-tight md:text-4xl">{title}</h2>
          <div className="text-sm text-muted">{subtitle}</div>
          <div className="flex flex-wrap items-center justify-center gap-2 md:justify-start">
            <PlayShuffleButtons tracks={tracks} />
            {extra}
          </div>
        </div>
      </div>
    </div>
  );
}

export function AlbumDetailPage({ name, artist }: { name: string; artist: string }) {
  const [data, setData] = useState<{ album: Album; tracks: Track[] } | null>(null);
  const [error, setError] = useState('');
  const version = useLibraryVersion();
  useDocumentTitle(name);

  useEffect(() => {
    setData(null);
    setError('');
    api
      .album(name, artist || undefined)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [name, artist, version]);

  const multiDisc = useMemo(() => new Set(data?.tracks.map((t) => t.disc_num || 1)).size > 1, [data]);

  return (
    <>
      <PageHeader title={data?.album.name ?? name} subtitle={data?.album.artist ?? artist} back={<BackButton />} />
      {!data && !error && <Loading />}
      {error && <EmptyState icon={<Disc3 size={28} />} title="Album not found">{error}</EmptyState>}
      {data && (
        <>
          <Hero
            art={data.album.art_hash}
            kicker="Album"
            title={data.album.name}
            subtitle={
              <>
                <button
                  type="button"
                  className="font-semibold text-fg hover:underline"
                  onClick={() => navigate(artistPath(data.album.artist))}
                >
                  {data.album.artist}
                </button>
                {data.album.year ? ` · ${data.album.year}` : ''} · {plural(data.tracks.length, 'track')} ·{' '}
                {formatDuration(totalDuration(data.tracks))}
                {multiDisc ? ' · multi-disc' : ''}
              </>
            }
            tracks={data.tracks}
          />
          <div className="pb-4 md:px-2">
            <TrackList tracks={data.tracks} numbering="track" showAlbum={false} showArt={false} sortable />
          </div>
        </>
      )}
    </>
  );
}

export function ArtistsPage() {
  const [artists, setArtists] = useState<Artist[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const deferred = useDeferredValue(filter);
  const version = useLibraryVersion();
  useDocumentTitle('Artists');

  useEffect(() => {
    const ac = new AbortController();
    api
      .artists({}, ac.signal)
      .then((r) => setArtists(r.items))
      .catch((e) => !ac.signal.aborted && setError(e.message));
    return () => ac.abort();
  }, [version]);

  const list = useMemo(() => {
    if (!artists) return [];
    const q = deferred.toLowerCase().trim();
    return q ? artists.filter((a) => a.name.toLowerCase().includes(q)) : artists;
  }, [artists, deferred]);

  return (
    <>
      <PageHeader title="Artists" subtitle={artists ? plural(list.length, 'artist') : undefined}>
        <div className="flex flex-col gap-3">
          <LibraryTabs />
          <FilterInput value={filter} onChange={setFilter} placeholder="Filter artists" global className="md:max-w-sm" />
        </div>
      </PageHeader>
      {!artists && !error && <Loading />}
      {error && <EmptyState icon={<MicVocal size={28} />} title="Couldn't load artists">{error}</EmptyState>}
      {artists && list.length === 0 && <EmptyState icon={<MicVocal size={28} />} title="No artists" />}
      <div className="grid grid-cols-1 py-2 lg:grid-cols-2 2xl:grid-cols-3">
        {list.map((a) => (
          <ArtistRow key={a.name} artist={a} />
        ))}
      </div>
    </>
  );
}

export function ArtistDetailPage({ name }: { name: string }) {
  const [data, setData] = useState<{ artist: Artist; albums: Album[]; tracks: Track[] } | null>(null);
  const [error, setError] = useState('');
  const version = useLibraryVersion();
  useDocumentTitle(name);

  useEffect(() => {
    setData(null);
    setError('');
    api
      .artist(name)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [name, version]);

  return (
    <>
      <PageHeader title={data?.artist.name ?? name} back={<BackButton />} />
      {!data && !error && <Loading />}
      {error && <EmptyState icon={<MicVocal size={28} />} title="Artist not found">{error}</EmptyState>}
      {data && (
        <>
          <Hero
            art={data.artist.art_hash}
            round
            kicker="Artist"
            title={data.artist.name}
            subtitle={`${plural(data.albums.length, 'album')} · ${plural(data.tracks.length, 'track')} · ${formatDuration(
              totalDuration(data.tracks),
            )}`}
            tracks={data.tracks}
          />
          {data.albums.length > 0 && (
            <>
              <SectionTitle>Albums</SectionTitle>
              <AlbumGrid albums={data.albums} />
            </>
          )}
          <SectionTitle>All tracks</SectionTitle>
          <div className="pb-4 md:px-2">
            <TrackList tracks={data.tracks} sortable />
          </div>
        </>
      )}
    </>
  );
}
