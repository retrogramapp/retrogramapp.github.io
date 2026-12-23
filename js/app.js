import { api, DEMO } from './api.js?v=9';
import { APP_NAME, TAGLINE } from './config.js?v=9';
import {
  FILTERS, defaultEdits, loadImage, renderSquare, canvasToBlob, cropRect,
  filterToCss, renderVideoPoster,
} from './filters.js?v=9';

// ---------------------------------------------------------------
// Native iOS IPA Bridge (Haptics + Native Share Sheet) + Helpers
// ---------------------------------------------------------------
const nativeBridge = () => window.webkit?.messageHandlers?.retrogram || null;
function haptic(style = 'light') {
  try { nativeBridge()?.postMessage({ type: 'haptic', style }); } catch {}
}
async function shareLink(title, url) {
  haptic('light');
  const nb = nativeBridge();
  if (nb) {
    try { nb.postMessage({ type: 'share', title, url }); return; } catch {}
  }
  if (navigator.share) {
    try { await navigator.share({ title, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Link copied!'); }
  catch { toast(url); }
}

const $view = document.getElementById('view');
const $modal = document.getElementById('modal-root');
const $ = (sel, root = document) => root.querySelector(sel);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const safeWebsite = url => {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const full = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(full);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { href: parsed.href, label: parsed.host + (parsed.pathname !== '/' ? parsed.pathname : '') };
  } catch { return null; }
};

const DEFAULT_AVATAR = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#d5cbc0"/>' +
  '<circle cx="20" cy="15" r="7" fill="#fffaf3"/><path d="M6 38c1-8 7-12 14-12s13 4 14 12z" fill="#fffaf3"/></svg>');

const avatar = (u, size = 32) =>
  `<img class="avatar" width="${size}" height="${size}" src="${esc(u?.avatar_url || DEFAULT_AVATAR)}" alt="">`;

const userLink = u => `<a class="uname" href="#/u/${esc(u.username)}">${esc(u.username)}</a>`;

function timeAgo(iso) {
  const s = Math.max(1, (Date.now() - new Date(iso)) / 1000);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / 604800)}w`;
}

// Escapes text, turns @mentions into profile links and #hashtags into hashtag page links.
function richText(text) {
  return esc(text)
    .replace(/@([a-z0-9_.]{3,30})/gi, (_, u) => `<a href="#/u/${u.toLowerCase()}">@${u}</a>`)
    .replace(/(^|\s)#([a-z0-9_]{1,40})/gi, (_, sp, tag) => `${sp}<a class="tag" href="#/tag/${encodeURIComponent(tag.toLowerCase())}">#${tag}</a>`);
}

const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const compactNum = n => n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K` : n.toLocaleString();
const spinner = () => '<div class="spinner" aria-label="Loading"></div>';
const feedSkeleton = () => [1, 2].map(() => `
  <div class="skel-card">
    <div class="skel-head"><div class="skel circle"></div><div class="skel line"></div></div>
    <div class="skel square"></div>
  </div>`).join('');
const gridSkeleton = () => `<div class="skel-grid">${'<div class="skel"></div>'.repeat(9)}</div>`;
const errorBox = msg => `<div class="empty"><h3>Something went wrong</h3><p>${esc(msg)}</p></div>`;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2500);
}

const ICON = {
  heart: `<svg viewBox="0 0 24 24"><path class="ic-main" d="M12 21.3s-7.7-4.7-9.8-9.5C.6 8.1 2.8 3.7 7 3.7c2.3 0 3.8 1.2 5 3 1.2-1.8 2.7-3 5-3 4.2 0 6.4 4.4 4.8 8.1-2.1 4.8-9.8 9.5-9.8 9.5z"/><path class="ic-gloss" d="M4.3 9.2C4.6 6.9 6 5.6 7.6 5.6c1.8 0 3 1.2 4.4 3.1 1.4-1.9 2.6-3.1 4.4-3.1 1.6 0 3 1.3 3.3 3.6-2.6-1-12.8-1-15.4 0z"/></svg>`,
  heartPlain: '<svg viewBox="0 0 24 24"><path d="M12 21.3s-7.7-4.7-9.8-9.5C.6 8.1 2.8 3.7 7 3.7c2.3 0 3.8 1.2 5 3 1.2-1.8 2.7-3 5-3 4.2 0 6.4 4.4 4.8 8.1-2.1 4.8-9.8 9.5-9.8 9.5z"/></svg>',
  comment: `<svg viewBox="0 0 24 24"><path class="ic-main" d="M12 3C6.2 3 1.8 6.6 1.8 11.1c0 2.5 1.4 4.7 3.6 6.2L4.3 21.4l4.6-2.5c1 .2 2 .3 3.1.3 5.8 0 10.2-3.6 10.2-8.1S17.8 3 12 3z"/><path class="ic-gloss" d="M4.2 10.4C4.9 7.3 8 5.2 12 5.2s7.1 2.1 7.8 5.2c-3.2-1.3-12.4-1.3-15.6 0z"/></svg>`,
  send: `<svg viewBox="0 0 24 24"><path class="ic-main" d="M21.4 3.2 2.4 10.4c-.7.3-.7 1.2 0 1.5l6.8 2.6 2.6 6.8c.3.7 1.2.7 1.5 0l8.8-17.1c.3-.7-.1-1.3-.7-1z"/><path class="ic-gloss" d="M4.6 10.9 19.6 5.2 11 13.8z"/></svg>`,
  bookmark: `<svg viewBox="0 0 24 24"><path class="ic-main" d="M5.5 3h13a1.5 1.5 0 0 1 1.5 1.5v17.2l-8-4.7-8 4.7V4.5A1.5 1.5 0 0 1 5.5 3z"/><path class="ic-gloss" d="M7 4.8h10v4.8c-3.3-1-6.7-1-10 0z"/></svg>`,
  dots: `<svg viewBox="0 0 24 24"><circle class="ic-main" cx="5" cy="12" r="2.4"/><circle class="ic-main" cx="12" cy="12" r="2.4"/><circle class="ic-main" cx="19" cy="12" r="2.4"/></svg>`,
  camera: '<svg viewBox="0 0 24 24"><path class="ic-main" fill-rule="evenodd" d="M8.6 4.3h6.8l1.6 2.6H20a2.1 2.1 0 0 1 2.1 2.1v10.2a2.1 2.1 0 0 1-2.1 2.1H4a2.1 2.1 0 0 1-2.1-2.1V9a2.1 2.1 0 0 1 2.1-2.1h3zM12 8.1a5.4 5.4 0 1 0 0 10.8 5.4 5.4 0 0 0 0-10.8zM17.3 8.6h2.6v1.7h-2.6z"/><circle class="ic-main" cx="12" cy="13.5" r="3.7"/><path class="ic-gloss" d="M3.6 9.2A1.4 1.4 0 0 1 5 7.8h14a1.4 1.4 0 0 1 1.4 1.4v2.2c-4.9-1.3-12-1.3-16.8 0z"/><ellipse cx="10.7" cy="12.2" rx="1.3" ry=".85" fill="#fff" opacity=".6"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 0-7 7c0 5.3 7 13 7 13s7-7.7 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><path d="M17 10h-1V7a4 4 0 0 0-8 0v3H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2zm-7-3a2 2 0 1 1 4 0v3h-4V7z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M6 4.5v15l13-7.5z"/></svg>',
  volOn: '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 4V5L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>',
  volOff: '<svg viewBox="0 0 24 24"><path d="M16.5 12A4.5 4.5 0 0 0 14 8v2.2l2.4 2.4c.1-.2.1-.4.1-.6zM19 12c0 .9-.2 1.8-.5 2.6l1.5 1.5A9 9 0 0 0 14 3.2v2.1c2.9.9 5 3.5 5 6.7zM4.3 3 3 4.3 7.7 9H3v6h4l5 4v-6.7l4.3 4.3c-.7.5-1.5.9-2.3 1.2v2.1c1.4-.3 2.6-.9 3.7-1.8l2 2 1.3-1.3-9-9L4.3 3zM12 5 9.9 7.1 12 9.2V5z"/></svg>',
  personTag: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20c.8-4.5 4-6.5 8-6.5s7.2 2 8 6.5z"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><path d="M3 3h5v5H3zm6.5 0h5v5h-5zM16 3h5v5h-5zM3 9.5h5v5H3zm6.5 0h5v5h-5zm6.5 0h5v5h-5zM3 16h5v5H3zm6.5 0h5v5h-5zm6.5 0h5v5h-5z"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M3 5h18v3H3zm0 5.5h18v3H3zM3 16h18v3H3z"/></svg>',
  tagged: '<svg viewBox="0 0 24 24"><path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm8 3.5a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2zm0 6.4c-2.6 0-5 1.3-5.4 3.1h10.8c-.4-1.8-2.8-3.1-5.4-3.1z"/></svg>',
  saved: '<svg viewBox="0 0 24 24"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.2L5 21V4a1 1 0 0 1 1-1z"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M11 2h2v3h-2zm0 17h2v3h-2zM2 11h3v2H2zm17 0h3v2h-3zM4.9 6.3 6.3 4.9 8.5 7 7 8.5zm10.6 10.6L17 15.5l2.1 2.1-1.4 1.4zM17 8.5 15.5 7l2.1-2.1 1.4 1.4zM7 15.5 8.5 17l-2.1 2.1-1.4-1.4z"/></svg>',
  drop: '<svg viewBox="0 0 24 24"><path d="M12 2.5C8 8 5.5 11.4 5.5 14.5a6.5 6.5 0 0 0 13 0C18.5 11.4 16 8 12 2.5z"/></svg>',
  rotate: '<svg viewBox="0 0 24 24"><path d="M7.5 8.5H3V4l1.8 1.8A8 8 0 1 1 4.2 14h2.1a6 6 0 1 0 1.4-6.1l1.8 1.8z"/></svg>',
  frame: '<svg viewBox="0 0 24 24"><path d="M3 3h18v18H3V3zm3 3v12h12V6H6z"/></svg>',
  sliders: '<svg viewBox="0 0 24 24"><path d="M4 7h16v2H4zm0 8h16v2H4z"/><circle cx="9" cy="8" r="2.5"/><circle cx="15" cy="16" r="2.5"/></svg>',
  videoCam: '<svg viewBox="0 0 24 24"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h10A1.5 1.5 0 0 1 16 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 3 17.5v-11zM17 10l4.5-3v10L17 14v-4z"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.6-3.7 2.2-.8-1.3L11.5 11.7V6.5H13v6.1z"/></svg>',
  bubble: '<svg viewBox="0 0 24 24"><path d="M12 3C6.5 3 2 6.6 2 11c0 2.4 1.3 4.5 3.4 6L4.3 21l4.4-2.3c1 .2 2.1.3 3.3.3 5.5 0 10-3.6 10-8s-4.5-8-10-8z"/></svg>',
};

// ---------------------------------------------------------------
// Light / Dark mode + iOS theme-color sync
// ---------------------------------------------------------------
const THEME_KEY = 'retrogram-theme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const themePref = () => { try { return localStorage.getItem(THEME_KEY) || 'auto'; } catch { return 'auto'; } };

function applyTheme() {
  const pref = themePref();
  const dark = pref === 'dark' || (pref === 'auto' && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const tc = $('#theme-color-meta');
  if (tc) tc.setAttribute('content', dark ? '#3b2a1f' : '#a07155');
}

function setTheme(pref) {
  try { localStorage.setItem(THEME_KEY, pref); } catch {}
  applyTheme();
}
darkQuery.addEventListener('change', () => { if (themePref() === 'auto') applyTheme(); });

// ---------------------------------------------------------------
// Modals & iOS-style Action Sheets
// ---------------------------------------------------------------
function closeModal() {
  $modal.hidden = true;
  $modal.className = 'modal-root';
  $modal.innerHTML = '';
}
$modal.addEventListener('click', e => { if (e.target === $modal) closeModal(); });

function openSheet(title, items) {
  $modal.className = 'modal-root';
  $modal.innerHTML = `
    <div class="sheet">
      <div class="sheet-group">
        ${title ? `<div class="sheet-title">${esc(title)}</div>` : ''}
        ${items.map((it, i) => `<button type="button" class="sheet-item ${it.danger ? 'danger' : ''}" data-idx="${i}">${esc(it.label)}</button>`).join('')}
      </div>
      <div class="sheet-group">
        <button type="button" class="sheet-item" data-cancel="1">Cancel</button>
      </div>
    </div>`;
  $modal.hidden = false;
  $modal.querySelectorAll('.sheet-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = btn.dataset.idx;
      closeModal();
      if (idx !== undefined && items[+idx]?.onClick) items[+idx].onClick();
    });
  });
}

function openModalCard(html) {
  $modal.className = 'modal-root centered';
  $modal.innerHTML = `<div class="modal-card">${html}</div>`;
  $modal.hidden = false;
  return $('.modal-card', $modal);
}

// Styled Retrogram confirmation sheet (replaces ugly Safari confirm() dialogs)
function openConfirm({ title, confirmLabel = 'Confirm', danger = true }) {
  return new Promise(resolve => {
    $modal.className = 'modal-root';
    $modal.innerHTML = `
      <div class="sheet">
        <div class="sheet-group">
          ${title ? `<div class="sheet-title">${esc(title)}</div>` : ''}
          <button type="button" class="sheet-item ${danger ? 'danger' : ''}" id="cf-ok">${esc(confirmLabel)}</button>
        </div>
        <div class="sheet-group">
          <button type="button" class="sheet-item" id="cf-no">Cancel</button>
        </div>
      </div>`;
    $modal.hidden = false;
    const finish = val => { closeModal(); resolve(val); };
    $('#cf-ok', $modal).addEventListener('click', () => finish(true));
    $('#cf-no', $modal).addEventListener('click', () => finish(false));
    $modal.addEventListener('click', e => { if (e.target === $modal) resolve(false); }, { once: true });
  });
}

function openLightbox(src) {
  const el = document.createElement('div');
  el.className = 'lightbox';
  el.innerHTML = `<button class="lightbox-close" aria-label="Close">×</button><img src="${esc(src)}" alt="">`;
  const rm = () => el.remove();
  el.addEventListener('click', e => { if (e.target === el || e.target.closest('.lightbox-close')) rm(); });
  document.body.appendChild(el);
}

// Shared drag + two-finger pinch-to-zoom binder for any square crop canvas
function bindPanPinch(wrap, getSource, crop, onUpdate, onEnd, isBlocked = () => false) {
  const ptrs = new Map();
  let lastDist = 0, startZoom = 1, drag = null;
  const dist = () => {
    const [a, b] = [...ptrs.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  wrap.addEventListener('pointerdown', e => {
    if (isBlocked(e)) return;
    const src = getSource();
    if (!src) return;
    wrap.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) {
      drag = { x: e.clientX, y: e.clientY };
      wrap.classList.add('dragging');
    } else if (ptrs.size === 2) {
      drag = null;
      lastDist = dist();
      startZoom = crop.zoom;
    }
  });
  wrap.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const src = getSource();
    if (!src) return;
    if (ptrs.size === 2 && lastDist > 0) {
      const factor = dist() / lastDist;
      crop.zoom = Math.max(1, Math.min(3, startZoom * factor));
      const r = cropRect(src, crop);
      crop.x = (r.sx + r.s / 2) / src.width;
      crop.y = (r.sy + r.s / 2) / src.height;
      onUpdate();
      return;
    }
    if (drag && ptrs.size === 1) {
      const { s } = cropRect(src, crop);
      const scale = s / wrap.clientWidth;
      crop.x -= ((e.clientX - drag.x) * scale) / src.width;
      crop.y -= ((e.clientY - drag.y) * scale) / src.height;
      const r = cropRect(src, crop);
      crop.x = (r.sx + r.s / 2) / src.width;
      crop.y = (r.sy + r.s / 2) / src.height;
      drag = { x: e.clientX, y: e.clientY };
      onUpdate();
    }
  });
  const end = e => {
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) lastDist = 0;
    if (ptrs.size === 0) {
      if (drag || startZoom) { drag = null; wrap.classList.remove('dragging'); onEnd?.(); }
    }
  };
  wrap.addEventListener('pointerup', end);
  wrap.addEventListener('pointercancel', end);
}

// Interactive circular Avatar Cropper modal (drag + pinch + zoom slider!)
async function openAvatarCropper(file, onConfirm) {
  let src;
  try { src = await loadImage(file); } catch (e) { return toast(e.message); }
  const crop = { zoom: 1, x: 0.5, y: 0.5 };
  const card = openModalCard(`
    <h3>Move and Scale</h3>
    <p class="modal-sub">Drag or pinch to frame your profile photo</p>
    <div class="crop-circle-wrap" id="av-wrap">
      <canvas id="av-cv" width="400" height="400"></canvas>
      <div class="crop-circle-mask"></div>
      <div class="crop-circle-ring"></div>
    </div>
    <div class="zoom-row" style="border-radius:6px;margin-bottom:12px">
      <span>Zoom</span>
      <input type="range" id="av-zoom" min="1" max="3" step="0.01" value="1">
    </div>
    <div class="row" style="padding:0">
      <button type="button" class="btn" id="av-cancel">Cancel</button>
      <button type="button" class="btn primary" id="av-use">Use Photo</button>
    </div>`);
  const cv = $('#av-cv', card);
  const draw = () => {
    const c = renderSquare(src, 400, 'normal', crop);
    cv.getContext('2d').drawImage(c, 0, 0);
    $('#av-zoom', card).value = crop.zoom;
  };
  draw();
  bindPanPinch($('#av-wrap', card), () => src, crop, draw);
  $('#av-zoom', card).addEventListener('input', e => { crop.zoom = +e.target.value; draw(); });
  $('#av-cancel', card).addEventListener('click', closeModal);
  $('#av-use', card).addEventListener('click', async () => {
    const out = renderSquare(src, 400, 'normal', crop);
    const blob = await canvasToBlob(out, 0.9);
    const previewUrl = out.toDataURL('image/jpeg', 0.9);
    closeModal();
    haptic('success');
    onConfirm(blob, previewUrl);
  });
}

// DM Photo Preview + Crop + Caption modal before sending!
async function openDmPhotoPreview(file, peerName, onSend) {
  let src;
  try { src = await loadImage(file); } catch (e) { return toast(e.message); }
  const crop = { zoom: 1, x: 0.5, y: 0.5 };
  const card = openModalCard(`
    <h3>Send photo to @${esc(peerName)}</h3>
    <div class="crop-circle-wrap" id="dmp-wrap" style="width:270px;height:270px">
      <canvas id="dmp-cv" width="480" height="480"></canvas>
    </div>
    <div class="zoom-row" style="border-radius:6px;margin-bottom:10px">
      <span>Zoom</span>
      <input type="range" id="dmp-zoom" min="1" max="3" step="0.01" value="1">
    </div>
    <input type="text" id="dmp-cap" maxlength="500" placeholder="Add a message (optional)…" style="width:100%;padding:8px 11px;font-size:16px;border:1px solid var(--input-border);border-radius:6px;background:var(--input-bg);color:var(--text);margin-bottom:12px">
    <div class="row" style="padding:0">
      <button type="button" class="btn" id="dmp-cancel">Cancel</button>
      <button type="button" class="btn primary" id="dmp-send">Send Photo</button>
    </div>`);
  const cv = $('#dmp-cv', card);
  const draw = () => {
    const c = renderSquare(src, 480, 'normal', crop);
    cv.getContext('2d').drawImage(c, 0, 0);
    $('#dmp-zoom', card).value = crop.zoom;
  };
  draw();
  bindPanPinch($('#dmp-wrap', card), () => src, crop, draw);
  $('#dmp-zoom', card).addEventListener('input', e => { crop.zoom = +e.target.value; draw(); });
  $('#dmp-cancel', card).addEventListener('click', closeModal);
  $('#dmp-send', card).addEventListener('click', async e => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Sending…';
    const blob = await canvasToBlob(renderSquare(src, 900, 'normal', crop), 0.88);
    const caption = $('#dmp-cap', card).value.trim();
    closeModal();
    onSend(blob, caption);
  });
}

// Live @mention & #hashtag autocomplete popup attached to any input/textarea
function attachAutocomplete(inputEl, containerEl) {
  let box = null, timer = 0;
  const close = () => { if (box) { box.remove(); box = null; } };
  inputEl.addEventListener('input', () => {
    clearTimeout(timer);
    const pos = inputEl.selectionStart || inputEl.value.length;
    const before = inputEl.value.slice(0, pos);
    const m = before.match(/(^|\s)([@#])([a-z0-9_.]{1,24})$/i);
    if (!m) return close();
    const sigil = m[2], q = m[3];
    timer = setTimeout(async () => {
      try {
        const items = sigil === '@'
          ? (await api.searchUsers(q)).slice(0, 5).map(u => ({
              label: '@' + u.username, sub: u.full_name || '', value: '@' + u.username + ' ', av: u,
            }))
          : (await api.searchHashtags(q)).slice(0, 5).map(h => ({
              label: '#' + h.tag, sub: plural(h.count, 'post'), value: '#' + h.tag + ' ',
            }));
        if (!items.length) return close();
        if (!box) { box = document.createElement('div'); box.className = 'ac-box'; containerEl.appendChild(box); }
        box.innerHTML = items.map((it, i) => `
          <button type="button" class="ac-item" data-i="${i}">
            ${it.av ? avatar(it.av, 24) : ''}<b>${esc(it.label)}</b><small>${esc(it.sub)}</small>
          </button>`).join('');
        box.onclick = ev => {
          const b = ev.target.closest('[data-i]');
          if (!b) return;
          const pick = items[+b.dataset.i];
          const startIdx = before.length - (sigil.length + q.length);
          inputEl.value = inputEl.value.slice(0, startIdx) + pick.value + inputEl.value.slice(pos);
          close();
          inputEl.focus();
        };
      } catch { close(); }
    }, 180);
  });
  inputEl.addEventListener('blur', () => setTimeout(close, 180));
}

function openLegalModal() {
  const card = openModalCard(`
    <h3>Terms & Privacy</h3>
    <div class="legal-body">
      <h4>Community Guidelines</h4>
      <p>Retrogram is for sharing your own photos and short videos with friends. You must be at least 13 years old to create an account. Do not post spam, harassment, illegal content, or content you do not have rights to share.</p>
      <h4>Privacy</h4>
      <p>Public accounts are visible to all Retrogram users. Switching to a Private Account limits your posts to approved followers. Direct messages are visible only to you and the recipient. You can delete your posts, remove comments, or block users at any time.</p>
      <h4>Reporting</h4>
      <p>Use the menu (•••) on any post or profile to report abuse or block an account.</p>
    </div>
    <div style="margin-top:14px"><button class="btn primary wide" id="legal-close">Got it</button></div>`);
  $('#legal-close', card).addEventListener('click', closeModal);
}

function openReportModal(targetType, targetId, label = '') {
  const reasons = ['Spam or misleading', 'Harassment or bullying', 'Inappropriate content', 'Impersonation', 'Other'];
  const card = openModalCard(`
    <h3>Report ${esc(label || targetType)}</h3>
    <form class="form" id="report-form">
      <label>Reason
        <select id="rep-reason" style="font:inherit;padding:8px;border-radius:5px;border:1px solid var(--input-border);background:var(--input-bg);color:var(--text)">
          ${reasons.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}
        </select>
      </label>
      <label>Details (optional)<textarea id="rep-details" maxlength="500" rows="3" placeholder="Tell us what happened…"></textarea></label>
      <div class="row" style="padding:0">
        <button type="button" class="btn" id="rep-cancel">Cancel</button>
        <button type="submit" class="btn danger">Submit Report</button>
      </div>
    </form>`);
  $('#rep-cancel', card).addEventListener('click', closeModal);
  $('#report-form', card).addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api.submitReport({
        targetType, targetId,
        reason: $('#rep-reason', card).value,
        details: $('#rep-details', card).value,
      });
      closeModal();
      toast('Report submitted — thank you');
    } catch (err) { toast(err.message); }
  });
}

async function openShareDirectModal(post) {
  const card = openModalCard(`
    <h3>Send via Direct</h3>
    <div class="search" style="margin:0 -16px"><input id="dm-find" type="search" placeholder="Search people…" autocomplete="off"></div>
    <div class="modal-list" id="dm-pick-list">${spinner()}</div>
    <input id="dm-note" type="text" maxlength="300" placeholder="Add a message (optional)…" style="width:100%;padding:8px 10px;border:1px solid var(--input-border);border-radius:6px;background:var(--input-bg);color:var(--text);margin-top:8px">
    <div style="margin-top:10px"><button class="btn wide" id="dm-cancel">Cancel</button></div>`);
  $('#dm-cancel', card).addEventListener('click', closeModal);

  const listEl = $('#dm-pick-list', card);
  const me = api.currentUser();
  const renderList = users => {
    const filtered = users.filter(u => u.id !== me.id);
    listEl.innerHTML = filtered.length
      ? filtered.map(u => `<button type="button" class="user-row" style="width:100%;background:none;border:0;text-align:left" data-uid="${esc(u.id)}">
          ${avatar(u, 36)}<span style="flex:1;min-width:0"><b>${esc(u.username)}</b><small>${esc(u.full_name || '')}</small></span>
          <span class="btn sm primary">Send</span></button>`).join('')
      : '<div class="empty small"><p>No people found.</p></div>';
  };

  try {
    const [following, suggested] = await Promise.all([api.getFollowing(me.id), api.getSuggestedUsers(10)]);
    const seen = new Set();
    const combined = [...following, ...suggested].filter(u => !seen.has(u.id) && seen.add(u.id));
    renderList(combined);
  } catch { renderList([]); }

  let timer;
  $('#dm-find', card).addEventListener('input', e => {
    clearTimeout(timer);
    const q = e.target.value.trim();
    timer = setTimeout(async () => {
      if (!q) return;
      renderList(await api.searchUsers(q));
    }, 200);
  });

  listEl.addEventListener('click', async e => {
    const row = e.target.closest('[data-uid]');
    if (!row) return;
    const recipientId = row.dataset.uid;
    try {
      await api.sendDirectMessage({
        recipientId,
        body: $('#dm-note', card).value.trim(),
        sharedPostId: post.id,
      });
      closeModal();
      toast('Sent via Direct!');
    } catch (err) { toast(err.message); }
  });
}

function openTagEditorModal(post, articleEl) {
  let tags = [...(post.tags || [])];
  const card = openModalCard(`
    <h3>Tag People</h3>
    <p class="modal-sub">Tap anywhere on the photo to tag someone, or tap × to remove.</p>
    <div class="tag-editor-wrap" id="te-wrap">
      <img src="${esc(post.image_url)}" alt="">
      <div class="tag-layer" id="te-layer"></div>
    </div>
    <button type="button" class="btn primary wide" id="te-done">Done</button>`);

  const layer = $('#te-layer', card);
  const drawTags = () => {
    layer.innerHTML = tags.map((tg, i) => `
      <span class="tag-pin" style="left:${(tg.x * 100).toFixed(1)}%;top:${(tg.y * 100).toFixed(1)}%">
        @${esc(tg.user.username)}<button type="button" class="tag-x" data-rm="${i}">×</button>
      </span>`).join('');
  };
  drawTags();

  $('#te-wrap', card).addEventListener('click', async e => {
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      const idx = +rm.dataset.rm;
      const target = tags[idx];
      try {
        await api.removePostTag(post.id, target.user.id);
        tags.splice(idx, 1);
        post.tags = tags;
        drawTags();
        toast(`Removed @${target.user.username}`);
      } catch (err) { toast(err.message); }
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0.08, Math.min(0.88, (e.clientY - rect.top) / rect.height));
    openPickUserModal('Tag someone at this spot', async u => {
      try {
        await api.addPostTag(post.id, u.id, x, y);
        tags = tags.filter(t => t.user.id !== u.id);
        tags.push({ id: u.id, x, y, user: u });
        post.tags = tags;
        haptic('light');
        toast(`Tagged @${u.username}`);
        openTagEditorModal(post, articleEl);
      } catch (err) { toast(err.message); }
    });
  });

  $('#te-done', card).addEventListener('click', () => {
    closeModal();
    if (articleEl) {
      const isFull = location.hash === `#/p/${post.id}`;
      articleEl.outerHTML = postCard(post, { full: isFull });
    }
  });
}

