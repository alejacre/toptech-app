// Bump VERSION when the strategy changes; activate drops every other cache.
const VERSION = 'v3';
const SHELL_CACHE = `toptech-shell-${VERSION}`;
const ASSET_CACHE = `toptech-assets-${VERSION}`;
const SHELL_ASSETS = ['/offline.html'];
// Build output under /_next/static is content-hashed, so a cached copy is always
// correct. Fonts and icons keep their URL when replaced, so they are served from
// the cache and refreshed in the background. Pages and API responses are never
// stored: they can carry signed-in career data.
const HASHED_ASSET = /^\/_next\/static\//;
const STABLE_ASSET = /^\/(?:fonts|icons)\//;
// Each deploy adds new hashed chunks; keep the cache from growing forever.
const MAX_ASSET_ENTRIES = 200;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const current = [SHELL_CACHE, ASSET_CACHE];
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) => Promise.all(keys.filter((k) => !current.includes(k)).map((k) => caches.delete(k)))),
      // Starts the page request while the worker boots instead of after.
      self.registration.navigationPreload?.enable(),
      self.clients.claim(),
    ]),
  );
});

async function trimAssets() {
  const cache = await caches.open(ASSET_CACHE);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ASSET_ENTRIES)).map((key) => cache.delete(key)));
}

async function store(event, cache, response) {
  // 206 (range) responses cannot be cached; only keep complete ones.
  if (response.status === 200) event.waitUntil(cache.put(event.request, response.clone()).then(trimAssets));
  return response;
}

async function cacheFirst(event) {
  const cache = await caches.open(ASSET_CACHE);
  return (await cache.match(event.request)) ?? store(event, cache, await fetch(event.request));
}

async function staleWhileRevalidate(event) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(event.request);
  const refresh = fetch(event.request).then((response) => store(event, cache, response));
  if (!cached) return refresh;
  event.waitUntil(refresh.catch(() => undefined));
  return cached;
}

async function networkFirstPage(event) {
  try {
    return (await event.preloadResponse) ?? (await fetch(event.request));
  } catch {
    return caches.match('/offline.html');
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstPage(event));
    return;
  }
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (HASHED_ASSET.test(url.pathname)) event.respondWith(cacheFirst(event));
  else if (STABLE_ASSET.test(url.pathname)) event.respondWith(staleWhileRevalidate(event));
});
