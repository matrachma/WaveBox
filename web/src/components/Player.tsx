import { useEffect, useRef, useState } from 'react';
import {
  Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Heart, Volume2, VolumeX,
  ListMusic, Clock3, Gauge, ChevronDown, Plus, Trash2, GripVertical, Moon, X,
} from 'lucide-react';
import { api, fmtTime, Track, Playlist } from '../api/client';
import { usePlayer, audio } from '../store/player';
import { Artwork } from './TrackList';

function useScrub() {
  const p = usePlayer();
  const [scrub, setScrub] = useState<number | null>(null);
  const shown = scrub !== null ? scrub : p.currentTime;
  const dur = p.duration || p.currentTrack?.duration_sec || 0;
  const onChange = (v: number) => setScrub(v);
  const commit = (v: number) => { p.seek(v); setScrub(null); };
  return { shown, dur, onChange, commit };
}

function ProgressBar({ big = false }: { big?: boolean }) {
  const { shown, dur, onChange, commit } = useScrub();
  const pct = dur > 0 ? Math.min(100, (shown / dur) * 100) : 0;
  return (
    <div className={`flex items-center gap-2 ${big ? 'w-full' : 'flex-1 min-w-0'}`}>
      <span className="text-xs text-zinc-400 tabular-nums w-10 text-right shrink-0">{fmtTime(shown)}</span>
      <input type="range" min={0} max={dur || 0} step={0.1} value={shown} disabled={!dur}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onPointerUp={(e) => commit(parseFloat((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => commit(parseFloat((e.target as HTMLInputElement).value))}
        aria-label="Seek" role="slider" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(shown)} aria-valuetext={`${fmtTime(shown)} of ${fmtTime(dur)}`}
        className={`flex-1 ${big ? 'h-2' : 'h-1.5'} cursor-pointer`} style={{ background: `linear-gradient(to right,#facc15 ${pct}%,#3f3f46 ${pct}%)`, borderRadius: 999, appearance: 'none', WebkitAppearance: 'none' }} />
      <span className="text-xs text-zinc-500 tabular-nums w-10 shrink-0">-{fmtTime(Math.max(0, dur - shown))}</span>
    </div>
  );
}

function SleepSpeed({ onFav, fav }: { onFav?: () => void; fav?: boolean }) {
  const p = usePlayer();
  const [open, setOpen] = useState<null | 'sleep' | 'speed'>(null);
  const sleepLabel = !p.sleep ? 'Sleep timer' : p.sleep.kind === 'endOfTrack' ? 'Sleep: end of track' : `Sleep: ${Math.max(1, Math.round((p.sleep.endsAt - Date.now()) / 60000))}m`;
  return (
    <div className="relative flex items-center gap-1">
      {onFav && <button onClick={onFav} aria-label="Favorite" aria-pressed={!!fav} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800"><Heart size={20} className={fav ? 'fill-red-500 text-red-500' : 'text-zinc-300'} /></button>}
      <div className="relative">
        <button onClick={() => setOpen(open === 'sleep' ? null : 'sleep')} aria-label={sleepLabel} aria-haspopup="menu" className={`w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 ${p.sleep ? 'text-amber-400' : 'text-zinc-300'}`}><Clock3 size={20} /></button>
        {open === 'sleep' && (
          <div className="absolute bottom-full mb-2 right-0 bg-zinc-900 border border-zinc-800 rounded-xl p-1.5 w-48 shadow-2xl z-50" role="menu">
            {[15, 30, 45, 60].map((m) => <button key={m} role="menuitem" className="block w-full text-left px-3 py-2.5 rounded-lg hover:bg-zinc-800 min-h-[44px]" onClick={() => { p.setSleep({ kind: 'minutes', minutes: m, endsAt: Date.now() + m * 60000 }); setOpen(null); }}>Sleep in {m} minutes</button>)}
            <button role="menuitem" className="block w-full text-left px-3 py-2.5 rounded-lg hover:bg-zinc-800 min-h-[44px]" onClick={() => { p.setSleep({ kind: 'endOfTrack' }); setOpen(null); }}>End of track</button>
            {p.sleep && <button role="menuitem" className="block w-full text-left px-3 py-2.5 rounded-lg hover:bg-zinc-800 text-red-400 min-h-[44px]" onClick={() => { p.setSleep(null); setOpen(null); }}>Turn off</button>}
          </div>
        )}
      </div>
      <div className="relative">
        <button onClick={() => setOpen(open === 'speed' ? null : 'speed')} aria-label={`Playback speed ${p.speed}x`} aria-haspopup="menu" className={`h-11 px-2 flex items-center gap-1 rounded-full hover:bg-zinc-800 ${p.speed !== 1 ? 'text-amber-400' : 'text-zinc-300'}`}><Gauge size={19} /><span className="text-xs tabular-nums">{p.speed}x</span></button>
        {open === 'speed' && (
          <div className="absolute bottom-full mb-2 right-0 bg-zinc-900 border border-zinc-800 rounded-xl p-1.5 w-40 shadow-2xl z-50" role="menu">
            {[0.75, 1, 1.25, 1.5, 2].map((s) => <button key={s} role="menuitemradio" aria-checked={p.speed === s} className={`block w-full text-left px-3 py-2.5 rounded-lg hover:bg-zinc-800 min-h-[44px] ${p.speed === s ? 'text-amber-400' : ''}`} onClick={() => { p.setSpeed(s); setOpen(null); }}>{s}x</button>)}
          </div>
        )}
      </div>
    </div>
  );
}

export function Transport({ large = false }: { large?: boolean }) {
  const p = usePlayer();
  const sz = large ? 30 : 22;
  const btn = 'w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 shrink-0';
  return (
    <div className="flex items-center gap-1 sm:gap-2">
      <button onClick={() => p.setShuffle(!p.shuffle)} aria-label="Shuffle" aria-pressed={p.shuffle} className={`${btn} ${p.shuffle ? 'text-amber-400' : 'text-zinc-400'}`}><Shuffle size={large ? 24 : 19} /></button>
      <button onClick={() => p.prev()} aria-label="Previous track" className={btn}><SkipBack size={sz} className="fill-current" /></button>
      <button onClick={() => p.togglePlay()} aria-label={p.playing ? 'Pause' : 'Play'} className={`${large ? 'w-16 h-16' : 'w-12 h-12'} flex items-center justify-center rounded-full bg-amber-400 text-zinc-950 hover:bg-amber-300 shrink-0`}>
        {p.playing ? <Pause size={large ? 30 : 24} className="fill-current" /> : <Play size={large ? 30 : 24} className="fill-current translate-x-[2px]" />}
      </button>
      <button onClick={() => p.next(true)} aria-label="Next track" className={btn}><SkipForward size={sz} className="fill-current" /></button>
      <button onClick={() => p.cycleRepeat()} aria-label={`Repeat ${p.repeat}`} aria-pressed={p.repeat !== 'off'} className={`${btn} ${p.repeat !== 'off' ? 'text-amber-400' : 'text-zinc-400'}`}>
        {p.repeat === 'one' ? <Repeat1 size={large ? 24 : 19} /> : <Repeat size={large ? 24 : 19} />}
      </button>
    </div>
  );
}

export function MiniPlayer({ onOpen, onToggleFav }: { onOpen: () => void; onToggleFav: (t: Track) => void }) {
  const p = usePlayer();
  const t = p.currentTrack;
  if (!t) return null;
  const pct = p.duration > 0 ? (p.currentTime / p.duration) * 100 : 0;
  return (
    <div className="fixed bottom-[calc(64px+env(safe-area-inset-bottom))] left-0 right-0 z-40 px-2 pb-1 md:hidden">
      <div className="relative bg-zinc-900/95 backdrop-blur border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl">
        <div className="absolute top-0 left-0 h-[3px] bg-amber-400 transition-[width] duration-200" style={{ width: `${pct}%` }} />
        <button onClick={onOpen} className="flex items-center gap-3 w-full px-3 py-2 text-left min-h-[56px]" aria-label={`Open now playing: ${t.title}`}>
          <Artwork hash={t.art_hash} size={44} />
          <span className="min-w-0 flex-1"><span className="block truncate font-medium text-[15px]">{t.title}</span><span className="block truncate text-sm text-zinc-400">{t.artist}</span></span>
        </button>
        <button onClick={() => p.togglePlay()} aria-label={p.playing ? 'Pause' : 'Play'} className="absolute right-2 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center rounded-full bg-amber-400 text-zinc-950">
          {p.playing ? <Pause size={20} className="fill-current" /> : <Play size={20} className="fill-current translate-x-[1px]" />}
        </button>
        <button onClick={() => p.next(true)} aria-label="Next track" className="absolute right-[52px] top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 text-zinc-200"><SkipForward size={20} className="fill-current" /></button>
      </div>
    </div>
  );
}

export function FullPlayer({ open, onClose, onToggleFav, onAddToPlaylist, onOpenQueue }: {
  open: boolean; onClose: () => void; onToggleFav: (t: Track) => void; onAddToPlaylist: (t: Track) => void; onOpenQueue: () => void;
}) {
  const p = usePlayer();
  const t = p.currentTrack;
  useEffect(() => {
    if (!open) return;
    const fn = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [open, onClose]);
  if (!open || !t) return null;
  return (
    <div className="fixed inset-0 z-[60] md:hidden anim-slide-up" role="dialog" aria-modal="true" aria-label="Now playing">
      {t.art_hash && <img src={api.artUrl(t.art_hash)} alt="" className="absolute inset-0 w-full h-full object-cover opacity-25 blur-2xl scale-125" aria-hidden onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />}
      <div className="absolute inset-0 bg-zinc-950/70" />
      <div className="relative h-full flex flex-col px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <div className="flex items-center justify-between">
          <button onClick={onClose} aria-label="Close now playing" className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800"><ChevronDown size={26} /></button>
          <span className="text-xs uppercase tracking-widest text-zinc-400">Now Playing</span>
          <span className="w-11" />
        </div>
        <div className="flex-1 flex flex-col items-center justify-center gap-5 min-h-0">
          <Artwork hash={t.art_hash} size={260} className="!rounded-3xl shadow-2xl max-w-[70vw]" />
          <div className="w-full text-center min-w-0">
            <div className="text-xl font-bold truncate">{t.title}</div>
            <div className="text-zinc-400 truncate">{t.artist} • {t.album}</div>
          </div>
          <ProgressBar big />
          <Transport large />
          <div className="flex items-center gap-1">
            <button onClick={() => onToggleFav(t)} aria-label="Favorite" aria-pressed={t.is_favorite} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800"><Heart size={22} className={t.is_favorite ? 'fill-red-500 text-red-500' : ''} /></button>
            <button onClick={onOpenQueue} aria-label="Open queue" className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800"><ListMusic size={22} /></button>
            <SleepSpeed />
            <button onClick={() => onAddToPlaylist(t)} aria-label="Add to playlist" className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800"><Plus size={22} /></button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DesktopBar({ onToggleFav, onOpenQueue, queueOpen }: { onToggleFav: (t: Track) => void; onOpenQueue: () => void; queueOpen: boolean }) {
  const p = usePlayer();
  const t = p.currentTrack;
  return (
    <footer className="hidden md:flex fixed bottom-0 left-0 right-0 z-40 h-20 bg-zinc-900/95 backdrop-blur border-t border-zinc-800 items-center px-4 gap-4">
      <div className="flex items-center gap-3 w-[280px] min-w-0 shrink-0">
        {t ? <>
          <Artwork hash={t.art_hash} size={52} />
          <div className="min-w-0 flex-1"><div className="truncate font-medium text-sm">{t.title}</div><div className="truncate text-xs text-zinc-400">{t.artist}</div></div>
          <button onClick={() => onToggleFav(t)} aria-label="Favorite" aria-pressed={t.is_favorite} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 shrink-0"><Heart size={19} className={t.is_favorite ? 'fill-red-500 text-red-500' : 'text-zinc-400'} /></button>
        </> : <span className="text-zinc-500 text-sm">Nothing playing</span>}
      </div>
      <div className="flex-1 flex flex-col items-center gap-1 min-w-0">
        <Transport />
        <div className="w-full max-w-xl"><ProgressBar /></div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <SleepSpeed />
        <button onClick={onOpenQueue} aria-label="Toggle queue" aria-pressed={queueOpen} className={`w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 ${queueOpen ? 'text-amber-400' : 'text-zinc-300'}`}><ListMusic size={20} /></button>
        <button onClick={() => p.toggleMute()} aria-label={p.muted ? 'Unmute' : 'Mute'} aria-pressed={p.muted} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 text-zinc-300">{p.muted || p.volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}</button>
        <input type="range" min={0} max={1} step={0.05} value={p.muted ? 0 : p.volume} onChange={(e) => p.setVolume(parseFloat(e.target.value))} aria-label="Volume" role="slider" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((p.muted ? 0 : p.volume) * 100)} className="w-24" />
      </div>
    </footer>
  );
}

export function QueueDrawer({ open, onClose, onJump }: { open: boolean; onClose: () => void; onJump?: () => void }) {
  const p = usePlayer();
  const dragIdx = useRef<number | null>(null);
  if (!open) return null;
  const ordered = p.order.map((qi) => ({ qi, track: p.queue[qi] }));
  return (
    <div className="fixed inset-0 z-[65]">
      <button aria-label="Close queue" className="absolute inset-0 bg-black/50 anim-fade" onClick={onClose} />
      <aside className="absolute right-0 top-0 bottom-0 w-full sm:w-[380px] bg-zinc-950 border-l border-zinc-800 flex flex-col anim-fade" role="dialog" aria-label="Queue">
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
          <h2 className="font-semibold">Queue <span className="text-zinc-500 text-sm">({p.queue.length})</span></h2>
          <div className="flex items-center">
            <button onClick={() => p.clearQueue()} aria-label="Clear queue (keeps current track)" className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 text-zinc-400"><Trash2 size={18} /></button>
            <button onClick={onClose} aria-label="Close queue" className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800"><X size={20} /></button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {ordered.length === 0 && <p className="text-zinc-500 text-sm p-4">Queue is empty. Play something to get started.</p>}
          {ordered.map(({ qi, track }, posIdx) => {
            const isCur = qi === p.order[p.pos];
            return (
              <div key={`${qi}-${track.id}`} draggable
                onDragStart={() => { dragIdx.current = qi; }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => { if (dragIdx.current !== null) p.moveInQueue(dragIdx.current, qi); dragIdx.current = null; }}
                className={`flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-zinc-900 ${isCur ? 'bg-zinc-900' : ''}`}>
                <GripVertical size={16} className="text-zinc-600 shrink-0 cursor-grab" aria-hidden />
                <button onClick={() => { p.jumpToQueueIndex(qi); onJump?.(); }} className="flex items-center gap-3 flex-1 min-w-0 text-left min-h-[44px]" aria-label={`Play ${track.title}`}>
                  <Artwork hash={track.art_hash} size={40} />
                  <span className="min-w-0 flex-1"><span className={`block truncate text-sm ${isCur ? 'text-amber-400 font-semibold' : ''}`}>{track.title}</span><span className="block truncate text-xs text-zinc-400">{track.artist}</span></span>
                </button>
                {isCur && <Moon size={14} className="text-amber-400 shrink-0" aria-label="Now playing" />}
                <button onClick={() => p.removeFromQueue(qi)} disabled={isCur} aria-label={`Remove ${track.title} from queue`} className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 text-zinc-400 disabled:opacity-30 shrink-0"><X size={18} /></button>
                <span className="sr-only">position {posIdx + 1}</span>
              </div>
            );
          })}
        </div>
        <p className="px-4 py-2 text-xs text-zinc-600 border-t border-zinc-800">Queue order is preserved when shuffle is turned off. Drag to reorder{!audio ? '' : ''}.</p>
      </aside>
    </div>
  );
}

export function AddToPlaylistModal({ track, onClose, onToast }: { track: Track; onClose: () => void; onToast: (m: string) => void }) {
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [newName, setNewName] = useState('');
  useEffect(() => { api.playlists().then(setPlaylists).catch(() => {}); }, []);
  const add = async (pid: string) => { try { await api.addToPlaylist(pid, track.id); onToast('Added to playlist'); onClose(); } catch { onToast('Could not add to playlist'); } };
  const create = async () => { if (!newName.trim()) return; try { const pl = await api.createPlaylist(newName.trim()); await api.addToPlaylist(pl.id, track.id); onToast('Created playlist & added track'); onClose(); } catch { onToast('Could not create playlist'); } };
  return (
    <div className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Add to playlist">
      <button aria-label="Close" className="absolute inset-0 bg-black/60 anim-fade" onClick={onClose} />
      <div className="relative bg-zinc-900 border border-zinc-800 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-sm p-4 anim-slide-up">
        <h3 className="font-semibold mb-1">Add to playlist</h3>
        <p className="text-sm text-zinc-400 truncate mb-3">{track.title} — {track.artist}</p>
        <div className="max-h-56 overflow-y-auto space-y-1">
          {playlists.map((pl) => <button key={pl.id} onClick={() => add(pl.id)} className="flex w-full items-center justify-between px-3 py-3 rounded-lg hover:bg-zinc-800 min-h-[44px] text-left"><span className="truncate">{pl.name}</span><span className="text-xs text-zinc-500 shrink-0">{pl.track_count}</span></button>)}
          {playlists.length === 0 && <p className="text-sm text-zinc-500 px-2 py-2">No playlists yet.</p>}
        </div>
        <div className="flex gap-2 mt-3">
          <input value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create(); }} placeholder="New playlist name" aria-label="New playlist name" className="flex-1 min-w-0 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2.5 min-h-[44px]" />
          <button onClick={create} className="px-4 rounded-lg bg-amber-400 text-zinc-950 font-semibold min-h-[44px]">Create</button>
        </div>
      </div>
    </div>
  );
}
