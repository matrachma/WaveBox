import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioLines, Library, ListMusic, Search, Settings, Heart, Clock3, FolderOpen, User, Disc3,
  Play, Plus, RefreshCw, Lock, X, Trash2, Pencil, ArrowLeft, Gauge, Moon,
} from 'lucide-react';
import { api, Album, ApiError, Artist, Folder, Playlist, ScanStatus, Track } from './api/client';
import { usePlayer, wireAudio } from './store/player';
import { Artwork, SortSelect, TrackContextMenu, TrackRow } from './components/TrackList';
import { DesktopBar, FullPlayer, MiniPlayer, QueueDrawer, AddToPlaylistModal } from './components/Player';
import { isEditableTarget, useIsDesktop } from './hooks/hooks';

type View =
  | { kind: 'tracks' } | { kind: 'favorites' } | { kind: 'recent' }
  | { kind: 'albums' } | { kind: 'artists' } | { kind: 'folders' }
  | { kind: 'search'; q: string }
  | { kind: 'album'; name: string } | { kind: 'artist'; name: string }
  | { kind: 'folder'; path: string; name: string }
  | { kind: 'playlists' } | { kind: 'playlist'; id: string }
  | { kind: 'settings' };

type MenuCtx = { track: Track; list: Track[]; index: number } | null;

function DesktopSidebar({ view, go, playlists, onNewPlaylist }: { view: View; go: (v: View) => void; playlists: Playlist[]; onNewPlaylist: () => void }) {
  const item = (active: boolean) => `flex items-center gap-3 px-3 min-h-[44px] rounded-lg text-sm w-full text-left ${active ? 'bg-zinc-800 text-white font-medium' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100'}`;
  const is = (k: View['kind']) => view.kind === k;
  return (
    <aside className="hidden md:flex flex-col w-60 shrink-0 border-r border-zinc-800 bg-zinc-950 h-full overflow-y-auto pb-24">
      <div className="flex items-center gap-2.5 px-4 h-16 shrink-0"><span className="w-9 h-9 rounded-xl bg-amber-400 text-zinc-950 flex items-center justify-center"><AudioLines size={22} /></span><span className="text-lg font-bold tracking-tight">WaveBox</span></div>
      <nav className="px-3 space-y-1" aria-label="Library">
        <button className={item(is('tracks'))} onClick={() => go({ kind: 'tracks' })}><Library size={19} /> Tracks</button>
        <button className={item(is('albums') || is('album'))} onClick={() => go({ kind: 'albums' })}><Disc3 size={19} /> Albums</button>
        <button className={item(is('artists') || is('artist'))} onClick={() => go({ kind: 'artists' })}><User size={19} /> Artists</button>
        <button className={item(is('folders') || is('folder'))} onClick={() => go({ kind: 'folders' })}><FolderOpen size={19} /> Folders</button>
        <button className={item(is('favorites'))} onClick={() => go({ kind: 'favorites' })}><Heart size={19} /> Favorites</button>
        <button className={item(is('recent'))} onClick={() => go({ kind: 'recent' })}><Clock3 size={19} /> Recently Played</button>
        <button className={item(is('playlists') || is('playlist'))} onClick={() => go({ kind: 'playlists' })}><ListMusic size={19} /> Playlists</button>
      </nav>
      <div className="px-3 mt-6">
        <div className="flex items-center justify-between px-2 mb-2"><span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Your Playlists</span>
          <button onClick={onNewPlaylist} aria-label="New playlist" className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-zinc-800 text-zinc-400"><Plus size={17} /></button></div>
        <div className="space-y-1">
          {playlists.map((pl) => <button key={pl.id} onClick={() => go({ kind: 'playlist', id: pl.id })} className={item(view.kind === 'playlist' && view.id === pl.id)}><ListMusic size={17} className="shrink-0" /><span className="truncate">{pl.name}</span><span className="ml-auto text-xs text-zinc-500">{pl.track_count}</span></button>)}
          {playlists.length === 0 && <p className="text-xs text-zinc-600 px-2">None yet</p>}
        </div>
      </div>
      <div className="mt-auto px-3 pt-6"><button className={item(is('settings'))} onClick={() => go({ kind: 'settings' })}><Settings size={19} /> Settings</button></div>
    </aside>
  );
}

