'use strict';

// Naikkan nilai ini setiap kali ada rilis final, supaya HP memuat versi baru.
const CACHE_VERSION = 'kurir-v2';

const PRECACHE = [
  './',
  './index.html',
  './offline.html',
  './styles.css',
  './lib.js',
  './app.js',
  './map.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
  );
  // Tidak memanggil skipWaiting() otomatis: pengguna yang memilih kapan memuat versi baru.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith('kurir-') && k !== CACHE_VERSION).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(navigate(req));
    return;
  }
  event.respondWith(cacheFirst(req));
});

// Aplikasi satu halaman: data ada di HP, jadi cangkangnya selalu dari cache.
async function navigate(req) {
  const cache = await caches.open(CACHE_VERSION);
  const scope = new URL('./', self.location).pathname;
  const path = new URL(req.url).pathname;

  if (path === scope || path === scope + 'index.html') {
    const shell = await cache.match('./index.html', { ignoreSearch: true });
    if (shell) return clean(shell);
    try {
      return await fetch(req);
    } catch (err) {
      const off = await cache.match('./offline.html');
      return off ? clean(off) : Response.error();
    }
  }

  // Alamat lain di dalam scope: normal saat online; saat offline tampilkan halaman fallback.
  try {
    return await fetch(req);
  } catch (err) {
    const off = await cache.match('./offline.html');
    return off ? clean(off) : Response.redirect(scope, 302);
  }
}

// Server seperti `npx serve` mengalihkan /index.html ke /index. Browser menolak respons hasil
// redirect untuk navigasi, jadi bungkus ulang tanpa tanda redirect.
async function clean(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE_VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    return Response.error();
  }
}
