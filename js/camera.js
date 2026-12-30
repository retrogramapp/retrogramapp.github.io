// Retrogram 2011 iOS 5 Camera & Native Gallery Bridge (v34)
// - On iOS v3.0+ IPA: drives Apple's live 60fps multi-lens AVFoundation Underlay Engine
//   behind this HTML/CSS Retrogram Camera UI (so camera UI updates over-the-air forever!)
// - On older IPAs (v2.3–v2.6): opens standalone native Swift camera VC cleanly
// - On Safari / Home Screen PWA / Desktop: runs WebRTC getUserMedia camera seamlessly

import { FILTERS, filterToCss } from './filters.js?v=34';
import {
  hasNativeCap, nativePhotosLatestThumb,
  nativeCamStart, nativeCamSetFrame, nativeCamFlip, nativeCamSetMode,
  nativeCamZoom, nativeCamFlash, nativeCamFocus, nativeCamSnap,
  nativeCamRecStart, nativeCamRecStop, nativeCamStop,
} from './native-bridge.js?v=34';

const CAM_FILTERS = ['normal', 'sunday', 'coast', 'honey', 'dusk', 'faded', 'polar', 'ember', 'noir', 'sepia', 'chrome'];
const LAST_THUMB_KEY = 'rg-last-photo-thumb';

// Exact same camera glyph used on the bottom tabbar (#tab-new) so it stays identical on open!
const TABBAR_CAM_SVG = '<svg viewBox="0 0 24 24"><path class="ic-main" fill-rule="evenodd" d="M8.6 4.3h6.8l1.6 2.6H20a2.1 2.1 0 0 1 2.1 2.1v10.2a2.1 2.1 0 0 1-2.1 2.1H4a2.1 2.1 0 0 1-2.1-2.1V9a2.1 2.1 0 0 1 2.1-2.1h3zM12 8.1a5.4 5.4 0 1 0 0 10.8 5.4 5.4 0 0 0 0-10.8zM17.3 8.6h2.6v1.7h-2.6z"/><circle class="ic-main" cx="12" cy="13.5" r="3.7"/><path class="ic-gloss" d="M3.6 9.2A1.4 1.4 0 0 1 5 7.8h14a1.4 1.4 0 0 1 1.4 1.4v2.2c-4.9-1.3-12-1.3-16.8 0z"/><ellipse cx="10.7" cy="12.2" rx="1.3" ry=".85" fill="#fff" opacity=".6"/></svg>';

let pendingNativeResolve = null;
let pendingSaveResolve = null;
let pendingGalleryResolve = null;

window.__rgNativeCameraResult = function (payload) {
  const cb = pendingNativeResolve;
  pendingNativeResolve = null;
  if (cb) cb(payload || { kind: 'cancel' });
};

window.__rgNativeSaveResult = function (payload) {
  const cb = pendingSaveResolve;
  pendingSaveResolve = null;
  if (cb) cb(payload || { ok: false });
};

window.__rgNativeGalleryResult = function (payload) {
  const cb = pendingGalleryResolve;
  pendingGalleryResolve = null;
  if (cb) cb(payload || { kind: 'cancel' });
};

function base64ToFile(b64, mime, filename) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], filename, { type: mime });
}

async function blobToBase64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result || '');
      const idx = s.indexOf(',');
      res(idx >= 0 ? s.slice(idx + 1) : s);
    };
    r.onerror = () => rej(new Error('Could not read file'));
    r.readAsDataURL(blob);
  });
}

function haptic(style = 'light') {
  try { window.webkit?.messageHandlers?.retrogram?.postMessage({ type: 'haptic', style }); } catch {}
}

export function rememberLatestPhotoThumb(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return;
  try {
    if (dataUrl.length < 48000) localStorage.setItem(LAST_THUMB_KEY, dataUrl);
  } catch {}
}

export function rememberLatestPhotoFromCanvas(canvas) {
  if (!canvas) return;
  try {
    const sw = canvas.width || 1, sh = canvas.height || 1;
    const s = Math.min(sw, sh);
    const t = document.createElement('canvas');
    t.width = t.height = 112;
    const ctx = t.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, (sw - s) / 2, (sh - s) / 2, s, s, 0, 0, 112, 112);
    rememberLatestPhotoThumb(t.toDataURL('image/jpeg', 0.72));
  } catch {}
}

export function getLatestPhotoThumb() {
  try { return localStorage.getItem(LAST_THUMB_KEY) || ''; } catch { return ''; }
}

/**
 * Opens the Native iOS PhotoKit Recents & Albums Gallery Picker (v2.5+ IPA).
 * Tile #1 is the Retrogram Camera button; includes full iPhone Photos album switcher.
 * Returns null if not running in the v2.5+ native iOS IPA so callers fall back cleanly.
 */
export function openNativeGalleryPicker({ allowMulti = true } = {}) {
  const bridge = window.webkit?.messageHandlers?.retrogram;
  if (!bridge || window.__rgNativeGalleryPicker !== true) return null;
  return new Promise(resolve => {
    pendingGalleryResolve = payload => {
      if (!payload || payload.kind === 'cancel') { resolve({ kind: 'cancel' }); return; }
      if (payload.kind === 'camera') { resolve({ kind: 'camera' }); return; }
      if (payload.kind === 'files' && Array.isArray(payload.items)) {
        const files = payload.items
          .filter(it => it && it.data)
          .map((it, idx) => {
            const mime = it.mime || (it.kind === 'video' ? 'video/mp4' : 'image/jpeg');
            const ext = it.kind === 'video' ? 'mp4' : 'jpg';
            return base64ToFile(it.data, mime, `retrogram-pick-${Date.now()}-${idx}.${ext}`);
          });
        resolve({ kind: 'files', files });
        return;
      }
      resolve({ kind: 'cancel' });
    };
    try {
      bridge.postMessage({ type: 'openGalleryPicker', allowMulti: !!allowMulti });
    } catch {
      pendingGalleryResolve = null;
      resolve(null);
    }
  });
}

