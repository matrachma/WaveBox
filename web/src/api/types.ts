export interface Track {
  id: string;
  path: string;
  file_size: number;
  mtime: number;
  format: string;
  title: string;
  artist: string;
  album: string;
  album_artist: string;
  track_num: number;
  disc_num: number;
  year: number;
  genre: string;
  duration_sec: number;
  art_hash: string;
  play_count: number;
  last_played_at: number;
  is_favorite: boolean;
  created_at: number;
  updated_at: number;
}

export interface Album {
  name: string;
  artist: string;
  year: number;
  track_count: number;
  duration_sec: number;
  art_hash: string;
}

export interface Artist {
  name: string;
  album_count: number;
  track_count: number;
  duration_sec: number;
  art_hash: string;
}

export interface Playlist {
  id: string;
  name: string;
  track_count: number;
  duration_sec: number;
  art_hashes: string[];
  created_at: number;
  updated_at: number;
}

export interface FolderEntry {
  name: string;
  path: string;
  track_count: number;
}

export interface FolderListing {
  path: string;
  name: string;
  parent: string | null;
  display_path: string;
  folders: FolderEntry[];
  tracks: Track[];
}

export interface ScanStatus {
  state: 'idle' | 'scanning';
  scanning: boolean;
  scanned_count: number;
  total_count: number;
  last_scan_at: number;
  started_at: number;
  added: number;
  updated: number;
  removed: number;
  error?: string;
}

export interface LibraryStats {
  tracks: number;
  albums: number;
  artists: number;
  playlists: number;
  total_size: number;
  total_duration_sec: number;
}

export interface ServerInfo {
  version: string;
  music_dirs: string[];
  pin_enabled: boolean;
  stats: LibraryStats;
  scan: ScanStatus;
}

export interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}