function MobileNav({ view, go }: { view: View; go: (v: View) => void }) {
  const tab = (active: boolean) => `flex flex-col items-center justify-center gap-0.5 flex-1 min-h-[56px] text-[11px] ${active ? 'text-amber-400' : 'text-zinc-400'}`;
  const isL = ['tracks', 'albums', 'artists', 'folders', 'favorites', 'recent', 'album', 'artist', 'folder'].includes(view.kind);
  return (
    <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-zinc-950/95 backdrop-blur border-t border-zinc-800 flex pb-[env(safe-area-inset-bottom)]" aria-label="Primary">
      <button className={tab(isL)} onClick={() => go({ kind: 'tracks' })} aria-current={isL ? 'page' : undefined}><Library size={22} />Library</button>
      <button className={tab(view.kind === 'playlists' || view.kind === 'playlist')} onClick={() => go({ kind: 'playlists' })} aria-current={view.kind === 'playlists' ? 'page' : undefined}><ListMusic size={22} />Playlists</button>
      <button className={tab(view.kind === 'search')} onClick={() => go({ kind: 'search', q: '' })}><Search size={22} />Search</button>
      <button className={tab(view.kind === 'settings')} onClick={() => go({ kind: 'settings' })}><Settings size={22} />Settings</button>
    </nav>
  );
}