export async function saveMediaToPhotos({ blob, filename = `retrogram-${Date.now()}.jpg`, kind = 'image' } = {}) {
  if (!blob) return { ok: false, error: 'Nothing to save.' };
  const mime = blob.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg');
  const bridge = window.webkit?.messageHandlers?.retrogram;

  if (bridge && window.__rgNativeSavePhotos === true) {
    try {
      const b64 = await blobToBase64(blob);
      const res = await new Promise(resolve => {
        pendingSaveResolve = resolve;
        setTimeout(() => {
          if (pendingSaveResolve === resolve) { pendingSaveResolve = null; resolve({ ok: false, error: 'Timed out saving to Photos.' }); }
        }, 15000);
        bridge.postMessage({ type: 'saveToPhotos', kind, mime, data: b64 });
      });
      if (res?.ok) return { ok: true, method: 'native' };
      if (res?.error) return { ok: false, error: res.error };
    } catch {}
  }

  const file = blob instanceof File ? blob : new File([blob], filename, { type: mime });
  if (navigator.share && navigator.canShare) {
    try {
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Retrogram' });
        return { ok: true, method: 'share' };
      }
    } catch (err) {
      if (err?.name === 'AbortError') return { ok: false, cancelled: true };
    }
  }

  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return { ok: true, method: 'download' };
  } catch (err) {
    return { ok: false, error: err?.message || 'Could not save media.' };
  }
}

export function openRetrogramCamera({
  allowVideo = true,
  defaultAspect = '9:16',
  fallbackThumbUrl = '',
  onCapture = () => {},
  onLibrary = null,
  onCancel = null,
  onSystemFallback = null,
} = {}) {
  // On iOS v3.0+ IPA: use our OTA-editable HTML/CSS Retrogram Camera backed by live Apple AVFoundation underlay!
  if (hasNativeCap('underlayCamera')) {
    return openWebCamera({
      allowVideo, defaultAspect, fallbackThumbUrl,
      onCapture, onLibrary, onCancel, onSystemFallback,
      useNativeUnderlay: true,
    });
  }
  // Backward compatibility for iOS v2.3–v2.6 IPAs
  const bridge = window.webkit?.messageHandlers?.retrogram;
  if (bridge && window.__rgNativeCamera === true) {
    return new Promise(resolve => {
      pendingNativeResolve = res => {
        resolve(res);
        if (!res || res.kind === 'cancel') { onCancel?.(); return; }
        if (res.kind === 'library') { onLibrary?.(); return; }
        if ((res.kind === 'image' || res.kind === 'video') && res.data) {
          const mime = res.mime || (res.kind === 'video' ? 'video/mp4' : 'image/jpeg');
          const ext = res.kind === 'video' ? 'mp4' : 'jpg';
          const file = base64ToFile(res.data, mime, `retrogram-${Date.now()}.${ext}`);
          onCapture({ file, kind: res.kind, filter: res.filter || 'normal', aspect: res.aspect || defaultAspect || '9:16' });
        }
      };
      try {
        bridge.postMessage({ type: 'openCamera', allowVideo: !!allowVideo, defaultAspect: defaultAspect || '9:16' });
      } catch {
        pendingNativeResolve = null;
        openWebCamera({ allowVideo, defaultAspect, fallbackThumbUrl, onCapture, onLibrary, onCancel, onSystemFallback, useNativeUnderlay: false });
        resolve(null);
      }
    });
  }

  return openWebCamera({ allowVideo, defaultAspect, fallbackThumbUrl, onCapture, onLibrary, onCancel, onSystemFallback, useNativeUnderlay: false });
}

