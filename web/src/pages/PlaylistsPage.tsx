import { ListMusic, Pencil, Plus, Trash } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Playlist, Track } from '../api/types';
import { BackButton } from '../components/Common';
import { PageHeader, useDocumentTitle } from '../components/Shell';
import { TrackList } from '../components/TrackList';
import { Button, Cover, EmptyState, IconButton, cx } from '../components/ui';
import { PlayShuffleButtons } from '../components/Common';
import { formatDuration, plural, totalDuration } from '../lib/format';
import { navigate } from '../lib/router';
import { useLibrary } from '../store/library';
import { toast, useUI } from '../store/ui';
import { Loading } from './AlbumsPage';

function Mosaic({ hashes, className }: { hashes: string[]; className?: string }) {
  if (hashes.length < 4) {
    return <Cover hash={hashes[0]} className={cx('aspect-square w-full', className)} rounded="rounded-lg" iconSize={32} />;
  }
  return (
    <div className={cx('grid aspect-square w-full grid-cols-2 overflow-hidden rounded-lg', className)}>
      {hashes.slice(0, 4).map((h) => (
        <Cover key={h} hash={h} className="h-full w-full" rounded="" iconSize={16} />
      ))}
    </div>
  );
}

export function PlaylistsPage() {
  const playlists = useLibrary((s) => s.playlists);
  const loadPlaylists = useLibrary((s) => s.loadPlaylists);
  const openDialog = useUI((s) => s.openPlaylistDialog);
  useDocumentTitle('Playlists');
  useEffect(() => {
    loadPlaylists();
  }, [loadPlaylists]);

  return (
    <>
      <PageHeader
        title="Playlists"
        subtitle={plural(playlists.length, 'playlist')}
        actions={
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => openDialog({ mode: 'create' })} className="px-4">
            New
          </Button>
        }
      />
      {playlists.length === 0 ? (
        <EmptyState icon={<ListMusic size={28} />} title="No playlists yet">
          Create one here, or use “Add to playlist” from any track menu.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-2 gap-1 p-2 sm:grid-cols-3 md:gap-2 md:p-4 lg:grid-cols-4 xl:grid-cols-5">
          {playlists.map((p) => (
            <a
              key={p.id}
              href={`/playlists/${p.id}`}
              onClick={(e) => {
                e.preventDefault();
                navigate(`/playlists/${p.id}`);
              }}
              className="flex min-w-0 flex-col gap-2 rounded-xl p-2 transition-colors hover:bg-hover/50"
            >
              <Mosaic hashes={p.art_hashes} className="shadow-md" />
              <div className="min-w-0 px-0.5">
                <div className="truncate text-sm font-semibold">{p.name}</div>
                <div className="truncate text-xs text-muted">{plural(p.track_count, 'track')}</div>
              </div>
            </a>
          ))}
        </div>
      )}
    </>
  );
}

export function PlaylistDetailPage({ id }: { id: string }) {
  const [data, setData] = useState<{ playlist: Playlist; tracks: Track[] } | null>(null);
  const [error, setError] = useState('');
  const loadPlaylists = useLibrary((s) => s.loadPlaylists);
  const playlists = useLibrary((s) => s.playlists);
  const version = useLibrary((s) => s.version);
  const openDialog = useUI((s) => s.openPlaylistDialog);
  useDocumentTitle(data?.playlist.name ?? 'Playlist');

  const load = useCallback(() => {
    api
      .playlist(id)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [id]);

  // Reload when the playlist summary changes (rename / add from elsewhere).
  const summary = playlists.find((p) => p.id === id);
  useEffect(load, [load, version, summary?.updated_at, summary?.name]);

  const reorder = async (from: number, to: number) => {
    if (!data) return;
    const tracks = data.tracks.slice();
    const [m] = tracks.splice(from, 1);
    tracks.splice(to, 0, m);
    setData({ ...data, tracks });
    try {
      await api.reorderPlaylist(id, tracks.map((t) => t.id));
    } catch (err) {
      toast(`Couldn't reorder: ${(err as Error).message}`, 'error');
      load();
    }
  };

  const remove = async () => {
    if (!data || !window.confirm(`Delete playlist “${data.playlist.name}”?`)) return;
    try {
      await api.deletePlaylist(id);
      await loadPlaylists();
      toast('Playlist deleted');
      navigate('/playlists', { replace: true });
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  return (
    <>
      <PageHeader
        title={data?.playlist.name ?? 'Playlist'}
        back={<BackButton />}
        actions={
          data && (
            <>
              <IconButton
                label="Rename playlist"
                onClick={() => openDialog({ mode: 'rename', id, name: data.playlist.name })}
              >
                <Pencil size={18} />
              </IconButton>
              <IconButton label="Delete playlist" onClick={remove} className="hover:text-danger">
                <Trash size={18} />
              </IconButton>
            </>
          )
        }
      />
      {!data && !error && <Loading />}
      {error && <EmptyState icon={<ListMusic size={28} />} title="Playlist not found">{error}</EmptyState>}
      {data && (
        <>
          <div className="flex flex-col items-center gap-5 px-4 pb-4 pt-6 text-center md:flex-row md:items-end md:px-6 md:text-left">
            <div className="w-48 md:w-52">
              <Mosaic hashes={data.playlist.art_hashes} className="shadow-2xl" />
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              <div className="text-xs font-semibold uppercase tracking-widest text-muted">Playlist</div>
              <h2 className="break-words text-2xl font-extrabold tracking-tight md:text-4xl">{data.playlist.name}</h2>
              <div className="text-sm text-muted">
                {plural(data.tracks.length, 'track')} · {formatDuration(totalDuration(data.tracks))}
              </div>
              <div className="flex justify-center md:justify-start">
                <PlayShuffleButtons tracks={data.tracks} />
              </div>
            </div>
          </div>
          {data.tracks.length === 0 ? (
            <EmptyState icon={<ListMusic size={28} />} title="This playlist is empty">
              Use “Add to playlist” from any track menu.
            </EmptyState>
          ) : (
            <div className="pb-4 md:px-2">
              <TrackList
                tracks={data.tracks}
                onReorder={reorder}
                menuContext={(_t, i) => ({ kind: 'playlist', playlistId: id, position: i, onRemoved: load })}
              />
              <p className="px-4 pt-3 text-xs text-subtle md:px-6">Drag the handles to reorder.</p>
            </div>
          )}
        </>
      )}
    </>
  );
}
