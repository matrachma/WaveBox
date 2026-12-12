import {
  Disc3,
  Heart,
  Info,
  ListEnd,
  ListPlus,
  ListStart,
  Lock,
  MicVocal,
  Plus,
  Trash,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Track } from '../api/types';
import { albumArtistOf, formatBytes, formatDate, formatTime, plural } from '../lib/format';
import { albumPath, artistPath, navigate } from '../lib/router';
import { useIsFavorite, useLibrary } from '../store/library';
import { usePlayer } from '../store/player';
import { toast, useUI } from '../store/ui';
import { AdaptiveMenu, Button, Cover, MenuItem, Sheet, Spinner } from './ui';

/** Global track context menu (bottom sheet on mobile, popover on desktop). */
export function TrackMenu() {
  const menu = useUI((s) => s.menu);
  const close = useUI((s) => s.closeMenu);
  const openAdd = useUI((s) => s.openAddToPlaylist);
  const showInfo = useUI((s) => s.showTrackInfo);
  const playNext = usePlayer((s) => s.playNext);
  const addToQueue = usePlayer((s) => s.addToQueue);
  const removeFromQueue = usePlayer((s) => s.removeFromQueue);
  const toggleFavorite = useLibrary((s) => s.toggleFavorite);
  const loadPlaylists = useLibrary((s) => s.loadPlaylists);
  const t = menu?.track;
  const fav = useIsFavorite(t);
  if (!menu || !t) return null;
  const { ctx } = menu;

  const run = (fn: () => void) => () => {
    close();
    fn();
  };

  return (
    <AdaptiveMenu
      open
      onClose={close}
      anchor={menu.anchor}
      label={`Options for ${t.title}`}
      title={
        <div className="flex min-w-0 items-center gap-3">
          <Cover hash={t.art_hash} className="h-11 w-11" iconSize={16} />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{t.title}</div>
            <div className="truncate text-xs font-normal text-muted">{t.artist}</div>
          </div>
        </div>
      }
    >
      <MenuItem icon={<ListStart size={18} />} onClick={run(() => playNext([t]))}>
        Play next
      </MenuItem>
      <MenuItem icon={<ListEnd size={18} />} onClick={run(() => addToQueue([t]))}>
        Add to queue
      </MenuItem>
      <MenuItem icon={<ListPlus size={18} />} onClick={() => openAdd([t.id])}>
        Add to playlist…
      </MenuItem>
      <MenuItem
        icon={<Heart size={18} fill={fav ? 'currentColor' : 'none'} />}
        active={fav}
        onClick={run(() => toggleFavorite(t))}
      >
        {fav ? 'Remove from favorites' : 'Add to favorites'}
      </MenuItem>
      <MenuItem icon={<Disc3 size={18} />} onClick={run(() => navigate(albumPath(t.album, albumArtistOf(t))))}>
        Go to album
      </MenuItem>
      <MenuItem icon={<MicVocal size={18} />} onClick={run(() => navigate(artistPath(t.artist)))}>
        Go to artist
      </MenuItem>
      <MenuItem icon={<Info size={18} />} onClick={() => showInfo(t)}>
        Track info
      </MenuItem>
      {ctx.kind === 'playlist' && ctx.playlistId && (
        <MenuItem
          danger
          icon={<Trash size={18} />}
          onClick={run(async () => {
            try {
              await api.removeFromPlaylist(ctx.playlistId!, t.id, ctx.position);
              ctx.onRemoved?.();
              loadPlaylists();
              toast('Removed from playlist');
            } catch (err) {
              toast(`Couldn't remove: ${(err as Error).message}`, 'error');
            }
          })}
        >
          Remove from this playlist
        </MenuItem>
      )}
      {ctx.kind === 'queue' && ctx.queueUid && (
        <MenuItem danger icon={<X size={18} />} onClick={run(() => removeFromQueue(ctx.queueUid!))}>
          Remove from queue
        </MenuItem>
      )}
    </AdaptiveMenu>
  );
}

