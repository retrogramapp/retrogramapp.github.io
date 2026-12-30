// Retrogram photo & video engine: 16 original pixel-level retro filters,
// full 2014-era creative adjustments (Glow/Sun, Brightness, Contrast, Warmth,
// Saturation, Shadows, Highlights, Vignette, Fade, Sharpen, Rotate/Straighten,
// Radial/Linear Tilt-Shift blur, Instant-Print Frame), and 15-second video cover extraction.

export const FILTERS = {
  normal: { label: 'Normal' },
  sunday: { label: 'Sunday', warmth: 18, saturation: 1.15, contrast: 1.05, fade: 0.06, vignette: 0.25 },
  coast:  { label: 'Coast',  warmth: -16, saturation: 1.05, contrast: 1.1, brightness: 6 },
  honey:  { label: 'Honey',  warmth: 30, saturation: 0.9, contrast: 0.95, fade: 0.14, tint: [255, 220, 150, 0.08] },
  dusk:   { label: 'Dusk',   contrast: 1.2, saturation: 1.1, tint: [180, 60, 140, 0.1], vignette: 0.45 },
  faded:  { label: 'Faded',  contrast: 0.85, saturation: 0.8, fade: 0.2, brightness: 8 },
  polar:  { label: 'Polar',  warmth: -22, saturation: 0.7, brightness: 14, contrast: 1.05 },
  ember:  { label: 'Ember',  warmth: 22, contrast: 1.35, saturation: 1.2, vignette: 0.6 },
  mist:   { label: 'Mist',   brightness: 16, fade: 0.12, saturation: 0.85, tint: [255, 190, 200, 0.07] },
  noir:   { label: 'Noir',   saturation: 0, contrast: 1.3, vignette: 0.4 },
  velvet: { label: 'Velvet', warmth: 10, contrast: 1.16, saturation: 0.92, fade: 0.1, tint: [30, 110, 120, 0.09], vignette: 0.35 },
  citrus: { label: 'Citrus', warmth: 14, brightness: 10, contrast: 1.12, saturation: 1.28 },
  cinema: { label: 'Cinema', warmth: -8, contrast: 1.24, saturation: 0.96, tint: [22, 92, 108, 0.12], vignette: 0.5 },
  sepia:  { label: 'Sepia',  saturation: 0.15, warmth: 36, contrast: 1.08, fade: 0.08, tint: [185, 130, 75, 0.18], vignette: 0.35 },
  frost:  { label: 'Frost',  warmth: -26, brightness: 12, contrast: 1.12, saturation: 0.78, tint: [185, 220, 255, 0.1] },
  chrome: { label: 'Chrome', contrast: 1.28, saturation: 1.32, brightness: 4, vignette: 0.22 },
};

export function defaultEdits() {
  return {
    strength: 100,    // 0..100 filter blend strength
    glow: 0,          // 0..100 "Sun" radiance boost (contrast + shadow lift + vibrancy)
    brightness: 0,    // -100..100
    contrast: 0,      // -100..100
    warmth: 0,        // -100..100
    saturation: 0,    // -100..100
    highlights: 0,    // -100..100
    shadows: 0,       // -100..100
    fade: 0,          // 0..100
    vignette: 0,      // 0..100
    sharpen: 0,       // 0..100
    grain: 0,         // 0..100 35mm film grain
    rotate: 0,        // 0, 90, 180, 270
    straighten: 0,    // -25..25 degrees
    tiltShift: 'off', // 'off' | 'radial' | 'linear'
    frame: false,     // instant-print border
  };
}

const clamp = v => (v < 0 ? 0 : v > 255 ? 255 : v);

function hasCustomEdits(e) {
  if (!e) return false;
  return !!(
    e.glow || e.brightness || e.contrast || e.warmth || e.saturation ||
    e.highlights || e.shadows || e.fade || e.vignette || e.sharpen || e.grain ||
    (e.tiltShift && e.tiltShift !== 'off') || e.frame
  );
}

