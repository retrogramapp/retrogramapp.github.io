// Retrogram 2011 iOS 5 Camera Engine (v31)
// Automatically uses true native Swift AVFoundation camera inside v2.3+/v2.4+ sideloaded IPA,
// and falls back seamlessly to our built-in live 2011 iOS 5 getUserMedia viewfinder everywhere else!

import { FILTERS, filterToCss } from './filters.js?v=31';

const CAM_FILTERS = ['normal', 'sunday', 'coast', 'honey', 'dusk', 'faded', 'polar', 'ember', 'noir', 'sepia', 'chrome'];
const LAST_THUMB_KEY = 'rg-last-photo-thumb';

let pendingNativeResolve = null;
let pendingSaveResolve = null;

// Callback invoked by Swift App.swift when native AVFoundation camera finishes
window.__rgNativeCameraResult = function (payload) {
  const cb = pendingNativeResolve;
  pendingNativeResolve = null;
  if (!cb) return;
  cb(payload || { kind: 'cancel' });
};

// Callback invoked by Swift App.swift when native Photos save finishes
window.__rgNativeSaveResult = function (payload) {
  const cb = pendingSaveResolve;
  pendingSaveResolve = null;
  if (!cb) return;
  cb(payload || { ok: false });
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

/** Remember a tiny 120x120 JPEG thumbnail for the camera's bottom-left gallery preview button. */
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
 * Save a photo or video directly to the user's native Photos app:
 * - Inside Retrogram iOS v2.4+ IPA: native PHPhotoLibrary save!
 * - On iOS Safari / Home Screen PWA: native Web Share Sheet ("Save Image" / "Save Video")
 * - On Desktop / unsupported browsers: clean file download
 */
export async function saveMediaToPhotos({ blob, filename = `retrogram-${Date.now()}.jpg`, kind = 'image' } = {}) {
  if (!blob) return { ok: false, error: 'Nothing to save.' };
  const mime = blob.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg');
  const bridge = window.webkit?.messageHandlers?.retrogram;

  // 1. Native iOS .ipa direct PHPhotoLibrary save (v2.4+)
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

  // 2. iOS Safari / PWA Web Share with Files -> native "Save Image" / "Save Video" straight into Photos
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

  // 3. Clean download fallback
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

/**
 * Opens the Retrogram 2011 iOS 5 Camera.
 * @param {object} opts
 * @param {boolean} [opts.allowVideo=true] Allow switching to 15s Video mode
 * @param {string} [opts.fallbackThumbUrl] Fallback image URL for gallery button if no local thumb saved
 * @param {function} [opts.onCapture] Called with ({ file, kind: 'image'|'video', filter, aspect })
 * @param {function} [opts.onLibrary] Called when user taps the Photo Library button
 * @param {function} [opts.onCancel] Called when user closes camera without capturing
 * @param {function} [opts.onSystemFallback] Called if user chooses System Camera fallback
 */
export function openRetrogramCamera({
  allowVideo = true,
  fallbackThumbUrl = '',
  onCapture = () => {},
  onLibrary = null,
  onCancel = null,
  onSystemFallback = null,
} = {}) {
  // 1. Native Swift AVFoundation Camera Bridge (Retrogram iOS v2.3+/v2.4+ IPA)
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
          onCapture({ file, kind: res.kind, filter: res.filter || 'normal', aspect: res.aspect || 'orig' });
        }
      };
      try {
        bridge.postMessage({ type: 'openCamera', allowVideo: !!allowVideo });
      } catch {
        pendingNativeResolve = null;
        openWebCamera({ allowVideo, fallbackThumbUrl, onCapture, onLibrary, onCancel, onSystemFallback });
        resolve(null);
      }
    });
  }

  // 2. Built-in Live 2011 iOS 5 Web Camera Viewfinder (Home Screen PWA, Safari, Desktop)
  return openWebCamera({ allowVideo, fallbackThumbUrl, onCapture, onLibrary, onCancel, onSystemFallback });
}