function openEditPostModal(post, articleEl) {
  const card = openModalCard(`
    <h3>Edit Post</h3>
    <form class="form" id="edit-post-form">
      <label>Location<input id="ep-loc" type="text" maxlength="80" value="${esc(post.location || '')}" placeholder="Add location (e.g. Tampa, FL)"></label>
      <label>Caption<textarea id="ep-cap" maxlength="2200" rows="4">${esc(post.caption || '')}</textarea></label>
      <div class="row" style="padding:0">
        <button type="button" class="btn" id="ep-cancel">Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>`);
  $('#ep-cancel', card).addEventListener('click', closeModal);
  $('#edit-post-form', card).addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const updated = await api.updatePost(post.id, {
        caption: $('#ep-cap', card).value.trim(),
        location: $('#ep-loc', card).value.trim(),
      });
      postCache.set(updated.id, updated);
      closeModal();
      haptic('success');
      toast('Post updated');
      if (articleEl) {
        const isFull = location.hash === `#/p/${updated.id}`;
        articleEl.outerHTML = postCard(updated, { full: isFull });
      }
    } catch (err) { toast(err.message); }
  });
}

function openPickUserModal(title, onPick) {
  const card = openModalCard(`
    <h3>${esc(title)}</h3>
    <div class="search" style="margin:0 -16px"><input id="pu-find" type="search" placeholder="Search by username or name…" autocomplete="off"></div>
    <div class="modal-list" id="pu-list">${spinner()}</div>
    <div style="margin-top:10px"><button class="btn wide" id="pu-cancel">Cancel</button></div>`);
  $('#pu-cancel', card).addEventListener('click', closeModal);
  const listEl = $('#pu-list', card);
  const me = api.currentUser();
  let currentUsers = [];
  const draw = users => {
    currentUsers = users.filter(u => u.id !== me.id);
    listEl.innerHTML = currentUsers.length
      ? currentUsers.map((u, i) => `<button type="button" class="user-row" style="width:100%;background:none;border:0;text-align:left" data-i="${i}">
          ${avatar(u, 36)}<span><b>${esc(u.username)}</b><small>${esc(u.full_name || '')}</small></span></button>`).join('')
      : '<div class="empty small"><p>No matches.</p></div>';
  };
  Promise.all([api.getFollowing(me.id), api.getSuggestedUsers(10)]).then(([f, s]) => {
    const seen = new Set();
    draw([...f, ...s].filter(u => !seen.has(u.id) && seen.add(u.id)));
  }).catch(() => draw([]));

  let t;
  $('#pu-find', card).addEventListener('input', e => {
    clearTimeout(t);
    const q = e.target.value.trim();
    t = setTimeout(async () => { if (q) draw(await api.searchUsers(q)); }, 200);
  });
  listEl.addEventListener('click', e => {
    const row = e.target.closest('[data-i]');
    if (!row) return;
    const u = currentUsers[+row.dataset.i];
    closeModal();
    if (u) onPick(u);
  });
}

