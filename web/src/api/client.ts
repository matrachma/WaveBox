export interface Track {
  id: string; file_path: string; file_size: number; mtime: number; format: string;
  title: string; artist: string; album: string; album_artist: string;
  track_num: number; disc_num: number; year: number; genre: string;
  duration_sec: number; art_hash: string; play_count: number; last_played_at: number;
  is_favorite: boolean; created_at: number; updated_at: number;
}
export interface Playlist { id: string; name: string; created_at: number; updated_at: number; track_count: number; }
export interface Album { album: string; artist: string; album_artist: string; year: number; track_count: number; art_hash: string; }
export interface Artist { artist: string; track_count: number; }
export interface Folder { path: string; name: string; track_count: number; }
export interface ScanStatus { state: string; scanned_count: number; total_count: number; last_scan_at: number; error?: string; }

export class ApiError extends Error { status: number; pinRequired: boolean; constructor(s: number, m: string, p = false) { super(m); this.status = s; this.pinRequired = p || s === 401; } }

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...init });
  if (res.status === 401) throw new ApiError(401, 'PIN required', true);
  if (!res.ok) { const t = await res.text().catch(() => ''); throw new ApiError(res.status, t || res.statusText); }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}
const qs = (p: Record<string, string | number | boolean | undefined>) =>
  '?' + Object.entries(p).filter(([, v]) => v !== undefined && v !== '' && v !== false).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

export const api = {
  health: () => req<{ ok: boolean; pin_required: boolean }>('/api/health'),
  verifyPin: (pin: string) => req('/api/auth/verify', { method: 'POST', body: JSON.stringify({ pin }) }),
  tracks: (f: { q?: string; artist?: string; album?: string; favorite?: boolean; folder?: string; sort?: string; limit?: number; offset?: number; recent?: boolean } = {}) =>
    req<{ tracks: Track[]; total: number }>(`/api/tracks${qs(f)}`),
  albums: () => req<Album[]>('/api/albums'),
  album: (name: string) => req<{ tracks: Track[]; total: number }>(`/api/albums/${encodeURIComponent(name)}`),
  artists: () => req<Artist[]>('/api/artists'),
  artist: (name: string) => req<{ tracks: Track[]; total: number }>(`/api/artists/${encodeURIComponent(name)}`),
  folders: () => req<Folder[]>('/api/folders'),
  toggleFavorite: (id: string) => req<Track>(`/api/tracks/${id}/favorite`, { method: 'POST' }),
  recordPlayed: (id: string, durationSec?: number) => req(`/api/tracks/${id}/played`, { method: 'POST', body: JSON.stringify({ duration_sec: durationSec ?? 0 }) }),
  playlists: () => req<Playlist[]>('/api/playlists'),
  createPlaylist: (name: string) => req<Playlist>('/api/playlists', { method: 'POST', body: JSON.stringify({ name }) }),
  renamePlaylist: (id: string, name: string) => req<Playlist>(`/api/playlists/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  deletePlaylist: (id: string) => req(`/api/playlists/${id}`, { method: 'DELETE' }),
  playlistTracks: (id: string) => req<{ playlist: Playlist; tracks: Track[] }>(`/api/playlists/${id}`),
  addToPlaylist: (pid: string, trackId: string) => req(`/api/playlists/${pid}/tracks`, { method: 'POST', body: JSON.stringify({ track_id: trackId }) }),
  removeFromPlaylist: (pid: string, trackId: string) => req(`/api/playlists/${pid}/tracks/${trackId}`, { method: 'DELETE' }),
  reorderPlaylist: (pid: string, ids: string[]) => req(`/api/playlists/${pid}/reorder`, { method: 'PUT', body: JSON.stringify({ track_ids: ids }) }),
  scan: () => req<ScanStatus>('/api/scan', { method: 'POST' }),
  scanStatus: () => req<ScanStatus>('/api/scan/status'),
  streamUrl: (id: string) => `/api/stream/${id}`,
  artUrl: (hash?: string) => (hash ? `/api/art/${hash}` : '/icons/icon-192.png'),
};

export function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
