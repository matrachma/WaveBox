import { createContext, useContext, useLayoutEffect, useState, type RefObject } from 'react';

/** The main scrolling element; virtual lists measure against it. */
export const ScrollContext = createContext<RefObject<HTMLElement> | null>(null);

export function useScrollContainer() {
  return useContext(ScrollContext);
}

/**
 * Fixed-row-height windowing. Returns the [start, end) slice to render.
 * `listRef` is the element whose top marks row 0.
 */
export function useVirtualList(
  count: number,
  rowHeight: number,
  listRef: RefObject<HTMLElement>,
  scrollRef?: RefObject<HTMLElement> | null,
  overscan = 8,
) {
  const ctx = useScrollContainer();
  const scroller = scrollRef ?? ctx;
  const [range, setRange] = useState({ start: 0, end: Math.min(count, 40) });

  useLayoutEffect(() => {
    const el = scroller?.current;
    const list = listRef.current;
    if (!el || !list) {
      setRange({ start: 0, end: Math.min(count, 40) });
      return;
    }
    let raf = 0;
    const update = () => {
      raf = 0;
      const top = list.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      const viewTop = el.scrollTop - top;
      const start = Math.max(0, Math.floor(viewTop / rowHeight) - overscan);
      const end = Math.min(count, Math.ceil((viewTop + el.clientHeight) / rowHeight) + overscan);
      setRange((r) => (r.start === start && r.end === end ? r : { start, end: Math.max(start, end) }));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    el.addEventListener('scroll', schedule, { passive: true });
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    ro.observe(list);
    return () => {
      el.removeEventListener('scroll', schedule);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [count, rowHeight, scroller, listRef, overscan]);

  return range;
}