// ---------------------------------------------------------------
// Router & Top Bar Chrome
// ---------------------------------------------------------------
let current = 0;
let routedAs = null;
let lastPath = null;
let routeCleanup = null;
const scrollMemory = new Map();
const postCache = new Map();
let topActionHandler = null;

function setCleanup(fn) {
  if (routeCleanup) { try { routeCleanup(); } catch {} }
  routeCleanup = fn;
}

function paint(token, html) {
  if (token !== current) return false;
  $view.innerHTML = html;
  $view.classList.remove('enter'); void $view.offsetWidth; $view.classList.add('enter');
  return true;
}

const go = path => {
  if (location.hash === '#' + path) route();
  else location.hash = path;
};

function setTopAction(label, onClick) {
  const btn = $('#top-action');
  if (!label) { btn.hidden = true; topActionHandler = null; return; }
  btn.textContent = label;
  btn.hidden = false;
  topActionHandler = onClick;
}

const routes = [
  [/^\/$/, viewFeed],
  [/^\/explore$/, viewExplore],
  [/^\/activity$/, viewActivity],
  [/^\/requests$/, viewFollowRequests],
  [/^\/direct$/, viewDirectInbox],
  [/^\/direct\/([^/]+)$/, viewDirectThread],
  [/^\/new$/, viewNew],
  [/^\/edit$/, viewEdit],
  [/^\/tag\/([^/]+)$/, viewHashtag],
  [/^\/loc\/([^/]+)$/, viewLocation],
  [/^\/u\/([^/]+)$/, viewProfile],
  [/^\/u\/([^/]+)\/(followers|following)$/, viewFollowList],
  [/^\/p\/([^/]+)\/likes$/, viewPostLikes],
  [/^\/p\/([^/]+)$/, viewPost],
  [/^\/login$/, viewLogin],
  [/^\/signup$/, viewSignup],
];

async function route() {
  if (lastPath) scrollMemory.set(lastPath, window.scrollY);
  setCleanup(null);
  document.body.classList.remove('dm-screen');
  document.documentElement.style.removeProperty('--vvh');
  document.documentElement.style.removeProperty('--kb-safe-bottom');
  closeModal();
  setTopAction(null);
  let path = location.hash.slice(1) || '/';
  if (!path.startsWith('/')) path = '/';
  lastPath = path;
  const me = api.currentUser();
  routedAs = me?.id || null;
  const isAuthPage = path === '/login' || path === '/signup';
  if (!me && !isAuthPage) return go('/login');
  if (me && isAuthPage) return go('/');

  document.body.classList.toggle('auth-page', isAuthPage);
  updateChrome(path, me);

  const token = ++current;
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (!m) continue;
    const savedY = scrollMemory.get(path) || 0;
    window.scrollTo(0, 0);
    try {
      await fn(token, ...m.slice(1).map(decodeURIComponent));
      if (token === current && savedY > 0 && (path === '/' || path === '/explore')) {
        requestAnimationFrame(() => window.scrollTo(0, savedY));
      }
    } catch (e) {
      console.error(e);
      paint(token, errorBox(e.message || String(e)));
    }
    return;
  }
  paint(token, '<div class="empty"><h3>Page not found</h3><p><a href="#/">Go home</a></p></div>');
}

const TITLES = [
  [/^\/explore$/, 'Explore'],
  [/^\/new$/, 'Share'],
  [/^\/activity$/, 'Activity'],
  [/^\/requests$/, 'Follow Requests'],
  [/^\/direct$/, 'Direct'],
  [/^\/direct\//, 'Message'],
  [/^\/edit$/, 'Edit Profile'],
  [/^\/p\/[^/]+\/likes$/, 'Likes'],
  [/^\/p\//, 'Post'],
  [/^\/tag\/([^/]+)$/, m => '#' + decodeURIComponent(m[1])],
  [/^\/loc\/([^/]+)$/, m => decodeURIComponent(m[1])],
  [/^\/u\/[^/]+\/followers$/, 'Followers'],
  [/^\/u\/[^/]+\/following$/, 'Following'],
  [/^\/u\/([^/]+)$/, m => decodeURIComponent(m[1])],
];

function updateChrome(path, me) {
  const roots = ['/', '/explore', '/new', '/activity'];
  const isMyProfile = me && path === `/u/${me.username}`;
  $('#back-btn').hidden = roots.includes(path) || isMyProfile;
  $('#top-direct').hidden = path !== '/';

  let title = null;
  for (const [re, t] of TITLES) {
    const m = path.match(re);
    if (m) { title = typeof t === 'function' ? t(m) : t; break; }
  }
  $('#top-logo').hidden = !!title;
  $('#top-title').hidden = !title;
  $('#top-title').textContent = title || '';

  document.querySelectorAll('.tabbar a').forEach(a => a.classList.remove('active'));
  if (!me) return;
  $('#tab-profile').href = `#/u/${me.username}`;
  const active = path === '/' ? '#tab-home' : path === '/explore' ? '#tab-explore'
    : path === '/new' ? '#tab-new' : path === '/activity' || path === '/requests' ? '#tab-activity'
    : isMyProfile || path === '/edit' ? '#tab-profile' : null;
  if (active) $(active).classList.add('active');
  if (path === '/') { checkActivity(); checkDirectBadge(); }
}

const seenKey = () => `retrogram-activity-seen-${api.currentUser()?.id}`;
let pillShownFor = '';
async function checkActivity() {
  try {
    const [items, reqs] = await Promise.all([api.getActivity(), api.getFollowRequests()]);
    const seen = localStorage.getItem(seenKey()) || '';
    const fresh = items.filter(i => i.created_at > seen);
    const hasNew = reqs.length > 0 || fresh.length > 0;
    $('#activity-dot').hidden = !hasNew;
    const pill = $('#activity-pill');
    const latestTs = fresh[0]?.created_at || (reqs.length ? `req:${reqs.length}` : '');
    if (hasNew && latestTs && latestTs !== pillShownFor && location.hash === '#/') {
      pillShownFor = latestTs;
      const likes = fresh.filter(i => i.type === 'like').length;
      const comments = fresh.filter(i => i.type === 'comment').length;
      const people = fresh.filter(i => i.type === 'follow' || i.type === 'tag').length + reqs.length;
      const parts = [];
      if (likes) parts.push(`♥ ${likes}`);
      if (comments) parts.push(`💬 ${comments}`);
      if (people) parts.push(`👤 ${people}`);
      if (parts.length && pill) {
        pill.textContent = parts.join('  ');
        pill.hidden = false;
        clearTimeout(checkActivity._pt);
        checkActivity._pt = setTimeout(() => { pill.hidden = true; }, 4500);
      }
    }
  } catch {}
}

async function checkDirectBadge() {
  try {
    const n = await api.getDirectUnreadCount();
    const b = $('#direct-badge');
    b.hidden = !n;
    b.textContent = n > 9 ? '9+' : String(n);
  } catch {}
}

// ---------------------------------------------------------------
// Post Card & Interactions
// ---------------------------------------------------------------
function likeLine(n) {
  return n === 0
    ? '<span class="muted">Be the first to like this</span>'
    : `${ICON.heart} ${plural(n, 'like')}`;
}

function postCard(p, { full = false } = {}) {
  postCache.set(p.id, p);
  const isVideo = p.media_type === 'video' && p.video_url;
  const tags = p.tags || [];
  const locHtml = p.location
    ? `<a class="post-loc" href="#/loc/${encodeURIComponent(p.location)}">${ICON.pin}${esc(p.location)}</a>` : '';
  const mediaHtml = isVideo
    ? `<video src="${esc(p.video_url)}" poster="${esc(p.image_url)}" playsinline loop muted preload="metadata" style="filter:${esc(filterToCss(p.filter))}"></video>
       <div class="vid-badge">${ICON.videoCam}<span>${p.duration_sec ? Math.round(p.duration_sec) + 's' : '15s'}</span></div>
       <div class="vid-play-overlay"><span>${ICON.play}</span></div>
       <button class="vid-mute" data-action="mute" aria-label="Toggle sound">${ICON.volOff}</button>`
    : `<img src="${esc(p.image_url)}" alt="${esc(p.caption || 'Photo')}" loading="lazy">`;

  const tagsHtml = tags.length ? `
    <button class="tag-toggle" data-action="toggle-tags" aria-label="Show tagged people">${ICON.personTag}</button>
    <div class="tag-layer">${tags.map(t =>
      `<a class="tag-pin" href="#/u/${esc(t.user.username)}" style="left:${(t.x * 100).toFixed(1)}%;top:${(t.y * 100).toFixed(1)}%">@${esc(t.user.username)}</a>`
    ).join('')}</div>` : '';

  const inlineComments = !full && (p.recent_comments?.length > 0)
    ? `<div class="inline-comments">${p.recent_comments.map(c =>
        `<p>${userLink(c.user)} ${richText(c.body)}</p>`).join('')}</div>`
    : '';
  const showViewAll = !full && p.comment_count > (p.recent_comments?.length || 0);

  return `
  <article class="post" data-id="${esc(p.id)}">
    <header class="post-head">
      <div class="post-user">
        <a href="#/u/${esc(p.user.username)}">${avatar(p.user, 32)}</a>
        <div class="post-user-meta">
          <a href="#/u/${esc(p.user.username)}"><b>${esc(p.user.username)}</b></a>
          ${locHtml}
        </div>
      </div>
      <span class="ago">${ICON.clock}${timeAgo(p.created_at)}</span>
    </header>
    <div class="post-img" data-action="tap">
      ${mediaHtml}
      ${tagsHtml}
      <div class="burst">${ICON.heartPlain}</div>
    </div>
    <div class="post-actions">
      <button class="act like ${p.liked_by_me ? 'on' : ''}" data-action="like" aria-label="Like">${ICON.heart}</button>
      <a class="act" href="#/p/${esc(p.id)}" data-action="comment" aria-label="Comment">${ICON.comment}</a>
      <button class="act" data-action="share-dm" aria-label="Send via Direct">${ICON.send}</button>
      <button class="act save ${p.bookmarked_by_me ? 'on' : ''}" data-action="save" aria-label="Save">${ICON.bookmark}</button>
      <button class="act right" data-action="post-menu" aria-label="More options">${ICON.dots}</button>
    </div>
    <div class="post-meta">
      <button class="likes" data-action="show-likes">${likeLine(p.like_count)}</button>
      ${p.caption ? `<p class="caption">${userLink(p.user)} ${richText(p.caption)}</p>` : ''}
      ${showViewAll ? `<a class="view-comments" href="#/p/${esc(p.id)}">${ICON.bubble} view all ${plural(p.comment_count, 'comment')}</a>` : ''}
      ${inlineComments}
    </div>
  </article>`;
}

async function toggleLike(article, forceOn = false) {
  const id = article.dataset.id;
  const p = postCache.get(id);
  if (!p) return;
  if (forceOn && p.liked_by_me) return;
  const on = !p.liked_by_me;
  haptic(forceOn ? 'medium' : 'light');
  p.liked_by_me = on;
  p.like_count += on ? 1 : -1;
  $('.like', article).classList.toggle('on', on);
  $('.likes', article).innerHTML = likeLine(p.like_count);
  try {
    await (on ? api.like(id) : api.unlike(id));
  } catch (e) {
    p.liked_by_me = !on;
    p.like_count += on ? -1 : 1;
    $('.like', article).classList.toggle('on', !on);
    $('.likes', article).innerHTML = likeLine(p.like_count);
    toast(e.message);
  }
}

async function toggleBookmark(article) {
  const id = article.dataset.id;
  const p = postCache.get(id);
  if (!p) return;
  const on = !p.bookmarked_by_me;
  haptic('light');
  p.bookmarked_by_me = on;
  $('.save', article).classList.toggle('on', on);
  try {
    await (on ? api.bookmark(id) : api.unbookmark(id));
    toast(on ? 'Saved to your profile' : 'Removed from saved');
  } catch (e) {
    p.bookmarked_by_me = !on;
    $('.save', article).classList.toggle('on', !on);
    toast(e.message);
  }
}

// Single-tap plays video / toggles photo tags; double-tap likes!
let lastTap = { el: null, t: 0, timer: 0 };
$view.addEventListener('pointerup', e => {
  if (e.target.closest('button, a')) return;
  const wrap = e.target.closest('[data-action="tap"]');
  if (!wrap) return;
  const now = Date.now();
  if (lastTap.el === wrap && now - lastTap.t < 310) {
    clearTimeout(lastTap.timer);
    const burst = $('.burst', wrap);
    burst.classList.remove('go'); void burst.offsetWidth; burst.classList.add('go');
    toggleLike(wrap.closest('.post'), true);
    lastTap = { el: null, t: 0, timer: 0 };
  } else {
    clearTimeout(lastTap.timer);
    const singleTimer = setTimeout(() => {
      const vid = $('video', wrap);
      if (vid) {
        const ov = $('.vid-play-overlay', wrap);
        if (vid.paused) { vid.play().catch(() => {}); ov?.classList.add('playing'); }
        else { vid.pause(); ov?.classList.remove('playing'); }
      } else if ($('.tag-layer', wrap)) {
        wrap.classList.toggle('show-tags');
      }
    }, 240);
    lastTap = { el: wrap, t: now, timer: singleTimer };
  }
});

$view.addEventListener('click', async e => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const article = btn.closest('.post');

  if (action === 'like') toggleLike(article);
  if (action === 'save') toggleBookmark(article);
  if (action === 'toggle-tags') btn.closest('.post-img').classList.toggle('show-tags');

  if (action === 'mute') {
    const vid = $('video', article);
    if (!vid) return;
    vid.muted = !vid.muted;
    btn.innerHTML = vid.muted ? ICON.volOff : ICON.volOn;
    if (vid.paused) { vid.play().catch(() => {}); $('.vid-play-overlay', article)?.classList.add('playing'); }
  }

  if (action === 'show-likes') {
    const p = postCache.get(article.dataset.id);
    if (p && p.like_count > 0) go(`/p/${p.id}/likes`);
  }

  if (action === 'share-dm') {
    const p = postCache.get(article.dataset.id);
    if (p) openShareDirectModal(p);
  }

  if (action === 'comment' && location.hash === `#/p/${article.dataset.id}`) {
    e.preventDefault();
    $('#comment-input')?.focus();
  }

  if (action === 'post-menu') {
    const p = postCache.get(article.dataset.id);
    if (!p) return;
    const me = api.currentUser();
    const mine = me && p.user.id === me.id;
    const link = `${location.origin}${location.pathname}#/p/${p.id}`;
    const items = [];
    if (mine) {
      items.push({ label: 'Edit Caption & Location', onClick: () => openEditPostModal(p, article) });
      if (p.media_type !== 'video') {
        items.push({ label: 'Manage People Tags', onClick: () => openTagEditorModal(p, article) });
      }
    } else if (me && (p.tags || []).some(tg => tg.user.id === me.id)) {
      items.push({
        label: 'Remove Me from Photo',
        onClick: async () => {
          try {
            await api.removePostTag(p.id, me.id);
            p.tags = (p.tags || []).filter(tg => tg.user.id !== me.id);
            article.outerHTML = postCard(p, { full: location.hash === `#/p/${p.id}` });
            toast('Tag removed');
          } catch (err) { toast(err.message); }
        },
      });
    }
    items.push({ label: 'Send via Direct', onClick: () => openShareDirectModal(p) });
    if (p.media_type !== 'video') {
      items.push({ label: 'View Full Size', onClick: () => openLightbox(p.image_url) });
    }
    items.push({ label: p.bookmarked_by_me ? 'Remove from Saved' : 'Save Post', onClick: () => toggleBookmark(article) });
    items.push({ label: 'Share / Copy Link', onClick: () => shareLink(`${p.user.username} on ${APP_NAME}`, link) });
    if (mine) {
      items.push({
        label: 'Delete Post', danger: true,
        onClick: async () => {
          if (!(await openConfirm({ title: 'Delete this post? This can’t be undone.', confirmLabel: 'Delete Post' }))) return;
          try {
            await api.deletePost(p.id);
            haptic('success');
            toast('Post deleted');
            if (location.hash === `#/p/${p.id}`) go(`/u/${me.username}`);
            else article.remove();
          } catch (err) { toast(err.message); }
        },
      });
    } else {
      items.push({ label: 'Report Post', danger: true, onClick: () => openReportModal('post', p.id, 'this post') });
      items.push({
        label: `Block @${p.user.username}`, danger: true,
        onClick: async () => {
          if (!(await openConfirm({ title: `Block @${p.user.username}? You won’t see each other’s posts.`, confirmLabel: `Block @${p.user.username}` }))) return;
          try { await api.blockUser(p.user.id); toast(`Blocked @${p.user.username}`); route(); }
          catch (err) { toast(err.message); }
        },
      });
    }
    openSheet(`Post by @${p.user.username}`, items);
  }

  if (action === 'like-comment') {
    const li = btn.closest('li');
    const cid = li.dataset.id;
    const on = !btn.classList.contains('on');
    let cnt = +(btn.dataset.count || 0) + (on ? 1 : -1);
    btn.classList.toggle('on', on);
    btn.dataset.count = String(cnt);
    btn.innerHTML = `${ICON.heartPlain}${cnt > 0 ? `<span>${cnt}</span>` : ''}`;
    haptic('light');
    try { await (on ? api.likeComment(cid) : api.unlikeComment(cid)); }
    catch (err) { toast(err.message); }
  }

  if (action === 'delete-comment') {
    const li = btn.closest('li');
    if (!(await openConfirm({ title: 'Delete this comment?', confirmLabel: 'Delete' }))) return;
    try { await api.deleteComment(li.dataset.id); li.remove(); toast('Comment deleted'); }
    catch (err) { toast(err.message); }
  }

  if (action === 'reply-comment') {
    const inp = $('#comment-input');
    if (inp) {
      inp.value = `@${btn.dataset.user} ${inp.value}`;
      inp.focus();
    }
  }

  if (action === 'report-comment') {
    const li = btn.closest('li');
    openReportModal('comment', li.dataset.id, 'this comment');
  }
});

// ---------------------------------------------------------------
// Shared UI Fragments
// ---------------------------------------------------------------
const grid = posts => `<div class="grid">${posts.map(p =>
  `<a href="#/p/${esc(p.id)}">
    <img src="${esc(p.image_url)}" alt="" loading="lazy">
    ${p.media_type === 'video' ? `<span class="grid-vid">${ICON.play}</span>` : ''}
  </a>`).join('')}</div>`;

const userRow = (u, { showFollow = false, removeBtn = false } = {}) => {
  const me = api.currentUser();
  const isMe = me && me.id === u.id;
  const followHtml = showFollow && !isMe
    ? `<button class="btn sm ${u.is_following ? 'green' : 'blue'}" data-follow-uid="${esc(u.id)}" data-following="${u.is_following ? '1' : '0'}">${u.is_following ? '✓ Following' : '+ Follow'}</button>`
    : '';
  const remHtml = removeBtn && !isMe
    ? `<button class="btn sm" data-remove-follower="${esc(u.id)}">Remove</button>` : '';
  return `<div class="user-row">
    <a class="user-row-main" href="#/u/${esc(u.username)}">
      ${avatar(u, 40)}
      <span style="min-width:0"><b>${esc(u.username)}</b><small>${esc(u.full_name || '')}</small></span>
    </a>
    ${followHtml}${remHtml}
  </div>`;
};

function wireInlineFollows(root) {
  root.addEventListener('click', async e => {
    const fb = e.target.closest('[data-follow-uid]');
    if (fb) {
      fb.disabled = true;
      const uid = fb.dataset.followUid;
      const was = fb.dataset.following === '1';
      try {
        if (was) {
          await api.unfollow(uid);
          fb.dataset.following = '0';
          fb.className = 'btn sm blue';
          fb.textContent = '+ Follow';
        } else {
          const res = await api.follow(uid);
          if (res.status === 'requested') {
            fb.dataset.following = '1';
            fb.className = 'btn sm';
            fb.textContent = 'Requested';
          } else {
            fb.dataset.following = '1';
            fb.className = 'btn sm green';
            fb.textContent = '✓ Following';
          }
        }
      } catch (err) { toast(err.message); }
      fb.disabled = false;
    }
    const rb = e.target.closest('[data-remove-follower]');
    if (rb) {
      if (!(await openConfirm({ title: 'Remove this follower?', confirmLabel: 'Remove' }))) return;
      try {
        await api.removeFollower(rb.dataset.removeFollower);
        rb.closest('.user-row').remove();
        toast('Follower removed');
      } catch (err) { toast(err.message); }
    }
  });
}

// ---------------------------------------------------------------
// Screens: Feed (with Pull-to-Refresh + Load More)
// ---------------------------------------------------------------
async function viewFeed(t) {
  paint(t, feedSkeleton());
  const PAGE = 12;
  let posts = await api.getFeed({ limit: PAGE });
  let hasMore = posts.length === PAGE;

  const renderFeed = () => {
    if (!paint(t, `
      <button class="new-posts-pill" id="new-posts-pill" hidden>↑ New posts</button>
      <div class="ptr-bar" id="ptr-bar"><div class="mini-spin"></div><span>Refreshing feed…</span></div>
      <div id="feed-list">
        ${posts.length ? posts.map(p => postCard(p)).join('') : `
          <div class="empty">
            <div class="empty-icon">${ICON.camera}</div>
            <h3>Welcome to ${esc(APP_NAME)}</h3>
            <p>Follow people to see their photos and videos here, or share your own.</p>
            <p><a class="btn" href="#/explore">Find people</a> <a class="btn primary" href="#/new">Share a photo</a></p>
          </div>`}
      </div>
      ${hasMore ? '<div class="load-more-wrap"><button class="btn" id="load-more">Load older posts</button></div>' : ''}
    `)) return;

    $('#new-posts-pill')?.addEventListener('click', () => {
      haptic('light');
      scrollMemory.set('/', 0);
      route();
    });

    // Pull-to-refresh touch gesture at top of page
    let startY = 0;
    const onTouchStart = e => { if (window.scrollY <= 2) startY = e.touches[0].clientY; else startY = 0; };
    const onTouchEnd = async e => {
      if (!startY) return;
      const dy = (e.changedTouches[0]?.clientY || 0) - startY;
      startY = 0;
      if (dy > 75 && window.scrollY <= 2) {
        $('#ptr-bar')?.classList.add('active');
        try {
          posts = await api.getFeed({ limit: PAGE });
          hasMore = posts.length === PAGE;
          checkActivity(); checkDirectBadge();
          renderFeed();
          toast('Feed refreshed');
        } catch (err) { toast(err.message); $('#ptr-bar')?.classList.remove('active'); }
      }
    };
    const fl = $('#feed-list');
    fl?.addEventListener('touchstart', onTouchStart, { passive: true });
    fl?.addEventListener('touchend', onTouchEnd, { passive: true });

    $('#load-more')?.addEventListener('click', async e => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Loading…';
      try {
        const last = posts[posts.length - 1];
        const more = await api.getFeed({ before: last?.created_at, limit: PAGE });
        if (more.length) {
          posts.push(...more);
          $('#feed-list').insertAdjacentHTML('beforeend', more.map(p => postCard(p)).join(''));
        }
        hasMore = more.length === PAGE;
        if (!hasMore) btn.parentElement.remove();
        else { btn.disabled = false; btn.textContent = 'Load older posts'; }
      } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = 'Load older posts'; }
    });
  };
  renderFeed();

  // Check gently every 30s if friends shared newer posts while on Home
  const feedPoll = setInterval(async () => {
    if (t !== current || document.hidden || !posts.length) return;
    try {
      const latest = await api.getFeed({ limit: 1 });
      if (latest[0] && latest[0].id !== posts[0].id && latest[0].created_at > posts[0].created_at) {
        const pill = $('#new-posts-pill');
        if (pill) pill.hidden = false;
      }
    } catch {}
  }, 30000);
  setCleanup(() => clearInterval(feedPoll));
}