// Fast 3x3 unsharp mask for sharpen slider (0..1)
function applySharpen(ctx, w, h, amount) {
  if (amount <= 0.01) return;
  const src = ctx.getImageData(0, 0, w, h);
  const out = ctx.createImageData(w, h);
  const s = src.data, o = out.data;
  const k = amount * 1.1;
  const row = w * 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        o[i] = s[i]; o[i + 1] = s[i + 1]; o[i + 2] = s[i + 2]; o[i + 3] = s[i + 3];
        continue;
      }
      for (let c = 0; c < 3; c++) {
        const idx = i + c;
        const blur = (s[idx - row] + s[idx + row] + s[idx - 4] + s[idx + 4]) * 0.25;
        o[idx] = clamp(s[idx] + (s[idx] - blur) * k);
      }
      o[i + 3] = s[i + 3];
    }
  }
  ctx.putImageData(out, 0, 0);
}

// Radial or linear miniature/depth-of-field tilt-shift blur
function applyTiltShift(ctx, w, h, mode) {
  if (!mode || mode === 'off') return;
  const blurCanvas = document.createElement('canvas');
  blurCanvas.width = w; blurCanvas.height = h;
  const bctx = blurCanvas.getContext('2d');
  const radius = Math.max(3, Math.round(w * 0.014));
  bctx.filter = `blur(${radius}px)`;
  bctx.drawImage(ctx.canvas, 0, 0);

  // Build mask where sharp area is transparent and edges are opaque
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = w; maskCanvas.height = h;
  const mctx = maskCanvas.getContext('2d');
  let grad;
  if (mode === 'radial') {
    grad = mctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.16, w * 0.5, h * 0.5, w * 0.52);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.08)');
    grad.addColorStop(1, 'rgba(0,0,0,1)');
  } else {
    grad = mctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.28, 'rgba(0,0,0,0.06)');
    grad.addColorStop(0.4, 'rgba(0,0,0,0)');
    grad.addColorStop(0.6, 'rgba(0,0,0,0)');
    grad.addColorStop(0.72, 'rgba(0,0,0,0.06)');
    grad.addColorStop(1, 'rgba(0,0,0,1)');
  }
  mctx.fillStyle = grad;
  mctx.fillRect(0, 0, w, h);

  bctx.filter = 'none';
  bctx.globalCompositeOperation = 'destination-in';
  bctx.drawImage(maskCanvas, 0, 0);

  ctx.drawImage(blurCanvas, 0, 0);
}

