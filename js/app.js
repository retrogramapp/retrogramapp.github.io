import { api, DEMO } from './api.js?v=18';
import { APP_NAME, APP_VERSION, TAGLINE } from './config.js?v=18';
import {
  FILTERS, defaultEdits, loadImage, renderSquare, canvasToBlob, cropRect,
  filterToCss, renderVideoPoster,
} from './filters.js?v=18';
import { fastImgSrc, hydrateCachedImages, prefetchUrls } from './media-cache.js?v=18';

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

const BLANK_PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
function csrcAttr(url) {
  if (!url) return `src="${DEFAULT_AVATAR}"`;
  if (url.startsWith('https://') && url.includes('/storage/v1/object/public/')) {
    const hit = fastImgSrc(url);
    if (hit !== url) return `src="${esc(hit)}"`;
    return `src="${BLANK_PX}" data-csrc="${esc(url)}"`;
  }
  return `src="${esc(url)}"`;
}

const avatar = (u, size = 32) =>
  `<img class="avatar" width="${size}" height="${size}" ${csrcAttr(u?.avatar_url || DEFAULT_AVATAR)} decoding="async" alt="">`;

const vbadge = u => u?.is_verified
  ? `<span class="vbadge" title="Verified" aria-label="Verified">${ICON.verified}</span>`
  : '';

const userLink = u => `<a class="uname" href="#/u/${esc(u.username)}">${esc(u.username)}${vbadge(u)}</a>`;

function timeAgo(iso) {
  const s = Math.max(1, (Date.now() - new Date(iso)) / 1000);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return `${Math.floor(s / 604800)}w`;
}

function formatClockTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatChatDivider(iso) {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  const timeStr = formatClockTime(iso);
  if (sameDay) return `Today ${timeStr}`;
  if (d.toDateString() === yest.toDateString()) return `Yesterday ${timeStr}`;
  const diffDays = (now - d) / 86400000;
  if (diffDays < 6) return `${d.toLocaleDateString([], { weekday: 'short' })} ${timeStr}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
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
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  pinPost: '<svg viewBox="0 0 24 24"><path d="M15.8 3.2 20.8 8.2l-1.5 1.5-1.3-.4-3.7 3.7.8 4.4-1.4 1.4-3.6-3.6-5.2 5.2-1.3-1.3 5.2-5.2-3.6-3.6L6.6 9l4.4.8 3.7-3.7-.4-1.3z"/></svg>',
  reply: '<svg viewBox="0 0 24 24"><path d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z"/></svg>',
  chevLeft: '<svg viewBox="0 0 24 24"><path d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z"/></svg>',
  verified: '<svg viewBox="0 0 24 24"><path class="vb-bg" d="M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81s-1.26 2.52-.8 3.91c-1.31.67-2.2 1.91-2.2 3.34s.89 2.67 2.2 3.34c-.46 1.39-.21 2.9.8 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34z"/><path class="vb-chk" d="M10.1 16.1 6.6 12.6l1.45-1.45 2.05 2.05 5.85-5.85 1.45 1.45z"/></svg>',
  invite: '<svg viewBox="0 0 24 24"><path d="M15 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm-9-2V7H4v3H1v2h3v3h2v-3h3v-2H6zm9 4c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/></svg>',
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
let modalOnClose = null;
function closeModal() {
  const cb = modalOnClose;
  modalOnClose = null;
  $modal.hidden = true;
  $modal.className = 'modal-root';
  $modal.innerHTML = '';
  if (cb) { try { cb(); } catch {} }
}
$modal.addEventListener('click', e => { if (e.target === $modal) closeModal(); });

function bindSheetDrag(sheetEl, onDismiss) {
  let sy = 0, dy = 0, active = false;
  sheetEl.addEventListener('touchstart', e => {
    const grp = e.target.closest('.sheet-group');
    if (grp && grp.scrollTop > 0) return;
    sy = e.touches[0].clientY; dy = 0; active = true;
    sheetEl.style.transition = 'none';
  }, { passive: true });
  sheetEl.addEventListener('touchmove', e => {
    if (!active) return;
    dy = Math.max(0, e.touches[0].clientY - sy);
    if (dy > 4) sheetEl.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  sheetEl.addEventListener('touchend', () => {
    if (!active) return;
    active = false;
    sheetEl.style.transition = 'transform .2s cubic-bezier(.22,1,.36,1)';
    if (dy > 72) {
      sheetEl.style.transform = 'translateY(110%)';
      setTimeout(onDismiss, 160);
    } else {
      sheetEl.style.transform = '';
    }
  }, { passive: true });
}

function openSheet(title, items, { reactions = null } = {}) {
  modalOnClose = null;
  $modal.className = 'modal-root';
  const rxHtml = reactions ? `
    <div class="react-row">
      ${reactions.list.map(em => `<button type="button" data-rx="${esc(em)}" style="${reactions.current === em ? 'background:var(--accent-2-soft)' : ''}">${em}</button>`).join('')}
    </div>` : '';
  $modal.innerHTML = `
    <div class="sheet">
      <div class="sheet-handle"></div>
      <div class="sheet-group">
        ${title ? `<div class="sheet-title">${esc(title)}</div>` : ''}
        ${rxHtml}
        ${items.map((it, i) => `<button type="button" class="sheet-item ${it.danger ? 'danger' : ''}" data-idx="${i}">${esc(it.label)}</button>`).join('')}
      </div>
      <div class="sheet-group">
        <button type="button" class="sheet-item" data-cancel="1">Cancel</button>
      </div>
    </div>`;
  $modal.hidden = false;
  bindSheetDrag($('.sheet', $modal), closeModal);
  $modal.querySelectorAll('[data-rx]').forEach(btn => {
    btn.addEventListener('click', () => {
      const em = btn.dataset.rx;
      closeModal();
      reactions.onPick(reactions.current === em ? null : em);
    });
  });
  $modal.querySelectorAll('.sheet-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = btn.dataset.idx;
      closeModal();
      if (idx !== undefined && items[+idx]?.onClick) items[+idx].onClick();
    });
  });
}

function openModalCard(html, { onClose = null } = {}) {
  modalOnClose = onClose;
  $modal.className = 'modal-root centered';
  $modal.innerHTML = `<div class="modal-card">${html}</div>`;
  $modal.hidden = false;
  return $('.modal-card', $modal);
}

// Styled Retrogram confirmation sheet (replaces ugly Safari confirm() dialogs)
function openConfirm({ title, confirmLabel = 'Confirm', danger = true }) {
  return new Promise(resolve => {
    modalOnClose = null;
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
  el.innerHTML = `<button class="lightbox-close" aria-label="Close">×</button><img ${csrcAttr(src)} alt="">`;
  hydrateCachedImages(el);
  const img = $('img', el);
  let closing = false;
  const rm = (tx = 0) => {
    if (closing) return;
    closing = true;
    img.style.transition = 'transform .2s cubic-bezier(.32,.72,0,1), border-radius .2s ease, opacity .18s ease';
    el.style.transition = 'background .2s ease';
    img.style.transform = `translate3d(${tx}px, 55%, 0) scale(0.55)`;
    img.style.borderRadius = '24px';
    img.style.opacity = '0';
    el.style.background = 'rgba(10, 8, 7, 0)';
    setTimeout(() => el.remove(), 190);
  };
  el.addEventListener('click', e => { if (e.target === el || e.target.closest('.lightbox-close')) rm(); });
  // Smooth swipe-down shrink dismiss (non-passive so iOS never rubber-bands)
  let sx = 0, sy = 0, dx = 0, dy = 0, t0 = 0, dragging = false;
  el.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || closing) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; dy = 0; t0 = Date.now(); dragging = false;
    img.style.transition = 'none';
    el.style.transition = 'none';
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (closing || (!sx && !sy)) return;
    dx = e.touches[0].clientX - sx;
    dy = Math.max(0, e.touches[0].clientY - sy);
    if (dy > 8 && dy > Math.abs(dx) * 0.6) dragging = true;
    if (dragging) {
      e.preventDefault();
      const pct = Math.min(1, dy / 340);
      img.style.transform = `translate3d(${dx * 0.35}px, ${dy}px, 0) scale(${Math.max(0.72, 1 - pct * 0.28)})`;
      img.style.borderRadius = `${Math.min(26, Math.round(6 + dy * 0.12))}px`;
      el.style.background = `rgba(10, 8, 7, ${Math.max(0.08, 0.94 - pct * 0.86).toFixed(3)})`;
    }
  }, { passive: false });
  const endLb = () => {
    if (!dragging) { sx = sy = 0; return; }
    dragging = false;
    const vy = dy / Math.max(16, Date.now() - t0);
    if (dy > 90 || (vy > 0.5 && dy > 38)) {
      haptic('light');
      rm(dx * 0.25);
    } else {
      img.style.transition = 'transform .24s cubic-bezier(.22,1,.36,1), border-radius .24s ease';
      el.style.transition = 'background .22s ease';
      img.style.transform = '';
      img.style.borderRadius = '';
      el.style.background = '';
    }
    sx = sy = 0;
  };
  el.addEventListener('touchend', endLb, { passive: true });
  el.addEventListener('touchcancel', endLb, { passive: true });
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
    const out = renderSquare(src, 320, 'normal', crop);
    const blob = await canvasToBlob(out, 0.82);
    const previewUrl = out.toDataURL('image/jpeg', 0.85);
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
    const blob = await canvasToBlob(renderSquare(src, 800, 'normal', crop), 0.82);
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

function openInviteFriendsModal() {
  const me = api.currentUser();
  const base = `${location.origin}${location.pathname}`;
  const link = me ? `${base}#/u/${me.username}` : base;
  const inviteTitle = me
    ? `Join me on ${APP_NAME}! Follow @${me.username}:`
    : `Join me on ${APP_NAME}!`;
  const card = openModalCard(`
    <h3>Invite Friends</h3>
    <p class="modal-sub">Every account on ${esc(APP_NAME)} is private—share your link so friends can sign up and send you a follow request.</p>
    <div class="invite-link-box" id="inv-link">${esc(link)}</div>
    <div class="row" style="padding:0">
      <button type="button" class="btn" id="inv-copy">Copy Link</button>
      <button type="button" class="btn primary" id="inv-share">Share Invite</button>
    </div>
    <div style="margin-top:8px"><button type="button" class="btn wide" id="inv-close">Done</button></div>`);
  $('#inv-close', card).addEventListener('click', closeModal);
  $('#inv-copy', card).addEventListener('click', async () => {
    haptic('light');
    try { await navigator.clipboard.writeText(`${inviteTitle} ${link}`); toast('Invite link copied!'); }
    catch { toast(link); }
  });
  $('#inv-share', card).addEventListener('click', () => {
    closeModal();
    shareLink(inviteTitle, link);
  });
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
    <p class="modal-sub">You can send posts to your mutuals (people who follow you back).</p>
    <div class="search" style="margin:0 -16px"><input id="dm-find" type="search" placeholder="Search mutuals…" autocomplete="off"></div>
    <div class="modal-list" id="dm-pick-list">${spinner()}</div>
    <input id="dm-note" type="text" maxlength="300" placeholder="Add a message (optional)…" style="width:100%;padding:8px 10px;border:1px solid var(--input-border);border-radius:6px;background:var(--input-bg);color:var(--text);margin-top:8px">
    <div style="margin-top:10px"><button class="btn wide" id="dm-cancel">Cancel</button></div>`);
  $('#dm-cancel', card).addEventListener('click', closeModal);

  const listEl = $('#dm-pick-list', card);
  let allMutuals = [];
  const renderList = users => {
    listEl.innerHTML = users.length
      ? users.map(u => `<button type="button" class="user-row" style="width:100%;background:none;border:0;text-align:left" data-uid="${esc(u.id)}">
          ${avatar(u, 36)}<span style="flex:1;min-width:0"><b class="uname-wrap">${esc(u.username)}${vbadge(u)}</b><small>${esc(u.full_name || '')}</small></span>
          <span class="btn sm primary">Send</span></button>`).join('')
      : '<div class="empty small"><p>No mutuals found yet. Follow each other to Direct message!</p></div>';
    hydrateCachedImages(listEl);
  };

  try {
    allMutuals = await api.getMutuals();
    renderList(allMutuals);
  } catch { renderList([]); }

  $('#dm-find', card).addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    renderList(!q ? allMutuals : allMutuals.filter(u =>
      u.username.toLowerCase().includes(q) || (u.full_name || '').toLowerCase().includes(q)
    ));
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
      <label>Location<input id="ep-loc" type="text" maxlength="80" value="${esc(post.location || '')}" placeholder="Add location (city, neighborhood, or place)"></label>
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
      const locVal = $('#ep-loc', card).value.trim();
      const updated = await api.updatePost(post.id, {
        caption: $('#ep-cap', card).value.trim(),
        location: locVal,
      });
      if (locVal) saveRecentLocation(locVal);
      postCache.set(updated.id, updated);
      closeModal();
      haptic('success');
      toast('Post updated');
      if (articleEl) {
        const isFull = location.hash === `#/p/${updated.id}`;
        articleEl.outerHTML = postCard(updated, { full: isFull });
        hydrateCachedImages($view);
      }
    } catch (err) { toast(err.message); }
  });
}

function openPickUserModal(title, onPick, { mutualsOnly = false } = {}) {
  const card = openModalCard(`
    <h3>${esc(title)}</h3>
    ${mutualsOnly ? '<p class="modal-sub">Only mutuals (people who follow you back) can be messaged.</p>' : ''}
    <div class="search" style="margin:0 -16px"><input id="pu-find" type="search" placeholder="${mutualsOnly ? 'Search mutuals…' : 'Search by username or name…'}" autocomplete="off"></div>
    <div class="modal-list" id="pu-list">${spinner()}</div>
    <div style="margin-top:10px"><button class="btn wide" id="pu-cancel">Cancel</button></div>`);
  $('#pu-cancel', card).addEventListener('click', closeModal);
  const listEl = $('#pu-list', card);
  const me = api.currentUser();
  let allMutuals = [];
  let currentUsers = [];
  const draw = users => {
    currentUsers = users.filter(u => u.id !== me.id);
    listEl.innerHTML = currentUsers.length
      ? currentUsers.map((u, i) => `<button type="button" class="user-row" style="width:100%;background:none;border:0;text-align:left" data-i="${i}">
          ${avatar(u, 36)}<span><b class="uname-wrap">${esc(u.username)}${vbadge(u)}</b><small>${esc(u.full_name || '')}</small></span></button>`).join('')
      : `<div class="empty small"><p>${mutualsOnly ? 'No mutuals found yet. Follow each other to message!' : 'No matches.'}</p></div>`;
    hydrateCachedImages(listEl);
  };
  if (mutualsOnly) {
    api.getMutuals().then(m => { allMutuals = m; draw(m); }).catch(() => draw([]));
  } else {
    Promise.all([api.getFollowing(me.id), api.getSuggestedUsers(10)]).then(([f, s]) => {
      const seen = new Set();
      draw([...f, ...s].filter(u => !seen.has(u.id) && seen.add(u.id)));
    }).catch(() => draw([]));
  }

  let t;
  $('#pu-find', card).addEventListener('input', e => {
    const q = e.target.value.trim();
    if (mutualsOnly) {
      const ql = q.toLowerCase();
      draw(!ql ? allMutuals : allMutuals.filter(u => u.username.toLowerCase().includes(ql) || (u.full_name || '').toLowerCase().includes(ql)));
      return;
    }
    clearTimeout(t);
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
// Shared Music Audio Controller (Persistent <audio> for iOS Safari / Home Screen PWA)
// ---------------------------------------------------------------
let sharedAudio = null, activeAudioUrl = '', activeAudioBtn = null, activeAudioIdle = '♪ Play';

function getSharedAudio() {
  if (!sharedAudio) {
    sharedAudio = document.createElement('audio');
    sharedAudio.setAttribute('playsinline', '');
    sharedAudio.setAttribute('webkit-playsinline', '');
    sharedAudio.preload = 'auto';
    sharedAudio.hidden = true;
    sharedAudio.addEventListener('ended', stopAllMusic);
    sharedAudio.addEventListener('error', () => {
      if (!activeAudioUrl) return;
      stopAllMusic();
      toast('Couldn’t play song preview.');
    });
    document.body.appendChild(sharedAudio);
  }
  return sharedAudio;
}

function stopAllMusic() {
  if (sharedAudio) {
    try { sharedAudio.pause(); sharedAudio.currentTime = 0; } catch {}
  }
  if (activeAudioBtn) {
    activeAudioBtn.classList.remove('playing');
    activeAudioBtn.textContent = activeAudioIdle;
    activeAudioBtn = null;
  }
  activeAudioUrl = '';
}

function toggleMusicPreview(url, btn, playingHtml = '<span class="eq-bars"><i></i><i></i><i></i></span> Playing', idleText = '♪ Play') {
  const cleanUrl = (url || '').replace(/^http:\/\//i, 'https://');
  if (!cleanUrl) return toast('No audio preview available for this track.');
  if (activeAudioUrl === cleanUrl && sharedAudio && !sharedAudio.paused) {
    stopAllMusic();
    return;
  }
  stopAllMusic();
  const audio = getSharedAudio();
  audio.volume = 0.9;
  audio.src = cleanUrl;
  activeAudioUrl = cleanUrl;
  activeAudioBtn = btn || null;
  activeAudioIdle = idleText;
  if (btn) {
    btn.classList.add('playing');
    btn.innerHTML = playingHtml;
  }
  const p = audio.play();
  if (p && typeof p.catch === 'function') {
    p.catch(() => { stopAllMusic(); toast('Tap again to play preview.'); });
  }
}

// ---------------------------------------------------------------
// Real User Location Helpers (GPS + Reverse Geocode + Live Place Search)
// ---------------------------------------------------------------
const LOC_RECENTS_KEY = 'retrogram-recent-locs';
let cachedUserCoords = null;
let cachedNearbyPlaces = null;

function getRecentLocations() {
  try { return JSON.parse(localStorage.getItem(LOC_RECENTS_KEY) || '[]'); } catch { return []; }
}
function saveRecentLocation(loc) {
  const clean = (loc || '').trim();
  if (!clean) return;
  try {
    const next = [clean, ...getRecentLocations().filter(x => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
    localStorage.setItem(LOC_RECENTS_KEY, JSON.stringify(next));
  } catch {}
}

function buildPlaceCandidates(geo) {
  if (!geo) return [];
  const out = [];
  const add = s => {
    const c = (s || '').trim();
    if (c && !out.some(x => x.toLowerCase() === c.toLowerCase())) out.push(c);
  };
  const loc = geo.locality || '';
  const city = geo.city || '';
  const state = geo.principalSubdivision || '';
  const country = geo.countryName || '';
  if (loc && city && loc.toLowerCase() !== city.toLowerCase()) add(`${loc}, ${city}`);
  if (city && state && city.toLowerCase() !== state.toLowerCase()) add(`${city}, ${state}`);
  else if (loc && state && loc.toLowerCase() !== state.toLowerCase()) add(`${loc}, ${state}`);
  if (city && country) add(`${city}, ${country}`);
  else if (state && country) add(`${state}, ${country}`);
  // Include clean nearby named areas (skipping bureaucratic administrative labels like taluk/county)
  const admin = geo.localityInfo?.administrative || [];
  for (const a of admin.slice().reverse()) {
    if (a?.name && a.order >= 6 && a.order <= 10 && !/\b(taluk|tehsil|subdistrict|district|county|municipality)\b/i.test(a.name)) {
      add(state && a.name !== state ? `${a.name}, ${state}` : a.name);
    }
  }
  return out.slice(0, 5);
}

async function detectUserLocations({ askGps = true } = {}) {
  let lat = cachedUserCoords?.lat ?? null;
  let lon = cachedUserCoords?.lon ?? null;

  if (askGps && lat === null && navigator.geolocation) {
    try {
      const pos = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false, timeout: 7000, maximumAge: 300000,
        });
      });
      lat = pos.coords.latitude;
      lon = pos.coords.longitude;
      cachedUserCoords = { lat, lon };
    } catch {}
  }

  // Primary: BigDataCloud free client-side CORS reverse geocode (works with GPS coords OR automatic IP lookup!)
  try {
    const qs = (lat !== null && lon !== null)
      ? `latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&localityLanguage=en`
      : `localityLanguage=en`;
    const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?${qs}`);
    if (res.ok) {
      const data = await res.json();
      const places = buildPlaceCandidates(data);
      if (places.length) {
        cachedNearbyPlaces = places;
        return places;
      }
    }
  } catch {}

  // Fallback: OpenStreetMap Nominatim (when GPS coords are available)
  if (lat !== null && lon !== null) {
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}`);
      if (res.ok) {
        const d = await res.json();
        const a = d.address || {};
        const city = a.city || a.town || a.village || a.suburb || a.county || '';
        const state = a.state || a.region || '';
        const country = a.country || '';
        const hood = a.neighbourhood || a.suburb || '';
        const out = [];
        if (hood && city && hood !== city) out.push(`${hood}, ${city}`);
        if (city && state) out.push(`${city}, ${state}`);
        if (city && country) out.push(`${city}, ${country}`);
        if (out.length) {
          cachedNearbyPlaces = out;
          return out;
        }
      }
    } catch {}
  }
  return [];
}

