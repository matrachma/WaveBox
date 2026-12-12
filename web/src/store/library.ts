import { create } from 'zustand';
import { api } from '../api/client';
import type { Playlist, ScanStatus, ServerInfo, Track } from '../api/types';
import { toast } from './ui';

interface LibraryState {
  tracks: Track[];
  byId: Record<string, Track>;
  loaded: boolean;
  loading: boolean;
  error: string | null;
  playlists: Playlist[];
  scan: ScanStatus | null;
  info: ServerInfo | null;
  /** Bumped whenever the library changes on the server (scan finished). */
  version: number;
  /** Favorite overrides applied on top of any Track object (keeps page-local lists in sync). */
  favorites: Record<string, boolean>;

  load: () => Promise<void>;
  loadPlaylists: () => Promise<void>;
  loadInfo: () => Promise<void>;
  startScan: () => Promise<void>;
  pollScan: () => void;
  toggleFavorite: (t: Track) => Promise<void>;
  applyTrackUpdate: (t: Track) => void;
}

let pollTimer: number | undefined;

export const useLibrary = create<LibraryState>((set, get) => ({
  tracks: [],
  byId: {},
  loaded: false,
  loading: false,
  error: null,
  playlists: [],
  scan: null,
  info: null,
  version: 0,
  favorites: {},

  load: async () => {
    set({ loading: true, error: null });
    try {
      const res = await api.tracks({});
      const byId: Record<string, Track> = {};
      for (const t of res.items) byId[t.id] = t;
      set({ tracks: res.items, byId, loaded: true, loading: false, favorites: {} });
    } catch (err) {
      set({ loading: false, error: (err as Error).message });
    }
  },

  loadPlaylists: async () => {
    try {
      const res = await api.playlists();
      set({ playlists: res.items });
    } catch (err) {
      console.warn('playlists', err);
    }
  },

  loadInfo: async () => {
    try {
      const info = await api.info();
      set({ info, scan: info.scan });
      if (info.scan.scanning) get().pollScan();
    } catch (err) {
      console.warn('info', err);
    }
  },

  startScan: async () => {
    try {
      const res = await api.startScan();
      set({ scan: res.status });
      toast(res.started ? 'Library scan started' : 'A scan is already running');
      get().pollScan();
    } catch (err) {
      toast(`Scan failed: ${(err as Error).message}`, 'error');
    }
  },

  pollScan: () => {
    if (pollTimer) return;
    const tick = async () => {
      try {
        const st = await api.scanStatus();
        const wasScanning = get().scan?.scanning;
        set({ scan: st });
        if (st.scanning) {
          pollTimer = window.setTimeout(tick, 1200);
          return;
        }
        pollTimer = undefined;
        if (wasScanning !== false) {
          await Promise.all([get().load(), get().loadPlaylists(), get().loadInfo()]);
          set({ version: get().version + 1 });
          if (st.added || st.updated || st.removed) {
            toast(`Library updated: +${st.added} · ~${st.updated} · −${st.removed}`);
          }
        }
      } catch {
        pollTimer = window.setTimeout(tick, 4000);
      }
    };
    pollTimer = window.setTimeout(tick, 600);
  },

  toggleFavorite: async (t) => {
    const current = get().favorites[t.id] ?? get().byId[t.id]?.is_favorite ?? t.is_favorite;
    const next = !current;
    set({ favorites: { ...get().favorites, [t.id]: next } });
    try {
      const res = await api.toggleFavorite(t.id, next);
      const byId = get().byId;
      if (byId[t.id]) {
        const updated = { ...byId[t.id], is_favorite: res.is_favorite };
        set({
          byId: { ...byId, [t.id]: updated },
          tracks: get().tracks.map((x) => (x.id === t.id ? updated : x)),
          favorites: { ...get().favorites, [t.id]: res.is_favorite },
        });
      }
    } catch (err) {
      set({ favorites: { ...get().favorites, [t.id]: current } });
      toast(`Couldn't update favorite: ${(err as Error).message}`, 'error');
    }
  },

  applyTrackUpdate: (t) => {
    const byId = get().byId;
    if (!byId[t.id]) return;
    set({ byId: { ...byId, [t.id]: t }, tracks: get().tracks.map((x) => (x.id === t.id ? t : x)) });
  },
}));

/** Favorite state for a track, honoring optimistic overrides. */
export function useIsFavorite(t: Track | null | undefined): boolean {
  return useLibrary((s) => (t ? (s.favorites[t.id] ?? s.byId[t.id]?.is_favorite ?? t.is_favorite) : false));
}
