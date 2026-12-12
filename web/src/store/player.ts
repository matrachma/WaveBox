import { create } from 'zustand';
import { api } from '../api/client';
import type { Track } from '../api/types';
import { audio, engine } from '../audio/engine';
import {
  initMediaSession,
  setMediaMetadata,
  setMediaPlaybackState,
  setMediaPosition,
} from '../audio/mediaSession';
import { clamp, shuffleArray, uid } from '../lib/format';
import { useLibrary } from './library';
import { toast, useUI } from './ui';

export type RepeatMode = 'off' | 'all' | 'one';
export type SleepMode = 'off' | 'time' | 'end';

export interface QueueItem {
  uid: string;
  track: Track;
}

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
export const SLEEP_OPTIONS = [15, 30, 45, 60] as const;

interface PlayerState {
  /** Play order (shuffled when shuffle is on). */
  queue: QueueItem[];
  /** Original (unshuffled) order, restored when shuffle is turned off. */
  original: QueueItem[];
  index: number;

  isPlaying: boolean;
  buffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  rate: number;
  shuffle: boolean;
  repeat: RepeatMode;
  sleepMode: SleepMode;
  sleepEndsAt: number | null;

  playTracks: (tracks: Track[], startIndex?: number, opts?: { shuffle?: boolean }) => void;
  playAt: (index: number) => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  stop: () => void;
  next: (auto?: boolean) => void;
  previous: () => void;
  seek: (t: number) => void;
  seekBy: (delta: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setRate: (r: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  playNext: (tracks: Track[]) => void;
  addToQueue: (tracks: Track[]) => void;
  removeFromQueue: (uid: string) => void;
  moveInQueue: (from: number, to: number) => void;
  clearQueue: () => void;
  setSleep: (mode: SleepMode, minutes?: number) => void;
  updateTrack: (t: Track) => void;
}

const STORAGE_KEY = 'wavebox:player:v1';

interface Persisted {
  queue: string[];
  original: string[];
  index: number;
  position: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  muted: boolean;
  rate: number;
}

function loadPersisted(): Partial<Persisted> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Partial<Persisted>;
  } catch {
    return {};
  }
}

const saved = loadPersisted();
const toItems = (tracks: Track[]): QueueItem[] => tracks.map((track) => ({ uid: uid(), track }));

/** Track whose play has already been reported (by queue uid). */
let reportedUid: string | null = null;
let consecutiveErrors = 0;