async function searchRealPlaces(q) {
  const clean = (q || '').trim();
  if (clean.length < 2) return [];
  const bias = cachedUserCoords ? `&lat=${cachedUserCoords.lat}&lon=${cachedUserCoords.lon}` : '';
  const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(clean)}&limit=5${bias}`);
  if (!res.ok) return [];
  const json = await res.json();
  const seen = new Set();
  const out = [];
  for (const f of (json.features || [])) {
    const p = f.properties || {};
    const parts = [p.name, p.city && p.city !== p.name ? p.city : '', p.state || p.country || ''].filter(Boolean);
    const label = parts.slice(0, 2).join(', ');
    if (label && !seen.has(label.toLowerCase())) {
      seen.add(label.toLowerCase());
      out.push({ label, sub: [p.city, p.state, p.country].filter(Boolean).join(', ') });
    }
  }
  return out;
}

// ---------------------------------------------------------------
// v5 Modals: Music Picker, Save Collection, Stories, Highlights, Notes, Group Chat
// ---------------------------------------------------------------
function openMusicPickerModal(onPick) {
  stopAllMusic();
  const card = openModalCard(`
    <h3>Add Music ♪</h3>
    <p class="modal-sub">Search songs for a 30-second audio preview on your post or story.</p>
    <div class="search" style="margin:0 -16px"><input id="mus-q" type="search" placeholder="Search song or artist…" autocomplete="off"></div>
    <div class="loc-quick" id="mus-quick" style="margin-top:8px">
      <button type="button" data-mq="Daft Punk">Daft Punk</button>
      <button type="button" data-mq="Arctic Monkeys">Arctic Monkeys</button>
      <button type="button" data-mq="Frank Ocean">Frank Ocean</button>
      <button type="button" data-mq="Lana Del Rey">Lana Del Rey</button>
      <button type="button" data-mq="Tame Impala">Tame Impala</button>
    </div>
    <div class="modal-list" id="mus-list"><div class="empty small"><p>Search any song or pick an artist above.</p></div></div>
    <div style="margin-top:10px"><button type="button" class="btn wide" id="mus-cancel">Cancel</button></div>`);

  const listEl = $('#mus-list', card);
  const qInp = $('#mus-q', card);
  let tracks = [];

  const run = async term => {
    const q = term.trim();
    if (!q) return;
    listEl.innerHTML = spinner();
    try {
      tracks = await api.searchMusic(q);
      listEl.innerHTML = tracks.length
        ? tracks.map((tr, i) => `
          <div class="song-row">
            <img src="${esc(tr.artworkUrl || DEFAULT_AVATAR)}" alt="">
            <div class="song-row-info"><b>${esc(tr.track)}</b><small>${esc(tr.artist)}</small></div>
            <button type="button" class="btn sm" data-mplay="${i}">▶</button>
            <button type="button" class="btn sm primary" data-muse="${i}">Use</button>
          </div>`).join('')
        : '<div class="empty small"><p>No songs with previews found.</p></div>';
    } catch (err) {
      listEl.innerHTML = `<div class="empty small"><p>${esc(err.message)}</p></div>`;
    }
  };

  let timer = 0;
  qInp.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => run(qInp.value), 320);
  });
  qInp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); run(qInp.value); qInp.blur(); }
  });
  // Auto-load popular songs immediately so music appears right away on open!
  run('Top Hits');
  $('#mus-quick', card).addEventListener('click', e => {
    const b = e.target.closest('[data-mq]');
    if (!b) return;
    qInp.value = b.dataset.mq;
    run(b.dataset.mq);
  });
  listEl.addEventListener('click', e => {
    const pb = e.target.closest('[data-mplay]');
    if (pb) {
      const tr = tracks[+pb.dataset.mplay];
      if (tr) toggleMusicPreview(tr.previewUrl, pb, '❚❚', '▶');
      return;
    }
    const ub = e.target.closest('[data-muse]');
    if (ub) {
      const tr = tracks[+ub.dataset.muse];
      stopAllMusic();
      closeModal();
      haptic('light');
      if (tr) onPick(tr);
    }
  });
  $('#mus-cancel', card).addEventListener('click', () => { stopAllMusic(); closeModal(); });
}

async function openSaveCollectionModal(post, articleEl) {
  const card = openModalCard(`
    <h3>Save to Collection</h3>
    <p class="modal-sub">Organize your saved posts into folders.</p>
    <div id="sc-pills" style="display:flex;flex-wrap:wrap;gap:7px;margin-bottom:12px">${spinner()}</div>
    <form class="form" id="sc-form" style="padding:0">
      <label>Or create a new collection
        <input id="sc-new" type="text" maxlength="40" placeholder="e.g. Travel, Outfits, Recipes">
      </label>
      <div class="row" style="padding:0">
        <button type="button" class="btn" id="sc-cancel">Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>`);
  $('#sc-cancel', card).addEventListener('click', closeModal);

  const saveTo = async col => {
    const clean = (col || 'All Saved').trim() || 'All Saved';
    try {
      await api.bookmark(post.id, clean);
      post.bookmarked_by_me = true;
      post.saved_collection = clean;
      if (articleEl) $('.save', articleEl)?.classList.add('on');
      closeModal();
      haptic('success');
      toast(`Saved to "${clean}"`);
    } catch (err) { toast(err.message); }
  };

  try {
    const { collections } = await api.getSavedPosts();
    const names = [...new Set(['All Saved', ...collections.map(c => c.name), 'Favorites', 'Inspiration'])];
    $('#sc-pills', card).innerHTML = names.map(name => `
      <button type="button" class="col-pill ${post.saved_collection === name ? 'on' : ''}" data-col="${esc(name)}">${esc(name)}</button>`).join('');
  } catch {
    $('#sc-pills', card).innerHTML = '<button type="button" class="col-pill on" data-col="All Saved">All Saved</button>';
  }
  $('#sc-pills', card).addEventListener('click', e => {
    const b = e.target.closest('[data-col]');
    if (b) saveTo(b.dataset.col);
  });
  $('#sc-form', card).addEventListener('submit', e => {
    e.preventDefault();
    saveTo($('#sc-new', card).value);
  });
}

function openCreateStoryModal(onCreated) {
  let src = null, filter = 'normal', music = null;
  const crop = { zoom: 1, x: 0.5, y: 0.5 };
  const STORY_FILTERS = ['normal', 'clarendon', 'warm', 'valencia', 'lofi', 'nashville', 'aden', 'bw'];

  const card = openModalCard(`
    <h3>Share to Your Story</h3>
    <p class="modal-sub">Disappears after 24 hours unless added to a Profile Highlight.</p>
    <input type="file" id="st-file" accept="image/*" hidden>
    <div id="st-pick" style="text-align:center;padding:18px 0">
      <button type="button" class="btn primary" id="st-choose">Choose Photo</button>
    </div>
    <div id="st-edit" hidden>
      <div class="crop-circle-wrap" id="st-wrap" style="width:260px;height:260px">
        <canvas id="st-cv" width="480" height="480"></canvas>
      </div>
      <div class="loc-quick" id="st-filters" style="margin-bottom:10px">
        ${STORY_FILTERS.map(k => `<button type="button" data-sf="${k}" style="${k === 'normal' ? 'border-color:var(--accent-2);color:var(--accent-2);font-weight:bold' : ''}">${esc(FILTERS[k]?.label || k)}</button>`).join('')}
      </div>
      <div class="form" style="padding:0;gap:10px">
        <input id="st-cap" type="text" maxlength="160" placeholder="Add a story caption…">
        <div id="st-mus-slot">
          <button type="button" class="btn sm" id="st-add-mus">♪ Add Music</button>
        </div>
        <label class="toggle-row" style="padding:2px 0">
          <span>Close Friends Only<small>Share with green ring to your Close Friends list</small></span>
          <input type="checkbox" class="ios-switch" id="st-cf">
        </label>
        <div class="row" style="padding:0">
          <button type="button" class="btn" id="st-cancel">Cancel</button>
          <button type="button" class="btn primary" id="st-share">Share Story</button>
        </div>
      </div>
    </div>`);

  const cv = $('#st-cv', card);
  const draw = () => {
    if (!src) return;
    const c = renderSquare(src, 480, filter, crop);
    cv.getContext('2d').drawImage(c, 0, 0);
  };
  const renderMusSlot = () => {
    const slot = $('#st-mus-slot', card);
    if (!music) {
      slot.innerHTML = '<button type="button" class="btn sm" id="st-add-mus">♪ Add Music</button>';
      $('#st-add-mus', slot).addEventListener('click', pickMus);
    } else {
      slot.innerHTML = `<div class="music-picked">
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>♪ ${esc(music.track)}</b> — ${esc(music.artist)}</span>
        <button type="button" class="link-btn" id="st-rm-mus" style="color:var(--like)">Remove</button>
      </div>`;
      $('#st-rm-mus', slot).addEventListener('click', () => { music = null; renderMusSlot(); });
    }
  };
  const pickMus = () => {
    // Save current card values then re-attach music picker inline inside a temporary overlay
    const overlay = document.createElement('div');
    overlay.className = 'modal-root centered';
    overlay.style.zIndex = '130';
    overlay.innerHTML = `<div class="modal-card">
      <h3>Add Story Music ♪</h3>
      <div class="search" style="margin:0 -16px"><input id="sm-q" type="search" placeholder="Search song or artist…" autocomplete="off"></div>
      <div class="modal-list" id="sm-list"><div class="empty small"><p>Type a song or artist name.</p></div></div>
      <div style="margin-top:10px"><button type="button" class="btn wide" id="sm-close">Back</button></div>
    </div>`;
    document.body.appendChild(overlay);
    const listEl = $('#sm-list', overlay);
    let tracks = [], tmr = 0;
    $('#sm-q', overlay).addEventListener('input', e => {
      clearTimeout(tmr);
      const q = e.target.value.trim();
      if (!q) return;
      tmr = setTimeout(async () => {
        listEl.innerHTML = spinner();
        try {
          tracks = await api.searchMusic(q);
          listEl.innerHTML = tracks.length ? tracks.map((tr, i) => `
            <div class="song-row">
              <img src="${esc(tr.artworkUrl || DEFAULT_AVATAR)}" alt="">
              <div class="song-row-info"><b>${esc(tr.track)}</b><small>${esc(tr.artist)}</small></div>
              <button type="button" class="btn sm" data-smp="${i}">▶</button>
              <button type="button" class="btn sm primary" data-smu="${i}">Use</button>
            </div>`).join('') : '<div class="empty small"><p>No songs found.</p></div>';
        } catch (err) { listEl.innerHTML = `<div class="empty small"><p>${esc(err.message)}</p></div>`; }
      }, 300);
    });
    listEl.addEventListener('click', e => {
      const pb = e.target.closest('[data-smp]');
      if (pb) {
        const tr = tracks[+pb.dataset.smp];
        if (tr) toggleMusicPreview(tr.previewUrl, pb, '❚❚', '▶');
        return;
      }
      const b = e.target.closest('[data-smu]');
      if (!b) return;
      stopAllMusic();
      music = tracks[+b.dataset.smu];
      overlay.remove();
      renderMusSlot();
    });
    $('#sm-close', overlay).addEventListener('click', () => { stopAllMusic(); overlay.remove(); });
  };

  $('#st-choose', card).addEventListener('click', () => $('#st-file', card).click());
  $('#st-file', card).addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    try { src = await loadImage(f); } catch (err) { return toast(err.message); }
    $('#st-pick', card).hidden = true;
    $('#st-edit', card).hidden = false;
    draw();
    bindPanPinch($('#st-wrap', card), () => src, crop, draw);
    renderMusSlot();
  });
  $('#st-filters', card).addEventListener('click', e => {
    const b = e.target.closest('[data-sf]');
    if (!b) return;
    filter = b.dataset.sf;
    $('#st-filters', card).querySelectorAll('button').forEach(x => {
      x.style.borderColor = x === b ? 'var(--accent-2)' : '';
      x.style.color = x === b ? 'var(--accent-2)' : '';
      x.style.fontWeight = x === b ? 'bold' : '';
    });
    draw();
  });
  $('#st-cancel', card).addEventListener('click', closeModal);
  $('#st-share', card).addEventListener('click', async e => {
    if (!src) return;
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Sharing…';
    try {
      const blob = await canvasToBlob(renderSquare(src, 960, filter, crop), 0.82);
      await api.createStory({
        blob,
        caption: $('#st-cap', card).value.trim(),
        filter,
        music,
        closeFriendsOnly: $('#st-cf', card).checked,
      });
      closeModal();
      haptic('success');
      toast('Story shared for 24h!');
      onCreated?.();
    } catch (err) {
      toast(err.message);
      btn.disabled = false; btn.textContent = 'Share Story';
    }
  });
}

function openStoryViewer(groups, startGroupIdx = 0, { isHighlight = false, highlightId = null, onChange = null } = {}) {
  if (!groups.length) return;
  stopAllMusic();
  const me = api.currentUser();
  let gIdx = startGroupIdx;
  let sIdx = 0;
  // Start on first unseen story in this group (unless highlight)
  if (!isHighlight) {
    const firstUnseen = groups[gIdx]?.stories.findIndex(s => !s.seen);
    if (firstUnseen > 0) sIdx = firstUnseen;
  }

  const root = document.createElement('div');
  root.className = 'story-viewer';
  document.body.appendChild(root);

  let timer = 0, paused = false, remainingMs = 5500, startedAt = 0, closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    stopAllMusic();
    root.remove();
  };
  const dismissAnimated = (tx = 0) => {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    stopAllMusic();
    const card = $('#sv-card', root);
    root.style.transition = 'background .22s ease';
    root.style.background = 'rgba(10, 9, 8, 0)';
    if (card) {
      card.style.transition = 'transform .22s cubic-bezier(.32, .72, 0, 1), border-radius .22s ease, opacity .2s ease';
      card.style.transform = `translate3d(${Math.round(tx)}px, 52%, 0) scale(0.44)`;
      card.style.borderRadius = '36px';
      card.style.opacity = '0';
    }
    setTimeout(() => root.remove(), 210);
  };

  const pauseStory = (hideChrome = false) => {
    if (paused) return;
    paused = true;
    clearTimeout(timer);
    remainingMs = Math.max(400, remainingMs - (Date.now() - startedAt));
    root.classList.add(hideChrome ? 'holding' : 'paused');
  };
  const resumeStory = () => {
    if (!paused) return;
    paused = false;
    root.classList.remove('holding', 'paused');
    startedAt = Date.now();
    timer = setTimeout(() => advance(1), remainingMs);
  };

  const advance = dir => {
    clearTimeout(timer);
    stopAllMusic();
    paused = false;
    root.classList.remove('holding', 'paused');
    const g = groups[gIdx];
    if (dir > 0) {
      if (sIdx + 1 < g.stories.length) { sIdx++; render(); }
      else if (gIdx + 1 < groups.length) { gIdx++; sIdx = 0; render(); }
      else close();
    } else {
      if (sIdx > 0) { sIdx--; render(); }
      else if (gIdx > 0) { gIdx--; sIdx = Math.max(0, groups[gIdx].stories.length - 1); render(); }
      else render();
    }
  };

  const startTimer = () => {
    clearTimeout(timer);
    remainingMs = 5500;
    if (paused) return;
    startedAt = Date.now();
    timer = setTimeout(() => advance(1), remainingMs);
  };

  const render = () => {
    clearTimeout(timer);
    stopAllMusic();
    const g = groups[gIdx];
    const s = g?.stories?.[sIdx];
    if (!s) return close();
    const isMine = me && g.user.id === me.id;
    if (!isHighlight && !isMine && !s.seen) {
      s.seen = true;
      api.markStoryViewed(s.id).catch(() => {});
    }

    const musHtml = s.music ? `
      <button type="button" class="music-btn" id="sv-mus" style="position:static;margin-left:auto;margin-right:4px">♪ ${esc(s.music.track)}</button>` : '';

    root.innerHTML = `<div class="sv-card" id="sv-card">
      <div class="sv-bars">
        ${g.stories.map((_, i) => `<div class="sv-bar ${i < sIdx ? 'done' : i === sIdx ? 'active' : ''}"><i></i></div>`).join('')}
      </div>
      <div class="sv-head">
        <a href="#/u/${esc(g.user.username)}" id="sv-prof" style="display:flex;align-items:center;gap:8px;color:#fffaf3">
          ${avatar(g.user, 32)}
          <div><b>${esc(g.user.username)}${vbadge(g.user)}</b> <span style="opacity:.7;font-size:12px">${timeAgo(s.created_at)}</span></div>
        </a>
        ${s.close_friends_only ? '<span class="sv-cf-pill">★ Close Friends</span>' : ''}
        ${musHtml}
        <button type="button" class="sv-close" id="sv-close" aria-label="Close">×</button>
      </div>
      <div class="sv-stage">
        <img ${csrcAttr(s.image_url)} decoding="async" alt="">
        <div class="sv-tap-l" id="sv-prev"></div>
        <div class="sv-tap-r" id="sv-next"></div>
        ${s.caption ? `<div class="sv-caption">${esc(s.caption)}</div>` : ''}
      </div>
      <div class="sv-foot" id="sv-foot">
        ${isMine ? `
          ${!isHighlight ? '<button type="button" class="btn sm" id="sv-views">👁 Seen by</button>' : ''}
          ${!isHighlight ? '<button type="button" class="btn sm" id="sv-add-hl">★ Highlight</button>' : ''}
          <button type="button" class="btn sm danger" id="sv-del" style="margin-left:auto">${isHighlight ? 'Delete Highlight' : 'Delete'}</button>
        ` : `
          <form id="sv-reply-form" style="display:flex;flex:1;gap:7px;align-items:center">
            <input id="sv-reply" type="text" maxlength="400" placeholder="Reply to @${esc(g.user.username)}…" autocomplete="off">
            <button type="submit" class="btn sm primary">Send</button>
          </form>
          <div class="sv-reacts">
            ${['❤️', '🔥', '😂'].map(em => `<button type="button" data-srx="${em}">${em}</button>`).join('')}
          </div>
        `}
      </div>
    </div>`;

    // Hydrate cached story image & prefetch the next story so tapping forward is 0ms instant!
    hydrateCachedImages(root);
    const nextStory = g.stories[sIdx + 1] || groups[gIdx + 1]?.stories?.[0];
    if (nextStory?.image_url) prefetchUrls([nextStory.image_url]);

    // Force bar animation restart
    const activeBar = $('.sv-bar.active', root);
    if (activeBar) {
      activeBar.classList.remove('active');
      void activeBar.offsetWidth;
      activeBar.classList.add('active');
    }

    const openSeenByModal = async () => {
      pauseStory(false);
      const views = await api.getStoryViews(s.id).catch(() => []);
      if (closing) return;
      const mcard = openModalCard(`
        <h3>Seen by (${views.length})</h3>
        <div class="modal-list">${views.length
          ? views.map(v => `<a class="user-row" href="#/u/${esc(v.user.username)}" data-sv-go="1">${avatar(v.user, 34)}<span><b class="uname-wrap">${esc(v.user.username)}${vbadge(v.user)}</b><small>${timeAgo(v.viewed_at)}</small></span></a>`).join('')
          : '<div class="empty small"><p>No viewers yet.</p></div>'}</div>
        <div style="margin-top:10px"><button class="btn wide" id="svv-ok">Close</button></div>`, { onClose: resumeStory });
      hydrateCachedImages(mcard);
      mcard.querySelectorAll('[data-sv-go]').forEach(a => a.addEventListener('click', () => { closeModal(); close(); }));
      $('#svv-ok', mcard).addEventListener('click', closeModal);
    };

    $('#sv-close', root).addEventListener('click', () => dismissAnimated(0));
    $('#sv-prof', root).addEventListener('click', close);

    // Instagram-style Story gestures:
    // - Swipe DOWN anywhere on card/stage to shrink with rounded corners over Home feed and dismiss
    // - Swipe UP on your own story to open "Seen by"
    // - Swipe LEFT/RIGHT to jump between friends' stories
    // - Press & hold to pause & hide chrome; tap left/right edges to step stories
    const svCard = $('#sv-card', root);
    const stage = $('.sv-stage', root);
    let sx = 0, sy = 0, dx = 0, dy = 0, t0 = 0, holdT = 0;
    let axis = null, didHold = false, lastTouchEnd = 0, touchActive = false;

    const springBack = () => {
      svCard.style.transition = 'transform .26s cubic-bezier(.22, 1, .36, 1), border-radius .24s ease, opacity .2s ease';
      root.style.transition = 'background .24s ease';
      svCard.style.transform = '';
      svCard.style.borderRadius = '';
      svCard.style.opacity = '';
      root.style.background = '';
    };

    svCard.addEventListener('touchstart', e => {
      if (e.touches.length !== 1 || closing || !$modal.hidden) return;
      if (e.target.closest('.sv-foot, button, a, input, form')) return;
      touchActive = true;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      dx = 0; dy = 0; t0 = Date.now(); axis = null; didHold = false;
      svCard.style.transition = 'none';
      root.style.transition = 'none';
      holdT = setTimeout(() => { didHold = true; pauseStory(true); }, 200);
    }, { passive: true });

    svCard.addEventListener('touchmove', e => {
      if (!touchActive || closing) return;
      dx = e.touches[0].clientX - sx;
      dy = e.touches[0].clientY - sy;
      if (!axis && Math.hypot(dx, dy) > 10) {
        clearTimeout(holdT);
        if (Math.abs(dy) >= Math.abs(dx)) {
          axis = dy >= 0 ? 'down' : 'up';
        } else {
          axis = 'x';
        }
        pauseStory(false);
      }
      if (axis === 'down') {
        e.preventDefault();
        const pullY = Math.max(0, dy);
        const pct = Math.min(1, pullY / 340);
        const scale = Math.max(0.72, 1 - pct * 0.28);
        const radius = Math.min(34, Math.round(pullY * 0.18));
        svCard.style.transform = `translate3d(${Math.round(dx * 0.32)}px, ${Math.round(pullY)}px, 0) scale(${scale.toFixed(3)})`;
        svCard.style.borderRadius = `${radius}px`;
        root.style.background = `rgba(10, 9, 8, ${Math.max(0.08, 1 - pct * 0.92).toFixed(3)})`;
      } else if (axis === 'up' && isMine && !isHighlight) {
        e.preventDefault();
        const lift = Math.max(-34, Math.min(0, dy * 0.28));
        svCard.style.transform = `translate3d(0, ${Math.round(lift)}px, 0)`;
      } else if (axis === 'x') {
        e.preventDefault();
        const scale = Math.max(0.94, 1 - Math.abs(dx) / 2400);
        const radius = Math.min(20, Math.round(Math.abs(dx) * 0.1));
        svCard.style.transform = `translate3d(${Math.round(dx * 0.44)}px, 0, 0) scale(${scale.toFixed(3)})`;
        svCard.style.borderRadius = `${radius}px`;
      }
    }, { passive: false });

    const endTouch = e => {
      if (!touchActive) return;
      touchActive = false;
      clearTimeout(holdT);
      lastTouchEnd = Date.now();
      const dt = Math.max(16, Date.now() - t0);
      if (didHold) {
        springBack();
        resumeStory();
        return;
      }
      if (axis === 'down') {
        const vy = dy / dt;
        if (dy > 95 || (vy > 0.52 && dy > 40)) {
          haptic('light');
          dismissAnimated(dx * 0.25);
        } else {
          springBack();
          resumeStory();
        }
        return;
      }
      if (axis === 'up') {
        springBack();
        if (isMine && !isHighlight && dy < -55) {
          haptic('light');
          openSeenByModal();
        } else {
          resumeStory();
        }
        return;
      }
      if (axis === 'x') {
        const vx = Math.abs(dx) / dt;
        if (Math.abs(dx) > 56 || (vx > 0.5 && Math.abs(dx) > 28)) {
          if (dx < 0) {
            if (gIdx + 1 < groups.length) { gIdx++; sIdx = 0; render(); }
            else dismissAnimated(-40);
          } else {
            if (gIdx > 0) { gIdx--; sIdx = 0; render(); }
            else { springBack(); resumeStory(); }
          }
        } else {
          springBack();
          resumeStory();
        }
        return;
      }
      // Clean single tap on stage: left 34% = previous, right 66% = next
      if (e.type === 'touchend' && e.target.closest('.sv-stage')) {
        const rect = stage.getBoundingClientRect();
        if (sx - rect.left < rect.width * 0.34) advance(-1);
        else advance(1);
      }
    };
    svCard.addEventListener('touchend', endTouch, { passive: true });
    svCard.addEventListener('touchcancel', endTouch, { passive: true });

    // Desktop mouse tap fallback (ignored right after touch)
    stage.addEventListener('click', e => {
      if (Date.now() - lastTouchEnd < 500 || closing) return;
      const rect = stage.getBoundingClientRect();
      if (e.clientX - rect.left < rect.width * 0.34) advance(-1);
      else advance(1);
    });

    const musBtn = $('#sv-mus', root);
    if (musBtn && s.music?.previewUrl) {
      musBtn.addEventListener('click', () => toggleMusicPreview(s.music.previewUrl, musBtn, `<span class="eq-bars"><i></i><i></i><i></i></span> ${esc(s.music.track)}`, `♪ ${s.music.track}`));
    }

    if (isMine) {
      $('#sv-views', root)?.addEventListener('click', openSeenByModal);

      $('#sv-add-hl', root)?.addEventListener('click', async () => {
        pauseStory(false);
        const hls = await api.getHighlights(me.id).catch(() => []);
        if (closing) return;
        const mcard = openModalCard(`
          <h3>Add to Highlight</h3>
          ${hls.length ? `<div class="modal-list">${hls.map(h => `
            <button type="button" class="user-row" style="width:100%;background:none;border:0;text-align:left" data-hlid="${esc(h.id)}">
              <img class="avatar" width="36" height="36" ${csrcAttr(h.cover_url || s.image_url)} alt="">
              <span><b>${esc(h.title)}</b><small>${plural(h.stories.length, 'story')}</small></span>
            </button>`).join('')}</div>` : ''}
          <form class="form" id="svhl-new" style="padding:10px 0 0">
            <label>Or create new highlight<input id="svhl-title" type="text" maxlength="32" placeholder="e.g. Travel, Summer, Friends"></label>
            <div class="row" style="padding:0">
              <button type="button" class="btn" id="svhl-cancel">Cancel</button>
              <button type="submit" class="btn primary">Create</button>
            </div>
          </form>`, { onClose: resumeStory });
        hydrateCachedImages(mcard);
        mcard.addEventListener('click', async ev => {
          const b = ev.target.closest('[data-hlid]');
          if (!b) return;
          try {
            await api.addStoryToHighlight(b.dataset.hlid, s.id);
            closeModal(); toast('Added to highlight!');
          } catch (err) { toast(err.message); }
        });
        $('#svhl-cancel', mcard).addEventListener('click', closeModal);
        $('#svhl-new', mcard).addEventListener('submit', async ev => {
          ev.preventDefault();
          const title = $('#svhl-title', mcard).value.trim();
          if (!title) return;
          try {
            await api.createHighlight({ title, storyIds: [s.id], coverUrl: s.image_url });
            closeModal(); toast(`Highlight "${title}" created!`);
          } catch (err) { toast(err.message); }
        });
      });

      $('#sv-del', root)?.addEventListener('click', async () => {
        pauseStory(false);
        if (isHighlight && highlightId) {
          if (!(await openConfirm({ title: 'Delete this highlight from your profile?', confirmLabel: 'Delete Highlight' }))) {
            resumeStory(); return;
          }
          await api.deleteHighlight(highlightId);
          close(); toast('Highlight deleted'); onChange?.();
        } else {
          if (!(await openConfirm({ title: 'Delete this story?', confirmLabel: 'Delete Story' }))) {
            resumeStory(); return;
          }
          await api.deleteStory(s.id);
          close(); toast('Story deleted'); onChange?.();
        }
      });
    } else {
      const rInp = $('#sv-reply', root);
      rInp?.addEventListener('focus', () => pauseStory(false));
      rInp?.addEventListener('blur', () => resumeStory());
      $('#sv-reply-form', root)?.addEventListener('submit', async ev => {
        ev.preventDefault();
        const txt = rInp.value.trim();
        if (!txt) return;
        try {
          await api.sendDirectMessage({ recipientId: g.user.id, body: `Replied to your story: ${txt}` });
          rInp.value = '';
          haptic('success');
          toast(`Reply sent to @${g.user.username}`);
        } catch (err) { toast(err.message); }
      });
      root.querySelectorAll('[data-srx]').forEach(btn => {
        btn.addEventListener('click', async () => {
          try {
            await api.sendDirectMessage({ recipientId: g.user.id, body: `Reacted ${btn.dataset.srx} to your story` });
            haptic('light');
            toast(`Sent ${btn.dataset.srx} to @${g.user.username}`);
          } catch (err) { toast(err.message); }
        });
      });
    }

    startTimer();
  };

  render();
}

async function openCreateHighlightModal(onCreated) {
  const card = openModalCard(`
    <h3>New Profile Highlight</h3>
    <p class="modal-sub">Pick stories to save permanently on your profile.</p>
    <div id="hl-body">${spinner()}</div>`);
  try {
    const stories = await api.getMyAllStories();
    if (!stories.length) {
      $('#hl-body', card).innerHTML = `
        <div class="empty small"><p>Share a story first, then save it here as a Highlight.</p></div>
        <div class="row" style="padding:0">
          <button type="button" class="btn" id="hl-no">Close</button>
          <button type="button" class="btn primary" id="hl-new-st">Share Story</button>
        </div>`;
      $('#hl-no', card).addEventListener('click', closeModal);
      $('#hl-new-st', card).addEventListener('click', () => { closeModal(); openCreateStoryModal(onCreated); });
      return;
    }
    const picked = new Set([stories[0].id]);
    $('#hl-body', card).innerHTML = `
      <form class="form" id="hl-form" style="padding:0">
        <label>Highlight Title<input id="hl-title" type="text" maxlength="32" required placeholder="e.g. Travel, Summer, Friends"></label>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;max-height:220px;overflow-y:auto" id="hl-grid">
          ${stories.map(st => `
            <button type="button" data-sid="${esc(st.id)}" style="position:relative;padding:0;border:2.5px solid ${picked.has(st.id) ? 'var(--accent-2)' : 'transparent'};border-radius:5px;overflow:hidden;background:#111">
              <img src="${esc(st.image_url)}" alt="" style="width:100%;aspect-ratio:1;object-fit:cover">
            </button>`).join('')}
        </div>
        <div class="row" style="padding:0">
          <button type="button" class="btn" id="hl-cancel">Cancel</button>
          <button type="submit" class="btn primary">Create</button>
        </div>
      </form>`;
    $('#hl-cancel', card).addEventListener('click', closeModal);
    $('#hl-grid', card).addEventListener('click', e => {
      const b = e.target.closest('[data-sid]');
      if (!b) return;
      const sid = b.dataset.sid;
      if (picked.has(sid)) picked.delete(sid); else picked.add(sid);
      b.style.borderColor = picked.has(sid) ? 'var(--accent-2)' : 'transparent';
    });
    $('#hl-form', card).addEventListener('submit', async e => {
      e.preventDefault();
      if (!picked.size) return toast('Pick at least one story.');
      const ids = [...picked];
      const cover = stories.find(x => x.id === ids[0])?.image_url;
      try {
        await api.createHighlight({ title: $('#hl-title', card).value.trim(), storyIds: ids, coverUrl: cover });
        closeModal(); haptic('success'); toast('Highlight created!'); onCreated?.();
      } catch (err) { toast(err.message); }
    });
  } catch (err) {
    $('#hl-body', card).innerHTML = errorBox(err.message);
  }
}

function openNoteModal(existingNote, onSaved) {
  const card = openModalCard(`
    <h3>${existingNote ? 'Your Note' : 'Share a Note'}</h3>
    <p class="modal-sub">Short 60-character status visible to friends for 24 hours.</p>
    <form class="form" id="note-form">
      <label><span class="field-head">Note<span class="char-cnt" id="nt-cnt">${(existingNote?.body || '').length} / 60</span></span>
        <input id="nt-body" type="text" maxlength="60" value="${esc(existingNote?.body || '')}" placeholder="Listening to vinyls, grabbing coffee…">
      </label>
      <div class="row" style="padding:0">
        ${existingNote ? '<button type="button" class="btn danger" id="nt-del">Clear</button>' : '<button type="button" class="btn" id="nt-cancel">Cancel</button>'}
        <button type="submit" class="btn primary">Share Note</button>
      </div>
    </form>`);
  const inp = $('#nt-body', card);
  inp.addEventListener('input', () => { $('#nt-cnt', card).textContent = `${inp.value.length} / 60`; });
  $('#nt-cancel', card)?.addEventListener('click', closeModal);
  $('#nt-del', card)?.addEventListener('click', async () => {
    try { await api.clearNote(); closeModal(); toast('Note cleared'); onSaved?.(); }
    catch (err) { toast(err.message); }
  });
  $('#note-form', card).addEventListener('submit', async e => {
    e.preventDefault();
    const v = inp.value.trim();
    if (!v) return toast('Type a short note first.');
    try { await api.setNote(v); closeModal(); haptic('success'); toast('Note shared!'); onSaved?.(); }
    catch (err) { toast(err.message); }
  });
}

function openCreateGroupModal() {
  const selected = new Set();
  const card = openModalCard(`
    <h3>New Group Chat</h3>
    <p class="modal-sub">Add your mutuals (people who follow you back).</p>
    <form class="form" id="grp-form">
      <label>Group Name<input id="grp-name" type="text" maxlength="50" required placeholder="e.g. Weekend Crew"></label>
      <div class="search" style="margin:0 -16px"><input id="grp-find" type="search" placeholder="Search mutuals…" autocomplete="off"></div>
      <div class="modal-list" id="grp-list">${spinner()}</div>
      <div class="row" style="padding:0">
        <button type="button" class="btn" id="grp-cancel">Cancel</button>
        <button type="submit" class="btn primary" id="grp-create">Create Group</button>
      </div>
    </form>`);
  $('#grp-cancel', card).addEventListener('click', closeModal);
  const listEl = $('#grp-list', card);
  let allMutuals = [];
  let users = [];
  const draw = list => {
    users = list;
    listEl.innerHTML = users.length ? users.map(u => `
      <button type="button" class="user-row" style="width:100%;background:none;border:0;text-align:left" data-guid="${esc(u.id)}">
        ${avatar(u, 34)}<span style="flex:1;min-width:0"><b class="uname-wrap">${esc(u.username)}${vbadge(u)}</b><small>${esc(u.full_name || '')}</small></span>
        <span class="btn sm ${selected.has(u.id) ? 'green' : ''}">${selected.has(u.id) ? '✓ Added' : '+ Add'}</span>
      </button>`).join('') : '<div class="empty small"><p>No mutuals found yet. Follow each other to start a group chat!</p></div>';
    hydrateCachedImages(listEl);
  };
  api.getMutuals().then(m => { allMutuals = m; draw(m); }).catch(() => draw([]));

  $('#grp-find', card).addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    draw(!q ? allMutuals : allMutuals.filter(u =>
      u.username.toLowerCase().includes(q) || (u.full_name || '').toLowerCase().includes(q)
    ));
  });
  listEl.addEventListener('click', e => {
    const row = e.target.closest('[data-guid]');
    if (!row) return;
    const uid = row.dataset.guid;
    if (selected.has(uid)) selected.delete(uid); else selected.add(uid);
    draw(users);
  });
  $('#grp-form', card).addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('#grp-name', card).value.trim();
    if (!name) return;
    if (!selected.size) return toast('Pick at least one person for the group.');
    try {
      const g = await api.createGroupChat({ name, memberIds: [...selected] });
      closeModal(); haptic('success'); toast(`Created "${g.name}"`);
      go(`/group/${g.id}`);
    } catch (err) { toast(err.message); }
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
let navDir = null; // 'next' | 'prev' | null (directional slide-in animation)
let pendingEnterCls = 'enter';

function getRootTabs() {
  const me = api.currentUser();
  if (!me) return [];
  return [
    { path: '/', label: 'Home' },
    { path: '/explore', label: 'Explore' },
    { path: '/new', label: 'Share' },
    { path: '/activity', label: 'Activity' },
    { path: `/u/${me.username}`, label: 'Profile' },
  ];
}
function currentPath() {
  let p = location.hash.slice(1) || '/';
  return p.startsWith('/') ? p : '/';
}

function setCleanup(fn) {
  if (routeCleanup) { try { routeCleanup(); } catch {} }
  routeCleanup = fn;
}

function paint(token, html) {
  if (token !== current) return false;
  $view.innerHTML = html;
  hydrateCachedImages($view);
  if (pendingEnterCls) {
    const cls = pendingEnterCls;
    pendingEnterCls = null;
    $view.classList.remove('enter', 'enter-next', 'enter-prev');
    void $view.offsetWidth;
    $view.classList.add(cls);
  }
  return true;
}

const go = (path, dir = null) => {
  if (dir) navDir = dir;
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
  [/^\/group\/([^/]+)$/, viewGroupThread],
  [/^\/close-friends$/, viewCloseFriends],
  [/^\/archive$/, viewArchive],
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
  stopAllMusic();
  document.body.classList.remove('dm-screen', 'kb-open');
  document.documentElement.style.removeProperty('--vvh');
  document.documentElement.style.removeProperty('--kb-safe-bottom');
  $view.classList.remove('swiping-back', 'swiping-next', 'enter', 'enter-next', 'enter-prev');
  $view.style.transition = '';
  $view.style.transform = '';
  const lp = $('.edge-back-pill'), rp = $('.edge-next-pill');
  if (lp) { lp.style.opacity = '0'; lp.style.transform = 'translate(-100%, -50%)'; }
  if (rp) { rp.style.opacity = '0'; rp.style.transform = 'translate(100%, -50%)'; }
  pendingEnterCls = navDir === 'next' ? 'enter-next' : navDir === 'prev' ? 'enter-prev' : 'enter';
  navDir = null;
  document.querySelectorAll('.story-viewer, .lightbox').forEach(el => el.remove());
  modalOnClose = null;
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
  [/^\/group\//, 'Group Chat'],
  [/^\/close-friends$/, 'Close Friends'],
  [/^\/archive$/, 'Archived Posts'],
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
  const isCarousel = !isVideo && Array.isArray(p.media_items) && p.media_items.length > 1;
  const tags = p.tags || [];
  const locHtml = p.location
    ? `<a class="post-loc" href="#/loc/${encodeURIComponent(p.location)}">${ICON.pin}${esc(p.location)}</a>` : '';
  const musicMetaHtml = p.music
    ? `<span class="post-music">♪ ${esc(p.music.track)}${p.music.artist ? ' — ' + esc(p.music.artist) : ''}</span>` : '';

  const mediaHtml = isVideo
    ? `<video src="${esc(p.video_url)}" poster="${esc(fastImgSrc(p.image_url))}" playsinline loop muted preload="metadata" style="filter:${esc(filterToCss(p.filter))}"></video>
       <div class="vid-badge">${ICON.videoCam}<span>${p.duration_sec ? Math.round(p.duration_sec) + 's' : '15s'}</span></div>
       <div class="vid-play-overlay"><span>${ICON.play}</span></div>
       <button class="vid-mute" data-action="mute" aria-label="Toggle sound">${ICON.volOff}</button>`
    : isCarousel
      ? `<div class="carousel-track" data-carousel="1">${p.media_items.map((it, idx) =>
          `<div class="carousel-slide"><img ${csrcAttr(it.url)} alt="${esc(p.caption || 'Photo')} (${idx + 1})" decoding="async" ${idx === 0 ? 'fetchpriority="high"' : ''}></div>`
        ).join('')}</div>
         <div class="carousel-count">1 / ${p.media_items.length}</div>`
      : `<img ${csrcAttr(p.image_url)} alt="${esc(p.caption || 'Photo')}" decoding="async" fetchpriority="high">`;

  const musicBtnHtml = p.music && p.music.previewUrl && !isVideo
    ? `<button type="button" class="music-btn" data-action="post-music" data-url="${esc(p.music.previewUrl)}">♪ Play</button>` : '';

  const tagsHtml = tags.length ? `
    <button class="tag-toggle" data-action="toggle-tags" aria-label="Show tagged people">${ICON.personTag}</button>
    <div class="tag-layer">${tags.map(t =>
      `<a class="tag-pin" href="#/u/${esc(t.user.username)}" style="left:${(t.x * 100).toFixed(1)}%;top:${(t.y * 100).toFixed(1)}%">@${esc(t.user.username)}</a>`
    ).join('')}</div>` : '';

  const dotsHtml = isCarousel
    ? `<div class="carousel-dots">${p.media_items.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</div>` : '';

  const inlineComments = !full && !p.comments_disabled && (p.recent_comments?.length > 0)
    ? `<div class="inline-comments">${p.recent_comments.map(c =>
        `<p>${userLink(c.user)} ${richText(c.body)}</p>`).join('')}</div>`
    : '';
  const showViewAll = !full && !p.comments_disabled && p.comment_count > (p.recent_comments?.length || 0);

  return `
  <article class="post" data-id="${esc(p.id)}">
    <header class="post-head">
      <div class="post-user">
        <a href="#/u/${esc(p.user.username)}">${avatar(p.user, 32)}</a>
        <div class="post-user-meta">
          <a href="#/u/${esc(p.user.username)}"><b class="uname-wrap">${esc(p.user.username)}${vbadge(p.user)}</b></a>
          ${locHtml}${musicMetaHtml}
        </div>
      </div>
      <span class="ago">${p.is_pinned ? `<span class="pin-ic" title="Pinned">${ICON.pinPost}</span>` : ''}${ICON.clock}${timeAgo(p.created_at)}</span>
    </header>
    <div class="post-img" data-action="tap">
      ${mediaHtml}
      ${tagsHtml}
      ${musicBtnHtml}
      <div class="burst">${ICON.heartPlain}</div>
    </div>
    ${dotsHtml}
    <div class="post-actions">
      <button class="act like ${p.liked_by_me ? 'on' : ''}" data-action="like" aria-label="Like">${ICON.heart}</button>
      ${!p.comments_disabled ? `<a class="act" href="#/p/${esc(p.id)}" data-action="comment" aria-label="Comment">${ICON.comment}</a>` : ''}
      <button class="act" data-action="share-dm" aria-label="Send via Direct">${ICON.send}</button>
      <button class="act save ${p.bookmarked_by_me ? 'on' : ''}" data-action="save" aria-label="Save">${ICON.bookmark}</button>
      <button class="act right" data-action="post-menu" aria-label="More options">${ICON.dots}</button>
    </div>
    <div class="post-meta">
      <button class="likes" data-action="show-likes">${likeLine(p.like_count)}</button>
      ${p.caption ? `<p class="caption">${userLink(p.user)} ${richText(p.caption)}</p>` : ''}
      ${p.comments_disabled ? '<p class="muted" style="font-size:12px;margin:4px 0 0">Comments are turned off</p>' : ''}
      ${showViewAll ? `<a class="view-comments" href="#/p/${esc(p.id)}">${ICON.bubble} view all ${plural(p.comment_count, 'comment')}</a>` : ''}
      ${inlineComments}
    </div>
  </article>`;
}

// Keep carousel indicators synced on swipe (captured via scroll event)
$view.addEventListener('scroll', e => {
  const track = e.target;
  if (!track?.dataset?.carousel) return;
  const w = track.clientWidth || 1;
  const idx = Math.round(track.scrollLeft / w);
  const article = track.closest('.post');
  if (!article) return;
  const countEl = $('.carousel-count', article);
  const slides = track.children.length;
  if (countEl) countEl.textContent = `${Math.min(slides, idx + 1)} / ${slides}`;
  article.querySelectorAll('.carousel-dots i').forEach((d, i) => d.classList.toggle('on', i === idx));
}, true);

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

  if (action === 'post-music') {
    toggleMusicPreview(btn.dataset.url, btn, '<span class="eq-bars"><i></i><i></i><i></i></span> Playing', '♪ Play');
  }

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
      items.push({
        label: p.is_pinned ? 'Unpin from Profile' : 'Pin to Profile (max 3)',
        onClick: async () => {
          try {
            await api.togglePinPost(p.id, !p.is_pinned);
            p.is_pinned = !p.is_pinned;
            article.outerHTML = postCard(p, { full: location.hash === `#/p/${p.id}` });
            haptic('light');
            toast(p.is_pinned ? 'Pinned to top of your profile!' : 'Unpinned');
          } catch (err) { toast(err.message); }
        },
      });
      items.push({
        label: p.comments_disabled ? 'Turn On Commenting' : 'Turn Off Commenting',
        onClick: async () => {
          try {
            await api.toggleCommentsDisabled(p.id, !p.comments_disabled);
            p.comments_disabled = !p.comments_disabled;
            toast(p.comments_disabled ? 'Comments turned off' : 'Comments turned on');
            if (location.hash === `#/p/${p.id}`) route();
            else article.outerHTML = postCard(p, { full: false });
          } catch (err) { toast(err.message); }
        },
      });
      items.push({
        label: p.is_archived ? 'Unarchive (Show on Profile)' : 'Archive Post',
        onClick: async () => {
          try {
            await api.toggleArchivePost(p.id, !p.is_archived);
            p.is_archived = !p.is_archived;
            haptic('light');
            toast(p.is_archived ? 'Moved to Archive (Settings → Archived Posts)' : 'Restored to your profile!');
            if (location.hash === `#/p/${p.id}`) route();
            else article.remove();
          } catch (err) { toast(err.message); }
        },
      });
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
    items.push({ label: 'Save to Collection…', onClick: () => openSaveCollectionModal(p, article) });
    if (p.bookmarked_by_me) {
      items.push({ label: 'Remove from Saved', onClick: () => toggleBookmark(article) });
    }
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
      items.push({
        label: `Mute @${p.user.username}`,
        onClick: async () => {
          try { await api.muteUser(p.user.id); toast(`Muted @${p.user.username} from your feed & stories`); route(); }
          catch (err) { toast(err.message); }
        },
      });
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
const grid = posts => `<div class="grid">${posts.map((p, idx) =>
  `<a href="#/p/${esc(p.id)}">
    <img ${csrcAttr(p.image_url)} alt="" decoding="async" ${idx >= 9 ? 'loading="lazy"' : ''}>
    ${p.is_pinned ? `<span class="grid-pin" title="Pinned">${ICON.pinPost}</span>` : ''}
    ${p.media_type === 'video'
      ? `<span class="grid-vid">${ICON.play}</span>`
      : (Array.isArray(p.media_items) && p.media_items.length > 1
        ? `<span class="grid-badge">❐ ${p.media_items.length}</span>` : '')}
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
      <span style="min-width:0"><b class="uname-wrap">${esc(u.username)}${vbadge(u)}</b><small>${esc(u.full_name || '')}</small></span>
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
  const PAGE = 12;
  const me = api.currentUser();
  const FEED_CACHE_KEY = `rg-feed-cache-${DEMO ? 'demo' : me.id}`;
  let posts = [];
  let storyGroups = [];
  let hasMore = false;
  let hadCache = false;

  try {
    const raw = localStorage.getItem(FEED_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.posts)) {
        posts = parsed.posts;
        storyGroups = Array.isArray(parsed.storyGroups) ? parsed.storyGroups : [];
        hasMore = posts.length === PAGE;
        hadCache = true;
      }
    }
  } catch {}

  const saveFeedCache = () => {
    try { localStorage.setItem(FEED_CACHE_KEY, JSON.stringify({ posts: posts.slice(0, PAGE), storyGroups })); } catch {}
  };

  const renderStoriesTray = () => {
    const myGroupIdx = storyGroups.findIndex(g => g.user.id === me.id);
    const myGroup = myGroupIdx >= 0 ? storyGroups[myGroupIdx] : null;
    const others = storyGroups.filter(g => g.user.id !== me.id);
    const myRingCls = myGroup ? (myGroup.hasCloseFriends ? 'cf' : 'unseen') : '';

    return `<div class="stories-tray" id="stories-tray">
      <button type="button" class="story-item mine" data-story-mine="1">
        <div class="story-ring ${myRingCls}">
          <img ${csrcAttr(me.avatar_url || DEFAULT_AVATAR)} decoding="async" alt="">
          <span class="story-plus" data-add-story="1" aria-label="Add to story">${ICON.plus}</span>
        </div>
        <span>Your Story</span>
      </button>
      ${others.map(g => {
        const gIdx = storyGroups.indexOf(g);
        const cls = g.hasCloseFriends ? 'cf' : g.hasUnseen ? 'unseen' : '';
        return `<button type="button" class="story-item" data-story-idx="${gIdx}">
          <div class="story-ring ${cls}">
            <img ${csrcAttr(g.user.avatar_url || DEFAULT_AVATAR)} decoding="async" alt="">
          </div>
          <span>${esc(g.user.username)}</span>
        </button>`;
      }).join('')}
    </div>`;
  };

  const prefetchFeedMedia = () => {
    const urls = [];
    for (const p of posts.slice(0, 6)) {
      if (p.image_url) urls.push(p.image_url);
      if (Array.isArray(p.media_items)) p.media_items.forEach(it => it?.url && urls.push(it.url));
    }
    for (const g of storyGroups.slice(0, 5)) {
      if (g.stories?.[0]?.image_url) urls.push(g.stories[0].image_url);
    }
    prefetchUrls(urls);
  };

  const renderFeed = () => {
    if (!paint(t, `
      <button class="new-posts-pill" id="new-posts-pill" hidden>↑ New posts</button>
      <div class="ptr-bar" id="ptr-bar"><div class="mini-spin"></div><span>Refreshing feed…</span></div>
      ${renderStoriesTray()}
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

    prefetchFeedMedia();

    const refreshStories = async () => {
      storyGroups = await api.getStoriesFeed().catch(() => storyGroups);
      saveFeedCache();
      if (t === current) renderFeed();
    };

    $('#stories-tray')?.addEventListener('click', e => {
      if (e.target.closest('[data-add-story]')) {
        e.stopPropagation();
        openCreateStoryModal(refreshStories);
        return;
      }
      if (e.target.closest('[data-story-mine]')) {
        const idx = storyGroups.findIndex(g => g.user.id === me.id);
        if (idx >= 0) openStoryViewer(storyGroups, idx, { onChange: refreshStories });
        else openCreateStoryModal(refreshStories);
        return;
      }
      const btn = e.target.closest('[data-story-idx]');
      if (btn) {
        openStoryViewer(storyGroups, +btn.dataset.storyIdx, { onChange: refreshStories });
      }
    });

    $('#new-posts-pill')?.addEventListener('click', () => {
      haptic('light');
      scrollMemory.set('/', 0);
      route();
    });

    // Interactive elastic Pull-to-Refresh tracking your finger in real time!
    let startY = 0, pullDist = 0, triggered = false;
    const ptrBar = $('#ptr-bar');
    const ptrSpin = ptrBar ? $('.mini-spin', ptrBar) : null;
    const ptrTxt = ptrBar ? $('span', ptrBar) : null;
    const onTouchStart = e => {
      if (window.scrollY <= 2) { startY = e.touches[0].clientY; pullDist = 0; triggered = false; }
      else startY = 0;
    };
    const onTouchMove = e => {
      if (!startY || window.scrollY > 2) return;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 6) {
        if (pullDist > 0) { pullDist = 0; ptrBar.classList.remove('pulling'); ptrBar.style.height = ''; }
        return;
      }
      pullDist = Math.min(72, dy * 0.48);
      ptrBar.classList.add('pulling');
      ptrBar.style.height = `${Math.round(pullDist)}px`;
      if (ptrSpin) ptrSpin.style.transform = `rotate(${Math.round(pullDist * 5)}deg)`;
      const ready = pullDist >= 44;
      if (ready && !triggered) { triggered = true; haptic('light'); }
      if (ptrTxt) ptrTxt.textContent = ready ? 'Release to refresh' : 'Pull to refresh';
    };
    const onTouchEnd = async () => {
      if (!startY) return;
      startY = 0;
      ptrBar.classList.remove('pulling');
      if (pullDist >= 44) {
        ptrBar.style.height = '';
        ptrBar.classList.add('active');
        if (ptrTxt) ptrTxt.textContent = 'Refreshing feed…';
        try {
          [posts, storyGroups] = await Promise.all([
            api.getFeed({ limit: PAGE }),
            api.getStoriesFeed().catch(() => storyGroups),
          ]);
          hasMore = posts.length === PAGE;
          saveFeedCache();
          checkActivity(); checkDirectBadge();
          renderFeed();
          toast('Feed refreshed');
        } catch (err) { toast(err.message); ptrBar.classList.remove('active'); }
      } else {
        ptrBar.style.height = '';
      }
      pullDist = 0;
    };
    const fl = $('#feed-list');
    fl?.addEventListener('touchstart', onTouchStart, { passive: true });
    fl?.addEventListener('touchmove', onTouchMove, { passive: true });
    fl?.addEventListener('touchend', onTouchEnd, { passive: true });

    $('#load-more')?.addEventListener('click', async e => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Loading…';
      try {
        const last = posts[posts.length - 1];
        const more = await api.getFeed({ before: last?.created_at, limit: PAGE });
        if (more.length) {
          posts.push(...more);
          const flEl = $('#feed-list');
          flEl.insertAdjacentHTML('beforeend', more.map(p => postCard(p)).join(''));
          hydrateCachedImages(flEl);
        }
        hasMore = more.length === PAGE;
        if (!hasMore) btn.parentElement.remove();
        else { btn.disabled = false; btn.textContent = 'Load older posts'; }
      } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = 'Load older posts'; }
    });
  };

  // Paint cached feed IMMEDIATELY in 0ms while refreshing fresh data quietly in background!
  if (hadCache) {
    renderFeed();
    Promise.all([api.getFeed({ limit: PAGE }), api.getStoriesFeed().catch(() => storyGroups)]).then(([freshPosts, freshStories]) => {
      if (t !== current) return;
      const oldSig = posts.map(p => `${p.id}:${p.like_count}:${p.comment_count}:${p.caption}:${p.user?.is_verified ? 1 : 0}`).join('|') + '||' + storyGroups.map(g => `${g.user.id}:${g.stories.length}:${g.hasUnseen}`).join('|');
      const newSig = freshPosts.map(p => `${p.id}:${p.like_count}:${p.comment_count}:${p.caption}:${p.user?.is_verified ? 1 : 0}`).join('|') + '||' + freshStories.map(g => `${g.user.id}:${g.stories.length}:${g.hasUnseen}`).join('|');
      posts = freshPosts;
      storyGroups = freshStories;
      hasMore = posts.length === PAGE;
      saveFeedCache();
      if (oldSig !== newSig) renderFeed();
      else prefetchFeedMedia();
    }).catch(() => {});
  } else {
    paint(t, feedSkeleton());
    [posts, storyGroups] = await Promise.all([
      api.getFeed({ limit: PAGE }),
      api.getStoriesFeed().catch(() => []),
    ]);
    hasMore = posts.length === PAGE;
    saveFeedCache();
    renderFeed();
  }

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
      ${p.comments_disabled
        ? '<div class="empty small"><p>Comments are turned off for this post.</p></div>'
        : `<div class="comment-dock">
            <div id="comment-ac" style="padding:0 12px"></div>
            <form id="comment-form" class="comment-form">
              ${avatar(me, 28)}
              <input id="comment-input" maxlength="500" placeholder="Add a comment…" autocomplete="off" enterkeyhint="send" autocapitalize="sentences" autocorrect="on">
              <button class="link-btn" type="submit">Post</button>
            </form>
          </div>`}
    </section>`)) return;

  if (p.comments_disabled) return;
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

  $('#top-title').innerHTML = `${esc(prof.username)}${vbadge(prof)}`;

  if (mine) {
    setTopAction('Settings', () => go('/edit'));
  } else {
    setTopAction('•••', () => {
      const sheetItems = [];
      if (prof.is_mutual) {
        sheetItems.push({ label: 'Send Direct Message', onClick: () => go(`/direct/${prof.id}`) });
      }
      sheetItems.push(
        {
          label: 'Share Profile',
          onClick: () => shareLink(`@${prof.username} on ${APP_NAME}`, `${location.origin}${location.pathname}#/u/${prof.username}`),
        },
        {
          label: prof.is_muted ? `Unmute @${prof.username}` : `Mute @${prof.username}`,
          onClick: async () => {
            try {
              if (prof.is_muted) { await api.unmuteUser(prof.id); prof.is_muted = false; toast(`Unmuted @${prof.username}`); }
              else { await api.muteUser(prof.id); prof.is_muted = true; toast(`Muted @${prof.username} from feed & stories`); }
            } catch (err) { toast(err.message); }
          },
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
        }
      );
      openSheet(`@${prof.username}`, sheetItems);
    });
  }

  const followLabel = prof.is_following ? '✓ Following' : prof.is_requested ? 'Requested' : '+ Follow';
  const followCls = prof.is_following ? 'green' : prof.is_requested ? '' : 'blue';
  const btns = mine
    ? `<div class="profile-btns">
         <a class="btn" href="#/edit">Edit Profile</a>
         <button type="button" class="btn primary" id="prof-invite">Invite Friends</button>
       </div>`
    : prof.is_blocked
      ? `<div class="profile-btns"><button id="unblock-btn" class="btn">Unblock</button></div>`
      : prof.is_mutual
        ? `<div class="profile-btns">
             <button id="follow-btn" class="btn ${followCls}">${followLabel}</button>
             <a class="btn" href="#/direct/${esc(prof.id)}">Message</a>
           </div>`
        : `<div class="profile-btns">
             <button id="follow-btn" class="btn ${followCls}">${followLabel}</button>
           </div>`;

  const highlights = prof.can_view_posts ? await api.getHighlights(prof.id).catch(() => []) : [];
  if (t !== current) return;

  const highlightsHtml = (prof.can_view_posts && (mine || highlights.length > 0)) ? `
    <div class="highlights-tray" id="hl-tray">
      ${mine ? `<button type="button" class="hl-item" id="hl-add"><div class="hl-circle">+</div><span>New</span></button>` : ''}
      ${highlights.map((h, i) => `
        <button type="button" class="hl-item" data-hl-idx="${i}">
          <div class="hl-circle"><img src="${esc(h.cover_url || h.stories?.[0]?.image_url || DEFAULT_AVATAR)}" alt=""></div>
          <span>${esc(h.title)}</span>
        </button>`).join('')}
    </div>` : '';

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
        <b class="uname-wrap">${esc(prof.full_name || prof.username)}${vbadge(prof)}</b>
      </div>
      ${prof.bio ? `<p>${richText(prof.bio)}</p>` : ''}
      ${web ? `<a class="profile-website" href="${esc(web.href)}" target="_blank" rel="noopener noreferrer">${esc(web.label)}</a>` : ''}
    </section>
    ${highlightsHtml}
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
        <p>${prof.is_blocked ? 'Unblock to see their photos and videos.' : `Follow @${esc(prof.username)} to see and interact with their photos and videos.`}</p>
      </div>
    `}`)) return;

  $('#prof-invite')?.addEventListener('click', openInviteFriendsModal);

  $('#prof-avatar-tap')?.addEventListener('click', () => {
    if (prof.avatar_url) openLightbox(prof.avatar_url);
  });

  $('#hl-tray')?.addEventListener('click', e => {
    if (e.target.closest('#hl-add')) {
      openCreateHighlightModal(() => route());
      return;
    }
    const b = e.target.closest('[data-hl-idx]');
    if (!b) return;
    const h = highlights[+b.dataset.hlIdx];
    if (h?.stories?.length) {
      openStoryViewer([{ user: prof, stories: h.stories }], 0, {
        isHighlight: true, highlightId: h.id, onChange: () => route(),
      });
    } else {
      toast('No stories in this highlight yet.');
    }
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
        hydrateCachedImages(content);
      } else if (tab === 'feed') {
        const posts = await api.getUserPosts(prof.id, { full: true, limit: 30 });
        if (activeTab !== tab || t !== current) return;
        content.innerHTML = posts.length ? posts.map(p => postCard(p)).join('') : '<div class="empty small"><p>No posts yet.</p></div>';
        hydrateCachedImages(content);
      } else if (tab === 'places') {
        const places = await api.getUserPlaces(prof.id);
        if (activeTab !== tab || t !== current) return;
        content.innerHTML = places.length
          ? `<div class="list">${places.map(pl => `
              <a class="place-row" href="#/loc/${encodeURIComponent(pl.location)}">
                <img ${csrcAttr(pl.thumb)} alt="">
                <span><b>${esc(pl.location)}</b><small>${plural(pl.count, 'photo')}</small></span>
              </a>`).join('')}</div>`
          : '<div class="empty small"><p>No geotagged photos yet.</p></div>';
        hydrateCachedImages(content);
      } else if (tab === 'tagged') {
        const posts = await api.getTaggedPosts(prof.id);
        if (activeTab !== tab || t !== current) return;
        content.innerHTML = posts.length ? grid(posts) : '<div class="empty small"><p>No tagged photos yet.</p></div>';
        hydrateCachedImages(content);
      } else if (tab === 'saved') {
        let activeCol = 'All Saved';
        const drawSaved = async col => {
          activeCol = col;
          const { posts, collections } = await api.getSavedPosts(col);
          if (activeTab !== 'saved' || t !== current) return;
          const colBar = collections.length > 1 ? `
            <div class="col-bar" id="saved-cols">
              ${collections.map(c => `<button type="button" class="col-pill ${c.name === activeCol ? 'on' : ''}" data-col="${esc(c.name)}">${esc(c.name)} (${c.count})</button>`).join('')}
            </div>` : '';
          content.innerHTML = `${colBar}${posts.length ? grid(posts) : '<div class="empty small"><p>Tap the bookmark icon (or ••• → Save to Collection) on any post to save it here.</p></div>'}`;
          hydrateCachedImages(content);
          $('#saved-cols', content)?.addEventListener('click', ev => {
            const b = ev.target.closest('[data-col]');
            if (b && b.dataset.col !== activeCol) drawSaved(b.dataset.col);
          });
        };
        await drawSaved('All Saved');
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
// Activity: Your Notifications + Follow Requests (Private — no mutual spying!)
// ---------------------------------------------------------------
async function viewActivity(t) {
  paint(t, spinner());
  const [items, reqs] = await Promise.all([api.getActivity(), api.getFollowRequests()]);
  if (t !== current) return;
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
      ? `<a href="#/p/${esc(i.post.id)}"><img class="thumb" ${csrcAttr(i.post.image_url)} decoding="async" alt=""></a>`
      : '';
    return `<div class="activity-row">
      <a href="#/u/${esc(i.user.username)}">${avatar(i.user, 36)}</a>
      <p>${text} <span class="ago">${timeAgo(i.created_at)}</span></p>${right}</div>`;
  };

  paint(t, `${reqBanner}<div class="list">${items.length ? items.map(row).join('')
    : '<div class="empty small"><p>When people like, comment, tag you, or follow you, it’ll appear here.</p></div>'}</div>`);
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
  setTopAction('+ New', () => {
    openSheet('Retrogram Direct', [
      { label: 'New Direct Message', onClick: () => openPickUserModal('New Direct Message', u => go(`/direct/${u.id}`), { mutualsOnly: true }) },
      { label: 'New Group Chat', onClick: openCreateGroupModal },
    ]);
  });
  paint(t, spinner());
  const me = api.currentUser();

  const drawInbox = async () => {
    const [inbox, groups, notes] = await Promise.all([
      api.getDirectInbox(),
      api.getGroupInbox().catch(() => []),
      api.getNotes().catch(() => []),
    ]);
    if (t !== current) return;
    checkDirectBadge();

    const myNote = notes.find(n => n.user_id === me.id) || null;
    const friendNotes = notes.filter(n => n.user_id !== me.id);
    const notesHtml = `<div class="notes-tray" id="notes-tray">
      <button type="button" class="note-item" id="my-note-btn">
        <div class="note-bubble"><span class="note-txt">${esc(myNote ? myNote.body : 'Note…')}</span></div>
        ${avatar(me, 54)}
        <span>Your Note</span>
      </button>
      ${friendNotes.map(n => `
        <button type="button" class="note-item" data-note-uid="${esc(n.user.id)}">
          <div class="note-bubble"><span class="note-txt">${esc(n.body)}</span></div>
          ${avatar(n.user, 54)}
          <span>${esc(n.user.username)}</span>
        </button>`).join('')}
    </div>`;

    const combined = [
      ...groups.map(g => ({ kind: 'group', ts: g.last?.created_at || g.created_at, data: g })),
      ...inbox.map(c => ({ kind: 'dm', ts: c.last.created_at, data: c })),
    ].sort((a, b) => b.ts.localeCompare(a.ts));

    paint(t, `
      ${notesHtml}
      <h2 class="page-title">Messages & Groups</h2>
      <div class="list">${combined.length ? combined.map(item => {
        if (item.kind === 'group') {
          const g = item.data;
          const initials = g.name.split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || 'G';
          const preview = g.last ? (g.last.body || (g.last.image_url ? '📷 Photo' : '📎 Shared a post')) : `${g.members.length} members`;
          return `<a class="dm-row" href="#/group/${esc(g.id)}">
            <span class="group-av">${esc(initials)}</span>
            <div class="dm-row-body">
              <div class="dm-row-top"><b>${esc(g.name)}</b><span class="ago">${timeAgo(item.ts)}</span></div>
              <div class="dm-preview">${esc(preview)}</div>
            </div>
          </a>`;
        }
        const c = item.data;
        const preview = c.last.body || (c.last.image_url ? '📷 Sent a photo' : '📎 Shared a post');
        return `<a class="dm-row ${c.unread ? 'unread' : ''}" href="#/direct/${esc(c.user.id)}">
          ${avatar(c.user, 44)}
          <div class="dm-row-body">
            <div class="dm-row-top"><b class="uname-wrap">${esc(c.user.username)}${vbadge(c.user)}</b><span class="ago">${timeAgo(c.last.created_at)}</span></div>
            <div class="dm-preview">${esc(preview)}</div>
          </div>
          ${c.unread ? '<span class="dm-dot"></span>' : ''}
        </a>`;
      }).join('') : `
        <div class="empty">
          <h3>Retrogram Direct</h3>
          <p>Send private photos, posts, notes, and group chats directly with friends.</p>
          <p>
            <button class="btn primary" id="start-dm">Send a message</button>
            <button class="btn" id="start-grp">New group</button>
          </p>
        </div>`}</div>`);

    $('#my-note-btn')?.addEventListener('click', () => openNoteModal(myNote, drawInbox));
    $('#notes-tray')?.addEventListener('click', e => {
      const b = e.target.closest('[data-note-uid]');
      if (b) go(`/direct/${b.dataset.noteUid}`);
    });
    $('#start-dm')?.addEventListener('click', () => openPickUserModal('New Direct Message', u => go(`/direct/${u.id}`), { mutualsOnly: true }));
    $('#start-grp')?.addEventListener('click', openCreateGroupModal);
  };

  await drawInbox();
  if (t !== current) return;

  const unsub = api.subscribeDirect(() => { if (t === current) drawInbox().catch(() => {}); });
  const iv = setInterval(() => { if (t === current && !document.hidden) drawInbox().catch(() => {}); }, 6000);
  setCleanup(() => { unsub(); clearInterval(iv); });
}

const DM_TAIL_SVG = '<svg class="dm-tail" viewBox="0 0 15 14" aria-hidden="true"><path class="tail-fill" d="M0 3.2 L6.6 3.2 C6.8 8.2 9.2 11.4 14.2 12.6 C8.4 13.4 4.2 12.6 0 10.8 Z"/><path class="tail-stroke" d="M6.8 4.4 C7.1 8.6 9.4 11.5 14.2 12.6 C8.6 13.4 4.5 12.6 0.8 11.2" fill="none" stroke-width="1.05" stroke-linejoin="round" stroke-linecap="round"/></svg>';

// Shared 2011 iMessage-inspired Retrogram chat renderer (glossy pill bubbles with curved tails,
// embossed channel header & date dividers, mini avatars, right-edge swipe timestamps & typing dots)
function buildChatMessagesHtml(list, { meId, peer = null, isGroup = false, isMutual = true, showSeen = false, typing = false, newestId = null } = {}) {
  if (!list.length) {
    return `<div class="dm-channel-hdr">${isGroup ? 'Group Message' : 'Retrogram Direct'}</div>
      <div class="empty small"><p>${!isGroup && !isMutual && peer
        ? `Follow each other to message <b>@${esc(peer.username)}</b>.`
        : `Say hi${peer ? ` to <b>@${esc(peer.username)}</b>` : ''}!`}</p></div>`;
  }
  const byId = new Map(list.map(m => [m.id, m]));
  const DIVIDER_GAP = 15 * 60 * 1000;
  const CLUSTER_GAP = 4 * 60 * 1000;
  const parts = [`<div class="dm-channel-hdr">${isGroup ? 'Group Message' : 'Retrogram Direct'}</div>`];

  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const prev = list[i - 1];
    const next = list[i + 1];
    const tCur = new Date(m.created_at).getTime();
    const tPrev = prev ? new Date(prev.created_at).getTime() : 0;
    const tNext = next ? new Date(next.created_at).getTime() : 0;

    const showDivider = !prev || (tCur - tPrev) > DIVIDER_GAP;
    if (showDivider) {
      parts.push(`<div class="dm-time-div">${esc(formatChatDivider(m.created_at))}</div>`);
    }

    const samePrev = !showDivider && prev && prev.sender_id === m.sender_id && (tCur - tPrev) <= CLUSTER_GAP;
    const sameNext = next && next.sender_id === m.sender_id && (tNext - tCur) <= CLUSTER_GAP && (tNext - tCur) <= DIVIDER_GAP;

    const mine = m.sender_id === meId;
    const senderObj = isGroup ? m.sender : peer;
    const quoted = m.reply_to_id ? byId.get(m.reply_to_id) : null;
    const quotedWho = quoted
      ? (quoted.sender_id === meId ? 'You' : `@${quoted.sender?.username || peer?.username || 'friend'}`)
      : '';
    const quoteHtml = quoted
      ? `<div class="dm-quote"><b>${esc(quotedWho)}</b><span>${esc(quoted.body || (quoted.image_url ? '📷 Photo' : '📎 Shared post'))}</span></div>` : '';
    const senderLbl = isGroup && !mine && !samePrev && m.sender
      ? `<div class="dm-sender-lbl">@${esc(m.sender.username)}</div>` : '';
    const shared = m.shared_post ? `
      <a class="dm-shared" href="#/p/${esc(m.shared_post.id)}">
        <img ${csrcAttr(m.shared_post.image_url)} decoding="async" alt="">
        <span><b>@${esc(m.shared_post.user?.username || '')}</b> ${esc(m.shared_post.caption || 'View post')}</span>
      </a>` : '';
    const photo = m.image_url ? `<img class="dm-photo" data-zoom="${esc(m.image_url)}" ${csrcAttr(m.image_url)} decoding="async" alt="Photo">` : '';
    const hasMedia = !!m.image_url || !!m.shared_post;
    const rx = m.reaction || (m.liked_by_recipient ? '❤️' : '');
    const heart = rx ? `<span class="dm-heart">${esc(rx === '♥' ? '❤️' : rx)}</span>` : '';
    const tailHtml = DM_TAIL_SVG;

    const avHtml = !mine
      ? `<div class="dm-mini-av ${sameNext ? 'ghost' : ''}">${!sameNext && senderObj ? `<a href="#/u/${esc(senderObj.username)}">${avatar(senderObj, 24)}</a>` : ''}</div>`
      : '';

    parts.push(`
      <div class="dm-row-msg ${mine ? 'me' : 'them'} ${samePrev ? 'grouped' : ''} ${rx ? 'has-rx' : ''} ${m.id === newestId ? 'pop-in' : ''}" data-rmid="${esc(m.id)}">
        <span class="dm-reply-hint" aria-hidden="true">${ICON.reply}</span>
        ${avHtml}
        <div class="dm-bubble ${mine ? 'me' : 'them'} ${hasMedia ? 'has-media' : ''}" data-mid="${esc(m.id)}" data-mine="${mine ? '1' : '0'}">
          ${senderLbl}${quoteHtml}${shared}${photo}
          ${m.body ? `<div class="dm-txt">${esc(m.body)}</div>` : ''}
          ${tailHtml}
          ${heart}
        </div>
        <span class="dm-side-time">${esc(formatClockTime(m.created_at))}</span>
      </div>`);
  }

  if (showSeen) {
    const last = list[list.length - 1];
    if (last && last.sender_id === meId && last.read_at) parts.push('<div class="dm-seen">Seen</div>');
  }
  if (typing) {
    parts.push(`
      <div class="dm-typing-row">
        ${peer ? `<div class="dm-mini-av">${avatar(peer, 24)}</div>` : ''}
        <div class="dm-typing-dots" aria-label="Typing"><i></i><i></i><i></i></div>
      </div>`);
  }
  return parts.join('');
}

