import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, onUnauthorized } from './api/client';
import { AddToPlaylistDialog, LoginModal, PlaylistDialog, Toaster, TrackInfoDialog, TrackMenu } from './components/Dialogs';
import { FullPlayerSheet } from './components/FullPlayerSheet';
import { MiniPlayer, PlayerBar } from './components/PlayerBar';
import { QueueDrawer } from './components/QueueDrawer';
import { BottomNav, Sidebar } from './components/Shell';
import { Spinner } from './components/ui';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useIsDesktop } from './hooks/useMediaQuery';
import { ScrollContext } from './hooks/useVirtualList';
import { useRouter } from './lib/router';
import { AlbumDetailPage, AlbumsPage, ArtistDetailPage, ArtistsPage } from './pages/AlbumsPage';
import { FoldersPage } from './pages/FoldersPage';
import { PlaylistDetailPage, PlaylistsPage } from './pages/PlaylistsPage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { TracksPage } from './pages/TracksPage';
import { useLibrary } from './store/library';
import { restorePlayer } from './store/player';
import { useUI } from './store/ui';

function Routes() {
  const path = useRouter((s) => s.path);
  const search = useRouter((s) => s.search);
  const params = new URLSearchParams(search);
  const seg = path.split('/').filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });

  switch (seg[0]) {
    case undefined:
    case 'tracks':
      return <TracksPage kind="all" />;
    case 'favorites':
      return <TracksPage kind="favorites" />;
    case 'recent':
      return <TracksPage kind="recent" />;
    case 'albums':
      return seg[1] ? (
        <AlbumDetailPage key={path + search} name={seg[1]} artist={params.get('artist') ?? ''} />
      ) : (
        <AlbumsPage />
      );
    case 'artists':
      return seg[1] ? <ArtistDetailPage key={path} name={seg[1]} /> : <ArtistsPage />;
    case 'folders':
      return <FoldersPage path={params.get('path') ?? ''} />;
    case 'playlists':
      return seg[1] ? <PlaylistDetailPage key={path} id={seg[1]} /> : <PlaylistsPage />;
    case 'search':
      return <SearchPage />;
    case 'settings':
      return <SettingsPage />;
    default:
      return <TracksPage kind="all" />;
  }
}

let booted = false;
function boot() {
  if (booted) return;
  booted = true;
  const lib = useLibrary.getState();
  void lib.load();
  void lib.loadPlaylists();
  void lib.loadInfo();
  void restorePlayer();
}

export function App() {
  const desktop = useIsDesktop();
  const [authChecked, setAuthChecked] = useState(false);
  const loginOpen = useUI((s) => s.loginOpen);
  const path = useRouter((s) => s.path);
  const mainRef = useRef<HTMLElement>(null);
  useKeyboardShortcuts();

  useEffect(() => {
    const off = onUnauthorized(() => useUI.getState().setLoginOpen(true));
    api
      .authStatus()
      .then((st) => {
        if (st.pin_required && !st.authenticated) useUI.getState().setLoginOpen(true);
        else boot();
      })
      .catch(() => boot())
      .finally(() => setAuthChecked(true));
    return () => {
      off();
    };
  }, []);

  // Start at the top of each new page.
  useLayoutEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [path]);

  if (!authChecked) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="h-8 w-8 text-subtle" />
      </div>
    );
  }

  const onLogin = () => {
    booted = false;
    boot();
  };

  if (loginOpen && !booted) return <LoginModal onSuccess={onLogin} />;

  const main = (
    <main
      ref={mainRef}
      data-scroll-root
      id="main"
      className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain"
    >
      <Routes />
    </main>
  );

  return (
    <ScrollContext.Provider value={mainRef}>
      <a
        href="#main"
        className="sr-only z-[80] rounded bg-fg px-3 py-2 text-canvas focus:not-sr-only focus:fixed focus:left-2 focus:top-2"
      >
        Skip to content
      </a>
      {desktop ? (
        <div className="flex h-[100dvh] flex-col">
          <div className="flex min-h-0 flex-1">
            <Sidebar />
            <div className="flex min-w-0 flex-1 flex-col">{main}</div>
          </div>
          <PlayerBar />
        </div>
      ) : (
        <div className="flex h-[100dvh] flex-col">
          {main}
          <div className="shrink-0">
            <MiniPlayer />
            <BottomNav />
          </div>
        </div>
      )}
      <FullPlayerSheet />
      <QueueDrawer />
      <TrackMenu />
      <AddToPlaylistDialog />
      <PlaylistDialog />
      <TrackInfoDialog />
      <Toaster />
      {loginOpen && <LoginModal onSuccess={onLogin} />}
    </ScrollContext.Provider>
  );
}
