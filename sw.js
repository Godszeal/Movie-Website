/* Hemora service worker: instant page loads, offline shell, and offline movie playback. */
importScripts('/js/offline-db.js');

const VERSION = 'v10';
const SHELL_CACHE = 'hemora-shell-' + VERSION;
const LIB_CACHE = 'hemora-libs-v1';
const IMG_CACHE = 'hemora-posters-v1';
const IMG_MAX = 400;
const PAGES = ['/index.html', '/details.html', '/search.html', '/watch.html', '/watchlist.html', '/downloads.html', '/offline.html'];
const LIB_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const WINDOW = 16 * 1024 * 1024;   // most of a video we hand back per request

function pageKey(url) {
  const u = new URL(url, self.location.origin);
  const path = u.pathname === '/' ? '/index.html' : u.pathname;
  return new Request(u.origin + path);
}

// Only our own files are fetched up front; fonts and icons from other sites are
// kept the first time a page uses them, so a slow outside host can never block install.
async function precache() {
  const shell = await caches.open(SHELL_CACHE);
  const assets = new Set(['/manifest.webmanifest', '/config.json', '/assets/hemora-logo.svg', '/assets/hemora-favicon.svg', '/assets/icons/icon-192.png']);

  await Promise.allSettled(PAGES.map(async page => {
    const res = await fetch(page, { cache: 'reload' });
    if (!res.ok || res.redirected) return;
    const html = await res.clone().text();
    await shell.put(pageKey(page), res);
    for (const match of html.matchAll(/(?:href|src)="([^"#]+)"/g)) {
      const value = match[1];
      if (value.startsWith('/') && !value.startsWith('//')) assets.add(value);
      else if (/^(css|js|assets)\//.test(value)) assets.add('/' + value);
    }
  }));

  await Promise.allSettled([...assets].map(async url => {
    const res = await fetch(url, { cache: 'reload' });
    if (res.ok) await shell.put(url, res);
  }));
}

self.addEventListener('install', event => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, LIB_CACHE, IMG_CACHE]);
    for (const name of await caches.keys()) if (!keep.has(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function staleWhileRevalidate(request, cacheName, key) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(key || request);
  const refresh = fetch(request).then(res => {
    if (res && res.ok && !res.redirected) cache.put(key || request, res.clone());
    return res;
  }).catch(() => null);
  if (cached) { refresh.catch(() => {}); return cached; }
  const fresh = await refresh;
  if (fresh) return fresh;
  return null;
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

// Posters and backdrops: shown from this phone after the first visit; the newest 400 are kept.
async function posterFirst(request) {
  const cache = await caches.open(IMG_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res && (res.ok || res.type === 'opaque')) {
    await cache.put(request, res.clone());
    const keys = await cache.keys();
    if (keys.length > IMG_MAX) await Promise.all(keys.slice(0, keys.length - IMG_MAX).map(k => cache.delete(k)));
  }
  return res;
}

async function serveOffline(request, id) {
  const item = await HemoraDB.getItem(id);
  if (!item || item.status !== 'done' || !item.size) return new Response('Not found', { status: 404 });
  const size = item.size;
  const CH = 4 * 1024 * 1024;
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
  let start = 0, end = size - 1, partial = false;
  if (range && (range[1] || range[2])) {
    partial = true;
    if (range[1] === '') start = Math.max(0, size - Number(range[2]));
    else { start = Number(range[1]); if (range[2]) end = Math.min(size - 1, Number(range[2])); }
    if (end - start + 1 > WINDOW) end = start + WINDOW - 1;
  }
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  }

  const last = Math.floor(end / CH);
  let next = Math.floor(start / CH);
  const body = new ReadableStream({
    async pull(controller) {
      if (next > last) { controller.close(); return; }
      const blob = await HemoraDB.getChunk(id, next);
      if (!blob) { controller.error(new Error('Missing piece ' + next)); return; }
      const chunkStart = next * CH;
      const from = Math.max(start, chunkStart) - chunkStart;
      const to = Math.min(end, chunkStart + blob.size - 1) - chunkStart + 1;
      controller.enqueue(new Uint8Array(await blob.slice(from, to).arrayBuffer()));
      next++;
    }
  });

  const headers = {
    'Content-Type': item.mime || 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1),
    'Cache-Control': 'no-store'
  };
  if (partial) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  return new Response(request.method === 'HEAD' ? null : body, { status: partial ? 206 : 200, headers });
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin && url.pathname.startsWith('/offline-media/')) {
    const id = decodeURIComponent(url.pathname.slice('/offline-media/'.length));
    event.respondWith(serveOffline(request, id).catch(() => new Response('Unavailable', { status: 500 })));
    return;
  }

  if (url.origin !== self.location.origin) {
    if (LIB_HOSTS.includes(url.hostname)) event.respondWith(cacheFirst(request, LIB_CACHE).catch(() => Response.error()));
    else if (request.destination === 'image') event.respondWith(posterFirst(request).catch(() => Response.error()));
    return;
  }
  if (url.pathname.startsWith('/api/')) return;
  if (request.method !== 'GET') return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const key = pageKey(request.url);
      const cache = await caches.open(SHELL_CACHE);
      const cached = await cache.match(key);
      const network = fetch(request).then(res => {
        if (res.ok && !res.redirected && (res.headers.get('content-type') || '').includes('text/html')) cache.put(key, res.clone());
        return res;
      });
      if (cached) { network.catch(() => {}); return cached; }
      try { return await network; }
      catch { return (await cache.match('/offline.html')) || Response.error(); }
    })());
    return;
  }

  event.respondWith((async () => {
    const res = await staleWhileRevalidate(request, SHELL_CACHE);
    return res || Response.error();
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUninitialized: true }).then(list => {
    for (const c of list) { if ('focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
