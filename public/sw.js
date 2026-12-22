/* Solo recursos estáticos de Next.js e iconos propios. Nunca HTML, RSC, APIs ni adjuntos. */
const CACHE = 'fluxtable-shell-v1';
let generation = 0;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('fluxtable-shell-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data !== 'clear-shell') return;
  generation++;
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('fluxtable-shell-')) await caches.delete(key);
    }
    event.ports[0]?.postMessage('cleared');
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      url.search || request.mode === 'navigate' || request.headers.has('RSC') ||
      !(/^\/_next\/static\/.+\.(js|css|woff2?)$/.test(url.pathname) ||
        /^\/(favicon\.svg|icon-(192|512)\.png|apple-touch-icon\.png)$/.test(url.pathname))) return;

  const current = generation;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      const control = response.headers.get('cache-control') || '';
      if (response.ok && !response.redirected && response.type === 'basic' &&
          /immutable/i.test(control) && !/private|no-store/i.test(control) && current === generation) {
        try {
          const cache = await caches.open(CACHE);
          if (current === generation) await cache.put(request, response.clone());
        } catch { /* La red sigue funcionando si el almacenamiento está lleno. */ }
      }
      return response;
    } catch (error) {
      const cached = await caches.match(request, { cacheName: CACHE });
      if (cached) return cached;
      throw error;
    }
  })());
});
