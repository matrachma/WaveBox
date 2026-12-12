import { AudioWaveform, LoaderCircle, X } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/client';
import { useIsDesktop } from '../hooks/useMediaQuery';
import { useBackDismiss } from '../lib/router';

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ');
}

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
};

/** Square icon button; md/lg sizes meet the 44px touch-target minimum. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, size = 'md', active, className, children, ...rest },
  ref,
) {
  const dims = size === 'sm' ? 'h-9 w-9' : size === 'lg' ? 'h-14 w-14' : 'h-11 w-11';
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-full transition-colors',
        'disabled:pointer-events-none disabled:opacity-40',
        active ? 'text-accent' : 'text-muted hover:text-fg',
        'hover:bg-hover/60 active:bg-hover',
        dims,
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: ReactNode;
};

export function Button({ variant = 'secondary', icon, className, children, ...rest }: ButtonProps) {
  const styles = {
    primary: 'bg-accent text-accent-fg hover:brightness-110',
    secondary: 'bg-elevated text-fg hover:bg-hover border border-line',
    ghost: 'text-muted hover:text-fg hover:bg-hover/60',
    danger: 'bg-danger/10 text-danger hover:bg-danger/20',
  }[variant];
  return (
    <button
      type="button"
      className={cx(
        'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition',
        'disabled:pointer-events-none disabled:opacity-50',
        styles,
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={cx('animate-spin', className)} aria-hidden="true" />;
}

/** Cover art with graceful fallback. */
export function Cover({
  hash,
  alt = '',
  className,
  rounded = 'rounded-md',
  iconSize = 20,
}: {
  hash?: string;
  alt?: string;
  className?: string;
  rounded?: string;
  iconSize?: number;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [hash]);
  if (!hash || failed) {
    return (
      <div
        className={cx(
          'flex shrink-0 items-center justify-center bg-gradient-to-br from-hover to-elevated text-subtle',
          rounded,
          className,
        )}
        aria-hidden={alt ? undefined : true}
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
      >
        <AudioWaveform size={iconSize} />
      </div>
    );
  }
  return (
    <img
      src={api.artUrl(hash)}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
      className={cx('shrink-0 bg-elevated object-cover', rounded, className)}
    />
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-20 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-elevated text-subtle">{icon}</div>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <div className="max-w-sm text-sm text-muted">{children}</div>}
    </div>
  );
}

/**
 * Modal surface: bottom sheet on mobile, centered dialog on desktop.
 * Back button / Esc / backdrop click close it.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const desktop = useIsDesktop();
  useBackDismiss(open, onClose);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const el = panelRef.current?.querySelector<HTMLElement>('[autofocus], input, button:not([data-close])');
      (el ?? panelRef.current)?.focus();
    }, 30);
    return () => {
      clearTimeout(t);
      prev?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center" role="presentation">
      <div className="absolute inset-0 animate-fade-in bg-black/60 backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        tabIndex={-1}
        onKeyDown={(e) => trapFocus(e, panelRef.current)}
        className={cx(
          'relative flex max-h-[85dvh] w-full flex-col overflow-hidden border-line bg-surface shadow-2xl outline-none',
          desktop
            ? cx('animate-fade-in rounded-2xl border', wide ? 'max-w-xl' : 'max-w-md')
            : 'animate-slide-up rounded-t-3xl border-t pb-safe',
        )}
      >
        {!desktop && <div className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-hover" aria-hidden="true" />}
        {title && (
          <div className="flex shrink-0 items-center justify-between gap-2 px-5 pb-2 pt-4">
            <h2 className="min-w-0 truncate text-base font-semibold">{title}</h2>
            <IconButton label="Close" onClick={onClose} data-close size="md" className="-mr-2">
              <X size={20} />
            </IconButton>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        {footer && <div className="shrink-0 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

function trapFocus(e: React.KeyboardEvent, root: HTMLElement | null) {
  if (e.key !== 'Tab' || !root) return;
  const items = Array.from(
    root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
  ).filter((el) => !el.hasAttribute('disabled'));
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * Menu that renders as a bottom sheet on mobile and as a popover anchored at
 * `anchor` (viewport coordinates) on desktop.
 */
export function AdaptiveMenu({
  open,
  onClose,
  anchor,
  title,
  children,
  label,
}: {
  open: boolean;
  onClose: () => void;
  anchor?: { x: number; y: number };
  title?: ReactNode;
  label: string;
  children: ReactNode;
}) {
  const desktop = useIsDesktop();
  if (!desktop || !anchor) {
    return (
      <Sheet open={open} onClose={onClose} title={title}>
        <div role="menu" aria-label={label} className="px-2 pb-3">
          {children}
        </div>
      </Sheet>
    );
  }
  return (
    <Popover open={open} onClose={onClose} anchor={anchor} label={label}>
      {title && <div className="border-b border-line px-3 pb-2 pt-1">{title}</div>}
      {children}
    </Popover>
  );
}

function Popover({
  open,
  onClose,
  anchor,
  label,
  children,
}: {
  open: boolean;
  onClose: () => void;
  anchor: { x: number; y: number };
  label: string;
  children: ReactNode;
}) {
  useBackDismiss(open, onClose);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.x, top: anchor.y, ready: false });
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const pad = 8;
    let left = anchor.x;
    let top = anchor.y;
    if (left + r.width > window.innerWidth - pad) left = Math.max(pad, anchor.x - r.width);
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, anchor.y - r.height);
    setPos({ left, top, ready: true });
  }, [open, anchor.x, anchor.y]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => ref.current?.querySelector<HTMLElement>('[role="menuitem"], button')?.focus(), 20);
    return () => clearTimeout(t);
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
            const i = items.indexOf(document.activeElement as HTMLElement);
            const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
            items[next]?.focus();
          }
        }}
        style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}
        className="fixed min-w-[220px] max-w-[300px] animate-fade-in rounded-xl border border-line bg-elevated p-1.5 shadow-2xl"
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function MenuItem({
  icon,
  children,
  onClick,
  danger,
  active,
  hint,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
  hint?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cx(
        'flex min-h-[48px] w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] transition-colors md:min-h-[40px] md:text-sm',
        'hover:bg-hover focus-visible:bg-hover',
        danger ? 'text-danger' : active ? 'text-accent' : 'text-fg',
      )}
    >
      {icon && <span className={cx('shrink-0', danger ? '' : active ? 'text-accent' : 'text-muted')}>{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="shrink-0 text-xs text-subtle">{hint}</span>}
    </button>
  );
}

/** Pill-shaped segmented control / chip. */
export function Chip({
  active,
  onClick,
  children,
  icon,
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors',
        active ? 'bg-fg text-canvas' : 'bg-elevated text-muted hover:text-fg',
      )}
    >
      {icon}
      {children}
    </button>
  );
}
