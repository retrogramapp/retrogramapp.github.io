// Retrogram 2011 iOS 5 Camera Engine
// Automatically uses true native Swift AVFoundation camera inside v2.3+ sideloaded IPA,
// and falls back seamlessly to our built-in live 2011 iOS 5 getUserMedia viewfinder everywhere else!

import { FILTERS, filterToCss } from './filters.js?v=28';

const CAM_FILTERS = ['normal', 'sunday', 'coast', 'honey', 'dusk', 'faded', 'polar', 'ember', 'noir', 'sepia', 'chrome'];

let pendingNativeResolve = null;

// Callback invoked by Swift App.swift when native AVFoundation camera finishes
window.__rgNativeCameraResult = function (payload) {
  const cb = pendingNativeResolve;
  pendingNativeResolve = null;
  if (!cb) return;
  cb(payload || { kind: 'cancel' });
};

function base64ToFile(b64, mime, filename) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], filename, { type: mime });
}

function haptic(style = 'light') {
  try { window.webkit?.messageHandlers?.retrogram?.postMessage({ type: 'haptic', style }); } catch {}
}

/**
 * Opens the Retrogram 2011 iOS 5 Camera.
 * @param {object} opts
 * @param {boolean} [opts.allowVideo=true] Allow switching to 15s Video mode
 * @param {function} [opts.onCapture] Called with ({ file, kind: 'image'|'video', filter })
 * @param {function} [opts.onLibrary] Called when user taps the Photo Library button
 * @param {function} [opts.onSystemFallback] Called if user chooses System Camera fallback
 */
export function openRetrogramCamera({
  allowVideo = true,
  onCapture = () => {},
  onLibrary = null,
  onSystemFallback = null,
} = {}) {
  // 1. Native Swift AVFoundation Camera Bridge (Retrogram iOS v2.3+ IPA)
  const bridge = window.webkit?.messageHandlers?.retrogram;
  if (bridge && window.__rgNativeCamera === true) {
    return new Promise(resolve => {
      pendingNativeResolve = res => {
        resolve(res);
        if (!res || res.kind === 'cancel') return;
        if (res.kind === 'library') { onLibrary?.(); return; }
        if ((res.kind === 'image' || res.kind === 'video') && res.data) {
          const mime = res.mime || (res.kind === 'video' ? 'video/mp4' : 'image/jpeg');
          const ext = res.kind === 'video' ? 'mp4' : 'jpg';
          const file = base64ToFile(res.data, mime, `retrogram-${Date.now()}.${ext}`);
          onCapture({ file, kind: res.kind, filter: 'normal' });
        }
      };
      try {
        bridge.postMessage({ type: 'openCamera', allowVideo: !!allowVideo });
      } catch {
        pendingNativeResolve = null;
        openWebCamera({ allowVideo, onCapture, onLibrary, onSystemFallback });
        resolve(null);
      }
    });
  }

  // 2. Built-in Live 2011 iOS 5 Web Camera Viewfinder (Home Screen PWA, Safari, Desktop, v2.2 IPA)
  return openWebCamera({ allowVideo, onCapture, onLibrary, onSystemFallback });
}