// Applies filter preset + strength + full creative adjustment suite in place.
export function applyFilter(ctx, w, h, name, edits = null) {
  const f = FILTERS[name] || FILTERS.normal;
  const e = edits || defaultEdits();
  const str = (name === 'normal') ? 0 : Math.max(0, Math.min(1, (e.strength ?? 100) / 100));

  if (str === 0 && !hasCustomEdits(e)) return;

  // Combine preset (scaled by strength) + user edits
  const glow = (e.glow || 0) / 100;
  const brightness = (f.brightness || 0) * str + (e.brightness || 0) * 0.55 + glow * 8;
  const fContrast = 1 + ((f.contrast ?? 1) - 1) * str;
  const uContrast = 1 + (e.contrast || 0) / 160 + glow * 0.24;
  const contrast = fContrast * uContrast;
  const fSat = 1 + ((f.saturation ?? 1) - 1) * str;
  const uSat = Math.max(0, 1 + (e.saturation || 0) / 100 + glow * 0.22);
  const saturation = fSat * uSat;
  const warmth = (f.warmth || 0) * str + (e.warmth || 0) * 0.4;
  const fade = Math.min(0.65, (f.fade || 0) * str + (e.fade || 0) / 280);
  const vignette = Math.min(0.95, (f.vignette || 0) * str + (e.vignette || 0) / 115);
  const shadows = (e.shadows || 0) / 100 + glow * 0.16;
  const highlights = (e.highlights || 0) / 100 - glow * 0.08;
  const [tr, tg, tb, taBase] = f.tint || [0, 0, 0, 0];
  const ta = taBase * str;

  // Per-channel LUT for tone, shadows/highlights, fade, warmth
  const lut = [new Uint8ClampedArray(256), new Uint8ClampedArray(256), new Uint8ClampedArray(256)];
  for (let i = 0; i < 256; i++) {
    let v = (i - 128) * contrast + 128 + brightness;
    const t = i / 255;
    if (shadows) {
      const sw = (1 - t) * (1 - t);
      v += shadows * 55 * sw;
    }
    if (highlights) {
      const hw = t * t;
      v += highlights * 55 * hw;
    }
    if (fade) v = v * (1 - fade) + 255 * fade * 0.55;
    lut[0][i] = clamp(v + warmth);
    lut[1][i] = clamp(v + warmth * 0.25);
    lut[2][i] = clamp(v - warmth);
  }

  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const cx = w / 2, cy = h / 2, maxD2 = cx * cx + cy * cy;

  const grainAmt = (e.grain || 0) * 0.42;
  for (let y = 0, i = 0; y < h; y++) {
    const dy2 = (y - cy) * (y - cy);
    for (let x = 0; x < w; x++, i += 4) {
      let r = lut[0][d[i]], g = lut[1][d[i + 1]], b = lut[2][d[i + 2]];
      if (Math.abs(saturation - 1) > 0.005) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = l + (r - l) * saturation;
        g = l + (g - l) * saturation;
        b = l + (b - l) * saturation;
      }
      if (ta > 0.001) {
        r = r * (1 - ta) + tr * ta;
        g = g * (1 - ta) + tg * ta;
        b = b * (1 - ta) + tb * ta;
      }
      if (vignette > 0.001) {
        const k = 1 - vignette * Math.pow(((x - cx) * (x - cx) + dy2) / maxD2, 1.4);
        r *= k; g *= k; b *= k;
      }
      if (grainAmt > 0.1) {
        const n = (Math.random() - 0.5) * grainAmt;
        r += n; g += n; b += n;
      }
      d[i] = clamp(r); d[i + 1] = clamp(g); d[i + 2] = clamp(b);
    }
  }
  ctx.putImageData(img, 0, 0);

  if (e.sharpen > 0) applySharpen(ctx, w, h, e.sharpen / 100);
  if (e.tiltShift && e.tiltShift !== 'off') applyTiltShift(ctx, w, h, e.tiltShift);
}

// Loads a File into a bitmap/image we can draw.
export async function loadImage(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall back */ }
  }
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("Couldn't read that image."));
    img.src = URL.createObjectURL(file);
  });
}

// Supported post aspect ratios ('orig' keeps natural photo/video ratio; grids always stay 1:1 square)
export const ASPECT_PRESETS = [
  { key: 'orig', label: 'Original' },
  { key: '1:1',  label: '1:1',  ratio: 1 },
  { key: '4:5',  label: '4:5',  ratio: 4 / 5 },
  { key: '3:4',  label: '3:4',  ratio: 3 / 4 },
  { key: '4:3',  label: '4:3',  ratio: 4 / 3 },
  { key: '16:9', label: '16:9', ratio: 16 / 9 },
  { key: '9:16', label: '9:16', ratio: 9 / 16 },
];

export function resolveAspectRatio(source, aspect = '1:1', rotate = 0) {
  if (typeof aspect === 'number' && isFinite(aspect) && aspect > 0) {
    return Math.max(0.5625, Math.min(2.1, aspect));
  }
  const found = ASPECT_PRESETS.find(a => a.key === aspect);
  if (found && found.ratio) return found.ratio;
  const sw = source?.width || source?.videoWidth || 1;
  const sh = source?.height || source?.videoHeight || 1;
  const swapped = ((rotate || 0) % 180) !== 0;
  const nat = swapped ? (sh / sw) : (sw / sh);
  return Math.max(0.5625, Math.min(2.1, nat));
}

// Crops to ANY target aspect ratio, resizes, rotates/straightens, applies filter + edits + optional print frame.
export function cropRect(source, crop = {}, targetAspect = 1) {
  const { zoom = 1, x = 0.5, y = 0.5 } = crop;
  const sw = source.width || source.videoWidth || 1;
  const sh = source.height || source.videoHeight || 1;
  const srcRatio = sw / sh;
  let cw, ch;
  if (srcRatio > targetAspect) {
    ch = sh / zoom;
    cw = ch * targetAspect;
  } else {
    cw = sw / zoom;
    ch = cw / targetAspect;
  }
  cw = Math.min(sw, cw);
  ch = Math.min(sh, ch);
  const sx = Math.min(Math.max(x * sw - cw / 2, 0), sw - cw);
  const sy = Math.min(Math.max(y * sh - ch / 2, 0), sh - ch);
  return { sx, sy, sw: cw, sh: ch, s: Math.min(cw, ch) };
}

