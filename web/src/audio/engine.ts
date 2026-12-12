/**
 * The single, app-wide HTMLAudioElement. It lives outside React so route
 * changes and re-renders never interrupt playback.
 */
export const audio: HTMLAudioElement = new Audio();
audio.preload = 'auto';
audio.crossOrigin = null;
// Keep it in the DOM (hidden): some mobile browsers are more reliable with
// media session / background playback when the element is attached.
audio.setAttribute('aria-hidden', 'true');
audio.style.display = 'none';
if (document.body) document.body.appendChild(audio);
else document.addEventListener('DOMContentLoaded', () => document.body.appendChild(audio));

let pendingSeek: number | null = null;

audio.addEventListener('loadedmetadata', () => {
  if (pendingSeek !== null) {
    const t = pendingSeek;
    pendingSeek = null;
    if (Number.isFinite(audio.duration) && t < audio.duration) audio.currentTime = t;
  }
});

export const engine = {
  load(src: string, startAt = 0) {
    pendingSeek = startAt > 0 ? startAt : null;
    audio.src = src;
    audio.load();
  },
  unload() {
    pendingSeek = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  },
  async play(): Promise<boolean> {
    try {
      await audio.play();
      return true;
    } catch (err) {
      // AbortError: a newer load() interrupted play(); NotAllowedError: no gesture.
      if ((err as DOMException)?.name !== 'AbortError') console.warn('play() failed:', err);
      return false;
    }
  },
  pause() {
    audio.pause();
  },
  seek(t: number) {
    if (!audio.src) return;
    const d = audio.duration;
    const target = Math.max(0, Number.isFinite(d) ? Math.min(t, Math.max(d - 0.25, 0)) : t);
    if (audio.readyState === 0) pendingSeek = target;
    else audio.currentTime = target;
  },
  setVolume(v: number, muted: boolean) {
    audio.volume = Math.min(1, Math.max(0, v));
    audio.muted = muted;
  },
  setRate(rate: number) {
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
  },
  get hasSource() {
    return !!audio.getAttribute('src');
  },
};