// ---------------------------------------------------------------
// Post Detail & Likes List
// ---------------------------------------------------------------
async function viewPost(t, id) {
  paint(t, spinner());
  const p = await api.getPost(id);
  if (!p) return paint(t, '<div class="empty"><h3>This post isn’t available</h3><p>It may have been deleted or belongs to a private account.</p></div>');
  const comments = await api.getComments(id);
  const me = api.currentUser();
  if (!paint(t, `
    ${postCard(p, { full: true })}
    <section class="comments">
      <ul id="comment-list">${comments.map(c => commentItem(c, me, p)).join('')}</ul>
      <div class="comment-dock">
        <div id="comment-ac" style="padding:0 12px"></div>
        <form id="comment-form" class="comment-form">
          ${avatar(me, 28)}
          <input id="comment-input" maxlength="500" placeholder="Add a comment…" autocomplete="off" enterkeyhint="send" autocapitalize="sentences" autocorrect="on">
          <button class="link-btn" type="submit">Post</button>
        </form>
      </div>
    </section>`)) return;

  attachAutocomplete($('#comment-input'), $('#comment-ac'));

  $('#comment-form').addEventListener('submit', async e => {
    e.preventDefault();
    const input = $('#comment-input');
    const body = input.value.trim();
    if (!body) return;
    input.disabled = true;
    try {
      const c = await api.addComment(id, body);
      $('#comment-list').insertAdjacentHTML('beforeend', commentItem(c, me, p));
      input.value = '';
      p.comment_count++;
    } catch (err) { toast(err.message); }
    input.disabled = false;
    input.focus();
  });
}

function commentItem(c, me, post) {
  const canDelete = me && (c.user.id === me.id || post.user.id === me.id);
  const isMine = me && c.user.id === me.id;
  const lc = c.like_count || 0;
  return `<li data-id="${esc(c.id)}">
    <a href="#/u/${esc(c.user.username)}">${avatar(c.user, 28)}</a>
    <div style="flex:1;min-width:0">
      <p>${userLink(c.user)} ${richText(c.body)}</p>
      <div class="comment-sub">
        <span>${timeAgo(c.created_at)}</span>
        <button type="button" data-action="reply-comment" data-user="${esc(c.user.username)}">Reply</button>
        ${!isMine ? '<button type="button" data-action="report-comment">Report</button>' : ''}
      </div>
    </div>
    <button class="comment-like ${c.liked_by_me ? 'on' : ''}" data-action="like-comment" data-count="${lc}" aria-label="Like comment">
      ${ICON.heartPlain}${lc > 0 ? `<span>${lc}</span>` : ''}
    </button>
    ${canDelete ? '<button class="x" data-action="delete-comment" aria-label="Delete comment">×</button>' : ''}
  </li>`;
}

async function viewPostLikes(t, id) {
  paint(t, spinner());
  const users = await api.getPostLikes(id);
  if (!paint(t, `<h2 class="page-title">${plural(users.length, 'Like')}</h2>
    <div class="list" id="likes-list">${users.length
      ? users.map(u => userRow(u, { showFollow: true })).join('')
      : '<div class="empty small"><p>No likes yet.</p></div>'}</div>`)) return;
  wireInlineFollows($('#likes-list'));
}