export default function App() {
  const isDesktop = useIsDesktop();
  const player = usePlayer();
  const [view, setView] = useState<View>({ kind: 'tracks' });
  const [pinRequired, setPinRequired] = useState(false);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sort, setSort] = useState('');
  const [query, setQuery] = useState('');
  const [albums, setAlbums] = useState<Album[]>([]);
  const [artists, setArtists] = useState<Artist[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [currentPlaylist, setCurrentPlaylist] = useState<{ playlist: Playlist; tracks: Track[] } | null>(null);
  const [scan, setScan] = useState<ScanStatus | null>(null);
  const [menu, setMenu] = useState<MenuCtx>(null);
  const [addToPl, setAddToPl] = useState<Track | null>(null);
  const [fullOpen, setFullOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [newPlName, setNewPlName] = useState<string | null>(null);
  const [renamePl, setRenamePl] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(''), 2600); }, []);

  const go = useCallback((v: View) => { setView(v); setMenu(null); }, []);

  const loadPlaylists = useCallback(() => { api.playlists().then(setPlaylists).catch(() => {}); }, []);

  const refreshScan = useCallback(() => { api.scanStatus().then(setScan).catch(() => {}); }, []);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      if (view.kind === 'tracks') { const r = await api.tracks({ sort: sort || undefined }); setTracks(r.tracks); setTotal(r.total); }
      else if (view.kind === 'favorites') { const r = await api.tracks({ favorite: true, sort: sort || undefined }); setTracks(r.tracks); setTotal(r.total); }
      else if (view.kind === 'recent') { const r = await api.tracks({ recent: true, limit: 100 }); setTracks(r.tracks); setTotal(r.total); }
      else if (view.kind === 'albums') { setAlbums(await api.albums()); }
      else if (view.kind === 'artists') { setArtists(await api.artists()); }
      else if (view.kind === 'folders') { setFolders(await api.folders()); }
      else if (view.kind === 'album') { const r = await api.album(view.name); setTracks(r.tracks); setTotal(r.total); }
      else if (view.kind === 'artist') { const r = await api.artist(view.name); setTracks(r.tracks); setTotal(r.total); }
      else if (view.kind === 'folder') { const r = await api.tracks({ folder: view.path === '.' ? '' : view.path, sort: sort || undefined, limit: 1000 }); setTracks(r.tracks); setTotal(r.total); }
      else if (view.kind === 'search') { const q = view.q.trim(); if (q) { const r = await api.tracks({ q, limit: 200 }); setTracks(r.tracks); setTotal(r.total); } else { setTracks([]); setTotal(0); } }
      else if (view.kind === 'playlist') { const r = await api.playlistTracks(view.id); setCurrentPlaylist(r); setTracks(r.tracks); setTotal(r.tracks.length); }
      setPinRequired(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setPinRequired(true);
      else setError(e instanceof Error ? e.message : 'Failed to load');
    } finally { setLoading(false); }
  }, [view, sort]);

  useEffect(() => { wireAudio(); player.restore(); // eslint-disable-next-line
  }, []);
  useEffect(() => { if (!pinRequired) load(); }, [load, pinRequired]);
  useEffect(() => { loadPlaylists(); refreshScan(); }, [loadPlaylists, refreshScan]);

  // Poll scan status while scanning
  useEffect(() => {
    if (scan?.state !== 'scanning') return;
    const id = setInterval(() => { api.scanStatus().then((s) => { setScan(s); if (s.state !== 'scanning') { load(); loadPlaylists(); } }).catch(() => {}); }, 1500);
    return () => clearInterval(id);
  }, [scan?.state, load, loadPlaylists]);

  // Keyboard shortcuts (desktop)
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const k = e.key;
      if (k === 'Escape') { setQueueOpen(false); setFullOpen(false); setMenu(null); setAddToPl(null); return; }
      if (!isDesktop && view.kind !== 'search') { /* still allow on mobile hardware keyboards */ }
      const p = usePlayer.getState();
      if (k === ' ') { e.preventDefault(); p.togglePlay(); }
      else if (k === 'ArrowRight' || k === 'l' || k === 'L') { if (e.shiftKey && k === 'ArrowRight') p.next(true); else p.seek(p.currentTime + 10); }
      else if (k === 'ArrowLeft' || k === 'j' || k === 'J') { if (e.shiftKey && k === 'ArrowLeft') p.prev(); else p.seek(p.currentTime - 10); }
      else if (k === 'n' || k === 'N') p.next(true);
      else if (k === 'p' || k === 'P') p.prev();
      else if (k === 'ArrowUp') { e.preventDefault(); p.setVolume(p.volume + 0.05); }
      else if (k === 'ArrowDown') { e.preventDefault(); p.setVolume(p.volume - 0.05); }
      else if (k === 'm' || k === 'M') p.toggleMute();
      else if (k === '/') { e.preventDefault(); go({ kind: 'search', q: '' }); setTimeout(() => searchRef.current?.focus(), 50); }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [isDesktop, go, view.kind]);

  const toggleFav = async (t: Track) => {
    try {
      const updated = await api.toggleFavorite(t.id);
      const patch = (list: Track[]) => list.map((x) => (x.id === t.id ? updated : x));
      setTracks(patch(tracks)); setMenu(null);
      // also patch queue copy so player heart reflects
      const p = usePlayer.getState();
      if (p.currentTrack?.id === t.id) usePlayer.setState({ currentTrack: updated, queue: p.queue.map((x) => (x.id === t.id ? updated : x)) });
      if (view.kind === 'favorites' && !updated.is_favorite) load();
    } catch { showToast('Could not update favorite'); }
  };

  const submitPin = async () => {
    try { await api.verifyPin(pin); setPinRequired(false); setPinError(''); showToast('Unlocked'); load(); loadPlaylists(); }
    catch { setPinError('Incorrect PIN'); }
  };

  const triggerScan = async () => { try { const s = await api.scan(); setScan(s); showToast('Scan started'); } catch { showToast('Could not start scan'); } };

  const createPlaylist = async () => {
    const name = (newPlName || '').trim(); if (!name) return;
    try { const pl = await api.createPlaylist(name); setNewPlName(null); await loadPlaylists(); go({ kind: 'playlist', id: pl.id }); showToast(`Created “${name}”`); }
    catch { showToast('Could not create playlist'); }
  };

  const title = (): string => {
    switch (view.kind) {
      case 'tracks': return 'Your Music'; case 'favorites': return 'Favorites'; case 'recent': return 'Recently Played';
      case 'albums': return 'Albums'; case 'artists': return 'Artists'; case 'folders': return 'Folders';
      case 'search': return 'Search'; case 'settings': return 'Settings'; case 'playlists': return 'Playlists';
      case 'album': return view.name; case 'artist': return view.name; case 'folder': return view.name;
      case 'playlist': return currentPlaylist?.playlist.name || 'Playlist';
    }
  };

  const isTrackView = ['tracks', 'favorites', 'recent', 'album', 'artist', 'folder', 'search', 'playlist'].includes(view.kind);
  const showSort = ['tracks', 'favorites', 'folder'].includes(view.kind);

  return (
    <div className="flex h-full overflow-hidden bg-zinc-950">
      <DesktopSidebar view={view} go={go} playlists={playlists} onNewPlaylist={() => setNewPlName('')} />

      <main className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        {/* Header: mobile brand + search affordance / desktop search */}
        <header className="shrink-0 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur z-30">
          <div className="flex items-center gap-3 px-4 h-16 max-w-6xl mx-auto w-full">
            <span className="md:hidden w-9 h-9 rounded-xl bg-amber-400 text-zinc-950 flex items-center justify-center shrink-0"><AudioLines size={22} /></span>
            <span className="md:hidden font-bold text-lg">WaveBox</span>
            <div className="hidden md:flex flex-1 max-w-md relative">
              <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" aria-hidden />
              <input ref={searchRef} value={view.kind === 'search' ? view.q : query}
                onChange={(e) => { setQuery(e.target.value); go({ kind: 'search', q: e.target.value }); }}
                onFocus={() => { if (view.kind !== 'search') go({ kind: 'search', q: query }); }}
                placeholder="Search tracks, artists, albums…  ( / )" aria-label="Search"
                className="w-full bg-zinc-900 border border-zinc-800 rounded-full pl-9 pr-4 py-2.5 min-h-[44px] placeholder:text-zinc-500" />
            </div>
            <div className="ml-auto flex items-center gap-1">
              {scan?.state === 'scanning' && <span className="hidden sm:flex items-center gap-2 text-xs text-amber-400 px-2"><RefreshCw size={14} className="animate-spin" /> Scanning {scan.total_count}…</span>}
              <button onClick={triggerScan} aria-label="Rescan library" className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 text-zinc-300"><RefreshCw size={19} /></button>
            </div>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto pb-36 md:pb-28">
          <div className="max-w-6xl mx-auto px-4 py-5 w-full">
            {(view.kind === 'album' || view.kind === 'artist' || view.kind === 'folder' || view.kind === 'playlist' || view.kind === 'search') && (
              <button onClick={() => go(view.kind === 'album' ? { kind: 'albums' } : view.kind === 'artist' ? { kind: 'artists' } : view.kind === 'folder' ? { kind: 'folders' } : view.kind === 'playlist' ? { kind: 'playlists' } : { kind: 'tracks' })} className="flex items-center gap-1 text-sm text-zinc-400 hover:text-white min-h-[44px]"><ArrowLeft size={17} /> Back</button>
            )}
            <div className="flex items-end justify-between gap-3 flex-wrap">
              <div>
                <h1 className="text-2xl md:text-3xl font-bold tracking-tight">{title()}</h1>
                {isTrackView && tracks.length > 0 && <p className="text-sm text-zinc-500 mt-1">{total} tracks{sort ? '' : ''}</p>}
                {view.kind === 'album' && tracks[0] && <p className="text-zinc-400 mt-1">{tracks[0].artist}{tracks[0].year ? ` • ${tracks[0].year}` : ''}</p>}
                {view.kind === 'artist' && <p className="text-zinc-400 mt-1">{total} tracks</p>}
              </div>
              <div className="flex items-center gap-2">
                {showSort && <SortSelect value={sort} onChange={setSort} />}
                {isTrackView && tracks.length > 0 && (
                  <>
                    <button onClick={() => player.playList(tracks, 0)} className="flex items-center gap-2 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold rounded-full px-5 min-h-[44px]"><Play size={18} className="fill-current" /> Play</button>
                    <button onClick={() => { player.setShuffle(true); player.playList(tracks, 0); }} aria-label="Play shuffled" className="w-11 h-11 flex items-center justify-center rounded-full border border-zinc-800 hover:bg-zinc-900 text-zinc-200"><RefreshCw size={0} className="hidden" /><span className="text-sm font-bold">⇄</span></button>
                  </>
                )}
              </div>
            </div>

            {view.kind === 'search' && (
              <div className="relative mt-4 md:hidden">
                <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" aria-hidden />
                <input ref={view.kind === 'search' ? undefined : undefined} autoFocus value={view.q} onChange={(e) => go({ kind: 'search', q: e.target.value })} placeholder="Search your library…" aria-label="Search library"
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-full pl-10 pr-4 py-3 min-h-[48px]" />
              </div>
            )}

            {error && <div className="mt-4 rounded-xl border border-red-900 bg-red-950/40 text-red-300 px-4 py-3 text-sm" role="alert">{error} <button className="underline ml-2" onClick={load}>Retry</button></div>}
            {loading && <div className="mt-10 flex justify-center" aria-live="polite"><RefreshCw className="animate-spin text-amber-400" /></div>}

            {!loading && (
              <>
                {isTrackView && tracks.length === 0 && !error && (
                  <div className="text-center py-16 text-zinc-500">
                    <AudioLines size={40} className="mx-auto mb-3 text-zinc-700" />
                    <p className="font-medium text-zinc-400">{view.kind === 'favorites' ? 'No favorites yet — tap ♥ on a track.' : view.kind === 'search' ? 'Type to search your library.' : view.kind === 'recent' ? 'Nothing played yet.' : view.kind === 'playlist' ? 'This playlist is empty. Add tracks with +.' : 'No tracks found.'}</p>
                    {view.kind === 'tracks' && <button onClick={triggerScan} className="mt-4 inline-flex items-center gap-2 bg-zinc-900 border border-zinc-800 rounded-full px-5 min-h-[44px] text-zinc-200"><RefreshCw size={16} /> Scan library</button>}
                  </div>
                )}
                {isTrackView && tracks.length > 0 && (
                  <div className="mt-3 space-y-0.5" role="list">
                    {tracks.map((t, i) => <TrackRow key={t.id} track={t} list={tracks} index={i} onMenu={(c) => setMenu(c)} onToggleFav={toggleFav} showAlbum={view.kind !== 'album'} />)}
                  </div>
                )}

                {view.kind === 'albums' && (
                  albums.length === 0 ? <EmptyLibrary onScan={triggerScan} /> :
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 mt-5">
                    {albums.map((a) => (
                      <button key={a.album + a.artist} onClick={() => go({ kind: 'album', name: a.album })} className="text-left group min-h-[44px]">
                        <Artwork hash={a.art_hash} size={999} className="!w-full !h-auto aspect-square group-hover:opacity-90" />
                        <div className="mt-2 truncate font-medium text-[15px]">{a.album}</div>
                        <div className="truncate text-sm text-zinc-400">{a.artist} • {a.track_count} tracks{a.year ? ` • ${a.year}` : ''}</div>
                      </button>
                    ))}
                  </div>
                )}
                {view.kind === 'artists' && (
                  artists.length === 0 ? <EmptyLibrary onScan={triggerScan} /> :
                  <div className="mt-3 space-y-0.5">
                    {artists.map((a) => (
                      <button key={a.artist} onClick={() => go({ kind: 'artist', name: a.artist })} className="flex items-center gap-3 w-full px-3 py-2 rounded-xl hover:bg-zinc-900 text-left min-h-[52px]">
                        <span className="w-11 h-11 rounded-full bg-zinc-800 flex items-center justify-center text-zinc-300 shrink-0"><User size={20} /></span>
                        <span className="flex-1 min-w-0"><span className="block truncate font-medium">{a.artist}</span><span className="block text-sm text-zinc-500">{a.track_count} tracks</span></span>
                      </button>
                    ))}
                  </div>
                )}
                {view.kind === 'folders' && (
                  folders.length === 0 ? <EmptyLibrary onScan={triggerScan} /> :
                  <div className="mt-3 space-y-0.5">
                    {folders.map((f) => (
                      <button key={f.path} onClick={() => go({ kind: 'folder', path: f.path, name: f.path === '.' ? 'Library root' : f.name })} className="flex items-center gap-3 w-full px-3 py-2 rounded-xl hover:bg-zinc-900 text-left min-h-[52px]">
                        <span className="w-11 h-11 rounded-xl bg-zinc-800 flex items-center justify-center text-amber-400 shrink-0"><FolderOpen size={20} /></span>
                        <span className="flex-1 min-w-0"><span className="block truncate font-medium">{f.path === '.' ? 'All music' : f.path}</span><span className="block text-sm text-zinc-500">{f.track_count} tracks</span></span>
                      </button>
                    ))}
                  </div>
                )}

                {view.kind === 'playlists' && (
                  <div className="mt-4">
                    <button onClick={() => setNewPlName('')} className="flex items-center gap-2 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-full px-5 min-h-[44px] font-medium"><Plus size={18} /> New Playlist</button>
                    <div className="mt-4 space-y-1">
                      {playlists.map((pl) => (
                        <div key={pl.id} className="flex items-center gap-2 px-2 py-1 rounded-xl hover:bg-zinc-900">
                          <button onClick={() => go({ kind: 'playlist', id: pl.id })} className="flex items-center gap-3 flex-1 min-w-0 text-left min-h-[48px]">
                            <span className="w-11 h-11 rounded-xl bg-zinc-800 flex items-center justify-center text-amber-400 shrink-0"><ListMusic size={20} /></span>
                            <span className="min-w-0"><span className="block truncate font-medium">{pl.name}</span><span className="block text-sm text-zinc-500">{pl.track_count} tracks</span></span>
                          </button>
                          <button onClick={() => { setRenamePl(pl.id); setNewPlName(pl.name); }} aria-label={`Rename ${pl.name}`} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 text-zinc-400"><Pencil size={17} /></button>
                          <button onClick={async () => { await api.deletePlaylist(pl.id); await loadPlaylists(); showToast('Playlist deleted'); }} aria-label={`Delete ${pl.name}`} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 text-zinc-400"><Trash2 size={17} /></button>
                        </div>
                      ))}
                      {playlists.length === 0 && <p className="text-zinc-500 py-8 text-center">No playlists yet. Create one to start collecting tracks.</p>}
                    </div>
                  </div>
                )}

                {view.kind === 'playlist' && currentPlaylist && (
                  <div className="flex gap-2 mt-3">
                    <button onClick={async () => { const n = prompt('Rename playlist', currentPlaylist.playlist.name); if (n) { await api.renamePlaylist(currentPlaylist.playlist.id, n); await load(); await loadPlaylists(); } }} className="flex items-center gap-2 bg-zinc-900 border border-zinc-800 rounded-full px-4 min-h-[44px] text-sm"><Pencil size={15} /> Rename</button>
                    <button onClick={async () => { await api.deletePlaylist(currentPlaylist.playlist.id); await loadPlaylists(); go({ kind: 'playlists' }); showToast('Playlist deleted'); }} className="flex items-center gap-2 bg-zinc-900 border border-red-900/60 text-red-300 rounded-full px-4 min-h-[44px] text-sm"><Trash2 size={15} /> Delete</button>
                  </div>
                )}

                {view.kind === 'settings' && (
                  <SettingsView scan={scan} onScan={triggerScan} onToast={showToast} refreshScan={refreshScan} goSearch={() => go({ kind: 'search', q: '' })} />
                )}
              </>
            )}
          </div>
        </div>
      </main>

      <MiniPlayer onOpen={() => setFullOpen(true)} onToggleFav={toggleFav} />
      <FullPlayer open={fullOpen} onClose={() => setFullOpen(false)} onToggleFav={toggleFav} onAddToPlaylist={(t) => setAddToPl(t)} onOpenQueue={() => { setFullOpen(false); setQueueOpen(true); }} />
      <DesktopBar onToggleFav={toggleFav} onOpenQueue={() => setQueueOpen((v) => !v)} queueOpen={queueOpen} />
      <QueueDrawer open={queueOpen} onClose={() => setQueueOpen(false)} />
      <MobileNav view={view} go={go} />

      {menu && <TrackContextMenu ctx={menu} onClose={() => setMenu(null)} onAddToPlaylist={(t) => { setAddToPl(t); }} onToggleFav={toggleFav} />}
      {addToPl && <AddToPlaylistModal track={addToPl} onClose={() => setAddToPl(null)} onToast={(m) => { showToast(m); loadPlaylists(); }} />}

      {newPlName !== null && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true">
          <button aria-label="Close" className="absolute inset-0 bg-black/60 anim-fade" onClick={() => setNewPlName(null)} />
          <div className="relative bg-zinc-900 border border-zinc-800 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-sm p-4 anim-slide-up">
            <h3 className="font-semibold mb-3">{renamePl ? 'Rename playlist' : 'New playlist'}</h3>
            <input autoFocus value={newPlName} onChange={(e) => setNewPlName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') renamePl ? doRename() : createPlaylist(); }} placeholder="Playlist name" aria-label="Playlist name" className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-3 min-h-[48px]" />
            <div className="flex gap-2 mt-3 justify-end">
              <button onClick={() => { setNewPlName(null); setRenamePl(''); }} className="px-4 py-2.5 rounded-lg hover:bg-zinc-800 min-h-[44px]">Cancel</button>
              <button onClick={() => renamePl ? doRename() : createPlaylist()} className="px-5 py-2.5 rounded-lg bg-amber-400 text-zinc-950 font-semibold min-h-[44px]">{renamePl ? 'Save' : 'Create'}</button>
            </div>
          </div>
        </div>
      )}

      {pinRequired && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center px-4" role="dialog" aria-modal="true" aria-label="Enter PIN">
          <div className="absolute inset-0 bg-black/70 anim-fade" />
          <div className="relative bg-zinc-900 border border-zinc-800 rounded-2xl w-full max-w-sm p-6 text-center">
            <span className="mx-auto w-14 h-14 rounded-2xl bg-amber-400/15 text-amber-400 flex items-center justify-center mb-4"><Lock size={26} /></span>
            <h2 className="text-xl font-bold">WaveBox is locked</h2>
            <p className="text-zinc-400 text-sm mt-1 mb-4">Enter the PIN set as <code className="text-zinc-200">WAVEBOX_PIN</code> on the server.</p>
            <input type="password" inputMode="numeric" autoFocus value={pin} onChange={(e) => setPin(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submitPin(); }} placeholder="PIN" aria-label="PIN" className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-3 min-h-[48px] text-center tracking-widest" />
            {pinError && <p className="text-red-400 text-sm mt-2" role="alert">{pinError}</p>}
            <button onClick={submitPin} className="w-full mt-4 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold rounded-full min-h-[48px]">Unlock</button>
          </div>
        </div>
      )}

      {toast && <div className="fixed bottom-36 md:bottom-24 left-1/2 -translate-x-1/2 z-[95] bg-zinc-100 text-zinc-950 text-sm font-medium px-4 py-2.5 rounded-full shadow-2xl anim-fade" role="status">{toast}</div>}
    </div>
  );

  async function doRename() {
    try { await api.renamePlaylist(renamePl, (newPlName || '').trim()); setNewPlName(null); setRenamePl(''); await loadPlaylists(); await load(); showToast('Renamed'); } catch { showToast('Could not rename'); }
  }
}

