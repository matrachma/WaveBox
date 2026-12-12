/* WaveBox service worker: cache the app shell only.
   NEVER intercept /api/ (streaming uses Range/206) or Range requests. */
const CACHE = 'wavebox-shell-v1';

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      try {
        const res = await fetch('/');
        const html = await res.text();
        await cache.put('/', new Response(html, { headers: { 'Content-Type': 'text/html' } }));
        const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => u.startsWith('/assets/') || u.startsWith('/icons/'));
        await cache.addAll(urls);
      } catch (_) { /* shell will be cached on fetch */ }
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Critical rule: bypass API/stream and any Range request entirely.
  if (url.pathname.startsWith('/api/')) return;
  if (e.request.headers.has('range')) return;
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then((hit) => {
      if (hit) return hit;
      return fetch(e.request).then((res) => {
        if (res.ok && url.origin === location.origin) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, clone));
        }
        return res;
      }).catch(() => caches.match('/'));
    })
  );
});