function openWebCamera({ allowVideo, onCapture, onLibrary, onSystemFallback }) {
  // Remove any stale instance
  document.querySelectorAll('.rg-cam, .rg-cam-flash').forEach(el => el.remove());

  let mode = 'photo'; // 'photo' | 'video'
  let facing = 'environment'; // 'environment' | 'user'
  let flashMode = 'auto'; // 'off' | 'on' | 'auto'
  let showGrid = true;
  let showFilters = false;
  let liveFilter = 'normal';
  let zoom = 1;
  let maxHwZoom = 1;
  let hwZoomSupported = false;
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

  // 8-blade 2011 iOS 5 iris aperture SVG
  const irisBlades = Array.from({ length: 8 }, (_, i) => {
    const a = i * 45;
    return `<path d="M50,50 L50,-10 L115,15 Z" fill="url(#rg-iris-grad)" stroke="#080605" stroke-width="1.2" transform="rotate(${a} 50 50)"/>`;
  }).join('');

  root.innerHTML = `
    <div class="rg-cam-top">
      <div class="rg-cam-top-group">
        <button type="button" class="rg-cam-pill" id="rgc-flash" aria-label="Flash">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z"/></svg>
          <span id="rgc-flash-lbl">Auto</span>
        </button>
        <button type="button" class="rg-cam-pill on" id="rgc-grid" aria-label="Toggle grid">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></svg>
          <span>Grid</span>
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
          <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
            <defs>
              <linearGradient id="rg-iris-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="#3c2f27"/>
                <stop offset="0.5" stop-color="#221a15"/>
                <stop offset="1" stop-color="#110d0a"/>
              </linearGradient>
            </defs>
            ${irisBlades}
          </svg>
        </div>
        <div class="rg-cam-zoom-pill" id="rgc-zoom-pill">
          <button type="button" class="on" data-z="1">1×</button>
          <button type="button" data-z="1.5">1.5×</button>
          <button type="button" data-z="2">2×</button>
          <button type="button" data-z="3">3×</button>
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
      <button type="button" class="rg-cam-lib-btn" id="rgc-lib" aria-label="Photo Library">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" stroke="none"/><path d="m21 16-5-5-6 6-3-3-4 4"/></svg>
      </button>

      <div class="rg-cam-shutter-well">
        <button type="button" class="rg-cam-shutter" id="rgc-shutter" aria-label="Take photo">
          <svg viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M8.6 4.3h6.8l1.6 2.6H20a2.1 2.1 0 0 1 2.1 2.1v10.2a2.1 2.1 0 0 1-2.1 2.1H4a2.1 2.1 0 0 1-2.1-2.1V9a2.1 2.1 0 0 1 2.1-2.1h3zM12 8.1a5.4 5.4 0 1 0 0 10.8 5.4 5.4 0 0 0 0-10.8zM17.3 8.6h2.6v1.7h-2.6z"/><circle cx="12" cy="13.5" r="3.4"/></svg>
        </button>
      </div>

      ${allowVideo ? `
        <button type="button" class="rg-cam-mode-switch" id="rgc-mode" aria-label="Switch Photo or Video mode">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 5h6l1.5 2H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3.5L9 5zm3 4a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z"/></svg>
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zm14 3.2L22 7v10l-5-3.2v-3.6z"/></svg>
          <span class="rg-cam-mode-thumb"></span>
        </button>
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
  const modeBtn = $('#rgc-mode');
  const recPill = $('#rgc-rec-pill');
  const recTime = $('#rgc-rec-time');
  const recBar = $('#rgc-rec-bar');
  const recFill = $('#rgc-rec-fill');
  const fallbackEl = $('#rgc-fallback');

  const stopStream = () => {
    if (stream) {
      stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
      stream = null;
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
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

  const applyZoom = z => {
    zoom = Math.max(1, Math.min(3, +z || 1));
    root.querySelectorAll('#rgc-zoom-pill button').forEach(b => {
      b.classList.toggle('on', Math.abs(+b.dataset.z - zoom) < 0.2);
    });
    const track = stream?.getVideoTracks?.()[0];
    if (hwZoomSupported && track) {
      const targetHw = Math.min(maxHwZoom, zoom);
      track.applyConstraints({ advanced: [{ zoom: targetHw }] }).catch(() => {});
    }
    applyVideoTransform();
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
          height: { ideal: 1920 },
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
      setTimeout(() => { if (!closed) iris.classList.remove('closed'); }, 120);
    } catch (err) {
      if (withAudio) {
        // Retry without microphone if mic permission was denied
        return startCamera({ withAudio: false });
      }
      iris.classList.remove('closed');
      fallbackEl.hidden = false;
      const msg = $('#rgc-fb-msg');
      if (msg && err?.name === 'NotAllowedError') {
        msg.textContent = 'Camera permission was blocked. Enable Camera in Safari / iPhone Settings, or use the system camera.';
      }
    }
  };

  const syncShutterUI = () => {
    if (mode === 'video') {
      shutterBtn.setAttribute('aria-label', isRecording ? 'Stop recording' : 'Record video');
      shutterBtn.innerHTML = '<span class="rg-rec-shape"></span>';
      shutterBtn.classList.toggle('recording', isRecording);
      modeBtn?.classList.add('video');
    } else {
      shutterBtn.setAttribute('aria-label', 'Take photo');
      shutterBtn.classList.remove('recording');
      shutterBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M8.6 4.3h6.8l1.6 2.6H20a2.1 2.1 0 0 1 2.1 2.1v10.2a2.1 2.1 0 0 1-2.1 2.1H4a2.1 2.1 0 0 1-2.1-2.1V9a2.1 2.1 0 0 1 2.1-2.1h3zM12 8.1a5.4 5.4 0 1 0 0 10.8 5.4 5.4 0 0 0 0-10.8zM17.3 8.6h2.6v1.7h-2.6z"/><circle cx="12" cy="13.5" r="3.4"/></svg>';
      modeBtn?.classList.remove('video');
    }
  };

  const snapPhoto = async () => {
    if (!stream || !video.videoWidth || isRecording) return;
    haptic('medium');

    // Front screen-flash or rear torch flash burst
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

    // Classic 2011 iOS 5 iris shutter blink!
    iris.classList.add('closed');

    // Render centered square frame (respecting mirror & digital zoom!)
    const vw = video.videoWidth, vh = video.videoHeight;
    const minSide = Math.min(vw, vh);
    const digitalZoom = hwZoomSupported ? 1 : zoom;
    const cropS = minSide / digitalZoom;
    const sx = (vw - cropS) / 2;
    const sy = (vh - cropS) / 2;
    const outSize = Math.min(1200, Math.max(960, Math.round(cropS)));

    const cv = document.createElement('canvas');
    cv.width = cv.height = outSize;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (facing === 'user') {
      ctx.translate(outSize, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, cropS, cropS, 0, 0, outSize, outSize);

    if (useFrontFlash) flashOverlay.className = 'rg-cam-flash';
    if (useRearTorch) applyTorch(false);

    const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.92));
    const chosenFilter = liveFilter;
    setTimeout(() => {
      cleanup();
      if (blob) {
        const file = new File([blob], `retrogram-${Date.now()}.jpg`, { type: 'image/jpeg' });
        onCapture({ file, kind: 'image', filter: chosenFilter });
      }
    }, 150);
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
    // Upgrade stream to include microphone audio if not already attached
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
      cleanup();
      if (blob.size > 2048) {
        const file = new File([blob], `retrogram-${Date.now()}.${ext}`, { type: rawType });
        onCapture({ file, kind: 'video', filter: chosenFilter });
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
  $('#rgc-close').addEventListener('click', () => { haptic('light'); cleanup(); });
  $('#rgc-flash').addEventListener('click', () => {
    haptic('light');
    flashMode = flashMode === 'auto' ? 'on' : flashMode === 'on' ? 'off' : 'auto';
    $('#rgc-flash-lbl').textContent = flashMode === 'auto' ? 'Auto' : flashMode === 'on' ? 'On' : 'Off';
    $('#rgc-flash').classList.toggle('on', flashMode === 'on');
    if (isRecording && facing === 'environment') applyTorch(flashMode === 'on');
  });
  $('#rgc-grid').addEventListener('click', () => {
    haptic('light');
    showGrid = !showGrid;
    $('#rgc-grid').classList.toggle('on', showGrid);
    $('#rgc-grid-el').hidden = !showGrid;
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

  // Zoom pill buttons + pinch-to-zoom on viewfinder
  $('#rgc-zoom-pill').addEventListener('click', e => {
    const b = e.target.closest('[data-z]');
    if (!b) return;
    haptic('light');
    applyZoom(+b.dataset.z);
  });

  let pinchDist0 = 0, pinchZoom0 = 1;
  stage.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      pinchDist0 = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      pinchZoom0 = zoom;
    }
  }, { passive: true });
  stage.addEventListener('touchmove', e => {
    if (e.touches.length === 2 && pinchDist0 > 10) {
      e.preventDefault();
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      applyZoom(pinchZoom0 * (d / pinchDist0));
    }
  }, { passive: false });

  // Tap-to-Focus classic 2011 iOS 5 focus reticle
  stage.addEventListener('click', e => {
    if (e.target.closest('#rgc-zoom-pill, #rgc-fallback')) return;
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

  modeBtn?.addEventListener('click', () => {
    if (isRecording) return;
    haptic('light');
    mode = mode === 'photo' ? 'video' : 'photo';
    syncShutterUI();
  });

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