function EmptyLibrary({ onScan }: { onScan: () => void }) {
  return <div className="text-center py-16 text-zinc-500"><AudioLines size={40} className="mx-auto mb-3 text-zinc-700" /><p>No music indexed yet.</p><button onClick={onScan} className="mt-4 inline-flex items-center gap-2 bg-zinc-900 border border-zinc-800 rounded-full px-5 min-h-[44px] text-zinc-200"><RefreshCw size={16} /> Scan library</button></div>;
}

function SettingsView({ scan, onScan, onToast, refreshScan, goSearch }: { scan: ScanStatus | null; onScan: () => void; onToast: (m: string) => void; refreshScan: () => void; goSearch: () => void }) {
  const p = usePlayer();
  const [theme, setTheme] = useState(() => localStorage.getItem('wavebox-theme') || 'dark');
  useEffect(() => { refreshScan(); }, [refreshScan]);
  const setTh = (t: string) => { setTheme(t); localStorage.setItem('wavebox-theme', t); onToast(t === 'light' ? 'Light theme preference saved (dark UI remains default)' : 'Dark theme'); document.documentElement.style.colorScheme = t === 'light' ? 'light' : 'dark'; if (t === 'light') { /* keep OLED dark palette available; light toggle stored */ } };
  return (
    <div className="mt-5 space-y-4 max-w-2xl">
      <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5">
        <h2 className="font-semibold flex items-center gap-2"><RefreshCw size={18} className="text-amber-400" /> Library</h2>
        <dl className="text-sm mt-3 space-y-1.5 text-zinc-400">
          <div className="flex justify-between"><dt>Status</dt><dd className="text-zinc-100 capitalize">{scan?.state || '—'}</dd></div>
          <div className="flex justify-between"><dt>Scanned</dt><dd className="text-zinc-100 tabular-nums">{scan?.scanned_count ?? 0} / {scan?.total_count ?? 0}</dd></div>
          <div className="flex justify-between"><dt>Last scan</dt><dd className="text-zinc-100">{scan?.last_scan_at ? new Date(scan.last_scan_at * 1000).toLocaleString() : 'Never'}</dd></div>
        </dl>
        <button onClick={onScan} disabled={scan?.state === 'scanning'} className="mt-4 inline-flex items-center gap-2 bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold rounded-full px-5 min-h-[44px]"><RefreshCw size={16} className={scan?.state === 'scanning' ? 'animate-spin' : ''} /> Rescan music folders</button>
      </section>

      <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5">
        <h2 className="font-semibold flex items-center gap-2"><Gauge size={18} className="text-amber-400" /> Playback defaults</h2>
        <div className="mt-3 space-y-3 text-sm">
          <label className="flex items-center justify-between gap-3">Playback speed
            <select value={p.speed} onChange={(e) => p.setSpeed(parseFloat(e.target.value))} aria-label="Default playback speed" className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 min-h-[44px]">{[0.75, 1, 1.25, 1.5, 2].map((s) => <option key={s} value={s}>{s}x</option>)}</select>
          </label>
          <div className="flex items-center justify-between gap-3"><span className="flex items-center gap-2"><Moon size={16} /> Sleep timer</span>
            <select aria-label="Sleep timer" value={p.sleep ? (p.sleep.kind === 'endOfTrack' ? 'eot' : String(p.sleep.kind === 'minutes' ? p.sleep.minutes : '')) : ''} onChange={(e) => { const v = e.target.value; if (!v) p.setSleep(null); else if (v === 'eot') p.setSleep({ kind: 'endOfTrack' }); else { const m = parseInt(v); p.setSleep({ kind: 'minutes', minutes: m, endsAt: Date.now() + m * 60000 }); } }} className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 min-h-[44px]">
              <option value="">Off</option><option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option><option value="60">60 min</option><option value="eot">End of track</option>
            </select>
          </div>
          <button onClick={goSearch} className="text-amber-400 hover:underline min-h-[44px]">Open search →</button>
        </div>
      </section>

      <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5">
        <h2 className="font-semibold">Appearance</h2>
        <div className="flex gap-2 mt-3" role="radiogroup" aria-label="Theme">
          {['dark', 'light'].map((t) => <button key={t} role="radio" aria-checked={theme === t} onClick={() => setTh(t)} className={`px-5 min-h-[44px] rounded-full capitalize font-medium ${theme === t ? 'bg-amber-400 text-zinc-950' : 'bg-zinc-950 border border-zinc-800 text-zinc-300'}`}>{t}</button>)}
        </div>
        <p className="text-xs text-zinc-500 mt-2">Dark is the default OLED-friendly palette.</p>
      </section>

      <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 text-sm text-zinc-400 space-y-2">
        <h2 className="font-semibold text-zinc-100">About WaveBox</h2>
        <p>Self-hosted local player. Music stays on this device; nothing leaves your network.</p>
        <p>Install: in Android Chrome open <code className="text-zinc-200">http://localhost:8765</code> → ⋮ → “Install app” / “Add to Home screen”.</p>
        <p className="text-xs text-zinc-500 flex items-center gap-2"><X size={0} className="hidden" />Keyboard: Space play/pause • ←/→ or J/L seek 10s • Shift+→/↑… see README.</p>
      </section>
    </div>
  );
}