// ---------------------------------------------------------------
// Hashtag & Location Pages
// ---------------------------------------------------------------
async function viewHashtag(t, tag) {
  paint(t, spinner());
  const clean = tag.toLowerCase().replace(/^#/, '');
  let { posts, count } = await api.getHashtagPosts(clean, { limit: 30 });
  if (!paint(t, `
    <div class="topic-head">
      <div class="topic-badge">#</div>
      <div><h2>#${esc(clean)}</h2><p>${plural(count, 'post')}</p></div>
    </div>
    <div id="topic-grid">${posts.length ? grid(posts) : '<div class="empty small"><p>No posts with this hashtag yet.</p></div>'}</div>`)) return;
}

async function viewLocation(t, loc) {
  paint(t, spinner());
  let { posts, count } = await api.getLocationPosts(loc, { limit: 30 });
  if (!paint(t, `
    <div class="topic-head">
      <div class="topic-badge">${ICON.pin}</div>
      <div><h2>${esc(loc)}</h2><p>${plural(count, 'post')}</p></div>
    </div>
    <div id="topic-grid">${posts.length ? grid(posts) : '<div class="empty small"><p>No posts at this location yet.</p></div>'}</div>`)) return;
}

// ---------------------------------------------------------------
// Profile (Grid | Feed | Tagged | Saved + Private Accounts + Direct)
// ---------------------------------------------------------------
async function viewProfile(t, username) {
  paint(t, spinner());
  const prof = await api.getProfile(username);
  if (!prof) return paint(t, '<div class="empty"><h3>User not found</h3><p>That account doesn’t exist.</p></div>');
  const me = api.currentUser();
  const mine = me.id === prof.id;
  const web = safeWebsite(prof.website);

  if (mine) {
    setTopAction('Settings', () => go('/edit'));
  } else {
    setTopAction('•••', () => {
      openSheet(`@${prof.username}`, [
        { label: 'Send Direct Message', onClick: () => go(`/direct/${prof.id}`) },
        {
          label: 'Share Profile',
          onClick: () => shareLink(`@${prof.username} on ${APP_NAME}`, `${location.origin}${location.pathname}#/u/${prof.username}`),
        },
        { label: 'Report Account', danger: true, onClick: () => openReportModal('user', prof.id, `@${prof.username}`) },
        {
          label: prof.is_blocked ? `Unblock @${prof.username}` : `Block @${prof.username}`,
          danger: !prof.is_blocked,
          onClick: async () => {
            try {
              if (prof.is_blocked) { await api.unblockUser(prof.id); toast(`Unblocked @${prof.username}`); }
              else {
                if (!(await openConfirm({ title: `Block @${prof.username}?`, confirmLabel: `Block @${prof.username}` }))) return;
                await api.blockUser(prof.id); toast(`Blocked @${prof.username}`);
              }
              route();
            } catch (err) { toast(err.message); }
          },
        },
      ]);
    });
  }

  const followLabel = prof.is_following ? '✓ Following' : prof.is_requested ? 'Requested' : '+ Follow';
  const followCls = prof.is_following ? 'green' : prof.is_requested ? '' : 'blue';
  const btns = mine
    ? `<div class="profile-btns"><a class="btn" href="#/edit">Edit Your Profile</a></div>`
    : prof.is_blocked
      ? `<div class="profile-btns"><button id="unblock-btn" class="btn">Unblock</button></div>`
      : `<div class="profile-btns">
           <button id="follow-btn" class="btn ${followCls}">${followLabel}</button>
           <a class="btn" href="#/direct/${esc(prof.id)}">Message</a>
         </div>`;

  if (!paint(t, `
    <section class="profile-head">
      <span id="prof-avatar-tap">${avatar(prof, 84)}</span>
      <div class="profile-right">
        <div class="stats">
          <div><b>${compactNum(prof.post_count)}</b><span>posts</span></div>
          ${prof.can_view_posts
            ? `<a href="#/u/${esc(prof.username)}/followers"><b id="follower-count">${compactNum(prof.follower_count)}</b><span>followers</span></a>
               <a href="#/u/${esc(prof.username)}/following"><b>${compactNum(prof.following_count)}</b><span>following</span></a>`
            : `<div><b id="follower-count">${compactNum(prof.follower_count)}</b><span>followers</span></div>
               <div><b>${compactNum(prof.following_count)}</b><span>following</span></div>`}
        </div>
        ${btns}
      </div>
    </section>
    <section class="profile-bio">
      <div class="bio-name">
        <b>${esc(prof.full_name || prof.username)}</b>
        ${prof.is_private ? `<span class="lock-pill">Private</span>` : ''}
      </div>
      ${prof.bio ? `<p>${richText(prof.bio)}</p>` : ''}
      ${web ? `<a class="profile-website" href="${esc(web.href)}" target="_blank" rel="noopener noreferrer">${esc(web.label)}</a>` : ''}
    </section>
    ${prof.can_view_posts ? `
      <div class="view-tabs" id="prof-tabs">
        <button type="button" data-tab="grid" class="on">${ICON.grid}<span>Grid</span></button>
        <button type="button" data-tab="feed">${ICON.list}<span>Feed</span></button>
        <button type="button" data-tab="places">${ICON.pin}<span>Places</span></button>
        <button type="button" data-tab="tagged">${ICON.tagged}<span>Tagged</span></button>
        ${mine ? `<button type="button" data-tab="saved">${ICON.saved}<span>Saved</span></button>` : ''}
      </div>
      <div id="prof-content">${gridSkeleton()}</div>
    ` : `
      <div class="private-box">
        ${ICON.lock}
        <h3>${prof.is_blocked ? 'You blocked this account' : 'This Account is Private'}</h3>
        <p>${prof.is_blocked ? 'Unblock to see their photos and videos.' : 'Follow this account to see their photos and videos.'}</p>
      </div>
    `}`)) return;

  $('#prof-avatar-tap')?.addEventListener('click', () => {
    if (prof.avatar_url) openLightbox(prof.avatar_url);
  });

  $('#unblock-btn')?.addEventListener('click', async () => {
    await api.unblockUser(prof.id); toast(`Unblocked @${prof.username}`); route();
  });

  const fb = $('#follow-btn');
  if (fb) fb.addEventListener('click', async () => {
    fb.disabled = true;
    try {
      if (prof.is_following || prof.is_requested) {
        const wasFollowing = prof.is_following;
        await api.unfollow(prof.id);
        prof.is_following = false; prof.is_requested = false;
        if (wasFollowing) prof.follower_count = Math.max(0, prof.follower_count - 1);
      } else {
        const res = await api.follow(prof.id);
        if (res.status === 'requested') {
          prof.is_requested = true;
          toast('Follow request sent');
        } else {
          prof.is_following = true;
          prof.follower_count++;
        }
      }
      fb.className = `btn ${prof.is_following ? 'green' : prof.is_requested ? '' : 'blue'}`;
      fb.textContent = prof.is_following ? '✓ Following' : prof.is_requested ? 'Requested' : '+ Follow';
      $('#follower-count').textContent = prof.follower_count;
    } catch (e) { toast(e.message); }
    fb.disabled = false;
  });

  if (!prof.can_view_posts) return;

  const content = $('#prof-content');
  let activeTab = 'grid';
  const loadTab = async tab => {
    activeTab = tab;
    document.querySelectorAll('#prof-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    content.innerHTML = spinner();
    try {
      if (tab === 'grid') {
        const posts = await api.getUserPosts(prof.id, { full: false, limit: 60 });
        if (activeTab !== tab || t !== current) return;
        content.innerHTML = posts.length ? grid(posts)
          : `<div class="empty small">${mine ? `<p>Share your first photo or 15s video.</p><p><a class="btn primary" href="#/new">Share now</a></p>` : '<p>No posts yet.</p>'}</div>`;
      } else if (tab === 'feed') {
        const posts = await api.getUserPosts(prof.id, { full: true, limit: 30 });
        if (activeTab !== tab || t !== current) return;
        content.innerHTML = posts.length ? posts.map(p => postCard(p)).join('') : '<div class="empty small"><p>No posts yet.</p></div>';
      } else if (tab === 'places') {
        const places = await api.getUserPlaces(prof.id);
        if (activeTab !== tab || t !== current) return;
        content.innerHTML = places.length
          ? `<div class="list">${places.map(pl => `
              <a class="place-row" href="#/loc/${encodeURIComponent(pl.location)}">
                <img src="${esc(pl.thumb)}" alt="">
                <span><b>${esc(pl.location)}</b><small>${plural(pl.count, 'photo')}</small></span>
              </a>`).join('')}</div>`
          : '<div class="empty small"><p>No geotagged photos yet.</p></div>';
      } else if (tab === 'tagged') {
        const posts = await api.getTaggedPosts(prof.id);
        if (activeTab !== tab || t !== current) return;
        content.innerHTML = posts.length ? grid(posts) : '<div class="empty small"><p>No tagged photos yet.</p></div>';
      } else if (tab === 'saved') {
        const posts = await api.getSavedPosts();
        if (activeTab !== tab || t !== current) return;
        content.innerHTML = posts.length ? grid(posts) : '<div class="empty small"><p>Tap the bookmark icon on any post to save it here.</p></div>';
      }
    } catch (e) { content.innerHTML = errorBox(e.message); }
  };

  $('#prof-tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (b && b.dataset.tab !== activeTab) loadTab(b.dataset.tab);
  });
  loadTab('grid');
}

async function viewFollowList(t, username, which) {
  paint(t, spinner());
  const prof = await api.getProfile(username);
  if (!prof) return paint(t, '<div class="empty"><h3>User not found</h3></div>');
  const me = api.currentUser();
  const isMyFollowers = which === 'followers' && me.id === prof.id;
  const list = which === 'followers' ? await api.getFollowers(prof.id) : await api.getFollowing(prof.id);
  if (!paint(t, `<h2 class="page-title">${which === 'followers' ? 'Followers' : 'Following'}</h2>
    <div class="list" id="follow-list">${list.length
      ? list.map(u => userRow(u, { showFollow: !isMyFollowers, removeBtn: isMyFollowers })).join('')
      : `<div class="empty small"><p>${which === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}</p></div>`}</div>`)) return;
  wireInlineFollows($('#follow-list'));
}

// ---------------------------------------------------------------
// Activity: Classic 2014 Following | You + Follow Requests
// ---------------------------------------------------------------
async function viewActivity(t) {
  let tab = 'you';
  if (!paint(t, `
    <div class="sub-tabs">
      <div class="segmented" id="act-tabs">
        <button type="button" data-tab="following">Following</button>
        <button type="button" data-tab="you" aria-pressed="true">You</button>
      </div>
    </div>
    <div id="act-body">${spinner()}</div>`)) return;

  const body = $('#act-body');
  const loadTab = async which => {
    tab = which;
    document.querySelectorAll('#act-tabs button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === which)));
    body.innerHTML = spinner();
    if (which === 'you') {
      const [items, reqs] = await Promise.all([api.getActivity(), api.getFollowRequests()]);
      if (t !== current || tab !== 'you') return;
      try { localStorage.setItem(seenKey(), items[0]?.created_at || new Date().toISOString()); } catch {}
      $('#activity-dot').hidden = reqs.length === 0;
      const reqBanner = reqs.length ? `
        <a class="req-banner" href="#/requests">
          <span class="req-count">${reqs.length}</span>
          <span>Follow Requests</span>
          <span class="muted">Approve or ignore ›</span>
        </a>` : '';
      const row = i => {
        const who = userLink(i.user);
        const text = i.type === 'like' ? `${who} liked your post.`
          : i.type === 'comment' ? `${who} commented: ${richText(i.body)}`
          : i.type === 'tag' ? `${who} tagged you in a photo.`
          : `${who} started following you.`;
        const right = i.post
          ? `<a href="#/p/${esc(i.post.id)}"><img class="thumb" src="${esc(i.post.image_url)}" alt=""></a>`
          : '';
        return `<div class="activity-row">
          <a href="#/u/${esc(i.user.username)}">${avatar(i.user, 36)}</a>
          <p>${text} <span class="ago">${timeAgo(i.created_at)}</span></p>${right}</div>`;
      };
      body.innerHTML = `${reqBanner}<div class="list">${items.length ? items.map(row).join('')
        : '<div class="empty small"><p>When people like, comment, tag you, or follow you, it’ll appear here.</p></div>'}</div>`;
    } else {
      const items = await api.getFollowingActivity();
      if (t !== current || tab !== 'following') return;
      const row = i => {
        const who = userLink(i.user);
        const text = i.type === 'like' ? `${who} liked ${userLink(i.post.user)}’s post.`
          : i.type === 'comment' ? `${who} commented on ${userLink(i.post.user)}’s post: ${richText(i.body)}`
          : `${who} started following ${userLink(i.target)}.`;
        const right = i.post
          ? `<a href="#/p/${esc(i.post.id)}"><img class="thumb" src="${esc(i.post.image_url)}" alt=""></a>`
          : '';
        return `<div class="activity-row">
          <a href="#/u/${esc(i.user.username)}">${avatar(i.user, 36)}</a>
          <p>${text} <span class="ago">${timeAgo(i.created_at)}</span></p>${right}</div>`;
      };
      body.innerHTML = `<div class="list">${items.length ? items.map(row).join('')
        : '<div class="empty small"><p>Follow people to see what they like and who they follow here.</p></div>'}</div>`;
    }
  };

  $('#act-tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (b && b.dataset.tab !== tab) loadTab(b.dataset.tab);
  });
  loadTab('you');
}

async function viewFollowRequests(t) {
  paint(t, spinner());
  const reqs = await api.getFollowRequests();
  if (!paint(t, `<h2 class="page-title">Follow Requests</h2>
    <div class="list" id="req-list">${reqs.length ? reqs.map(r => `
      <div class="user-row" data-uid="${esc(r.user.id)}">
        <a class="user-row-main" href="#/u/${esc(r.user.username)}">
          ${avatar(r.user, 40)}<span><b>${esc(r.user.username)}</b><small>${esc(r.user.full_name || '')}</small></span>
        </a>
        <div class="req-actions">
          <button class="btn sm green" data-approve="${esc(r.user.id)}">Confirm</button>
          <button class="btn sm" data-decline="${esc(r.user.id)}">Delete</button>
        </div>
      </div>`).join('')
      : '<div class="empty small"><p>No pending follow requests.</p></div>'}</div>`)) return;

  $('#req-list').addEventListener('click', async e => {
    const app = e.target.closest('[data-approve]');
    const dec = e.target.closest('[data-decline]');
    if (app) {
      try { await api.approveFollowRequest(app.dataset.approve); app.closest('.user-row').remove(); toast('Approved!'); }
      catch (err) { toast(err.message); }
    } else if (dec) {
      try { await api.declineFollowRequest(dec.dataset.decline); dec.closest('.user-row').remove(); toast('Removed'); }
      catch (err) { toast(err.message); }
    }
  });
}

// ---------------------------------------------------------------
// Direct Messages (Retrogram Direct — Live Realtime + Native iOS Keyboard)
// ---------------------------------------------------------------
async function viewDirectInbox(t) {
  setTopAction('+ New', () => openPickUserModal('New Direct Message', u => go(`/direct/${u.id}`)));
  paint(t, spinner());

  const drawInbox = async () => {
    const inbox = await api.getDirectInbox();
    if (t !== current) return;
    checkDirectBadge();
    paint(t, `
      <h2 class="page-title">Direct Messages</h2>
      <div class="list">${inbox.length ? inbox.map(c => {
        const preview = c.last.body || (c.last.image_url ? '📷 Sent a photo' : '📎 Shared a post');
        return `<a class="dm-row ${c.unread ? 'unread' : ''}" href="#/direct/${esc(c.user.id)}">
          ${avatar(c.user, 44)}
          <div class="dm-row-body">
            <div class="dm-row-top"><b>${esc(c.user.username)}</b><span class="ago">${timeAgo(c.last.created_at)}</span></div>
            <div class="dm-preview">${esc(preview)}</div>
          </div>
          ${c.unread ? '<span class="dm-dot"></span>' : ''}
        </a>`;
      }).join('') : `
        <div class="empty">
          <h3>Retrogram Direct</h3>
          <p>Send private photos, posts, and messages directly to friends.</p>
          <p><button class="btn primary" id="start-dm">Send a message</button></p>
        </div>`}</div>`);
    $('#start-dm')?.addEventListener('click', () => openPickUserModal('New Direct Message', u => go(`/direct/${u.id}`)));
  };

  await drawInbox();
  if (t !== current) return;

  const unsub = api.subscribeDirect(() => { if (t === current) drawInbox().catch(() => {}); });
  const iv = setInterval(() => { if (t === current && !document.hidden) drawInbox().catch(() => {}); }, 6000);
  setCleanup(() => { unsub(); clearInterval(iv); });
}

async function viewDirectThread(t, otherUserId) {
  document.body.classList.add('dm-screen');
  paint(t, spinner());
  const data = await api.getDirectThread(otherUserId);
  if (t !== current) return;
  const { peer } = data;
  let messages = data.messages;
  if (!peer) {
    document.body.classList.remove('dm-screen');
    return paint(t, '<div class="empty"><h3>User not found</h3></div>');
  }
  $('#top-title').textContent = peer.username;
  setTopAction('Profile', () => go(`/u/${peer.username}`));
  checkDirectBadge();
  const me = api.currentUser();

  const renderMsg = m => {
    const mine = m.sender_id === me.id;
    const shared = m.shared_post ? `
      <a class="dm-shared" href="#/p/${esc(m.shared_post.id)}">
        <img src="${esc(m.shared_post.image_url)}" alt="">
        <span><b>@${esc(m.shared_post.user?.username || '')}</b> ${esc(m.shared_post.caption || 'View post')}</span>
      </a>` : '';
    const photo = m.image_url ? `<img class="dm-photo" data-zoom="${esc(m.image_url)}" src="${esc(m.image_url)}" alt="Photo">` : '';
    const heart = m.liked_by_recipient ? '<span class="dm-heart">♥</span>' : '';
    return `<div class="dm-bubble ${mine ? 'me' : 'them'} ${m.liked_by_recipient ? 'has-heart' : ''}" data-mid="${esc(m.id)}" data-mine="${mine ? '1' : '0'}">
      ${shared}${photo}
      ${m.body ? `<div class="dm-txt">${esc(m.body)}</div>` : ''}
      <div class="dm-time">${timeAgo(m.created_at)}</div>
      ${heart}
    </div>`;
  };

  let peerTyping = false;
  const renderSeen = list => {
    const last = list[list.length - 1];
    return (last && last.sender_id === me.id && last.read_at) ? '<div class="dm-seen">Seen</div>' : '';
  };

  const renderAllMsgs = list => (list.length
    ? list.map(renderMsg).join('') + renderSeen(list)
    : `<div class="empty small"><p>Say hi to <b>@${esc(peer.username)}</b>!</p></div>`)
    + (peerTyping ? `<div class="dm-typing">@${esc(peer.username)} is typing…</div>` : '');

  if (!paint(t, `
    <div class="dm-thread" id="dm-thread">
      <div class="dm-msgs" id="dm-msgs">${renderAllMsgs(messages)}</div>
      <form class="dm-compose" id="dm-form">
        <label class="dm-cam" aria-label="Send photo">${ICON.camera}<input type="file" id="dm-photo" accept="image/*" hidden></label>
        <input type="text" id="dm-input" maxlength="1000" placeholder="Message…" autocomplete="off"
               enterkeyhint="send" autocapitalize="sentences" autocorrect="on" spellcheck="true">
        <button class="btn sm primary dim" id="dm-send" type="submit">Send</button>
      </form>
    </div>`)) return;

  const msgsEl = $('#dm-msgs');
  const inp = $('#dm-input');
  const sendBtn = $('#dm-send');
  const scrollEnd = (smooth = false) => {
    if (!msgsEl) return;
    msgsEl.scrollTo({ top: msgsEl.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };
  scrollEnd();

  // Keep top bar rock-solid and composer riding smoothly right above the iPhone keyboard!
  const syncViewport = () => {
    const vv = window.visualViewport;
    if (!vv) return;
    document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    const kbOpen = window.innerHeight - vv.height > 110;
    document.documentElement.style.setProperty('--kb-safe-bottom', kbOpen ? '0px' : 'var(--safe-bottom)');
    if (vv.offsetTop > 0) window.scrollTo(0, 0);
    if (kbOpen) requestAnimationFrame(() => scrollEnd(false));
  };
  syncViewport();
  window.visualViewport?.addEventListener('resize', syncViewport);
  window.visualViewport?.addEventListener('scroll', syncViewport);

  // Prevent Send button tap from blurring the input and bouncing the iPhone keyboard closed!
  sendBtn.addEventListener('pointerdown', e => {
    if (document.activeElement === inp) e.preventDefault();
  });

  // Live sync helper (used by both Realtime push & fallback poll)
  let syncing = false;
  const syncThread = async () => {
    if (syncing || t !== current) return;
    syncing = true;
    try {
      const fresh = await api.getDirectThread(otherUserId);
      if (t !== current) return;
      const oldLastId = messages[messages.length - 1]?.id;
      const newLastId = fresh.messages[fresh.messages.length - 1]?.id;
      const oldSeen = !!messages[messages.length - 1]?.read_at;
      const newSeen = !!fresh.messages[fresh.messages.length - 1]?.read_at;
      const oldHearts = messages.map(x => x.liked_by_recipient ? 1 : 0).join('');
      const newHearts = fresh.messages.map(x => x.liked_by_recipient ? 1 : 0).join('');
      if (fresh.messages.length !== messages.length || oldLastId !== newLastId || oldSeen !== newSeen || oldHearts !== newHearts) {
        const nearBottom = (msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight) < 120;
        messages = fresh.messages;
        msgsEl.innerHTML = renderAllMsgs(messages);
        if (nearBottom || newLastId !== oldLastId) scrollEnd(true);
        checkDirectBadge();
      }
    } catch {}
    syncing = false;
  };

  // Live typing indicator via Supabase Realtime Broadcast (zero DB writes!)
  let typingHideTimer = 0;
  const typingHub = api.subscribeDirectTyping(otherUserId, () => {
    if (t !== current) return;
    if (!peerTyping) {
      peerTyping = true;
      msgsEl.innerHTML = renderAllMsgs(messages);
      scrollEnd(true);
    }
    clearTimeout(typingHideTimer);
    typingHideTimer = setTimeout(() => {
      if (t !== current) return;
      peerTyping = false;
      msgsEl.innerHTML = renderAllMsgs(messages);
    }, 3200);
  });
  const syncSendDim = () => sendBtn.classList.toggle('dim', !inp.value.trim());
  inp.addEventListener('input', () => {
    syncSendDim();
    if (inp.value.trim()) typingHub.sendTyping();
  });

  // Double-tap incoming bubble to heart, single-tap photo to Lightbox, tap bubble for Copy / Unsend
  let dmTap = { id: null, t: 0, timer: 0 };
  msgsEl.addEventListener('click', e => {
    const zoomImg = e.target.closest('img[data-zoom]');
    if (zoomImg) { e.preventDefault(); openLightbox(zoomImg.dataset.zoom); return; }
    if (e.target.closest('a')) return;
    const bub = e.target.closest('.dm-bubble');
    if (!bub) return;
    const mid = bub.dataset.mid;
    const msg = messages.find(x => x.id === mid);
    if (!msg) return;
    const isMine = bub.dataset.mine === '1';
    const now = Date.now();
    if (!isMine && dmTap.id === mid && now - dmTap.t < 320) {
      clearTimeout(dmTap.timer);
      dmTap = { id: null, t: 0, timer: 0 };
      const next = !msg.liked_by_recipient;
      msg.liked_by_recipient = next;
      haptic('medium');
      msgsEl.innerHTML = renderAllMsgs(messages);
      api.toggleDirectHeart(mid, next).catch(err => toast(err.message));
      return;
    }
    clearTimeout(dmTap.timer);
    dmTap = {
      id: mid, t: now,
      timer: setTimeout(() => {
        const actions = [];
        if (!isMine) {
          actions.push({
            label: msg.liked_by_recipient ? 'Remove Heart' : 'Heart Message ♥',
            onClick: async () => {
              msg.liked_by_recipient = !msg.liked_by_recipient;
              haptic('light');
              msgsEl.innerHTML = renderAllMsgs(messages);
              try { await api.toggleDirectHeart(mid, msg.liked_by_recipient); } catch (err) { toast(err.message); }
            },
          });
        }
        if (msg.body) {
          actions.push({
            label: 'Copy Text',
            onClick: async () => {
              try { await navigator.clipboard.writeText(msg.body); toast('Copied!'); } catch {}
            },
          });
        }
        if (isMine) {
          actions.push({
            label: 'Unsend Message', danger: true,
            onClick: async () => {
              if (!(await openConfirm({ title: 'Unsend this message for everyone?', confirmLabel: 'Unsend' }))) return;
              try {
                await api.deleteDirectMessage(mid);
                messages = messages.filter(x => x.id !== mid);
                msgsEl.innerHTML = renderAllMsgs(messages);
                toast('Message unsent');
              } catch (err) { toast(err.message); }
            },
          });
        }
        if (actions.length) openSheet('Message', actions);
      }, 260),
    };
  });

  const unsub = api.subscribeDirect(payload => {
    const row = payload?.new || payload?.old;
    if (!row) return;
    const isThisChat =
      (row.sender_id === otherUserId && row.recipient_id === me.id) ||
      (row.sender_id === me.id && row.recipient_id === otherUserId);
    if (isThisChat) syncThread();
  });
  const poll = setInterval(() => { if (!document.hidden) syncThread(); }, 4000);
  const onVis = () => { if (!document.hidden) syncThread(); };
  document.addEventListener('visibilitychange', onVis);

  setCleanup(() => {
    unsub();
    typingHub.unsubscribe();
    clearTimeout(typingHideTimer);
    clearInterval(poll);
    document.removeEventListener('visibilitychange', onVis);
    window.visualViewport?.removeEventListener('resize', syncViewport);
    window.visualViewport?.removeEventListener('scroll', syncViewport);
  });

  let sending = false;
  $('#dm-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (sending) return;
    const body = inp.value.trim();
    if (!body) return;
    sending = true;
    inp.value = '';
    syncSendDim();
    haptic('light');
    try {
      const m = await api.sendDirectMessage({ recipientId: otherUserId, body });
      messages.push(m);
      msgsEl.innerHTML = renderAllMsgs(messages);
      scrollEnd(true);
    } catch (err) {
      inp.value = body;
      toast(err.message);
    }
    sending = false;
    inp.focus({ preventScroll: true });
  });

  $('#dm-photo').addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    openDmPhotoPreview(f, peer.username, async (blob, caption) => {
      try {
        const m = await api.sendDirectMessage({ recipientId: otherUserId, body: caption, imageBlob: blob });
        haptic('success');
        messages.push(m);
        msgsEl.innerHTML = renderAllMsgs(messages);
        scrollEnd(true);
      } catch (err) { toast(err.message); }
    });
  });
}

