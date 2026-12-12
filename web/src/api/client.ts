import type {
  Album,
  Artist,
  FolderListing,
  Paged,
  Playlist,
  ScanStatus,
  ServerInfo,
  Track,
} from './types';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();

/** Subscribe to 401 responses (used to show the PIN login modal). */
export function onUnauthorized(fn: Listener): () => void {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    unauthorizedListeners.forEach((fn) => fn());
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const enc = encodeURIComponent;

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '' || v === false) continue;
    parts.push(`${enc(k)}=${enc(v === true ? '1' : String(v))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

export interface TrackQuery {
  q?: string;
  artist?: string;
  album?: string;
  favorite?: boolean;
  recent?: boolean;
  folder?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}

export const api = {
  streamUrl: (id: string) => `/api/stream/${enc(id)}`,
  artUrl: (hash: string) => `/api/art/${enc(hash)}`,

  authStatus: () => request<{ pin_required: boolean; authenticated: boolean }>('GET', '/api/auth/status'),
  verifyPin: (pin: string) => request<{ ok: boolean }>('POST', '/api/auth/verify', { pin }),
  logout: () => request<{ ok: boolean }>('POST', '/api/auth/logout'),

  info: () => request<ServerInfo>('GET', '/api/info'),

  tracks: (q: TrackQuery = {}, signal?: AbortSignal) =>
    request<Paged<Track>>('GET', `/api/tracks${qs({ ...q })}`, undefined, signal),
  lookupTracks: (ids: string[]) => request<{ items: Track[] }>('POST', '/api/tracks/lookup', { ids }),
  toggleFavorite: (id: string, favorite?: boolean) =>
    request<{ id: string; is_favorite: boolean }>(
      'POST',
      `/api/tracks/${enc(id)}/favorite`,
      favorite === undefined ? undefined : { favorite },
    ),
  markPlayed: (id: string, durationSec?: number) =>
    request<Track>('POST', `/api/tracks/${enc(id)}/played`, durationSec ? { duration_sec: durationSec } : {}),

  albums: (params: { artist?: string; q?: string } = {}, signal?: AbortSignal) =>
    request<{ items: Album[]; total: number }>('GET', `/api/albums${qs(params)}`, undefined, signal),
  album: (name: string, artist?: string) =>
    request<{ album: Album; tracks: Track[] }>('GET', `/api/albums/${enc(name)}${qs({ artist })}`),
  artists: (params: { q?: string } = {}, signal?: AbortSignal) =>
    request<{ items: Artist[]; total: number }>('GET', `/api/artists${qs(params)}`, undefined, signal),
  artist: (name: string) =>
    request<{ artist: Artist; albums: Album[]; tracks: Track[] }>('GET', `/api/artists/${enc(name)}`),
  folders: (path?: string) => request<FolderListing>('GET', `/api/folders${qs({ path })}`),

  playlists: () => request<{ items: Playlist[] }>('GET', '/api/playlists'),
  playlist: (id: string) => request<{ playlist: Playlist; tracks: Track[] }>('GET', `/api/playlists/${enc(id)}`),
  createPlaylist: (name: string, trackIds: string[] = []) =>
    request<Playlist>('POST', '/api/playlists', { name, track_ids: trackIds }),
  renamePlaylist: (id: string, name: string) => request<Playlist>('PATCH', `/api/playlists/${enc(id)}`, { name }),
  deletePlaylist: (id: string) => request<void>('DELETE', `/api/playlists/${enc(id)}`),
  addToPlaylist: (id: string, trackIds: string[]) =>
    request<Playlist>('POST', `/api/playlists/${enc(id)}/tracks`, { track_ids: trackIds }),
  removeFromPlaylist: (id: string, trackId: string, position?: number) =>
    request<void>('DELETE', `/api/playlists/${enc(id)}/tracks/${enc(trackId)}${qs({ position })}`),
  reorderPlaylist: (id: string, trackIds: string[]) =>
    request<void>('PUT', `/api/playlists/${enc(id)}/reorder`, { track_ids: trackIds }),

  startScan: () => request<{ started: boolean; status: ScanStatus }>('POST', '/api/scan'),
  scanStatus: () => request<ScanStatus>('GET', '/api/scan/status'),
};
