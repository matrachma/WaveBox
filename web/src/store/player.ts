import { create } from 'zustand';
import { api, Track } from '../api/client';

/** Single persistent HTMLAudioElement — lives outside React lifecycles. */
export const audio = typeof Audio !== 'undefined' ? new Audio() : (null as unknown as HTMLAudioElement);
audio.preload = 'metadata';

export type RepeatMode = 'off' | 'all' | 'one';
export type SleepMode = null | { kind: 'minutes'; minutes: number; endsAt: number } | { kind: 'endOfTrack' };

interface Persisted {
  queue: Track[]; order: number[]; pos: number; volume: number; muted: boolean;
  repeat: RepeatMode; shuffle: boolean; speed: number; position: number;
}
const LS_KEY = 'wavebox-player-v1';

function loadPersisted(): Partial<Persisted> {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch { return {}; }
}
function identity(n: number) { return Array.from({ length: n }, (_, i) => i); }
function shuffled(n: number, keepFirst: number): number[] {
  const idx = identity(n).filter((i) => i !== keepFirst);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  return [keepFirst, ...idx];
}

let reportedTrackInstance: string | null = null;
let sleepTimeout: ReturnType<typeof setTimeout> | null = null;

interface PlayerState {
  queue: Track[]; order: number[]; pos: number;
  currentTrack: Track | null;
  playing: boolean; currentTime: number; duration: number;
  volume: number; muted: boolean; repeat: RepeatMode; shuffle: boolean; speed: number;
  sleep: SleepMode;
  // actions
  playList: (tracks: Track[], index?: number, autoplay?: boolean) => void;
  playTrackNow: (t: Track) => void;
  togglePlay: () => void;
  next: (manual?: boolean) => void;
  prev: () => void;
  seek: (sec: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setRepeat: (r: RepeatMode) => void;
  cycleRepeat: () => void;
  setShuffle: (s: boolean) => void;
  setSpeed: (s: number) => void;
  setSleep: (m: SleepMode) => void;
  playNext: (t: Track) => void;
  addToQueue: (t: Track) => void;
  removeFromQueue: (queueIndex: number) => void;
  clearQueue: () => void;
  moveInQueue: (from: number, to: number) => void;
  jumpToQueueIndex: (queueIndex: number) => void;
  setCurrentTime: (t: number) => void;
  setDuration: (d: number) => void;
  handleEnded: () => void;
  restore: () => void;
}

export const usePlayer = create<PlayerState>((set, get) => {
  const persist = () => {
    const s = get();
    const data: Persisted = { queue: s.queue, order: s.order, pos: s.pos, volume: s.volume, muted: s.muted, repeat: s.repeat, shuffle: s.shuffle, speed: s.speed, position: audio.currentTime || 0 };
    try { localStorage.setItem(LS_KEY, JSON.stringify(data)); } catch {}
  };

  const setSrcAndPlay = (track: Track, autoplay: boolean) => {
    const url = api.streamUrl(track.id);
    if (audio.getAttribute('src') !== new URL(url, location.href).href && !audio.src.endsWith(url)) {
      audio.src = url;
      reportedTrackInstance = null;
    }
    audio.playbackRate = get().speed;
    if (autoplay) { audio.play().catch(() => {}); }
  };

  const loadAtPos = (pos: number, autoplay: boolean) => {
    const s = get();
    const qi = s.order[pos];
    const track = s.queue[qi];
    if (!track) { set({ playing: false }); return; }
    set({ pos, currentTrack: track, currentTime: 0, duration: track.duration_sec || 0 });
    reportedTrackInstance = null;
    setSrcAndPlay(track, autoplay);
    syncMediaSession();
    persist();
  };

  const syncMediaSession = () => { syncMedia(get); };

  return {
    queue: [], order: [], pos: 0, currentTrack: null,
    playing: false, currentTime: 0, duration: 0,
    volume: 0.9, muted: false, repeat: 'off', shuffle: false, speed: 1, sleep: null,

    playList: (tracks, index = 0, autoplay = true) => {
      if (!tracks.length) return;
      const order = get().shuffle ? shuffled(tracks.length, index) : identity(tracks.length);
      const pos = order.indexOf(index);
      set({ queue: tracks, order, pos: Math.max(0, pos) });
      loadAtPos(Math.max(0, pos), autoplay);
    },
    playTrackNow: (t) => {
      const { queue } = get();
      const existing = queue.findIndex((x) => x.id === t.id);
      if (existing >= 0) { get().jumpToQueueIndex(existing); return; }
      set({ queue: [t], order: [0], pos: 0 });
      loadAtPos(0, true);
    },
    togglePlay: () => {
      const s = get();
      if (!s.currentTrack) { if (s.queue.length) loadAtPos(s.pos, true); return; }
      if (audio.paused) { audio.play().catch(() => {}); } else { audio.pause(); }
    },
    next: (manual = false) => {
      const s = get();
      if (!s.queue.length) return;
      if (!manual && s.repeat === 'one') { audio.currentTime = 0; audio.play().catch(() => {}); return; }
      if (s.pos < s.order.length - 1) loadAtPos(s.pos + 1, true);
      else if (s.repeat === 'all' || manual) loadAtPos(0, true);
      else { audio.pause(); set({ playing: false }); }
      if (get().sleep?.kind === 'endOfTrack') { get().setSleep(null); audio.pause(); set({ playing: false }); }
    },
    prev: () => {
      const s = get();
      if (audio.currentTime > 3) { audio.currentTime = 0; set({ currentTime: 0 }); return; }
      if (s.pos > 0) loadAtPos(s.pos - 1, true);
      else { audio.currentTime = 0; }
    },
    seek: (sec) => {
      if (!isFinite(sec)) return;
      audio.currentTime = Math.max(0, sec);
      set({ currentTime: audio.currentTime });
      syncMediaSession();
      persist();
    },
    setVolume: (v) => { const vol = Math.min(1, Math.max(0, v)); audio.volume = vol; if (vol > 0) audio.muted = false; set({ volume: vol, muted: audio.muted }); persist(); },
    toggleMute: () => { audio.muted = !audio.muted; set({ muted: audio.muted }); persist(); },
    setRepeat: (r) => { set({ repeat: r }); persist(); },
    cycleRepeat: () => { const r = get().repeat; get().setRepeat(r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'); },
    setShuffle: (sh) => {
      const s = get();
      if (sh === s.shuffle || !s.queue.length) return;
      const curQi = s.order[s.pos];
      const order = sh ? shuffled(s.queue.length, curQi) : identity(s.queue.length);
      set({ shuffle: sh, order, pos: order.indexOf(curQi) });
      persist();
    },
    setSpeed: (sp) => { audio.playbackRate = sp; set({ speed: sp }); syncMediaSession(); persist(); },
    setSleep: (m) => {
      if (sleepTimeout) { clearTimeout(sleepTimeout); sleepTimeout = null; }
      set({ sleep: m });
      if (m?.kind === 'minutes') {
        sleepTimeout = setTimeout(() => { audio.pause(); set({ sleep: null, playing: false }); }, m.minutes * 60 * 1000);
      }
    },
    playNext: (t) => {
      const s = get();
      const queue = [...s.queue]; queue.splice(s.order[s.pos] + 1 > queue.length ? queue.length : s.order[s.pos] + 1, 0, t);
      // Rebuild order preserving current shuffle mapping simply: identity if not shuffle, else reinsert after pos.
      let order: number[];
      if (s.shuffle) { order = [...s.order]; const insertAt = s.pos + 1; // indices shift for items after inserted queue index
        const newQi = s.order[s.pos] + 1;
        order = order.map((i) => (i >= newQi ? i + 1 : i)); order.splice(insertAt, 0, newQi);
      } else order = identity(queue.length);
      set({ queue, order }); persist();
    },
    addToQueue: (t) => { const s = get(); const queue = [...s.queue, t]; const order = s.shuffle ? [...s.order, queue.length - 1] : identity(queue.length); set({ queue, order }); persist(); },
    removeFromQueue: (queueIndex) => {
      const s = get();
      const curQi = s.order[s.pos];
      if (queueIndex === curQi) return; // don't remove currently playing via this action
      const queue = s.queue.filter((_, i) => i !== queueIndex);
      let order = s.order.filter((i) => i !== queueIndex).map((i) => (i > queueIndex ? i - 1 : i));
      if (!order.length) order = [];
      const pos = order.indexOf(queueIndex === curQi ? curQi : (curQi > queueIndex ? curQi - 1 : curQi));
      set({ queue, order, pos: Math.max(0, pos) }); persist();
    },
    clearQueue: () => { const s = get(); if (s.currentTrack) { set({ queue: [s.currentTrack], order: [0], pos: 0 }); } else set({ queue: [], order: [], pos: 0, currentTrack: null }); persist(); },
    moveInQueue: (from, to) => {
      const s = get();
      if (from === to || from < 0 || to < 0 || from >= s.queue.length || to >= s.queue.length) return;
      // Move in play order terms: reorder `order` entries at positions corresponding… simpler: reorder queue and remap order.
      const queue = [...s.queue]; const [item] = queue.splice(from, 1); queue.splice(to, 0, item);
      const remap = (i: number) => (i === from ? to : i < from && i >= to ? i + 1 : i > from && i <= to ? i - 1 : i);
      const order = s.order.map(remap);
      const curQi = remap(s.order[s.pos]);
      set({ queue, order, pos: order.indexOf(curQi) }); persist();
    },
    jumpToQueueIndex: (qi) => { const s = get(); const p = s.order.indexOf(qi); if (p >= 0) loadAtPos(p, true); },
    setCurrentTime: (t) => set({ currentTime: t }),
    setDuration: (d) => set({ duration: d }),
    handleEnded: () => { get().next(false); },
    restore: () => {
      const p = loadPersisted();
      if (p.queue?.length) {
        const order = p.order?.length === p.queue.length ? p.order : identity(p.queue.length);
        const pos = Math.min(p.pos ?? 0, Math.max(0, order.length - 1));
        const track = p.queue[order[pos]];
        set({ queue: p.queue, order, pos, volume: p.volume ?? 0.9, muted: p.muted ?? false, repeat: p.repeat ?? 'off', shuffle: p.shuffle ?? false, speed: p.speed ?? 1, currentTrack: track || null, duration: track?.duration_sec || 0 });
        audio.volume = p.volume ?? 0.9; audio.muted = p.muted ?? false; audio.playbackRate = p.speed ?? 1;
        if (track) {
          audio.src = api.streamUrl(track.id);
          const seekTo = p.position || 0;
          if (seekTo > 0) audio.addEventListener('loadedmetadata', () => { try { audio.currentTime = seekTo; } catch {} }, { once: true });
          syncMediaSession();
        }
      } else {
        audio.volume = get().volume;
      }
    },
  };
});

function syncMedia(get: () => PlayerState) {
  if (!('mediaSession' in navigator)) return;
  const s = get();
  const t = s.currentTrack;
  if (t) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title, artist: t.artist, album: t.album,
        artwork: [{ src: new URL(api.artUrl(t.art_hash), location.href).href, sizes: '512x512', type: 'image/png' }],
      });
    } catch {}
  }
  try {
    const dur = audio.duration;
    if (isFinite(dur) && dur > 0) navigator.mediaSession.setPositionState({ duration: dur, playbackRate: audio.playbackRate || 1, position: Math.min(audio.currentTime || 0, dur) });
  } catch {}
}