export const usePlayer = create<PlayerState>((set, get) => {
  /** Load queue[index] into the audio element. */
  const loadCurrent = (autoplay: boolean, startAt = 0) => {
    const { queue, index } = get();
    const item = queue[index];
    if (!item) {
      engine.unload();
      set({ isPlaying: false, currentTime: 0, duration: 0 });
      setMediaMetadata(null);
      return;
    }
    reportedUid = null;
    set({ currentTime: startAt, duration: item.track.duration_sec || 0, buffering: autoplay });
    engine.load(api.streamUrl(item.track.id), startAt);
    engine.setRate(get().rate);
    setMediaMetadata(item.track);
    if (autoplay) void engine.play();
  };

  function syncPosition() {
    setMediaPosition(audio.duration, audio.currentTime, audio.playbackRate);
  }

  // ---- audio element events --------------------------------------------
  function bind() {
    audio.addEventListener('play', () => {
      set({ isPlaying: true });
      setMediaPlaybackState('playing');
      syncPosition();
    });
    audio.addEventListener('pause', () => {
      set({ isPlaying: false, buffering: false });
      setMediaPlaybackState('paused');
      syncPosition();
      persistNow();
    });
    audio.addEventListener('waiting', () => set({ buffering: true }));
    audio.addEventListener('playing', () => {
      set({ buffering: false });
      consecutiveErrors = 0;
    });
    audio.addEventListener('canplay', () => set({ buffering: false }));
    audio.addEventListener('loadedmetadata', () => {
      const d = audio.duration;
      if (Number.isFinite(d) && d > 0) set({ duration: d });
      syncPosition();
    });
    audio.addEventListener('durationchange', () => {
      const d = audio.duration;
      if (Number.isFinite(d) && d > 0) set({ duration: d });
    });
    audio.addEventListener('seeked', () => {
      set({ currentTime: audio.currentTime });
      syncPosition();
    });
    audio.addEventListener('ratechange', syncPosition);
    audio.addEventListener('timeupdate', () => {
      const t = audio.currentTime;
      set({ currentTime: t });
      maybeReportPlay(t);
      persistThrottled();
    });
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
  }

  function onEnded() {
    const s = get();
    if (s.sleepMode === 'end') {
      set({ sleepMode: 'off', sleepEndsAt: null, isPlaying: false });
      toast('Sleep timer: playback paused');
      return;
    }
    if (s.repeat === 'one') {
      engine.seek(0);
      reportedUid = null;
      void engine.play();
      return;
    }
    s.next(true);
  }

  async function onError() {
    const item = get().queue[get().index];
    if (!item || !audio.getAttribute('src')) return;
    set({ isPlaying: false, buffering: false });
    // Maybe the session expired (PIN mode): ask for the PIN again.
    try {
      const st = await api.authStatus();
      if (st.pin_required && !st.authenticated) {
        useUI.getState().setLoginOpen(true);
        return;
      }
    } catch {
      /* server unreachable */
    }
    consecutiveErrors++;
    toast(`Can't play “${item.track.title}”`, 'error');
    if (consecutiveErrors < 3 && get().index < get().queue.length - 1) {
      setTimeout(() => get().next(true), 800);
    }
  }

  function maybeReportPlay(t: number) {
    const item = get().queue[get().index];
    if (!item || reportedUid === item.uid) return;
    const d = Number.isFinite(audio.duration) ? audio.duration : 0;
    const threshold = d > 0 ? Math.min(30, d * 0.5) : 30;
    if (t < threshold) return;
    reportedUid = item.uid;
    const needsDuration = !item.track.duration_sec && d > 0;
    api
      .markPlayed(item.track.id, needsDuration ? d : undefined)
      .then((updated) => {
        useLibrary.getState().applyTrackUpdate(updated);
        get().updateTrack(updated);
      })
      .catch(() => {
        /* offline: ignore */
      });
  }

  // ---- persistence ------------------------------------------------------
  let lastPersist = 0;
  function persistNow() {
    const s = get();
    const data: Persisted = {
      queue: s.queue.map((i) => i.track.id),
      original: s.original.map((i) => i.track.id),
      index: s.index,
      position: audio.currentTime || s.currentTime || 0,
      shuffle: s.shuffle,
      repeat: s.repeat,
      volume: s.volume,
      muted: s.muted,
      rate: s.rate,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      /* quota exceeded: ignore */
    }
    lastPersist = Date.now();
  }
  function persistThrottled() {
    if (Date.now() - lastPersist > 5000) persistNow();
  }

  // Deferred so `get`/`set` are usable.
  queueMicrotask(() => {
    bind();
    engine.setVolume(get().volume, get().muted);
    engine.setRate(get().rate);
    initMediaSession({
      play: () => get().play(),
      pause: () => get().pause(),
      stop: () => get().stop(),
      next: () => get().next(),
      previous: () => get().previous(),
      seekBy: (d) => get().seekBy(d),
      seekTo: (t) => get().seek(t),
    });
    // Persist structural changes immediately.
    let prev = get();
    usePlayer.subscribe((s) => {
      if (
        s.queue !== prev.queue ||
        s.index !== prev.index ||
        s.shuffle !== prev.shuffle ||
        s.repeat !== prev.repeat ||
        s.volume !== prev.volume ||
        s.muted !== prev.muted ||
        s.rate !== prev.rate
      ) {
        persistNow();
      }
      prev = s;
    });
    window.addEventListener('pagehide', persistNow);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') persistNow();
    });
    // Sleep timer tick with a gentle fade-out over the last 8 seconds.
    setInterval(() => {
      const s = get();
      if (s.sleepMode !== 'time' || !s.sleepEndsAt) return;
      const remaining = (s.sleepEndsAt - Date.now()) / 1000;
      if (remaining <= 0) {
        engine.pause();
        set({ sleepMode: 'off', sleepEndsAt: null });
        engine.setVolume(s.volume, s.muted);
        toast('Sleep timer: playback paused');
      } else if (remaining < 8 && s.isPlaying) {
        audio.volume = s.volume * (remaining / 8);
      }
    }, 500);
  });

  return {
    queue: [],
    original: [],
    index: -1,
    isPlaying: false,
    buffering: false,
    currentTime: 0,
    duration: 0,
    volume: typeof saved.volume === 'number' ? clamp(saved.volume, 0, 1) : 1,
    muted: !!saved.muted,
    rate: SPEEDS.includes(saved.rate as (typeof SPEEDS)[number]) ? (saved.rate as number) : 1,
    shuffle: !!saved.shuffle,
    repeat: saved.repeat === 'all' || saved.repeat === 'one' ? saved.repeat : 'off',
    sleepMode: 'off',
    sleepEndsAt: null,

    playTracks: (tracks, startIndex = 0, opts = {}) => {
      if (tracks.length === 0) return;
      const items = toItems(tracks);
      const shuffle = opts.shuffle ?? get().shuffle;
      const start = clamp(startIndex, 0, items.length - 1);
      let queue = items;
      let index = start;
      if (shuffle) {
        // With an explicit "shuffle play", pick a random first track.
        const first = opts.shuffle ? items[Math.floor(Math.random() * items.length)] : items[start];
        queue = [first, ...shuffleArray(items.filter((i) => i !== first))];
        index = 0;
      }
      set({ original: items, queue, index, shuffle });
      consecutiveErrors = 0;
      loadCurrent(true);
    },

    playAt: (index) => {
      if (index < 0 || index >= get().queue.length) return;
      set({ index });
      consecutiveErrors = 0;
      loadCurrent(true);
    },

    play: () => {
      if (!engine.hasSource) {
        if (get().queue.length) loadCurrent(true, get().currentTime);
        return;
      }
      void engine.play();
    },
    pause: () => engine.pause(),
    togglePlay: () => (get().isPlaying ? get().pause() : get().play()),
    stop: () => {
      engine.pause();
      engine.seek(0);
      set({ isPlaying: false });
    },

    next: (auto = false) => {
      const { queue, index, repeat } = get();
      if (!queue.length) return;
      if (index < queue.length - 1) {
        set({ index: index + 1 });
        loadCurrent(true);
      } else if (repeat === 'all') {
        set({ index: 0 });
        loadCurrent(true);
      } else if (auto) {
        // End of queue: stop at the start of the last track.
        engine.pause();
        engine.seek(0);
        set({ isPlaying: false, currentTime: 0 });
      } else {
        // Manual "next" on the last track: nothing to advance to.
        toast('End of queue');
      }
    },

    previous: () => {
      const { index, queue, repeat } = get();
      if (audio.currentTime > 3 || !queue.length) {
        engine.seek(0);
        return;
      }
      if (index > 0) {
        set({ index: index - 1 });
        loadCurrent(true);
      } else if (repeat === 'all') {
        set({ index: queue.length - 1 });
        loadCurrent(true);
      } else {
        engine.seek(0);
      }
    },

    seek: (t) => {
      engine.seek(t);
      set({ currentTime: Math.max(0, t) });
    },
    seekBy: (delta) => get().seek(audio.currentTime + delta),

    setVolume: (v) => {
      const volume = clamp(v, 0, 1);
      set({ volume, muted: volume === 0 ? get().muted : false });
      engine.setVolume(volume, get().muted);
    },
    toggleMute: () => {
      const muted = !get().muted;
      set({ muted });
      engine.setVolume(get().volume, muted);
    },
    setRate: (rate) => {
      set({ rate });
      engine.setRate(rate);
      syncPosition();
    },

    toggleShuffle: () => {
      const { shuffle, queue, original, index } = get();
      const current = queue[index];
      if (!shuffle) {
        const rest = original.filter((i) => i !== current);
        const shuffled = current ? [current, ...shuffleArray(rest)] : shuffleArray(rest);
        set({ shuffle: true, queue: shuffled, index: current ? 0 : -1 });
      } else {
        const idx = current ? original.indexOf(current) : -1;
        set({ shuffle: false, queue: original.slice(), index: idx });
      }
    },
    cycleRepeat: () => {
      const order: RepeatMode[] = ['off', 'all', 'one'];
      const repeat = order[(order.indexOf(get().repeat) + 1) % order.length];
      set({ repeat });
    },

    playNext: (tracks) => {
      if (!tracks.length) return;
      const { queue, original, index } = get();
      const items = toItems(tracks);
      if (!queue.length) {
        set({ queue: items, original: items, index: 0 });
        loadCurrent(true);
        return;
      }
      const current = queue[index];
      const q = queue.slice();
      q.splice(index + 1, 0, ...items);
      const o = original.slice();
      const oi = current ? o.indexOf(current) : o.length - 1;
      o.splice(oi + 1, 0, ...items);
      set({ queue: q, original: o });
      toast(tracks.length === 1 ? `Playing next: ${tracks[0].title}` : `${tracks.length} tracks will play next`);
    },

    addToQueue: (tracks) => {
      if (!tracks.length) return;
      const { queue, original } = get();
      const items = toItems(tracks);
      if (!queue.length) {
        set({ queue: items, original: items, index: 0 });
        loadCurrent(false);
      } else {
        set({ queue: [...queue, ...items], original: [...original, ...items] });
      }
      toast(tracks.length === 1 ? `Added to queue: ${tracks[0].title}` : `Added ${tracks.length} tracks to queue`);
    },

    removeFromQueue: (itemUid) => {
      const { queue, original, index } = get();
      const pos = queue.findIndex((i) => i.uid === itemUid);
      if (pos < 0) return;
      const q = queue.filter((i) => i.uid !== itemUid);
      const o = original.filter((i) => i.uid !== itemUid);
      if (pos === index) {
        // Removing the current track: continue with what's next.
        const wasPlaying = get().isPlaying;
        const nextIndex = Math.min(pos, q.length - 1);
        set({ queue: q, original: o, index: nextIndex });
        loadCurrent(wasPlaying);
      } else {
        set({ queue: q, original: o, index: pos < index ? index - 1 : index });
      }
    },

    moveInQueue: (from, to) => {
      const { queue, index, shuffle } = get();
      if (from === to || from < 0 || to < 0 || from >= queue.length || to >= queue.length) return;
      const cur = queue[index];
      const q = queue.slice();
      const [moved] = q.splice(from, 1);
      q.splice(to, 0, moved);
      set({ queue: q, index: cur ? q.indexOf(cur) : index, ...(shuffle ? {} : { original: q.slice() }) });
    },

    clearQueue: () => {
      const { queue, index } = get();
      const cur = queue[index];
      if (cur) set({ queue: [cur], original: [cur], index: 0 });
      else set({ queue: [], original: [], index: -1 });
      toast('Queue cleared');
    },

    setSleep: (mode, minutes) => {
      if (mode === 'time' && minutes) {
        set({ sleepMode: 'time', sleepEndsAt: Date.now() + minutes * 60_000 });
        toast(`Sleep timer: ${minutes} minutes`);
      } else if (mode === 'end') {
        set({ sleepMode: 'end', sleepEndsAt: null });
        toast('Sleep timer: end of track');
      } else {
        set({ sleepMode: 'off', sleepEndsAt: null });
        engine.setVolume(get().volume, get().muted);
        toast('Sleep timer off');
      }
    },

    updateTrack: (t) => {
      const patch = (items: QueueItem[]) => items.map((i) => (i.track.id === t.id ? { ...i, track: t } : i));
      set({ queue: patch(get().queue), original: patch(get().original) });
    },
  };

});