function openWebCamera({ allowVideo, defaultAspect, fallbackThumbUrl, onCapture, onLibrary, onCancel, onSystemFallback, useNativeUnderlay = false }) {
  document.querySelectorAll('.rg-cam, .rg-cam-flash').forEach(el => el.remove());

  let mode = 'photo';
  let facing = 'environment';
  let flashMode = 'auto';
  let frameAspect = defaultAspect || '9:16'; // '9:16' (default full-bleed) | '4:5' | '1:1'
  let showGrid = true;
  let showFilters = false;
  let liveFilter = 'normal';
  let zoom = 1;
  let minZoom = 1;
  let maxZoom = useNativeUnderlay ? 6 : 4;
  let hasUltraWide = false;
  let maxHwZoom = 1;
  let hwZoomSupported = false;
  let zoomAnimRaf = 0;
  let dialHideTimer = 0;
  let lastHapticStop = 1;
  let stream = null;
  let recorder = null;
  let recChunks = [];
  let recTimer = 0;
  let recStartAt = 0;
  let isRecording = false;
  let closed = false;
  let nativeReady = false;

  if (useNativeUnderlay) {
    document.documentElement.classList.add('rg-underlay-cam');
  }

  const flashOverlay = document.createElement('div');
  flashOverlay.className = 'rg-cam-flash';
  document.body.appendChild(flashOverlay);

  const root = document.createElement('div');
  root.className = 'rg-cam';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Retrogram Camera');

  const irisBlades = Array.from({ length: 8 }, (_, i) => {
    const a = i * 45;
    return `<g class="rg-iris-blade" style="--a:${a}deg">
      <path d="M50,50 C50,24 62,6 88,-24 L126,14 C96,36 74,47 50,50 Z"
            fill="url(#rg-iris-blade-grad)" stroke="rgba(226,193,162,0.16)" stroke-width="0.65"/>
      <path d="M50,50 C50,24 62,6 88,-24" fill="none" stroke="rgba(0,0,0,0.72)" stroke-width="1.05"/>
    </g>`;
  }).join('');

  const zoomTicksHtml = Array.from({ length: 31 }, (_, i) => {
    const val = +(1 + i * 0.1).toFixed(1);
    const maj = Math.abs(val - 1) < 0.01 || Math.abs(val - 1.5) < 0.01 || Math.abs(val - 2) < 0.01 || Math.abs(val - 3) < 0.01 || Math.abs(val - 4) < 0.01;
    return `<i class="${maj ? 'maj' : ''}"></i>`;
  }).join('');

  const latestThumb = getLatestPhotoThumb() || fallbackThumbUrl;
  const libBtnInner = latestThumb
    ? `<img src="${latestThumb.replace(/"/g, '&quot;')}" alt="Photo Library">`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" stroke="none"/><path d="m21 16-5-5-6 6-3-3-4 4"/></svg>`;

  const flashOnSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z"/></svg>';
  const flashOffSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 9.5 6.8M6.6 10.6 4 14h6l-1 8 5.2-6.9M17.3 11 18 10h-4.5"/><path d="M3 3l18 18"/></svg>';

  const stageArCls = frameAspect === '1:1' ? ' ar-1x1' : frameAspect === '4:5' ? ' ar-4x5' : '';
  const arLblInit = frameAspect === '9:16' ? '9:16' : frameAspect;

  root.innerHTML = `
    <div class="rg-cam-top">
      <button type="button" class="rg-cam-pill icon-only" id="rgc-close" aria-label="Close camera">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
      <div class="rg-cam-capsule">
        <button type="button" class="rg-cam-cap-btn" id="rgc-flash" aria-label="Flash">
          <span id="rgc-flash-ico" style="display:inline-flex">${flashOnSvg}</span>
          <span id="rgc-flash-lbl">Auto</span>
        </button>
        <button type="button" class="rg-cam-cap-btn on" id="rgc-grid" aria-label="Toggle grid">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></svg>
        </button>
        <button type="button" class="rg-cam-cap-btn ${frameAspect !== '9:16' ? 'on' : ''}" id="rgc-ar" aria-label="Frame aspect ratio">
          <span id="rgc-ar-lbl">${arLblInit}</span>
        </button>
        <button type="button" class="rg-cam-cap-btn" id="rgc-flt-btn" aria-label="Live filters">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9.5" cy="9.5" r="5"/><circle cx="14.5" cy="14.5" r="5"/></svg>
          <span id="rgc-flt-lbl">Filter</span>
        </button>
      </div>
      <button type="button" class="rg-cam-pill icon-only" id="rgc-flip" aria-label="Flip camera">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10l-2-2m2 2-2 2M17 17H7l2 2m-2-2 2-2"/></svg>
      </button>
    </div>

    <div class="rg-cam-rec-pill" id="rgc-rec-pill" hidden>
      <i class="rg-cam-rec-dot"></i>
      <span id="rgc-rec-time">00:00 / 00:15</span>
    </div>

    <div class="rg-cam-stage-wrap">
      <div class="rg-cam-stage${stageArCls}" id="rgc-stage">
        <video class="rg-cam-video" id="rgc-video" playsinline autoplay muted></video>
        <div class="rg-cam-grid" id="rgc-grid-el"></div>
        <div class="rg-cam-focus" id="rgc-focus"></div>
        <div class="rg-cam-iris closed" id="rgc-iris">
          <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
            <defs>
              <linearGradient id="rg-iris-blade-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="#3c2f26"/>
                <stop offset="0.48" stop-color="#221914"/>
                <stop offset="1" stop-color="#110c09"/>
              </linearGradient>
            </defs>
            ${irisBlades}
            <circle class="rg-iris-ring" cx="50" cy="50" r="8" fill="#130e0b" stroke="rgba(226,193,162,0.22)" stroke-width="0.9"/>
          </svg>
        </div>

        <div class="rg-cam-zoom-dock" id="rgc-zoom-dock">
          <div class="rg-cam-zoom-dial" id="rgc-zoom-dial" hidden>
            <span class="rg-zoom-readout" id="rgc-zoom-readout">1.0×</span>
            <div class="rg-zoom-ruler-wrap">
              <div class="rg-zoom-needle"></div>
              <div class="rg-zoom-ticks" id="rgc-zoom-ticks">${zoomTicksHtml}</div>
            </div>
          </div>
          <div class="rg-cam-zoom-pill" id="rgc-zoom-pill" aria-label="Zoom — tap or drag smoothly">
            <button type="button" class="on" data-z="1">1×</button>
            <button type="button" data-z="1.5">1.5×</button>
            <button type="button" data-z="2">2×</button>
            <button type="button" data-z="3">3×</button>
          </div>
        </div>

        <div class="rg-cam-fallback" id="rgc-fallback" hidden>
          <h3 id="rgc-fb-title">Camera Unavailable</h3>
          <p id="rgc-fb-msg">Allow camera access in Safari / iPhone Settings, or use the system camera below.</p>
          <div class="rg-cam-fallback-acts">
            <button type="button" class="btn primary wide" id="rgc-sys">Open System Camera</button>
            <button type="button" class="btn wide" id="rgc-fb-lib">Choose from Library</button>
          </div>
        </div>
      </div>
    </div>

    <div class="rg-cam-filters" id="rgc-filters" hidden>
      ${CAM_FILTERS.map(k => `<button type="button" class="rg-cam-flt-chip ${k === 'normal' ? 'on' : ''}" data-cf="${k}">${FILTERS[k]?.label || k}</button>`).join('')}
    </div>

    <div class="rg-cam-deck">
      <div class="rg-cam-rec-bar" id="rgc-rec-bar" hidden><i id="rgc-rec-fill"></i></div>
      <button type="button" class="rg-cam-lib-btn" id="rgc-lib" aria-label="Photo Library">${libBtnInner}</button>

      <div class="rg-cam-shutter-well" id="rgc-shutter-well">
        <button type="button" class="rg-cam-shutter" id="rgc-shutter" aria-label="Take photo">${TABBAR_CAM_SVG}</button>
      </div>

      ${allowVideo ? `
        <div class="rg-cam-mode-wrap" id="rgc-mode-wrap">
          <button type="button" class="rg-cam-mode-ico on" id="rgc-mode-photo" aria-label="Photo mode">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 5h6l1.5 2H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3.5L9 5zm3 4a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z"/></svg>
          </button>
          <button type="button" class="rg-cam-mode-track" id="rgc-mode" aria-label="Toggle Photo or Video">
            <span class="rg-cam-mode-thumb"></span>
          </button>
          <button type="button" class="rg-cam-mode-ico" id="rgc-mode-video" aria-label="Video mode">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zm14 3.2L22 7v10l-5-3.2v-3.6z"/></svg>
          </button>
        </div>
      ` : '<span></span>'}
    </div>
  `;

  document.body.appendChild(root);

  const $ = s => root.querySelector(s);
  const video = $('#rgc-video');
  const stage = $('#rgc-stage');
  const iris = $('#rgc-iris');
  const focusBox = $('#rgc-focus');
  const shutterBtn = $('#rgc-shutter');
  const shutterWell = $('#rgc-shutter-well');
  const modeTrack = $('#rgc-mode');
  const modePhotoBtn = $('#rgc-mode-photo');
  const modeVideoBtn = $('#rgc-mode-video');
  const recPill = $('#rgc-rec-pill');
  const recTime = $('#rgc-rec-time');
  const recBar = $('#rgc-rec-bar');
  const recFill = $('#rgc-rec-fill');
  const fallbackEl = $('#rgc-fallback');
  const zoomDock = $('#rgc-zoom-dock');
  const zoomPill = $('#rgc-zoom-pill');
  const zoomDial = $('#rgc-zoom-dial');
  const zoomReadout = $('#rgc-zoom-readout');
  const zoomTicks = $('#rgc-zoom-ticks');

  const stopStream = () => {
    if (stream) {
      stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
      stream = null;
    }
  };

  const syncNativeFrame = () => {
    if (!useNativeUnderlay || closed || !stage) return;
    const r = stage.getBoundingClientRect();
    nativeCamSetFrame({
      x: Math.round(r.left),
      y: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
      radius: frameAspect === '9:16' ? 16 : 10,
      bottomOnly: frameAspect === '9:16',
    });
  };
  const onResizeFrame = () => syncNativeFrame();
  if (useNativeUnderlay) window.addEventListener('resize', onResizeFrame);

  // Pull real latest iPhone Camera Roll photo natively via PhotoKit when running in iOS v3.0+!
  if (hasNativeCap('photokit')) {
    nativePhotosLatestThumb().then(res => {
      if (!closed && res?.ok && res.dataUrl) {
        const libBtn = $('#rgc-lib');
        if (libBtn) libBtn.innerHTML = `<img src="${res.dataUrl}" alt="Photo Library">`;
      }
    }).catch(() => {});
  }

  const cleanup = () => {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(zoomAnimRaf);
    clearTimeout(dialHideTimer);
    clearInterval(recTimer);
    if (useNativeUnderlay) {
      window.removeEventListener('resize', onResizeFrame);
      window.__rgNativeCamVideoDone = null;
      nativeCamStop();
      document.documentElement.classList.remove('rg-underlay-cam');
    }
    if (recorder && recorder.state === 'recording') {
      try { recorder.stop(); } catch {}
    }
    stopStream();
    root.remove();
    flashOverlay.remove();
  };

  const applyVideoTransform = () => {
    const mirror = facing === 'user' ? -1 : 1;
    const visualScale = hwZoomSupported ? 1 : zoom;
    video.style.transform = `scaleX(${mirror}) scale(${visualScale.toFixed(3)})`;
    video.style.filter = filterToCss(liveFilter);
  };

  const formatZoomLabel = z => {
    const rounded = Math.round(z * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded}×` : `${rounded.toFixed(1)}×`;
  };

  const rebuildZoomPills = () => {
    const stops = hasUltraWide ? [0.5, 1, 2, 3] : [1, 1.5, 2, 3];
    zoomPill.innerHTML = stops.map(z => `<button type="button" class="${z === 1 ? 'on' : ''}" data-z="${z}">${z}×</button>`).join('');
    if (zoomTicks) {
      const count = Math.round((maxZoom - minZoom) / 0.1) + 1;
      zoomTicks.innerHTML = Array.from({ length: count }, (_, i) => {
        const val = +(minZoom + i * 0.1).toFixed(1);
        const maj = [0.5, 1, 1.5, 2, 3, 4, 5, 6].some(s => Math.abs(val - s) < 0.01);
        return `<i class="${maj ? 'maj' : ''}"></i>`;
      }).join('');
    }
  };

  const applyZoom = (z, { fromScrub = false, animated = false } = {}) => {
    const next = Math.max(minZoom, Math.min(maxZoom, +z || 1));
    zoom = next;

    const btns = Array.from(zoomPill.querySelectorAll('button[data-z]'));
    let closest = btns[0], minDiff = 99;
    btns.forEach(b => {
      const diff = Math.abs(+b.dataset.z - zoom);
      if (diff < minDiff) { minDiff = diff; closest = b; }
    });
    btns.forEach(b => {
      const on = b === closest;
      b.classList.toggle('on', on);
      b.textContent = on ? formatZoomLabel(zoom) : `${b.dataset.z}×`;
    });

    if (zoomReadout) zoomReadout.textContent = `${zoom.toFixed(1)}×`;
    if (zoomTicks) {
      const offsetPx = ((zoom - minZoom) / 0.1) * 7.5;
      zoomTicks.style.transform = `translate3d(${(-offsetPx).toFixed(1)}px, 0, 0)`;
    }

    if (fromScrub) {
      for (const stop of [0.5, 1, 1.5, 2, 3, 4, 5, 6]) {
        if (Math.abs(zoom - stop) < 0.045 && lastHapticStop !== stop) {
          lastHapticStop = stop;
          haptic('selection');
        }
      }
    }

    if (useNativeUnderlay && nativeReady) {
      nativeCamZoom(zoom, animated);
      return;
    }

    const track = stream?.getVideoTracks?.()[0];
    if (hwZoomSupported && track) {
      const targetHw = Math.min(maxHwZoom, zoom);
      track.applyConstraints({ advanced: [{ zoom: targetHw }] }).catch(() => {});
    }
    applyVideoTransform();
  };

  const animateZoomTo = targetZ => {
    if (useNativeUnderlay && nativeReady) {
      applyZoom(targetZ, { animated: true });
      return;
    }
    cancelAnimationFrame(zoomAnimRaf);
    const startZ = zoom;
    const t0 = performance.now();
    const dur = 190;
    const step = now => {
      const p = Math.min(1, (now - t0) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      applyZoom(startZ + (targetZ - startZ) * ease);
      if (p < 1 && !closed) zoomAnimRaf = requestAnimationFrame(step);
    };
    zoomAnimRaf = requestAnimationFrame(step);
  };

  const showZoomDial = () => {
    clearTimeout(dialHideTimer);
    if (zoomDial) zoomDial.hidden = false;
  };
  const scheduleHideZoomDial = (ms = 850) => {
    clearTimeout(dialHideTimer);
    dialHideTimer = setTimeout(() => { if (zoomDial) zoomDial.hidden = true; }, ms);
  };

  const applyTorch = async on => {
    const track = stream?.getVideoTracks?.()[0];
    if (!track || facing === 'user') return;
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.torch) await track.applyConstraints({ advanced: [{ torch: !!on }] });
    } catch {}
  };

  const startCamera = async ({ withAudio = false } = {}) => {
    iris.classList.add('closed');
    fallbackEl.hidden = true;
    if (useNativeUnderlay) {
      requestAnimationFrame(() => syncNativeFrame());
      const res = await nativeCamStart({
        position: facing === 'user' ? 'front' : 'back',
        videoMode: mode === 'video',
        flash: flashMode,
      });
      if (closed) return;
      if (!res || !res.ok) {
        iris.classList.remove('closed');
        fallbackEl.hidden = false;
        const msg = $('#rgc-fb-msg');
        if (msg) msg.textContent = res?.error || 'Enable Camera access in iPhone Settings to shoot photos and videos.';
        return;
      }
      nativeReady = true;
      hasUltraWide = !!res.hasUltraWide;
      minZoom = res.minZoom || (hasUltraWide ? 0.5 : 1);
      maxZoom = res.maxZoom || 6;
      rebuildZoomPills();
      applyZoom(1);
      syncNativeFrame();
      setTimeout(() => { if (!closed) iris.classList.remove('closed'); }, 140);
      return;
    }

    stopStream();
    if (!navigator.mediaDevices?.getUserMedia) {
      iris.classList.remove('closed');
      fallbackEl.hidden = false;
      return;
    }
    try {
      const constraints = {
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: !!withAudio,
      };
      stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (closed) { stopStream(); return; }
      video.srcObject = stream;
      await video.play().catch(() => {});
      const vTrack = stream.getVideoTracks()[0];
      hwZoomSupported = false;
      maxHwZoom = 1;
      try {
        const caps = vTrack?.getCapabilities ? vTrack.getCapabilities() : {};
        if (caps.zoom && caps.zoom.max > 1.2) {
          hwZoomSupported = true;
          maxHwZoom = Math.min(4, caps.zoom.max);
        }
      } catch {}
      applyZoom(1);
      applyVideoTransform();
      if (flashMode === 'on' && facing === 'environment' && mode === 'video') applyTorch(true);
      setTimeout(() => { if (!closed) iris.classList.remove('closed'); }, 130);
    } catch (err) {
      if (withAudio) return startCamera({ withAudio: false });
      iris.classList.remove('closed');
      fallbackEl.hidden = false;
      const msg = $('#rgc-fb-msg');
      if (msg && err?.name === 'NotAllowedError') {
        msg.textContent = 'Camera permission was blocked. Enable Camera in Safari / iPhone Settings, or use the system camera.';
      }
    }
  };

  const syncShutterUI = () => {
    const isVid = mode === 'video';
    shutterWell?.classList.toggle('recording', isVid && isRecording);
    modeTrack?.classList.toggle('video', isVid);
    modePhotoBtn?.classList.toggle('on', !isVid);
    modeVideoBtn?.classList.toggle('on', isVid);
    if (isVid) {
      shutterBtn.setAttribute('aria-label', isRecording ? 'Stop recording' : 'Record video');
      shutterBtn.innerHTML = '<span class="rg-rec-shape"></span>';
      shutterBtn.classList.toggle('recording', isRecording);
    } else {
      shutterBtn.setAttribute('aria-label', 'Take photo');
      shutterBtn.classList.remove('recording');
      shutterBtn.innerHTML = TABBAR_CAM_SVG;
    }
  };

  const setMode = nextMode => {
    if (!allowVideo || isRecording || mode === nextMode) return;
    haptic('light');
    mode = nextMode;
    syncShutterUI();
    if (useNativeUnderlay && nativeReady) {
      nativeCamSetMode({ videoMode: mode === 'video' });
    }
  };

  const snapPhoto = async () => {
    if (isRecording) return;
    if (useNativeUnderlay) {
      if (!nativeReady) return;
      haptic('medium');
      const useFrontFlash = facing === 'user' && flashMode === 'on';
      if (useFrontFlash) {
        flashOverlay.className = 'rg-cam-flash boom';
        await new Promise(r => setTimeout(r, 140));
      } else {
        flashOverlay.className = 'rg-cam-flash blink';
        setTimeout(() => { flashOverlay.className = 'rg-cam-flash'; }, 90);
      }
      iris.classList.add('closed');
      const res = await nativeCamSnap(frameAspect);
      if (useFrontFlash) flashOverlay.className = 'rg-cam-flash';
      if (closed) return;
      const chosenFilter = liveFilter;
      const chosenAspect = frameAspect;
      cleanup();
      if (res?.ok && res.data) {
        const file = base64ToFile(res.data, res.mime || 'image/jpeg', `retrogram-${Date.now()}.jpg`);
        onCapture({ file, kind: 'image', filter: chosenFilter, aspect: chosenAspect });
      }
      return;
    }
    if (!stream || !video.videoWidth) return;
    haptic('medium');

    const useFrontFlash = facing === 'user' && flashMode === 'on';
    const useRearTorch = facing === 'environment' && flashMode === 'on';
    if (useFrontFlash) {
      flashOverlay.className = 'rg-cam-flash boom';
      await new Promise(r => setTimeout(r, 140));
    } else if (useRearTorch) {
      await applyTorch(true);
      await new Promise(r => setTimeout(r, 140));
    } else {
      flashOverlay.className = 'rg-cam-flash blink';
      setTimeout(() => { flashOverlay.className = 'rg-cam-flash'; }, 90);
    }

    iris.classList.add('closed');

    // Crop cleanly to match the exact viewfinder (full 9:16 default with ZERO black bars!)
    const vw = video.videoWidth, vh = video.videoHeight;
    const targetRatio = frameAspect === '1:1' ? 1 : frameAspect === '4:5' ? 0.8 : (9 / 16);
    const digitalZoom = hwZoomSupported ? 1 : zoom;
    const srcRatio = vw / vh;
    let cropW, cropH;
    if (srcRatio > targetRatio) {
      cropH = vh / digitalZoom;
      cropW = cropH * targetRatio;
    } else {
      cropW = vw / digitalZoom;
      cropH = cropW / targetRatio;
    }
    cropW = Math.min(vw, cropW);
    cropH = Math.min(vh, cropH);
    const sx = (vw - cropW) / 2;
    const sy = (vh - cropH) / 2;

    const maxLong = 1440;
    const scale = Math.min(1, maxLong / Math.max(cropW, cropH));
    const outW = Math.max(480, Math.round(cropW * scale));
    const outH = Math.max(480, Math.round(cropH * scale));

    const cv = document.createElement('canvas');
    cv.width = outW;
    cv.height = outH;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (facing === 'user') {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, outW, outH);
    rememberLatestPhotoFromCanvas(cv);

    if (useFrontFlash) flashOverlay.className = 'rg-cam-flash';
    if (useRearTorch) applyTorch(false);

    const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.92));
    const chosenFilter = liveFilter;
    const chosenAspect = frameAspect;
    setTimeout(() => {
      cleanup();
      if (blob) {
        const file = new File([blob], `retrogram-${Date.now()}.jpg`, { type: 'image/jpeg' });
        onCapture({ file, kind: 'image', filter: chosenFilter, aspect: chosenAspect });
      }
    }, 170);
  };

  const stopRecording = () => {
    if (!isRecording) return;
    isRecording = false;
    clearInterval(recTimer);
    if (useNativeUnderlay) {
      syncShutterUI();
      recPill.hidden = true;
      recBar.hidden = true;
      nativeCamRecStop();
      return;
    }
    applyTorch(false);
    syncShutterUI();
    recPill.hidden = true;
    recBar.hidden = true;
    if (recorder && recorder.state === 'recording') {
      try { recorder.stop(); } catch {}
    }
  };

  const startRecording = async () => {
    if (isRecording) return;
    if (useNativeUnderlay) {
      if (!nativeReady) return;
      await nativeCamSetMode({ videoMode: true });
      if (closed) return;
      window.__rgNativeCamVideoDone = res => {
        window.__rgNativeCamVideoDone = null;
        isRecording = false;
        clearInterval(recTimer);
        const chosenFilter = liveFilter;
        const chosenAspect = frameAspect;
        cleanup();
        if (res?.ok && res.data) {
          const file = base64ToFile(res.data, res.mime || 'video/mp4', `retrogram-${Date.now()}.mp4`);
          onCapture({ file, kind: 'video', filter: chosenFilter, aspect: chosenAspect });
        }
      };
      const started = await nativeCamRecStart(15);
      if (!started?.ok || closed) return;
      isRecording = true;
      recStartAt = Date.now();
      haptic('medium');
      syncShutterUI();
      recPill.hidden = false;
      recBar.hidden = false;
      recFill.style.width = '0%';
      recTime.textContent = '00:00 / 00:15';
      recTimer = setInterval(() => {
        const sec = (Date.now() - recStartAt) / 1000;
        recFill.style.width = `${Math.min(100, (sec / 15) * 100).toFixed(1)}%`;
        recTime.textContent = `00:${String(Math.min(15, Math.floor(sec))).padStart(2, '0')} / 00:15`;
        if (sec >= 15) stopRecording();
      }, 100);
      return;
    }
    if (!stream || typeof MediaRecorder !== 'function') return;
    if (!stream.getAudioTracks().length) {
      await startCamera({ withAudio: true });
      if (closed || !stream) return;
    }
    if (flashMode === 'on' && facing === 'environment') applyTorch(true);

    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType = candidates.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } });
    recChunks = [];
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 2_200_000 } : { videoBitsPerSecond: 2_200_000 });
    } catch {
      recorder = new MediaRecorder(stream);
    }

    recorder.ondataavailable = e => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
    recorder.onstop = () => {
      const rawType = (recorder?.mimeType || mimeType || 'video/mp4').split(';')[0];
      const ext = rawType === 'video/webm' ? 'webm' : 'mp4';
      const blob = new Blob(recChunks, { type: rawType });
      const chosenFilter = liveFilter;
      const chosenAspect = frameAspect;
      cleanup();
      if (blob.size > 2048) {
        const file = new File([blob], `retrogram-${Date.now()}.${ext}`, { type: rawType });
        onCapture({ file, kind: 'video', filter: chosenFilter, aspect: chosenAspect });
      }
    };

    isRecording = true;
    recStartAt = Date.now();
    haptic('medium');
    syncShutterUI();
    recPill.hidden = false;
    recBar.hidden = false;
    recFill.style.width = '0%';
    recTime.textContent = '00:00 / 00:15';
    recorder.start(250);

    recTimer = setInterval(() => {
      const sec = (Date.now() - recStartAt) / 1000;
      recFill.style.width = `${Math.min(100, (sec / 15) * 100).toFixed(1)}%`;
      recTime.textContent = `00:${String(Math.min(15, Math.floor(sec))).padStart(2, '0')} / 00:15`;
      if (sec >= 15) stopRecording();
    }, 100);
  };

  // Top controls
  $('#rgc-close').addEventListener('click', () => {
    haptic('light');
    cleanup();
    onCancel?.();
  });
  $('#rgc-flash').addEventListener('click', () => {
    haptic('light');
    flashMode = flashMode === 'auto' ? 'on' : flashMode === 'on' ? 'off' : 'auto';
    $('#rgc-flash-lbl').textContent = flashMode === 'auto' ? 'Auto' : flashMode === 'on' ? 'On' : 'Off';
    $('#rgc-flash-ico').innerHTML = flashMode === 'off' ? flashOffSvg : flashOnSvg;
    $('#rgc-flash').classList.toggle('on', flashMode === 'on');
    $('#rgc-flash').classList.toggle('muted-off', flashMode === 'off');
    if (useNativeUnderlay) nativeCamFlash(flashMode);
    else if (isRecording && facing === 'environment') applyTorch(flashMode === 'on');
  });
  $('#rgc-grid').addEventListener('click', () => {
    haptic('light');
    showGrid = !showGrid;
    $('#rgc-grid').classList.toggle('on', showGrid);
    $('#rgc-grid-el').hidden = !showGrid;
  });
  $('#rgc-ar').addEventListener('click', () => {
    haptic('light');
    frameAspect = frameAspect === '9:16' ? '4:5' : frameAspect === '4:5' ? '1:1' : '9:16';
    $('#rgc-ar-lbl').textContent = frameAspect;
    $('#rgc-ar').classList.toggle('on', frameAspect !== '9:16');
    stage.classList.toggle('ar-4x5', frameAspect === '4:5');
    stage.classList.toggle('ar-1x1', frameAspect === '1:1');
    if (useNativeUnderlay) {
      requestAnimationFrame(() => syncNativeFrame());
      setTimeout(() => syncNativeFrame(), 240);
    }
  });
  $('#rgc-flt-btn').addEventListener('click', () => {
    haptic('light');
    showFilters = !showFilters;
    $('#rgc-flt-btn').classList.toggle('on', showFilters || liveFilter !== 'normal');
    $('#rgc-filters').hidden = !showFilters;
  });
  $('#rgc-flip').addEventListener('click', async () => {
    if (isRecording) return;
    haptic('light');
    facing = facing === 'environment' ? 'user' : 'environment';
    if (useNativeUnderlay) {
      iris.classList.add('closed');
      const res = await nativeCamFlip({ videoMode: mode === 'video' });
      if (!closed && res?.ok) {
        hasUltraWide = !!res.hasUltraWide;
        minZoom = res.minZoom || (hasUltraWide ? 0.5 : 1);
        maxZoom = res.maxZoom || 6;
        rebuildZoomPills();
        applyZoom(1);
        setTimeout(() => { if (!closed) iris.classList.remove('closed'); }, 130);
      }
      return;
    }
    startCamera({ withAudio: mode === 'video' });
  });

  // Live filter chips
  $('#rgc-filters').addEventListener('click', e => {
    const b = e.target.closest('[data-cf]');
    if (!b) return;
    haptic('light');
    liveFilter = b.dataset.cf;
    root.querySelectorAll('.rg-cam-flt-chip').forEach(x => x.classList.toggle('on', x === b));
    $('#rgc-flt-lbl').textContent = liveFilter === 'normal' ? 'Filter' : (FILTERS[liveFilter]?.label || liveFilter);
    $('#rgc-flt-btn').classList.toggle('on', showFilters || liveFilter !== 'normal');
    applyVideoTransform();
  });

  // Smooth Draggable Zoom Pill + Dial Scrubber
  let zDragActive = false, zDragging = false, zStartX = 0, zStartVal = 1, zTapTarget = null;
  zoomDock.addEventListener('pointerdown', e => {
    zDragActive = true;
    zDragging = false;
    zStartX = e.clientX;
    zStartVal = zoom;
    zTapTarget = e.target.closest('button[data-z]');
    cancelAnimationFrame(zoomAnimRaf);
    try { zoomDock.setPointerCapture(e.pointerId); } catch {}
  });
  zoomDock.addEventListener('pointermove', e => {
    if (!zDragActive) return;
    const dx = e.clientX - zStartX;
    if (!zDragging && Math.abs(dx) > 6) {
      zDragging = true;
      showZoomDial();
    }
    if (zDragging) applyZoom(zStartVal + dx / 68, { fromScrub: true });
  });
  const endZoomDrag = e => {
    if (!zDragActive) return;
    zDragActive = false;
    try { zoomDock.releasePointerCapture(e.pointerId); } catch {}
    if (zDragging) {
      scheduleHideZoomDial(850);
    } else if (zTapTarget) {
      haptic('light');
      showZoomDial();
      animateZoomTo(+zTapTarget.dataset.z);
      scheduleHideZoomDial(900);
    }
    zDragging = false;
    zTapTarget = null;
  };
  zoomDock.addEventListener('pointerup', endZoomDrag);
  zoomDock.addEventListener('pointercancel', endZoomDrag);

  let pinchDist0 = 0, pinchZoom0 = 1;
  stage.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      pinchDist0 = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      pinchZoom0 = zoom;
      showZoomDial();
    }
  }, { passive: true });
  stage.addEventListener('touchmove', e => {
    if (e.touches.length === 2 && pinchDist0 > 10) {
      e.preventDefault();
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      applyZoom(pinchZoom0 * (d / pinchDist0), { fromScrub: true });
    }
  }, { passive: false });
  stage.addEventListener('touchend', e => {
    if (e.touches.length < 2 && zoomDial && !zoomDial.hidden) scheduleHideZoomDial(750);
  }, { passive: true });

  stage.addEventListener('click', e => {
    if (e.target.closest('#rgc-zoom-dock, #rgc-fallback')) return;
    if (zoomDial && !zoomDial.hidden) zoomDial.hidden = true;
    const r = stage.getBoundingClientRect();
    const x = Math.max(36, Math.min(r.width - 36, e.clientX - r.left));
    const y = Math.max(36, Math.min(r.height - 36, e.clientY - r.top));
    focusBox.style.left = `${x}px`;
    focusBox.style.top = `${y}px`;
    focusBox.classList.remove('pulse');
    void focusBox.offsetWidth;
    focusBox.classList.add('pulse');
    haptic('light');
    if (useNativeUnderlay && nativeReady && r.width > 0 && r.height > 0) {
      nativeCamFocus((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    }
  });

  $('#rgc-lib').addEventListener('click', () => {
    haptic('light');
    cleanup();
    onLibrary?.();
  });
  $('#rgc-fb-lib').addEventListener('click', () => { cleanup(); onLibrary?.(); });
  $('#rgc-sys').addEventListener('click', () => { cleanup(); onSystemFallback?.(); });

  modePhotoBtn?.addEventListener('click', () => setMode('photo'));
  modeVideoBtn?.addEventListener('click', () => setMode('video'));
  modeTrack?.addEventListener('click', () => setMode(mode === 'photo' ? 'video' : 'photo'));

  let holdTimer = 0, heldForVideo = false;
  shutterBtn.addEventListener('pointerdown', () => {
    if (!allowVideo || mode !== 'photo' || isRecording) return;
    heldForVideo = false;
    holdTimer = setTimeout(() => {
      heldForVideo = true;
      mode = 'video';
      syncShutterUI();
      startRecording();
    }, 360);
  });
  const releaseHold = () => {
    clearTimeout(holdTimer);
    if (heldForVideo && isRecording) {
      heldForVideo = false;
      stopRecording();
    }
  };
  shutterBtn.addEventListener('pointerup', releaseHold);
  shutterBtn.addEventListener('pointercancel', releaseHold);

  shutterBtn.addEventListener('click', () => {
    if (heldForVideo) return;
    if (mode === 'video') {
      if (isRecording) stopRecording();
      else startRecording();
    } else {
      snapPhoto();
    }
  });

  syncShutterUI();
  startCamera({ withAudio: false });
  return { close: cleanup };
}
