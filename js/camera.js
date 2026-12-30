// Retrogram Camera (v38) — Instagram-intuitive layout in Retrogram's tactile leather & Polaroid theme
// - Circular center shutter (tap = photo, hold = 15s video, ∞ Boomerang mode = 1.8s bounce loop)
// - Bottom white/black bar: Polaroid Gallery thumb | POST (3:4) / STORY (9:16) auto-resizing switcher | Flip camera
// - Left vertical tool rail: Aa (Text), ∞ (Boomerang/Bounce), ✦ (Filters)
// - Swipe left/right directly across the viewfinder OR tap filter orbs beside shutter to preview all 16 Retrogram filters!
// - Backed by Apple's live 60fps multi-lens AVFoundation Underlay Engine on iOS v3.0+ IPA & WebRTC on Safari/Web.

import { FILTERS, filterToCss } from './filters.js?v=38';
import {
  hasNativeCap, nativePhotosLatestThumb,
  nativeCamStart, nativeCamSetFrame, nativeCamFlip, nativeCamSetMode,
  nativeCamZoom, nativeCamFlash, nativeCamFocus, nativeCamSnap,
  nativeCamRecStart, nativeCamRecStop, nativeCamStop,
} from './native-bridge.js?v=38';

const ALL_CAM_FILTERS = Object.keys(FILTERS);
const ORB_PREVIEW_COLORS = {
  normal: ['#e7dcd0', '#8f725c'],
  sunday: ['#f5d2a4', '#b4784b'],
  coast: ['#9ec9de', '#3d6b85'],
  honey: ['#f3ca7e', '#b57b2e'],
  dusk: ['#c59fc2', '#5b456d'],
  faded: ['#d8cfc6', '#7d736b'],
  polar: ['#c7dde8', '#5c7c92'],
  ember: ['#e59d78', '#8c3d2b'],
  noir: ['#b4b4b4', '#262626'],
  sepia: ['#d9be9c', '#6e4e2e'],
  chrome: ['#d2d9df', '#4d5d6b'],
  meadow: ['#b7d6a3', '#49733e'],
  velvet: ['#cfa3b4', '#69344c'],
  cinema: ['#a4c2be', '#37585c'],
  linen: ['#ece3d4', '#9e8d78'],
  mocha: ['#b89275', '#472c1c'],
};
const LAST_THUMB_KEY = 'rg-last-photo-thumb';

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
  defaultDest = 'story',
  defaultAspect = null,
  fallbackThumbUrl = '',
  onCapture = () => {},
  onLibrary = null,
  onCancel = null,
  onSystemFallback = null,
} = {}) {
  const initDest = defaultDest === 'post' ? 'post' : 'story';
  const initAspect = defaultAspect || (initDest === 'post' ? '3:4' : '9:16');

  if (hasNativeCap('underlayCamera')) {
    return openWebCamera({
      allowVideo, initDest, initAspect, fallbackThumbUrl,
      onCapture, onLibrary, onCancel, onSystemFallback,
      useNativeUnderlay: true,
    });
  }
  const bridge = window.webkit?.messageHandlers?.retrogram;
  if (bridge && window.__rgNativeCamera === true) {
    return new Promise(resolve => {
      pendingNativeResolve = res => {
        resolve(res);
        if (!res || res.kind === 'cancel') { onCancel?.(); return; }
        if (res.kind === 'library') { onLibrary?.(initDest); return; }
        if ((res.kind === 'image' || res.kind === 'video') && res.data) {
          const mime = res.mime || (res.kind === 'video' ? 'video/mp4' : 'image/jpeg');
          const ext = res.kind === 'video' ? 'mp4' : 'jpg';
          const file = base64ToFile(res.data, mime, `retrogram-${Date.now()}.${ext}`);
          onCapture({ file, kind: res.kind, filter: res.filter || 'normal', aspect: res.aspect || initAspect, dest: initDest, boomerang: false });
        }
      };
      try {
        bridge.postMessage({ type: 'openCamera', allowVideo: !!allowVideo, defaultAspect: initAspect });
      } catch {
        pendingNativeResolve = null;
        openWebCamera({ allowVideo, initDest, initAspect, fallbackThumbUrl, onCapture, onLibrary, onCancel, onSystemFallback, useNativeUnderlay: false });
        resolve(null);
      }
    });
  }

  return openWebCamera({ allowVideo, initDest, initAspect, fallbackThumbUrl, onCapture, onLibrary, onCancel, onSystemFallback, useNativeUnderlay: false });
}