// iMessage-style chat gestures:
// - Swipe RIGHT on chat background (or from left edge) to smoothly slide & exit back to Direct!
// - Swipe RIGHT directly on a message bubble to quick-reply!
// - Swipe LEFT anywhere in chat to reveal exact timestamps!
function bindChatGestures(msgsEl, { threadEl = null, getMessage, onQuickReply, onExit = null }) {
  let sx = 0, sy = 0, t0 = 0, mode = null, activeRow = null, touchedBubble = null, lastDx = 0, ticked = false;
  const pill = () => $('.edge-back-pill');
  const setPill = (pct, animate = false) => {
    const p = pill();
    if (!p) return;
    const sp = p.querySelector('span');
    if (sp && pct > 0) sp.textContent = 'Back';
    p.style.transition = animate ? 'transform .2s cubic-bezier(.22,1,.36,1), opacity .18s' : 'none';
    p.style.opacity = String(pct);
    p.style.transform = `translate(${Math.round(-100 + pct * 100)}%, -50%)`;
  };

  msgsEl.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || !$modal.hidden) return;
    sx = e.touches[0].clientX;
    sy = e.touches[0].clientY;
    t0 = Date.now();
    mode = null;
    lastDx = 0;
    ticked = false;
    touchedBubble = e.target.closest('.dm-bubble');
    activeRow = e.target.closest('.dm-row-msg');
  }, { passive: true });

  msgsEl.addEventListener('touchmove', e => {
    if (!sx && !sy) return;
    const dx = e.touches[0].clientX - sx;
    const dy = e.touches[0].clientY - sy;
    if (!mode) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sx = sy = 0; return; }
      if (Math.abs(dx) > 10) {
        if (dx < 0) {
          mode = 'times';
          msgsEl.classList.add('reveal-times');
          msgsEl.querySelectorAll('.dm-row-msg').forEach(r => { r.style.transition = 'none'; });
        } else if (touchedBubble && sx > 28 && activeRow) {
          mode = 'reply';
          activeRow.style.transition = 'none';
        } else if (threadEl && onExit) {
          mode = 'exit';
          threadEl.classList.add('swiping-exit');
          threadEl.style.transition = 'none';
        }
      }
      if (!mode) return;
    }
    lastDx = dx;
    if (mode === 'times') {
      e.preventDefault();
      const shift = Math.max(-64, Math.min(0, dx * 0.72));
      msgsEl.querySelectorAll('.dm-row-msg').forEach(r => { r.style.transform = `translateX(${shift}px)`; });
    } else if (mode === 'reply' && activeRow) {
      e.preventDefault();
      const shift = Math.max(0, Math.min(58, dx * 0.65));
      activeRow.style.transform = `translateX(${shift}px)`;
      activeRow.classList.toggle('swiping-reply', shift >= 24);
      if (shift >= 42 && !ticked) { ticked = true; haptic('light'); }
    } else if (mode === 'exit' && threadEl) {
      e.preventDefault();
      const shift = Math.max(0, dx);
      threadEl.style.transform = `translate3d(${Math.round(shift)}px, 0, 0)`;
      setPill(Math.min(1, shift / 90), false);
      if (shift >= 88 && !ticked) { ticked = true; haptic('light'); }
    }
  }, { passive: false });

  const end = () => {
    const dt = Math.max(16, Date.now() - t0);
    if (mode === 'times') {
      msgsEl.querySelectorAll('.dm-row-msg').forEach(r => {
        r.style.transition = 'transform .24s cubic-bezier(.22,1,.36,1)';
        r.style.transform = '';
      });
      setTimeout(() => msgsEl.classList.remove('reveal-times'), 180);
    } else if (mode === 'reply' && activeRow) {
      activeRow.style.transition = 'transform .24s cubic-bezier(.22,1,.36,1)';
      activeRow.style.transform = '';
      activeRow.classList.remove('swiping-reply');
      if (lastDx * 0.65 >= 40) {
        const msg = getMessage(activeRow.dataset.rmid);
        if (msg) onQuickReply(msg);
      }
    } else if (mode === 'exit' && threadEl) {
      setPill(0, true);
      const vx = lastDx / dt;
      if (lastDx >= 88 || (vx > 0.5 && lastDx > 40)) {
        if (!ticked) haptic('light');
        navDir = 'prev';
        threadEl.style.transition = 'transform .2s cubic-bezier(.32, .72, 0, 1)';
        threadEl.style.transform = 'translate3d(100%, 0, 0)';
        setTimeout(() => { onExit?.(); }, 185);
      } else {
        threadEl.style.transition = 'transform .24s cubic-bezier(.22, 1, .36, 1)';
        threadEl.style.transform = '';
        setTimeout(() => threadEl.classList.remove('swiping-exit'), 240);
      }
    }
    sx = sy = 0; mode = null; activeRow = null; touchedBubble = null;
  };
  msgsEl.addEventListener('touchend', end, { passive: true });
  msgsEl.addEventListener('touchcancel', end, { passive: true });
}

