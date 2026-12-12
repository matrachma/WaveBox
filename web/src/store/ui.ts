import { create } from 'zustand';
import type { Track } from '../api/types';

export type Theme = 'dark' | 'light';

export interface MenuContext {
  /** Where the menu was opened from, enabling extra actions. */
  kind?: 'library' | 'playlist' | 'queue';
  playlistId?: string;
  position?: number;
  queueUid?: string;
  onRemoved?: () => void;
}

export interface MenuState {
  track: Track;
  ctx: MenuContext;
  anchor?: { x: number; y: number };
}

export interface Toast {
  id: number;
  message: string;
  tone?: 'default' | 'error';
}

interface UIState {
  theme: Theme;
  fullPlayerOpen: boolean;
  queueOpen: boolean;
  menu: MenuState | null;
  addToPlaylist: string[] | null;
  trackInfo: Track | null;
  playlistDialog: { mode: 'create'; trackIds?: string[] } | { mode: 'rename'; id: string; name: string } | null;
  loginOpen: boolean;
  toasts: Toast[];
  searchFocusTick: number;

  setTheme: (t: Theme) => void;
  setFullPlayer: (open: boolean) => void;
  setQueueOpen: (open: boolean) => void;
  toggleQueue: () => void;
  openMenu: (track: Track, ctx?: MenuContext, anchor?: { x: number; y: number }) => void;
  closeMenu: () => void;
  openAddToPlaylist: (trackIds: string[]) => void;
  closeAddToPlaylist: () => void;
  showTrackInfo: (t: Track | null) => void;
  openPlaylistDialog: (d: UIState['playlistDialog']) => void;
  setLoginOpen: (open: boolean) => void;
  toast: (message: string, tone?: Toast['tone']) => void;
  dismissToast: (id: number) => void;
  focusSearch: () => void;
}

const THEME_KEY = 'wavebox:theme';

function applyTheme(t: Theme) {
  const root = document.documentElement;
  root.classList.toggle('dark', t === 'dark');
  root.classList.toggle('light', t === 'light');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#09090b' : '#fafafa');
}

const initialTheme: Theme = (localStorage.getItem(THEME_KEY) as Theme) === 'light' ? 'light' : 'dark';
applyTheme(initialTheme);

let toastSeq = 0;

export const useUI = create<UIState>((set, get) => ({
  theme: initialTheme,
  fullPlayerOpen: false,
  queueOpen: false,
  menu: null,
  addToPlaylist: null,
  trackInfo: null,
  playlistDialog: null,
  loginOpen: false,
  toasts: [],
  searchFocusTick: 0,

  setTheme: (theme) => {
    localStorage.setItem(THEME_KEY, theme);
    applyTheme(theme);
    set({ theme });
  },
  setFullPlayer: (fullPlayerOpen) => set({ fullPlayerOpen }),
  setQueueOpen: (queueOpen) => set({ queueOpen }),
  toggleQueue: () => set({ queueOpen: !get().queueOpen }),
  openMenu: (track, ctx = {}, anchor) => set({ menu: { track, ctx, anchor } }),
  closeMenu: () => set({ menu: null }),
  openAddToPlaylist: (ids) => set({ addToPlaylist: ids, menu: null }),
  closeAddToPlaylist: () => set({ addToPlaylist: null }),
  showTrackInfo: (trackInfo) => set({ trackInfo, menu: null }),
  openPlaylistDialog: (playlistDialog) => set({ playlistDialog }),
  setLoginOpen: (loginOpen) => set({ loginOpen }),
  toast: (message, tone = 'default') => {
    const id = ++toastSeq;
    set({ toasts: [...get().toasts.slice(-2), { id, message, tone }] });
    setTimeout(() => get().dismissToast(id), 3200);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  focusSearch: () => set({ searchFocusTick: get().searchFocusTick + 1 }),
}));

export const toast = (msg: string, tone?: Toast['tone']) => useUI.getState().toast(msg, tone);
