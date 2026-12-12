import { ListX, X } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Track } from '../api/types';
import { useIsDesktop } from '../hooks/useMediaQuery';
import { formatDuration, plural } from '../lib/format';
import { useBackDismiss } from '../lib/router';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { TrackList } from './TrackList';
import { Button, EmptyState, IconButton, cx } from './ui';

/** Right slide-over on desktop; full-height sheet on mobile. */
export function QueueDrawer() {
  const open = useUI((s) => s.queueOpen);
  const setOpen = useUI((s) => s.setQueueOpen);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playAt = usePlayer((s) => s.playAt);
  const moveInQueue = usePlayer((s) => s.moveInQueue);
  const clearQueue = usePlayer((s) => s.clearQueue);
  const desktop = useIsDesktop();
  const scrollRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useBackDismiss(open, close);

  const tracks = useMemo(() => queue.map((q) => q.track), [queue]);
  const remaining = useMemo(
    () => queue.slice(index + 1).reduce((a, q) => a + (q.track.duration_sec || 0), 0),
    [queue, index],
  );

  // Bring the current track into view when opening.
  useEffect(() => {
    if (open && scrollRef.current && index > 0) scrollRef.current.scrollTop = Math.max(0, (index - 1) * 64);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[45]" role="presentation">
      <div className="absolute inset-0 animate-fade-in bg-black/50" onClick={close} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Queue"
        className={cx(
          'absolute flex flex-col border-line bg-surface shadow-2xl',
          desktop
            ? 'bottom-0 right-0 top-0 w-[400px] max-w-full animate-slide-in-right border-l'
            : 'inset-x-0 bottom-0 top-10 animate-slide-up rounded-t-3xl border-t pb-safe',
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-base font-semibold">Queue</h2>
            <p className="text-xs text-muted">
              {plural(queue.length, 'track')}
              {remaining > 0 && ` · ${formatDuration(remaining)} left`}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {queue.length > 1 && (
              <Button variant="ghost" icon={<ListX size={16} />} onClick={clearQueue} className="px-3">
                Clear
              </Button>
            )}
            <IconButton label="Close queue" onClick={close}>
              <X size={20} />
            </IconButton>
          </div>
        </div>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
          {queue.length === 0 ? (
            <EmptyState icon={<ListX size={28} />} title="Queue is empty">
              Play something or use “Add to queue” from any track menu.
            </EmptyState>
          ) : (
            <TrackList
              tracks={tracks}
              compact
              showAlbum={false}
              scrollRef={scrollRef}
              isCurrent={(_t: Track, i: number) => i === index}
              onPlay={(i) => playAt(i)}
              onReorder={moveInQueue}
              menuContext={(_t, i) => ({ kind: 'queue', queueUid: queue[i]?.uid })}
            />
          )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}