function openWebCamera({ allowVideo, fallbackThumbUrl, onCapture, onLibrary, onCancel, onSystemFallback }) {
  document.querySelectorAll('.rg-cam, .rg-cam-flash').forEach(el => el.remove());

  let mode = 'photo'; // 'photo' | 'video'
  let facing = 'environment'; // 'environment' | 'user'
  let flashMode = 'auto'; // 'off' | 'on' | 'auto'
  let frameAspect = '1:1'; // '1:1' | '4:5' | 'orig'
  let showGrid = true;
  let showFilters = false;
  let liveFilter = 'normal';
  let zoom = 1;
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

  const flashOverlay = document.createElement('div');
  flashOverlay.className = 'rg-cam-flash';
  document.body.appendChild(flashOverlay);

  const root = document.createElement('div');
  root.className = 'rg-cam';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Retrogram Camera');

  // 100% Mathematically Symmetrical 8-Blade Mechanical Iris Shutter SVG
  // Every single blade uses the exact same curved wedge path rotated in exact 45° increments around (50,50).
  const irisBlades = Array.from({ length: 8 }, (_, i) => {
    const a = i * 45;
    return `<g class="rg-iris-blade" style="--a:${a}deg">
      <path d="M50,50 C50,24 62,6 88,-24 L126,14 C96,36 74,47 50,50 Z"
            fill="url(#rg-iris-blade-grad)" stroke="rgba(226,193,162,0.16)" stroke-width="0.65"/>
      <path d="M50,50 C50,24 62,6 88,-24" fill="none" stroke="rgba(0,0,0,0.72)" stroke-width="1.05"/>
    </g>`;
  }).join('');

  // Tactile Zoom Ruler Ticks (1.0x -> 4.0x in 0.1x steps = 31 ticks)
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

  root.innerHTML = `
    <div class="rg-cam-top">
      <div class="rg-cam-top-group">
        <button type="button" class="rg-cam-pill" id="rgc-flash" aria-label="Flash">
          <span id="rgc-flash-ico" style="display:inline-flex">${flashOnSvg}</span>
          <span id="rgc-flash-lbl">Auto</span>
        </button>
        <button type="button" class="rg-cam-pill on" id="rgc-grid" aria-label="Toggle grid">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></svg>
        </button>
        <button type="button" class="rg-cam-pill" id="rgc-ar" aria-label="Frame aspect ratio">
          <span id="rgc-ar-lbl">1:1</span>
        </button>
        <button type="button" class="rg-cam-pill" id="rgc-flt-btn" aria-label="Live filters">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9.5" cy="9.5" r="5"/><circle cx="14.5" cy="14.5" r="5"/></svg>
          <span id="rgc-flt-lbl">Filter</span>
        </button>
      </div>
      <div class="rg-cam-top-group">
        <button type="button" class="rg-cam-pill icon-only" id="rgc-flip" aria-label="Flip camera">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10l-2-2m2 2-2 2M17 17H7l2 2m-2-2 2-2"/></svg>
        </button>
        <button type="button" class="rg-cam-pill icon-only" id="rgc-close" aria-label="Close camera">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>
    </div>

    <div class="rg-cam-rec-pill" id="rgc-rec-pill" hidden>
      <i class="rg-cam-rec-dot"></i>
      <span id="rgc-rec-time">00:00 / 00:15</span>
    </div>

    <div class="rg-cam-stage-wrap">
      <div class="rg-cam-stage" id="rgc-stage">
        <video class="rg-cam-video" id="rgc-video" playsinline autoplay muted></video>
        <div class="rg-cam-grid" id="rgc-grid-el"></div>
        <div class="rg-cam-focus" id="rgc-focus"></div>
        <div class="rg-cam-iris closed" id="rgc-iris">
          <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet">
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
        <button type="button" class="rg-cam-shutter" id="rgc-shutter" aria-label="Take photo">
          <svg viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M8.6 4.3h6.8l1.6 2.6H20a2.1 2.1 0 0 1 2.1 2.1v10.2a2.1 2.1 0 0 1-2.1 2.1H4a2.1 2.1 0 0 1-2.1-2.1V9a2.1 2.1 0 0 1 2.1-2.1h3zM12 8.1a5.4 5.4 0 1 0 0 10.8 5.4 5.4 0 0 0 0-10.8zM17.3 8.6h2.6v1.7h-2.6z"/><circle cx="12" cy="13.5" r="3.4"/></svg>
        </button>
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

  const cleanup = () => {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(zoomAnimRaf);
    clearTimeout(dialHideTimer);
    clearInterval(recTimer);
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

  const applyZoom = (z, { fromScrub = false } = {}) => {
    const next = Math.max(1, Math.min(4, +z || 1));
    zoom = next;

    // Update zoom pill highlight + live decimal label on active stop!
    const btns = Array.from(zoomPill.querySelectorAll('button[data-z]'));
    let closest = btns[0], minDiff = 99;
    btns.forEach(b => {
      const target = +b.dataset.z;
      const diff = Math.abs(target - zoom);
      if (diff < minDiff) { minDiff = diff; closest = b; }
    });
    btns.forEach(b => {
      const on = b === closest;
      b.classList.toggle('on', on);
      b.textContent = on ? formatZoomLabel(zoom) : `${b.dataset.z}×`;
    });

    // Update ruler dial ticks (each 0.1x tick = 7.5px stride)
    if (zoomReadout) zoomReadout.textContent = `${zoom.toFixed(1)}×`;
    if (zoomTicks) {
      const offsetPx = ((zoom - 1) / 0.1) * 7.5;
      zoomTicks.style.transform = `translate3d(${(-offsetPx).toFixed(1)}px, 0, 0)`;
    }

    if (fromScrub) {
      for (const stop of [1, 1.5, 2, 3, 4]) {
        if (Math.abs(zoom - stop) < 0.045 && lastHapticStop !== stop) {
          lastHapticStop = stop;
          haptic('light');
        }
      }
    }

    const track = stream?.getVideoTracks?.()[0];
    if (hwZoomSupported && track) {
      const targetHw = Math.min(maxHwZoom, zoom);
      track.applyConstraints({ advanced: [{ zoom: targetHw }] }).catch(() => {});
    }
    applyVideoTransform();
  };

  const animateZoomTo = targetZ => {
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
    stopStream();
    fallbackEl.hidden = true;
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
          height: { ideal: 1440 },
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
      shutterBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M8.6 4.3h6.8l1.6 2.6H20a2.1 2.1 0 0 1 2.1 2.1v10.2a2.1 2.1 0 0 1-2.1 2.1H4a2.1 2.1 0 0 1-2.1-2.1V9a2.1 2.1 0 0 1 2.1-2.1h3zM12 8.1a5.4 5.4 0 1 0 0 10.8 5.4 5.4 0 0 0 0-10.8zM17.3 8.6h2.6v1.7h-2.6z"/><circle cx="12" cy="13.5" r="3.4"/></svg>';
    }
  };

  const setMode = nextMode => {
    if (!allowVideo || isRecording || mode === nextMode) return;
    haptic('light');
    mode = nextMode;
    syncShutterUI();
  };

  const snapPhoto = async () => {
    if (!stream || !video.videoWidth || isRecording) return;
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

    // Precision symmetrical 8-blade iris shutter blink!
    iris.classList.add('closed');

    // Capture full sensor aspect frame (respecting mirror & digital zoom) so Studio can crop to ANY aspect ratio!
    const vw = video.videoWidth, vh = video.videoHeight;
    const digitalZoom = hwZoomSupported ? 1 : zoom;
    const cropW = vw / digitalZoom;
    const cropH = vh / digitalZoom;
    const sx = (vw - cropW) / 2;
    const sy = (vh - cropH) / 2;
    const scale = Math.min(1, 1440 / Math.max(cropW, cropH));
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
    applyTorch(false);
    syncShutterUI();
    recPill.hidden = true;
    recBar.hidden = true;
    if (recorder && recorder.state === 'recording') {
      try { recorder.stop(); } catch {}
    }
  };

  const startRecording = async () => {
    if (!stream || isRecording || typeof MediaRecorder !== 'function') return;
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
    if (isRecording && facing === 'environment') applyTorch(flashMode === 'on');
  });
  $('#rgc-grid').addEventListener('click', () => {
    haptic('light');
    showGrid = !showGrid;
    $('#rgc-grid').classList.toggle('on', showGrid);
    $('#rgc-grid-el').hidden = !showGrid;
  });
  $('#rgc-ar').addEventListener('click', () => {
    haptic('light');
    frameAspect = frameAspect === '1:1' ? '4:5' : frameAspect === '4:5' ? 'orig' : '1:1';
    $('#rgc-ar-lbl').textContent = frameAspect === 'orig' ? 'Full' : frameAspect;
    $('#rgc-ar').classList.toggle('on', frameAspect !== '1:1');
    stage.classList.toggle('ar-4x5', frameAspect === '4:5');
    stage.classList.toggle('ar-orig', frameAspect === 'orig');
  });
  $('#rgc-flt-btn').addEventListener('click', () => {
    haptic('light');
    showFilters = !showFilters;
    $('#rgc-flt-btn').classList.toggle('on', showFilters || liveFilter !== 'normal');
    $('#rgc-filters').hidden = !showFilters;
  });
  $('#rgc-flip').addEventListener('click', () => {
    if (isRecording) return;
    haptic('light');
    facing = facing === 'environment' ? 'user' : 'environment';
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

  // Smooth Draggable Zoom Pill + Dial Scrubber (tap preset to glide, drag horizontally to scrub continuously!)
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
    if (zDragging) {
      // Right drag increases zoom, left drag decreases (smooth 68px per 1.0x)
      applyZoom(zStartVal + dx / 68, { fromScrub: true });
    }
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

  // Pinch-to-zoom on viewfinder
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

  // Tap-to-Focus classic 2011 iOS 5 focus reticle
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
  });

  // Bottom Deck controls
  $('#rgc-lib').addEventListener('click', () => {
    haptic('light');
    cleanup();
    onLibrary?.();
  });
  $('#rgc-fb-lib').addEventListener('click', () => { cleanup(); onLibrary?.(); });
  $('#rgc-sys').addEventListener('click', () => { cleanup(); onSystemFallback?.(); });

  // Always-visible Photo / Video icon buttons + sliding switch!
  modePhotoBtn?.addEventListener('click', () => setMode('photo'));
  modeVideoBtn?.addEventListener('click', () => setMode('video'));
  modeTrack?.addEventListener('click', () => setMode(mode === 'photo' ? 'video' : 'photo'));

  // Shutter button: tap to snap photo (or toggle video recording), OR press-and-hold in Photo mode for quick 15s video!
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