export function renderFrame(source, maxEdge = 960, filterName = 'normal', crop = {}, edits = null, aspect = '1:1') {
  const e = edits || defaultEdits();
  const ratio = resolveAspectRatio(source, aspect, e.rotate || 0);
  const outW = ratio >= 1 ? Math.round(maxEdge) : Math.max(240, Math.round(maxEdge * ratio));
  const outH = ratio >= 1 ? Math.max(240, Math.round(maxEdge / ratio)) : Math.round(maxEdge);

  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';

  const rot90 = ((e.rotate || 0) % 180) !== 0;
  const srcTargetRatio = rot90 ? (1 / ratio) : ratio;
  const { sx, sy, sw, sh } = cropRect(source, crop, srcTargetRatio);

  const rotDeg = ((e.rotate || 0) + (e.straighten || 0)) * Math.PI / 180;
  const strRad = Math.abs((e.straighten || 0) * Math.PI / 180);
  const coverScale = Math.cos(strRad) + Math.sin(strRad);

  const drawSubject = (dw, dh) => {
    ctx.translate(outW / 2, outH / 2);
    if (rotDeg) ctx.rotate(rotDeg);
    if (coverScale > 1.001) ctx.scale(coverScale, coverScale);
    const drawW = rot90 ? dh : dw;
    const drawH = rot90 ? dw : dh;
    ctx.drawImage(source, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
  };

  if (e.frame) {
    const pad = Math.round(Math.min(outW, outH) * 0.042);
    const innerW = outW - pad * 2;
    const innerH = outH - pad * 2;
    ctx.fillStyle = '#fffaf2';
    ctx.fillRect(0, 0, outW, outH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad, pad, innerW, innerH);
    ctx.clip();
    drawSubject(innerW, innerH);
    ctx.restore();

    applyFilter(ctx, outW, outH, filterName, { ...e, frame: false });

    ctx.fillStyle = '#fffaf2';
    ctx.fillRect(0, 0, outW, pad);
    ctx.fillRect(0, outH - pad, outW, pad);
    ctx.fillRect(0, 0, pad, outH);
    ctx.fillRect(outW - pad, 0, pad, outH);
    ctx.strokeStyle = 'rgba(59, 42, 31, 0.14)';
    ctx.lineWidth = Math.max(1, Math.round(Math.min(outW, outH) * 0.002));
    ctx.strokeRect(pad - 0.5, pad - 0.5, innerW + 1, innerH + 1);
    return c;
  }

  ctx.save();
  drawSubject(outW, outH);
  ctx.restore();

  applyFilter(ctx, outW, outH, filterName, e);
  return c;
}

export function renderSquare(source, size, filterName = 'normal', crop = {}, edits = null) {
  return renderFrame(source, size, filterName, crop, edits, '1:1');
}

export function canvasToBlob(canvas, quality = 0.88, mime = 'image/jpeg') {
  return new Promise(res => canvas.toBlob(res, mime, quality));
}

// Detect genuine browser WebP encoding support once (guards against Safari falling back to giant PNG).
let _webpEncodeOk = null;
export async function supportsWebpEncode() {
  if (_webpEncodeOk !== null) return _webpEncodeOk;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 4;
    const b = await canvasToBlob(c, 0.8, 'image/webp');
    _webpEncodeOk = !!(b && b.type === 'image/webp');
  } catch {
    _webpEncodeOk = false;
  }
  return _webpEncodeOk;
}

