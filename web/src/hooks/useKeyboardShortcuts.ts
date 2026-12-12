import { useEffect } from 'react';
import { closeTopOverlay } from '../lib/router';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** Global desktop keyboard shortcuts (see README). */
export function useKeyboardShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') {
        if (closeTopOverlay()) e.preventDefault();
        return;
      }
      if (isTypingTarget(e.target)) return;
      const p = usePlayer.getState();
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      // Let focused buttons/sliders handle Space and arrows themselves.
      const target = e.target as HTMLElement | null;
      const onControl = !!target?.closest('button, [role="slider"], a, [role="option"], [role="menuitem"]');
      switch (key) {
        case ' ':
          if (target?.closest('button, a')) return;
          e.preventDefault();
          p.togglePlay();
          break;
        case 'ArrowRight':
          if (onControl && target?.closest('[role="slider"]')) return;
          e.preventDefault();
          if (e.shiftKey) p.next();
          else p.seekBy(10);
          break;
        case 'ArrowLeft':
          if (onControl && target?.closest('[role="slider"]')) return;
          e.preventDefault();
          if (e.shiftKey) p.previous();
          else p.seekBy(-10);
          break;
        case 'l':
          p.seekBy(10);
          break;
        case 'j':
          p.seekBy(-10);
          break;
        case 'n':
          p.next();
          break;
        case 'p':
          p.previous();
          break;
        case 'ArrowUp':
          if (target?.closest('[role="slider"]')) return;
          e.preventDefault();
          p.setVolume(p.volume + 0.05);
          break;
        case 'ArrowDown':
          if (target?.closest('[role="slider"]')) return;
          e.preventDefault();
          p.setVolume(p.volume - 0.05);
          break;
        case 'm':
          p.toggleMute();
          break;
        case '/':
          e.preventDefault();
          useUI.getState().focusSearch();
          break;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