// ---------------------------------------------------------------
// Explore (People / Tags / Places Search + Suggested Users + Grid)
// ---------------------------------------------------------------
async function viewExplore(t) {
  paint(t, gridSkeleton());
  const PAGE = 24;
  const REC_KEY = 'retrogram-recent-searches';
  const getRecents = () => { try { return JSON.parse(localStorage.getItem(REC_KEY) || '[]'); } catch { return []; } };
  const saveRecent = q => {
    if (!q || q.length < 2) return;
    try {
      const next = [q, ...getRecents().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
      localStorage.setItem(REC_KEY, JSON.stringify(next));
    } catch {}
  };

  const [posts, suggested, topTags] = await Promise.all([
    api.getExplore({ limit: PAGE }),
    api.getSuggestedUsers(8).catch(() => []),
    api.searchHashtags('').catch(() => []),
  ]);
  let searchMode = 'people';
  let hasMore = posts.length === PAGE;

  const renderRecents = () => {
    const list = getRecents();
    if (!list.length) return '';
    return `<div class="recent-bar" id="recent-bar">
      <div class="recent-head"><span>Recent Searches</span><button type="button" class="link-btn" id="clear-recents" style="font-size:11px">Clear</button></div>
      <div class="recent-chips">${list.map(q => `<button type="button" class="recent-chip" data-rq="${esc(q)}">${esc(q)}</button>`).join('')}</div>
    </div>`;
  };

  if (!paint(t, `
    <div class="search search-wrap">
      <input id="search" type="search" placeholder="Search people, #tags, or places…" autocomplete="off">
      <button type="button" class="search-clear" id="search-clear" hidden aria-label="Clear search">×</button>
    </div>
    <div class="sub-tabs" id="search-tabs" hidden>
      <div class="segmented">
        <button type="button" data-mode="people" aria-pressed="true">People</button>
        <button type="button" data-mode="tags">Tags</button>
        <button type="button" data-mode="places">Places</button>
      </div>
    </div>
    <div id="results" class="list" hidden></div>
    <div id="explore-browse">
      ${renderRecents()}
      ${suggested.length ? `
        <h2 class="page-title">Suggested for You</h2>
        <div class="suggest-strip" id="suggest-strip">${suggested.map(u => `
          <div class="suggest-card">
            <a href="#/u/${esc(u.username)}">${avatar(u, 52)}</a>
            <a href="#/u/${esc(u.username)}"><b>${esc(u.username)}</b></a>
            <small>${esc(u.full_name || 'Retrogram')}</small>
            <button class="btn blue" data-follow-uid="${esc(u.id)}" data-following="0">+ Follow</button>
          </div>`).join('')}</div>` : ''}
      ${topTags.length ? `
        <div class="tag-chips">${topTags.slice(0, 12).map(x =>
          `<a class="tag-chip" href="#/tag/${encodeURIComponent(x.tag)}">#${esc(x.tag)}</a>`).join('')}</div>` : ''}
      <h2 class="page-title">Explore Photos</h2>
      <div id="explore-grid">${posts.length ? grid(posts) : '<div class="empty small"><p>No photos yet. Be the first!</p></div>'}</div>
      ${hasMore ? '<div class="load-more-wrap"><button class="btn" id="exp-more">Load more</button></div>' : ''}
    </div>`)) return;

  if ($('#suggest-strip')) wireInlineFollows($('#suggest-strip'));

  const input = $('#search'), clearBtn = $('#search-clear'), tabs = $('#search-tabs'), results = $('#results'), browse = $('#explore-browse');
  $('#clear-recents')?.addEventListener('click', () => { localStorage.removeItem(REC_KEY); $('#recent-bar')?.remove(); });
  $('#recent-bar')?.addEventListener('click', e => {
    const b = e.target.closest('[data-rq]');
    if (!b) return;
    input.value = b.dataset.rq;
    clearBtn.hidden = false;
    runSearch();
  });
  clearBtn.addEventListener('click', () => {
    input.value = ''; clearBtn.hidden = true; tabs.hidden = true; results.hidden = true; browse.hidden = false; input.focus();
  });
  const runSearch = async () => {
    const q = input.value.trim();
    clearBtn.hidden = !q;
    if (!q) { tabs.hidden = true; results.hidden = true; browse.hidden = false; return; }
    saveRecent(q);
    tabs.hidden = false; results.hidden = false; browse.hidden = true;
    results.innerHTML = spinner();
    if (searchMode === 'people') {
      const users = await api.searchUsers(q);
      if (input.value.trim() !== q) return;
      results.innerHTML = users.length ? users.map(u => userRow(u)).join('') : '<div class="empty small"><p>No matching people.</p></div>';
    } else if (searchMode === 'tags') {
      const tags = await api.searchHashtags(q);
      if (input.value.trim() !== q) return;
      results.innerHTML = tags.length ? tags.map(x => `
        <a class="topic-row" href="#/tag/${encodeURIComponent(x.tag)}">
          <span class="topic-icon">#</span>
          <span><b>#${esc(x.tag)}</b><small>${plural(x.count, 'post')}</small></span>
        </a>`).join('') : '<div class="empty small"><p>No matching hashtags.</p></div>';
    } else {
      const locs = await api.searchLocations(q);
      if (input.value.trim() !== q) return;
      results.innerHTML = locs.length ? locs.map(x => `
        <a class="topic-row" href="#/loc/${encodeURIComponent(x.location)}">
          <span class="topic-icon">${ICON.pin}</span>
          <span><b>${esc(x.location)}</b><small>${plural(x.count, 'post')}</small></span>
        </a>`).join('') : '<div class="empty small"><p>No matching places.</p></div>';
    }
  };

  let timer;
  input.addEventListener('input', () => {
    const v = input.value.trim();
    if (v.startsWith('#') && searchMode !== 'tags') {
      searchMode = 'tags';
      tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === 'tags')));
    }
    clearTimeout(timer);
    timer = setTimeout(runSearch, 220);
  });

  tabs.addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]');
    if (!b) return;
    searchMode = b.dataset.mode;
    tabs.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    runSearch();
  });

  $('#exp-more')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Loading…';
    const last = posts[posts.length - 1];
    const more = await api.getExplore({ before: last?.created_at, limit: PAGE });
    if (more.length) {
      posts.push(...more);
      $('#explore-grid .grid')?.insertAdjacentHTML('beforeend', more.map(p =>
        `<a href="#/p/${esc(p.id)}"><img src="${esc(p.image_url)}" alt="" loading="lazy">${p.media_type === 'video' ? `<span class="grid-vid">${ICON.play}</span>` : ''}</a>`).join(''));
    }
    hasMore = more.length === PAGE;
    if (!hasMore) btn.parentElement.remove();
    else { btn.disabled = false; btn.textContent = 'Load more'; }
  });
}

// ---------------------------------------------------------------
// New Post: Full 2014 Pro Photo Studio + 15-Second Square Video
// ---------------------------------------------------------------
const ADJUST_TOOLS = [
  { key: 'straighten', label: 'Straighten', min: -25, max: 25, def: 0, icon: ICON.rotate },
  { key: 'glow',       label: 'Glow',       min: 0,   max: 100, def: 0, icon: ICON.sun },
  { key: 'brightness', label: 'Brightness', min: -100, max: 100, def: 0, icon: ICON.sun },
  { key: 'contrast',   label: 'Contrast',   min: -100, max: 100, def: 0, icon: ICON.sliders },
  { key: 'warmth',     label: 'Warmth',     min: -100, max: 100, def: 0, icon: ICON.sun },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, def: 0, icon: ICON.drop },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100, def: 0, icon: ICON.sun },
  { key: 'shadows',    label: 'Shadows',    min: -100, max: 100, def: 0, icon: ICON.sliders },
  { key: 'vignette',   label: 'Vignette',   min: 0,   max: 100, def: 0, icon: ICON.frame },
  { key: 'fade',       label: 'Fade',       min: 0,   max: 100, def: 0, icon: ICON.sliders },
  { key: 'sharpen',    label: 'Sharpen',    min: 0,   max: 100, def: 0, icon: ICON.sliders },
  { key: 'grain',      label: 'Film Grain', min: 0,   max: 100, def: 0, icon: ICON.frame },
];

