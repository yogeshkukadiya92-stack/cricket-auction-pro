const CACHE_PREFIX = 'cricket-auction-pro-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v5';
const SHELL_URL = '/index.html';
const NAVIGATION_TIMEOUT = 1500;
const builtAsset = /^\/assets\/[^/]+-[\w-]{8,}\.(?:js|css|woff2?|svg|png|webp|avif)$/;

async function storeShell(cache, response) {
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return;
  const html = await response.clone().text();
  const assets = [...new Set(Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g), match => match[1]).filter(url => builtAsset.test(url)))];
  if (!assets.some(url => url.endsWith('.js'))) return;
  const existing = await Promise.all(assets.map(url => cache.match(url)));
  const missing = assets.filter((_, index) => !existing[index]);
  if (missing.length) await cache.addAll(missing);
  await cache.put(SHELL_URL, response);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const response = await fetch(SHELL_URL, { cache: 'no-cache' });
    await storeShell(cache, response);
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    const cache = caches.open(CACHE_NAME).catch(() => null);
    const network = fetch(request);
    // Continue refreshing the cache even when this navigation uses the offline shell.
    event.waitUntil(Promise.all([network.then(response => response.clone()), cache])
      .then(([response, opened]) => opened && storeShell(opened, response)).catch(() => {}));
    event.respondWith((async () => {
      const opened = await cache;
      const fallback = await opened?.match(SHELL_URL).catch(() => undefined);
      if (!fallback) return network;
      let timer;
      try {
        const response = await Promise.race([
          network,
          new Promise(resolve => { timer = setTimeout(resolve, NAVIGATION_TIMEOUT); }),
        ]);
        return response && response.status < 500 ? response : fallback;
      } catch {
        return fallback;
      } finally {
        clearTimeout(timer);
      }
    })());
    return;
  }

  if (builtAsset.test(url.pathname) || url.pathname === '/player-placeholder.svg') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME).catch(() => null);
      const cached = await cache?.match(request).catch(() => undefined);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && !response.headers.get('content-type')?.includes('text/html')) {
        await cache?.put(request, response.clone()).catch(() => {});
      }
      return response;
    })());
  }
});
