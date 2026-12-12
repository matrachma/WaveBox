import type { Track } from '../api/types';
import { api } from '../api/client';

const supported = typeof navigator !== 'undefined' && 'mediaSession' in navigator;

export interface MediaHandlers {
  play: () => void;
  pause: () => void;
  stop: () => void;
  next: () => void;
  previous: () => void;
  seekBy: (delta: number) => void;
  seekTo: (time: number) => void;
}

export function initMediaSession(h: MediaHandlers) {
  if (!supported) return;
  const ms = navigator.mediaSession;
  const set = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
    try {
      ms.setActionHandler(action, fn);
    } catch {
      /* action unsupported by this browser */
    }
  };
  set('play', () => h.play());
  set('pause', () => h.pause());
  set('stop', () => h.stop());
  set('previoustrack', () => h.previous());
  set('nexttrack', () => h.next());
  set('seekbackward', (d) => h.seekBy(-(d.seekOffset || 10)));
  set('seekforward', (d) => h.seekBy(d.seekOffset || 10));
  set('seekto', (d) => {
    if (typeof d.seekTime === 'number') h.seekTo(d.seekTime);
  });
}

export function setMediaMetadata(track: Track | null) {
  if (!supported) return;
  if (!track) {
    navigator.mediaSession.metadata = null;
    return;
  }
  const origin = location.origin;
  const artwork: MediaImage[] = track.art_hash
    ? [{ src: origin + api.artUrl(track.art_hash), sizes: '512x512' }]
    : [
        { src: origin + '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: origin + '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ];
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork,
    });
  } catch (err) {
    console.warn('MediaMetadata failed', err);
  }
}

export function setMediaPlaybackState(state: MediaSessionPlaybackState) {
  if (!supported) return;
  navigator.mediaSession.playbackState = state;
}

export function setMediaPosition(duration: number, position: number, playbackRate: number) {
  if (!supported || typeof navigator.mediaSession.setPositionState !== 'function') return;
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position)) return;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: playbackRate > 0 ? playbackRate : 1,
      position: Math.min(Math.max(position, 0), duration),
    });
  } catch {
    /* ignore invalid state */
  }
}