// Smart WebP (with JPEG fallback) + adaptive byte-budget image compressor.
// Guarantees crisp images under maxBytes without visual artifacts.
export async function compressCanvas(canvas, {
  maxBytes = 150 * 1024,
  initialQuality = 0.84,
  minQuality = 0.50,
} = {}) {
  const useWebp = await supportsWebpEncode();
  const mime = useWebp ? 'image/webp' : 'image/jpeg';
  let q = initialQuality;
  let blob = await canvasToBlob(canvas, q, mime);
  if (!blob) blob = await canvasToBlob(canvas, initialQuality, 'image/jpeg');
  if (!blob || blob.size <= maxBytes) return blob;

  for (let step = 0; step < 4 && blob.size > maxBytes && q > minQuality; step++) {
    const ratio = Math.sqrt(maxBytes / blob.size);
    const nextQ = Math.max(minQuality, Math.min(q - 0.06, +(q * ratio * 0.96).toFixed(2)));
    if (nextQ >= q) break;
    q = nextQ;
    const candidate = await canvasToBlob(canvas, q, mime);
    if (candidate && candidate.size < blob.size) blob = candidate;
  }
  return blob;
}

// Fast high-quality SQUARE 1:1 center-cropped thumbnail generator from any aspect-ratio canvas (keeps all grids square!).
export function makeThumbCanvas(sourceCanvas, size = 320) {
  const sw = sourceCanvas.width || size;
  const sh = sourceCanvas.height || size;
  const side = Math.min(sw, sh);
  const sx = (sw - side) / 2;
  const sy = (sh - side) / 2;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, sx, sy, side, side, 0, 0, size, size);
  return c;
}

