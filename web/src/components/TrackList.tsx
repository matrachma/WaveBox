import { useState } from 'react';
import { Heart, MoreHorizontal, Play, Music2, ListPlus, ListMusic, Info, Disc3, ArrowDownWideNarrow } from 'lucide-react';
import { api, fmtTime, Track } from '../api/client';
import { usePlayer } from '../store/player';

export function Artwork({ hash, size = 40, className = '' }: { hash?: string; size?: number; className?: string }) {
  const [err, setErr] = useState(false);
  if (!hash || err) return <div style={{ width: size, height: size }} className={`shrink-0 rounded-md bg-zinc-800 flex items-center justify-center text-zinc-500 ${className}`} aria-hidden><Music2 size={size * 0.5} /></div>;
  return <img src={api.artUrl(hash)} alt="" width={size} height={size} loading="lazy" onError={() => setErr(true)} className={`shrink-0 rounded-md object-cover bg-zinc-800 ${className}`} style={{ width: size, height: size }} />;
}

interface MenuCtx { track: Track; list: Track[]; index: number; }

export function TrackContextMenu({ ctx, onClose, onAddToPlaylist, onToggleFav }: {
  ctx: MenuCtx; onClose: () => void; onAddToPlaylist: (t: Track) => void; onToggleFav: (t: Track) => void;
}) {
  const p = usePlayer();
  const t = ctx.track;
  const item = 'flex items-center gap-3 w-full px-4 py-3 min-h-[44px] text-left hover:bg-zinc-800 rounded-lg';
  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true">
      <button aria-label="Close menu" className="absolute inset-0 bg-black/60 anim-fade" onClick={onClose} />
      <div className="relative bg-zinc-900 border border-zinc-800 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-sm p-3 anim-slide-up max-h-[85vh] overflow-y-auto">
        <div className="flex items-center gap-3 px-2 py-2">
          <Artwork hash={t.art_hash} size={44} />
          <div className="min-w-0"><div className="truncate font-medium">{t.title}</div><div className="truncate text-sm text-zinc-400">{t.artist} • {t.album}</div></div>
        </div>
        <div className="h-px bg-zinc-800 my-1" />
        <button className={item} onClick={() => { p.playNext(t); onClose(); }}><ListPlus size={19} /> Play Next</button>
        <button className={item} onClick={() => { p.addToQueue(t); onClose(); }}><ListMusic size={19} /> Add to Queue</button>
        <button className={item} onClick={() => { onAddToPlaylist(t); }}><Disc3 size={19} /> Add to Playlist…</button>
        <button className={item} onClick={() => onToggleFav(t)} aria-pressed={t.is_favorite}>
          <Heart size={19} className={t.is_favorite ? 'fill-red-500 text-red-500' : ''} /> {t.is_favorite ? 'Remove from Favorites' : 'Add to Favorites'}
        </button>
        <div className="px-4 py-3 text-xs text-zinc-500 space-y-1 border-t border-zinc-800 mt-1">
          <div className="flex justify-between"><span>Format</span><span className="uppercase">{t.format}</span></div>
          <div className="flex justify-between"><span>Track</span><span>{t.track_num || '—'}{t.disc_num ? ` • Disc ${t.disc_num}` : ''}</span></div>
          <div className="flex justify-between"><span>Year</span><span>{t.year || '—'}</span></div>
          <div className="flex justify-between"><span>Plays</span><span>{t.play_count}</span></div>
          <div className="truncate" title={t.file_path}>{t.file_path}</div>
        </div>
      </div>
    </div>
  );
}

export function TrackRow({ track, list, index, onMenu, onToggleFav, showAlbum = true }: {
  track: Track; list: Track[]; index: number;
  onMenu: (ctx: MenuCtx) => void; onToggleFav: (t: Track) => void; showAlbum?: boolean;
}) {
  const p = usePlayer();
  const active = p.currentTrack?.id === track.id;
  const play = () => { if (active) p.togglePlay(); else p.playList(list, index); };
  return (
    <div className={`group flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-zinc-900 ${active ? 'bg-zinc-900' : ''}`}>
      <button onClick={play} aria-label={active && p.playing ? `Pause ${track.title}` : `Play ${track.title}`} className="flex items-center gap-3 min-w-0 flex-1 text-left min-h-[44px]">
        <span className="relative shrink-0">
          <Artwork hash={track.art_hash} size={44} />
          <span className={`absolute inset-0 rounded-md bg-black/50 flex items-center justify-center ${active && p.playing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}><Play size={18} className="fill-white text-white" /></span>
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[15px] ${active ? 'text-amber-400 font-semibold' : ''}`}>{track.title}</span>
          <span className="block truncate text-sm text-zinc-400">{track.artist}{showAlbum ? ` • ${track.album}` : ''}</span>
        </span>
      </button>
      <span className="hidden md:inline-flex text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 shrink-0">{track.format}</span>
      <span className="hidden sm:block text-sm text-zinc-500 tabular-nums w-10 text-right shrink-0">{fmtTime(track.duration_sec)}</span>
      <button onClick={() => onToggleFav(track)} aria-label={track.is_favorite ? 'Remove favorite' : 'Add favorite'} aria-pressed={track.is_favorite} className="shrink-0 w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800">
        <Heart size={18} className={track.is_favorite ? 'fill-red-500 text-red-500' : 'text-zinc-500'} />
      </button>
      <button onClick={() => onMenu({ track, list, index })} aria-label={`More options for ${track.title}`} className="shrink-0 w-11 h-11 flex items-center justify-center rounded-full hover:bg-zinc-800 text-zinc-400">
        <MoreHorizontal size={20} />
      </button>
    </div>
  );
}

export function SortSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-zinc-400">
      <ArrowDownWideNarrow size={16} aria-hidden />
      <span className="sr-only">Sort tracks</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-2 text-zinc-200 min-h-[40px]" aria-label="Sort tracks">
        <option value="">Default</option><option value="title">Title</option><option value="artist">Artist</option>
        <option value="album">Album</option><option value="duration">Duration</option><option value="year">Year</option>
        <option value="-play_count">Most played</option><option value="-last_played_at">Recently played</option>
      </select>
    </label>
  );
}
