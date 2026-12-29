// Retrogram PWA service worker: fast shell caching for iOS Home Screen launch
const CACHE = 'retrogram-shell-v22';
const MEDIA_CACHE = 'retrogram-media-v1';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './css/landing.css',
  './js/config.js',
  './js/landing.js',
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
  './img/preview-feed.jpg',
  './img/preview-dm.jpg',
  './img/preview-dark.jpg',
  './img/qr-retrogram.svg',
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
    }).catch(() => caches.match(req, { ignoreSearch: true }))
  );
});

// Web Push Notifications (free iOS 16.4+ Home Screen PWA + desktop browsers)
// Always use title "Retrogram" so iOS hides the redundant "from Retrogram" line
// and displays a clean 2-line layout: Retrogram on top, info on the bottom.
self.addEventListener('push', e => {
  let data = { title: 'Retrogram', body: 'New activity on Retrogram', url: '#/', tag: 'retrogram' };
  try {
    if (e.data) data = { ...data, ...e.data.json() };
  } catch {
    if (e.data) data.body = e.data.text() || data.body;
  }
  const rawTitle = String(data.title || '').trim();
  let body = String(data.body || '').trim();
  if (rawTitle && rawTitle.toLowerCase() !== 'retrogram' && !body.toLowerCase().startsWith(rawTitle.toLowerCase())) {
    body = body ? `${rawTitle}: ${body}` : rawTitle;
  }
  e.waitUntil(
    self.registration.showNotification('Retrogram', {
      body: body || 'New activity on Retrogram',
      icon: data.icon || './img/icon-192.png',
      badge: data.badge || './img/icon-192.png',
      tag: data.tag || 'retrogram',
      renotify: true,
      data: { url: data.url || '#/' },
    })
  );
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const targetHash = (e.notification.data && e.notification.data.url) || '#/';
  const baseUrl = new URL('./', self.registration.scope).href;
  const fullUrl = baseUrl + (targetHash.startsWith('#') ? targetHash : '#/' + targetHash.replace(/^\/+/, ''));

  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if (client.url.startsWith(baseUrl) && 'focus' in client) {
          client.postMessage({ type: 'rg-open-url', url: targetHash });
          return client.focus();
        }
      }
      return self.clients.openWindow(fullUrl);
    })
  );
});
