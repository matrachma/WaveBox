import { useEffect, useRef } from 'react';
import { create } from 'zustand';

/**
 * Minimal history-API router plus an overlay stack so the Android back
 * button / gesture closes sheets and dialogs before leaving the page.
 */
interface RouterState {
  path: string;
  search: string;
}

const read = (): RouterState => ({ path: location.pathname || '/', search: location.search });

export const useRouter = create<RouterState>(() => read());

interface OverlayEntry {
  id: number;
  close: () => void;
  poppedByBrowser: boolean;
}

const overlays: OverlayEntry[] = [];
let overlaySeq = 0;
let ignorePops = 0;
let pendingNav: { to: string; replace: boolean } | null = null;

function applyLocation() {
  const next = read();
  const cur = useRouter.getState();
  if (cur.path !== next.path || cur.search !== next.search) useRouter.setState(next);
}

function doNavigate(to: string, replace: boolean) {
  const target = new URL(to, location.origin);
  const same = target.pathname === location.pathname && target.search === location.search;
  if (replace || same) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  applyLocation();
}

window.addEventListener('popstate', () => {
  if (ignorePops > 0) {
    ignorePops--;
    if (ignorePops === 0 && pendingNav) {
      const { to, replace } = pendingNav;
      pendingNav = null;
      doNavigate(to, replace);
      return;
    }
    applyLocation();
    return;
  }
  const top = overlays.pop();
  if (top) {
    top.poppedByBrowser = true;
    top.close();
    return;
  }
  applyLocation();
});

/** Navigate to a path, first dismissing any open overlays. */
export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (overlays.length > 0) {
    const n = overlays.length;
    const toClose = overlays.splice(0, n);
    toClose.forEach((o) => {
      o.poppedByBrowser = true;
      o.close();
    });
    pendingNav = { to, replace: !!opts.replace };
    ignorePops++;
    history.go(-n);
    return;
  }
  doNavigate(to, !!opts.replace);
}

export function back() {
  history.back();
}

/** Close the topmost overlay if any (used for Esc). Returns true if one closed. */
export function closeTopOverlay(): boolean {
  const top = overlays[overlays.length - 1];
  if (!top) return false;
  history.back();
  return true;
}

export function hasOverlay(): boolean {
  return overlays.length > 0;
}

/**
 * While `open`, pushes a history entry so Back closes the overlay. Closing via
 * UI pops that entry again.
 */
export function useBackDismiss(open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const entry: OverlayEntry = { id: ++overlaySeq, close: () => closeRef.current(), poppedByBrowser: false };
    overlays.push(entry);
    history.pushState({ wbOverlay: entry.id }, '');
    return () => {
      const i = overlays.indexOf(entry);
      if (i >= 0 && !entry.poppedByBrowser) {
        overlays.splice(i, 1);
        ignorePops++;
        history.back();
      }
    };
  }, [open]);
}

export function useQueryParam(name: string): string {
  const search = useRouter((s) => s.search);
  return new URLSearchParams(search).get(name) ?? '';
}

export function albumPath(name: string, artist?: string) {
  return `/albums/${encodeURIComponent(name)}${artist ? `?artist=${encodeURIComponent(artist)}` : ''}`;
}

export function artistPath(name: string) {
  return `/artists/${encodeURIComponent(name)}`;
}

export function folderPath(path?: string) {
  return path ? `/folders?path=${encodeURIComponent(path)}` : '/folders';
}