/** Restore the last session's queue and position (without autoplay). */
export async function restorePlayer() {
  const s = loadPersisted();
  if (!s.queue?.length) return;
  const unique = Array.from(new Set([...(s.queue ?? []), ...(s.original ?? [])]));
  try {
    const res = await api.lookupTracks(unique);
    const byId = new Map(res.items.map((t) => [t.id, t]));
    const original: QueueItem[] = [];
    for (const id of s.original?.length ? s.original : s.queue) {
      const t = byId.get(id);
      if (t) original.push({ uid: uid(), track: t });
    }
    // Rebuild play order by matching IDs to original items (handles duplicates).
    const pool = original.slice();
    const queue: QueueItem[] = [];
    const wantedIndexId = s.queue[s.index ?? 0];
    let index = -1;
    s.queue.forEach((id, i) => {
      const k = pool.findIndex((p) => p.track.id === id);
      if (k < 0) return;
      const [item] = pool.splice(k, 1);
      if (i === s.index) index = queue.length;
      queue.push(item);
    });
    if (!queue.length) return;
    if (index < 0) index = Math.max(0, queue.findIndex((q) => q.track.id === wantedIndexId));
    usePlayer.setState({ queue, original, index });
    const item = queue[index];
    const position = typeof s.position === 'number' && s.position > 0 ? s.position : 0;
    usePlayer.setState({ currentTime: position, duration: item.track.duration_sec || 0 });
    engine.load(api.streamUrl(item.track.id), position);
    engine.setRate(usePlayer.getState().rate);
    setMediaMetadata(item.track);
    setMediaPlaybackState('paused');
  } catch (err) {
    console.warn('restore failed', err);
  }
}

export function useCurrentTrack(): Track | null {
  return usePlayer((s) => s.queue[s.index]?.track ?? null);
}