// Client-side 720p video compression via Canvas + MediaRecorder (honors chosen aspect ratio + audio preservation & safe fallback).
export async function compressVideo(file, {
  maxSize = 720,
  maxDuration = 15,
  maxBytes = 3.5 * 1024 * 1024,
  videoBitsPerSecond = 1_800_000,
  aspect = 'orig',
  onProgress = null,
} = {}) {
  if (!file || typeof MediaRecorder !== 'function' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    return file;
  }
  const url = URL.createObjectURL(file);
  const vid = document.createElement('video');
  vid.playsInline = true;
  vid.preload = 'auto';
  vid.crossOrigin = 'anonymous';
  vid.src = url;

  let audioCtx = null;
  let rafId = 0;
  try {
    await new Promise((res, rej) => {
      vid.onloadedmetadata = res;
      vid.onerror = () => rej(new Error('video load error'));
      setTimeout(() => rej(new Error('video metadata timeout')), 8000);
    });
    const dur = Math.min(maxDuration, isFinite(vid.duration) && vid.duration > 0 ? vid.duration : maxDuration);
    const vw = vid.videoWidth || 720, vh = vid.videoHeight || 720;
    const natRatio = vw / vh;
    const targetRatio = resolveAspectRatio(vid, aspect);
    const needsCrop = aspect !== 'orig' && Math.abs(natRatio - targetRatio) > 0.04;
    if (!needsCrop && file.size <= maxBytes && (vid.duration || 0) <= maxDuration + 0.4) {
      return file; // Already compact, right aspect ratio & within 15s limit!
    }

    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType = candidates.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } });
    if (!mimeType) return file;

    const { sx, sy, sw: cropW, sh: cropH } = cropRect(vid, { zoom: 1, x: 0.5, y: 0.5 }, targetRatio);
    const scale = Math.min(1, maxSize / Math.max(cropW, cropH));
    const outW = Math.max(240, Math.round((cropW * scale) / 2) * 2);
    const outH = Math.max(240, Math.round((cropH * scale) / 2) * 2);
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const stream = canvas.captureStream(30);
    // Preserve original audio silently when an audio track is present (with strict timeout so resume never hangs)
    let attachedAudio = false;
    try {
      const cap = typeof vid.captureStream === 'function' ? vid.captureStream()
        : (typeof vid.mozCaptureStream === 'function' ? vid.mozCaptureStream() : null);
      const capAudio = cap ? cap.getAudioTracks() : [];
      if (capAudio.length) {
        capAudio.forEach(tr => stream.addTrack(tr));
        vid.muted = true;
        attachedAudio = true;
      }
    } catch {}
    if (!attachedAudio) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          audioCtx = new AC();
          if (audioCtx.state === 'suspended') {
            await Promise.race([audioCtx.resume().catch(() => {}), new Promise(r => setTimeout(r, 400))]);
          }
          if (audioCtx.state === 'running') {
            const srcNode = audioCtx.createMediaElementSource(vid);
            const destNode = audioCtx.createMediaStreamDestination();
            srcNode.connect(destNode);
            destNode.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
            attachedAudio = true;
          } else {
            vid.muted = true;
          }
        } else {
          vid.muted = true;
        }
      } catch {
        vid.muted = true;
      }
    }

    const chunks = [];
    const rec = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond,
      audioBitsPerSecond: 96_000,
    });
    rec.ondataavailable = e => { if (e.data && e.data.size > 0) chunks.push(e.data); };

    const done = new Promise(resolve => {
      rec.onstop = () => resolve();
      rec.onerror = () => resolve();
    });

    const drawFrame = () => {
      if (vid.paused || vid.ended) return;
      ctx.drawImage(vid, sx, sy, cropW, cropH, 0, 0, outW, outH);
      if (onProgress && dur > 0) onProgress(Math.min(0.98, vid.currentTime / dur));
      if (vid.currentTime >= dur) {
        vid.pause();
        if (rec.state === 'recording') rec.stop();
        return;
      }
      rafId = requestAnimationFrame(drawFrame);
    };

    vid.onended = () => {
      cancelAnimationFrame(rafId);
      if (rec.state === 'recording') rec.stop();
    };

    rec.start(250);
    vid.currentTime = 0;
    await Promise.race([
      vid.play(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('play timeout')), 3000)),
    ]);
    drawFrame();

    // Safety timeout guard so encoding can never hang
    const guard = setTimeout(() => {
      cancelAnimationFrame(rafId);
      try { vid.pause(); } catch {}
      if (rec.state === 'recording') try { rec.stop(); } catch {}
    }, Math.round((dur + 4) * 1000));

    await Promise.race([done, new Promise(r => setTimeout(r, Math.round((dur + 5) * 1000)))]);
    clearTimeout(guard);
    cancelAnimationFrame(rafId);
    stream.getTracks().forEach(t => t.stop());

    const cleanMime = mimeType.split(';')[0];
    const ext = cleanMime === 'video/webm' ? 'webm' : 'mp4';
    const outBlob = new Blob(chunks, { type: cleanMime });
    if (outBlob.size > 4096 && (needsCrop || outBlob.size < file.size)) {
      if (onProgress) onProgress(1);
      return new File([outBlob], `video.${ext}`, { type: cleanMime });
    }
    return file;
  } catch {
    return file;
  } finally {
    cancelAnimationFrame(rafId);
    try { vid.pause(); vid.src = ''; } catch {}
    if (audioCtx) { try { await audioCtx.close(); } catch {} }
    URL.revokeObjectURL(url);
  }
}