// Audio element wiring (once)
let wired = false;
export function wireAudio() {
  if (wired) return; wired = true;
  const st = () => usePlayer.getState();
  audio.addEventListener('play', () => { st().setCurrentTime(audio.currentTime); usePlayer.setState({ playing: true }); syncMedia(st); });
  audio.addEventListener('pause', () => { usePlayer.setState({ playing: false }); syncMedia(st); try { localStorage.setItem(LS_KEY, JSON.stringify({ queue: st().queue, order: st().order, pos: st().pos, volume: st().volume, muted: st().muted, repeat: st().repeat, shuffle: st().shuffle, speed: st().speed, position: audio.currentTime || 0 })); } catch {} });
  audio.addEventListener('loadedmetadata', () => {
    const s = st(); const d = audio.duration;
    if (isFinite(d) && d > 0) s.setDuration(d);
    syncMedia(st);
    // report play once per track load (updates play_count + duration if backend didn't know it)
    const t = s.currentTrack;
    if (t && reportedTrackInstance !== t.id + ':' + audio.src) {
      reportedTrackInstance = t.id + ':' + audio.src;
      api.recordPlayed(t.id, isFinite(d) && d > 0 ? d : t.duration_sec).catch(() => {});
    }
  });
  audio.addEventListener('timeupdate', () => {
    st().setCurrentTime(audio.currentTime);
  });
  audio.addEventListener('seeked', () => { st().setCurrentTime(audio.currentTime); syncMedia(st); });
  audio.addEventListener('ended', () => st().handleEnded());
  audio.addEventListener('error', () => { usePlayer.setState({ playing: false }); });

  // Periodic position persist (~5s) via throttled interval
  let lastPersist = Date.now();
  audio.addEventListener('timeupdate', () => {
    if (Date.now() - lastPersist > 5000) { lastPersist = Date.now(); st().seek(audio.currentTime); }
  });

  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    try {
      ms.setActionHandler('play', () => { audio.play().catch(() => {}); });
      ms.setActionHandler('pause', () => audio.pause());
      ms.setActionHandler('previoustrack', () => st().prev());
      ms.setActionHandler('nexttrack', () => st().next(true));
      ms.setActionHandler('seekbackward', () => st().seek((audio.currentTime || 0) - 10));
      ms.setActionHandler('seekforward', () => st().seek((audio.currentTime || 0) + 10));
      ms.setActionHandler('seekto', (d) => { if (d && typeof d.seekTime === 'number') st().seek(d.seekTime); });
      ms.setActionHandler('stop', () => { audio.pause(); audio.currentTime = 0; });
    } catch {}
  }
}