export function AddToPlaylistDialog() {
  const ids = useUI((s) => s.addToPlaylist);
  const close = useUI((s) => s.closeAddToPlaylist);
  const openDialog = useUI((s) => s.openPlaylistDialog);
  const playlists = useLibrary((s) => s.playlists);
  const loadPlaylists = useLibrary((s) => s.loadPlaylists);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (ids) loadPlaylists();
  }, [ids, loadPlaylists]);

  const add = async (id: string, name: string) => {
    if (!ids) return;
    setBusy(id);
    try {
      await api.addToPlaylist(id, ids);
      toast(`Added ${ids.length === 1 ? '1 track' : plural(ids.length, 'track')} to ${name}`);
      loadPlaylists();
      close();
    } catch (err) {
      toast(`Couldn't add: ${(err as Error).message}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet open={!!ids} onClose={close} title="Add to playlist">
      <div className="px-2 pb-3">
        <MenuItem
          icon={<Plus size={18} />}
          onClick={() => {
            const trackIds = ids ?? [];
            close();
            // Let the sheet's history entry pop before opening the next one.
            setTimeout(() => openDialog({ mode: 'create', trackIds }), 50);
          }}
        >
          New playlist…
        </MenuItem>
        {playlists.map((p) => (
          <MenuItem
            key={p.id}
            icon={<Cover hash={p.art_hashes[0]} className="h-9 w-9" iconSize={14} />}
            onClick={() => add(p.id, p.name)}
            hint={busy === p.id ? <Spinner className="h-4 w-4" /> : plural(p.track_count, 'track')}
          >
            {p.name}
          </MenuItem>
        ))}
        {playlists.length === 0 && <p className="px-3 py-4 text-sm text-muted">No playlists yet.</p>}
      </div>
    </Sheet>
  );
}

export function PlaylistDialog() {
  const dialog = useUI((s) => s.playlistDialog);
  const setDialog = useUI((s) => s.openPlaylistDialog);
  const loadPlaylists = useLibrary((s) => s.loadPlaylists);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (dialog) setName(dialog.mode === 'rename' ? dialog.name : '');
  }, [dialog]);

  const close = () => setDialog(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dialog || !name.trim()) return;
    setBusy(true);
    try {
      if (dialog.mode === 'create') {
        const p = await api.createPlaylist(name.trim(), dialog.trackIds ?? []);
        toast(`Created “${p.name}”`);
        close();
        await loadPlaylists();
        if (!dialog.trackIds?.length) setTimeout(() => navigate(`/playlists/${p.id}`), 60);
      } else {
        await api.renamePlaylist(dialog.id, name.trim());
        toast('Playlist renamed');
        close();
        await loadPlaylists();
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={!!dialog} onClose={close} title={dialog?.mode === 'rename' ? 'Rename playlist' : 'New playlist'}>
      <form onSubmit={submit} className="flex flex-col gap-4 px-5 pb-5 pt-1">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">Name</span>
          <input
            autoFocus
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
            placeholder="My playlist"
            className="min-h-[44px] rounded-lg border border-line bg-elevated px-3 text-base text-fg placeholder:text-subtle focus:border-accent focus:outline-none"
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!name.trim() || busy}>
            {dialog?.mode === 'rename' ? 'Save' : 'Create'}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

export function TrackInfoDialog() {
  const t = useUI((s) => s.trackInfo);
  const close = () => useUI.getState().showTrackInfo(null);
  const live: Track | null = useLibrary((s) => (t ? (s.byId[t.id] ?? t) : null));
  const rows: [string, string][] = live
    ? [
        ['Title', live.title],
        ['Artist', live.artist],
        ['Album', live.album],
        ['Album artist', live.album_artist || '—'],
        ['Track', live.track_num ? String(live.track_num) : '—'],
        ['Disc', live.disc_num ? String(live.disc_num) : '—'],
        ['Year', live.year ? String(live.year) : '—'],
        ['Genre', live.genre || '—'],
        ['Duration', live.duration_sec ? formatTime(live.duration_sec) : 'Unknown'],
        ['Format', live.format.toUpperCase()],
        ['File size', formatBytes(live.file_size)],
        ['Plays', String(live.play_count)],
        ['Last played', formatDate(live.last_played_at)],
        ['Added', formatDate(live.created_at)],
        ['Path', live.path],
      ]
    : [];
  return (
    <Sheet open={!!t} onClose={close} title="Track info" wide>
      {live && (
        <div className="px-5 pb-5">
          <div className="mb-4 flex items-center gap-4">
            <Cover hash={live.art_hash} className="h-20 w-20" rounded="rounded-lg" iconSize={28} />
            <div className="min-w-0">
              <div className="truncate text-lg font-semibold">{live.title}</div>
              <div className="truncate text-sm text-muted">{live.artist}</div>
            </div>
          </div>
          <dl className="grid grid-cols-[110px_1fr] gap-x-4 gap-y-2 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="min-w-0 break-words text-fg">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Sheet>
  );
}

export function LoginModal({ onSuccess }: { onSuccess: () => void }) {
  const open = useUI((s) => s.loginOpen);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.verifyPin(pin);
      setPin('');
      useUI.getState().setLoginOpen(false);
      onSuccess();
    } catch (err) {
      setError((err as Error).message || 'Incorrect PIN');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-canvas p-6">
      <form
        onSubmit={submit}
        className="flex w-full max-w-xs flex-col items-center gap-5 text-center"
        aria-labelledby="login-title"
      >
        <img src="/icons/icon-192.png" alt="" className="h-16 w-16 rounded-2xl" />
        <div>
          <h1 id="login-title" className="text-xl font-semibold">
            WaveBox is locked
          </h1>
          <p className="mt-1 text-sm text-muted">Enter your PIN to continue.</p>
        </div>
        <label className="w-full">
          <span className="sr-only">PIN</span>
          <input
            autoFocus
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            className="min-h-[48px] w-full rounded-xl border border-line bg-elevated px-4 text-center text-lg tracking-[0.4em] text-fg focus:border-accent focus:outline-none"
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button variant="primary" type="submit" className="w-full" disabled={!pin || busy} icon={<Lock size={16} />}>
          Unlock
        </Button>
      </form>
    </div>
  );
}

export function Toaster() {
  const toasts = useUI((s) => s.toasts);
  const dismiss = useUI((s) => s.dismissToast);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(140px+env(safe-area-inset-bottom))] z-[70] flex flex-col items-center gap-2 px-4 md:bottom-24"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => dismiss(t.id)}
          className={
            'pointer-events-auto max-w-sm animate-fade-in rounded-full px-4 py-2.5 text-sm font-medium shadow-xl ' +
            (t.tone === 'error' ? 'bg-danger text-white' : 'bg-fg text-canvas')
          }
        >
          {t.message}
        </button>
      ))}
    </div>
  );
}
