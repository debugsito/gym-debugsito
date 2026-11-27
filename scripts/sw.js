/* Los marcadores se completan en el build de Vite. */
const SHELL = 'ruta-shell-__BUILD_ID__';
const IMAGES = 'ruta-images-v1';
const PRECACHE = __PRECACHE_URLS__;
const IMAGE_LIMIT = 96;
const IMAGE_BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';

let dayImages = new Set();

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache =>
    cache.addAll(PRECACHE.map(url => new Request(url, { cache: 'reload' })))
  ).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('ruta-') && key !== SHELL && key !== IMAGES)
    .map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

async function cacheImage(request) {
  const cache = await caches.open(IMAGES);
  const existing = await cache.match(request);
  if (existing) return existing;
  const response = await fetch(request);
  if (response.ok) {
    try {
      await cache.put(request, response.clone());
      const keys = await cache.keys();
      const overflow = keys.length - IMAGE_LIMIT;
      if (overflow > 0) {
        const oldest = keys.filter(key => !dayImages.has(key.url)).slice(0, overflow);
        await Promise.all(oldest.map(key => cache.delete(key)));
      }
    } catch {
      /* Una caché llena no impide mostrar la foto en línea. */
    }
  }
  return response;
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.href.startsWith(IMAGE_BASE)) {
    // La precarga y los <img> usan una misma solicitud CORS, incluso en el primer arranque.
    event.respondWith(cacheImage(new Request(url.href, { mode: 'cors', credentials: 'omit' })));
    return;
  }
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  const key = req.mode === 'navigate' ? '/index.html' : url.pathname;
  if (!PRECACHE.includes(key)) return;
  event.respondWith(caches.open(SHELL).then(async cache => (await cache.match(key)) || fetch(req)));
});

self.addEventListener('message', event => {
  const data = event.data;
  if (data?.type !== 'CACHE_URLS' || !Array.isArray(data.urls)) return;
  const urls = [...new Set(data.urls)].filter(url => typeof url === 'string' && url.startsWith(IMAGE_BASE));
  dayImages = new Set(urls.slice(0, IMAGE_LIMIT).map(url => new URL(url).href));
  event.waitUntil(Promise.allSettled([...dayImages].map(url =>
    cacheImage(new Request(url, { mode: 'cors', credentials: 'omit' }))
  )));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const c of clients) {
        if ('focus' in c) return c.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('/');
    }),
  );
});