async function viewNew(t) {
  let mediaKind = null; // 'image' | 'video'
  let source = null, videoFile = null, videoDuration = 0;
  let filter = 'normal';
  let edits = defaultEdits();
  let editorTab = 'filters';
  let activeAdj = 'brightness';
  let tagMode = false;
  let tags = []; // [{ user, x, y }]
  const crop = { zoom: 1, x: 0.5, y: 0.5 };

  paint(t, `
    <div class="new-post">
      <div class="picker" id="picker">
        <input type="file" id="file" accept="image/*,video/*" hidden>
        <input type="file" id="cam-file" accept="image/*" capture="environment" hidden>
        <div class="empty-icon">${ICON.camera}</div>
        <b>Share a photo or 15s video</b>
        <span class="muted">16 retro filters, pinch to crop, tilt-shift, grain & tags.</span>
        <div style="display:flex;gap:10px;margin-top:8px">
          <button type="button" class="btn primary" id="pick-lib">Photo / Video Library</button>
          <button type="button" class="btn" id="pick-cam">Take Photo</button>
        </div>
        <div class="picker-pills">
          <span class="picker-pill">Square Photos</span>
          <span class="picker-pill">15s Video</span>
          <span class="picker-pill">16 Filters</span>
        </div>
      </div>

      <div id="editor" hidden>
        <div class="crop-wrap" id="crop-wrap">
          <canvas id="preview" width="600" height="600"></canvas>
          <video id="vid-preview" playsinline loop muted hidden></video>
          <div class="crop-grid"></div>
          <div class="ba-badge" id="ba-badge" hidden>Original</div>
          <div class="tag-layer" id="edit-tag-layer"></div>
        </div>
        <div class="tag-hint" id="tag-hint" hidden>Tap anywhere on the photo to tag someone (tap × to remove)</div>

        <!-- Photo quick studio toolbar -->
        <div id="photo-controls">
          <div class="studio-bar">
            <button type="button" class="tool-toggle" id="t-rotate">${ICON.rotate}<span>Rotate</span></button>
            <button type="button" class="tool-toggle" id="t-glow">${ICON.sun}<span>Glow</span></button>
            <button type="button" class="tool-toggle" id="t-tilt">${ICON.drop}<span id="t-tilt-lbl">Tilt-Shift</span></button>
            <button type="button" class="tool-toggle" id="t-frame">${ICON.frame}<span>Frame</span></button>
            <button type="button" class="tool-toggle" id="t-tag">${ICON.personTag}<span id="t-tag-lbl">Tag</span></button>
          </div>
          <div class="zoom-row">
            <span>Zoom</span>
            <input type="range" id="zoom" min="1" max="3" step="0.01" value="1">
            <span class="val" id="zoom-val">1.0×</span>
          </div>
          <div class="editor-mode-tabs">
            <div class="segmented" id="ed-mode">
              <button type="button" data-tab="filters" aria-pressed="true">Filters (16)</button>
              <button type="button" data-tab="adjust">Adjust</button>
            </div>
          </div>
          <div id="panel-filters">
            <div class="filters" id="filters"></div>
            <div class="zoom-row" id="strength-row" hidden>
              <span>Filter Strength</span>
              <input type="range" id="strength" min="0" max="100" step="1" value="100">
              <span class="val" id="strength-val">100%</span>
            </div>
          </div>
          <div id="panel-adjust" hidden>
            <div class="adjust-tray" id="adjust-tray"></div>
            <div class="zoom-row">
              <span id="adj-label">Brightness</span>
              <input type="range" id="adj-slider" min="-100" max="100" step="1" value="0">
              <span class="val" id="adj-val">0</span>
              <button type="button" class="link-btn" id="adj-reset" style="font-size:11px">Reset</button>
            </div>
          </div>
        </div>

        <!-- Video controls -->
        <div id="video-controls" hidden>
          <div class="zoom-row">
            <span>Cover Frame</span>
            <input type="range" id="vid-cover" min="0" max="15" step="0.1" value="0">
            <span class="val" id="vid-dur">0s</span>
          </div>
          <div class="filters" id="vid-filters"></div>
        </div>

        <div class="post-fields">
          <input type="text" id="location" maxlength="80" placeholder="Add location (e.g. Tampa, FL)">
          <div class="loc-quick" id="loc-quick">
            <button type="button" data-loc="Tampa, FL">Tampa, FL</button>
            <button type="button" data-loc="USF Campus">USF Campus</button>
            <button type="button" data-loc="Clearwater Beach, FL">Clearwater Beach</button>
            <button type="button" data-loc="Ybor City, Tampa">Ybor City</button>
          </div>
          <textarea id="caption" maxlength="2200" placeholder="Write a caption… add #hashtags or @mentions"></textarea>
          <div id="cap-ac"></div>
        </div>

        <div class="upload-bar" id="upload-bar" hidden><i></i></div>
        <div class="row">
          <button class="btn" id="change">Change media</button>
          <button class="btn primary" id="share">Share</button>
        </div>
      </div>
    </div>`);

  const fileInput = $('#file');
  const camInput = $('#cam-file');
  const preview = $('#preview');
  const vidPreview = $('#vid-preview');
  const wrap = $('#crop-wrap');
  let raf = 0, showingOriginal = false;

  $('#pick-lib').addEventListener('click', () => fileInput.click());
  $('#pick-cam').addEventListener('click', () => camInput.click());
  attachAutocomplete($('#caption'), $('#cap-ac'));

  const draw = () => {
    if (mediaKind !== 'image' || !source) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const c = showingOriginal
        ? renderSquare(source, 600, 'normal', crop, { ...defaultEdits(), rotate: edits.rotate, straighten: edits.straighten })
        : renderSquare(source, 600, filter, crop, edits);
      preview.getContext('2d').drawImage(c, 0, 0);
      $('#zoom').value = crop.zoom;
      $('#zoom-val').textContent = `${crop.zoom.toFixed(1)}×`;
    });
  };

  const renderEditTags = () => {
    const layer = $('#edit-tag-layer');
    layer.innerHTML = tags.map((tg, i) => `
      <span class="tag-pin" style="left:${(tg.x * 100).toFixed(1)}%;top:${(tg.y * 100).toFixed(1)}%">
        @${esc(tg.user.username)}<button type="button" class="tag-x" data-rm-tag="${i}">×</button>
      </span>`).join('');
    $('#t-tag').classList.toggle('on', tagMode || tags.length > 0);
    $('#t-tag-lbl').textContent = tags.length ? `Tag (${tags.length})` : 'Tag';
  };

  const buildFilterStrip = () => {
    const strip = $('#filters');
    strip.innerHTML = '';
    for (const [key, f] of Object.entries(FILTERS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'filter' + (key === filter ? ' on' : '');
      b.dataset.filter = key;
      b.append(renderSquare(source, 110, key, crop));
      b.insertAdjacentHTML('beforeend', `<span>${f.label}</span>`);
      strip.append(b);
    }
  };

  const buildAdjustTray = () => {
    const tray = $('#adjust-tray');
    const changedCnt = ADJUST_TOOLS.filter(tool => edits[tool.key] !== tool.def).length;
    const adjTabBtn = $('#ed-mode button[data-tab="adjust"]');
    if (adjTabBtn) adjTabBtn.textContent = changedCnt ? `Adjust (${changedCnt})` : 'Adjust';
    tray.innerHTML = ADJUST_TOOLS.map(tool => `
      <button type="button" class="adj-btn ${tool.key === activeAdj ? 'on' : ''} ${edits[tool.key] !== tool.def ? 'changed' : ''}" data-adj="${tool.key}">
        ${tool.icon}<span>${tool.label}</span>
      </button>`).join('');
    syncAdjSlider();
  };

  const syncAdjSlider = () => {
    const tool = ADJUST_TOOLS.find(x => x.key === activeAdj) || ADJUST_TOOLS[0];
    $('#adj-label').textContent = tool.label;
    const sl = $('#adj-slider');
    sl.min = tool.min; sl.max = tool.max; sl.value = edits[tool.key];
    $('#adj-val').textContent = tool.key === 'straighten' ? `${edits[tool.key]}°` : String(edits[tool.key]);
  };

  const buildVideoFilterStrip = () => {
    const strip = $('#vid-filters');
    strip.innerHTML = Object.entries(FILTERS).map(([key, f]) => `
      <button type="button" class="btn sm ${key === filter ? 'primary' : ''}" data-vfilter="${key}" style="flex:none">${f.label}</button>`).join('');
  };

  const handlePickedFile = async file => {
    if (!file) return;
    filter = 'normal';
    edits = defaultEdits();
    tags = [];
    tagMode = false;
    wrap.classList.remove('tag-mode');
    $('#tag-hint').hidden = true;
    $('#strength-row').hidden = true;
    $('#strength').value = 100; $('#strength-val').textContent = '100%';

    if (file.type.startsWith('video/')) {
      if (file.size > 15 * 1024 * 1024) return toast('Video must be under 15 MB.');
      mediaKind = 'video';
      videoFile = file;
      const url = URL.createObjectURL(file);
      vidPreview.src = url;
      vidPreview.hidden = false;
      preview.hidden = true;
      $('#photo-controls').hidden = true;
      $('#video-controls').hidden = false;
      $('#picker').hidden = true;
      $('#editor').hidden = false;
      setTopAction('Share', () => $('#share')?.click());
      vidPreview.onloadedmetadata = () => {
        videoDuration = Math.min(15, vidPreview.duration || 15);
        if (vidPreview.duration > 15.5) toast('Clips over 15s play the first 15 seconds.');
        $('#vid-cover').max = videoDuration.toFixed(1);
        $('#vid-cover').value = 0;
        $('#vid-dur').textContent = `${videoDuration.toFixed(1)}s`;
        vidPreview.play().catch(() => {});
      };
      vidPreview.ontimeupdate = () => {
        if (vidPreview.currentTime >= 15) vidPreview.currentTime = 0;
      };
      buildVideoFilterStrip();
      return;
    }

    try { source = await loadImage(file); }
    catch (e) { return toast(e.message); }
    mediaKind = 'image';
    videoFile = null;
    Object.assign(crop, { zoom: 1, x: 0.5, y: 0.5 });
    $('#zoom').value = 1; $('#zoom-val').textContent = '1.0×';
    preview.hidden = false;
    vidPreview.hidden = true;
    $('#photo-controls').hidden = false;
    $('#video-controls').hidden = true;
    $('#picker').hidden = true;
    $('#editor').hidden = false;
    setTopAction('Share', () => $('#share')?.click());
    $('#t-glow').classList.remove('on');
    $('#t-tilt').classList.remove('on'); $('#t-tilt-lbl').textContent = 'Tilt-Shift';
    $('#t-frame').classList.remove('on');
    renderEditTags();
    draw();
    buildFilterStrip();
    buildAdjustTray();
  };
  fileInput.addEventListener('change', () => handlePickedFile(fileInput.files[0]));
  camInput.addEventListener('change', () => handlePickedFile(camInput.files[0]));

  // Pinch-to-zoom, drag-to-pan, tap-to-tag, AND press-and-hold (380ms) Before/After peek!
  let holdTimer = 0, holdOrigin = null;
  const cancelHold = () => {
    clearTimeout(holdTimer);
    if (showingOriginal) {
      showingOriginal = false;
      $('#ba-badge').hidden = true;
      draw();
    }
  };
  wrap.addEventListener('pointerdown', e => {
    if (e.target.closest('[data-rm-tag]') || mediaKind !== 'image' || !source) return;
    if (tagMode) {
      const rect = wrap.getBoundingClientRect();
      const x = Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width));
      const y = Math.max(0.08, Math.min(0.88, (e.clientY - rect.top) / rect.height));
      openPickUserModal('Tag someone at this spot', u => {
        tags = tags.filter(t => t.user.id !== u.id);
        tags.push({ user: u, x, y });
        renderEditTags();
      });
      return;
    }
    holdOrigin = { x: e.clientX, y: e.clientY };
    holdTimer = setTimeout(() => {
      showingOriginal = true;
      $('#ba-badge').hidden = false;
      haptic('light');
      draw();
    }, 380);
  });
  wrap.addEventListener('pointermove', e => {
    if (holdOrigin && Math.hypot(e.clientX - holdOrigin.x, e.clientY - holdOrigin.y) > 8) clearTimeout(holdTimer);
  });
  wrap.addEventListener('pointerup', cancelHold);
  wrap.addEventListener('pointercancel', cancelHold);

  bindPanPinch(
    wrap,
    () => (mediaKind === 'image' ? source : null),
    crop,
    () => { clearTimeout(holdTimer); draw(); },
    () => { if (mediaKind === 'image' && source) buildFilterStrip(); },
    e => tagMode || !!e.target.closest('[data-rm-tag]')
  );

  $('#edit-tag-layer').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm-tag]');
    if (!rm) return;
    tags.splice(+rm.dataset.rmTag, 1);
    renderEditTags();
  });

  // Quick studio toggles
  $('#t-rotate').addEventListener('click', () => { edits.rotate = (edits.rotate + 90) % 360; draw(); });
  $('#t-glow').addEventListener('click', e => {
    edits.glow = edits.glow > 0 ? 0 : 65;
    e.currentTarget.classList.toggle('on', edits.glow > 0);
    buildAdjustTray(); draw();
  });
  $('#t-tilt').addEventListener('click', e => {
    const next = edits.tiltShift === 'off' ? 'radial' : edits.tiltShift === 'radial' ? 'linear' : 'off';
    edits.tiltShift = next;
    e.currentTarget.classList.toggle('on', next !== 'off');
    $('#t-tilt-lbl').textContent = next === 'off' ? 'Tilt-Shift' : next === 'radial' ? 'Radial' : 'Linear';
    draw();
  });
  $('#t-frame').addEventListener('click', e => {
    edits.frame = !edits.frame;
    e.currentTarget.classList.toggle('on', edits.frame);
    draw();
  });
  $('#t-tag').addEventListener('click', () => {
    tagMode = !tagMode;
    wrap.classList.toggle('tag-mode', tagMode);
    $('#tag-hint').hidden = !tagMode;
    renderEditTags();
  });

  $('#zoom').addEventListener('input', e => {
    crop.zoom = +e.target.value;
    $('#zoom-val').textContent = `${crop.zoom.toFixed(1)}×`;
    draw();
  });
  $('#zoom').addEventListener('change', buildFilterStrip);

  $('#ed-mode').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    editorTab = b.dataset.tab;
    document.querySelectorAll('#ed-mode button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    $('#panel-filters').hidden = editorTab !== 'filters';
    $('#panel-adjust').hidden = editorTab !== 'adjust';
  });

  $('#filters').addEventListener('click', e => {
    const b = e.target.closest('.filter');
    if (!b) return;
    filter = b.dataset.filter;
    document.querySelectorAll('.filter').forEach(x => x.classList.toggle('on', x === b));
    $('#strength-row').hidden = filter === 'normal';
    draw();
  });

  $('#strength').addEventListener('input', e => {
    edits.strength = +e.target.value;
    $('#strength-val').textContent = `${edits.strength}%`;
    draw();
  });

  $('#adjust-tray').addEventListener('click', e => {
    const b = e.target.closest('[data-adj]');
    if (!b) return;
    activeAdj = b.dataset.adj;
    buildAdjustTray();
  });

  $('#adj-slider').addEventListener('input', e => {
    edits[activeAdj] = +e.target.value;
    if (activeAdj === 'glow') $('#t-glow').classList.toggle('on', edits.glow > 0);
    syncAdjSlider();
    buildAdjustTray();
    draw();
  });

  $('#adj-reset').addEventListener('click', () => {
    const tool = ADJUST_TOOLS.find(x => x.key === activeAdj);
    if (!tool) return;
    edits[activeAdj] = tool.def;
    if (activeAdj === 'glow') $('#t-glow').classList.toggle('on', false);
    buildAdjustTray();
    draw();
  });

  // Video cover scrubber & filters
  $('#vid-cover').addEventListener('input', e => {
    vidPreview.pause();
    vidPreview.currentTime = +e.target.value;
    $('#vid-dur').textContent = `${(+e.target.value).toFixed(1)}s`;
  });
  $('#vid-filters').addEventListener('click', e => {
    const b = e.target.closest('[data-vfilter]');
    if (!b) return;
    filter = b.dataset.vfilter;
    vidPreview.style.filter = filterToCss(filter);
    buildVideoFilterStrip();
  });

  $('#loc-quick').addEventListener('click', e => {
    const b = e.target.closest('[data-loc]');
    if (b) $('#location').value = b.dataset.loc;
  });

  $('#change').addEventListener('click', () => fileInput.click());

  $('#share').addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Sharing…';
    $('#upload-bar').hidden = false;
    try {
      let blob;
      if (mediaKind === 'video') {
        vidPreview.pause();
        const poster = renderVideoPoster(vidPreview, 720, filter);
        blob = await canvasToBlob(poster, 0.88);
      } else {
        blob = await canvasToBlob(renderSquare(source, 1080, filter, crop, edits), 0.9);
      }
      const id = await api.createPost({
        blob,
        videoFile: mediaKind === 'video' ? videoFile : null,
        durationSec: mediaKind === 'video' ? videoDuration : null,
        caption: $('#caption').value.trim(),
        location: $('#location').value.trim(),
        filter,
        tags: mediaKind === 'image' ? tags : [],
      });
      haptic('success');
      toast('Shared!');
      go(`/p/${id}`);
    } catch (err) {
      toast(err.message);
      $('#upload-bar').hidden = true;
      btn.disabled = false; btn.textContent = 'Share';
    }
  });
}

