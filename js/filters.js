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

// Crops to a square, resizes, rotates/straightens, applies filter + edits + optional print frame.
export function cropRect(source, crop = {}) {
  const { zoom = 1, x = 0.5, y = 0.5 } = crop;
  const sw = source.width || source.videoWidth, sh = source.height || source.videoHeight;
  const s = Math.min(sw, sh) / zoom;
  const sx = Math.min(Math.max(x * sw - s / 2, 0), sw - s);
  const sy = Math.min(Math.max(y * sh - s / 2, 0), sh - s);
  return { sx, sy, s };
}

export function renderSquare(source, size, filterName = 'normal', crop = {}, edits = null) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const e = edits || defaultEdits();
  const { sx, sy, s } = cropRect(source, crop);
  ctx.imageSmoothingQuality = 'high';

  const rotDeg = ((e.rotate || 0) + (e.straighten || 0)) * Math.PI / 180;
  const strRad = Math.abs((e.straighten || 0) * Math.PI / 180);
  // Scale slightly when straightening so corners never show blank gaps
  const coverScale = Math.cos(strRad) + Math.sin(strRad);

  if (e.frame) {
    const pad = Math.round(size * 0.042);
    const inner = size - pad * 2;
    ctx.fillStyle = '#fffaf2';
    ctx.fillRect(0, 0, size, size);

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad, pad, inner, inner);
    ctx.clip();
    ctx.translate(size / 2, size / 2);
    if (rotDeg) ctx.rotate(rotDeg);
    if (coverScale > 1.001) ctx.scale(coverScale, coverScale);
    ctx.drawImage(source, sx, sy, s, s, -inner / 2, -inner / 2, inner, inner);
    ctx.restore();

    applyFilter(ctx, size, size, filterName, { ...e, frame: false });

    // Re-stamp crisp cream print border on top so filter/vignette doesn't muddy the frame
    ctx.fillStyle = '#fffaf2';
    ctx.fillRect(0, 0, size, pad);
    ctx.fillRect(0, size - pad, size, pad);
    ctx.fillRect(0, 0, pad, size);
    ctx.fillRect(size - pad, 0, pad, size);
    ctx.strokeStyle = 'rgba(59, 42, 31, 0.14)';
    ctx.lineWidth = Math.max(1, Math.round(size * 0.002));
    ctx.strokeRect(pad - 0.5, pad - 0.5, inner + 1, inner + 1);
    return c;
  }

  ctx.save();
  ctx.translate(size / 2, size / 2);
  if (rotDeg) ctx.rotate(rotDeg);
  if (coverScale > 1.001) ctx.scale(coverScale, coverScale);
  ctx.drawImage(source, sx, sy, s, s, -size / 2, -size / 2, size, size);
  ctx.restore();

  applyFilter(ctx, size, size, filterName, e);
  return c;
}

export function canvasToBlob(canvas, quality = 0.88) {
  return new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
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

// Captures a square JPEG poster frame from a <video> at its current time.
export function renderVideoPoster(videoEl, size = 720, filterName = 'normal') {
  const vw = videoEl.videoWidth || 640, vh = videoEl.videoHeight || 640;
  const s = Math.min(vw, vh);
  const sx = (vw - s) / 2, sy = (vh - s) / 2;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(videoEl, sx, sy, s, s, 0, 0, size, size);
  applyFilter(ctx, size, size, filterName);
  return c;
}
