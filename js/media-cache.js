// Persistent client-side image cache (RAM Map + IndexedDB Blob store)
// Bypasses Supabase Storage's "Cache-Control: private, no-cache" header so photos
// render in <5ms across tab switches & app relaunches in BOTH Safari PWA and WKWebView IPA!

const DB_NAME = 'retrogram-img-cache-v1';
const STORE = 'blobs';
const MAX_ENTRIES = 160;

const memUrls = new Map();     // remoteUrl -> blob:... objectURL
const inflight = new Map();    // remoteUrl -> Promise<string>
let dbPromise = null;

function isCacheableUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (!url.startsWith('https://')) return false;
  return url.includes('/storage/v1/object/public/');
}

function openDb() {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const st = db.createObjectStore(STORE, { keyPath: 'url' });
          st.createIndex('ts', 'ts');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbPromise;
}

async function idbGet(url) {
  const db = await openDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(url);
      req.onsuccess = () => resolve(req.result?.blob || null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function idbPut(url, blob) {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ url, blob, ts: Date.now() });
    // Prune oldest entries occasionally so cache stays lean
    if (Math.random() < 0.15) pruneIdb(db);
  } catch {}
}

function pruneIdb(db) {
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const st = tx.objectStore(STORE);
    const cntReq = st.count();
    cntReq.onsuccess = () => {
      const excess = (cntReq.result || 0) - MAX_ENTRIES;
      if (excess <= 0) return;
      let removed = 0;
      const curReq = st.index('ts').openCursor();
      curReq.onsuccess = () => {
        const cur = curReq.result;
        if (cur && removed < excess) {
          cur.delete();
          removed++;
          cur.continue();
        }
      };
    };
  } catch {}
}

// Synchronous fast-path: returns cached blob: URL if already in RAM, else original URL
export function fastImgSrc(url) {
  if (!url) return '';
  return memUrls.get(url) || url;
}

// Seed cache immediately right after uploading a local blob (0ms display for your own new post/avatar/story!)
export function primeCachedBlob(remoteUrl, blob) {
  if (!remoteUrl || !blob) return;
  try {
    if (!memUrls.has(remoteUrl)) {
      memUrls.set(remoteUrl, URL.createObjectURL(blob));
    }
    idbPut(remoteUrl, blob);
  } catch {}
}

// Resolve remote URL -> cached blob: URL (from RAM -> IndexedDB -> 1-time CORS fetch)
export function resolveCachedUrl(url) {
  if (!isCacheableUrl(url)) return Promise.resolve(url);
  if (memUrls.has(url)) return Promise.resolve(memUrls.get(url));
  if (inflight.has(url)) return inflight.get(url);

  const p = (async () => {
    // 1. Check persistent IndexedDB cache (~3ms)
    const cachedBlob = await idbGet(url);
    if (cachedBlob) {
      const objUrl = URL.createObjectURL(cachedBlob);
      memUrls.set(url, objUrl);
      return objUrl;
    }
    // 2. Fetch once over network (Supabase Storage sends Access-Control-Allow-Origin: *)
    try {
      const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) return url;
      const blob = await res.blob();
      if (!blob || !blob.size) return url;
      const objUrl = URL.createObjectURL(blob);
      memUrls.set(url, objUrl);
      idbPut(url, blob);
      return objUrl;
    } catch {
      return url;
    }
  })().finally(() => inflight.delete(url));

  inflight.set(url, p);
  return p;
}

// Hydrate any <img data-csrc="..."> inside a container from RAM/IndexedDB/Network
export function hydrateCachedImages(root) {
  if (!root) return;
  const imgs = root.querySelectorAll('img[data-csrc]');
  for (const img of imgs) {
    const remote = img.dataset.csrc;
    if (!remote) continue;
    const hit = memUrls.get(remote);
    if (hit) {
      if (img.getAttribute('src') !== hit) img.src = hit;
      img.classList.add('img-ready');
      delete img.dataset.csrc;
      continue;
    }
    resolveCachedUrl(remote).then(resolved => {
      if (!img.isConnected) return;
      if (img.getAttribute('src') !== resolved) img.src = resolved;
      img.classList.add('img-ready');
      delete img.dataset.csrc;
    });
  }
}

// Warm cache in background for upcoming carousel slides, stories, or posts
export function prefetchUrls(urls = []) {
  for (const u of urls) {
    if (isCacheableUrl(u) && !memUrls.has(u) && !inflight.has(u)) {
      resolveCachedUrl(u).catch(() => {});
    }
  }
}