// ---------------------------------------------------------------
// Edit Profile & Settings (Privacy, Theme, Blocked Users, Legal)
// ---------------------------------------------------------------
async function viewEdit(t) {
  const me = api.currentUser();
  let avatarBlob = null, removeAvatar = false;
  const blocked = await api.getBlockedUsers().catch(() => []);
  if (!paint(t, `
    <form class="card form" id="edit-form">
      <div class="avatar-edit">
        <span id="avatar-preview">${avatar(me, 86)}</span>
        <div style="display:flex;gap:14px;align-items:center">
          <label class="link-btn">Change profile photo<input type="file" id="avatar-file" accept="image/*" hidden></label>
          ${me.avatar_url ? '<button type="button" class="link-btn" id="remove-avatar" style="color:var(--like)">Remove</button>' : ''}
        </div>
      </div>
      <label>Username<input id="edit-username" maxlength="30" autocapitalize="none" spellcheck="false" value="${esc(me.username)}"><small id="u-status" style="font-weight:normal"></small></label>
      <label>Name<input id="full-name" maxlength="60" value="${esc(me.full_name || '')}"></label>
      <label>Website<input id="website" maxlength="120" placeholder="https://example.com" value="${esc(me.website || '')}"></label>
      <label><span class="field-head">Bio<span class="char-cnt" id="bio-cnt">${(me.bio || '').length} / 150</span></span><textarea id="bio" maxlength="150" rows="3">${esc(me.bio || '')}</textarea></label>
      <label class="toggle-row">
        <span>Private Account<small>Only approved followers can see your posts</small></span>
        <input type="checkbox" class="ios-switch" id="is-private" ${me.is_private ? 'checked' : ''}>
      </label>
      <button class="btn primary wide" type="submit">Save Changes</button>
    </form>
    <div class="card form">
      <div class="label" id="appearance-label">Appearance
        <div class="segmented" role="group" aria-labelledby="appearance-label" id="appearance">
          <button type="button" data-theme="auto">Auto</button>
          <button type="button" data-theme="light">Light</button>
          <button type="button" data-theme="dark">Dark</button>
        </div>
      </div>
    </div>
    <form class="card form" id="pw-form">
      <label>Change Password<input id="new-pw" type="password" minlength="6" placeholder="New password (6+ characters)" autocomplete="new-password"></label>
      <button class="btn wide" type="submit">Update Password</button>
    </form>
    ${blocked.length ? `
      <div class="card">
        <h2 class="page-title">Blocked Accounts</h2>
        <div class="list" id="blocked-list">${blocked.map(u => `
          <div class="user-row">
            <span class="user-row-main">${avatar(u, 36)}<span><b>${esc(u.username)}</b><small>${esc(u.full_name || '')}</small></span></span>
            <button class="btn sm" data-unblock="${esc(u.id)}">Unblock</button>
          </div>`).join('')}</div>
      </div>` : ''}
    <div class="card form">
      <button class="btn wide" id="open-legal">Terms & Privacy</button>
      <button class="btn wide" id="logout">Log out</button>
      ${DEMO ? '<button class="btn wide danger" id="reset-demo">Reset demo data</button>' : ''}
    </div>`)) return;

  $('#avatar-preview').addEventListener('click', () => $('#avatar-file').click());
  $('#bio').addEventListener('input', e => { $('#bio-cnt').textContent = `${e.target.value.length} / 150`; });
  $('#avatar-file').addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    openAvatarCropper(f, (blob, previewUrl) => {
      avatarBlob = blob;
      removeAvatar = false;
      $('#avatar-preview').innerHTML = `<img class="avatar" width="86" height="86" src="${previewUrl}" alt="">`;
    });
  });

  $('#remove-avatar')?.addEventListener('click', () => {
    avatarBlob = null; removeAvatar = true;
    $('#avatar-preview').innerHTML = `<img class="avatar" width="86" height="86" src="${DEFAULT_AVATAR}" alt="">`;
    toast('Photo will be removed when you save');
  });

  const uInp = $('#edit-username'), uStat = $('#u-status');
  let uTimer = 0;
  uInp.addEventListener('input', () => {
    uInp.value = uInp.value.toLowerCase().replace(/[^a-z0-9_.]/g, '');
    clearTimeout(uTimer);
    const val = uInp.value;
    if (val === me.username) { uStat.textContent = ''; return; }
    if (!/^[a-z0-9_.]{3,30}$/.test(val)) { uStat.textContent = '3–30 letters, numbers, . or _'; uStat.style.color = 'var(--like)'; return; }
    uTimer = setTimeout(async () => {
      const ok = await api.usernameAvailable(val);
      if (uInp.value !== val) return;
      uStat.textContent = ok ? '✓ Username available' : 'Username is already taken';
      uStat.style.color = ok ? '#5a942c' : 'var(--like)';
    }, 300);
  });

  $('#edit-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('button[type=submit]', e.target);
    btn.disabled = true;
    try {
      const updated = await api.updateProfile({
        username: uInp.value.trim(),
        fullName: $('#full-name').value.trim(),
        website: $('#website').value.trim(),
        bio: $('#bio').value.trim(),
        isPrivate: $('#is-private').checked,
        avatarBlob,
        removeAvatar,
      });
      haptic('success');
      toast('Profile saved');
      go(`/u/${updated.username}`);
    } catch (err) { toast(err.message); btn.disabled = false; }
  });

  $('#pw-form').addEventListener('submit', async e => {
    e.preventDefault();
    const pw = $('#new-pw').value;
    if (pw.length < 6) return toast('Password must be at least 6 characters.');
    try {
      await api.updatePassword(pw);
      $('#new-pw').value = '';
      haptic('success');
      toast('Password updated!');
    } catch (err) { toast(err.message); }
  });

  const markTheme = () => document.querySelectorAll('#appearance button').forEach(b =>
    b.setAttribute('aria-pressed', String(b.dataset.theme === themePref())));
  markTheme();
  $('#appearance').addEventListener('click', e => {
    const b = e.target.closest('button[data-theme]');
    if (!b) return;
    haptic('light');
    setTheme(b.dataset.theme);
    markTheme();
  });

  $('#blocked-list')?.addEventListener('click', async e => {
    const b = e.target.closest('[data-unblock]');
    if (!b) return;
    await api.unblockUser(b.dataset.unblock);
    b.closest('.user-row').remove();
    toast('Unblocked');
  });

  $('#open-legal').addEventListener('click', openLegalModal);
  $('#logout').addEventListener('click', async () => { await api.signOut(); go('/login'); });
  $('#reset-demo')?.addEventListener('click', async () => {
    if (!(await openConfirm({ title: 'Erase all demo accounts and posts in this browser?', confirmLabel: 'Reset Demo' }))) return;
    localStorage.removeItem('retrogram-demo-v2');
    location.hash = '';
    location.reload();
  });
}

// ---------------------------------------------------------------
// Auth (Login & Signup with 13+ check & Terms/Privacy)
// ---------------------------------------------------------------
function authShell(inner) {
  return `<div class="auth">
    <img class="auth-icon for-light" src="img/icon-light.svg" alt="" width="112" height="112">
    <img class="auth-icon for-dark" src="img/icon.svg" alt="" width="112" height="112">
    <h1 class="logo big"><span class="wordmark big" role="img" aria-label="${esc(APP_NAME)}"></span></h1>
    ${TAGLINE ? `<p class="tagline">${esc(TAGLINE)}</p>` : ''}
    ${inner}
  </div>`;
}

async function viewLogin(t) {
  paint(t, authShell(`
    <form id="login" class="auth-form">
      <div class="auth-fields">
        <input id="email" type="email" placeholder="Email" autocomplete="email" required>
        <div class="pw-wrap">
          <input id="password" type="password" placeholder="Password" autocomplete="current-password" required>
          <button type="button" class="pw-toggle" id="pw-toggle">Show</button>
        </div>
      </div>
      <button class="btn primary auth-btn" type="submit">Log In</button>
      <p class="err" id="err"></p>
    </form>
    <p class="switch"><button type="button" class="link-btn" id="forgot-pw" style="color:var(--auth-text);font-size:13px">Forgot password?</button></p>
    <p class="switch">Don’t have an account? <a href="#/signup">Sign up</a></p>
    ${DEMO ? '<p class="hint">Demo: try <b>sunny.days@demo.local</b> / <b>demo</b></p>' : ''}`));

  $('#pw-toggle').addEventListener('click', e => {
    const p = $('#password');
    const show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    e.currentTarget.textContent = show ? 'Hide' : 'Show';
  });

  $('#forgot-pw').addEventListener('click', async () => {
    const email = $('#email').value.trim();
    if (!email) return toast('Enter your email above first, then tap Forgot password.');
    try {
      await api.resetPassword(email);
      toast('Password reset link sent to your email!');
    } catch (err) { toast(err.message); }
  });

  $('#login').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('button', e.target);
    btn.disabled = true; $('#err').textContent = '';
    try {
      await api.signIn({ email: $('#email').value.trim(), password: $('#password').value });
      if (location.hash !== '#/') go('/');
    } catch (err) {
      $('#err').textContent = err.message;
      btn.disabled = false;
    }
  });
}

async function viewSignup(t) {
  paint(t, authShell(`
    <form id="signup" class="auth-form">
      <div class="auth-fields">
        <input id="email" type="email" placeholder="Email" autocomplete="email" required>
        <input id="full-name" placeholder="Full name" maxlength="60" autocomplete="name">
        <input id="username" placeholder="Username" maxlength="30" autocomplete="username" required
               autocapitalize="none" spellcheck="false">
        <div class="pw-wrap">
          <input id="password" type="password" placeholder="Password (6+ characters)" minlength="6"
                 autocomplete="new-password" required>
          <button type="button" class="pw-toggle" id="pw-toggle">Show</button>
        </div>
      </div>
      <label class="age-check">
        <input type="checkbox" id="age-ok" required>
        <span>I confirm I am at least 13 years old and agree to Retrogram’s <button type="button" id="show-terms">Terms & Privacy</button>.</span>
      </label>
      <button class="btn primary auth-btn" type="submit">Sign Up</button>
      <p class="err" id="err"></p>
    </form>
    <p class="switch">Have an account? <a href="#/login">Log in</a></p>`));

  $('#pw-toggle').addEventListener('click', e => {
    const p = $('#password');
    const show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    e.currentTarget.textContent = show ? 'Hide' : 'Show';
  });
  $('#show-terms').addEventListener('click', openLegalModal);
  const u = $('#username');
  u.addEventListener('input', () => { u.value = u.value.toLowerCase().replace(/[^a-z0-9_.]/g, ''); });

  $('#signup').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#err'), btn = $('button[type=submit]', e.target);
    err.textContent = '';
    const username = u.value;
    if (!/^[a-z0-9_.]{3,30}$/.test(username)) {
      err.textContent = 'Usernames are 3–30 characters: letters, numbers, periods and underscores.';
      return;
    }
    if (!$('#age-ok').checked) {
      err.textContent = 'Please confirm you are at least 13 and agree to Terms & Privacy.';
      return;
    }
    btn.disabled = true;
    try {
      const email = $('#email').value.trim();
      const res = await api.signUp({
        email, password: $('#password').value, username, fullName: $('#full-name').value.trim(),
      });
      if (res.needsConfirm) {
        paint(current, authShell(`<div class="auth-form"><p class="confirm">
          Almost done! We sent a link to <b>${esc(email)}</b>. Click it to confirm your account, then log in.</p>
          <a class="btn primary auth-btn" href="#/login">Back to log in</a></div>`));
      } else if (location.hash !== '#/') go('/');
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}

// ---------------------------------------------------------------
// Boot
// ---------------------------------------------------------------
(async function start() {
  applyTheme();
  document.title = TAGLINE ? `${APP_NAME}: ${TAGLINE}` : APP_NAME;
  $('#back-btn').addEventListener('click', () => history.length > 1 ? history.back() : go('/'));
  $('#top-action').addEventListener('click', () => { if (topActionHandler) topActionHandler(); });
  // Tap Home while already on Home to scroll smoothly to top & refresh!
  $('#tab-home').addEventListener('click', e => {
    if ((location.hash || '#/') === '#/') {
      e.preventDefault();
      scrollMemory.set('/', 0);
      if (window.scrollY > 20) window.scrollTo({ top: 0, behavior: 'smooth' });
      else route();
    }
  });
  $('#tab-activity').addEventListener('click', () => { $('#activity-pill').hidden = true; });
  document.querySelectorAll('.tabbar a').forEach(a => a.addEventListener('click', () => haptic('light')));
  const syncOnline = () => { const ob = $('#offline-banner'); if (ob) ob.hidden = navigator.onLine !== false; };
  window.addEventListener('online', syncOnline);
  window.addEventListener('offline', syncOnline);
  syncOnline();
  if (DEMO) $('#demo-banner').hidden = false;

  $view.innerHTML = spinner();
  try {
    await api.init();
  } catch (e) {
    console.error(e);
    $view.innerHTML = errorBox('Couldn’t connect to the server. Check your Supabase settings in js/config.js. (' + e.message + ')');
    return;
  }
  // Keep Direct unread badge updated live across the app
  let globalDmUnsub = null;
  const bindGlobalDm = u => {
    if (globalDmUnsub) { try { globalDmUnsub(); } catch {} globalDmUnsub = null; }
    if (u) globalDmUnsub = api.subscribeDirect(() => checkDirectBadge());
  };
  bindGlobalDm(api.currentUser());
  api.onAuthChange(u => {
    bindGlobalDm(u);
    if ((u?.id || null) !== routedAs) route();
  });
  window.addEventListener('hashchange', route);
  route();
})();
