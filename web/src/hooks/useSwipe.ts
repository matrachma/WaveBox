import { useRef } from 'react';

export interface SwipeHandlers {
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  onSwipeDown?: () => void;
  onSwipeUp?: () => void;
  /** Live vertical drag offset (px, >= 0) for pull-to-dismiss effects. */
  onDragY?: (dy: number) => void;
  threshold?: number;
}

/** Pointer-based swipe detection that works for touch and mouse. */
export function useSwipe(h: SwipeHandlers) {
  const start = useRef<{ x: number; y: number; id: number; axis: 'x' | 'y' | null } | null>(null);
  const threshold = h.threshold ?? 60;

  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, axis: null };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s = start.current;
      if (!s || s.id !== e.pointerId) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      if (!s.axis && Math.hypot(dx, dy) > 10) s.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (s.axis === 'y') h.onDragY?.(Math.max(0, dy));
    },
    onPointerUp: (e: React.PointerEvent) => {
      const s = start.current;
      start.current = null;
      h.onDragY?.(0);
      if (!s || s.id !== e.pointerId) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      if (s.axis === 'x') {
        if (dx < -threshold) h.onSwipeLeft?.();
        else if (dx > threshold) h.onSwipeRight?.();
      } else if (s.axis === 'y') {
        if (dy > threshold * 1.5) h.onSwipeDown?.();
        else if (dy < -threshold) h.onSwipeUp?.();
      }
    },
    onPointerCancel: () => {
      start.current = null;
      h.onDragY?.(0);
    },
  };
}
