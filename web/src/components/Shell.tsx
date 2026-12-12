import {
  AudioWaveform,
  Clock,
  Disc3,
  Folder,
  Heart,
  Library,
  ListMusic,
  MicVocal,
  Plus,
  Search,
  Settings,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { navigate, useRouter } from '../lib/router';
import { useLibrary } from '../store/library';
import { useUI } from '../store/ui';
import { Cover, IconButton, cx } from './ui';

function NavLink({
  to,
  icon,
  children,
  active,
}: {
  to: string;
  icon: ReactNode;
  children: ReactNode;
  active: boolean;
}) {
  return (
    <a
      href={to}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex min-h-[40px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
        active ? 'bg-hover text-fg' : 'text-muted hover:bg-hover/50 hover:text-fg',
      )}
    >
      <span className={active ? 'text-accent' : ''}>{icon}</span>
      <span className="truncate">{children}</span>
    </a>
  );
}

export function Logo() {
  return (
    <div className="flex items-center gap-2.5 px-3">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/15 text-accent">
        <AudioWaveform size={20} />
      </div>
      <span className="text-lg font-bold tracking-tight">WaveBox</span>
    </div>
  );
}

/** Desktop left sidebar (240px). */
export function Sidebar() {
  const path = useRouter((s) => s.path);
  const playlists = useLibrary((s) => s.playlists);
  const openDialog = useUI((s) => s.openPlaylistDialog);
  const is = (p: string) => (p === '/' ? path === '/' || path === '/tracks' : path === p || path.startsWith(p + '/'));
  return (
    <nav aria-label="Main" className="flex h-full w-[240px] shrink-0 flex-col gap-1 border-r border-line bg-surface py-4">
      <Logo />
      <div className="mt-5 flex flex-col gap-0.5 px-2">
        <NavLink to="/" icon={<Library size={18} />} active={is('/')}>
          Tracks
        </NavLink>
        <NavLink to="/albums" icon={<Disc3 size={18} />} active={is('/albums')}>
          Albums
        </NavLink>
        <NavLink to="/artists" icon={<MicVocal size={18} />} active={is('/artists')}>
          Artists
        </NavLink>
        <NavLink to="/folders" icon={<Folder size={18} />} active={is('/folders')}>
          Folders
        </NavLink>
        <NavLink to="/favorites" icon={<Heart size={18} />} active={is('/favorites')}>
          Favorites
        </NavLink>
        <NavLink to="/recent" icon={<Clock size={18} />} active={is('/recent')}>
          Recently played
        </NavLink>
        <NavLink to="/search" icon={<Search size={18} />} active={is('/search')}>
          Search
        </NavLink>
      </div>
      <div className="mt-5 flex items-center justify-between px-5">
        <a
          href="/playlists"
          onClick={(e) => {
            e.preventDefault();
            navigate('/playlists');
          }}
          className={cx(
            'text-xs font-semibold uppercase tracking-wider hover:text-fg',
            is('/playlists') ? 'text-fg' : 'text-subtle',
          )}
        >
          Playlists
        </a>
        <IconButton label="New playlist" size="sm" onClick={() => openDialog({ mode: 'create' })} className="-mr-2">
          <Plus size={16} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        {playlists.map((p) => (
          <a
            key={p.id}
            href={`/playlists/${p.id}`}
            onClick={(e) => {
              e.preventDefault();
              navigate(`/playlists/${p.id}`);
            }}
            aria-current={path === `/playlists/${p.id}` ? 'page' : undefined}
            className={cx(
              'flex min-h-[40px] items-center gap-3 rounded-lg px-3 text-sm transition-colors',
              path === `/playlists/${p.id}` ? 'bg-hover text-fg' : 'text-muted hover:bg-hover/50 hover:text-fg',
            )}
          >
            <Cover hash={p.art_hashes[0]} className="h-6 w-6" rounded="rounded" iconSize={12} />
            <span className="truncate">{p.name}</span>
          </a>
        ))}
        {playlists.length === 0 && (
          <button
            type="button"
            onClick={() => openDialog({ mode: 'create' })}
            className="flex min-h-[40px] w-full items-center gap-3 rounded-lg px-3 text-sm text-subtle hover:text-fg"
          >
            <ListMusic size={16} /> Create your first playlist
          </button>
        )}
      </div>
      <div className="px-2 pt-2">
        <NavLink to="/settings" icon={<Settings size={18} />} active={is('/settings')}>
          Settings
        </NavLink>
      </div>
    </nav>
  );
}

const LIBRARY_PATHS = ['/', '/tracks', '/albums', '/artists', '/folders', '/favorites', '/recent'];

/** Mobile bottom navigation with 4 primary tabs. */
export function BottomNav() {
  const path = useRouter((s) => s.path);
  const inLibrary = LIBRARY_PATHS.some((p) => (p === '/' ? path === '/' : path === p || path.startsWith(p + '/')));
  const tabs = [
    { to: '/', label: 'Library', icon: Library, active: inLibrary },
    { to: '/playlists', label: 'Playlists', icon: ListMusic, active: path.startsWith('/playlists') },
    { to: '/search', label: 'Search', icon: Search, active: path.startsWith('/search') },
    { to: '/settings', label: 'Settings', icon: Settings, active: path.startsWith('/settings') },
  ];
  return (
    <nav aria-label="Main" className="border-t border-line bg-surface/95 pb-safe backdrop-blur">
      <ul className="grid grid-cols-4">
        {tabs.map(({ to, label, icon: Icon, active }) => (
          <li key={to}>
            <a
              href={to}
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigate(to);
              }}
              className={cx(
                'flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium',
                active ? 'text-fg' : 'text-subtle',
              )}
            >
              <Icon size={22} className={active ? 'text-accent' : ''} strokeWidth={active ? 2.25 : 1.75} />
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Sticky page header. Publishes its height as --header-h on the scroll
 * container so sticky table headers can sit right below it.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  children,
  back,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  back?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const scroller = el?.closest('[data-scroll-root]') as HTMLElement | null;
    if (!el || !scroller) return;
    const set = () => scroller.style.setProperty('--header-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="sticky top-0 z-20 border-b border-line/60 bg-canvas/90 pt-safe backdrop-blur-md">
      <div className="flex min-h-[56px] items-center gap-2 px-4 md:px-6">
        {back}
        <div className="min-w-0 flex-1 py-2">
          <h1 className="truncate text-xl font-bold tracking-tight md:text-2xl">{title}</h1>
          {subtitle && <div className="truncate text-xs text-muted md:text-sm">{subtitle}</div>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </div>
      {children && <div className="px-4 pb-3 md:px-6">{children}</div>}
    </div>
  );
}

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · WaveBox` : 'WaveBox';
  }, [title]);
}