function openWebCamera({ allowVideo, initDest, initAspect, fallbackThumbUrl, onCapture, onLibrary, onCancel, onSystemFallback, useNativeUnderlay = false }) {
  document.querySelectorAll('.rg-cam, .rg-cam-flash').forEach(el => el.remove());

  let captureDest = initDest === 'post' ? 'post' : 'story'; // 'post' (3:4) | 'story' (9:16)
  let frameAspect = initAspect || (captureDest === 'post' ? '3:4' : '9:16');
  let facing = 'environment';
  let flashMode = 'off';
  let showGrid = false;
  let boomerangMode = false;
  let openTextAfter = false;
  let showFilterTray = false;
  let filterIdx = 0;
  let liveFilter = ALL_CAM_FILTERS[0] || 'normal';
  let zoom = 1;
  let minZoom = 1;
  let maxZoom = useNativeUnderlay ? 6 : 4;
  let hasUltraWide = false;
  let maxHwZoom = 1;
  let hwZoomSupported = false;
  let zoomAnimRaf = 0;
  let dialHideTimer = 0;
  let fltToastTimer = 0;
  let lastHapticStop = 1;
  let stream = null;
  let recorder = null;
  let recChunks = [];
  let recTimer = 0;
  let recStartAt = 0;
  let isRecording = false;
  let recordingBoomerang = false;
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
            fill="url(#rg-iris-blade-grad)" stroke="rgba(226,193,162,0.14)" stroke-width="0.65"/>
      <path d="M50,50 C50,24 62,6 88,-24" fill="none" stroke="rgba(0,0,0,0.72)" stroke-width="1.05"/>
    </g>`;
  }).join('');

  const zoomTicksHtml = Array.from({ length: 31 }, (_, i) => {
    const val = +(1 + i * 0.1).toFixed(1);
    const maj = [1, 1.5, 2, 3, 4].some(s => Math.abs(val - s) < 0.01);
    return `<i class="${maj ? 'maj' : ''}"></i>`;
  }).join('');

  const latestThumb = getLatestPhotoThumb() || fallbackThumbUrl;
  const libBtnInner = latestThumb
    ? `<img src="${latestThumb.replace(/"/g, '&quot;')}" alt="Photo Library">`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" stroke="none"/><path d="m21 16-5-5-6 6-3-3-4 4"/></svg>`;

  const flashOnSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z"/></svg>';
  const flashOffSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 9.5 6.8M6.6 10.6 4 14h6l-1 8 5.2-6.9M17.3 11 18 10h-4.5"/><path d="M3 3l18 18"/></svg>';
  const infSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg>';
  const sparkleSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.1 6.2L20 10.3l-5.9 2.1L12 18.6l-2.1-6.2L4 10.3l5.9-2.1L12 2zm7 12.5 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1 1-2.5z"/></svg>';
  const gridSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></svg>';
  const flipSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7h-7.5a5.5 5.5 0 0 0-5.2 3.7"/><path d="M17 4l3 3-3 3"/><path d="M4 17h7.5a5.5 5.5 0 0 0 5.2-3.7"/><path d="M7 20l-3-3 3-3"/></svg>';

  const stageArCls = frameAspect === '3:4' ? ' ar-3x4' : frameAspect === '1:1' ? ' ar-1x1' : frameAspect === '4:5' ? ' ar-4x5' : '';
  const ringCirc = (2 * Math.PI * 34).toFixed(2);

  root.innerHTML = `
    <div class="rg-cam-stage-wrap">
      <div class="rg-cam-stage${stageArCls}" id="rgc-stage">
        <video class="rg-cam-video" id="rgc-video" playsinline autoplay muted></video>
        <div class="rg-cam-grid" id="rgc-grid-el" hidden></div>
        <div class="rg-cam-focus" id="rgc-focus"></div>

        <!-- Clean Instagram-style Top Bar floating over viewfinder: [×] [⚡] [⊞] -->
        <div class="rg-cam-top">
          <button type="button" class="rg-cam-ico-btn" id="rgc-close" aria-label="Close camera">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
          </button>
          <button type="button" class="rg-cam-ico-btn" id="rgc-flash" aria-label="Flash">
            <span id="rgc-flash-ico" style="display:inline-flex">${flashOffSvg}</span>
          </button>
          <button type="button" class="rg-cam-ico-btn" id="rgc-grid" aria-label="Toggle grid">
            ${gridSvg}
          </button>
        </div>

        <!-- Recording Timer Pill -->
        <div class="rg-cam-rec-pill" id="rgc-rec-pill" hidden>
          <i class="rg-cam-rec-dot"></i>
          <span id="rgc-rec-time">00:00 / 00:15</span>
        </div>

        <!-- Left Vertical Side Tool Rail (just like Instagram: Aa, ∞ Boomerang, ✦ Filters) -->
        <div class="rg-cam-side-rail">
          <button type="button" class="rg-cam-rail-btn" id="rgc-aa" aria-label="Story text mode" title="Text Story">
            <b>Aa</b>
          </button>
          ${allowVideo ? `<button type="button" class="rg-cam-rail-btn" id="rgc-boom" aria-label="Boomerang bounce mode" title="Boomerang">${infSvg}</button>` : ''}
          <button type="button" class="rg-cam-rail-btn" id="rgc-flt-btn" aria-label="Live filters" title="Filters">
            ${sparkleSvg}
          </button>
        </div>

        <!-- Brief Filter Name Toast on Swipe -->
        <div class="rg-cam-flt-toast" id="rgc-flt-toast" hidden>Normal</div>

        <!-- Mechanical 8-Blade Iris Shutter -->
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

        <!-- Bottom Overlay Cluster inside Viewfinder: Zoom Pill + Circular Shutter + Filter Orbs -->
        <div class="rg-cam-bottom-hud">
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

          <div class="rg-cam-shutter-row">
            <div class="rg-cam-shutter-spacer"></div>
            <button type="button" class="rg-cam-circle-shutter" id="rgc-shutter" aria-label="Take photo or hold for video">
              <svg class="rg-shutter-ring-svg" viewBox="0 0 76 76">
                <circle class="rg-shutter-track" cx="38" cy="38" r="34"/>
                <circle class="rg-shutter-prog" id="rgc-ring-prog" cx="38" cy="38" r="34" stroke-dasharray="${ringCirc}" stroke-dashoffset="${ringCirc}"/>
              </svg>
              <span class="rg-shutter-core" id="rgc-shutter-core"></span>
            </button>
            <div class="rg-cam-orbs" id="rgc-orbs" aria-label="Swipe or tap filters">
              ${ALL_CAM_FILTERS.slice(1, 9).map(k => {
                const [c1, c2] = ORB_PREVIEW_COLORS[k] || ['#c99c7a', '#5c3a24'];
                return `<button type="button" class="rg-cam-orb" data-cf="${k}" title="${FILTERS[k]?.label || k}" style="background:linear-gradient(135deg, ${c1}, ${c2})"><span>${FILTERS[k]?.label || k}</span></button>`;
              }).join('')}
            </div>
          </div>
          <div class="rg-cam-hint" id="rgc-hint">Tap for photo · Hold for video · Swipe for filters</div>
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

    <!-- Optional Expanded 16-Filter Strip -->
    <div class="rg-cam-filters" id="rgc-filters" hidden>
      ${ALL_CAM_FILTERS.map(k => `<button type="button" class="rg-cam-flt-chip ${k === 'normal' ? 'on' : ''}" data-cf="${k}">${FILTERS[k]?.label || k}</button>`).join('')}
    </div>

    <!-- Clean White (Light Mode) / Black (Dark Mode) Bottom Bar: [Gallery] [POST | STORY] [⇄ Flip] -->
    <div class="rg-cam-deck">
      <button type="button" class="rg-cam-lib-btn" id="rgc-lib" aria-label="Photo Library">${libBtnInner}</button>
      <div class="rg-cam-dest-rail" id="rgc-dest-rail" role="tablist" aria-label="Capture mode">
        <button type="button" class="rg-cam-dest-btn ${captureDest === 'post' ? 'on' : ''}" data-dest="post" role="tab" aria-selected="${captureDest === 'post'}">POST</button>
        <button type="button" class="rg-cam-dest-btn ${captureDest === 'story' ? 'on' : ''}" data-dest="story" role="tab" aria-selected="${captureDest === 'story'}">STORY</button>
      </div>
      <button type="button" class="rg-cam-flip-btn" id="rgc-flip" aria-label="Flip camera">${flipSvg}</button>
    </div>
  `;

  document.body.appendChild(root);

  const $ = s => root.querySelector(s);
  const video = $('#rgc-video');
  const stage = $('#rgc-stage');
  const iris = $('#rgc-iris');
  const focusBox = $('#rgc-focus');
  const shutterBtn = $('#rgc-shutter');
  const shutterCore = $('#rgc-shutter-core');
  const ringProg = $('#rgc-ring-prog');
  const recPill = $('#rgc-rec-pill');
  const recTime = $('#rgc-rec-time');
  const fltToast = $('#rgc-flt-toast');
  const hintEl = $('#rgc-hint');
  const fallbackEl = $('#rgc-fallback');
  const zoomDock = $('#rgc-zoom-dock');
  const zoomPill = $('#rgc-zoom-pill');
  const zoomDial = $('#rgc-zoom-dial');
  const zoomReadout = $('#rgc-zoom-readout');
  const zoomTicks = $('#rgc-zoom-ticks');
  const ringLen = 2 * Math.PI * 34;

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
      radius: 16,
      bottomOnly: false,
    });
  };
  const onResizeFrame = () => syncNativeFrame();
  if (useNativeUnderlay) window.addEventListener('resize', onResizeFrame);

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
    clearTimeout(fltToastTimer);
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

  const flashFilterToast = label => {
    if (!fltToast) return;
    fltToast.textContent = label;
    fltToast.hidden = false;
    fltToast.classList.remove('show');
    void fltToast.offsetWidth;
    fltToast.classList.add('show');
    clearTimeout(fltToastTimer);
    fltToastTimer = setTimeout(() => {
      if (fltToast) { fltToast.classList.remove('show'); fltToast.hidden = true; }
    }, 950);
  };

  const selectFilterByName = (key, { announce = true } = {}) => {
    const idx = ALL_CAM_FILTERS.indexOf(key);
    filterIdx = idx >= 0 ? idx : 0;
    liveFilter = ALL_CAM_FILTERS[filterIdx];
    root.querySelectorAll('[data-cf]').forEach(el => el.classList.toggle('on', el.dataset.cf === liveFilter));
    $('#rgc-flt-btn')?.classList.toggle('on', showFilterTray || liveFilter !== 'normal');
    applyVideoTransform();
    if (announce) flashFilterToast(FILTERS[liveFilter]?.label || liveFilter);
  };

  const setCaptureDest = nextDest => {
    if (isRecording) return;
    captureDest = nextDest === 'post' ? 'post' : 'story';
    frameAspect = captureDest === 'post' ? '3:4' : '9:16';
    root.querySelectorAll('.rg-cam-dest-btn').forEach(b => {
      const on = b.dataset.dest === captureDest;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    stage.classList.toggle('ar-3x4', frameAspect === '3:4');
    stage.classList.toggle('ar-4x5', frameAspect === '4:5');
    stage.classList.toggle('ar-1x1', frameAspect === '1:1');
    if (useNativeUnderlay) {
      requestAnimationFrame(() => syncNativeFrame());
      setTimeout(() => syncNativeFrame(), 250);
    }
  };

  const syncShutterUI = () => {
    shutterBtn.classList.toggle('recording', isRecording);
    shutterBtn.classList.toggle('boomerang', boomerangMode);
    if (shutterCore) {
      shutterCore.innerHTML = boomerangMode && !isRecording ? infSvg : '';
    }
    if (!isRecording && ringProg) {
      ringProg.style.strokeDashoffset = String(ringLen);
    }
    if (hintEl) {
      if (isRecording) hintEl.textContent = recordingBoomerang ? 'Capturing Boomerang…' : 'Recording… release to finish';
      else if (boomerangMode) hintEl.textContent = 'Boomerang ON · Tap for 1.8s bounce loop';
      else hintEl.textContent = captureDest === 'post' ? 'Post (3:4) · Tap photo · Hold video · Swipe filters' : 'Story (9:16) · Tap photo · Hold video · Swipe filters';
    }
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

  const showZoomDial = () => { clearTimeout(dialHideTimer); if (zoomDial) zoomDial.hidden = false; };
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
        videoMode: false,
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
        video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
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
        if (caps.zoom && caps.zoom.max > 1.2) { hwZoomSupported = true; maxHwZoom = Math.min(4, caps.zoom.max); }
      } catch {}
      applyZoom(1);
      applyVideoTransform();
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
      const outFilter = liveFilter, outAspect = frameAspect, outDest = captureDest, outText = openTextAfter;
      cleanup();
      if (res?.ok && res.data) {
        const file = base64ToFile(res.data, res.mime || 'image/jpeg', `retrogram-${Date.now()}.jpg`);
        onCapture({ file, kind: 'image', filter: outFilter, aspect: outAspect, dest: outDest, boomerang: false, openText: outText });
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
    const vw = video.videoWidth, vh = video.videoHeight;
    const targetRatio = frameAspect === '3:4' ? 0.75 : frameAspect === '1:1' ? 1 : frameAspect === '4:5' ? 0.8 : (9 / 16);
    const digitalZoom = hwZoomSupported ? 1 : zoom;
    const srcRatio = vw / vh;
    let cropW, cropH;
    if (srcRatio > targetRatio) { cropH = vh / digitalZoom; cropW = cropH * targetRatio; }
    else { cropW = vw / digitalZoom; cropH = cropW / targetRatio; }
    cropW = Math.min(vw, cropW);
    cropH = Math.min(vh, cropH);
    const sx = (vw - cropW) / 2, sy = (vh - cropH) / 2;

    const maxLong = 1440;
    const scale = Math.min(1, maxLong / Math.max(cropW, cropH));
    const outW = Math.max(480, Math.round(cropW * scale));
    const outH = Math.max(480, Math.round(cropH * scale));

    const cv = document.createElement('canvas');
    cv.width = outW; cv.height = outH;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    if (facing === 'user') { ctx.translate(outW, 0); ctx.scale(-1, 1); }
    ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, outW, outH);
    rememberLatestPhotoFromCanvas(cv);

    if (useFrontFlash) flashOverlay.className = 'rg-cam-flash';
    if (useRearTorch) applyTorch(false);

    const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.92));
    const outFilter = liveFilter, outAspect = frameAspect, outDest = captureDest, outText = openTextAfter;
    setTimeout(() => {
      cleanup();
      if (blob) {
        const file = new File([blob], `retrogram-${Date.now()}.jpg`, { type: 'image/jpeg' });
        onCapture({ file, kind: 'image', filter: outFilter, aspect: outAspect, dest: outDest, boomerang: false, openText: outText });
      }
    }, 170);
  };

  const stopRecording = () => {
    if (!isRecording) return;
    isRecording = false;
    clearInterval(recTimer);
    recPill.hidden = true;
    syncShutterUI();
    if (useNativeUnderlay) {
      nativeCamRecStop();
      return;
    }
    applyTorch(false);
    if (recorder && recorder.state === 'recording') {
      try { recorder.stop(); } catch {}
    }
  };

  const startRecording = async ({ isBoomerang = false } = {}) => {
    if (isRecording || !allowVideo) return;
    const maxDur = isBoomerang ? 1.8 : 15;
    recordingBoomerang = isBoomerang;

    const updateProgress = sec => {
      const pct = Math.min(1, sec / maxDur);
      if (ringProg) ringProg.style.strokeDashoffset = String((ringLen * (1 - pct)).toFixed(2));
      recTime.textContent = isBoomerang
        ? `∞ ${sec.toFixed(1)}s`
        : `00:${String(Math.min(15, Math.floor(sec))).padStart(2, '0')} / 00:15`;
    };

    if (useNativeUnderlay) {
      if (!nativeReady) return;
      await nativeCamSetMode({ videoMode: true });
      if (closed) return;
      window.__rgNativeCamVideoDone = res => {
        window.__rgNativeCamVideoDone = null;
        isRecording = false;
        clearInterval(recTimer);
        const outFilter = liveFilter, outAspect = frameAspect, outDest = captureDest, outBoom = recordingBoomerang;
        cleanup();
        if (res?.ok && res.data) {
          const file = base64ToFile(res.data, res.mime || 'video/mp4', `retrogram-${Date.now()}.mp4`);
          onCapture({ file, kind: 'video', filter: outFilter, aspect: outAspect, dest: outDest, boomerang: outBoom });
        }
      };
      const started = await nativeCamRecStart(Math.ceil(maxDur));
      if (!started?.ok || closed) return;
      isRecording = true;
      recStartAt = Date.now();
      haptic('medium');
      syncShutterUI();
      recPill.hidden = false;
      updateProgress(0);
      recTimer = setInterval(() => {
        const sec = (Date.now() - recStartAt) / 1000;
        updateProgress(sec);
        if (sec >= maxDur) stopRecording();
      }, 60);
      return;
    }

    if (!stream || typeof MediaRecorder !== 'function') return;
    if (!isBoomerang && !stream.getAudioTracks().length) {
      await startCamera({ withAudio: true });
      if (closed || !stream) return;
    }
    if (flashMode === 'on' && facing === 'environment') applyTorch(true);

    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4',
      'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm',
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
      const outFilter = liveFilter, outAspect = frameAspect, outDest = captureDest, outBoom = recordingBoomerang;
      cleanup();
      if (blob.size > 2048) {
        const file = new File([blob], `retrogram-${Date.now()}.${ext}`, { type: rawType });
        onCapture({ file, kind: 'video', filter: outFilter, aspect: outAspect, dest: outDest, boomerang: outBoom });
      }
    };

    isRecording = true;
    recStartAt = Date.now();
    haptic('medium');
    syncShutterUI();
    recPill.hidden = false;
    updateProgress(0);
    recorder.start(200);
    recTimer = setInterval(() => {
      const sec = (Date.now() - recStartAt) / 1000;
      updateProgress(sec);
      if (sec >= maxDur) stopRecording();
    }, 60);
  };

  // Top Controls
  $('#rgc-close').addEventListener('click', () => { haptic('light'); cleanup(); onCancel?.(); });
  $('#rgc-flash').addEventListener('click', () => {
    haptic('light');
    flashMode = flashMode === 'off' ? 'on' : flashMode === 'on' ? 'auto' : 'off';
    $('#rgc-flash-ico').innerHTML = flashMode === 'off' ? flashOffSvg : flashOnSvg;
    $('#rgc-flash').classList.toggle('on', flashMode !== 'off');
    flashFilterToast(`Flash: ${flashMode.toUpperCase()}`);
    if (useNativeUnderlay) nativeCamFlash(flashMode);
    else if (isRecording && facing === 'environment') applyTorch(flashMode === 'on');
  });
  $('#rgc-grid').addEventListener('click', () => {
    haptic('light');
    showGrid = !showGrid;
    $('#rgc-grid').classList.toggle('on', showGrid);
    $('#rgc-grid-el').hidden = !showGrid;
  });

  // Left Vertical Side Rail
  $('#rgc-aa')?.addEventListener('click', () => {
    haptic('light');
    openTextAfter = !openTextAfter;
    $('#rgc-aa').classList.toggle('on', openTextAfter);
    if (openTextAfter && captureDest !== 'story') setCaptureDest('story');
    flashFilterToast(openTextAfter ? 'Text opens after snap' : 'Text mode off');
  });
  $('#rgc-boom')?.addEventListener('click', () => {
    haptic('light');
    boomerangMode = !boomerangMode;
    $('#rgc-boom').classList.toggle('on', boomerangMode);
    syncShutterUI();
    flashFilterToast(boomerangMode ? '∞ Boomerang ON' : 'Photo / Video');
  });
  $('#rgc-flt-btn')?.addEventListener('click', () => {
    haptic('light');
    showFilterTray = !showFilterTray;
    $('#rgc-filters').hidden = !showFilterTray;
    $('#rgc-flt-btn').classList.toggle('on', showFilterTray || liveFilter !== 'normal');
  });

  // Filter orbs beside shutter + expanded 16-filter strip
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-cf]');
    if (!b) return;
    e.stopPropagation();
    haptic('light');
    selectFilterByName(b.dataset.cf, { announce: true });
  });

  // Bottom POST | STORY Mode Rail (auto-resizes aspect ratio: POST = 3:4, STORY = 9:16!)
  $('#rgc-dest-rail').addEventListener('click', e => {
    const b = e.target.closest('[data-dest]');
    if (!b || b.dataset.dest === captureDest) return;
    haptic('light');
    setCaptureDest(b.dataset.dest);
    syncShutterUI();
  });

  // Flip Camera
  $('#rgc-flip').addEventListener('click', async () => {
    if (isRecording) return;
    haptic('light');
    facing = facing === 'environment' ? 'user' : 'environment';
    if (useNativeUnderlay) {
      iris.classList.add('closed');
      const res = await nativeCamFlip({ videoMode: false });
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
    startCamera({ withAudio: false });
  });

  // Smooth Draggable Zoom Pill + Dial Scrubber
  let zDragActive = false, zDragging = false, zStartX = 0, zStartVal = 1, zTapTarget = null;
  zoomDock.addEventListener('pointerdown', e => {
    e.stopPropagation();
    zDragActive = true; zDragging = false; zStartX = e.clientX; zStartVal = zoom;
    zTapTarget = e.target.closest('button[data-z]');
    cancelAnimationFrame(zoomAnimRaf);
    try { zoomDock.setPointerCapture(e.pointerId); } catch {}
  });
  zoomDock.addEventListener('pointermove', e => {
    if (!zDragActive) return;
    const dx = e.clientX - zStartX;
    if (!zDragging && Math.abs(dx) > 6) { zDragging = true; showZoomDial(); }
    if (zDragging) applyZoom(zStartVal + dx / 68, { fromScrub: true });
  });
  const endZoomDrag = e => {
    if (!zDragActive) return;
    zDragActive = false;
    try { zoomDock.releasePointerCapture(e.pointerId); } catch {}
    if (zDragging) scheduleHideZoomDial(850);
    else if (zTapTarget) {
      haptic('light'); showZoomDial(); animateZoomTo(+zTapTarget.dataset.z); scheduleHideZoomDial(900);
    }
    zDragging = false; zTapTarget = null;
  };
  zoomDock.addEventListener('pointerup', endZoomDrag);
  zoomDock.addEventListener('pointercancel', endZoomDrag);

  // Stage Gestures: Pinch-to-zoom + Swipe Left/Right to try filters + Tap-to-focus!
  let pinchDist0 = 0, pinchZoom0 = 1;
  let swX = 0, swY = 0, swTracking = false, didSwipeFilter = false;
  stage.addEventListener('touchstart', e => {
    if (e.target.closest('button, .rg-cam-zoom-dock, .rg-cam-orbs, .rg-cam-fallback')) return;
    if (e.touches.length === 2) {
      swTracking = false;
      pinchDist0 = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      pinchZoom0 = zoom;
      showZoomDial();
    } else if (e.touches.length === 1) {
      swX = e.touches[0].clientX;
      swY = e.touches[0].clientY;
      swTracking = true;
      didSwipeFilter = false;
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
    if (swTracking && e.changedTouches.length === 1) {
      swTracking = false;
      const dx = e.changedTouches[0].clientX - swX;
      const dy = e.changedTouches[0].clientY - swY;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        didSwipeFilter = true;
        haptic('light');
        const nextIdx = (filterIdx + (dx < 0 ? 1 : -1) + ALL_CAM_FILTERS.length) % ALL_CAM_FILTERS.length;
        selectFilterByName(ALL_CAM_FILTERS[nextIdx], { announce: true });
      }
    }
  }, { passive: true });

  stage.addEventListener('click', e => {
    if (didSwipeFilter) { didSwipeFilter = false; return; }
    if (e.target.closest('button, .rg-cam-zoom-dock, .rg-cam-orbs, .rg-cam-fallback, .rg-cam-top, .rg-cam-side-rail')) return;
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

  // Gallery & Fallbacks
  $('#rgc-lib').addEventListener('click', () => { haptic('light'); const d = captureDest; cleanup(); onLibrary?.(d); });
  $('#rgc-fb-lib').addEventListener('click', () => { const d = captureDest; cleanup(); onLibrary?.(d); });
  $('#rgc-sys').addEventListener('click', () => { cleanup(); onSystemFallback?.(); });

  // Circular Shutter: Tap = Photo (or 1.8s Boomerang), Press & Hold = Video up to 15s!
  let holdTimer = 0, heldForVideo = false;
  shutterBtn.addEventListener('pointerdown', e => {
    e.stopPropagation();
    if (!allowVideo || isRecording || boomerangMode) return;
    heldForVideo = false;
    holdTimer = setTimeout(() => {
      heldForVideo = true;
      startRecording({ isBoomerang: false });
    }, 320);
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

  shutterBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (heldForVideo) return;
    if (isRecording) { stopRecording(); return; }
    if (boomerangMode && allowVideo) startRecording({ isBoomerang: true });
    else snapPhoto();
  });

  syncShutterUI();
  startCamera({ withAudio: false });
  return { close: cleanup };
}