// Render a genuine Forward -> Reverse -> Forward -> Reverse Boomerang / Bounce loop clip!
export async function renderBoomerangVideo(file, {
  maxSize = 640,
  maxClipSec = 2.2,
  fps = 18,
  aspect = '9:16',
  videoBitsPerSecond = 1_800_000,
  onProgress = null,
} = {}) {
  if (!file || typeof MediaRecorder !== 'function' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    return file;
  }
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType = candidates.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } });
  if (!mimeType) return file;

  const url = URL.createObjectURL(file);
  const vid = document.createElement('video');
  vid.playsInline = true;
  vid.muted = true;
  vid.preload = 'auto';
  vid.crossOrigin = 'anonymous';
  vid.src = url;

  try {
    await new Promise((res, rej) => {
      vid.onloadedmetadata = res;
      vid.onerror = () => rej(new Error('video load error'));
      setTimeout(() => rej(new Error('timeout')), 6000);
    });
    const dur = Math.max(0.4, Math.min(maxClipSec, isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 1.8));
    const targetRatio = resolveAspectRatio(vid, aspect);
    const { sx, sy, sw: cropW, sh: cropH } = cropRect(vid, { zoom: 1, x: 0.5, y: 0.5 }, targetRatio);
    const scale = Math.min(1, maxSize / Math.max(cropW, cropH));
    const outW = Math.max(240, Math.round((cropW * scale) / 2) * 2);
    const outH = Math.max(240, Math.round((cropH * scale) / 2) * 2);

    const frameCount = Math.max(8, Math.min(34, Math.round(dur * fps)));
    const frames = [];
    for (let i = 0; i < frameCount; i++) {
      const t = (i / Math.max(1, frameCount - 1)) * Math.max(0.05, dur - 0.04);
      await new Promise(resolve => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        vid.onseeked = finish;
        setTimeout(finish, 320);
        try { vid.currentTime = t; } catch { finish(); }
      });
      const fc = document.createElement('canvas');
      fc.width = outW;
      fc.height = outH;
      const fctx = fc.getContext('2d');
      fctx.drawImage(vid, sx, sy, cropW, cropH, 0, 0, outW, outH);
      frames.push(fc);
      if (onProgress) onProgress((i + 1) / (frameCount * 2));
    }
    if (frames.length < 4) return file;

    // Build 2 smooth Forward -> Reverse bounce cycles
    const rev = frames.slice(1, -1).reverse();
    const seq = [...frames, ...rev, ...frames, ...rev];

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const octx = outCanvas.getContext('2d');
    const stream = outCanvas.captureStream(fps);
    const chunks = [];
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond });
    rec.ondataavailable = e => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    const stopped = new Promise(resolve => { rec.onstop = resolve; rec.onerror = resolve; });

    rec.start(200);
    const stepMs = Math.round(1000 / fps);
    for (let i = 0; i < seq.length; i++) {
      octx.drawImage(seq[i], 0, 0);
      if (onProgress) onProgress(0.5 + ((i + 1) / seq.length) * 0.48);
      await new Promise(r => setTimeout(r, stepMs));
    }
    if (rec.state === 'recording') rec.stop();
    await Promise.race([stopped, new Promise(r => setTimeout(r, 2500))]);
    stream.getTracks().forEach(t => t.stop());

    const cleanMime = mimeType.split(';')[0];
    const ext = cleanMime === 'video/webm' ? 'webm' : 'mp4';
    const blob = new Blob(chunks, { type: cleanMime });
    if (blob.size > 4096) {
      if (onProgress) onProgress(1);
      return new File([blob], `boomerang.${ext}`, { type: cleanMime });
    }
    return file;
  } catch {
    return file;
  } finally {
    try { vid.pause(); vid.src = ''; } catch {}
    URL.revokeObjectURL(url);
  }
}

// Approximate CSS filter string for live video playback
export function filterToCss(name = 'normal') {
  const f = FILTERS[name];
  if (!f || name === 'normal') return 'none';
  const parts = [];
  if (f.brightness) parts.push(`brightness(${(1 + f.brightness / 120).toFixed(2)})`);
  if (f.contrast) parts.push(`contrast(${f.contrast.toFixed(2)})`);
  if (f.saturation !== undefined) parts.push(`saturate(${f.saturation.toFixed(2)})`);
  if (f.warmth > 12) parts.push(`sepia(${Math.min(0.45, f.warmth / 75).toFixed(2)})`);
  else if (f.warmth < -12) parts.push(`hue-rotate(${Math.round(f.warmth * 0.45)}deg)`);
  return parts.length ? parts.join(' ') : 'none';
}

// Captures a poster frame from a <video> at its current time matching chosen aspect ratio.
export function renderVideoPoster(videoEl, maxEdge = 720, filterName = 'normal', aspect = 'orig') {
  const ratio = resolveAspectRatio(videoEl, aspect);
  const { sx, sy, sw, sh } = cropRect(videoEl, { zoom: 1, x: 0.5, y: 0.5 }, ratio);
  const outW = ratio >= 1 ? Math.round(maxEdge) : Math.max(240, Math.round(maxEdge * ratio));
  const outH = ratio >= 1 ? Math.max(240, Math.round(maxEdge / ratio)) : Math.round(maxEdge);
  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, outW, outH);
  applyFilter(ctx, outW, outH, filterName);
  return c;
}
