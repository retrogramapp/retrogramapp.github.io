// Retrogram Native iOS v3.0 Bridge (Unified Async Request/Response API)
// Works seamlessly with Retrogram iOS v3.0+ IPA and degrades gracefully on Safari/PWA/Desktop.

const pendingReqs = new Map();
let reqSeq = 1;

window.__rgNativeResolve = function (payload) {
  if (!payload || !payload.reqId) return;
  const entry = pendingReqs.get(payload.reqId);
  if (!entry) return;
  pendingReqs.delete(payload.reqId);
  clearTimeout(entry.timer);
  entry.resolve(payload.result || { ok: false });
};

export function getNativeManifest() {
  return window.__rgNative || null;
}

export function hasNativeCap(cap) {
  const m = window.__rgNative;
  return !!(m && Array.isArray(m.capabilities) && m.capabilities.includes(cap));
}

export function nativeCall(type, params = {}, timeoutMs = 20000) {
  const bridge = window.webkit?.messageHandlers?.retrogram;
  if (!bridge) return Promise.resolve(null);
  const reqId = `rg_${Date.now()}_${reqSeq++}`;
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      if (pendingReqs.has(reqId)) {
        pendingReqs.delete(reqId);
        resolve({ ok: false, error: 'Native request timed out' });
      }
    }, timeoutMs);
    pendingReqs.set(reqId, { resolve, timer });
    try {
      bridge.postMessage({ type, reqId, ...params });
    } catch (err) {
      pendingReqs.delete(reqId);
      clearTimeout(timer);
      resolve({ ok: false, error: err?.message || 'Bridge unavailable' });
    }
  });
}

// Convenience typed wrappers
export const nativePhotosLatestThumb = () =>
  hasNativeCap('photokit') ? nativeCall('photosLatestThumb', {}, 8000) : Promise.resolve(null);

export const nativePhotosListAlbums = () =>
  hasNativeCap('photokit') ? nativeCall('photosListAlbums', {}, 15000) : Promise.resolve(null);

export const nativePhotosGetAssets = ({ albumId = 'recents', offset = 0, limit = 30, mediaType = 'all' } = {}) =>
  hasNativeCap('photokit') ? nativeCall('photosGetAssets', { albumId, offset, limit, mediaType }, 20000) : Promise.resolve(null);

export const nativePhotosExportAsset = ({ assetId, maxEdge = 1440 } = {}) =>
  hasNativeCap('photokit') ? nativeCall('photosExportAsset', { assetId, maxEdge }, 45000) : Promise.resolve(null);

export const nativeCamStart = (opts = {}) =>
  hasNativeCap('underlayCamera') ? nativeCall('camStart', opts, 12000) : Promise.resolve(null);

export const nativeCamSetFrame = (rect = {}) =>
  hasNativeCap('underlayCamera') ? nativeCall('camSetFrame', rect, 4000) : Promise.resolve(null);

export const nativeCamFlip = (opts = {}) =>
  hasNativeCap('underlayCamera') ? nativeCall('camFlip', opts, 10000) : Promise.resolve(null);

export const nativeCamSetMode = (opts = {}) =>
  hasNativeCap('underlayCamera') ? nativeCall('camSetMode', opts, 10000) : Promise.resolve(null);

export const nativeCamZoom = (zoom, animated = false) =>
  hasNativeCap('underlayCamera') ? nativeCall('camZoom', { zoom, animated }, 3000) : Promise.resolve(null);

export const nativeCamFlash = mode =>
  hasNativeCap('underlayCamera') ? nativeCall('camFlash', { mode }, 3000) : Promise.resolve(null);

export const nativeCamFocus = (x, y) =>
  hasNativeCap('underlayCamera') ? nativeCall('camFocus', { x, y }, 3000) : Promise.resolve(null);

export const nativeCamSnap = (aspect = '9:16') =>
  hasNativeCap('underlayCamera') ? nativeCall('camSnap', { aspect }, 15000) : Promise.resolve(null);

export const nativeCamRecStart = (maxDuration = 15) =>
  hasNativeCap('underlayCamera') ? nativeCall('camRecStart', { maxDuration }, 10000) : Promise.resolve(null);

export const nativeCamRecStop = () =>
  hasNativeCap('underlayCamera') ? nativeCall('camRecStop', {}, 5000) : Promise.resolve(null);

export const nativeCamStop = () =>
  hasNativeCap('underlayCamera') ? nativeCall('camStop', {}, 5000) : Promise.resolve(null);

export const nativeGetLocation = () =>
  hasNativeCap('location') ? nativeCall('getLocation', {}, 15000) : Promise.resolve(null);

export const nativeSetBadgeCount = count =>
  hasNativeCap('badgeCount') ? nativeCall('setBadgeCount', { count: Math.max(0, count | 0) }, 4000) : Promise.resolve(null);

export const nativeReloadApp = ({ clearCache = true } = {}) =>
  hasNativeCap('reload') ? nativeCall('reloadApp', { clearCache }, 5000) : Promise.resolve(null);

export const nativeOpenSettings = () =>
  hasNativeCap('reload') ? nativeCall('openSettings', {}, 3000) : Promise.resolve(null);

export const nativeOpenBrowser = url =>
  hasNativeCap('inAppBrowser') ? nativeCall('openBrowser', { url }, 5000) : Promise.resolve(null);

export const nativePickContact = () =>
  hasNativeCap('contacts') ? nativeCall('pickContact', {}, 60000) : Promise.resolve(null);

export const nativeBiometricAuth = reason =>
  hasNativeCap('biometrics') ? nativeCall('biometricAuth', { reason }, 60000) : Promise.resolve(null);