async function viewDirectThread(t, otherUserId) {
  document.body.classList.add('dm-screen');
  paint(t, spinner());
  const data = await api.getDirectThread(otherUserId);
  if (t !== current) return;
  const { peer, isMutual = true } = data;
  let messages = data.messages;
  if (!peer) {
    document.body.classList.remove('dm-screen');
    return paint(t, '<div class="empty"><h3>User not found</h3></div>');
  }
  $('#top-title').innerHTML = `<a class="top-peer" href="#/u/${esc(peer.username)}">${avatar(peer, 26)}<span>${esc(peer.username)}</span>${vbadge(peer)}</a>`;
  hydrateCachedImages($('.topbar'));
  setTopAction('Profile', () => go(`/u/${peer.username}`));
  checkDirectBadge();
  const me = api.currentUser();

  let replyTo = null;
  let peerTyping = false;
  const renderAllMsgs = (list, newestId = null) =>
    buildChatMessagesHtml(list, { meId: me.id, peer, isGroup: false, isMutual, showSeen: true, typing: peerTyping, newestId });

  if (!paint(t, `
    <div class="dm-thread" id="dm-thread">
      <div class="dm-msgs" id="dm-msgs">${renderAllMsgs(messages)}</div>
      <div class="dm-reply-bar" id="dm-reply-bar" hidden>
        <span id="dm-reply-txt"></span>
        <button type="button" class="link-btn" id="dm-reply-x" style="font-size:15px">×</button>
      </div>
      ${isMutual ? `
        <form class="dm-compose" id="dm-form">
          <label class="dm-cam" aria-label="Send photo">${ICON.camera}<input type="file" id="dm-photo" accept="image/*" hidden></label>
          <input type="text" id="dm-input" maxlength="1000" placeholder="Direct Message" autocomplete="off"
                 enterkeyhint="send" autocapitalize="sentences" autocorrect="on" spellcheck="true">
          <button class="btn sm primary dim" id="dm-send" type="submit">Send</button>
        </form>` : `
        <div class="dm-locked-bar">Follow each other (mutuals) to send Direct messages.</div>`}
    </div>`)) return;

  const msgsEl = $('#dm-msgs');
  const inp = $('#dm-input');
  const sendBtn = $('#dm-send');
  const setReply = msg => {
    if (!isMutual || !inp) return;
    replyTo = msg || null;
    const bar = $('#dm-reply-bar');
    if (!bar) return;
    bar.hidden = !replyTo;
    if (replyTo) {
      $('#dm-reply-txt').textContent = `Replying to: ${replyTo.body || (replyTo.image_url ? '📷 Photo' : 'Shared post')}`;
      inp.focus();
    }
  };
  $('#dm-reply-x')?.addEventListener('click', () => setReply(null));
  bindChatGestures(msgsEl, {
    threadEl: $('#dm-thread'),
    getMessage: mid => messages.find(x => x.id === mid),
    onQuickReply: msg => setReply(msg),
    onExit: () => (history.length > 1 ? history.back() : go('/direct')),
  });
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
  sendBtn?.addEventListener('pointerdown', e => {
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
      const oldHearts = messages.map(x => x.reaction || (x.liked_by_recipient ? '♥' : '')).join(',');
      const newHearts = fresh.messages.map(x => x.reaction || (x.liked_by_recipient ? '♥' : '')).join(',');
      if (fresh.messages.length !== messages.length || oldLastId !== newLastId || oldSeen !== newSeen || oldHearts !== newHearts) {
        const nearBottom = (msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight) < 120;
        messages = fresh.messages;
        msgsEl.innerHTML = renderAllMsgs(messages);
        hydrateCachedImages(msgsEl);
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
  const syncSendDim = () => sendBtn?.classList.toggle('dim', !inp?.value.trim());
  inp?.addEventListener('input', () => {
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
      const cur = msg.reaction || (msg.liked_by_recipient ? '♥' : null);
      const next = cur === '♥' ? null : '♥';
      msg.reaction = next;
      msg.liked_by_recipient = next === '♥';
      haptic('medium');
      msgsEl.innerHTML = renderAllMsgs(messages);
      api.reactDirectMessage(mid, next).catch(err => toast(err.message));
      return;
    }
    clearTimeout(dmTap.timer);
    dmTap = {
      id: mid, t: now,
      timer: setTimeout(() => {
        const actions = [
          { label: 'Reply', onClick: () => setReply(msg) },
        ];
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
        const curRx = msg.reaction || (msg.liked_by_recipient ? '♥' : null);
        openSheet('Message', actions, {
          reactions: !isMine ? {
            list: ['❤️', '😂', '😮', '😢', '🔥', '👍'],
            current: curRx === '♥' ? '❤️' : curRx,
            onPick: async em => {
              msg.reaction = em;
              msg.liked_by_recipient = em === '❤️' || em === '♥';
              haptic('light');
              msgsEl.innerHTML = renderAllMsgs(messages);
              try { await api.reactDirectMessage(mid, em); } catch (err) { toast(err.message); }
            },
          } : null,
        });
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
  $('#dm-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    if (sending) return;
    const body = inp.value.trim();
    if (!body) return;
    sending = true;
    inp.value = '';
    syncSendDim();
    haptic('light');
    try {
      const m = await api.sendDirectMessage({ recipientId: otherUserId, body, replyToId: replyTo?.id || null });
      setReply(null);
      messages.push(m);
      msgsEl.innerHTML = renderAllMsgs(messages, m.id);
      hydrateCachedImages(msgsEl);
      scrollEnd(true);
    } catch (err) {
      inp.value = body;
      toast(err.message);
    }
    sending = false;
    inp.focus({ preventScroll: true });
  });

  $('#dm-photo')?.addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    openDmPhotoPreview(f, peer.username, async (blob, caption) => {
      try {
        const m = await api.sendDirectMessage({ recipientId: otherUserId, body: caption, imageBlob: blob, replyToId: replyTo?.id || null });
        setReply(null);
        haptic('success');
        messages.push(m);
        msgsEl.innerHTML = renderAllMsgs(messages, m.id);
        scrollEnd(true);
      } catch (err) { toast(err.message); }
    });
  });
}

// ---------------------------------------------------------------
// Group Chat Thread (Live Realtime + Quoted Replies + Emoji Reactions)
// ---------------------------------------------------------------
async function viewGroupThread(t, groupId) {
  document.body.classList.add('dm-screen');
  paint(t, spinner());
  const data = await api.getGroupThread(groupId);
  if (t !== current) return;
  const { group, members } = data;
  let messages = data.messages;
  if (!group) {
    document.body.classList.remove('dm-screen');
    return paint(t, '<div class="empty"><h3>Group not found</h3></div>');
  }
  $('#top-title').textContent = group.name;
  const me = api.currentUser();

  setTopAction('Info', () => {
    const card = openModalCard(`
      <h3>${esc(group.name)}</h3>
      <p class="modal-sub">${plural(members.length, 'member')}</p>
      <div class="modal-list">${members.map(u => `
        <a class="user-row" href="#/u/${esc(u.username)}" data-close-m="1">${avatar(u, 34)}<span><b>${esc(u.username)}</b><small>${esc(u.full_name || '')}</small></span></a>`).join('')}</div>
      <div class="row" style="padding:10px 0 0">
        <button type="button" class="btn" id="gi-close">Close</button>
        <button type="button" class="btn danger" id="gi-leave">Leave Group</button>
      </div>`);
    card.querySelectorAll('[data-close-m]').forEach(a => a.addEventListener('click', closeModal));
    $('#gi-close', card).addEventListener('click', closeModal);
    $('#gi-leave', card).addEventListener('click', async () => {
      if (!(await openConfirm({ title: `Leave "${group.name}"?`, confirmLabel: 'Leave Group' }))) return;
      await api.leaveGroup(groupId);
      toast(`Left "${group.name}"`);
      go('/direct');
    });
  });

  let replyTo = null;
  const renderAll = (list, newestId = null) =>
    buildChatMessagesHtml(list, { meId: me.id, isGroup: true, showSeen: false, typing: false, newestId });

  if (!paint(t, `
    <div class="dm-thread" id="grp-thread">
      <div class="dm-msgs" id="grp-msgs">${renderAll(messages)}</div>
      <div class="dm-reply-bar" id="grp-reply-bar" hidden>
        <span id="grp-reply-txt"></span>
        <button type="button" class="link-btn" id="grp-reply-x" style="font-size:15px">×</button>
      </div>
      <form class="dm-compose" id="grp-form">
        <label class="dm-cam" aria-label="Send photo">${ICON.camera}<input type="file" id="grp-photo" accept="image/*" hidden></label>
        <input type="text" id="grp-input" maxlength="1000" placeholder="Message ${esc(group.name)}…" autocomplete="off" enterkeyhint="send">
        <button class="btn sm primary dim" id="grp-send" type="submit">Send</button>
      </form>
    </div>`)) return;

  const msgsEl = $('#grp-msgs'), inp = $('#grp-input'), sendBtn = $('#grp-send');
  const scrollEnd = (smooth = false) => msgsEl?.scrollTo({ top: msgsEl.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  scrollEnd();

  const setReply = msg => {
    replyTo = msg || null;
    const bar = $('#grp-reply-bar');
    if (!bar) return;
    bar.hidden = !replyTo;
    if (replyTo) {
      $('#grp-reply-txt').textContent = `Replying to @${replyTo.sender?.username || 'member'}: ${replyTo.body || '📷 Photo'}`;
      inp.focus();
    }
  };
  $('#grp-reply-x')?.addEventListener('click', () => setReply(null));
  bindChatGestures(msgsEl, {
    threadEl: $('#grp-thread'),
    getMessage: mid => messages.find(x => x.id === mid),
    onQuickReply: msg => setReply(msg),
    onExit: () => (history.length > 1 ? history.back() : go('/direct')),
  });
  const syncSendDim = () => sendBtn.classList.toggle('dim', !inp.value.trim());
  inp.addEventListener('input', syncSendDim);
  sendBtn.addEventListener('pointerdown', e => { if (document.activeElement === inp) e.preventDefault(); });

  const syncViewport = () => {
    const vv = window.visualViewport;
    if (!vv) return;
    document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    const kbOpen = window.innerHeight - vv.height > 110;
    document.documentElement.style.setProperty('--kb-safe-bottom', kbOpen ? '0px' : 'var(--safe-bottom)');
    if (kbOpen) requestAnimationFrame(() => scrollEnd(false));
  };
  syncViewport();
  window.visualViewport?.addEventListener('resize', syncViewport);

  msgsEl.addEventListener('click', e => {
    const zoomImg = e.target.closest('img[data-zoom]');
    if (zoomImg) { e.preventDefault(); openLightbox(zoomImg.dataset.zoom); return; }
    const bub = e.target.closest('.dm-bubble');
    if (!bub) return;
    const mid = bub.dataset.mid;
    const msg = messages.find(x => x.id === mid);
    if (!msg) return;
    const isMine = bub.dataset.mine === '1';
    const actions = [{ label: 'Reply', onClick: () => setReply(msg) }];
    if (msg.body) actions.push({ label: 'Copy Text', onClick: async () => { try { await navigator.clipboard.writeText(msg.body); toast('Copied!'); } catch {} } });
    if (isMine) {
      actions.push({
        label: 'Unsend Message', danger: true,
        onClick: async () => {
          if (!(await openConfirm({ title: 'Unsend this message for everyone?', confirmLabel: 'Unsend' }))) return;
          await api.deleteGroupMessage(mid);
          messages = messages.filter(x => x.id !== mid);
          msgsEl.innerHTML = renderAll(messages);
          toast('Message unsent');
        },
      });
    }
    openSheet('Group Message', actions, {
      reactions: {
        list: ['❤️', '😂', '😮', '😢', '🔥', '👍'],
        current: msg.reaction === '♥' ? '❤️' : (msg.reaction || null),
        onPick: async em => {
          msg.reaction = em;
          haptic('light');
          msgsEl.innerHTML = renderAll(messages);
          try { await api.reactGroupMessage(mid, em); } catch (err) { toast(err.message); }
        },
      },
    });
  });

  const syncGroup = async () => {
    if (t !== current) return;
    try {
      const fresh = await api.getGroupThread(groupId);
      if (t !== current) return;
      messages = fresh.messages;
      msgsEl.innerHTML = renderAll(messages);
    } catch {}
  };
  const unsub = api.subscribeGroup(groupId, syncGroup);
  const poll = setInterval(() => { if (!document.hidden) syncGroup(); }, 5000);
  setCleanup(() => {
    unsub(); clearInterval(poll);
    window.visualViewport?.removeEventListener('resize', syncViewport);
  });

  $('#grp-form').addEventListener('submit', async e => {
    e.preventDefault();
    const body = inp.value.trim();
    if (!body) return;
    inp.value = ''; syncSendDim(); haptic('light');
    try {
      const m = await api.sendGroupMessage({ groupId, body, replyToId: replyTo?.id || null });
      setReply(null);
      messages.push(m);
      msgsEl.innerHTML = renderAll(messages, m.id);
      scrollEnd(true);
    } catch (err) { inp.value = body; toast(err.message); }
    inp.focus({ preventScroll: true });
  });

  $('#grp-photo').addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    openDmPhotoPreview(f, group.name, async (blob, caption) => {
      try {
        const m = await api.sendGroupMessage({ groupId, body: caption, imageBlob: blob, replyToId: replyTo?.id || null });
        setReply(null); haptic('success');
        messages.push(m);
        msgsEl.innerHTML = renderAll(messages, m.id);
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
      <input id="search" type="search" placeholder="Search people, posts, #tags, or places…" autocomplete="off">
      <button type="button" class="search-clear" id="search-clear" hidden aria-label="Clear search">×</button>
    </div>
    <div class="sub-tabs" id="search-tabs" hidden>
      <div class="segmented">
        <button type="button" data-mode="people" aria-pressed="true">People</button>
        <button type="button" data-mode="posts">Posts</button>
        <button type="button" data-mode="tags">Tags</button>
        <button type="button" data-mode="places">Places</button>
      </div>
    </div>
    <div id="results" class="list" hidden></div>
    <div id="explore-browse">
      <div class="invite-banner">
        <span class="invite-banner-ico">${ICON.invite}</span>
        <div class="invite-banner-txt">
          <b>Invite Friends to ${esc(APP_NAME)}</b>
          <small>Share your profile link so friends can request to follow you</small>
        </div>
        <button type="button" class="btn sm primary" id="exp-invite">Invite</button>
      </div>
      ${renderRecents()}
      ${suggested.length ? `
        <h2 class="page-title">Suggested for You</h2>
        <div class="suggest-strip" id="suggest-strip">${suggested.map(u => `
          <div class="suggest-card">
            <a href="#/u/${esc(u.username)}">${avatar(u, 52)}</a>
            <a href="#/u/${esc(u.username)}"><b class="uname-wrap">${esc(u.username)}${vbadge(u)}</b></a>
            <small>${esc(u.full_name || 'Retrogram')}</small>
            <button class="btn blue" data-follow-uid="${esc(u.id)}" data-following="0">+ Follow</button>
          </div>`).join('')}</div>` : ''}
      ${topTags.length ? `
        <div class="tag-chips">${topTags.slice(0, 12).map(x =>
          `<a class="tag-chip" href="#/tag/${encodeURIComponent(x.tag)}">#${esc(x.tag)}</a>`).join('')}</div>` : ''}
      <h2 class="page-title">Explore Photos</h2>
      <div id="explore-grid">${posts.length ? grid(posts) : '<div class="empty small"><p>Follow friends to see their photos here.</p></div>'}</div>
      ${hasMore ? '<div class="load-more-wrap"><button class="btn" id="exp-more">Load more</button></div>' : ''}
    </div>`)) return;

  $('#exp-invite')?.addEventListener('click', openInviteFriendsModal);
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
      hydrateCachedImages(results);
    } else if (searchMode === 'posts') {
      const found = await api.searchPosts(q);
      if (input.value.trim() !== q) return;
      results.innerHTML = found.length ? grid(found) : '<div class="empty small"><p>No matching captions found.</p></div>';
      hydrateCachedImages(results);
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
  let slides = []; // [{ source, filter, edits, crop, thumbUrl }]
  let activeSlide = 0;
  let source = null, videoFile = null, videoDuration = 0;
  let filter = 'normal';
  let edits = defaultEdits();
  let editorTab = 'filters';
  let activeAdj = 'brightness';
  let tagMode = false;
  let tags = []; // [{ user, x, y }]
  let pickedMusic = null;
  const crop = { zoom: 1, x: 0.5, y: 0.5 };

  paint(t, `
    <div class="new-post">
      <div class="picker" id="picker">
        <input type="file" id="file" accept="image/*,video/*" multiple hidden>
        <input type="file" id="add-slide-file" accept="image/*" multiple hidden>
        <input type="file" id="cam-file" accept="image/*" capture="environment" hidden>
        <div class="empty-icon">${ICON.camera}</div>
        <b>Share photos, carousels, or 15s video</b>
        <span class="muted">Select up to 10 photos for a carousel, add music, 16 filters & tags.</span>
        <div style="display:flex;gap:10px;margin-top:8px">
          <button type="button" class="btn primary" id="pick-lib">Photo / Video Library</button>
          <button type="button" class="btn" id="pick-cam">Take Photo</button>
        </div>
        <div class="picker-pills">
          <span class="picker-pill">Carousels (10)</span>
          <span class="picker-pill">Music ♪</span>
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
        <div class="slide-tray" id="slide-tray" hidden></div>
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
          <div id="post-music-slot">
            <button type="button" class="btn sm" id="add-post-music">♪ Add Music</button>
          </div>
          <input type="text" id="location" maxlength="80" placeholder="Add location (city, neighborhood, or place)" autocomplete="off">
          <div id="loc-ac"></div>
          <div class="loc-quick" id="loc-quick">
            <button type="button" id="loc-detect" style="border-color:var(--accent-2);color:var(--accent-2);font-weight:bold">📍 Current Location</button>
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
  const addSlideInput = $('#add-slide-file');
  const camInput = $('#cam-file');
  const preview = $('#preview');
  const vidPreview = $('#vid-preview');
  const wrap = $('#crop-wrap');
  let raf = 0, showingOriginal = false;

  const renderMusicSlot = () => {
    const slot = $('#post-music-slot');
    if (!slot) return;
    if (!pickedMusic) {
      slot.innerHTML = '<button type="button" class="btn sm" id="add-post-music">♪ Add Music</button>';
      $('#add-post-music', slot).addEventListener('click', () => {
        openMusicPickerModal(tr => { pickedMusic = tr; renderMusicSlot(); });
      });
    } else {
      slot.innerHTML = `<div class="music-picked">
        <img src="${esc(pickedMusic.artworkUrl || DEFAULT_AVATAR)}" width="32" height="32" style="border-radius:4px;object-fit:cover;flex:none" alt="">
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>♪ ${esc(pickedMusic.track)}</b> — ${esc(pickedMusic.artist)}</span>
        <button type="button" class="link-btn" id="rm-post-music" style="color:var(--like)">Remove</button>
      </div>`;
      $('#rm-post-music', slot).addEventListener('click', () => { pickedMusic = null; renderMusicSlot(); });
    }
  };
  renderMusicSlot();

  const saveCurrentSlide = () => {
    if (slides[activeSlide]) {
      slides[activeSlide].filter = filter;
      slides[activeSlide].edits = { ...edits };
      slides[activeSlide].crop = { ...crop };
    }
  };

  const renderSlideTray = () => {
    const tray = $('#slide-tray');
    if (mediaKind !== 'image' || !slides.length) { tray.hidden = true; return; }
    tray.hidden = false;
    tray.innerHTML = slides.map((sl, i) => `
      <div class="slide-thumb ${i === activeSlide ? 'on' : ''}" data-sidx="${i}">
        <img src="${sl.thumbUrl}" alt="">
        ${slides.length > 1 ? `<button type="button" class="slide-rm" data-srm="${i}" aria-label="Remove">×</button>` : ''}
      </div>`).join('')
      + (slides.length < 10 ? `<button type="button" class="slide-thumb" id="add-more-slide" style="display:flex;align-items:center;justify-content:center;color:var(--accent-2);font-size:22px;background:var(--card)" title="Add another photo for carousel">+</button>` : '');
  };

  const activateSlide = idx => {
    saveCurrentSlide();
    activeSlide = Math.max(0, Math.min(slides.length - 1, idx));
    const sl = slides[activeSlide];
    if (!sl) return;
    source = sl.source;
    filter = sl.filter;
    edits = { ...sl.edits };
    Object.assign(crop, sl.crop);
    $('#zoom').value = crop.zoom; $('#zoom-val').textContent = `${crop.zoom.toFixed(1)}×`;
    $('#strength-row').hidden = filter === 'normal';
    $('#strength').value = edits.strength ?? 100;
    $('#strength-val').textContent = `${edits.strength ?? 100}%`;
    $('#t-glow').classList.toggle('on', edits.glow > 0);
    $('#t-tilt').classList.toggle('on', edits.tiltShift !== 'off');
    $('#t-tilt-lbl').textContent = edits.tiltShift === 'off' ? 'Tilt-Shift' : edits.tiltShift === 'radial' ? 'Radial' : 'Linear';
    $('#t-frame').classList.toggle('on', !!edits.frame);
    renderSlideTray();
    draw();
    buildFilterStrip();
    buildAdjustTray();
  };

  $('#slide-tray').addEventListener('click', e => {
    if (e.target.closest('#add-more-slide')) { addSlideInput.click(); return; }
    const rm = e.target.closest('[data-srm]');
    if (rm) {
      e.stopPropagation();
      const idx = +rm.dataset.srm;
      slides.splice(idx, 1);
      if (activeSlide >= slides.length) activeSlide = slides.length - 1;
      activateSlide(activeSlide);
      return;
    }
    const th = e.target.closest('[data-sidx]');
    if (th) activateSlide(+th.dataset.sidx);
  });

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

  const handlePickedFiles = async fileList => {
    const files = [...(fileList || [])].filter(Boolean);
    if (!files.length) return;
    const first = files[0];
    filter = 'normal';
    edits = defaultEdits();
    tags = [];
    tagMode = false;
    wrap.classList.remove('tag-mode');
    $('#tag-hint').hidden = true;
    $('#strength-row').hidden = true;
    $('#strength').value = 100; $('#strength-val').textContent = '100%';

    if (first.type.startsWith('video/')) {
      if (first.size > 15 * 1024 * 1024) return toast('Video must be under 15 MB.');
      mediaKind = 'video';
      slides = [];
      videoFile = first;
      const url = URL.createObjectURL(first);
      vidPreview.src = url;
      vidPreview.hidden = false;
      preview.hidden = true;
      $('#slide-tray').hidden = true;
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

    const imgFiles = files.filter(f => !f.type.startsWith('video/')).slice(0, 10);
    const loaded = [];
    for (const f of imgFiles) {
      try {
        const im = await loadImage(f);
        const thumbUrl = renderSquare(im, 120, 'normal', { zoom: 1, x: 0.5, y: 0.5 }).toDataURL('image/jpeg', 0.75);
        loaded.push({ source: im, filter: 'normal', edits: defaultEdits(), crop: { zoom: 1, x: 0.5, y: 0.5 }, thumbUrl });
      } catch (e) { toast(e.message); }
    }
    if (!loaded.length) return;
    mediaKind = 'image';
    videoFile = null;
    slides = loaded;
    activeSlide = 0;
    preview.hidden = false;
    vidPreview.hidden = true;
    $('#photo-controls').hidden = false;
    $('#video-controls').hidden = true;
    $('#picker').hidden = true;
    $('#editor').hidden = false;
    setTopAction('Share', () => $('#share')?.click());
    renderEditTags();
    activateSlide(0);
    if (slides.length > 1) toast(`${slides.length} photos added to carousel!`);
  };
  fileInput.addEventListener('change', () => { handlePickedFiles(fileInput.files); fileInput.value = ''; });
  camInput.addEventListener('change', () => { handlePickedFiles(camInput.files); camInput.value = ''; });
  addSlideInput.addEventListener('change', async () => {
    const files = [...(addSlideInput.files || [])].filter(f => !f.type.startsWith('video/'));
    addSlideInput.value = '';
    if (!files.length) return;
    saveCurrentSlide();
    const room = 10 - slides.length;
    for (const f of files.slice(0, room)) {
      try {
        const im = await loadImage(f);
        const thumbUrl = renderSquare(im, 120, 'normal', { zoom: 1, x: 0.5, y: 0.5 }).toDataURL('image/jpeg', 0.75);
        slides.push({ source: im, filter: 'normal', edits: defaultEdits(), crop: { zoom: 1, x: 0.5, y: 0.5 }, thumbUrl });
      } catch (e) { toast(e.message); }
    }
    activateSlide(slides.length - 1);
  });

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

  const renderLocChips = (nearby = []) => {
    const recents = getRecentLocations();
    const seen = new Set();
    const all = [...nearby, ...recents].filter(p => {
      const k = p.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k); return true;
    }).slice(0, 6);
    const bar = $('#loc-quick');
    if (!bar) return;
    bar.innerHTML = `<button type="button" id="loc-detect" style="border-color:var(--accent-2);color:var(--accent-2);font-weight:bold">📍 Current Location</button>`
      + all.map(loc => `<button type="button" data-loc="${esc(loc)}">${esc(loc)}</button>`).join('');
  };
  renderLocChips(cachedNearbyPlaces || []);
  // Silently fetch approximate nearby city (no GPS prompt) so suggestions match the user's real area immediately!
  if (!cachedNearbyPlaces) {
    detectUserLocations({ askGps: false }).then(places => {
      if (t === current && places.length) renderLocChips(places);
    }).catch(() => {});
  }

  $('#loc-quick').addEventListener('click', async e => {
    if (e.target.closest('#loc-detect')) {
      const btn = $('#loc-detect');
      if (btn) { btn.disabled = true; btn.textContent = '📍 Locating…'; }
      const places = await detectUserLocations({ askGps: true });
      if (t !== current) return;
      renderLocChips(places);
      if (places.length) {
        $('#location').value = places[0];
        haptic('light');
        toast(`Location set to ${places[0]}`);
      } else {
        toast('Couldn’t detect location — type any place name.');
      }
      return;
    }
    const b = e.target.closest('[data-loc]');
    if (b) {
      $('#location').value = b.dataset.loc;
      $('#loc-ac').innerHTML = '';
      haptic('light');
    }
  });

  // Live place search suggestions as user types in Location
  let locTimer = 0;
  const locInp = $('#location'), locAc = $('#loc-ac');
  locInp.addEventListener('input', () => {
    clearTimeout(locTimer);
    const q = locInp.value.trim();
    if (q.length < 2) { locAc.innerHTML = ''; return; }
    locTimer = setTimeout(async () => {
      try {
        const hits = await searchRealPlaces(q);
        if (locInp.value.trim() !== q) return;
        locAc.innerHTML = hits.length
          ? `<div class="ac-box">${hits.map(h => `
              <button type="button" class="ac-item" data-pick-loc="${esc(h.label)}">
                <b>${esc(h.label)}</b><small>${esc(h.sub)}</small>
              </button>`).join('')}</div>`
          : '';
      } catch { locAc.innerHTML = ''; }
    }, 280);
  });
  locAc.addEventListener('click', e => {
    const b = e.target.closest('[data-pick-loc]');
    if (!b) return;
    locInp.value = b.dataset.pickLoc;
    locAc.innerHTML = '';
    haptic('light');
  });
  locInp.addEventListener('blur', () => setTimeout(() => { locAc.innerHTML = ''; }, 180));

  $('#change').addEventListener('click', () => fileInput.click());

  $('#share').addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Sharing…';
    $('#upload-bar').hidden = false;
    try {
      let blob = null, mediaBlobs = null;
      if (mediaKind === 'video') {
        vidPreview.pause();
        const poster = renderVideoPoster(vidPreview, 720, filter);
        blob = await canvasToBlob(poster, 0.88);
      } else {
        saveCurrentSlide();
        if (slides.length > 1) {
          mediaBlobs = [];
          for (const sl of slides) {
            const b = await canvasToBlob(renderSquare(sl.source, 960, sl.filter, sl.crop, sl.edits), 0.82);
            mediaBlobs.push({ blob: b, filter: sl.filter });
          }
          blob = mediaBlobs[0].blob;
        } else {
          blob = await canvasToBlob(renderSquare(source, 960, filter, crop, edits), 0.82);
        }
      }
      const locVal = $('#location').value.trim();
      const id = await api.createPost({
        blob,
        mediaBlobs,
        videoFile: mediaKind === 'video' ? videoFile : null,
        durationSec: mediaKind === 'video' ? videoDuration : null,
        caption: $('#caption').value.trim(),
        location: locVal,
        filter,
        tags: mediaKind === 'image' ? tags : [],
        music: pickedMusic,
      });
      if (locVal) saveRecentLocation(locVal);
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
  const [blocked, muted] = await Promise.all([
    api.getBlockedUsers().catch(() => []),
    api.getMutedUsers().catch(() => []),
  ]);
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
      <button class="btn primary wide" type="submit">Save Changes</button>
    </form>
    <div class="card">
      <h2 class="page-title">Privacy & Content</h2>
      <div class="list">
        <button type="button" class="user-row" id="edit-invite" style="width:100%;background:none;border:0;text-align:left">
          <span class="topic-icon">${ICON.invite}</span>
          <span style="flex:1"><b>Invite Friends</b><small>Share your link so friends can join and follow you</small></span>
          <span class="muted">›</span>
        </button>
        <a class="user-row" href="#/close-friends">
          <span class="topic-icon" style="color:#4e9629">★</span>
          <span style="flex:1"><b>Close Friends</b><small>Choose who sees your green-ring stories</small></span>
          <span class="muted">›</span>
        </a>
        <a class="user-row" href="#/archive">
          <span class="topic-icon">◫</span>
          <span style="flex:1"><b>Archived Posts</b><small>Posts hidden from your profile grid</small></span>
          <span class="muted">›</span>
        </a>
        <div class="user-row" style="font-size:12px;color:var(--muted);line-height:1.4">
          <span class="topic-icon" style="width:32px;height:32px">${ICON.lock}</span>
          <span>All Retrogram accounts are private — only approved followers can view or interact with your posts.</span>
        </div>
      </div>
    </div>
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
    ${muted.length ? `
      <div class="card">
        <h2 class="page-title">Muted Accounts</h2>
        <div class="list" id="muted-list">${muted.map(u => `
          <div class="user-row">
            <span class="user-row-main">${avatar(u, 36)}<span><b>${esc(u.username)}</b><small>${esc(u.full_name || '')}</small></span></span>
            <button class="btn sm" data-unmute="${esc(u.id)}">Unmute</button>
          </div>`).join('')}</div>
      </div>` : ''}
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

  $('#edit-invite')?.addEventListener('click', openInviteFriendsModal);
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

  $('#muted-list')?.addEventListener('click', async e => {
    const b = e.target.closest('[data-unmute]');
    if (!b) return;
    await api.unmuteUser(b.dataset.unmute);
    b.closest('.user-row').remove();
    toast('Unmuted');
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
    localStorage.removeItem('retrogram-demo-v6');
    location.hash = '';
    location.reload();
  });
}

// ---------------------------------------------------------------
// Close Friends Manager & Archived Posts Screens
// ---------------------------------------------------------------
async function viewCloseFriends(t) {
  paint(t, spinner());
  const me = api.currentUser();
  let [friends, following] = await Promise.all([
    api.getCloseFriends().catch(() => []),
    api.getFollowing(me.id).catch(() => []),
  ]);
  const friendIds = new Set(friends.map(u => u.id));

  const render = () => {
    const candidates = following.filter(u => !friendIds.has(u.id));
    if (!paint(t, `
      <div class="search"><input id="cf-find" type="search" placeholder="Search people to add to Close Friends…" autocomplete="off"></div>
      <div id="cf-search-res" class="list" hidden></div>
      <div id="cf-main">
        <h2 class="page-title">★ Your Close Friends (${friends.length})</h2>
        <div class="list" id="cf-list">${friends.length ? friends.map(u => `
          <div class="user-row">
            <a class="user-row-main" href="#/u/${esc(u.username)}">${avatar(u, 38)}<span><b>${esc(u.username)}</b><small>${esc(u.full_name || '')}</small></span></a>
            <button class="btn sm green" data-cf-rm="${esc(u.id)}">✓ Close</button>
          </div>`).join('') : '<div class="empty small"><p>Nobody in your Close Friends list yet. Add friends below to share green-ring stories only with them.</p></div>'}</div>
        ${candidates.length ? `
          <h2 class="page-title">People You Follow</h2>
          <div class="list" id="cf-sug">${candidates.map(u => `
            <div class="user-row">
              <a class="user-row-main" href="#/u/${esc(u.username)}">${avatar(u, 38)}<span><b>${esc(u.username)}</b><small>${esc(u.full_name || '')}</small></span></a>
              <button class="btn sm" data-cf-add="${esc(u.id)}">+ Add</button>
            </div>`).join('')}</div>` : ''}
      </div>`)) return;

    const handleClick = async e => {
      const add = e.target.closest('[data-cf-add]');
      const rm = e.target.closest('[data-cf-rm]');
      if (add) {
        const uid = add.dataset.cfAdd;
        await api.addCloseFriend(uid);
        friendIds.add(uid);
        friends = await api.getCloseFriends();
        haptic('light'); toast('Added to Close Friends ★'); render();
      } else if (rm) {
        const uid = rm.dataset.cfRm;
        await api.removeCloseFriend(uid);
        friendIds.delete(uid);
        friends = friends.filter(x => x.id !== uid);
        toast('Removed from Close Friends'); render();
      }
    };
    $('#cf-main').addEventListener('click', handleClick);
    $('#cf-search-res').addEventListener('click', handleClick);

    let tmr = 0;
    $('#cf-find').addEventListener('input', e => {
      clearTimeout(tmr);
      const q = e.target.value.trim();
      const resEl = $('#cf-search-res'), mainEl = $('#cf-main');
      if (!q) { resEl.hidden = true; mainEl.hidden = false; return; }
      tmr = setTimeout(async () => {
        const found = (await api.searchUsers(q)).filter(u => u.id !== me.id);
        resEl.hidden = false; mainEl.hidden = true;
        resEl.innerHTML = found.length ? found.map(u => `
          <div class="user-row">
            <a class="user-row-main" href="#/u/${esc(u.username)}">${avatar(u, 38)}<span><b>${esc(u.username)}</b><small>${esc(u.full_name || '')}</small></span></a>
            ${friendIds.has(u.id)
              ? `<button class="btn sm green" data-cf-rm="${esc(u.id)}">✓ Close</button>`
              : `<button class="btn sm" data-cf-add="${esc(u.id)}">+ Add</button>`}
          </div>`).join('') : '<div class="empty small"><p>No matching people.</p></div>';
      }, 220);
    });
  };
  render();
}

async function viewArchive(t) {
  paint(t, gridSkeleton());
  const posts = await api.getArchivedPosts();
  paint(t, `
    <h2 class="page-title">Archived Posts (${posts.length})</h2>
    ${posts.length
      ? `${grid(posts)}<p class="muted" style="text-align:center;font-size:12px;padding:6px 14px 16px">Tap any archived post and open ••• to unarchive it back to your profile.</p>`
      : '<div class="empty"><h3>No archived posts</h3><p>Open ••• on any of your posts and choose “Archive Post” to hide it from your profile without deleting it.</p></div>'}`);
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
  const verEl = $('#ver-tag');
  if (verEl) verEl.textContent = APP_VERSION;
  $('#back-btn').addEventListener('click', () => {
    navDir = 'prev';
    if (history.length > 1) history.back();
    else go('/', 'prev');
  });
  $('#top-action').addEventListener('click', () => { if (topActionHandler) topActionHandler(); });
  // Tap top leather bar to smoothly scroll to top (classic iOS behavior!)
  $('.topbar')?.addEventListener('click', e => {
    if (e.target.closest('button, a')) return;
    if (window.scrollY > 10) { haptic('light'); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  });

  // Instagram-style Full-Screen Interactive Swipe Navigation:
  // 1. On any pushed sub-screen (with Back): swipe left-to-right ANYWHERE to pop back 1 layer!
  // 2. On main tabs (Home ↔ Explore ↔ Share ↔ Activity ↔ Profile): swipe right-to-left for next screen
  //    and left-to-right for previous screen, with live tracking + smooth directional animation!
  const edgePill = document.createElement('div');
  edgePill.className = 'edge-back-pill';
  edgePill.innerHTML = `${ICON.chevLeft}<span>Back</span>`;
  document.body.appendChild(edgePill);

  const edgeNext = document.createElement('div');
  edgeNext.className = 'edge-next-pill';
  edgeNext.innerHTML = `<span>Next</span>${ICON.chevLeft}`;
  document.body.appendChild(edgeNext);

  const hidePills = (animate = true) => {
    const tr = animate ? 'transform .2s cubic-bezier(.22,1,.36,1), opacity .18s' : 'none';
    edgePill.style.transition = tr;
    edgePill.style.opacity = '0';
    edgePill.style.transform = 'translate(-100%, -50%)';
    edgeNext.style.transition = tr;
    edgeNext.style.opacity = '0';
    edgeNext.style.transform = 'translate(100%, -50%)';
  };

  const isBlockedSwipeTarget = target => {
    if (!target) return true;
    if (target.closest('.topbar, .tabbar, .carousel-track, .crop-wrap, .crop-circle-wrap, .tag-editor-wrap, input, textarea, select, [contenteditable]')) return true;
    const scroller = target.closest('.stories-tray, .highlights-tray, .notes-tray, .suggest-strip, .tag-chips, .col-bar, .filters, .adjust-tray, .slide-tray, .loc-quick');
    if (scroller && scroller.scrollWidth > scroller.clientWidth + 2) return true;
    return false;
  };

  let gsx = 0, gsy = 0, gdx = 0, gt0 = 0;
  let gActive = false, gMode = null, gTicked = false;
  let gTabs = [], gTabIdx = -1, gCanBack = false;

  document.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || !$modal.hidden || $('.story-viewer') || $('.lightbox')
      || document.body.classList.contains('dm-screen') || document.body.classList.contains('auth-page')) {
      gActive = false; return;
    }
    if (isBlockedSwipeTarget(e.target)) { gActive = false; return; }
    const backBtn = $('#back-btn');
    gCanBack = !!(backBtn && !backBtn.hidden);
    gTabs = gCanBack ? [] : getRootTabs();
    const cur = currentPath();
    gTabIdx = gCanBack ? -1 : gTabs.findIndex(tab => tab.path === cur);
    if (!gCanBack && gTabIdx < 0) { gActive = false; return; }

    gsx = e.touches[0].clientX;
    gsy = e.touches[0].clientY;
    gdx = 0; gt0 = Date.now();
    gActive = true; gMode = null; gTicked = false;
  }, { passive: true });

  document.addEventListener('touchmove', e => {
    if (!gActive) return;
    const dx = e.touches[0].clientX - gsx;
    const dy = e.touches[0].clientY - gsy;
    if (!gMode) {
      if (Math.hypot(dx, dy) < 10) return;
      if (Math.abs(dy) >= Math.abs(dx) * 0.88) { gActive = false; return; }
      if (gCanBack) {
        if (dx > 0) {
          gMode = 'back';
          edgePill.querySelector('span').textContent = 'Back';
          edgePill.style.transition = 'none';
          $view.classList.add('swiping-back');
          $view.style.transition = 'none';
        } else {
          gActive = false; return;
        }
      } else {
        if (dx < 0) {
          if (gTabIdx < gTabs.length - 1) {
            gMode = 'tab-next';
            edgeNext.querySelector('span').textContent = gTabs[gTabIdx + 1].label;
            edgeNext.style.transition = 'none';
            $view.classList.add('swiping-next');
            $view.style.transition = 'none';
          } else {
            gMode = 'bounce-right';
            $view.style.transition = 'none';
          }
        } else {
          if (gTabIdx > 0) {
            gMode = 'tab-prev';
            edgePill.querySelector('span').textContent = gTabs[gTabIdx - 1].label;
            edgePill.style.transition = 'none';
            $view.classList.add('swiping-back');
            $view.style.transition = 'none';
          } else {
            gMode = 'bounce-left';
            $view.style.transition = 'none';
          }
        }
      }
    }

    e.preventDefault();
    gdx = dx;
    if (gMode === 'back' || gMode === 'tab-prev') {
      const shift = Math.max(0, dx);
      const pct = Math.min(1, shift / 84);
      edgePill.style.opacity = String(pct);
      edgePill.style.transform = `translate(${Math.round(-100 + pct * 100)}%, -50%)`;
      $view.style.transform = `translate3d(${Math.round(shift)}px, 0, 0)`;
      if (shift >= 76 && !gTicked) { gTicked = true; haptic('light'); }
    } else if (gMode === 'tab-next') {
      const shift = Math.min(0, dx);
      const pct = Math.min(1, -shift / 84);
      edgeNext.style.opacity = String(pct);
      edgeNext.style.transform = `translate(${Math.round(100 - pct * 100)}%, -50%)`;
      $view.style.transform = `translate3d(${Math.round(shift)}px, 0, 0)`;
      if (-shift >= 76 && !gTicked) { gTicked = true; haptic('light'); }
    } else if (gMode === 'bounce-left') {
      const shift = Math.min(42, Math.max(0, dx * 0.22));
      $view.style.transform = `translate3d(${Math.round(shift)}px, 0, 0)`;
    } else if (gMode === 'bounce-right') {
      const shift = Math.max(-42, Math.min(0, dx * 0.22));
      $view.style.transform = `translate3d(${Math.round(shift)}px, 0, 0)`;
    }
  }, { passive: false });

  const endGlobalSwipe = () => {
    if (!gActive) return;
    const mode = gMode;
    gActive = false; gMode = null;
    hidePills(true);
    if (!mode) { gdx = 0; return; }
    const dt = Math.max(16, Date.now() - gt0);
    const vx = Math.abs(gdx) / dt;

    if (mode === 'back' && (gdx >= 76 || (vx > 0.45 && gdx > 34))) {
      if (!gTicked) haptic('light');
      navDir = 'prev';
      $view.style.transition = 'transform .19s cubic-bezier(.32, .72, 0, 1)';
      $view.style.transform = 'translate3d(100%, 0, 0)';
      setTimeout(() => { history.length > 1 ? history.back() : go('/', 'prev'); }, 175);
    } else if (mode === 'tab-next' && (-gdx >= 76 || (vx > 0.45 && gdx < -34))) {
      if (!gTicked) haptic('light');
      const target = gTabs[gTabIdx + 1];
      $view.style.transition = 'transform .19s cubic-bezier(.32, .72, 0, 1)';
      $view.style.transform = 'translate3d(-100%, 0, 0)';
      setTimeout(() => { if (target) go(target.path, 'next'); }, 175);
    } else if (mode === 'tab-prev' && (gdx >= 76 || (vx > 0.45 && gdx > 34))) {
      if (!gTicked) haptic('light');
      const target = gTabs[gTabIdx - 1];
      $view.style.transition = 'transform .19s cubic-bezier(.32, .72, 0, 1)';
      $view.style.transform = 'translate3d(100%, 0, 0)';
      setTimeout(() => { if (target) go(target.path, 'prev'); }, 175);
    } else {
      $view.style.transition = 'transform .24s cubic-bezier(.22, 1, .36, 1)';
      $view.style.transform = '';
      setTimeout(() => $view.classList.remove('swiping-back', 'swiping-next'), 240);
    }
    gdx = 0;
  };
  document.addEventListener('touchend', endGlobalSwipe, { passive: true });
  document.addEventListener('touchcancel', endGlobalSwipe, { passive: true });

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
  document.querySelectorAll('.tabbar a').forEach((a, idx) => a.addEventListener('click', () => {
    haptic('light');
    const tabs = getRootTabs();
    const curIdx = tabs.findIndex(tab => tab.path === currentPath());
    if (curIdx >= 0 && curIdx !== idx) navDir = idx > curIdx ? 'next' : 'prev';
  }));
  const syncOnline = () => { const ob = $('#offline-banner'); if (ob) ob.hidden = navigator.onLine !== false; };
  window.addEventListener('online', syncOnline);
  window.addEventListener('offline', syncOnline);
  syncOnline();

  // Hide bottom tab bar cleanly whenever iPhone/mobile keyboard opens for typing or commenting!
  const isTextInput = el => {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    const tp = (el.type || 'text').toLowerCase();
    return ['text', 'search', 'email', 'password', 'url', 'tel', 'number'].includes(tp);
  };
  let kbBlurTimer = 0;
  document.addEventListener('focusin', e => {
    if (!isTextInput(e.target)) return;
    clearTimeout(kbBlurTimer);
    document.body.classList.add('kb-open');
  });
  document.addEventListener('focusout', () => {
    clearTimeout(kbBlurTimer);
    kbBlurTimer = setTimeout(() => {
      const vv = window.visualViewport;
      const vvShrunk = vv ? (window.innerHeight - vv.height > 110) : false;
      if (!isTextInput(document.activeElement) && !vvShrunk) {
        document.body.classList.remove('kb-open');
      }
    }, 120);
  });
  window.visualViewport?.addEventListener('resize', () => {
    const vv = window.visualViewport;
    if (!vv) return;
    if (window.innerHeight - vv.height > 110) document.body.classList.add('kb-open');
    else if (!isTextInput(document.activeElement)) document.body.classList.remove('kb-open');
  });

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
