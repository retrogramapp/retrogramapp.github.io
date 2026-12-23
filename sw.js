// Retrogram PWA service worker: fast shell caching for iOS Home Screen launch
const CACHE = 'retrogram-shell-v13';
const MEDIA_CACHE = 'retrogram-media-v1';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/config.js',
  './js/media-cache.js',
  './js/api.js',
  './js/api-supabase.js',
  './js/api-demo.js',
  './js/filters.js',
  './js/app.js',
  './img/wordmark.png',
  './img/icon.svg',
  './img/icon-light.svg',
  './img/apple-touch-icon-180.png',
  './img/icon-192.png',
  './img/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== MEDIA_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Cache-First for immutable Supabase Storage photos (bypasses Supabase "no-cache" header!)
  if (url.hostname.endsWith('.supabase.co') && url.pathname.includes('/storage/v1/object/public/photos/')) {
    e.respondWith(
      caches.open(MEDIA_CACHE).then(cache =>
        cache.match(req).then(hit => {
          if (hit) return hit;
          return fetch(req).then(res => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  if (url.origin !== location.origin) return;
  // Network-first so updates appear immediately, falling back to cache offline
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then(res => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req))
  );
});
