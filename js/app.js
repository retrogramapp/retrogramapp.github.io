import { api, DEMO } from './api.js?v=38';
import { APP_NAME, APP_VERSION, TAGLINE, VAPID_PUBLIC_KEY } from './config.js?v=38';
import {
  FILTERS, ASPECT_PRESETS, defaultEdits, loadImage, renderFrame, renderSquare, resolveAspectRatio,
  canvasToBlob, compressCanvas, makeThumbCanvas, compressVideo, renderBoomerangVideo, cropRect, filterToCss, renderVideoPoster,
} from './filters.js?v=38';
import { fastImgSrc, hydrateCachedImages, prefetchUrls } from './media-cache.js?v=38';
import {
  openRetrogramCamera, openNativeGalleryPicker, getLatestPhotoThumb,
  rememberLatestPhotoFromCanvas, saveMediaToPhotos,
} from './camera.js?v=38';
import {
  getNativeManifest, hasNativeCap,
  nativePhotosListAlbums, nativePhotosGetAssets, nativePhotosExportAsset,
  nativeGetLocation, nativeSetBadgeCount, nativeReloadApp, nativeOpenSettings,
} from './native-bridge.js?v=38';

let newStudioCtrl = null;
let latestUserPhotoUrl = '';
let recentUserThumbs = [];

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
const $pager = document.getElementById('tab-pager');
const $track = document.getElementById('tab-track');
const $pagerDim = document.getElementById('pager-dim');
const $navStack = document.getElementById('nav-stack');
const $authHost = document.getElementById('auth-host');
const tabPaneEls = [...document.querySelectorAll('#tab-track > .tab-pane')];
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

// ---------------------------------------------------------------
// Free Web Push (Home Screen PWA) + Live In-App iOS Banners (IPA)
// ---------------------------------------------------------------
const INAPP_BANNER_KEY = 'retrogram-inapp-banners';
const inAppBannersEnabled = () => {
  try { return localStorage.getItem(INAPP_BANNER_KEY) !== '0'; } catch { return true; }
};
const setInAppBannersEnabled = on => {
  try { localStorage.setItem(INAPP_BANNER_KEY, on ? '1' : '0'); } catch {}
};

function urlBase64ToUint8Array(base64String) {
  const pad = '='.repeat((4 - (base64String.length % 4)) % 4);
  const b64 = (base64String + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function getPushEnv() {
  if (nativeBridge() || document.documentElement.classList.contains('native-ios')) return 'native-ipa';
  const hasPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (hasPush) return 'supported';
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) return 'ios-browser';
  return 'unsupported';
}

async function getSwRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  let reg = await navigator.serviceWorker.getRegistration();
  if (!reg && location.protocol.startsWith('http')) {
    reg = await navigator.serviceWorker.register('./sw.js');
  }
  return (await navigator.serviceWorker.ready) || reg;
}

async function getCurrentPushSub() {
  if (getPushEnv() !== 'supported') return null;
  try {
    const reg = await getSwRegistration();
    return (await reg?.pushManager?.getSubscription()) || null;
  } catch { return null; }
}

async function enableWebPush() {
  if (getPushEnv() !== 'supported') throw new Error('Web Push requires Safari Add to Home Screen or a desktop browser.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications blocked in iOS/browser settings.' : 'Permission dismissed.');
  const reg = await getSwRegistration();
  if (!reg?.pushManager) throw new Error('Push service unavailable.');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });
  }
  await api.savePushSubscription(sub);
  return sub;
}

async function disableWebPush() {
  const sub = await getCurrentPushSub();
  if (!sub) return;
  const ep = sub.endpoint;
  try { await sub.unsubscribe(); } catch {}
  await api.deletePushSubscription(ep).catch(() => {});
}

async function syncExistingPushSub() {
  if (!api.currentUser() || getPushEnv() !== 'supported' || Notification.permission !== 'granted') return;
  try {
    const sub = await getCurrentPushSub();
    if (sub) await api.savePushSubscription(sub);
  } catch {}
}

let pushPromptChecked = false;
function openPushOptInModal({ isDenied = false } = {}) {
  if (!$modal.hidden || $('.story-viewer') || document.body.classList.contains('auth-page')) return;
  try {
    localStorage.setItem('rg-push-prompt-last', String(Date.now()));
    localStorage.setItem('rg-push-prompt-opens', '0');
  } catch {}
  const bellSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a1.6 1.6 0 0 1 1.6 1.6v.6A6.8 6.8 0 0 1 18.8 10.8v4.5l2.3 2.7v1.2H2.9V18l2.3-2.7v-4.5A6.8 6.8 0 0 1 10.4 4.2v-.6A1.6 1.6 0 0 1 12 2zm-2.6 18.4h5.2a2.6 2.6 0 0 1-5.2 0z"/></svg>';
  const card = openModalCard(isDenied ? `
    <div class="push-prompt-head">
      <div class="push-prompt-ico">${bellSvg}</div>
      <h3>Notifications Are Off</h3>
      <p>To get alerts for messages, likes, comments, and follow requests, open <b>iPhone Settings → Notifications → Retrogram</b> and switch <b>Allow Notifications</b> on.</p>
    </div>
    <div class="push-prompt-acts">
      <button type="button" class="btn primary wide" id="pp-ok">Got It</button>
    </div>` : `
    <div class="push-prompt-head">
      <div class="push-prompt-ico">${bellSvg}</div>
      <h3>Turn on Notifications</h3>
      <p>Get instant lock-screen alerts when friends message you, like or comment on your photos, or send a follow request.</p>
    </div>
    <div class="push-prompt-acts">
      <button type="button" class="btn primary wide" id="pp-allow">Enable Notifications</button>
      <button type="button" class="btn wide" id="pp-later">Not Now</button>
    </div>`);
  $('#pp-ok', card)?.addEventListener('click', closeModal);
  $('#pp-later', card)?.addEventListener('click', closeModal);
  $('#pp-allow', card)?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Enabling…';
    try {
      await enableWebPush();
      haptic('success');
      closeModal();
      toast('Notifications enabled!');
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Enable Notifications';
      toast(err.message);
    }
  });
}

async function maybePromptForPush() {
  if (pushPromptChecked || DEMO || !api.currentUser()) return;
  if (document.body.classList.contains('auth-page') || currentPath() === '/setup-avatar') return;
  if (getPushEnv() !== 'supported') return;
  pushPromptChecked = true;
  try {
    const perm = Notification.permission;
    if (perm === 'granted') {
      const sub = await getCurrentPushSub();
      if (sub) return; // Already enabled & subscribed!
    }
    const last = Number(localStorage.getItem('rg-push-prompt-last') || '0');
    const opens = Number(localStorage.getItem('rg-push-prompt-opens') || '0') + 1;
    localStorage.setItem('rg-push-prompt-opens', String(opens));

    const firstTime = !last;
    const elapsedMs = Date.now() - last;
    const shouldRemind = perm === 'denied'
      ? elapsedMs >= 10 * 86400e3
      : (firstTime || opens >= 4 || elapsedMs >= 3 * 86400e3);

    if (!shouldRemind) return;
    setTimeout(() => {
      if (!api.currentUser() || document.body.classList.contains('auth-page')) return;
      openPushOptInModal({ isDenied: perm === 'denied' });
    }, 1100);
  } catch {}
}

let bannerTimer = 0;
let bannerUrl = null;
function hidePushBanner() {
  clearTimeout(bannerTimer);
  const el = $('#push-banner');
  if (!el) return;
  el.classList.remove('show');
  el.style.transform = '';
  setTimeout(() => { if (!el.classList.contains('show')) el.hidden = true; }, 260);
}

function showPushBanner({ title = 'Retrogram', body = '', avatarUrl = null, url = '#/' }) {
  const el = $('#push-banner');
  if (!el) return;
  clearTimeout(bannerTimer);
  bannerUrl = url;
  const media = avatarUrl
    ? `<img class="avatar" ${csrcAttr(avatarUrl)} width="38" height="38" alt="">`
    : `<img class="push-banner-ico" src="img/icon-192.png" width="38" height="38" alt="">`;
  el.innerHTML = `${media}
    <div class="push-banner-body">
      <div class="push-banner-head"><b>${esc(title)}</b><span>now</span></div>
      <p>${esc(body)}</p>
    </div>`;
  hydrateCachedImages(el);
  el.hidden = false;
  el.style.transform = '';
  void el.offsetWidth;
  el.classList.add('show');
  haptic('medium');
  bannerTimer = setTimeout(hidePushBanner, 4200);
}

function handleLiveNotification(ev) {
  if (!ev) return;
  const cur = currentPath();
  if (ev.kind === 'dm') {
    checkDirectBadge();
    preloadDirectInbox();
    if (cur === `/direct/${ev.actorId}`) return; // Already reading this chat!
  } else if (ev.kind === 'group') {
    preloadDirectInbox();
    if (cur === `/group/${ev.groupId}`) return; // Already reading this group!
  } else {
    $('#activity-dot').hidden = false;
    refreshTab(3);
  }
  if (!inAppBannersEnabled()) return;
  showPushBanner({ title: ev.title, body: ev.body, avatarUrl: ev.avatarUrl, url: ev.url });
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
    const blob = await compressCanvas(out, { maxBytes: 35 * 1024, initialQuality: 0.84 });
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
    const blob = await compressCanvas(renderSquare(src, 800, 'normal', crop), { maxBytes: 110 * 1024, initialQuality: 0.84 });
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
// Shared Music Audio Controller (Bulletproof Persistent <audio> for iOS WKWebView & PWA)
// ---------------------------------------------------------------
const SILENT_WAV = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
let sharedAudio = null, activeAudioUrl = '', activeAudioBtn = null, activeAudioIdle = '♪ Play';
let activeAudioSource = '', activeAudioOnState = null, activeAudioMeta = null;
let musicMutedByUser = false, audioUnlocked = false, pendingAutoPlay = null, audioSeq = 0;

function setBtnAudioVisual(btn, playing, playingHtml, idleText, onStateChange) {
  if (typeof onStateChange === 'function') {
    try { onStateChange(playing); } catch {}
    return;
  }
  if (!btn) return;
  btn.classList.toggle('playing', !!playing);
  if (playing) btn.innerHTML = playingHtml;
  else btn.textContent = idleText;
}

async function recoverExpiredAudio(failedSeq) {
  const meta = activeAudioMeta;
  if (!meta || meta.retried || (!meta.track && !meta.artist)) return false;
  meta.retried = true;
  try {
    const q = `${meta.track || ''} ${meta.artist || ''}`.trim();
    if (!q) return false;
    const hits = await api.searchMusic(q);
    if (failedSeq !== audioSeq) return true; // another track superseded us
    const fresh = (hits || []).find(t => t?.previewUrl && t.previewUrl !== activeAudioUrl);
    if (!fresh?.previewUrl) return false;
    const freshUrl = fresh.previewUrl.replace(/^http:\/\//i, 'https://');
    if (meta.musicObj) meta.musicObj.previewUrl = freshUrl;
    const audio = getSharedAudio();
    activeAudioUrl = freshUrl;
    audio.muted = false;
    audio.volume = 0.9;
    audio.src = freshUrl;
    audio.load();
    await audio.play();
    if (failedSeq === audioSeq) {
      audioUnlocked = true;
      setBtnAudioVisual(activeAudioBtn, true, meta.playingHtml, activeAudioIdle, activeAudioOnState);
    }
    return true;
  } catch {
    return false;
  }
}

function getSharedAudio() {
  if (!sharedAudio) {
    sharedAudio = document.createElement('audio');
    sharedAudio.setAttribute('playsinline', '');
    sharedAudio.setAttribute('webkit-playsinline', '');
    sharedAudio.preload = 'auto';
    sharedAudio.hidden = true;
    sharedAudio.addEventListener('ended', () => {
      if (!activeAudioUrl) return;
      if (activeAudioSource.startsWith('story:') || activeAudioSource.startsWith('feed:') || activeAudioSource.startsWith('post:')) {
        try { sharedAudio.currentTime = 0; sharedAudio.play().catch(() => {}); } catch {}
      } else {
        stopAllMusic();
      }
    });
    sharedAudio.addEventListener('error', () => {
      const seq = audioSeq;
      if (!activeAudioUrl) return;
      recoverExpiredAudio(seq).then(ok => {
        if (!ok && seq === audioSeq) stopAllMusic();
      });
    });
    document.body.appendChild(sharedAudio);
  }
  return sharedAudio;
}

function unlockAudioOnce() {
  if (audioUnlocked) return;
  const unlock = () => {
    if (audioUnlocked) return;
    audioUnlocked = true;
    document.removeEventListener('pointerdown', unlock, true);
    document.removeEventListener('touchstart', unlock, true);
    if (pendingAutoPlay) {
      const req = pendingAutoPlay;
      pendingAutoPlay = null;
      autoPlayMusic(req.url, req.btn, req.playingHtml, req.idleText, req.source, {
        forceUnmute: true,
        meta: req.meta,
        onStateChange: req.onStateChange,
      });
      return;
    }
    // Synchronously unlock WebKit audio context on first touch without interrupting active playback
    if (!activeAudioUrl) {
      try {
        const a = getSharedAudio();
        a.muted = true;
        a.src = SILENT_WAV;
        const p = a.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (!activeAudioUrl) { a.pause(); a.muted = false; a.removeAttribute('src'); }
          }).catch(() => { if (!activeAudioUrl) a.muted = false; });
        }
      } catch {}
    }
  };
  document.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  document.addEventListener('touchstart', unlock, { capture: true, passive: true });
}

function stopAllMusic() {
  audioSeq++;
  pendingAutoPlay = null;
  if (sharedAudio) {
    try { sharedAudio.pause(); sharedAudio.currentTime = 0; } catch {}
  }
  setBtnAudioVisual(activeAudioBtn, false, '', activeAudioIdle, activeAudioOnState);
  activeAudioBtn = null;
  activeAudioOnState = null;
  activeAudioMeta = null;
  activeAudioUrl = '';
  activeAudioSource = '';
}

function pauseActiveMusic() {
  if (sharedAudio && !sharedAudio.paused) {
    try { sharedAudio.pause(); } catch {}
  }
}

function resumeActiveMusic() {
  if (sharedAudio && activeAudioUrl && sharedAudio.paused && !musicMutedByUser) {
    try { sharedAudio.play().catch(() => {}); } catch {}
  }
}

const normalizeAudioUrl = url => {
  const u = (url || '').trim();
  if (!u) return '';
  return /^http:\/\/(?!127\.0\.0\.1|localhost)/i.test(u) ? u.replace(/^http:\/\//i, 'https://') : u;
};

function autoPlayMusic(url, btn, playingHtml = '<span class="eq-bars"><i></i><i></i><i></i></span> Playing', idleText = '♪ Play', source = '', { forceUnmute = false, meta = null, onStateChange = null } = {}) {
  const cleanUrl = normalizeAudioUrl(url);
  if (!cleanUrl) return;
  if (forceUnmute) musicMutedByUser = false;
  if (musicMutedByUser) {
    setBtnAudioVisual(btn, false, playingHtml, idleText, onStateChange);
    return;
  }
  if (activeAudioUrl === cleanUrl && activeAudioSource === source && sharedAudio && !sharedAudio.paused) {
    activeAudioBtn = btn || null;
    activeAudioIdle = idleText;
    activeAudioOnState = onStateChange || null;
    setBtnAudioVisual(btn, true, playingHtml, idleText, onStateChange);
    return;
  }
  stopAllMusic();
  const mySeq = ++audioSeq;
  const audio = getSharedAudio();
  audio.muted = false;
  audio.volume = 0.9;
  if (audio.src !== cleanUrl) {
    audio.src = cleanUrl;
    try { audio.load(); } catch {}
  } else {
    try { audio.currentTime = 0; } catch {}
  }
  activeAudioUrl = cleanUrl;
  activeAudioSource = source;
  activeAudioBtn = btn || null;
  activeAudioIdle = idleText;
  activeAudioOnState = onStateChange || null;
  activeAudioMeta = meta ? { ...meta, playingHtml, retried: false } : null;
  setBtnAudioVisual(btn, true, playingHtml, idleText, onStateChange);
  const p = audio.play();
  if (p && typeof p.then === 'function') {
    p.then(() => {
      if (mySeq !== audioSeq) return;
      audioUnlocked = true;
      pendingAutoPlay = null;
      setBtnAudioVisual(btn, true, playingHtml, idleText, onStateChange);
    }).catch(err => {
      // CRITICAL: Ignore stale AbortError from a superseded play() so it NEVER turns off the new story's music!
      if (mySeq !== audioSeq) return;
      if (err?.name === 'AbortError') return;
      if (err?.name === 'NotSupportedError' && activeAudioMeta && !activeAudioMeta.retried) {
        recoverExpiredAudio(mySeq).then(ok => {
          if (!ok && mySeq === audioSeq) stopAllMusic();
        });
        return;
      }
      // Browser blocked ungestured autoplay — queue to begin automatically on first touch!
      pendingAutoPlay = { url: cleanUrl, btn, playingHtml, idleText, source, meta, onStateChange };
      audioUnlocked = false;
      unlockAudioOnce();
      setBtnAudioVisual(btn, false, playingHtml, idleText, onStateChange);
      activeAudioUrl = '';
      activeAudioBtn = null;
      activeAudioOnState = null;
      activeAudioMeta = null;
      activeAudioSource = '';
    });
  }
}

function toggleMusicPreview(url, btn, playingHtml = '<span class="eq-bars"><i></i><i></i><i></i></span> Playing', idleText = '♪ Play', { meta = null, onStateChange = null, source = 'manual' } = {}) {
  const cleanUrl = normalizeAudioUrl(url);
  if (!cleanUrl) return toast('No audio preview available for this track.');
  const isSamePlaying = activeAudioUrl === cleanUrl && sharedAudio && !sharedAudio.paused;
  if (isSamePlaying) {
    musicMutedByUser = true;
    stopAllMusic();
    setBtnAudioVisual(btn, false, playingHtml, idleText, onStateChange);
    return false;
  }
  musicMutedByUser = false;
  stopAllMusic();
  const mySeq = ++audioSeq;
  const audio = getSharedAudio();
  audio.muted = false;
  audio.volume = 0.9;
  if (audio.src !== cleanUrl) {
    audio.src = cleanUrl;
    try { audio.load(); } catch {}
  } else {
    try { audio.currentTime = 0; } catch {}
  }
  activeAudioUrl = cleanUrl;
  activeAudioSource = source;
  activeAudioBtn = btn || null;
  activeAudioIdle = idleText;
  activeAudioOnState = onStateChange || null;
  activeAudioMeta = meta ? { ...meta, playingHtml, retried: false } : null;
  setBtnAudioVisual(btn, true, playingHtml, idleText, onStateChange);
  const p = audio.play();
  if (p && typeof p.then === 'function') {
    p.then(() => {
      if (mySeq !== audioSeq) return;
      audioUnlocked = true;
      setBtnAudioVisual(btn, true, playingHtml, idleText, onStateChange);
    }).catch(err => {
      if (mySeq !== audioSeq || err?.name === 'AbortError') return;
      recoverExpiredAudio(mySeq).then(ok => {
        if (!ok && mySeq === audioSeq) {
          stopAllMusic();
          setBtnAudioVisual(btn, false, playingHtml, idleText, onStateChange);
          toast('Tap again to play preview.');
        }
      });
    });
  }
  return true;
}

function observeFeedMusic(container, isPaneVisible) {
  if (!container || typeof IntersectionObserver === 'undefined') return () => {};
  const ratios = new Map();
  const pickVisibleMusic = () => {
    if (!isPaneVisible() || document.hidden || !$modal.hidden || $('.story-viewer') || $('.rg-cam')) return;
    let bestBtn = null, bestRatio = 0.54, bestId = '';
    for (const [el, ratio] of ratios.entries()) {
      if (!el.isConnected) { ratios.delete(el); continue; }
      if (ratio >= bestRatio) {
        const b = el.querySelector('[data-action="post-music"]');
        if (b && b.dataset.url) {
          bestRatio = ratio;
          bestBtn = b;
          bestId = el.dataset.id || '';
        }
      }
    }
    if (bestBtn) {
      autoPlayMusic(bestBtn.dataset.url, bestBtn, '<span class="eq-bars"><i></i><i></i><i></i></span> Playing', '♪ Play', `feed:${bestId}`);
    } else if (activeAudioSource.startsWith('feed:')) {
      stopAllMusic();
    }
  };
  const io = new IntersectionObserver(entries => {
    for (const ent of entries) ratios.set(ent.target, ent.intersectionRatio);
    pickVisibleMusic();
  }, { threshold: [0, 0.25, 0.55, 0.78, 1] });

  const attachPosts = () => {
    container.querySelectorAll('.post').forEach(art => {
      if (art.querySelector('[data-action="post-music"]')) io.observe(art);
    });
  };
  attachPosts();
  return { refresh: attachPosts, disconnect: () => { io.disconnect(); ratios.clear(); } };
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
  if (askGps && hasNativeCap('location')) {
    try {
      const nat = await nativeGetLocation();
      if (nat?.ok) {
        cachedUserCoords = { lat: nat.lat, lon: nat.lon };
        if (Array.isArray(nat.places) && nat.places.length) {
          cachedNearbyPlaces = nat.places;
          return nat.places;
        }
      }
    } catch {}
  }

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
    <input type="file" id="st-cam-file" accept="image/*" capture="environment" hidden>
    <div id="st-pick" style="display:flex;gap:10px;justify-content:center;padding:18px 0">
      <button type="button" class="btn primary" id="st-cam">Open Camera</button>
      <button type="button" class="btn" id="st-choose">Photo Library</button>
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

  const loadStoryFile = async (f, initialFilter = null) => {
    if (!f) return;
    try { src = await loadImage(f); } catch (err) { return toast(err.message); }
    if (initialFilter && FILTERS[initialFilter]) {
      filter = initialFilter;
      $('#st-filters', card).querySelectorAll('button').forEach(x => {
        const on = x.dataset.sf === filter;
        x.style.borderColor = on ? 'var(--accent-2)' : '';
        x.style.color = on ? 'var(--accent-2)' : '';
        x.style.fontWeight = on ? 'bold' : '';
      });
    }
    $('#st-pick', card).hidden = true;
    $('#st-edit', card).hidden = false;
    draw();
    bindPanPinch($('#st-wrap', card), () => src, crop, draw);
    renderMusSlot();
  };

  $('#st-choose', card).addEventListener('click', () => $('#st-file', card).click());
  $('#st-cam', card).addEventListener('click', () => {
    openRetrogramCamera({
      allowVideo: false,
      onCapture: ({ file, filter: camFlt }) => loadStoryFile(file, camFlt),
      onLibrary: () => $('#st-file', card).click(),
      onSystemFallback: () => $('#st-cam-file', card).click(),
    });
  });
  $('#st-file', card).addEventListener('change', e => loadStoryFile(e.target.files[0]));
  $('#st-cam-file', card).addEventListener('change', e => loadStoryFile(e.target.files[0]));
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
      const blob = await compressCanvas(renderSquare(src, 960, filter, crop), { maxBytes: 140 * 1024, initialQuality: 0.84 });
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

function openStoryViewer(groups, startGroupIdx = 0, { isHighlight = false, highlightId = null, sourceEl = null, onChange = null } = {}) {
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

  let timer = 0, paused = false, remainingMs = 5500, startedAt = 0, closing = false, didOpenAnim = false;

  const findTargetCircle = () => {
    const curGroup = groups[gIdx];
    let el = null;
    if (isHighlight && highlightId != null) {
      const safeId = String(highlightId).replace(/["\\]/g, '\\$&');
      el = document.querySelector(`.hl-item[data-hl-id="${safeId}"] .hl-circle`) || sourceEl;
    } else if (curGroup?.user?.id) {
      const safeUid = String(curGroup.user.id).replace(/["\\]/g, '\\$&');
      el = document.querySelector(`.story-item[data-story-uid="${safeUid}"] .story-ring`) || sourceEl;
    } else {
      el = sourceEl;
    }
    if (!el || !el.isConnected) return null;
    // If user advanced to a circle scrolled horizontally in the tray, bring it smoothly into view first
    if (el.closest('.stories-tray, .highlights-tray')) {
      try { el.scrollIntoView({ behavior: 'instant', inline: 'center', block: 'nearest' }); } catch {}
    }
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 402, vh = window.innerHeight || 874;
    if (rect.width < 12 || rect.height < 12 || rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) {
      return null;
    }
    return { el, rect };
  };

  const circleGeom = rect => {
    const W = root.clientWidth || window.innerWidth || 402;
    const H = root.clientHeight || window.innerHeight || 874;
    const cropV = Math.max(0, (H - W) / 2);
    const cropH = Math.max(0, (W - H) / 2);
    const diameter = Math.min(W, H);
    const circleSize = Math.max(24, Math.min(rect.width, rect.height) - 4);
    const s = Math.max(0.08, circleSize / diameter);
    const tx = (rect.left + rect.width / 2) - (W / 2);
    const ty = (rect.top + rect.height / 2) - (H / 2);
    const circleClip = `inset(${Math.round(cropV)}px ${Math.round(cropH)}px ${Math.round(cropV)}px ${Math.round(cropH)}px round ${Math.round(diameter / 2)}px)`;
    return { tx, ty, s, circleClip };
  };

  const syncSeenRing = () => {
    if (isHighlight) return;
    groups.forEach(g => {
      if (!g?.user?.id || (me && g.user.id === me.id)) return;
      const allSeen = g.stories?.length && g.stories.every(st => st.seen);
      if (allSeen) {
        g.hasUnseen = false;
        const safeUid = String(g.user.id).replace(/["\\]/g, '\\$&');
        const ring = document.querySelector(`.story-item[data-story-uid="${safeUid}"] .story-ring`);
        ring?.classList.remove('unseen');
      }
    });
  };

  const close = () => {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    stopAllMusic();
    syncSeenRing();
    root.remove();
  };

  const dismissToCircle = (curRadius = 0) => {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    stopAllMusic();
    root.classList.add('closing');
    const card = $('#sv-card', root);
    const target = findTargetCircle();

    if (card && target) {
      const { tx, ty, s, circleClip } = circleGeom(target.rect);
      const startClip = `inset(0px 0px 0px 0px round ${Math.max(0, Math.round(curRadius))}px)`;
      // Hand off seamlessly from current dragged position/radius to GPU clip-path morph
      card.style.transition = 'none';
      card.style.borderRadius = '0px';
      card.style.clipPath = startClip;
      card.style.webkitClipPath = startClip;
      void card.offsetWidth;

      root.style.transition = 'background .28s cubic-bezier(.32, .72, 0, 1)';
      root.style.background = 'rgba(10, 9, 8, 0)';
      card.style.transition = 'transform .32s cubic-bezier(.32, .72, 0, 1), clip-path .32s cubic-bezier(.32, .72, 0, 1), -webkit-clip-path .32s cubic-bezier(.32, .72, 0, 1), opacity .1s ease .22s';
      card.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${s.toFixed(4)})`;
      card.style.clipPath = circleClip;
      card.style.webkitClipPath = circleClip;
      card.style.opacity = '0';

      setTimeout(() => {
        syncSeenRing();
        target.el.classList.remove('sv-land');
        void target.el.offsetWidth;
        target.el.classList.add('sv-land');
        setTimeout(() => target.el.classList.remove('sv-land'), 280);
      }, 240);
      setTimeout(() => root.remove(), 340);
      return;
    }

    // Fallback when circle is scrolled off-screen: shrink smoothly upward (never drops to bottom)
    root.style.transition = 'background .24s ease';
    root.style.background = 'rgba(10, 9, 8, 0)';
    if (card) {
      card.style.transition = 'transform .26s cubic-bezier(.32, .72, 0, 1), border-radius .24s ease, opacity .2s ease';
      card.style.transform = 'translate3d(0, -28%, 0) scale(0.24)';
      card.style.borderRadius = '50%';
      card.style.opacity = '0';
    }
    syncSeenRing();
    setTimeout(() => root.remove(), 260);
  };

  const pauseStory = (hideChrome = false) => {
    if (paused) return;
    paused = true;
    clearTimeout(timer);
    remainingMs = Math.max(400, remainingMs - (Date.now() - startedAt));
    root.classList.add(hideChrome ? 'holding' : 'paused');
    $('#sv-vid', root)?.pause();
    pauseActiveMusic();
  };
  const resumeStory = () => {
    if (!paused) return;
    paused = false;
    root.classList.remove('holding', 'paused');
    startedAt = Date.now();
    $('#sv-vid', root)?.play().catch(() => {});
    resumeActiveMusic();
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
      else dismissToCircle(0);
    } else {
      if (sIdx > 0) { sIdx--; render(); }
      else if (gIdx > 0) { gIdx--; sIdx = Math.max(0, groups[gIdx].stories.length - 1); render(); }
      else render();
    }
  };

  const startTimer = (durMs = 5500) => {
    clearTimeout(timer);
    remainingMs = durMs;
    if (paused) return;
    startedAt = Date.now();
    timer = setTimeout(() => advance(1), remainingMs);
  };

  const EYE_PEOPLE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  const TRASH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
  const STAR_HL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l2.9 6.2L22 9.2l-5 4.9 1.2 6.9L12 17.7 5.8 21 7 14.1 2 9.2l7.1-1L12 2z"/></svg>';
  const SAVE_DL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>';
  const SOUND_ON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5.5a9.5 9.5 0 0 1 0 13"/></svg>';
  const SOUND_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>';
  const CAM_ADD_SVG = ICON.camera;

  const render = () => {
    clearTimeout(timer);
    stopAllMusic();
    const g = groups[gIdx];
    const s = g?.stories?.[sIdx];
    if (!s) return close();
    const isMine = me && g.user.id === me.id;
    const isVideoStory = s.media_type === 'video' && s.video_url;
    const hasStoryMusic = !!(s.music?.track && !isVideoStory);
    const hasAudioControl = hasStoryMusic || isVideoStory;
    const storyDurMs = isVideoStory ? Math.max(3000, Math.min(15500, Math.round((s.duration_sec || 10) * 1000))) : 5500;
    if (!isHighlight && !isMine && !s.seen) {
      s.seen = true;
      api.markStoryViewed(s.id).catch(() => {});
    }

    const musicSubLine = hasStoryMusic
      ? `<div class="sv-head-sub" id="sv-music-line"><span class="sv-music-note">♪</span><span class="sv-music-text">${esc(s.music.track)}${s.music.artist ? ` — ${esc(s.music.artist)}` : ''}</span></div>`
      : '';

    root.innerHTML = `<div class="sv-card" id="sv-card">
      <div class="sv-media-frame" id="sv-media-frame">
        <div class="sv-bars">
          ${g.stories.map((_, i) => `<div class="sv-bar ${i < sIdx ? 'done' : i === sIdx ? 'active' : ''}" style="${i === sIdx ? `--sv-dur:${(storyDurMs / 1000).toFixed(2)}s` : ''}"><i></i></div>`).join('')}
        </div>
        <div class="sv-head">
          <a href="#/u/${esc(g.user.username)}" id="sv-prof" class="sv-prof-link">
            ${avatar(g.user, 34)}
            <div class="sv-prof-meta">
              <div class="sv-prof-top">
                <b>${esc(g.user.username)}${vbadge(g.user)}</b>
                <span class="sv-time">${timeAgo(s.created_at)}</span>
                ${s.close_friends_only ? '<span class="sv-cf-pill">★ Close Friends</span>' : ''}
              </div>
              ${musicSubLine}
            </div>
          </a>
          <div class="sv-head-acts">
            ${hasAudioControl ? `<button type="button" class="sv-head-btn sv-sound-btn" id="sv-sound-btn" aria-label="Toggle sound">${SOUND_ON_SVG}</button>` : ''}
            <button type="button" class="sv-head-btn sv-close" id="sv-close" aria-label="Close">×</button>
          </div>
        </div>
        <div class="sv-stage">
          ${isVideoStory
            ? `<video id="sv-vid" src="${esc(s.video_url)}" poster="${esc(fastImgSrc(s.image_url))}" playsinline autoplay loop style="filter:${esc(filterToCss(s.filter))}"></video>`
            : `<img ${csrcAttr(s.image_url)} decoding="async" alt="">`}
          <div class="sv-tap-l" id="sv-prev"></div>
          <div class="sv-tap-r" id="sv-next"></div>
          ${s.caption ? `<div class="sv-caption">${esc(s.caption)}</div>` : ''}
        </div>
      </div>
      <div class="sv-foot" id="sv-foot">
        ${isMine ? `
          ${!isHighlight ? `<button type="button" class="sv-owner-activity" id="sv-views"><span class="sv-owner-avs" id="sv-owner-avs"></span><span id="sv-views-lbl">↑ Activity</span></button>` : ''}
          <div class="sv-owner-acts">
            ${!isHighlight ? `<button type="button" class="sv-owner-act" id="sv-add-hl">${STAR_HL_SVG}<span>Highlight</span></button>` : ''}
            <button type="button" class="sv-owner-act danger" id="sv-del" aria-label="Delete">${TRASH_SVG}${isHighlight ? '<span>Delete Highlight</span>' : ''}</button>
          </div>
        ` : `
          <form id="sv-reply-form" class="sv-reply-form">
            <input id="sv-reply" type="text" maxlength="400" placeholder="Send message…" autocomplete="off" enterkeyhint="send">
            <button type="submit" class="sv-send-pill" id="sv-send-btn" hidden>Send</button>
          </form>
          <div class="sv-quick-rx" id="sv-quick-rx">
            <button type="button" class="sv-rx-btn" data-rx="❤️" aria-label="React heart">❤️</button>
            <button type="button" class="sv-rx-btn" data-rx="🔥" aria-label="React fire">🔥</button>
            <button type="button" class="sv-rx-btn" data-rx="😂" aria-label="React laugh">😂</button>
          </div>
          <button type="button" class="sv-icon-btn ${s.liked_by_me ? 'liked' : ''}" id="sv-like-btn" aria-label="${s.liked_by_me ? 'Unlike story' : 'Like story'}">${ICON.heart}</button>
        `}
      </div>
    </div>`;

    // Hydrate cached story image & prefetch next story so tapping forward is instant!
    hydrateCachedImages(root);
    const nextStory = g.stories[sIdx + 1] || groups[gIdx + 1]?.stories?.[0];
    if (nextStory?.image_url) prefetchUrls([nextStory.image_url]);

    // Auto-play story music (or video audio) right when the story appears — with single clean Sound On/Off icon!
    const soundBtn = $('#sv-sound-btn', root);
    const setSoundVisual = isOn => {
      if (!soundBtn) return;
      soundBtn.classList.toggle('playing', !!isOn);
      soundBtn.classList.toggle('muted', !isOn);
      soundBtn.innerHTML = isOn ? SOUND_ON_SVG : SOUND_OFF_SVG;
      soundBtn.setAttribute('aria-label', isOn ? 'Mute sound' : 'Unmute sound');
    };

    if (hasStoryMusic && s.music?.previewUrl) {
      const meta = { track: s.music.track, artist: s.music.artist, musicObj: s.music };
      autoPlayMusic(s.music.previewUrl, soundBtn, '', '', `story:${s.id}`, {
        forceUnmute: true,
        meta,
        onStateChange: setSoundVisual,
      });
      soundBtn?.addEventListener('click', e => {
        e.stopPropagation();
        haptic('light');
        toggleMusicPreview(s.music.previewUrl, soundBtn, '', '', {
          meta,
          onStateChange: setSoundVisual,
          source: `story:${s.id}`,
        });
      });
    } else if (hasStoryMusic && !s.music?.previewUrl && s.music?.track) {
      // Story saved with track/artist but missing previewUrl: look up live iTunes preview seamlessly!
      setSoundVisual(false);
      api.searchMusic(`${s.music.track} ${s.music.artist || ''}`).then(hits => {
        if (closing || g.stories[sIdx]?.id !== s.id) return;
        const hit = (hits || []).find(t => t?.previewUrl);
        if (!hit) return;
        s.music.previewUrl = hit.previewUrl;
        const meta = { track: s.music.track, artist: s.music.artist, musicObj: s.music };
        autoPlayMusic(s.music.previewUrl, soundBtn, '', '', `story:${s.id}`, {
          forceUnmute: true,
          meta,
          onStateChange: setSoundVisual,
        });
        soundBtn?.addEventListener('click', e => {
          e.stopPropagation();
          haptic('light');
          toggleMusicPreview(s.music.previewUrl, soundBtn, '', '', {
            meta,
            onStateChange: setSoundVisual,
            source: `story:${s.id}`,
          });
        });
      }).catch(() => {});
    }

    const svVid = $('#sv-vid', root);
    if (svVid) {
      svVid.muted = false;
      setSoundVisual(true);
      svVid.play().catch(() => {
        svVid.muted = true;
        setSoundVisual(false);
        svVid.play().catch(() => {});
      });
      soundBtn?.addEventListener('click', e => {
        e.stopPropagation();
        haptic('light');
        svVid.muted = !svVid.muted;
        setSoundVisual(!svVid.muted);
      });
    }

    // Force bar animation restart with exact story duration
    const activeBar = $('.sv-bar.active', root);
    if (activeBar) {
      const barFill = $('i', activeBar);
      if (barFill) barFill.style.animationDuration = `${(storyDurMs / 1000).toFixed(2)}s`;
      activeBar.classList.remove('active');
      void activeBar.offsetWidth;
      activeBar.classList.add('active');
    }

    // Shared actions for Highlight & Delete (accessible from both bottom bar and Viewers drawer)
    const triggerAddHighlight = async (onDoneResume = resumeStory) => {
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
        </form>`, { onClose: onDoneResume });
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
    };

    const triggerDeleteStory = async (onDoneResume = resumeStory) => {
      pauseStory(false);
      if (isHighlight && highlightId) {
        if (!(await openConfirm({ title: 'Delete this highlight from your profile?', confirmLabel: 'Delete Highlight' }))) {
          onDoneResume?.(); return;
        }
        await api.deleteHighlight(highlightId);
        close(); toast('Highlight deleted'); onChange?.();
      } else {
        if (!(await openConfirm({ title: 'Delete this story?', confirmLabel: 'Delete Story' }))) {
          onDoneResume?.(); return;
        }
        await api.deleteStory(s.id);
        close(); toast('Story deleted'); onChange?.();
      }
    };

    // Owner: pre-populate overlapping mini-avatars & viewer/heart count on bottom bar
    let cachedViews = null;
    if (isMine && !isHighlight) {
      api.getStoryViews(s.id).then(views => {
        if (closing || g.stories[sIdx]?.id !== s.id) return;
        cachedViews = views;
        const avBox = $('#sv-owner-avs', root);
        const lbl = $('#sv-views-lbl', root);
        if (avBox) {
          avBox.innerHTML = views.slice(0, 3).map(v => `<img ${csrcAttr(v.user?.avatar_url || DEFAULT_AVATAR)} alt="">`).join('');
          hydrateCachedImages(avBox);
        }
        const hearts = views.filter(v => v.liked).length;
        if (lbl) {
          lbl.textContent = views.length
            ? `${views.length}${hearts ? ` · ♥ ${hearts}` : ''}`
            : '↑ Activity';
        }
      }).catch(() => {});
    }

    // Pull-up minimizing Viewers Sheet (matches reference layout with Retrogram styling!)
    let insightsEl = null;
    const closeInsightsSheet = () => {
      if (!insightsEl) return;
      const el = insightsEl;
      insightsEl = null;
      el.style.transition = 'transform .28s cubic-bezier(.32, .72, 0, 1)';
      el.style.transform = 'translate3d(0, 100%, 0)';
      el.classList.remove('open');
      setTimeout(() => el.remove(), 290);
      resumeStory();
    };

    const openInsightsSheet = async (initialIdx = sIdx) => {
      if (!isMine || isHighlight || closing || insightsEl) return;
      pauseStory(false);
      let viewIdx = initialIdx;

      insightsEl = document.createElement('div');
      insightsEl.className = 'sv-insights';
      root.appendChild(insightsEl);

      const paintInsights = async () => {
        if (!insightsEl || closing) return;
        const curStory = g.stories[viewIdx];
        if (!curStory) return closeInsightsSheet();
        const isCurrent = viewIdx === sIdx;
        const views = (isCurrent && cachedViews)
          ? cachedViews
          : await api.getStoryViews(curStory.id).catch(() => []);
        if (!insightsEl || closing) return;
        if (isCurrent) cachedViews = views;
        const likeCount = views.filter(v => v.liked).length;

        insightsEl.innerHTML = `
          <div class="sv-ins-top" id="sv-ins-top">
            <div class="sv-ins-bar">
              <button type="button" class="sv-ins-bar-btn" id="sv-ins-hl-top" aria-label="Add to Highlight">${STAR_HL_SVG}</button>
              <button type="button" class="sv-ins-bar-btn" id="sv-ins-close" aria-label="Close viewers">×</button>
            </div>
            <div class="sv-ins-strip" id="sv-ins-strip">
              ${g.stories.map((st, idx) => `
                <button type="button" class="sv-mini-card ${idx === viewIdx ? 'active' : ''}" data-mini-idx="${idx}" aria-label="Story ${idx + 1}">
                  <img ${csrcAttr(st.image_url)} alt="">
                </button>`).join('')}
              <button type="button" class="sv-mini-card add-card" id="sv-ins-add" aria-label="Add to Story">${CAM_ADD_SVG}</button>
            </div>
            <div class="sv-ins-notch"></div>
          </div>
          <div class="sv-ins-drawer">
            <div class="sv-ins-tabs">
              <div class="sv-ins-tab-left">
                <div class="sv-ins-tab-ind">${EYE_PEOPLE_SVG}<span>${views.length}</span></div>
                ${likeCount > 0 ? `<span class="sv-ins-heart-pill">♥ ${likeCount}</span>` : ''}
              </div>
              <div class="sv-ins-tab-right">
                <button type="button" class="sv-ins-tool" id="sv-ins-save" aria-label="Save to Photos">${SAVE_DL_SVG}</button>
                <button type="button" class="sv-ins-tool" id="sv-ins-hl" aria-label="Highlight">${STAR_HL_SVG}</button>
                <button type="button" class="sv-ins-tool danger" id="sv-ins-del" aria-label="Delete">${TRASH_SVG}</button>
              </div>
            </div>
            <div class="sv-ins-body" id="sv-ins-body">
              <h3 class="sv-ins-title">Viewers</h3>
              ${views.length ? views.map(v => `
                <div class="sv-viewer-row">
                  <a class="sv-viewer-av" href="#/u/${esc(v.user.username)}" data-ins-go="1">
                    ${avatar(v.user, 40)}
                    ${v.liked ? '<span class="sv-viewer-heart-badge" title="Liked your story">♥</span>' : ''}
                  </a>
                  <a class="sv-viewer-info" href="#/u/${esc(v.user.username)}" data-ins-go="1">
                    <b class="uname-wrap">${esc(v.user.username)}${vbadge(v.user)}</b>
                    <small class="${v.liked ? 'liked-note' : ''}">${v.liked ? '♥ Liked your story · ' : ''}${timeAgo(v.viewed_at)}</small>
                  </a>
                  <a class="sv-viewer-dm" href="#/direct/${esc(v.user.id)}" data-ins-go="1" aria-label="Message @${esc(v.user.username)}">${ICON.send}</a>
                </div>`).join('') : '<div class="sv-ins-empty">No one has seen this yet.</div>'}
            </div>
          </div>`;

        hydrateCachedImages(insightsEl);
        $('#sv-ins-close', insightsEl)?.addEventListener('click', closeInsightsSheet);
        $('#sv-ins-hl-top', insightsEl)?.addEventListener('click', () => triggerAddHighlight(() => {}));
        $('#sv-ins-hl', insightsEl)?.addEventListener('click', () => triggerAddHighlight(() => {}));
        $('#sv-ins-del', insightsEl)?.addEventListener('click', () => triggerDeleteStory(() => {}));
        $('#sv-ins-save', insightsEl)?.addEventListener('click', async () => {
          try {
            const resp = await fetch(curStory.video_url || curStory.image_url);
            const blob = await resp.blob();
            const res = await saveMediaToPhotos({
              blob,
              filename: `retrogram-story-${Date.now()}.${curStory.video_url ? 'mp4' : 'jpg'}`,
              kind: curStory.video_url ? 'video' : 'image',
            });
            if (res.ok) { haptic('success'); toast(res.method === 'native' ? 'Saved to Photos!' : 'Story saved!'); }
          } catch { toast('Could not save story.'); }
        });
        $('#sv-ins-add', insightsEl)?.addEventListener('click', () => {
          close();
          if (newStudioCtrl) newStudioCtrl.openCamera(0, { defaultDest: 'story', defaultAspect: '9:16' });
          else openCreateStoryModal(onChange);
        });
        insightsEl.querySelectorAll('[data-mini-idx]').forEach(btn => {
          btn.addEventListener('click', () => {
            const nextI = +btn.dataset.miniIdx;
            if (nextI === viewIdx) return;
            viewIdx = nextI;
            sIdx = nextI;
            cachedViews = null;
            paintInsights();
          });
        });
        insightsEl.querySelectorAll('[data-ins-go]').forEach(a => a.addEventListener('click', () => close()));

        // Swipe down on top minimized strip or top of viewers list to close cleanly!
        let isy = 0, idy = 0, idrag = false;
        const bodyScroll = $('#sv-ins-body', insightsEl);
        insightsEl.ontouchstart = ev => {
          if (ev.touches.length !== 1) return;
          if (ev.target.closest('#sv-ins-body') && bodyScroll && bodyScroll.scrollTop > 2) return;
          isy = ev.touches[0].clientY; idy = 0; idrag = true;
          insightsEl.style.transition = 'none';
        };
        insightsEl.ontouchmove = ev => {
          if (!idrag || !insightsEl) return;
          idy = Math.max(0, ev.touches[0].clientY - isy);
          if (idy > 6) {
            ev.preventDefault();
            insightsEl.style.transform = `translate3d(0, ${Math.round(idy)}px, 0)`;
          }
        };
        const endIns = () => {
          if (!idrag || !insightsEl) return;
          idrag = false;
          if (idy > 85) {
            haptic('light');
            closeInsightsSheet();
          } else {
            insightsEl.style.transition = 'transform .24s cubic-bezier(.22, 1, .36, 1)';
            insightsEl.style.transform = 'translate3d(0, 0, 0)';
          }
        };
        insightsEl.ontouchend = endIns;
        insightsEl.ontouchcancel = endIns;
      };

      await paintInsights();
      if (insightsEl) {
        void insightsEl.offsetWidth;
        insightsEl.classList.add('open');
      }
    };

    $('#sv-close', root).addEventListener('click', () => dismissToCircle(0));
    $('#sv-prof', root).addEventListener('click', close);

    // Symmetrical Instagram-style expand-from-circle on initial open
    const svCard = $('#sv-card', root);
    if (!didOpenAnim) {
      didOpenAnim = true;
      const origin = findTargetCircle();
      if (origin) {
        const { tx, ty, s, circleClip } = circleGeom(origin.rect);
        root.style.transition = 'none';
        root.style.background = 'rgba(0, 0, 0, 0)';
        svCard.style.transition = 'none';
        svCard.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${s.toFixed(4)})`;
        svCard.style.clipPath = circleClip;
        svCard.style.webkitClipPath = circleClip;
        svCard.style.opacity = '0.35';
        void svCard.offsetWidth;
        root.style.transition = 'background .26s cubic-bezier(.22, 1, .36, 1)';
        root.style.background = 'rgba(0, 0, 0, 1)';
        svCard.style.transition = 'transform .28s cubic-bezier(.22, 1, .36, 1), clip-path .28s cubic-bezier(.22, 1, .36, 1), -webkit-clip-path .28s cubic-bezier(.22, 1, .36, 1), opacity .16s ease';
        svCard.style.transform = 'translate3d(0, 0, 0) scale(1)';
        svCard.style.clipPath = 'inset(0px 0px 0px 0px round 0px)';
        svCard.style.webkitClipPath = 'inset(0px 0px 0px 0px round 0px)';
        svCard.style.opacity = '1';
        setTimeout(() => {
          if (!closing && svCard.isConnected) {
            svCard.style.clipPath = '';
            svCard.style.webkitClipPath = '';
            svCard.style.transform = '';
            svCard.style.opacity = '';
          }
        }, 300);
      }
    }

    // Story gestures:
    // - Swipe DOWN -> shrink and fly back to its circle
    // - Swipe UP on own story -> pull up minimizing Viewers Sheet
    // - Swipe LEFT/RIGHT -> jump between friends' stories
    // - Press & hold -> pause & hide chrome; tap left/right -> step stories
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
      if (e.touches.length !== 1 || closing || !$modal.hidden || insightsEl) return;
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
        if (Math.abs(dy) >= Math.abs(dx)) axis = dy >= 0 ? 'down' : 'up';
        else axis = 'x';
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
        root.style.background = `rgba(0, 0, 0, ${Math.max(0.08, 1 - pct * 0.92).toFixed(3)})`;
      } else if (axis === 'up' && isMine && !isHighlight) {
        e.preventDefault();
        const pct = Math.min(1, Math.abs(dy) / 260);
        const lift = Math.max(-70, Math.min(0, dy * 0.38));
        const sc = Math.max(0.84, 1 - pct * 0.14);
        svCard.style.transform = `translate3d(0, ${Math.round(lift)}px, 0) scale(${sc.toFixed(3)})`;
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
          const curRadius = Math.min(34, Math.round(Math.max(0, dy) * 0.18));
          dismissToCircle(curRadius);
        } else {
          springBack();
          resumeStory();
        }
        return;
      }
      if (axis === 'up') {
        springBack();
        if (isMine && !isHighlight && dy < -48) {
          haptic('light');
          openInsightsSheet(sIdx);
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
            else dismissToCircle(Math.min(20, Math.round(Math.abs(dx) * 0.1)));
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
      if (e.type === 'touchend' && e.target.closest('.sv-stage')) {
        const rect = stage.getBoundingClientRect();
        if (sx - rect.left < rect.width * 0.34) advance(-1);
        else advance(1);
      }
    };
    svCard.addEventListener('touchend', endTouch, { passive: true });
    svCard.addEventListener('touchcancel', endTouch, { passive: true });

    stage.addEventListener('click', e => {
      if (Date.now() - lastTouchEnd < 500 || closing || insightsEl) return;
      const rect = stage.getBoundingClientRect();
      if (e.clientX - rect.left < rect.width * 0.34) advance(-1);
      else advance(1);
    });

    if (isMine) {
      $('#sv-views', root)?.addEventListener('click', () => { haptic('light'); openInsightsSheet(sIdx); });
      $('#sv-add-hl', root)?.addEventListener('click', () => triggerAddHighlight(resumeStory));
      $('#sv-del', root)?.addEventListener('click', () => triggerDeleteStory(resumeStory));
    } else {
      const rInp = $('#sv-reply', root);
      const sendBtn = $('#sv-send-btn', root);
      const quickRx = $('#sv-quick-rx', root);
      const syncReplyBar = () => {
        const hasTxt = !!(rInp && rInp.value.trim());
        if (sendBtn) sendBtn.hidden = !hasTxt;
        if (quickRx) quickRx.hidden = hasTxt;
      };
      const sendReply = async () => {
        const txt = rInp?.value.trim();
        if (!txt) {
          rInp?.focus();
          return;
        }
        try {
          await api.sendDirectMessage({ recipientId: g.user.id, body: `Replied to your story: ${txt}` });
          rInp.value = '';
          syncReplyBar();
          rInp.blur();
          haptic('success');
          toast(`Reply sent to @${g.user.username}`);
        } catch (err) { toast(err.message); }
      };
      rInp?.addEventListener('input', syncReplyBar);
      rInp?.addEventListener('focus', () => { pauseStory(false); syncReplyBar(); });
      rInp?.addEventListener('blur', () => { syncReplyBar(); resumeStory(); });
      $('#sv-reply-form', root)?.addEventListener('submit', e => { e.preventDefault(); sendReply(); });

      // Classic 3D Quick Emoji Reactions with floating burst feedback
      quickRx?.addEventListener('click', async ev => {
        const btn = ev.target.closest('[data-rx]');
        if (!btn) return;
        ev.stopPropagation();
        const emoji = btn.dataset.rx;
        haptic('medium');
        const burst = document.createElement('span');
        burst.className = 'sv-rx-burst';
        burst.textContent = emoji;
        $('#sv-media-frame', root)?.appendChild(burst);
        setTimeout(() => burst.remove(), 820);
        try {
          await api.sendDirectMessage({ recipientId: g.user.id, body: `Reacted ${emoji} to your story` });
          toast(`Sent ${emoji} to @${g.user.username}`);
        } catch (err) { toast(err.message); }
      });

      const likeBtn = $('#sv-like-btn', root);
      likeBtn?.addEventListener('click', async () => {
        const nextLiked = !s.liked_by_me;
        s.liked_by_me = nextLiked;
        likeBtn.classList.toggle('liked', nextLiked);
        likeBtn.setAttribute('aria-label', nextLiked ? 'Unlike story' : 'Like story');
        haptic(nextLiked ? 'medium' : 'light');
        try {
          await api.setStoryLike(s.id, nextLiked);
        } catch (err) {
          s.liked_by_me = !nextLiked;
          likeBtn.classList.toggle('liked', !nextLiked);
          toast(err.message);
        }
      });
    }

    startTimer(storyDurMs);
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
// Native iOS App Router: Persistent 5-Tab Pager + 30% Parallax Stack
// (Loads all 5 tabs + Direct Inbox once at launch — zero reloads!)
// ---------------------------------------------------------------
let routedAs = null;
const postCache = new Map();
let topActionHandler = null;
let topLeftActionHandler = null;
let activeTabIdx = 0;
let tabStates = []; // 5 persistent mounted tab contexts
let navStack = [];  // Pushed overlay layers (UINavigationController stack)
let authGen = 0;
let swipeJustEndedAt = 0;
let directInboxCache = null; // Preloaded { inbox, groups, notes } for 0ms Direct open
let suppressHashCount = 0;
let poppingLock = false;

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
function activeCtx() {
  return navStack.length ? navStack[navStack.length - 1] : (tabStates[activeTabIdx] || null);
}
function activeScrollEl() {
  const ctx = activeCtx();
  return ctx?.scrollEl || ctx?.el || null;
}

function setTopAction(label, onClick, ctx = null) {
  if (ctx) {
    ctx.topAction = label ? { label, onClick } : null;
    if (!ctx.isVisible()) return;
  }
  const btn = $('#top-action');
  if (!label) { btn.hidden = true; topActionHandler = null; return; }
  btn.textContent = label;
  btn.hidden = false;
  topActionHandler = onClick;
}

function setTopLeftAction(label, onClick, ctx = null) {
  if (ctx) {
    ctx.topLeftAction = label ? { label, onClick } : null;
    if (!ctx.isVisible()) return;
  }
  const btn = $('#top-left-action');
  if (!btn) return;
  if (!label) { btn.hidden = true; topLeftActionHandler = null; return; }
  btn.textContent = label;
  btn.hidden = false;
  topLeftActionHandler = onClick;
}

function setCleanup(fn, ctx = null) {
  const target = ctx || activeCtx();
  if (!target) return;
  if (target.cleanup) { try { target.cleanup(); } catch {} }
  target.cleanup = fn;
}

function paint(ctx, html) {
  if (!ctx || !ctx.isAlive()) return false;
  return ctx.paint(html);
}

const go = path => {
  if (location.hash === '#' + path) route();
  else location.hash = path;
};

function makeTabCtx(spec, el) {
  const ctx = {
    kind: 'tab',
    tabIdx: spec.idx,
    path: spec.path,
    label: spec.label,
    el,
    scrollEl: el,
    gen: 0,
    titleHtml: null,
    topAction: null,
    topLeftAction: null,
    cleanup: null,
    onActivate: null,
    refresh: null,
    isAlive: () => tabStates[spec.idx] === ctx && ctx.gen === ctx._activeGen,
    isVisible: () => navStack.length === 0 && activeTabIdx === spec.idx && !document.body.classList.contains('auth-page'),
    $: sel => el.querySelector(sel),
    $$: sel => el.querySelectorAll(sel),
    paint: html => {
      if (!ctx.isAlive()) return false;
      el.innerHTML = html;
      hydrateCachedImages(el);
      return true;
    },
    setTitle: html => {
      ctx.titleHtml = html;
      if (ctx.isVisible()) {
        $('#top-title').innerHTML = html;
        hydrateCachedImages($('.topbar'));
      }
    },
    setTopAction: (label, fn) => setTopAction(label, fn, ctx),
    setTopLeftAction: (label, fn) => setTopLeftAction(label, fn, ctx),
    setCleanup: fn => setCleanup(fn, ctx),
    mount: () => {
      if (ctx.cleanup) { try { ctx.cleanup(); } catch {} ctx.cleanup = null; }
      ctx.gen = (ctx.gen || 0) + 1;
      ctx._activeGen = ctx.gen;
      ctx.titleHtml = null;
      ctx.topAction = null;
      ctx.topLeftAction = null;
      spec.run(ctx).catch(e => {
        console.error(e);
        ctx.paint(errorBox(e.message || String(e)));
      });
    },
  };
  return ctx;
}

function makeLayerCtx(path, outerEl, bodyEl, dimEl, fn, args, isDm) {
  const ctx = {
    kind: 'layer',
    path,
    el: outerEl,
    scrollEl: outerEl,
    bodyEl,
    dimEl,
    isDm,
    alive: true,
    titleHtml: null,
    topAction: null,
    topLeftAction: null,
    cleanup: null,
    isAlive: () => ctx.alive,
    isVisible: () => navStack.length > 0 && navStack[navStack.length - 1] === ctx,
    $: sel => bodyEl.querySelector(sel),
    $$: sel => bodyEl.querySelectorAll(sel),
    paint: html => {
      if (!ctx.isAlive()) return false;
      bodyEl.innerHTML = html;
      hydrateCachedImages(bodyEl);
      return true;
    },
    setTitle: html => {
      ctx.titleHtml = html;
      if (ctx.isVisible()) {
        $('#top-title').innerHTML = html;
        hydrateCachedImages($('.topbar'));
      }
    },
    setTopAction: (label, fnClick) => setTopAction(label, fnClick, ctx),
    setCleanup: fnClean => setCleanup(fnClean, ctx),
    reload: () => {
      if (!ctx.alive) return;
      if (ctx.cleanup) { try { ctx.cleanup(); } catch {} ctx.cleanup = null; }
      fn(ctx, ...args).catch(e => {
        console.error(e);
        ctx.paint(errorBox(e.message || String(e)));
      });
    },
  };
  return ctx;
}

function makeAuthCtx() {
  const g = ++authGen;
  const ctx = {
    kind: 'auth',
    el: $authHost,
    scrollEl: $authHost,
    gen: g,
    isAlive: () => ctx.gen === authGen,
    isVisible: () => document.body.classList.contains('auth-page'),
    $: sel => $authHost.querySelector(sel),
    $$: sel => $authHost.querySelectorAll(sel),
    paint: html => {
      if (!ctx.isAlive()) return false;
      $authHost.innerHTML = html;
      return true;
    },
    setTitle: () => {},
    setTopAction: () => {},
    setCleanup: () => {},
  };
  return ctx;
}

async function preloadDirectInbox() {
  if (!api.currentUser()) return null;
  try {
    const [inbox, groups, notes] = await Promise.all([
      api.getDirectInbox(),
      api.getGroupInbox().catch(() => []),
      api.getNotes().catch(() => []),
    ]);
    directInboxCache = { inbox, groups, notes, ts: Date.now() };
    const avUrls = [
      ...inbox.slice(0, 12).map(c => c.user?.avatar_url),
      ...notes.slice(0, 10).map(n => n.user?.avatar_url),
    ].filter(Boolean);
    if (avUrls.length) prefetchUrls(avUrls);
    return directInboxCache;
  } catch { return directInboxCache; }
}

function mountAllTabs(me) {
  routedAs = me.id;
  clearNavStackImmediate();
  tabStates.forEach(s => { try { s.cleanup?.(); } catch {} });
  const specs = [
    { idx: 0, path: '/', label: 'Home', run: ctx => viewFeed(ctx) },
    { idx: 1, path: '/explore', label: 'Explore', run: ctx => viewExplore(ctx) },
    { idx: 2, path: '/new', label: 'Share', run: ctx => viewNew(ctx) },
    { idx: 3, path: '/activity', label: 'Activity', run: ctx => viewActivity(ctx) },
    { idx: 4, path: `/u/${me.username}`, label: 'Profile', run: ctx => viewProfile(ctx, me.username) },
  ];
  tabStates = specs.map(sp => {
    const el = tabPaneEls[sp.idx];
    el.innerHTML = '';
    el.scrollTop = 0;
    return makeTabCtx(sp, el);
  });
  // Load ALL 5 tabs + Direct Inbox simultaneously at boot so every screen is ready immediately!
  tabStates.forEach(ctx => ctx.mount());
  preloadDirectInbox();
  checkActivity();
  checkDirectBadge();
}

function refreshTab(idx) {
  const s = tabStates[idx];
  if (!s) return;
  const me = api.currentUser();
  if (idx === 4 && me) s.path = `/u/${me.username}`;
  if (s.refresh) s.refresh();
  else s.mount();
}

function reloadActive() {
  const ctx = activeCtx();
  if (!ctx) return;
  if (ctx.kind === 'layer') ctx.reload();
  else if (ctx.kind === 'tab') refreshTab(ctx.tabIdx);
}

function getUnderVisual() {
  if (navStack.length >= 2) {
    const u = navStack[navStack.length - 2];
    return { el: u.el, dim: u.dimEl };
  }
  return { el: $pager, dim: $pagerDim };
}

function syncChrome() {
  const me = api.currentUser();
  if (!me || document.body.classList.contains('auth-page')) return;
  const top = navStack.length ? navStack[navStack.length - 1] : null;
  const ctx = top || tabStates[activeTabIdx];
  const path = ctx?.path || '/';

  document.body.classList.toggle('dm-screen', !!top?.isDm);
  if (!top?.isDm) {
    document.documentElement.style.removeProperty('--vvh');
    document.documentElement.style.removeProperty('--kb-safe-bottom');
  }

  $('#back-btn').hidden = !top || !!ctx?.topLeftAction;
  if (ctx?.topLeftAction) setTopLeftAction(ctx.topLeftAction.label, ctx.topLeftAction.onClick);
  else setTopLeftAction(null);
  const topCreate = $('#top-create');
  if (topCreate) topCreate.hidden = !!top || activeTabIdx !== 0 || !!ctx?.topLeftAction;
  $('#top-direct').hidden = !!top || activeTabIdx !== 0;

  let title = null;
  for (const [re, t] of TITLES) {
    const m = path.match(re);
    if (m) { title = typeof t === 'function' ? t(m) : t; break; }
  }
  const showLogo = !top && activeTabIdx === 0;
  $('#top-logo').hidden = !showLogo;
  $('#top-title').hidden = showLogo;
  if (!showLogo) {
    if (ctx?.titleHtml) {
      $('#top-title').innerHTML = ctx.titleHtml;
      hydrateCachedImages($('.topbar'));
    } else {
      $('#top-title').textContent = title || '';
    }
  }

  if (ctx?.topAction) setTopAction(ctx.topAction.label, ctx.topAction.onClick);
  else setTopAction(null);

  document.querySelectorAll('.tabbar a').forEach(a => a.classList.remove('active'));
  $('#tab-profile').href = `#/u/${me.username}`;
  const tabIds = ['#tab-home', '#tab-explore', '#tab-new', '#tab-activity', '#tab-profile'];
  const activeSel = !top
    ? tabIds[activeTabIdx]
    : path === '/requests' ? '#tab-activity'
      : path === '/edit' ? '#tab-profile'
        : tabIds[activeTabIdx];
  if (activeSel) $(activeSel)?.classList.add('active');
}

function selectTab(idx, { animate = true, syncUrl = true } = {}) {
  const clamped = Math.max(0, Math.min(4, idx));
  activeTabIdx = clamped;
  stopAllMusic();
  $track.style.transition = animate ? 'transform .26s cubic-bezier(.22, 1, .36, 1)' : 'none';
  $track.style.transform = `translate3d(${-clamped * 20}%, 0, 0)`;
  syncChrome();
  tabStates[clamped]?.onActivate?.();
  if (syncUrl && tabStates[clamped]) {
    const targetHash = '#' + tabStates[clamped].path;
    if (location.hash !== targetHash) {
      suppressHashCount++;
      history.replaceState(null, '', targetHash);
      setTimeout(() => { suppressHashCount = Math.max(0, suppressHashCount - 1); }, 60);
    }
  }
}

function clearNavStackImmediate() {
  while (navStack.length) {
    const layer = navStack.pop();
    layer.alive = false;
    try { layer.cleanup?.(); } catch {}
    layer.el.remove();
  }
  $pager.style.transition = 'none';
  $pager.style.transform = '';
  $pagerDim.style.transition = 'none';
  $pagerDim.style.opacity = '0';
}

function pushLayer(path, fn, args, { animate = true } = {}) {
  stopAllMusic();
  const isDm = /^\/(direct|group)\//.test(path);
  const under = navStack.length
    ? { el: navStack[navStack.length - 1].el, dim: navStack[navStack.length - 1].dimEl }
    : { el: $pager, dim: $pagerDim };

  const el = document.createElement('section');
  el.className = `nav-layer${isDm ? ' dm-layer' : ''}`;
  el.style.zIndex = String(isDm ? 25 + navStack.length : 10 + navStack.length);
  const dimEl = document.createElement('div');
  dimEl.className = 'stack-dim';
  el.appendChild(dimEl);
  const bodyEl = document.createElement('div');
  bodyEl.className = 'nav-layer-body';
  bodyEl.style.minHeight = '100%';
  if (isDm) bodyEl.style.height = '100%';
  el.appendChild(bodyEl);
  $navStack.appendChild(el);

  const ctx = makeLayerCtx(path, el, bodyEl, dimEl, fn, args, isDm);
  navStack.push(ctx);
  syncChrome();

  if (animate) {
    el.style.transition = 'none';
    el.style.transform = 'translate3d(100%, 0, 0)';
    under.el.style.transition = 'none';
    under.dim.style.transition = 'none';
    void el.offsetWidth;
    el.style.transition = 'transform .27s cubic-bezier(.22, 1, .36, 1)';
    el.style.transform = 'translate3d(0, 0, 0)';
    under.el.style.transition = 'transform .27s cubic-bezier(.22, 1, .36, 1)';
    under.el.style.transform = 'translate3d(-28%, 0, 0)';
    under.dim.style.transition = 'opacity .27s ease';
    under.dim.style.opacity = '0.24';
  } else {
    el.style.transform = 'translate3d(0, 0, 0)';
    under.el.style.transform = 'translate3d(-28%, 0, 0)';
    under.dim.style.opacity = '0.24';
  }

  fn(ctx, ...args).catch(e => {
    console.error(e);
    ctx.paint(errorBox(e.message || String(e)));
  });
}

function finalizePopLayer(layer, under, { syncHistory = true } = {}) {
  layer.alive = false;
  try { layer.cleanup?.(); } catch {}
  layer.el.remove();
  under.el.style.transition = 'none';
  under.el.style.transform = '';
  under.dim.style.transition = 'none';
  under.dim.style.opacity = '0';
  syncChrome();
  if (syncHistory) {
    const dest = activeCtx()?.path || '/';
    if (location.hash !== '#' + dest) {
      suppressHashCount++;
      history.replaceState(null, '', '#' + dest);
      setTimeout(() => { suppressHashCount = Math.max(0, suppressHashCount - 1); }, 60);
    }
  }
}

function beginPopDrag() {
  if (!navStack.length || poppingLock) return false;
  const top = navStack[navStack.length - 1];
  const under = getUnderVisual();
  top.el.style.transition = 'none';
  under.el.style.transition = 'none';
  under.dim.style.transition = 'none';
  return true;
}

function updatePopDrag(dx) {
  if (!navStack.length) return;
  const top = navStack[navStack.length - 1];
  const under = getUnderVisual();
  const vw = $view.clientWidth || window.innerWidth || 402;
  const shift = Math.max(0, Math.min(vw, dx));
  const pct = shift / vw;
  top.el.style.transform = `translate3d(${Math.round(shift)}px, 0, 0)`;
  under.el.style.transform = `translate3d(${(-28 * (1 - pct)).toFixed(2)}%, 0, 0)`;
  under.dim.style.opacity = String((0.24 * (1 - pct)).toFixed(3));
}

function endPopDrag(dx, vx) {
  if (!navStack.length) return;
  const vw = $view.clientWidth || window.innerWidth || 402;
  const pct = Math.max(0, dx) / vw;
  if (pct > 0.28 || (vx > 0.38 && dx > 28)) {
    haptic('light');
    commitPopAnimated({ syncHistory: true });
  } else {
    const top = navStack[navStack.length - 1];
    const under = getUnderVisual();
    top.el.style.transition = 'transform .24s cubic-bezier(.22, 1, .36, 1)';
    top.el.style.transform = 'translate3d(0, 0, 0)';
    under.el.style.transition = 'transform .24s cubic-bezier(.22, 1, .36, 1)';
    under.el.style.transform = 'translate3d(-28%, 0, 0)';
    under.dim.style.transition = 'opacity .24s ease';
    under.dim.style.opacity = '0.24';
  }
}

function commitPopAnimated({ syncHistory = true } = {}) {
  if (!navStack.length || poppingLock) return;
  poppingLock = true;
  stopAllMusic();
  const top = navStack.pop();
  const under = navStack.length
    ? { el: navStack[navStack.length - 1].el, dim: navStack[navStack.length - 1].dimEl }
    : { el: $pager, dim: $pagerDim };

  top.el.style.transition = 'transform .24s cubic-bezier(.22, 1, .36, 1)';
  top.el.style.transform = 'translate3d(100%, 0, 0)';
  under.el.style.transition = 'transform .24s cubic-bezier(.22, 1, .36, 1)';
  under.el.style.transform = 'translate3d(0, 0, 0)';
  under.dim.style.transition = 'opacity .24s ease';
  under.dim.style.opacity = '0';

  setTimeout(() => {
    poppingLock = false;
    finalizePopLayer(top, under, { syncHistory });
  }, 240);
}

const routes = [
  [/^\/$/, viewFeed],
  [/^\/explore$/, viewExplore],
  [/^\/activity$/, viewActivity],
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
  [/^\/setup-avatar$/, viewOnboardingAvatar],
];

const avatarSkipKey = uid => `rg-avatar-skip-${uid}`;
function shouldOfferAvatarSetup(me) {
  if (!me || me.avatar_url) return false;
  try { return localStorage.getItem(avatarSkipKey(me.id)) !== '1'; } catch { return false; }
}
function dataUrlToBlob(dataUrl) {
  const [hdr, b64] = String(dataUrl).split(',');
  const mime = (hdr.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const bin = atob(b64 || '');
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

async function route() {
  if (suppressHashCount > 0) return;
  stopAllMusic();
  document.body.classList.remove('kb-open');
  document.querySelectorAll('.story-viewer, .lightbox').forEach(el => el.remove());
  modalOnClose = null;
  closeModal();

  let path = currentPath();
  if (path === '/requests') path = '/activity';
  const me = api.currentUser();
  const isLoginOrSignup = path === '/login' || path === '/signup';
  const isAvatarSetup = path === '/setup-avatar';

  if (!me && !isLoginOrSignup) return go('/login');
  if (me && isLoginOrSignup) {
    const justAuthed = (() => { try { return sessionStorage.getItem('rg-just-authed') === '1'; } catch { return false; } })();
    if (justAuthed && shouldOfferAvatarSetup(me)) return go('/setup-avatar');
    return go('/');
  }

  if (isLoginOrSignup || (me && isAvatarSetup)) {
    routedAs = null;
    clearNavStackImmediate();
    tabStates.forEach(s => { try { s.cleanup?.(); } catch {} });
    tabStates = [];
    directInboxCache = null;
    document.body.classList.add('auth-page');
    document.body.classList.remove('dm-screen');
    $authHost.hidden = false;
    const ctx = makeAuthCtx();
    if (isAvatarSetup) viewOnboardingAvatar(ctx);
    else if (path === '/signup') viewSignup(ctx);
    else viewLogin(ctx);
    return;
  }

  document.body.classList.remove('auth-page');
  $authHost.hidden = true;
  $authHost.innerHTML = '';
  try { sessionStorage.removeItem('rg-just-authed'); } catch {}

  // Mount ALL 5 persistent tabs + preload Direct Inbox ONCE per user session!
  const firstBoot = routedAs !== me.id || tabStates.length !== 5;
  if (firstBoot) mountAllTabs(me);
  maybePromptForPush();

  // Navigating to one of the 5 root tabs? Never reload — glide straight to it!
  const tabs = getRootTabs();
  const rootIdx = tabs.findIndex(tab => tab.path === path);
  if (rootIdx >= 0) {
    if (navStack.length === 1 && rootIdx === activeTabIdx && !firstBoot) {
      commitPopAnimated({ syncHistory: false });
      return;
    }
    clearNavStackImmediate();
    selectTab(rootIdx, { animate: !firstBoot, syncUrl: false });
    return;
  }

  // Already on this exact pushed layer? No-op!
  if (navStack.length && navStack[navStack.length - 1].path === path) {
    syncChrome();
    return;
  }

  // Browser back popped to the previous stacked layer? Reveal it smoothly with ZERO reload!
  if (navStack.length >= 2 && navStack[navStack.length - 2].path === path) {
    commitPopAnimated({ syncHistory: false });
    return;
  }

  // Push a brand new layer onto the parallax UINavigationController stack!
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (!m) continue;
    pushLayer(path, fn, m.slice(1).map(decodeURIComponent), { animate: !firstBoot });
    return;
  }
  pushLayer(path, ctx => { ctx.paint('<div class="empty"><h3>Page not found</h3><p><a href="#/">Go home</a></p></div>'); }, [], { animate: false });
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
    nativeSetBadgeCount(n);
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
    <div class="post-img ${isCarousel ? 'carousel-img' : ''}" data-action="tap">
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

  $view.addEventListener('load', e => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.naturalWidth || !img.naturalHeight) return;
    if (img.matches('.carousel-slide:first-child img')) {
      const box = img.closest('.post-img.carousel-img');
      if (box) {
        const ar = Math.max(0.5625, Math.min(2.1, img.naturalWidth / img.naturalHeight));
        box.style.setProperty('--post-ar', ar.toFixed(4));
      }
    }
  }, true);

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
  const syncDom = (isOn, cnt) => {
    $view.querySelectorAll(`.post[data-id="${CSS.escape(id)}"]`).forEach(el => {
      $('.like', el)?.classList.toggle('on', isOn);
      const lEl = $('.likes', el);
      if (lEl) lEl.innerHTML = likeLine(cnt);
    });
  };
  syncDom(on, p.like_count);
  try {
    await (on ? api.like(id) : api.unlike(id));
  } catch (e) {
    p.liked_by_me = !on;
    p.like_count += on ? -1 : 1;
    syncDom(!on, p.like_count);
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
  const syncDom = isOn => {
    $view.querySelectorAll(`.post[data-id="${CSS.escape(id)}"] .save`).forEach(el => el.classList.toggle('on', isOn));
  };
  syncDom(on);
  try {
    await (on ? api.bookmark(id) : api.unbookmark(id));
    toast(on ? 'Saved to your profile' : 'Removed from saved');
  } catch (e) {
    p.bookmarked_by_me = !on;
    syncDom(!on);
    toast(e.message);
  }
}

// Single-tap plays video / toggles photo tags; double-tap likes!
let lastTap = { el: null, t: 0, timer: 0 };
$view.addEventListener('pointerup', e => {
  if (Date.now() - swipeJustEndedAt < 320) return;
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
    const scope = btn.closest('.nav-layer, .tab-pane') || document;
    $('#comment-input', scope)?.focus();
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
            if (location.hash === `#/p/${p.id}`) reloadActive();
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
            if (location.hash === `#/p/${p.id}`) reloadActive();
            else article.remove();
            refreshTab(4);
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
            $view.querySelectorAll(`.post[data-id="${CSS.escape(p.id)}"]`).forEach(el => el.remove());
            refreshTab(4);
            if (location.hash === `#/p/${p.id}`) commitPopAnimated({ syncHistory: true });
          } catch (err) { toast(err.message); }
        },
      });
    } else {
      items.push({
        label: `Mute @${p.user.username}`,
        onClick: async () => {
          try { await api.muteUser(p.user.id); toast(`Muted @${p.user.username} from your feed & stories`); refreshTab(0); }
          catch (err) { toast(err.message); }
        },
      });
      items.push({ label: 'Report Post', danger: true, onClick: () => openReportModal('post', p.id, 'this post') });
      items.push({
        label: `Block @${p.user.username}`, danger: true,
        onClick: async () => {
          if (!(await openConfirm({ title: `Block @${p.user.username}? You won’t see each other’s posts.`, confirmLabel: `Block @${p.user.username}` }))) return;
          try { await api.blockUser(p.user.id); toast(`Blocked @${p.user.username}`); refreshTab(0); refreshTab(1); if (navStack.length) commitPopAnimated({ syncHistory: true }); }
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
    const scope = btn.closest('.nav-layer, .tab-pane') || document;
    const inp = $('#comment-input', scope);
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
    <img ${csrcAttr(p.thumb_url || p.image_url)} alt="" decoding="async" ${idx >= 9 ? 'loading="lazy"' : ''}>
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
async function viewFeed(ctx) {
  const PAGE = 12;
  const me = api.currentUser();
  const FEED_CACHE_KEY = `rg-feed-cache-${DEMO ? 'demo' : me.id}`;
  let posts = [];
  let storyGroups = [];
  let hasMore = false;
  let hadCache = false;
  const q = ctx.$;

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
      <button type="button" class="story-item mine" data-story-mine="1" data-story-uid="${esc(me.id)}">
        <div class="story-ring ${myRingCls}">
          <img ${csrcAttr(me.avatar_url || DEFAULT_AVATAR)} decoding="async" alt="">
          <span class="story-plus" data-add-story="1" aria-label="Add to story">${ICON.plus}</span>
        </div>
        <span>Your Story</span>
      </button>
      ${others.map(g => {
        const gIdx = storyGroups.indexOf(g);
        const cls = g.hasCloseFriends ? 'cf' : g.hasUnseen ? 'unseen' : '';
        return `<button type="button" class="story-item" data-story-idx="${gIdx}" data-story-uid="${esc(g.user.id)}">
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

  let feedMusicObs = null;

  const renderFeed = () => {
    if (!paint(ctx, `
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
    if (feedMusicObs) { feedMusicObs.disconnect(); feedMusicObs = null; }
    feedMusicObs = observeFeedMusic(q('#feed-list'), () => ctx.isVisible());

    const refreshStories = async () => {
      storyGroups = await api.getStoriesFeed().catch(() => storyGroups);
      saveFeedCache();
      if (ctx.isAlive()) renderFeed();
    };

    const launchStoryCamera = () => {
      if (newStudioCtrl) newStudioCtrl.openCamera(0, { defaultDest: 'story', defaultAspect: '9:16' });
      else openCreateStoryModal(refreshStories);
    };

    q('#stories-tray')?.addEventListener('click', e => {
      if (e.target.closest('[data-add-story]')) {
        e.stopPropagation();
        launchStoryCamera();
        return;
      }
      const mineBtn = e.target.closest('[data-story-mine]');
      if (mineBtn) {
        const idx = storyGroups.findIndex(g => g.user.id === me.id);
        if (idx >= 0) openStoryViewer(storyGroups, idx, { sourceEl: $('.story-ring', mineBtn), onChange: refreshStories });
        else launchStoryCamera();
        return;
      }
      const btn = e.target.closest('[data-story-idx]');
      if (btn) {
        openStoryViewer(storyGroups, +btn.dataset.storyIdx, { sourceEl: $('.story-ring', btn), onChange: refreshStories });
      }
    });

    q('#new-posts-pill')?.addEventListener('click', () => {
      haptic('light');
      ctx.el.scrollTo({ top: 0, behavior: 'smooth' });
      doRefresh(false);
    });

    // Interactive elastic Pull-to-Refresh inside Home scroll pane!
    let startY = 0, pullDist = 0, triggered = false;
    const ptrBar = q('#ptr-bar');
    const ptrSpin = ptrBar ? $('.mini-spin', ptrBar) : null;
    const ptrTxt = ptrBar ? $('span', ptrBar) : null;
    const onTouchStart = e => {
      if (ctx.el.scrollTop <= 2) { startY = e.touches[0].clientY; pullDist = 0; triggered = false; }
      else startY = 0;
    };
    const onTouchMove = e => {
      if (!startY || ctx.el.scrollTop > 2) return;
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
        await doRefresh(true);
      } else {
        ptrBar.style.height = '';
      }
      pullDist = 0;
    };
    const fl = q('#feed-list');
    fl?.addEventListener('touchstart', onTouchStart, { passive: true });
    fl?.addEventListener('touchmove', onTouchMove, { passive: true });
    fl?.addEventListener('touchend', onTouchEnd, { passive: true });

    q('#load-more')?.addEventListener('click', async e => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Loading…';
      try {
        const last = posts[posts.length - 1];
        const more = await api.getFeed({ before: last?.created_at, limit: PAGE });
        if (more.length) {
          posts.push(...more);
          const flEl = q('#feed-list');
          flEl.insertAdjacentHTML('beforeend', more.map(p => postCard(p)).join(''));
          hydrateCachedImages(flEl);
          feedMusicObs?.refresh();
        }
        hasMore = more.length === PAGE;
        if (!hasMore) btn.parentElement.remove();
        else { btn.disabled = false; btn.textContent = 'Load older posts'; }
      } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = 'Load older posts'; }
    });
  };

  const doRefresh = async (showToast = false) => {
    try {
      const [freshPosts, freshStories] = await Promise.all([
        api.getFeed({ limit: PAGE }),
        api.getStoriesFeed().catch(() => storyGroups),
      ]);
      if (!ctx.isAlive()) return;
      posts = freshPosts;
      storyGroups = freshStories;
      hasMore = posts.length === PAGE;
      saveFeedCache();
      checkActivity(); checkDirectBadge();
      renderFeed();
      if (showToast) toast('Feed refreshed');
    } catch (err) {
      if (showToast) toast(err.message);
      q('#ptr-bar')?.classList.remove('active');
    }
  };
  ctx.refresh = () => doRefresh(false);

  // Paint cached feed IMMEDIATELY in 0ms while refreshing fresh data quietly in background!
  if (hadCache) {
    renderFeed();
    Promise.all([api.getFeed({ limit: PAGE }), api.getStoriesFeed().catch(() => storyGroups)]).then(([freshPosts, freshStories]) => {
      if (!ctx.isAlive()) return;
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
    paint(ctx, feedSkeleton());
    [posts, storyGroups] = await Promise.all([
      api.getFeed({ limit: PAGE }),
      api.getStoriesFeed().catch(() => []),
    ]);
    if (!ctx.isAlive()) return;
    hasMore = posts.length === PAGE;
    saveFeedCache();
    renderFeed();
  }

  // Check gently every 30s if friends shared newer posts while on Home
  const feedPoll = setInterval(async () => {
    if (!ctx.isAlive() || !ctx.isVisible() || document.hidden || !posts.length) return;
    try {
      const latest = await api.getFeed({ limit: 1 });
      if (latest[0] && latest[0].id !== posts[0].id && latest[0].created_at > posts[0].created_at) {
        const pill = q('#new-posts-pill');
        if (pill) pill.hidden = false;
      }
    } catch {}
  }, 30000);
  ctx.setCleanup(() => {
    clearInterval(feedPoll);
    if (feedMusicObs) { feedMusicObs.disconnect(); feedMusicObs = null; }
  });
}

// ---------------------------------------------------------------
// Post Detail & Likes List
// ---------------------------------------------------------------
async function viewPost(ctx, id) {
  const q = ctx.$;
  const cached = postCache.get(id);
  if (!cached) paint(ctx, spinner());
  const [p, comments] = await Promise.all([
    api.getPost(id),
    api.getComments(id).catch(() => []),
  ]);
  if (!ctx.isAlive()) return;
  if (!p) return paint(ctx, '<div class="empty"><h3>This post isn’t available</h3><p>It may have been deleted or belongs to a private account.</p></div>');
  const me = api.currentUser();
  if (!paint(ctx, `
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

  // Automatically play attached post music when opening a post detail screen!
  if (p.music?.previewUrl && p.media_type !== 'video') {
    const mBtn = q('[data-action="post-music"]');
    autoPlayMusic(p.music.previewUrl, mBtn, '<span class="eq-bars"><i></i><i></i><i></i></span> Playing', '♪ Play', `post:${p.id}`, { forceUnmute: true });
    ctx.setCleanup(() => { if (activeAudioSource === `post:${p.id}`) stopAllMusic(); });
  }

  if (p.comments_disabled) return;
  attachAutocomplete(q('#comment-input'), q('#comment-ac'));

  q('#comment-form').addEventListener('submit', async e => {
    e.preventDefault();
    const input = q('#comment-input');
    const body = input.value.trim();
    if (!body) return;
    input.disabled = true;
    try {
      const c = await api.addComment(id, body);
      q('#comment-list').insertAdjacentHTML('beforeend', commentItem(c, me, p));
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

async function viewPostLikes(ctx, id) {
  paint(ctx, spinner());
  const users = await api.getPostLikes(id);
  if (!paint(ctx, `<h2 class="page-title">${plural(users.length, 'Like')}</h2>
    <div class="list" id="likes-list">${users.length
      ? users.map(u => userRow(u, { showFollow: true })).join('')
      : '<div class="empty small"><p>No likes yet.</p></div>'}</div>`)) return;
  wireInlineFollows(ctx.$('#likes-list'));
}

// ---------------------------------------------------------------
// Hashtag & Location Pages
// ---------------------------------------------------------------
async function viewHashtag(ctx, tag) {
  paint(ctx, spinner());
  const clean = tag.toLowerCase().replace(/^#/, '');
  let { posts, count } = await api.getHashtagPosts(clean, { limit: 30 });
  if (!paint(ctx, `
    <div class="topic-head">
      <div class="topic-badge">#</div>
      <div><h2>#${esc(clean)}</h2><p>${plural(count, 'post')}</p></div>
    </div>
    <div id="topic-grid">${posts.length ? grid(posts) : '<div class="empty small"><p>No posts with this hashtag yet.</p></div>'}</div>`)) return;
}

async function viewLocation(ctx, loc) {
  paint(ctx, spinner());
  let { posts, count } = await api.getLocationPosts(loc, { limit: 30 });
  if (!paint(ctx, `
    <div class="topic-head">
      <div class="topic-badge">${ICON.pin}</div>
      <div><h2>${esc(loc)}</h2><p>${plural(count, 'post')}</p></div>
    </div>
    <div id="topic-grid">${posts.length ? grid(posts) : '<div class="empty small"><p>No posts at this location yet.</p></div>'}</div>`)) return;
}

// ---------------------------------------------------------------
// Profile (Grid | Feed | Tagged | Saved + Private Accounts + Direct)
// ---------------------------------------------------------------
async function viewProfile(ctx, username) {
  const q = ctx.$;
  paint(ctx, spinner());
  const prof = await api.getProfile(username);
  if (!ctx.isAlive()) return;
  if (!prof) return paint(ctx, '<div class="empty"><h3>User not found</h3><p>That account doesn’t exist.</p></div>');
  const me = api.currentUser();
  const mine = me.id === prof.id;
  const web = safeWebsite(prof.website);

  ctx.setTitle(`${esc(prof.username)}${vbadge(prof)}`);

  if (mine) {
    ctx.setTopAction('Settings', () => go('/edit'));
  } else {
    ctx.setTopAction('•••', () => {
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
              reloadActive();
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
  if (!ctx.isAlive()) return;

  const highlightsHtml = (prof.can_view_posts && (mine || highlights.length > 0)) ? `
    <div class="highlights-tray" id="hl-tray">
      ${mine ? `<button type="button" class="hl-item" id="hl-add"><div class="hl-circle">+</div><span>New</span></button>` : ''}
      ${highlights.map((h, i) => `
        <button type="button" class="hl-item" data-hl-idx="${i}" data-hl-id="${esc(h.id)}">
          <div class="hl-circle"><img ${csrcAttr(h.cover_url || h.stories?.[0]?.image_url || DEFAULT_AVATAR)} alt=""></div>
          <span>${esc(h.title)}</span>
        </button>`).join('')}
    </div>` : '';

  if (!paint(ctx, `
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

  q('#prof-invite')?.addEventListener('click', openInviteFriendsModal);

  q('#prof-avatar-tap')?.addEventListener('click', () => {
    if (prof.avatar_url) openLightbox(prof.avatar_url);
  });

  q('#hl-tray')?.addEventListener('click', e => {
    if (e.target.closest('#hl-add')) {
      openCreateHighlightModal(() => (mine ? refreshTab(4) : reloadActive()));
      return;
    }
    const b = e.target.closest('[data-hl-idx]');
    if (!b) return;
    const h = highlights[+b.dataset.hlIdx];
    if (h?.stories?.length) {
      openStoryViewer([{ user: prof, stories: h.stories }], 0, {
        isHighlight: true, highlightId: h.id, sourceEl: $('.hl-circle', b), onChange: () => (mine ? refreshTab(4) : reloadActive()),
      });
    } else {
      toast('No stories in this highlight yet.');
    }
  });

  q('#unblock-btn')?.addEventListener('click', async () => {
    await api.unblockUser(prof.id); toast(`Unblocked @${prof.username}`); reloadActive();
  });

  const fb = q('#follow-btn');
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
      const fc = q('#follower-count');
      if (fc) fc.textContent = prof.follower_count;
    } catch (e) { toast(e.message); }
    fb.disabled = false;
  });

  if (!prof.can_view_posts) return;

  const content = q('#prof-content');
  let activeTab = 'grid';
  const loadTab = async tab => {
    activeTab = tab;
    ctx.$$('#prof-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    content.innerHTML = spinner();
    try {
      if (tab === 'grid') {
        const posts = await api.getUserPosts(prof.id, { full: false, limit: 60 });
        if (activeTab !== tab || !ctx.isAlive()) return;
        if (mine && posts.length) {
          if (!latestUserPhotoUrl) latestUserPhotoUrl = fastImgSrc(posts[0].thumb_url || posts[0].image_url);
          recentUserThumbs = posts
            .filter(p => p.media_type !== 'video' && (p.image_url || p.thumb_url))
            .slice(0, 11)
            .map(p => ({ thumb: fastImgSrc(p.thumb_url || p.image_url), full: p.image_url || p.thumb_url }));
        }
        content.innerHTML = posts.length ? grid(posts)
          : `<div class="empty small">${mine ? `<p>Share your first photo or 15s video.</p><p><a class="btn primary" href="#/new">Share now</a></p>` : '<p>No posts yet.</p>'}</div>`;
        hydrateCachedImages(content);
        prefetchUrls(posts.slice(0, 12).map(p => p.thumb_url || p.image_url).filter(Boolean));
      } else if (tab === 'feed') {
        const posts = await api.getUserPosts(prof.id, { full: true, limit: 30 });
        if (activeTab !== tab || !ctx.isAlive()) return;
        content.innerHTML = posts.length ? posts.map(p => postCard(p)).join('') : '<div class="empty small"><p>No posts yet.</p></div>';
        hydrateCachedImages(content);
      } else if (tab === 'places') {
        const places = await api.getUserPlaces(prof.id);
        if (activeTab !== tab || !ctx.isAlive()) return;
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
        if (activeTab !== tab || !ctx.isAlive()) return;
        content.innerHTML = posts.length ? grid(posts) : '<div class="empty small"><p>No tagged photos yet.</p></div>';
        hydrateCachedImages(content);
      } else if (tab === 'saved') {
        let activeCol = 'All Saved';
        const drawSaved = async col => {
          activeCol = col;
          const { posts, collections } = await api.getSavedPosts(col);
          if (activeTab !== 'saved' || !ctx.isAlive()) return;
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

  q('#prof-tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (b && b.dataset.tab !== activeTab) loadTab(b.dataset.tab);
  });
  loadTab('grid');
}

async function viewFollowList(ctx, username, which) {
  paint(ctx, spinner());
  const prof = await api.getProfile(username);
  if (!ctx.isAlive()) return;
  if (!prof) return paint(ctx, '<div class="empty"><h3>User not found</h3></div>');
  const me = api.currentUser();
  const isMyFollowers = which === 'followers' && me.id === prof.id;
  const list = which === 'followers' ? await api.getFollowers(prof.id) : await api.getFollowing(prof.id);
  if (!paint(ctx, `<h2 class="page-title">${which === 'followers' ? 'Followers' : 'Following'}</h2>
    <div class="list" id="follow-list">${list.length
      ? list.map(u => userRow(u, { showFollow: !isMyFollowers, removeBtn: isMyFollowers })).join('')
      : `<div class="empty small"><p>${which === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}</p></div>`}</div>`)) return;
  wireInlineFollows(ctx.$('#follow-list'));
}

// ---------------------------------------------------------------
// Activity: Notifications + Inline Follow Requests (Accept / Hide -> Follow Back)
// ---------------------------------------------------------------
async function viewActivity(ctx) {
  let latestTs = null;
  let lastReqCount = 0;
  let lastSig = '';

  const followBackBtn = (uid, isFollowing, isRequested) => {
    if (isFollowing) return `<button type="button" class="btn sm act-fb-btn" data-follow-back="${esc(uid)}" data-state="following">Following</button>`;
    if (isRequested) return `<button type="button" class="btn sm act-fb-btn" data-follow-back="${esc(uid)}" data-state="requested">Requested</button>`;
    return `<button type="button" class="btn sm primary act-fb-btn" data-follow-back="${esc(uid)}" data-state="none">Follow Back</button>`;
  };

  const renderActivity = (items, reqs) => {
    latestTs = items[0]?.created_at || reqs[0]?.created_at || new Date().toISOString();
    lastReqCount = reqs.length;
    if (ctx.isVisible()) {
      try { localStorage.setItem(seenKey(), latestTs); } catch {}
      $('#activity-dot').hidden = reqs.length === 0;
    }

    const reqRows = reqs.map(r => `
      <div class="activity-row req-row" data-req-uid="${esc(r.user.id)}" data-following="${r.is_following ? '1' : '0'}" data-requested="${r.is_requested ? '1' : '0'}">
        <a href="#/u/${esc(r.user.username)}">${avatar(r.user, 38)}</a>
        <div class="act-req-body">
          <p class="req-msg">${userLink(r.user)} requested to follow you. <span class="ago">${timeAgo(r.created_at)}</span></p>
          <div class="req-inline-acts">
            <button type="button" class="btn sm primary" data-req-accept="${esc(r.user.id)}">Accept</button>
            <button type="button" class="btn sm" data-req-hide="${esc(r.user.id)}">Hide</button>
          </div>
        </div>
      </div>`).join('');

    const row = i => {
      const who = userLink(i.user);
      const text = i.type === 'like' ? `${who} liked your post.`
        : i.type === 'comment' ? `${who} commented: ${richText(i.body)}`
        : i.type === 'tag' ? `${who} tagged you in a photo.`
        : `${who} started following you.`;
      const right = i.post
        ? `<a href="#/p/${esc(i.post.id)}"><img class="thumb" ${csrcAttr(i.post.thumb_url || i.post.image_url)} decoding="async" alt=""></a>`
        : i.type === 'follow'
          ? followBackBtn(i.user.id, i.is_following, i.is_requested)
          : '';
      return `<div class="activity-row">
        <a href="#/u/${esc(i.user.username)}">${avatar(i.user, 36)}</a>
        <p>${text} <span class="ago">${timeAgo(i.created_at)}</span></p>${right}</div>`;
    };

    const hasAny = reqs.length > 0 || items.length > 0;
    paint(ctx, `<div class="list" id="act-list">${hasAny
      ? `${reqRows}${items.map(row).join('')}`
      : '<div class="empty small"><p>When people like, comment, tag you, or request to follow you, it’ll appear here.</p></div>'}</div>`);

    const listEl = ctx.$('#act-list');
    listEl?.addEventListener('click', async e => {
      const acc = e.target.closest('[data-req-accept]');
      const hide = e.target.closest('[data-req-hide]');
      const fb = e.target.closest('[data-follow-back]');

      if (acc) {
        const uid = acc.dataset.reqAccept;
        const rowEl = acc.closest('.req-row');
        acc.disabled = true;
        try {
          await api.approveFollowRequest(uid);
          haptic('success');
          lastReqCount = Math.max(0, lastReqCount - 1);
          $('#activity-dot').hidden = lastReqCount === 0;
          if (rowEl) {
            const isFollowing = rowEl.dataset.following === '1';
            const isRequested = rowEl.dataset.requested === '1';
            const msgEl = $('.req-msg', rowEl);
            const whoHtml = msgEl?.querySelector('a')?.outerHTML || 'Someone';
            if (msgEl) msgEl.innerHTML = `${whoHtml} started following you. <span class="ago">now</span>`;
            const acts = $('.req-inline-acts', rowEl);
            if (acts) acts.innerHTML = followBackBtn(uid, isFollowing, isRequested);
            rowEl.classList.remove('req-row');
          }
          refreshTab(4);
          toast('Follow request accepted!');
        } catch (err) {
          acc.disabled = false;
          toast(err.message);
        }
        return;
      }

      if (hide) {
        const uid = hide.dataset.reqHide;
        const rowEl = hide.closest('.req-row');
        hide.disabled = true;
        try {
          await api.declineFollowRequest(uid);
          haptic('light');
          lastReqCount = Math.max(0, lastReqCount - 1);
          $('#activity-dot').hidden = lastReqCount === 0;
          rowEl?.remove();
          if (!listEl.querySelector('.activity-row')) {
            listEl.innerHTML = '<div class="empty small"><p>When people like, comment, tag you, or request to follow you, it’ll appear here.</p></div>';
          }
          toast('Request hidden');
        } catch (err) {
          hide.disabled = false;
          toast(err.message);
        }
        return;
      }

      if (fb) {
        const uid = fb.dataset.followBack;
        const state = fb.dataset.state || 'none';
        fb.disabled = true;
        try {
          if (state === 'none') {
            const res = await api.follow(uid);
            haptic('light');
            const nextState = res?.status === 'following' ? 'following' : 'requested';
            fb.dataset.state = nextState;
            fb.className = 'btn sm act-fb-btn';
            fb.textContent = nextState === 'following' ? 'Following' : 'Requested';
            toast(nextState === 'following' ? 'Following back!' : 'Follow request sent');
          } else {
            await api.unfollow(uid);
            haptic('light');
            fb.dataset.state = 'none';
            fb.className = 'btn sm primary act-fb-btn';
            fb.textContent = 'Follow Back';
            toast(state === 'requested' ? 'Request canceled' : 'Unfollowed');
          }
          refreshTab(4);
        } catch (err) {
          toast(err.message);
        }
        fb.disabled = false;
      }
    });
  };

  const load = async (silent = false) => {
    if (!silent && !lastSig) paint(ctx, spinner());
    const [items, reqs] = await Promise.all([api.getActivity(), api.getFollowRequests()]);
    if (!ctx.isAlive()) return;
    const sig = `${reqs.map(r => r.user.id).join(',')}|${items.map(i => `${i.type}:${i.created_at}:${i.is_following ? 1 : 0}:${i.is_requested ? 1 : 0}`).join(',')}`;
    if (!silent || sig !== lastSig) {
      lastSig = sig;
      renderActivity(items, reqs);
    } else if (ctx.isVisible() && latestTs) {
      try { localStorage.setItem(seenKey(), latestTs); } catch {}
      $('#activity-dot').hidden = lastReqCount === 0;
    }
  };

  ctx.onActivate = () => {
    if (latestTs) {
      try { localStorage.setItem(seenKey(), latestTs); } catch {}
      $('#activity-dot').hidden = lastReqCount === 0;
    }
    load(true).catch(() => {});
  };
  ctx.refresh = () => load(true);
  await load(false);
}

// ---------------------------------------------------------------
// Direct Messages (Retrogram Direct — 0ms Preloaded Inbox + Live Realtime)
// ---------------------------------------------------------------
async function viewDirectInbox(ctx) {
  const q = ctx.$;
  ctx.setTopAction('+ New', () => {
    openSheet('Retrogram Direct', [
      { label: 'New Direct Message', onClick: () => openPickUserModal('New Direct Message', u => go(`/direct/${u.id}`), { mutualsOnly: true }) },
      { label: 'New Group Chat', onClick: openCreateGroupModal },
    ]);
  });
  const me = api.currentUser();

  const renderInboxData = ({ inbox, groups, notes }) => {
    if (!ctx.isAlive()) return;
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

    paint(ctx, `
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

    q('#my-note-btn')?.addEventListener('click', () => openNoteModal(myNote, drawInbox));
    q('#notes-tray')?.addEventListener('click', e => {
      const b = e.target.closest('[data-note-uid]');
      if (b) go(`/direct/${b.dataset.noteUid}`);
    });
    q('#start-dm')?.addEventListener('click', () => openPickUserModal('New Direct Message', u => go(`/direct/${u.id}`), { mutualsOnly: true }));
    q('#start-grp')?.addEventListener('click', openCreateGroupModal);
  };

  const drawInbox = async () => {
    const fresh = await preloadDirectInbox();
    if (!ctx.isAlive() || !fresh) return;
    checkDirectBadge();
    renderInboxData(fresh);
  };

  // Paint INSTANTLY from preloaded Direct cache (0ms, zero spinner!), then sync quietly
  if (directInboxCache) {
    renderInboxData(directInboxCache);
    drawInbox().catch(() => {});
  } else {
    paint(ctx, spinner());
    await drawInbox();
  }
  if (!ctx.isAlive()) return;

  const unsub = api.subscribeDirect(() => { if (ctx.isAlive()) drawInbox().catch(() => {}); });
  const iv = setInterval(() => { if (ctx.isAlive() && !document.hidden) drawInbox().catch(() => {}); }, 6000);
  ctx.setCleanup(() => { unsub(); clearInterval(iv); });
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

// iMessage-style chat gestures wired directly into the 30% Parallax Stack:
// - Swipe RIGHT on chat background (or left edge) slides thread smoothly over live Direct Inbox!
// - Swipe RIGHT directly on a message bubble to quick-reply!
// - Swipe LEFT anywhere in chat to reveal exact timestamps!
function bindChatGestures(msgsEl, { getMessage, onQuickReply }) {
  let sx = 0, sy = 0, t0 = 0, mode = null, activeRow = null, touchedBubble = null, lastDx = 0, ticked = false;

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
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dy) >= Math.abs(dx) * 0.9) { sx = sy = 0; return; }
      if (dx < 0) {
        mode = 'times';
        msgsEl.classList.add('reveal-times');
        msgsEl.querySelectorAll('.dm-row-msg').forEach(r => { r.style.transition = 'none'; });
      } else if (touchedBubble && sx > 28 && activeRow) {
        mode = 'reply';
        activeRow.style.transition = 'none';
      } else if (beginPopDrag()) {
        mode = 'exit';
      } else {
        sx = sy = 0; return;
      }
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
    } else if (mode === 'exit') {
      e.preventDefault();
      updatePopDrag(dx);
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
    } else if (mode === 'exit') {
      swipeJustEndedAt = Date.now();
      endPopDrag(lastDx, Math.max(0, lastDx) / dt);
    }
    sx = sy = 0; mode = null; activeRow = null; touchedBubble = null;
  };
  msgsEl.addEventListener('touchend', end, { passive: true });
  msgsEl.addEventListener('touchcancel', end, { passive: true });
}

async function viewDirectThread(ctx, otherUserId) {
  const q = ctx.$;
  paint(ctx, spinner());
  const data = await api.getDirectThread(otherUserId);
  if (!ctx.isAlive()) return;
  const { peer, isMutual = true } = data;
  let messages = data.messages;
  if (!peer) {
    return paint(ctx, '<div class="empty"><h3>User not found</h3></div>');
  }
  ctx.setTitle(`<a class="top-peer" href="#/u/${esc(peer.username)}">${avatar(peer, 26)}<span>${esc(peer.username)}</span>${vbadge(peer)}</a>`);
  ctx.setTopAction('Profile', () => go(`/u/${peer.username}`));
  checkDirectBadge();
  const me = api.currentUser();

  let replyTo = null;
  let peerTyping = false;
  const renderAllMsgs = (list, newestId = null) =>
    buildChatMessagesHtml(list, { meId: me.id, peer, isGroup: false, isMutual, showSeen: true, typing: peerTyping, newestId });

  if (!paint(ctx, `
    <div class="dm-thread" id="dm-thread">
      <div class="dm-msgs" id="dm-msgs">${renderAllMsgs(messages)}</div>
      <div class="dm-reply-bar" id="dm-reply-bar" hidden>
        <span id="dm-reply-txt"></span>
        <button type="button" class="link-btn" id="dm-reply-x" style="font-size:15px">×</button>
      </div>
      ${isMutual ? `
        <form class="dm-compose" id="dm-form">
          <button type="button" class="dm-cam" id="dm-cam-btn" aria-label="Send photo">${ICON.camera}</button>
          <input type="file" id="dm-photo" accept="image/*" hidden>
          <input type="file" id="dm-cam-sys" accept="image/*" capture="environment" hidden>
          <input type="text" id="dm-input" maxlength="1000" placeholder="Direct Message" autocomplete="off"
                 enterkeyhint="send" autocapitalize="sentences" autocorrect="on" spellcheck="true">
          <button class="btn sm primary dim" id="dm-send" type="submit">Send</button>
        </form>` : `
        <div class="dm-locked-bar">Follow each other (mutuals) to send Direct messages.</div>`}
    </div>`)) return;

  const msgsEl = q('#dm-msgs');
  const inp = q('#dm-input');
  const sendBtn = q('#dm-send');
  const setReply = msg => {
    if (!isMutual || !inp) return;
    replyTo = msg || null;
    const bar = q('#dm-reply-bar');
    if (!bar) return;
    bar.hidden = !replyTo;
    if (replyTo) {
      q('#dm-reply-txt').textContent = `Replying to: ${replyTo.body || (replyTo.image_url ? '📷 Photo' : 'Shared post')}`;
      inp.focus();
    }
  };
  q('#dm-reply-x')?.addEventListener('click', () => setReply(null));
  bindChatGestures(msgsEl, {
    getMessage: mid => messages.find(x => x.id === mid),
    onQuickReply: msg => setReply(msg),
  });
  const scrollEnd = (smooth = false) => {
    if (!msgsEl) return;
    msgsEl.scrollTo({ top: msgsEl.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };
  scrollEnd();

  // Keep top bar rock-solid and composer riding smoothly right above the iPhone keyboard!
  const syncViewport = () => {
    const vv = window.visualViewport;
    if (!vv || !ctx.isVisible()) return;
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
    if (syncing || !ctx.isAlive()) return;
    syncing = true;
    try {
      const fresh = await api.getDirectThread(otherUserId);
      if (!ctx.isAlive()) return;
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
    if (!ctx.isAlive()) return;
    if (!peerTyping) {
      peerTyping = true;
      msgsEl.innerHTML = renderAllMsgs(messages);
      scrollEnd(true);
    }
    clearTimeout(typingHideTimer);
    typingHideTimer = setTimeout(() => {
      if (!ctx.isAlive()) return;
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

  ctx.setCleanup(() => {
    unsub();
    typingHub.unsubscribe();
    clearTimeout(typingHideTimer);
    clearInterval(poll);
    document.removeEventListener('visibilitychange', onVis);
    window.visualViewport?.removeEventListener('resize', syncViewport);
    window.visualViewport?.removeEventListener('scroll', syncViewport);
  });

  let sending = false;
  q('#dm-form')?.addEventListener('submit', async e => {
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

  const sendDmPhotoFile = f => {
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
  };
  q('#dm-cam-btn')?.addEventListener('click', () => {
    openSheet('Send Photo', [
      {
        label: 'Take Photo',
        onClick: () => openRetrogramCamera({
          allowVideo: false,
          onCapture: ({ file }) => sendDmPhotoFile(file),
          onLibrary: () => q('#dm-photo')?.click(),
          onSystemFallback: () => q('#dm-cam-sys')?.click(),
        }),
      },
      { label: 'Photo Library', onClick: () => q('#dm-photo')?.click() },
    ]);
  });
  q('#dm-photo')?.addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; sendDmPhotoFile(f); });
  q('#dm-cam-sys')?.addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; sendDmPhotoFile(f); });
}

// ---------------------------------------------------------------
// Group Chat Thread (Live Realtime + Quoted Replies + Emoji Reactions)
// ---------------------------------------------------------------
async function viewGroupThread(ctx, groupId) {
  const q = ctx.$;
  paint(ctx, spinner());
  const data = await api.getGroupThread(groupId);
  if (!ctx.isAlive()) return;
  const { group, members } = data;
  let messages = data.messages;
  if (!group) {
    return paint(ctx, '<div class="empty"><h3>Group not found</h3></div>');
  }
  ctx.setTitle(esc(group.name));
  const me = api.currentUser();

  ctx.setTopAction('Info', () => {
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

  if (!paint(ctx, `
    <div class="dm-thread" id="grp-thread">
      <div class="dm-msgs" id="grp-msgs">${renderAll(messages)}</div>
      <div class="dm-reply-bar" id="grp-reply-bar" hidden>
        <span id="grp-reply-txt"></span>
        <button type="button" class="link-btn" id="grp-reply-x" style="font-size:15px">×</button>
      </div>
      <form class="dm-compose" id="grp-form">
        <button type="button" class="dm-cam" id="grp-cam-btn" aria-label="Send photo">${ICON.camera}</button>
        <input type="file" id="grp-photo" accept="image/*" hidden>
        <input type="file" id="grp-cam-sys" accept="image/*" capture="environment" hidden>
        <input type="text" id="grp-input" maxlength="1000" placeholder="Message ${esc(group.name)}…" autocomplete="off" enterkeyhint="send">
        <button class="btn sm primary dim" id="grp-send" type="submit">Send</button>
      </form>
    </div>`)) return;

  const msgsEl = q('#grp-msgs'), inp = q('#grp-input'), sendBtn = q('#grp-send');
  const scrollEnd = (smooth = false) => msgsEl?.scrollTo({ top: msgsEl.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  scrollEnd();

  const setReply = msg => {
    replyTo = msg || null;
    const bar = q('#grp-reply-bar');
    if (!bar) return;
    bar.hidden = !replyTo;
    if (replyTo) {
      q('#grp-reply-txt').textContent = `Replying to @${replyTo.sender?.username || 'member'}: ${replyTo.body || '📷 Photo'}`;
      inp.focus();
    }
  };
  q('#grp-reply-x')?.addEventListener('click', () => setReply(null));
  bindChatGestures(msgsEl, {
    getMessage: mid => messages.find(x => x.id === mid),
    onQuickReply: msg => setReply(msg),
  });
  const syncSendDim = () => sendBtn.classList.toggle('dim', !inp.value.trim());
  inp.addEventListener('input', syncSendDim);
  sendBtn.addEventListener('pointerdown', e => { if (document.activeElement === inp) e.preventDefault(); });

  const syncViewport = () => {
    const vv = window.visualViewport;
    if (!vv || !ctx.isVisible()) return;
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
    if (!ctx.isAlive()) return;
    try {
      const fresh = await api.getGroupThread(groupId);
      if (!ctx.isAlive()) return;
      messages = fresh.messages;
      msgsEl.innerHTML = renderAll(messages);
    } catch {}
  };
  const unsub = api.subscribeGroup(groupId, syncGroup);
  const poll = setInterval(() => { if (!document.hidden) syncGroup(); }, 5000);
  ctx.setCleanup(() => {
    unsub(); clearInterval(poll);
    window.visualViewport?.removeEventListener('resize', syncViewport);
  });

  q('#grp-form').addEventListener('submit', async e => {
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

  const sendGrpPhotoFile = f => {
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
  };
  q('#grp-cam-btn')?.addEventListener('click', () => {
    openSheet('Send Photo', [
      {
        label: 'Take Photo',
        onClick: () => openRetrogramCamera({
          allowVideo: false,
          onCapture: ({ file }) => sendGrpPhotoFile(file),
          onLibrary: () => q('#grp-photo')?.click(),
          onSystemFallback: () => q('#grp-cam-sys')?.click(),
        }),
      },
      { label: 'Photo Library', onClick: () => q('#grp-photo')?.click() },
    ]);
  });
  q('#grp-photo').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; sendGrpPhotoFile(f); });
  q('#grp-cam-sys')?.addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; sendGrpPhotoFile(f); });
}

// ---------------------------------------------------------------
// Explore (People / Tags / Places Search + Suggested Users + Grid)
// ---------------------------------------------------------------
async function viewExplore(ctx) {
  const q = ctx.$;
  paint(ctx, gridSkeleton());
  const PAGE = 24;
  const REC_KEY = 'retrogram-recent-searches';
  const getRecents = () => { try { return JSON.parse(localStorage.getItem(REC_KEY) || '[]'); } catch { return []; } };
  const saveRecent = val => {
    if (!val || val.length < 2) return;
    try {
      const next = [val, ...getRecents().filter(x => x.toLowerCase() !== val.toLowerCase())].slice(0, 8);
      localStorage.setItem(REC_KEY, JSON.stringify(next));
    } catch {}
  };

  const [posts, suggested, topTags] = await Promise.all([
    api.getExplore({ limit: PAGE }),
    api.getSuggestedUsers(8).catch(() => []),
    api.searchHashtags('').catch(() => []),
  ]);
  if (!ctx.isAlive()) return;
  prefetchUrls(posts.slice(0, 12).map(p => p.thumb_url || p.image_url).filter(Boolean));
  let searchMode = 'people';
  let hasMore = posts.length === PAGE;

  const renderRecents = () => {
    const list = getRecents();
    if (!list.length) return '';
    return `<div class="recent-bar" id="recent-bar">
      <div class="recent-head"><span>Recent Searches</span><button type="button" class="link-btn" id="clear-recents" style="font-size:11px">Clear</button></div>
      <div class="recent-chips">${list.map(x => `<button type="button" class="recent-chip" data-rq="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    </div>`;
  };

  if (!paint(ctx, `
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

  q('#exp-invite')?.addEventListener('click', openInviteFriendsModal);
  if (q('#suggest-strip')) wireInlineFollows(q('#suggest-strip'));

  const input = q('#search'), clearBtn = q('#search-clear'), tabs = q('#search-tabs'), results = q('#results'), browse = q('#explore-browse');
  q('#clear-recents')?.addEventListener('click', () => { localStorage.removeItem(REC_KEY); q('#recent-bar')?.remove(); });
  q('#recent-bar')?.addEventListener('click', e => {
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
    const term = input.value.trim();
    clearBtn.hidden = !term;
    if (!term) { tabs.hidden = true; results.hidden = true; browse.hidden = false; return; }
    saveRecent(term);
    tabs.hidden = false; results.hidden = false; browse.hidden = true;
    results.innerHTML = spinner();
    if (searchMode === 'people') {
      const users = await api.searchUsers(term);
      if (input.value.trim() !== term) return;
      results.innerHTML = users.length ? users.map(u => userRow(u)).join('') : '<div class="empty small"><p>No matching people.</p></div>';
      hydrateCachedImages(results);
    } else if (searchMode === 'posts') {
      const found = await api.searchPosts(term);
      if (input.value.trim() !== term) return;
      results.innerHTML = found.length ? grid(found) : '<div class="empty small"><p>No matching captions found.</p></div>';
      hydrateCachedImages(results);
    } else if (searchMode === 'tags') {
      const tags = await api.searchHashtags(term);
      if (input.value.trim() !== term) return;
      results.innerHTML = tags.length ? tags.map(x => `
        <a class="topic-row" href="#/tag/${encodeURIComponent(x.tag)}">
          <span class="topic-icon">#</span>
          <span><b>#${esc(x.tag)}</b><small>${plural(x.count, 'post')}</small></span>
        </a>`).join('') : '<div class="empty small"><p>No matching hashtags.</p></div>';
    } else {
      const locs = await api.searchLocations(term);
      if (input.value.trim() !== term) return;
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

  q('#exp-more')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Loading…';
    const last = posts[posts.length - 1];
    const more = await api.getExplore({ before: last?.created_at, limit: PAGE });
    if (more.length) {
      posts.push(...more);
      q('#explore-grid .grid')?.insertAdjacentHTML('beforeend', more.map(p =>
        `<a href="#/p/${esc(p.id)}"><img ${csrcAttr(p.image_url)} alt="" loading="lazy">${p.media_type === 'video' ? `<span class="grid-vid">${ICON.play}</span>` : ''}</a>`).join(''));
      hydrateCachedImages(q('#explore-grid'));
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

const STORY_FONTS = [
  { key: 'classic', label: 'Classic', css: '700 %Spx "Helvetica Neue", Helvetica, Arial, sans-serif', family: '"Helvetica Neue", Helvetica, Arial, sans-serif', weight: '700', style: 'normal' },
  { key: 'modern',  label: 'Modern',  css: '600 %Spx -apple-system, BlinkMacSystemFont, "SF Pro Rounded", sans-serif', family: '-apple-system, BlinkMacSystemFont, "SF Pro Rounded", sans-serif', weight: '600', style: 'normal' },
  { key: 'serif',   label: 'Editorial', css: 'italic 700 %Spx Georgia, "Times New Roman", serif', family: 'Georgia, "Times New Roman", serif', weight: '700', style: 'italic' },
  { key: 'mono',    label: 'Typewriter', css: '700 %Spx "Courier New", Courier, monospace', family: '"Courier New", Courier, monospace', weight: '700', style: 'normal' },
  { key: 'retro',   label: 'Retro',   css: '900 %Spx Impact, "Arial Narrow", sans-serif', family: 'Impact, "Arial Narrow", sans-serif', weight: '900', style: 'normal' },
];
const STORY_COLORS = ['#fffaf3', '#1a1512', '#c99c7a', '#5c3a24', '#b63d39', '#5a8a3a', '#d9a441', '#4d79a8'];

function drawStoryTextsToCanvas(canvas, items = []) {
  if (!canvas || !items.length) return canvas;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const scaleRef = W / 390; // matches ~390px phone preview width
  for (const it of items) {
    if (!it?.text?.trim()) continue;
    const fontDef = STORY_FONTS.find(f => f.key === it.font) || STORY_FONTS[0];
    const px = Math.round((it.size || 26) * scaleRef);
    ctx.save();
    ctx.font = fontDef.css.replace('%S', String(px));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = String(it.text).split('\n').slice(0, 8);
    const lineH = Math.round(px * 1.24);
    const cx = (it.x ?? 0.5) * W;
    const cy = (it.y ?? 0.5) * H;
    const maxW = Math.max(...lines.map(l => ctx.measureText(l).width), px);
    const boxW = maxW + Math.round(px * 0.9);
    const boxH = lines.length * lineH + Math.round(px * 0.45);
    const r = Math.round(px * 0.34);

    if (it.bg === 'solid' || it.bg === 'soft') {
      const isLightInk = (it.color || '#fffaf3').toLowerCase() === '#fffaf3';
      ctx.fillStyle = it.bg === 'solid'
        ? (isLightInk ? 'rgba(26, 20, 16, 0.92)' : 'rgba(255, 250, 243, 0.94)')
        : (isLightInk ? 'rgba(26, 20, 16, 0.58)' : 'rgba(255, 250, 243, 0.65)');
      const bx = cx - boxW / 2, by = cy - boxH / 2;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, r);
      ctx.fill();
    } else {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
      ctx.shadowBlur = Math.round(px * 0.28);
      ctx.shadowOffsetY = Math.round(px * 0.08);
    }

    ctx.fillStyle = it.color || '#fffaf3';
    const startY = cy - ((lines.length - 1) * lineH) / 2;
    lines.forEach((line, idx) => {
      ctx.fillText(line, cx, startY + idx * lineH);
    });
    ctx.restore();
  }
  return canvas;
}

async function viewNew(t) {
  const q = t.$;
  let mediaKind = null; // 'image' | 'video'
  let dest = 'post'; // 'post' | 'story'
  let aspect = '3:4'; // POST defaults to 3:4, STORY defaults to 9:16!
  let returnTabIdx = 0;
  let slides = []; // [{ source, filter, edits, crop, thumbUrl }]
  let activeSlide = 0;
  let source = null, videoFile = null, videoDuration = 0, videoBlobUrl = '';
  let boomerangOn = false;
  let filter = 'normal';
  let edits = defaultEdits();
  let tags = []; // [{ user, x, y }]
  let pickedMusic = null;
  let storyTexts = []; // [{ id, text, font, color, size, bg, x, y }]
  let fullEditorEl = null;
  let bounceRaf = 0;
  let sharingBusy = false;
  const crop = { zoom: 1, x: 0.5, y: 0.5 };

  const ALL_FILTER_KEYS = Object.keys(FILTERS);
  const saveIconSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';
  const sparkleSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.1 6.2L20 10.3l-5.9 2.1L12 18.6l-2.1-6.2L4 10.3l5.9-2.1L12 2zm7 12.5 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1 1-2.5z"/></svg>';
  const ratioIconSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9v2h2M17 15v-2h-2"/></svg>';
  const musicIconSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
  const infSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg>';

  // Tab 2 ONLY holds hidden file inputs + the clean 2014 "New Post" details screen!
  // All visual editing (Story AND Post) happens right on top of the full-screen photo/video overlay (#full-editor)!
  paint(t, `
    <div class="new-post">
      <input type="file" id="file" accept="image/*,video/*" multiple hidden>
      <input type="file" id="add-slide-file" accept="image/*" multiple hidden>
      <input type="file" id="cam-file" accept="image/*" capture="environment" hidden>

      <div id="pe-step2" class="pe-step2" hidden>
        <div class="pe-details-head">
          <button type="button" class="pe-summary-thumb" id="pe-summary-thumb" title="Tap to edit photo">
            <img id="pe-thumb-img" src="${BLANK_PX}" alt="">
            <span class="pe-thumb-badge" id="pe-thumb-badge" hidden></span>
          </button>
          <div class="pe-caption-col">
            <textarea id="caption" maxlength="2200" placeholder="Write a caption… add #hashtags or @mentions"></textarea>
          </div>
        </div>
        <div id="cap-ac" style="padding:0 12px"></div>

        <!-- Carousel Photos Strip right on New Post: Add from Gallery OR Take Another Photo! -->
        <div class="pe-media-card" id="pe-media-card">
          <div class="pe-media-strip" id="pe-media-strip"></div>
        </div>

        <div class="pe-rows-card">
          <div class="pe-row-block">
            <div class="pe-row-head">
              <span class="pe-row-ico">${ICON.pin}</span>
              <input type="text" id="location" class="pe-row-input" maxlength="80" placeholder="Add Location" autocomplete="off">
              <button type="button" class="btn sm" id="loc-detect">Current</button>
            </div>
            <div id="loc-ac"></div>
            <div class="loc-quick" id="loc-quick"></div>
          </div>

          <div class="pe-row-block" id="post-music-row">
            <div id="post-music-slot"></div>
          </div>

          <button type="button" class="pe-row-btn" id="pe-tag-row">
            <span class="pe-row-ico">${ICON.personTag}</span>
            <span class="pe-row-lbl">Tag People</span>
            <span class="pe-row-meta" id="pe-tag-meta"></span>
            <span class="pe-row-chev">›</span>
          </button>
        </div>

        <div class="upload-bar" id="upload-bar" hidden><i></i></div>
        <div class="pe-share-foot">
          <button type="button" class="btn primary wide" id="share">Share Post</button>
        </div>
      </div>
    </div>`);

  const fileInput = q('#file');
  const addSlideInput = q('#add-slide-file');
  const camInput = q('#cam-file');
  const activeAspect = () => (dest === 'story' ? '9:16' : aspect);

  const stopBounceLoop = () => { cancelAnimationFrame(bounceRaf); bounceRaf = 0; };

  const destroyFullEditor = () => {
    stopBounceLoop();
    if (fullEditorEl) {
      fullEditorEl.remove();
      fullEditorEl = null;
    }
  };

  const saveCurrentSlide = () => {
    if (slides[activeSlide]) {
      slides[activeSlide].filter = filter;
      slides[activeSlide].edits = { ...edits };
      slides[activeSlide].crop = { ...crop };
      if (source) {
        try {
          slides[activeSlide].thumbUrl = renderFrame(source, 140, filter, crop, edits, '1:1').toDataURL('image/jpeg', 0.78);
        } catch {}
      }
    }
  };

  const loadSlideIntoState = idx => {
    activeSlide = Math.max(0, Math.min(slides.length - 1, idx));
    const sl = slides[activeSlide];
    if (!sl) return;
    source = sl.source;
    filter = sl.filter || 'normal';
    edits = { ...defaultEdits(), ...(sl.edits || {}) };
    Object.assign(crop, sl.crop || { zoom: 1, x: 0.5, y: 0.5 });
  };

  const appendCarouselImages = async imgFiles => {
    const clean = [...(imgFiles || [])].filter(f => f && !f.type.startsWith('video/'));
    if (!clean.length) return false;
    saveCurrentSlide();
    const room = Math.max(0, 10 - slides.length);
    let added = 0;
    for (const f of clean.slice(0, room)) {
      try {
        const im = await loadImage(f);
        const sqCv = renderSquare(im, 140, 'normal', { zoom: 1, x: 0.5, y: 0.5 });
        slides.push({ source: im, filter: 'normal', edits: defaultEdits(), crop: { zoom: 1, x: 0.5, y: 0.5 }, thumbUrl: sqCv.toDataURL('image/jpeg', 0.78) });
        added++;
      } catch (e) { toast(e.message); }
    }
    if (added) {
      loadSlideIntoState(slides.length - 1);
      toast(added === 1 ? 'Photo added to post!' : `${added} photos added to carousel!`);
    }
    return added > 0;
  };

  const addMoreFromGallery = async () => {
    if (slides.length >= 10) return toast('Up to 10 photos per carousel.');
    if (hasNativeCap('photokit') && typeof window.__rgOpenHeadlessPhotoKit === 'function') {
      const pkRes = await window.__rgOpenHeadlessPhotoKit({ allowMulti: true });
      if (pkRes?.kind === 'camera') { addMoreFromCamera(); return; }
      if (pkRes?.kind === 'files' && pkRes.files?.length) {
        if (await appendCarouselImages(pkRes.files)) refreshAfterCarouselChange();
      }
      return;
    }
    const nativeRes = await openNativeGalleryPicker({ allowMulti: true });
    if (nativeRes) {
      if (nativeRes.kind === 'camera') { addMoreFromCamera(); return; }
      if (nativeRes.kind === 'files' && nativeRes.files?.length) {
        if (await appendCarouselImages(nativeRes.files)) refreshAfterCarouselChange();
      }
      return;
    }
    addSlideInput.click();
  };

  const addMoreFromCamera = () => {
    if (slides.length >= 10) return toast('Up to 10 photos per carousel.');
    openRetrogramCamera({
      allowVideo: false,
      defaultDest: 'post',
      defaultAspect: aspect === 'orig' ? '3:4' : aspect,
      fallbackThumbUrl: latestUserPhotoUrl,
      onCapture: async ({ file, filter: camFlt }) => {
        if (await appendCarouselImages([file])) {
          if (camFlt && FILTERS[camFlt]) {
            filter = camFlt;
            if (slides[activeSlide]) slides[activeSlide].filter = camFlt;
            saveCurrentSlide();
          }
          refreshAfterCarouselChange();
        }
      },
      onLibrary: () => addMoreFromGallery(),
      onSystemFallback: () => addSlideInput.click(),
    });
  };

  const refreshAfterCarouselChange = () => {
    if (fullEditorEl) openFullScreenEditor({ reopen: true });
    else openPostDetailsScreen();
  };

  const saveCurrentMediaToPhotos = async (btn = null) => {
    if (!mediaKind) return;
    if (btn) btn.disabled = true;
    try {
      let outBlob, filename;
      if (mediaKind === 'video') {
        outBlob = boomerangOn
          ? await renderBoomerangVideo(videoFile, { aspect: activeAspect(), maxSize: 640 })
          : videoFile;
        filename = `retrogram-${Date.now()}.mp4`;
      } else {
        const cv = renderFrame(source, 1080, filter, crop, edits, activeAspect());
        if (dest === 'story' && storyTexts.length) drawStoryTextsToCanvas(cv, storyTexts);
        outBlob = await canvasToBlob(cv, 0.92, 'image/jpeg');
        filename = `retrogram-${Date.now()}.jpg`;
      }
      const res = await saveMediaToPhotos({ blob: outBlob, filename, kind: mediaKind });
      if (res.ok) {
        haptic('success');
        toast(res.method === 'native' ? 'Saved to Photos!' : res.method === 'share' ? 'Saved via Share sheet!' : 'Saved!');
      } else if (!res.cancelled) {
        toast(res.error || 'Could not save to Photos.');
      }
    } catch (err) {
      toast(err.message || 'Could not save media.');
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  const renderPostDetailsMediaStrip = () => {
    const card = q('#pe-media-card');
    const strip = q('#pe-media-strip');
    if (!card || !strip) return;
    if (mediaKind !== 'image') { card.hidden = true; return; }
    card.hidden = false;
    strip.innerHTML = slides.map((sl, i) => `
      <div class="pe-m-thumb ${i === activeSlide ? 'on' : ''}" data-psidx="${i}">
        <img src="${sl.thumbUrl}" alt="">
        ${slides.length > 1 ? `<button type="button" class="slide-rm" data-psrm="${i}" aria-label="Remove">×</button>` : ''}
      </div>`).join('')
      + (slides.length < 10 ? `
        <button type="button" class="pe-m-add" id="pe-add-gal" title="Add from Gallery">
          <span>+</span><small>Gallery</small>
        </button>
        <button type="button" class="pe-m-add" id="pe-add-cam" title="Take another photo">
          ${ICON.camera}<small>Camera</small>
        </button>` : '');
  };

  const openPostDetailsScreen = () => {
    stopAllMusic();
    destroyFullEditor();
    dest = 'post';
    saveCurrentSlide();
    if (activeTabIdx !== 2 || navStack.length > 0) {
      clearNavStackImmediate();
      selectTab(2, { animate: false, syncUrl: true });
    }
    q('#pe-step2').hidden = false;
    q('#pe-tag-row').hidden = mediaKind !== 'image';
    t.setTitle('New Post');
    t.setTopLeftAction('Back', () => openFullScreenEditor());
    t.setTopAction('Share', () => q('#share')?.click());

    const thumbEl = q('#pe-thumb-img');
    const badgeEl = q('#pe-thumb-badge');
    if (mediaKind === 'image' && source && thumbEl) {
      const cv = renderFrame(source, 240, filter, crop, edits, '1:1');
      thumbEl.src = cv.toDataURL('image/jpeg', 0.82);
      if (badgeEl) {
        badgeEl.hidden = slides.length <= 1;
        badgeEl.textContent = `1/${slides.length}`;
      }
    } else if (mediaKind === 'video' && thumbEl && videoBlobUrl) {
      const vTmp = document.createElement('video');
      vTmp.muted = true; vTmp.playsInline = true; vTmp.src = videoBlobUrl;
      vTmp.onloadeddata = () => {
        try { thumbEl.src = renderVideoPoster(vTmp, 240, filter, '1:1').toDataURL('image/jpeg', 0.8); } catch {}
      };
      if (badgeEl) {
        badgeEl.hidden = false;
        badgeEl.textContent = boomerangOn ? '∞ Bounce' : `${Math.max(1, Math.round(videoDuration || 3))}s`;
      }
    }
    renderPostDetailsMediaStrip();
    renderTagMeta();
    renderMusicSlot();
    if (t.el) t.el.scrollTop = 0;
  };

  // ---------- Unified Full-Screen Direct-On-Photo Editor (Story AND Post — NO separate edit page!) ----------
  const openFullScreenEditor = ({ startText = false } = {}) => {
    destroyFullEditor();
    q('#pe-step2').hidden = true;
    const isStory = dest === 'story';
    const me = api.currentUser();

    let drawerMode = null; // null | 'filters' | 'adjust' | 'ratio'
    let activeAdj = 'brightness';
    let showingOrig = false;
    let fltToastTimer = 0;
    let activeTextId = null;

    const el = document.createElement('div');
    el.className = 'story-editor';
    el.id = 'story-editor';
    el.innerHTML = `
      <div class="se-frame ${!isStory && aspect === '3:4' ? 'ar-3x4' : ''}" id="se-frame">
        <canvas id="se-canvas" width="540" height="960" ${mediaKind === 'video' ? 'hidden' : ''}></canvas>
        <video id="se-video" playsinline autoplay loop muted ${mediaKind !== 'video' ? 'hidden' : ''}></video>
        <div class="ba-badge" id="se-ba-badge" hidden>Original</div>
        <div class="rg-cam-flt-toast" id="se-flt-toast" hidden>Normal</div>

        <!-- Draggable On-Photo Story Text Stickers Layer (NO bottom caption bar!) -->
        <div class="se-text-layer" id="se-text-layer"></div>

        <!-- Top-Left Close Button -->
        <button type="button" class="se-circle-btn se-close-btn" id="se-cancel" aria-label="Close">×</button>

        <!-- Right Vertical Side Tool Rail (just like Instagram!) -->
        <div class="se-side-rail">
          ${isStory ? `<button type="button" class="se-circle-btn" id="se-aa" aria-label="Add text" title="Add text"><b>Aa</b></button>` : ''}
          ${isStory ? `<button type="button" class="se-circle-btn" id="se-music" aria-label="Add music" title="Add music">${musicIconSvg}</button>` : ''}
          <button type="button" class="se-circle-btn" id="se-tools" aria-label="Filters and edit" title="Filters & Adjust">${sparkleSvg}</button>
          ${!isStory ? `<button type="button" class="se-circle-btn" id="se-ratio" aria-label="Aspect ratio" title="Aspect ratio">${ratioIconSvg}</button>` : ''}
          ${mediaKind === 'video' ? `<button type="button" class="se-circle-btn ${boomerangOn ? 'on' : ''}" id="se-bounce" aria-label="Boomerang bounce" title="Boomerang / Bounce">${infSvg}</button>` : ''}
          <button type="button" class="se-circle-btn" id="se-save" aria-label="Save to Photos" title="Save to Camera Roll">${saveIconSvg}</button>
        </div>

        <!-- Removable Story Music Pill -->
        <div class="se-music-chip" id="se-music-chip" hidden></div>

        <!-- Rich On-Photo Story Text Composer Overlay (Fonts + Colors + Size Slider + Background) -->
        <div class="se-text-composer" id="se-text-composer" hidden>
          <div class="se-tc-top">
            <button type="button" class="se-tc-pill" id="se-tc-bg" title="Text background style">A</button>
            <div class="se-tc-fonts" id="se-tc-fonts">
              ${STORY_FONTS.map((f, i) => `<button type="button" class="se-tc-font ${i === 0 ? 'on' : ''}" data-font="${f.key}">${f.label}</button>`).join('')}
            </div>
            <button type="button" class="se-tc-pill primary" id="se-tc-done">Done</button>
          </div>
          <div class="se-tc-mid">
            <div class="se-tc-size-wrap" title="Font size">
              <input type="range" id="se-tc-size" min="16" max="48" step="1" value="28" orient="vertical">
            </div>
            <textarea id="se-tc-input" rows="3" maxlength="160" placeholder="Type something…"></textarea>
          </div>
          <div class="se-tc-colors" id="se-tc-colors">
            ${STORY_COLORS.map((c, i) => `<button type="button" class="se-tc-swatch ${i === 0 ? 'on' : ''}" data-color="${c}" style="background:${c}" aria-label="Color ${c}"></button>`).join('')}
          </div>
        </div>

        <!-- Floating Slide-Up Filters & Adjust / Aspect Ratio Drawer (stays RIGHT on top of the full photo!) -->
        <div class="se-drawer" id="se-drawer" hidden>
          <div class="se-drawer-head" id="se-drawer-head">
            <div class="segmented" id="se-drawer-tabs">
              <button type="button" data-dtab="filters" aria-pressed="true">Filters</button>
              ${mediaKind === 'image' ? '<button type="button" data-dtab="adjust">Adjust</button>' : ''}
            </div>
            <button type="button" class="se-drawer-done" id="se-drawer-done">Done</button>
          </div>
          <div id="se-panel-filters">
            <div class="filters se-filters" id="se-filters"></div>
            <div class="zoom-row" id="se-str-row" hidden>
              <span>Strength</span>
              <input type="range" id="se-str" min="0" max="100" step="1" value="100">
              <span class="val" id="se-str-val">100%</span>
            </div>
          </div>
          <div id="se-panel-adjust" hidden>
            <div class="studio-bar se-quick-bar">
              <button type="button" class="tool-toggle" id="se-rot">${ICON.rotate}<span>Rotate</span></button>
              <button type="button" class="tool-toggle" id="se-glow">${ICON.sun}<span>Glow</span></button>
              <button type="button" class="tool-toggle" id="se-tilt">${ICON.drop}<span id="se-tilt-lbl">Tilt-Shift</span></button>
              <button type="button" class="tool-toggle" id="se-frame-t">${ICON.frame}<span>Frame</span></button>
            </div>
            <div class="adjust-tray" id="se-adj-tray"></div>
            <div class="zoom-row">
              <span id="se-adj-lbl">Brightness</span>
              <input type="range" id="se-adj-sl" min="-100" max="100" step="1" value="0">
              <span class="val" id="se-adj-val">0</span>
              <button type="button" class="link-btn" id="se-adj-rst" style="font-size:11px">Reset</button>
            </div>
          </div>
          <div id="se-panel-ratio" class="se-ratio-grid" hidden>
            ${ASPECT_PRESETS.map(a => `<button type="button" class="aspect-pill ${a.key === aspect ? 'on' : ''}" data-ar="${a.key}">${a.label}</button>`).join('')}
          </div>
        </div>
      </div>

      <!-- Bottom Crisp White (Light) / Black (Dark) Bar -->
      <div class="se-dock">
        ${isStory ? `
          <button type="button" class="se-share-btn primary" id="se-share-story">
            ${avatar(me, 24)}<span>Your Story</span>
          </button>
          <button type="button" class="se-share-btn cf" id="se-share-cf">
            <span class="se-cf-star">★</span><span>Close Friends</span>
          </button>
          <button type="button" class="se-next-circle" id="se-to-post" aria-label="Post to feed instead" title="Post to Feed">→</button>
        ` : `
          <div class="se-post-thumbs" id="se-post-thumbs"></div>
          <button type="button" class="se-share-btn primary se-post-next" id="se-post-next">
            <span>Next</span><span>→</span>
          </button>
        `}
      </div>`;

    document.body.appendChild(el);
    fullEditorEl = el;

    const frameEl = $('#se-frame', el);
    const cvEl = $('#se-canvas', el);
    const vidEl = $('#se-video', el);
    const textLayer = $('#se-text-layer', el);
    const fltToast = $('#se-flt-toast', el);
    const drawerEl = $('#se-drawer', el);
    const musicChip = $('#se-music-chip', el);

    const flashFltToast = label => {
      if (!fltToast) return;
      fltToast.textContent = label;
      fltToast.hidden = false;
      fltToast.classList.remove('show');
      void fltToast.offsetWidth;
      fltToast.classList.add('show');
      clearTimeout(fltToastTimer);
      fltToastTimer = setTimeout(() => { if (fltToast) { fltToast.classList.remove('show'); fltToast.hidden = true; } }, 900);
    };

    const drawPreview = () => {
      if (mediaKind !== 'image' || !source || !cvEl) return;
      const ar = activeAspect();
      const rendered = showingOrig
        ? renderFrame(source, 640, 'normal', crop, { ...defaultEdits(), rotate: edits.rotate, straighten: edits.straighten }, ar)
        : renderFrame(source, 640, filter, crop, edits, ar);
      if (cvEl.width !== rendered.width || cvEl.height !== rendered.height) {
        cvEl.width = rendered.width;
        cvEl.height = rendered.height;
      }
      cvEl.getContext('2d').drawImage(rendered, 0, 0);
      cvEl.style.objectFit = isStory ? 'cover' : 'contain';
    };

    const syncVideoPlayback = () => {
      if (mediaKind !== 'video' || !vidEl) return;
      stopBounceLoop();
      vidEl.style.filter = filterToCss(filter);
      if (!boomerangOn) {
        vidEl.loop = true;
        vidEl.play().catch(() => {});
        return;
      }
      // Live Forward <-> Reverse Boomerang / Bounce playback preview!
      vidEl.loop = false;
      let dir = 1;
      let lastTs = performance.now();
      const maxBounce = Math.min(2.2, isFinite(vidEl.duration) && vidEl.duration > 0.3 ? vidEl.duration : 2.0);
      vidEl.pause();
      const stepBounce = now => {
        if (!fullEditorEl || !boomerangOn) return;
        const dt = Math.min(0.08, (now - lastTs) / 1000);
        lastTs = now;
        let nextT = (vidEl.currentTime || 0) + dir * dt * 1.15;
        if (nextT >= maxBounce) { nextT = maxBounce; dir = -1; }
        else if (nextT <= 0.02) { nextT = 0.02; dir = 1; }
        try { vidEl.currentTime = nextT; } catch {}
        bounceRaf = requestAnimationFrame(stepBounce);
      };
      bounceRaf = requestAnimationFrame(stepBounce);
    };

    // Render draggable Story Text Stickers directly on the Story preview
    const renderTextStickers = () => {
      if (!textLayer) return;
      textLayer.innerHTML = storyTexts.map(it => {
        const f = STORY_FONTS.find(x => x.key === it.font) || STORY_FONTS[0];
        const bgCls = it.bg === 'solid' ? 'bg-solid' : it.bg === 'soft' ? 'bg-soft' : 'bg-none';
        const lightInk = (it.color || '#fffaf3').toLowerCase() === '#fffaf3';
        const safeFam = f.family.replace(/"/g, "'");
        return `<div class="se-text-item ${bgCls} ${lightInk ? 'ink-light' : 'ink-dark'}" data-tid="${it.id}"
          style="left:${(it.x * 100).toFixed(2)}%;top:${(it.y * 100).toFixed(2)}%;font-family:${safeFam};font-weight:${f.weight};font-style:${f.style};font-size:${it.size}px;color:${it.color}">
          <span>${esc(it.text).replace(/\n/g, '<br>')}</span>
          <button type="button" class="se-text-del" data-tdel="${it.id}" aria-label="Delete text">×</button>
        </div>`;
      }).join('');
      $('#se-aa', el)?.classList.toggle('on', storyTexts.length > 0);
    };

    // Drag & tap-to-edit on text stickers
    let dragTid = null, dragMoved = false, dStartX = 0, dStartY = 0, dOrigX = 0.5, dOrigY = 0.5;
    textLayer.addEventListener('pointerdown', e => {
      const del = e.target.closest('[data-tdel]');
      if (del) {
        e.stopPropagation();
        haptic('light');
        storyTexts = storyTexts.filter(x => x.id !== del.dataset.tdel);
        renderTextStickers();
        return;
      }
      const box = e.target.closest('[data-tid]');
      if (!box) return;
      e.stopPropagation();
      const item = storyTexts.find(x => x.id === box.dataset.tid);
      if (!item) return;
      dragTid = item.id;
      dragMoved = false;
      dStartX = e.clientX; dStartY = e.clientY;
      dOrigX = item.x; dOrigY = item.y;
      try { box.setPointerCapture(e.pointerId); } catch {}
    });
    textLayer.addEventListener('pointermove', e => {
      if (!dragTid) return;
      const item = storyTexts.find(x => x.id === dragTid);
      if (!item) return;
      const r = frameEl.getBoundingClientRect();
      const dx = e.clientX - dStartX, dy = e.clientY - dStartY;
      if (Math.hypot(dx, dy) > 5) dragMoved = true;
      if (dragMoved && r.width > 0 && r.height > 0) {
        item.x = Math.max(0.1, Math.min(0.9, dOrigX + dx / r.width));
        item.y = Math.max(0.12, Math.min(0.86, dOrigY + dy / r.height));
        const node = textLayer.querySelector(`[data-tid="${CSS.escape(dragTid)}"]`);
        if (node) { node.style.left = `${(item.x * 100).toFixed(2)}%`; node.style.top = `${(item.y * 100).toFixed(2)}%`; }
      }
    });
    textLayer.addEventListener('pointerup', () => {
      if (!dragTid) return;
      const tid = dragTid;
      const wasDrag = dragMoved;
      dragTid = null; dragMoved = false;
      if (!wasDrag) openTextComposer(tid);
    });

    // Rich On-Photo Story Text Composer (Fonts + Colors + Size Slider + Bg toggle)
    let tcFont = 'classic', tcColor = '#fffaf3', tcSize = 28, tcBg = 'none';
    const tcEl = $('#se-text-composer', el);
    const tcInp = $('#se-tc-input', el);
    const tcSizeSl = $('#se-tc-size', el);
    const tcBgBtn = $('#se-tc-bg', el);

    const syncComposerPreview = () => {
      if (!tcInp) return;
      const f = STORY_FONTS.find(x => x.key === tcFont) || STORY_FONTS[0];
      tcInp.style.fontFamily = f.family;
      tcInp.style.fontWeight = f.weight;
      tcInp.style.fontStyle = f.style;
      tcInp.style.fontSize = `${tcSize}px`;
      tcInp.style.color = tcColor;
      const lightInk = tcColor.toLowerCase() === '#fffaf3';
      tcInp.style.background = tcBg === 'solid'
        ? (lightInk ? 'rgba(26, 20, 16, 0.92)' : 'rgba(255, 250, 243, 0.94)')
        : tcBg === 'soft'
          ? (lightInk ? 'rgba(26, 20, 16, 0.56)' : 'rgba(255, 250, 243, 0.65)')
          : 'transparent';
      if (tcBgBtn) tcBgBtn.classList.toggle('on', tcBg !== 'none');
      $('#se-tc-fonts', el)?.querySelectorAll('[data-font]').forEach(b => b.classList.toggle('on', b.dataset.font === tcFont));
      $('#se-tc-colors', el)?.querySelectorAll('[data-color]').forEach(b => b.classList.toggle('on', b.dataset.color === tcColor));
    };

    const openTextComposer = (editId = null) => {
      drawerMode = null; drawerEl.hidden = true;
      activeTextId = editId;
      const existing = editId ? storyTexts.find(x => x.id === editId) : null;
      tcFont = existing?.font || 'classic';
      tcColor = existing?.color || '#fffaf3';
      tcSize = existing?.size || 28;
      tcBg = existing?.bg || 'none';
      tcSizeSl.value = String(tcSize);
      tcInp.value = existing?.text || '';
      tcEl.hidden = false;
      syncComposerPreview();
      setTimeout(() => tcInp.focus(), 40);
    };

    $('#se-aa', el)?.addEventListener('click', () => { haptic('light'); openTextComposer(null); });
    $('#se-tc-fonts', el)?.addEventListener('click', e => {
      const b = e.target.closest('[data-font]');
      if (!b) return;
      haptic('light'); tcFont = b.dataset.font; syncComposerPreview();
    });
    $('#se-tc-colors', el)?.addEventListener('click', e => {
      const b = e.target.closest('[data-color]');
      if (!b) return;
      haptic('light'); tcColor = b.dataset.color; syncComposerPreview();
    });
    tcSizeSl?.addEventListener('input', e => { tcSize = +e.target.value; syncComposerPreview(); });
    tcBgBtn?.addEventListener('click', () => {
      haptic('light');
      tcBg = tcBg === 'none' ? 'solid' : tcBg === 'solid' ? 'soft' : 'none';
      syncComposerPreview();
    });
    $('#se-tc-done', el)?.addEventListener('click', () => {
      haptic('light');
      const txt = tcInp.value.trim();
      if (activeTextId) {
        if (!txt) storyTexts = storyTexts.filter(x => x.id !== activeTextId);
        else {
          const item = storyTexts.find(x => x.id === activeTextId);
          if (item) Object.assign(item, { text: txt, font: tcFont, color: tcColor, size: tcSize, bg: tcBg });
        }
      } else if (txt) {
        storyTexts.push({
          id: `t${Date.now()}${Math.floor(Math.random() * 99)}`,
          text: txt, font: tcFont, color: tcColor, size: tcSize, bg: tcBg,
          x: 0.5, y: Math.min(0.75, 0.36 + storyTexts.length * 0.11),
        });
      }
      activeTextId = null;
      tcEl.hidden = true;
      renderTextStickers();
    });

    // Music chip for Story Editor
    const syncStoryMusicChip = () => {
      $('#se-music', el)?.classList.toggle('on', !!pickedMusic);
      if (!pickedMusic || !isStory) {
        if (musicChip) { musicChip.hidden = true; musicChip.innerHTML = ''; }
        if (isStory) stopAllMusic();
        return;
      }
      musicChip.hidden = false;
      musicChip.innerHTML = `
        <button type="button" class="se-music-pill" id="se-mus-toggle">♪ ${esc(pickedMusic.track)}${pickedMusic.artist ? ` — ${esc(pickedMusic.artist)}` : ''}</button>
        <button type="button" class="se-music-x" id="se-mus-rm" aria-label="Remove music">×</button>`;
      const pill = $('#se-mus-toggle', musicChip);
      if (pickedMusic.previewUrl && mediaKind !== 'video') {
        autoPlayMusic(
          pickedMusic.previewUrl, pill,
          `<span class="eq-bars"><i></i><i></i><i></i></span> ${esc(pickedMusic.track)}${pickedMusic.artist ? ` — ${esc(pickedMusic.artist)}` : ''}`,
          `♪ ${pickedMusic.track}${pickedMusic.artist ? ` — ${pickedMusic.artist}` : ''}`,
          'story:editor',
          { forceUnmute: true, meta: { track: pickedMusic.track, artist: pickedMusic.artist, musicObj: pickedMusic } }
        );
      }
      pill?.addEventListener('click', () => {
        if (!pickedMusic?.previewUrl) return;
        toggleMusicPreview(
          pickedMusic.previewUrl, pill,
          `<span class="eq-bars"><i></i><i></i><i></i></span> ${esc(pickedMusic.track)}${pickedMusic.artist ? ` — ${esc(pickedMusic.artist)}` : ''}`,
          `♪ ${pickedMusic.track}${pickedMusic.artist ? ` — ${pickedMusic.artist}` : ''}`,
          { meta: { track: pickedMusic.track, artist: pickedMusic.artist, musicObj: pickedMusic }, source: 'story:editor' }
        );
      });
      $('#se-mus-rm', musicChip)?.addEventListener('click', () => { haptic('light'); pickedMusic = null; syncStoryMusicChip(); });
    };
    $('#se-music', el)?.addEventListener('click', () => {
      haptic('light');
      openMusicPickerModal(tr => { pickedMusic = tr; syncStoryMusicChip(); });
    });

    // Filters & Adjust Drawer right on top of the full photo!
    const buildDrawerFilters = () => {
      const strip = $('#se-filters', el);
      if (!strip) return;
      strip.innerHTML = '';
      if (mediaKind === 'video') {
        strip.innerHTML = Object.entries(FILTERS).map(([key, f]) => `
          <button type="button" class="rg-cam-flt-chip ${key === filter ? 'on' : ''}" data-sf="${key}">${f.label}</button>`).join('');
      } else if (source) {
        for (const [key, f] of Object.entries(FILTERS)) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'filter' + (key === filter ? ' on' : '');
          b.dataset.sf = key;
          b.append(renderSquare(source, 96, key, crop));
          b.insertAdjacentHTML('beforeend', `<span>${f.label}</span>`);
          strip.append(b);
        }
      }
      const strRow = $('#se-str-row', el);
      if (strRow) {
        strRow.hidden = mediaKind !== 'image' || filter === 'normal';
        $('#se-str', el).value = edits.strength ?? 100;
        $('#se-str-val', el).textContent = `${edits.strength ?? 100}%`;
      }
    };

    const buildDrawerAdjust = () => {
      const tray = $('#se-adj-tray', el);
      if (!tray) return;
      tray.innerHTML = ADJUST_TOOLS.map(tool => `
        <button type="button" class="adj-btn ${tool.key === activeAdj ? 'on' : ''} ${edits[tool.key] !== tool.def ? 'changed' : ''}" data-adj="${tool.key}">
          ${tool.icon}<span>${tool.label}</span>
        </button>`).join('');
      const tool = ADJUST_TOOLS.find(x => x.key === activeAdj) || ADJUST_TOOLS[0];
      $('#se-adj-lbl', el).textContent = tool.label;
      const sl = $('#se-adj-sl', el);
      sl.min = tool.min; sl.max = tool.max; sl.value = edits[tool.key];
      $('#se-adj-val', el).textContent = tool.key === 'straighten' ? `${edits[tool.key]}°` : String(edits[tool.key]);
      $('#se-glow', el)?.classList.toggle('on', edits.glow > 0);
      $('#se-tilt', el)?.classList.toggle('on', edits.tiltShift !== 'off');
      $('#se-tilt-lbl', el).textContent = edits.tiltShift === 'off' ? 'Tilt-Shift' : edits.tiltShift === 'radial' ? 'Radial' : 'Linear';
      $('#se-frame-t', el)?.classList.toggle('on', !!edits.frame);
    };

    const openDrawer = mode => {
      if (drawerMode === mode) {
        drawerMode = null;
        drawerEl.hidden = true;
      } else {
        drawerMode = mode;
        drawerEl.hidden = false;
        const isRatio = mode === 'ratio';
        $('#se-drawer-head', el).hidden = isRatio;
        $('#se-panel-filters', el).hidden = mode !== 'filters';
        $('#se-panel-adjust', el).hidden = mode !== 'adjust';
        $('#se-panel-ratio', el).hidden = !isRatio;
        $('#se-drawer-tabs', el)?.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.dtab === mode)));
        if (mode === 'filters') buildDrawerFilters();
        if (mode === 'adjust') buildDrawerAdjust();
      }
      $('#se-tools', el)?.classList.toggle('on', drawerMode === 'filters' || drawerMode === 'adjust');
      $('#se-ratio', el)?.classList.toggle('on', drawerMode === 'ratio');
    };

    $('#se-tools', el)?.addEventListener('click', () => { haptic('light'); openDrawer(drawerMode === 'filters' || drawerMode === 'adjust' ? drawerMode : 'filters'); });
    $('#se-ratio', el)?.addEventListener('click', () => { haptic('light'); openDrawer('ratio'); });
    $('#se-drawer-done', el)?.addEventListener('click', () => { haptic('light'); drawerMode = null; drawerEl.hidden = true; $('#se-tools', el)?.classList.remove('on'); });
    $('#se-drawer-tabs', el)?.addEventListener('click', e => {
      const b = e.target.closest('[data-dtab]');
      if (!b) return;
      haptic('light');
      drawerMode = null;
      openDrawer(b.dataset.dtab);
    });
    $('#se-filters', el)?.addEventListener('click', e => {
      const b = e.target.closest('[data-sf]');
      if (!b) return;
      haptic('light');
      filter = b.dataset.sf;
      if (slides[activeSlide]) slides[activeSlide].filter = filter;
      $('#se-filters', el).querySelectorAll('[data-sf]').forEach(x => x.classList.toggle('on', x === b));
      const strRow = $('#se-str-row', el);
      if (strRow) strRow.hidden = mediaKind !== 'image' || filter === 'normal';
      if (mediaKind === 'image') drawPreview();
      else vidEl.style.filter = filterToCss(filter);
    });
    $('#se-str', el)?.addEventListener('input', e => {
      edits.strength = +e.target.value;
      $('#se-str-val', el).textContent = `${edits.strength}%`;
      drawPreview();
    });
    $('#se-rot', el)?.addEventListener('click', () => { haptic('light'); edits.rotate = (edits.rotate + 90) % 360; drawPreview(); });
    $('#se-glow', el)?.addEventListener('click', () => { haptic('light'); edits.glow = edits.glow > 0 ? 0 : 65; buildDrawerAdjust(); drawPreview(); });
    $('#se-tilt', el)?.addEventListener('click', () => {
      haptic('light');
      edits.tiltShift = edits.tiltShift === 'off' ? 'radial' : edits.tiltShift === 'radial' ? 'linear' : 'off';
      buildDrawerAdjust(); drawPreview();
    });
    $('#se-frame-t', el)?.addEventListener('click', () => { haptic('light'); edits.frame = !edits.frame; buildDrawerAdjust(); drawPreview(); });
    $('#se-adj-tray', el)?.addEventListener('click', e => {
      const b = e.target.closest('[data-adj]');
      if (!b) return;
      haptic('light'); activeAdj = b.dataset.adj; buildDrawerAdjust();
    });
    $('#se-adj-sl', el)?.addEventListener('input', e => {
      edits[activeAdj] = +e.target.value;
      buildDrawerAdjust(); drawPreview();
    });
    $('#se-adj-rst', el)?.addEventListener('click', () => {
      const tool = ADJUST_TOOLS.find(x => x.key === activeAdj);
      if (!tool) return;
      edits[activeAdj] = tool.def; buildDrawerAdjust(); drawPreview();
    });
    $('#se-panel-ratio', el)?.addEventListener('click', e => {
      const b = e.target.closest('[data-ar]');
      if (!b) return;
      haptic('light');
      aspect = b.dataset.ar;
      $('#se-panel-ratio', el).querySelectorAll('.aspect-pill').forEach(x => x.classList.toggle('on', x === b));
      frameEl.classList.toggle('ar-3x4', aspect === '3:4');
      if (mediaKind === 'image') drawPreview();
      else {
        const r = aspect === 'orig' ? '' : String(resolveAspectRatio(vidEl, aspect));
        vidEl.style.aspectRatio = r;
      }
      drawerMode = null; drawerEl.hidden = true; $('#se-ratio', el)?.classList.remove('on');
    });

    // Boomerang / Bounce Toggle for Videos!
    $('#se-bounce', el)?.addEventListener('click', () => {
      haptic('medium');
      boomerangOn = !boomerangOn;
      $('#se-bounce', el)?.classList.toggle('on', boomerangOn);
      flashFltToast(boomerangOn ? '∞ Bounce ON' : 'Normal Video');
      syncVideoPlayback();
    });

    // Save to Camera Roll (off to the side!)
    $('#se-save', el)?.addEventListener('click', e => saveCurrentMediaToPhotos(e.currentTarget));

    // Bottom Post Carousel Thumbnails + Add from Gallery + Take Another Photo
    const renderPostBottomBar = () => {
      const box = $('#se-post-thumbs', el);
      if (!box) return;
      if (mediaKind !== 'image') {
        box.innerHTML = `<span class="se-post-vid-lbl">${boomerangOn ? '∞ Boomerang' : 'Video Clip'}</span>`;
        return;
      }
      box.innerHTML = slides.map((sl, i) => `
        <button type="button" class="se-mini-sl ${i === activeSlide ? 'on' : ''}" data-esidx="${i}">
          <img src="${sl.thumbUrl}" alt="">
        </button>`).join('')
        + (slides.length < 10 ? `
          <button type="button" class="se-mini-act" id="se-add-gal" title="Add from Gallery">+</button>
          <button type="button" class="se-mini-act" id="se-add-cam" title="Take another photo">${ICON.camera}</button>` : '');
      box.querySelectorAll('[data-esidx]').forEach(b => b.addEventListener('click', () => {
        haptic('light'); saveCurrentSlide(); loadSlideIntoState(+b.dataset.esidx); drawPreview(); renderPostBottomBar();
      }));
      $('#se-add-gal', box)?.addEventListener('click', () => { haptic('light'); addMoreFromGallery(); });
      $('#se-add-cam', box)?.addEventListener('click', () => { haptic('light'); addMoreFromCamera(); });
    };

    // Swipe Left / Right directly on the photo/video to try all 16 filters!
    let swX = 0, swY = 0, swOn = false;
    frameEl.addEventListener('touchstart', e => {
      if (e.touches.length !== 1 || !tcEl.hidden || !drawerEl.hidden) { swOn = false; return; }
      if (e.target.closest('button, .se-text-item, .se-drawer, .se-text-composer, .se-music-chip')) { swOn = false; return; }
      swX = e.touches[0].clientX; swY = e.touches[0].clientY; swOn = true;
    }, { passive: true });
    frameEl.addEventListener('touchend', e => {
      if (!swOn || e.changedTouches.length !== 1) return;
      swOn = false;
      const dx = e.changedTouches[0].clientX - swX;
      const dy = e.changedTouches[0].clientY - swY;
      if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        haptic('light');
        const curIdx = Math.max(0, ALL_FILTER_KEYS.indexOf(filter));
        const nextIdx = (curIdx + (dx < 0 ? 1 : -1) + ALL_FILTER_KEYS.length) % ALL_FILTER_KEYS.length;
        filter = ALL_FILTER_KEYS[nextIdx];
        if (slides[activeSlide]) slides[activeSlide].filter = filter;
        flashFltToast(FILTERS[filter]?.label || filter);
        if (mediaKind === 'image') drawPreview();
        else vidEl.style.filter = filterToCss(filter);
      }
    }, { passive: true });

    // Hold 380ms on photo to peek Original!
    let holdT = 0, holdOrigin = null;
    const stopHold = () => {
      clearTimeout(holdT);
      if (showingOrig) { showingOrig = false; $('#se-ba-badge', el).hidden = true; drawPreview(); }
    };
    frameEl.addEventListener('pointerdown', e => {
      if (mediaKind !== 'image' || !tcEl.hidden || !drawerEl.hidden) return;
      if (e.target.closest('button, .se-text-item, .se-drawer, .se-text-composer, .se-music-chip')) return;
      holdOrigin = { x: e.clientX, y: e.clientY };
      holdT = setTimeout(() => { showingOrig = true; $('#se-ba-badge', el).hidden = false; haptic('light'); drawPreview(); }, 380);
    });
    frameEl.addEventListener('pointermove', e => {
      if (holdOrigin && Math.hypot(e.clientX - holdOrigin.x, e.clientY - holdOrigin.y) > 8) clearTimeout(holdT);
    });
    frameEl.addEventListener('pointerup', stopHold);
    frameEl.addEventListener('pointercancel', stopHold);

    // Initialize media preview
    if (mediaKind === 'video' && videoBlobUrl) {
      vidEl.src = videoBlobUrl;
      vidEl.style.filter = filterToCss(filter);
      vidEl.onloadedmetadata = () => {
        videoDuration = Math.min(15, vidEl.duration || 5);
        syncVideoPlayback();
      };
      if (vidEl.readyState >= 1) syncVideoPlayback();
    } else {
      drawPreview();
    }
    renderTextStickers();
    syncStoryMusicChip();
    renderPostBottomBar();

    // Navigation & Share Actions
    $('#se-cancel', el).addEventListener('click', () => { stopAllMusic(); destroyFullEditor(); cancelStudio(); });
    $('#se-post-next', el)?.addEventListener('click', () => { haptic('light'); openPostDetailsScreen(); });
    $('#se-to-post', el)?.addEventListener('click', () => {
      haptic('light');
      dest = 'post';
      if (aspect === '9:16') aspect = '3:4';
      openPostDetailsScreen();
    });

    const publishStory = async (closeFriendsOnly, btn) => {
      if (sharingBusy) return;
      sharingBusy = true;
      const origHtml = btn.innerHTML;
      const otherBtn = closeFriendsOnly ? $('#se-share-story', el) : $('#se-share-cf', el);
      btn.disabled = true;
      if (otherBtn) otherBtn.disabled = true;
      btn.innerHTML = '<span>Sharing…</span>';
      stopAllMusic();
      stopBounceLoop();
      try {
        let blob = null, finalVideo = null;
        if (mediaKind === 'video') {
          vidEl.pause();
          const poster = renderVideoPoster(vidEl, 720, filter, '9:16');
          blob = await compressCanvas(poster, { maxBytes: 110 * 1024, initialQuality: 0.84 });
          btn.innerHTML = boomerangOn ? '<span>Bouncing…</span>' : '<span>Compressing…</span>';
          finalVideo = boomerangOn
            ? await renderBoomerangVideo(videoFile, { aspect: '9:16', maxSize: 640 })
            : await compressVideo(videoFile, { maxSize: 720, maxDuration: 15, maxBytes: 3.5 * 1024 * 1024, videoBitsPerSecond: 1_800_000, aspect: '9:16' });
        } else {
          const cv = renderFrame(source, 1080, filter, crop, edits, '9:16');
          if (storyTexts.length) drawStoryTextsToCanvas(cv, storyTexts);
          rememberLatestPhotoFromCanvas(cv);
          blob = await compressCanvas(cv, { maxBytes: 145 * 1024, initialQuality: 0.84 });
        }
        await api.createStory({
          blob,
          videoFile: mediaKind === 'video' ? finalVideo : null,
          durationSec: mediaKind === 'video' ? (boomerangOn ? 4 : videoDuration) : null,
          caption: '', // Stories use direct on-photo text stickers, zero bottom caption box!
          filter,
          music: pickedMusic,
          closeFriendsOnly: !!closeFriendsOnly,
        });
        haptic('success');
        toast(closeFriendsOnly ? 'Shared to Close Friends!' : 'Story shared for 24h!');
        sharingBusy = false;
        destroyFullEditor();
        resetEditor({ goBack: false });
        refreshTab(0);
        clearNavStackImmediate();
        selectTab(0, { animate: true, syncUrl: true });
      } catch (err) {
        sharingBusy = false;
        toast(err.message || 'Could not share story.');
        btn.disabled = false;
        if (otherBtn) otherBtn.disabled = false;
        btn.innerHTML = origHtml;
      }
    };
    $('#se-share-story', el)?.addEventListener('click', e => publishStory(false, e.currentTarget));
    $('#se-share-cf', el)?.addEventListener('click', e => publishStory(true, e.currentTarget));

    if (startText && isStory) setTimeout(() => openTextComposer(null), 120);
  };

  const resetEditor = ({ goBack = false } = {}) => {
    destroyFullEditor();
    stopAllMusic();
    if (videoBlobUrl) { try { URL.revokeObjectURL(videoBlobUrl); } catch {} videoBlobUrl = ''; }
    mediaKind = null;
    slides = [];
    source = null;
    videoFile = null;
    videoDuration = 0;
    boomerangOn = false;
    filter = 'normal';
    edits = defaultEdits();
    tags = [];
    pickedMusic = null;
    storyTexts = [];
    dest = 'post';
    aspect = '3:4';
    Object.assign(crop, { zoom: 1, x: 0.5, y: 0.5 });
    q('#pe-step2').hidden = true;
    q('#upload-bar').hidden = true;
    q('#caption').value = '';
    q('#location').value = '';
    renderMusicSlot();
    renderTagMeta();
    t.setTopAction(null);
    t.setTopLeftAction(null);
    t.setTitle('Share');
    if (goBack) {
      const targetTab = (returnTabIdx >= 0 && returnTabIdx !== 2 && returnTabIdx <= 4) ? returnTabIdx : 0;
      clearNavStackImmediate();
      selectTab(targetTab, { animate: true, syncUrl: true });
    }
  };

  const cancelStudio = () => { haptic('light'); resetEditor({ goBack: true }); };

  let pendingGalleryDest = null;

  const openNativeOrWebLibrary = async ({ allowMulti = true, targetDest = null } = {}) => {
    pendingGalleryDest = targetDest;
    if (hasNativeCap('photokit') && typeof window.__rgOpenHeadlessPhotoKit === 'function') {
      const pkRes = await window.__rgOpenHeadlessPhotoKit({ allowMulti });
      if (pkRes) {
        if (pkRes.kind === 'camera') {
          launchCameraOverlay(returnTabIdx, { defaultDest: targetDest || 'post', defaultAspect: targetDest === 'story' ? '9:16' : '3:4' });
        } else if (pkRes.kind === 'files' && pkRes.files?.length) {
          if (targetDest) dest = targetDest;
          await handlePickedFiles(pkRes.files, { keepDest: !!targetDest });
        }
        pendingGalleryDest = null;
        return;
      }
    }
    const nativeRes = await openNativeGalleryPicker({ allowMulti });
    if (nativeRes) {
      if (nativeRes.kind === 'camera') {
        launchCameraOverlay(returnTabIdx, { defaultDest: targetDest || 'post', defaultAspect: targetDest === 'story' ? '9:16' : '3:4' });
      } else if (nativeRes.kind === 'files' && nativeRes.files?.length) {
        if (targetDest) dest = targetDest;
        await handlePickedFiles(nativeRes.files, { keepDest: !!targetDest });
      }
      pendingGalleryDest = null;
      return;
    }
    fileInput.click();
  };

  const launchCameraOverlay = (fromTab = activeTabIdx, { defaultDest = 'story', defaultAspect = null } = {}) => {
    stopAllMusic();
    if (fromTab !== 2) returnTabIdx = fromTab;
    const initDest = defaultDest === 'post' ? 'post' : 'story';
    openRetrogramCamera({
      allowVideo: true,
      defaultDest: initDest,
      defaultAspect: defaultAspect || (initDest === 'post' ? '3:4' : '9:16'),
      fallbackThumbUrl: latestUserPhotoUrl,
      onCapture: async ({ file, filter: camFlt, aspect: camAspect, dest: camDest, boomerang, openText }) => {
        dest = camDest || initDest;
        aspect = dest === 'story' ? '9:16' : (camAspect || '3:4');
        boomerangOn = !!boomerang;
        await handlePickedFiles([file], { keepAspect: true, keepDest: true, initialFilter: camFlt, startText: !!openText, keepBoomerang: true });
      },
      onLibrary: chosenDest => {
        const d = chosenDest || initDest;
        openNativeOrWebLibrary({ allowMulti: d !== 'story', targetDest: d });
      },
      onCancel: () => {
        if (!mediaKind && activeTabIdx === 2) {
          const targetTab = (returnTabIdx >= 0 && returnTabIdx !== 2 && returnTabIdx <= 4) ? returnTabIdx : 0;
          selectTab(targetTab, { animate: false, syncUrl: true });
        }
      },
      onSystemFallback: () => camInput.click(),
    });
  };

  t.onActivate = () => {
    if (!mediaKind && !document.querySelector('.rg-cam') && !fullEditorEl) {
      launchCameraOverlay(0, { defaultDest: 'story' });
    }
  };

  newStudioCtrl = {
    openCamera: launchCameraOverlay,
    openLibrary: (fromTab = activeTabIdx, opts = {}) => {
      if (fromTab !== 2) returnTabIdx = fromTab;
      openNativeOrWebLibrary(opts);
    },
    loadPickedFiles: async (files, { targetDest = 'post' } = {}) => {
      dest = targetDest;
      await handlePickedFiles(files, { keepDest: true });
    },
    hasMedia: () => !!mediaKind,
  };

  const renderMusicSlot = () => {
    const slot = q('#post-music-slot');
    if (!slot) return;
    if (!pickedMusic) {
      slot.innerHTML = `<button type="button" class="pe-row-btn inner" id="add-post-music">
        <span class="pe-row-ico">${musicIconSvg}</span>
        <span class="pe-row-lbl">Add Music</span>
        <span class="pe-row-chev">›</span>
      </button>`;
      $('#add-post-music', slot).addEventListener('click', () => {
        openMusicPickerModal(tr => { pickedMusic = tr; renderMusicSlot(); });
      });
    } else {
      slot.innerHTML = `<div class="music-picked">
        <img src="${esc(pickedMusic.artworkUrl || DEFAULT_AVATAR)}" width="34" height="34" style="border-radius:5px;object-fit:cover;flex:none" alt="">
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>♪ ${esc(pickedMusic.track)}</b> — ${esc(pickedMusic.artist)}</span>
        <button type="button" class="link-btn" id="rm-post-music" style="color:var(--like)">Remove</button>
      </div>`;
      $('#rm-post-music', slot).addEventListener('click', () => { pickedMusic = null; renderMusicSlot(); });
    }
  };
  renderMusicSlot();

  const renderTagMeta = () => {
    const m = q('#pe-tag-meta');
    if (m) m.textContent = tags.length ? plural(tags.length, 'person') : '';
  };

  const openTagPeopleModal = () => {
    if (mediaKind !== 'image' || !source) return;
    saveCurrentSlide();
    const cv = renderFrame(source, 600, filter, crop, edits, activeAspect());
    const dataUrl = cv.toDataURL('image/jpeg', 0.85);
    const card = openModalCard(`
      <h3>Tag People</h3>
      <p class="modal-sub">Tap anywhere on your photo to tag a friend.</p>
      <div class="tag-editor-wrap" id="pe-tag-wrap" style="aspect-ratio:${cv.width} / ${cv.height}">
        <img src="${dataUrl}" alt="">
        <div class="tag-layer" id="pe-modal-tags"></div>
      </div>
      <div class="row" style="padding:4px 0 0">
        <button type="button" class="btn primary wide" id="pe-tag-done">Done</button>
      </div>`);
    const layer = $('#pe-modal-tags', card);
    const paintTags = () => {
      layer.innerHTML = tags.map((tg, i) => `
        <span class="tag-pin" style="left:${(tg.x * 100).toFixed(1)}%;top:${(tg.y * 100).toFixed(1)}%;pointer-events:auto">
          @${esc(tg.user.username)}<button type="button" class="tag-x" data-rm-tag="${i}">×</button>
        </span>`).join('');
      renderTagMeta();
    };
    paintTags();
    $('#pe-tag-wrap', card).addEventListener('click', e => {
      const rm = e.target.closest('[data-rm-tag]');
      if (rm) { e.stopPropagation(); tags.splice(+rm.dataset.rmTag, 1); paintTags(); return; }
      const rect = e.currentTarget.getBoundingClientRect();
      const x = Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width));
      const y = Math.max(0.08, Math.min(0.88, (e.clientY - rect.top) / rect.height));
      openPickUserModal('Tag someone at this spot', u => {
        tags = tags.filter(tg => tg.user.id !== u.id);
        tags.push({ user: u, x, y });
        renderTagMeta();
        openTagPeopleModal();
      });
    });
    $('#pe-tag-done', card).addEventListener('click', closeModal);
  };
  q('#pe-tag-row').addEventListener('click', openTagPeopleModal);
  q('#pe-summary-thumb').addEventListener('click', () => openFullScreenEditor());

  // New Post Carousel Strip Interactions (+ Gallery, + Camera, tap thumb to edit, × to remove)
  q('#pe-media-strip').addEventListener('click', e => {
    if (e.target.closest('#pe-add-gal')) { haptic('light'); addMoreFromGallery(); return; }
    if (e.target.closest('#pe-add-cam')) { haptic('light'); addMoreFromCamera(); return; }
    const rm = e.target.closest('[data-psrm]');
    if (rm) {
      e.stopPropagation();
      haptic('light');
      const idx = +rm.dataset.psrm;
      slides.splice(idx, 1);
      if (activeSlide >= slides.length) activeSlide = slides.length - 1;
      loadSlideIntoState(activeSlide);
      openPostDetailsScreen();
      return;
    }
    const th = e.target.closest('[data-psidx]');
    if (th) {
      haptic('light');
      loadSlideIntoState(+th.dataset.psidx);
      openFullScreenEditor();
    }
  });

  attachAutocomplete(q('#caption'), q('#cap-ac'));

  const handlePickedFiles = async (fileList, { keepAspect = false, keepDest = false, initialFilter = null, startText = false, keepBoomerang = false } = {}) => {
    const files = [...(fileList || [])].filter(Boolean);
    if (!files.length) return;
    const first = files[0];
    filter = (initialFilter && FILTERS[initialFilter]) ? initialFilter : 'normal';
    edits = defaultEdits();
    tags = [];
    storyTexts = [];
    if (!keepBoomerang) boomerangOn = false;
    if (!keepDest) { dest = pendingGalleryDest || 'post'; pendingGalleryDest = null; }
    if (!keepAspect) aspect = dest === 'story' ? '9:16' : '3:4';

    if (first.type.startsWith('video/')) {
      if (first.size > 15 * 1024 * 1024) return toast('Video must be under 15 MB.');
      if (videoBlobUrl) { try { URL.revokeObjectURL(videoBlobUrl); } catch {} }
      mediaKind = 'video';
      slides = [];
      videoFile = first;
      videoBlobUrl = URL.createObjectURL(first);
      openFullScreenEditor({ startText });
      return;
    }

    const imgFiles = files.filter(f => !f.type.startsWith('video/')).slice(0, 10);
    const loaded = [];
    for (const f of imgFiles) {
      try {
        const im = await loadImage(f);
        const sqCv = renderSquare(im, 140, loaded.length === 0 ? filter : 'normal', { zoom: 1, x: 0.5, y: 0.5 });
        const thumbUrl = sqCv.toDataURL('image/jpeg', 0.78);
        if (loaded.length === 0) rememberLatestPhotoFromCanvas(sqCv);
        loaded.push({ source: im, filter: loaded.length === 0 ? filter : 'normal', edits: defaultEdits(), crop: { zoom: 1, x: 0.5, y: 0.5 }, thumbUrl });
      } catch (e) { toast(e.message); }
    }
    if (!loaded.length) return;
    mediaKind = 'image';
    videoFile = null;
    slides = loaded;
    loadSlideIntoState(0);
    openFullScreenEditor({ startText });
  };
  fileInput.addEventListener('change', () => { handlePickedFiles(fileInput.files); fileInput.value = ''; });
  camInput.addEventListener('change', () => { handlePickedFiles(camInput.files); camInput.value = ''; });
  addSlideInput.addEventListener('change', async () => {
    const files = [...(addSlideInput.files || [])];
    addSlideInput.value = '';
    if (await appendCarouselImages(files)) refreshAfterCarouselChange();
  });

  // Location helpers on New Post screen
  const renderLocChips = (nearby = []) => {
    const recents = getRecentLocations();
    const seen = new Set();
    const all = [...nearby, ...recents].filter(p => {
      const k = p.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k); return true;
    }).slice(0, 6);
    const bar = q('#loc-quick');
    if (bar) bar.innerHTML = all.map(loc => `<button type="button" data-loc="${esc(loc)}">${esc(loc)}</button>`).join('');
  };
  renderLocChips(cachedNearbyPlaces || []);
  if (!cachedNearbyPlaces) {
    detectUserLocations({ askGps: false }).then(places => { if (t.isAlive() && places.length) renderLocChips(places); }).catch(() => {});
  }
  q('#loc-detect').addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Locating…';
    const places = await detectUserLocations({ askGps: true });
    if (!t.isAlive()) return;
    btn.disabled = false; btn.textContent = 'Current';
    renderLocChips(places);
    if (places.length) { q('#location').value = places[0]; haptic('light'); toast(`Location set to ${places[0]}`); }
    else toast('Couldn’t detect location — type any place name.');
  });
  q('#loc-quick').addEventListener('click', e => {
    const b = e.target.closest('[data-loc]');
    if (b) { q('#location').value = b.dataset.loc; q('#loc-ac').innerHTML = ''; haptic('light'); }
  });
  let locTimer = 0;
  const locInp = q('#location'), locAc = q('#loc-ac');
  locInp.addEventListener('input', () => {
    clearTimeout(locTimer);
    const term = locInp.value.trim();
    if (term.length < 2) { locAc.innerHTML = ''; return; }
    locTimer = setTimeout(async () => {
      try {
        const hits = await searchRealPlaces(term);
        if (locInp.value.trim() !== term) return;
        locAc.innerHTML = hits.length
          ? `<div class="ac-box">${hits.map(h => `<button type="button" class="ac-item" data-pick-loc="${esc(h.label)}"><b>${esc(h.label)}</b><small>${esc(h.sub)}</small></button>`).join('')}</div>`
          : '';
      } catch { locAc.innerHTML = ''; }
    }, 280);
  });
  locAc.addEventListener('click', e => {
    const b = e.target.closest('[data-pick-loc]');
    if (!b) return;
    locInp.value = b.dataset.pickLoc; locAc.innerHTML = ''; haptic('light');
  });
  locInp.addEventListener('blur', () => setTimeout(() => { locAc.innerHTML = ''; }, 180));

  // Publish Feed Post
  q('#share').addEventListener('click', async e => {
    if (sharingBusy || !mediaKind) return;
    sharingBusy = true;
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Optimizing…';
    q('#upload-bar').hidden = false;
    const chosenAr = activeAspect();
    try {
      let blob = null, thumbBlob = null, mediaBlobs = null, finalVideo = null;
      if (mediaKind === 'video') {
        const vTmp = document.createElement('video');
        vTmp.muted = true; vTmp.playsInline = true; vTmp.src = videoBlobUrl;
        await new Promise(r => { vTmp.onloadeddata = r; setTimeout(r, 1500); });
        const poster = renderVideoPoster(vTmp, 720, filter, chosenAr);
        [blob, thumbBlob] = await Promise.all([
          compressCanvas(poster, { maxBytes: 110 * 1024, initialQuality: 0.84 }),
          compressCanvas(makeThumbCanvas(poster, 320), { maxBytes: 28 * 1024, initialQuality: 0.80 }),
        ]);
        btn.textContent = boomerangOn ? 'Creating Boomerang…' : 'Compressing video…';
        finalVideo = boomerangOn
          ? await renderBoomerangVideo(videoFile, { aspect: chosenAr, maxSize: 640 })
          : await compressVideo(videoFile, {
              maxSize: 720, maxDuration: 15, maxBytes: 3.5 * 1024 * 1024, videoBitsPerSecond: 1_800_000, aspect: chosenAr,
              onProgress: pct => { btn.textContent = `Compressing… ${Math.round(pct * 100)}%`; },
            });
        btn.textContent = 'Uploading…';
      } else {
        saveCurrentSlide();
        if (slides.length > 1) {
          mediaBlobs = [];
          for (let idx = 0; idx < slides.length; idx++) {
            const sl = slides[idx];
            const cv = renderFrame(sl.source, 1080, sl.filter, sl.crop, sl.edits, chosenAr);
            const b = await compressCanvas(cv, { maxBytes: 155 * 1024, initialQuality: 0.84 });
            if (idx === 0) {
              rememberLatestPhotoFromCanvas(cv);
              thumbBlob = await compressCanvas(makeThumbCanvas(cv, 320), { maxBytes: 28 * 1024, initialQuality: 0.80 });
            }
            mediaBlobs.push({ blob: b, filter: sl.filter });
          }
          blob = mediaBlobs[0].blob;
        } else {
          const cv = renderFrame(source, 1080, filter, crop, edits, chosenAr);
          rememberLatestPhotoFromCanvas(cv);
          [blob, thumbBlob] = await Promise.all([
            compressCanvas(cv, { maxBytes: 155 * 1024, initialQuality: 0.84 }),
            compressCanvas(makeThumbCanvas(cv, 320), { maxBytes: 28 * 1024, initialQuality: 0.80 }),
          ]);
        }
        btn.textContent = 'Sharing…';
      }

      const locVal = q('#location').value.trim();
      const id = await api.createPost({
        blob, thumbBlob, mediaBlobs,
        videoFile: mediaKind === 'video' ? finalVideo : null,
        durationSec: mediaKind === 'video' ? (boomerangOn ? 4 : videoDuration) : null,
        caption: q('#caption').value.trim(),
        location: locVal, filter,
        tags: mediaKind === 'image' ? tags : [],
        music: pickedMusic,
      });
      if (locVal) saveRecentLocation(locVal);
      sharingBusy = false;
      haptic('success');
      toast('Shared!');
      resetEditor({ goBack: false });
      refreshTab(0);
      refreshTab(4);
      go(`/p/${id}`);
    } catch (err) {
      sharingBusy = false;
      toast(err.message);
      q('#upload-bar').hidden = true;
      btn.disabled = false;
      btn.textContent = 'Share Post';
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
    <div class="card form" id="notif-card">
      <h2 class="page-title" style="margin:-16px -14px 4px">Notifications</h2>
      <label class="toggle-row">
        <span><b>Live In-App Banners</b><small>Drop-down alert banners & haptic ping while Retrogram is open</small></span>
        <input type="checkbox" class="ios-switch" id="inapp-toggle" ${inAppBannersEnabled() ? 'checked' : ''}>
      </label>
      <div style="display:flex;gap:8px">
        <button type="button" class="btn sm" id="preview-banner">Preview Banner</button>
      </div>
      <div id="webpush-slot"></div>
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
      ${getNativeManifest() ? `
        <div class="muted" style="font-size:12px;text-align:center;margin-bottom:6px">
          Retrogram Web <b>${esc(APP_VERSION)}</b> · iOS Engine <b>v${esc(getNativeManifest().version)}</b>
        </div>
        <button type="button" class="btn wide" id="native-ota-reload">Reload Latest Web Update</button>
      ` : ''}
      <button class="btn wide" id="open-legal">Terms & Privacy</button>
      <button class="btn wide" id="logout">Log out</button>
      ${DEMO ? '<button class="btn wide danger" id="reset-demo">Reset demo data</button>' : ''}
    </div>`)) return;

  $('#native-ota-reload')?.addEventListener('click', () => {
    haptic('light');
    toast('Checking for latest update…');
    nativeReloadApp({ clearCache: true });
  });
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
      refreshTab(4);
      commitPopAnimated({ syncHistory: true });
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

  // Notifications controls (Live In-App Banners + Free iOS Home Screen Web Push!)
  $('#inapp-toggle')?.addEventListener('change', e => {
    setInAppBannersEnabled(e.target.checked);
    haptic('light');
    toast(e.target.checked ? 'Live banners enabled' : 'Live banners paused');
  });
  $('#preview-banner')?.addEventListener('click', () => {
    showPushBanner({
      title: 'Retrogram',
      body: `@${me.username}: Live notifications are working! Tap to open Direct.`,
      avatarUrl: me.avatar_url,
      url: '/direct',
    });
  });

  const wpSlot = $('#webpush-slot');
  if (wpSlot) {
    const env = getPushEnv();
    if (env === 'native-ipa') {
      const pwaUrl = `${location.origin}${location.pathname}`;
      wpSlot.innerHTML = `
        <div class="push-note-box">
          <b>Free Lock-Screen Push Notifications:</b> Apple blocks background push on free sideloaded IPAs. For $0 lock-screen pings, open <b>retrogramapp.github.io</b> in Safari → <b>Share → Add to Home Screen</b> and turn on Push there!
        </div>
        <button type="button" class="btn sm" id="copy-pwa-url" style="align-self:flex-start;margin-top:4px">Copy Home Screen Link</button>`;
      $('#copy-pwa-url', wpSlot)?.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(pwaUrl); toast('Link copied! Paste in Safari.'); }
        catch { toast(pwaUrl); }
      });
    } else if (env === 'ios-browser') {
      wpSlot.innerHTML = `
        <div class="push-note-box">
          <b>Enable iPhone Lock-Screen Push (Free):</b> Tap <b>Share → Add to Home Screen</b> in Safari, then open Retrogram from your Home Screen icon to turn on lock-screen push notifications.
        </div>`;
    } else if (env === 'supported') {
      const drawWp = async () => {
        const sub = await getCurrentPushSub();
        const on = !!sub && Notification.permission === 'granted';
        wpSlot.innerHTML = `
          <label class="toggle-row" style="border-top:1px solid var(--line-soft);padding-top:10px">
            <span><b>Lock-Screen Push Notifications</b><small>${on ? 'Active on this device (DMs, likes, comments & requests)' : 'Free push alerts even when Retrogram is closed'}</small></span>
            <input type="checkbox" class="ios-switch" id="webpush-toggle" ${on ? 'checked' : ''}>
          </label>
          ${on ? '<button type="button" class="btn sm primary" id="test-webpush" style="align-self:flex-start">Send Test Push</button>' : ''}`;
        $('#webpush-toggle', wpSlot)?.addEventListener('change', async ev => {
          const cb = ev.target;
          cb.disabled = true;
          try {
            if (cb.checked) {
              await enableWebPush();
              haptic('success');
              toast('Lock-screen push enabled!');
            } else {
              await disableWebPush();
              haptic('light');
              toast('Push disabled on this device');
            }
          } catch (err) {
            cb.checked = !cb.checked;
            toast(err.message);
          }
          drawWp();
        });
        $('#test-webpush', wpSlot)?.addEventListener('click', async ev => {
          const btn = ev.currentTarget;
          btn.disabled = true; btn.textContent = 'Sending…';
          try {
            const res = await api.sendTestPush();
            haptic('success');
            toast(res.sent ? 'Test push sent!' : 'Subscribed — try again in a second');
          } catch (err) { toast(err.message); }
          btn.disabled = false; btn.textContent = 'Send Test Push';
        });
      };
      drawWp();
    }
  }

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
      const email = $('#email').value.trim();
      try {
        sessionStorage.setItem('rg-just-authed', '1');
        sessionStorage.setItem('rg-auth-email', email.toLowerCase());
      } catch {}
      await api.signIn({ email, password: $('#password').value });
      if (api.currentUser() && shouldOfferAvatarSetup(api.currentUser())) go('/setup-avatar');
      else if (location.hash !== '#/') go('/');
    } catch (err) {
      try { sessionStorage.removeItem('rg-just-authed'); } catch {}
      $('#err').textContent = err.message;
      btn.disabled = false;
    }
  });
}

async function viewOnboardingAvatar(t) {
  const me = api.currentUser();
  if (!me) return go('/login');
  let avatarBlob = null;
  const camSvg = '<svg class="auth-avatar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-2.5h6L17 8h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z"/><circle cx="12" cy="13.5" r="3.5"/></svg>';
  paint(t, authShell(`
    <div class="setup-av-card">
      <button type="button" class="setup-av-ring" id="setup-av-btn" aria-label="Choose profile photo">
        <span id="setup-av-inner">${camSvg}</span>
        <span class="auth-avatar-plus">+</span>
      </button>
      <input type="file" id="setup-av-file" accept="image/*" hidden>
      <h2>Add a Profile Photo</h2>
      <p>Choose a photo so friends recognize you on ${esc(APP_NAME)}.</p>
      <div class="setup-av-acts">
        <button type="button" class="btn primary auth-btn" id="setup-av-primary" style="margin-top:0">Choose Photo</button>
        <button type="button" class="btn wide" id="setup-av-change" hidden>Choose Different Photo</button>
        <button type="button" class="btn wide" id="setup-av-skip">Skip for Now</button>
      </div>
      <p class="err" id="err"></p>
    </div>`));

  const fileInp = $('#setup-av-file');
  const ring = $('#setup-av-btn');
  const inner = $('#setup-av-inner');
  const primaryBtn = $('#setup-av-primary');
  const changeBtn = $('#setup-av-change');
  const skipBtn = $('#setup-av-skip');

  const pickPhoto = () => fileInp.click();
  ring.addEventListener('click', pickPhoto);
  changeBtn.addEventListener('click', pickPhoto);

  // If the user already picked a profile photo during Sign Up before confirming email, pre-fill it cleanly!
  const authEmail = (() => { try { return sessionStorage.getItem('rg-auth-email') || ''; } catch { return ''; } })();
  const pendingKey = authEmail ? `rg-pending-avatar:${authEmail}` : '';
  const pendingData = pendingKey ? (() => { try { return localStorage.getItem(pendingKey); } catch { return null; } })() : null;
  if (pendingData) {
    try {
      avatarBlob = dataUrlToBlob(pendingData);
      ring.classList.add('has-pic');
      inner.innerHTML = `<img src="${pendingData}" alt="Profile preview">`;
      primaryBtn.textContent = 'Save & Continue';
      changeBtn.hidden = false;
    } catch {}
  }

  fileInp.addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    openAvatarCropper(f, (blob, previewUrl) => {
      avatarBlob = blob;
      ring.classList.add('has-pic');
      inner.innerHTML = `<img src="${previewUrl}" alt="Profile preview">`;
      primaryBtn.textContent = 'Save & Continue';
      changeBtn.hidden = false;
    });
  });

  primaryBtn.addEventListener('click', async () => {
    if (!avatarBlob) return pickPhoto();
    primaryBtn.disabled = true;
    primaryBtn.textContent = 'Saving…';
    $('#err').textContent = '';
    try {
      await api.updateProfile({
        fullName: me.full_name, bio: me.bio, website: me.website, avatarBlob,
      });
      try {
        localStorage.setItem(avatarSkipKey(me.id), '1');
        if (pendingKey) localStorage.removeItem(pendingKey);
        sessionStorage.removeItem('rg-just-authed');
        sessionStorage.removeItem('rg-auth-email');
      } catch {}
      haptic('success');
      toast('Profile photo saved!');
      go('/');
    } catch (err) {
      $('#err').textContent = err.message;
      primaryBtn.disabled = false;
      primaryBtn.textContent = 'Save & Continue';
    }
  });

  skipBtn.addEventListener('click', () => {
    try { localStorage.setItem(avatarSkipKey(me.id), '1'); sessionStorage.removeItem('rg-just-authed'); } catch {}
    go('/');
  });
}

async function viewSignup(t) {
  let signupAvatarBlob = null;
  const camSvg = '<svg class="auth-avatar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-2.5h6L17 8h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z"/><circle cx="12" cy="13.5" r="3.5"/></svg>';
  paint(t, authShell(`
    <form id="signup" class="auth-form">
      <div class="auth-avatar-pick">
        <button type="button" class="auth-avatar-ring" id="su-av-btn" aria-label="Add profile photo (optional)">
          <span id="su-av-inner">${camSvg}</span>
          <span class="auth-avatar-plus">+</span>
        </button>
        <input type="file" id="su-av-file" accept="image/*" hidden>
        <div class="auth-avatar-lbl" id="su-av-lbl">Add profile photo (optional)</div>
      </div>
      <div class="auth-fields">
        <input id="email" type="email" placeholder="Email" autocomplete="email" required>
        <input id="full-name" placeholder="Name" maxlength="60" autocomplete="name">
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

  const suRing = $('#su-av-btn'), suInner = $('#su-av-inner'), suFile = $('#su-av-file'), suLbl = $('#su-av-lbl');
  suRing.addEventListener('click', () => suFile.click());
  suFile.addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    openAvatarCropper(f, (blob, previewUrl) => {
      signupAvatarBlob = blob;
      suRing.classList.add('has-pic');
      suInner.innerHTML = `<img src="${previewUrl}" alt="Profile preview">`;
      suLbl.innerHTML = 'Profile photo ready <button type="button" class="auth-avatar-rm" id="su-av-rm">Remove</button>';
      $('#su-av-rm')?.addEventListener('click', () => {
        signupAvatarBlob = null;
        suRing.classList.remove('has-pic');
        suInner.innerHTML = camSvg;
        suLbl.textContent = 'Add profile photo (optional)';
      });
    });
  });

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
      const fullName = $('#full-name').value.trim();
      try { sessionStorage.setItem('rg-just-authed', '1'); } catch {}
      const res = await api.signUp({ email, password: $('#password').value, username, fullName });
      if (res.needsConfirm) {
        if (signupAvatarBlob) {
          try {
            const reader = new FileReader();
            const dataUrl = await new Promise(r => { reader.onload = () => r(reader.result); reader.readAsDataURL(signupAvatarBlob); });
            if (typeof dataUrl === 'string' && dataUrl.length < 350000) {
              localStorage.setItem(`rg-pending-avatar:${email.toLowerCase()}`, dataUrl);
            }
          } catch {}
        }
        try { sessionStorage.removeItem('rg-just-authed'); } catch {}
        paint(t, authShell(`<div class="auth-form"><p class="confirm">
          Almost done! We sent a link to <b>${esc(email)}</b>. Click it to confirm your account, then log in.</p>
          <a class="btn primary auth-btn" href="#/login">Back to log in</a></div>`));
      } else {
        const me = api.currentUser();
        if (me && signupAvatarBlob) {
          try {
            await api.updateProfile({ fullName, avatarBlob: signupAvatarBlob });
            localStorage.setItem(avatarSkipKey(me.id), '1');
          } catch {}
        }
        if (api.currentUser() && shouldOfferAvatarSetup(api.currentUser())) go('/setup-avatar');
        else if (location.hash !== '#/') go('/');
      }
    } catch (ex) {
      try { sessionStorage.removeItem('rg-just-authed'); } catch {}
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}

// ---------------------------------------------------------------
// Boot
// ---------------------------------------------------------------
(async function start() {
  if (document.documentElement.classList.contains('rg-landing')) return;
  applyTheme();
  document.title = TAGLINE ? `${APP_NAME}: ${TAGLINE}` : APP_NAME;
  const verEl = $('#ver-tag');
  if (verEl) verEl.textContent = APP_VERSION;
  // OTA-Editable Retrogram Leather & Polaroid Gallery powered by Real Native iOS PhotoKit (v3.0+ IPA)!
  const b64ToFileLocal = (b64, mime, name) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name, { type: mime });
  };

  const buildGallerySkeletons = (count = 11) =>
    Array.from({ length: count }, () => '<div class="gal-tile skel-tile" aria-hidden="true"><div class="gal-skel-photo"></div></div>').join('');

  const openFullGallerySheet = (innerHtml, { onClose = null } = {}) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'gal-sheet-backdrop';
    backdrop.innerHTML = `<div class="gal-sheet" role="dialog" aria-modal="true">${innerHtml}</div>`;
    document.body.appendChild(backdrop);
    const sheet = $('.gal-sheet', backdrop);
    requestAnimationFrame(() => backdrop.classList.add('open'));
    let closed = false;
    const closeSheet = (notify = true) => {
      if (closed) return;
      closed = true;
      backdrop.classList.remove('open');
      setTimeout(() => backdrop.remove(), 260);
      if (notify && onClose) onClose();
    };
    backdrop.addEventListener('click', ev => {
      if (ev.target === backdrop) closeSheet(true);
    });
    return { backdrop, sheet, close: closeSheet };
  };

  const openHeadlessPhotoKitGallery = ({ allowMulti = true } = {}) => new Promise(resolve => {
    let settled = false;
    const settle = (res, closeFn) => {
      if (settled) return;
      settled = true;
      closeFn?.(false);
      resolve(res);
    };

    let albums = [{ id: 'recents', title: 'Recents', count: 0, coverDataUrl: '' }];
    let activeAlbum = albums[0];
    let items = [];
    let hasMore = false;
    let loading = true;
    let albumsOpen = false;
    let multiMode = false;
    let selectedIds = [];
    let denied = false;

    const fmtDur = sec => {
      const s = Math.max(1, Math.round(sec || 0));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };

    const { sheet, close: closeSheet } = openFullGallerySheet(`
      <div class="gal-sheet-handle"><span></span></div>
      <div class="gal-leather-bar">
        <button type="button" class="gal-bar-btn" id="pk-cancel">Cancel</button>
        <button type="button" class="gal-bar-btn gal-album-pill" id="pk-album-btn">Recents ▾</button>
        ${allowMulti ? '<button type="button" class="gal-bar-btn" id="pk-right-btn">Select</button>' : '<span style="width:58px"></span>'}
      </div>
      <div class="gal-album-menu" id="pk-album-menu" hidden></div>
      <div class="gal-sheet-scroll" id="pk-scroll">
        <div class="gal-grid" id="pk-grid">
          <button type="button" class="gal-tile cam-tile" id="pk-cam-tile">${ICON.camera}<span>Camera</span></button>
          ${buildGallerySkeletons(14)}
        </div>
        <div class="gal-more-wrap" id="pk-more-wrap" hidden><button type="button" class="btn wide" id="pk-more-btn">Load More Photos</button></div>
      </div>`, { onClose: () => { if (!settled) { settled = true; resolve({ kind: 'cancel' }); } } });

    const done = res => settle(res, closeSheet);
    const albumBtn = $('#pk-album-btn', sheet);
    const rightBtn = $('#pk-right-btn', sheet);
    const albumMenu = $('#pk-album-menu', sheet);
    const gridEl = $('#pk-grid', sheet);
    const moreWrap = $('#pk-more-wrap', sheet);
    const moreBtn = $('#pk-more-btn', sheet);

    const syncRightBtn = () => {
      if (!rightBtn) return;
      if (!multiMode) rightBtn.textContent = 'Select';
      else rightBtn.textContent = selectedIds.length ? `Next (${selectedIds.length})` : 'Done';
    };

    const renderGrid = () => {
      if (denied) {
        gridEl.innerHTML = `
          <button type="button" class="gal-tile cam-tile" id="pk-cam-tile">${ICON.camera}<span>Camera</span></button>
          <div class="gal-denied-box">
            <b>Photos Access Needed</b>
            <small class="muted">Allow Photos in iPhone Settings to browse Recents &amp; Albums.</small>
            <button type="button" class="btn sm primary" id="pk-settings">Open Settings</button>
          </div>`;
        moreWrap.hidden = true;
        return;
      }
      gridEl.innerHTML = `
        <button type="button" class="gal-tile cam-tile" id="pk-cam-tile">${ICON.camera}<span>Camera</span></button>
        ${items.map(it => {
          const selIdx = selectedIds.indexOf(it.id);
          const showBadge = multiMode && it.kind === 'image';
          return `<button type="button" class="gal-tile ${selIdx >= 0 ? 'selected' : ''}" data-pk-id="${esc(it.id)}" data-pk-kind="${esc(it.kind)}">
            <img src="${it.thumbDataUrl}" alt="" loading="lazy">
            ${it.kind === 'video' ? `<span class="gal-dur">${fmtDur(it.duration)}</span>` : ''}
            ${showBadge ? `<span class="gal-sel-badge ${selIdx >= 0 ? 'on' : ''}">${selIdx >= 0 ? selIdx + 1 : ''}</span>` : ''}
          </button>`;
        }).join('')}`;
      moreWrap.hidden = !hasMore;
    };

    const renderAlbums = () => {
      albumBtn.textContent = `${activeAlbum.title} ${albumsOpen ? '▴' : '▾'}`;
      albumMenu.hidden = !albumsOpen;
      if (!albumsOpen) return;
      albumMenu.innerHTML = albums.map(a => `
        <button type="button" class="gal-album-row ${a.id === activeAlbum.id ? 'on' : ''}" data-alb-id="${esc(a.id)}">
          <span class="gal-album-thumb">${a.coverDataUrl ? `<img src="${a.coverDataUrl}" alt="">` : ''}</span>
          <span><b>${esc(a.title)}</b><small>${a.count.toLocaleString()} items</small></span>
        </button>`).join('');
    };

    const loadAssets = async (append = false) => {
      loading = true;
      if (!append) {
        gridEl.innerHTML = `<button type="button" class="gal-tile cam-tile" id="pk-cam-tile">${ICON.camera}<span>Camera</span></button>${buildGallerySkeletons(14)}`;
      } else {
        moreBtn.disabled = true; moreBtn.textContent = 'Loading…';
      }
      const res = await nativePhotosGetAssets({ albumId: activeAlbum.id, offset: append ? items.length : 0, limit: 30, mediaType: 'all' });
      loading = false;
      if (moreBtn) { moreBtn.disabled = false; moreBtn.textContent = 'Load More Photos'; }
      if (!res?.ok) { denied = true; renderGrid(); return; }
      denied = false;
      items = append ? [...items, ...(res.items || [])] : (res.items || []);
      hasMore = !!res.hasMore;
      renderGrid();
    };

    const exportAndFinish = async ids => {
      if (!ids.length) return;
      gridEl.innerHTML = `<div class="gal-export-state">${spinner()}<span>Preparing photo…</span></div>`;
      moreWrap.hidden = true;
      const files = [];
      for (let i = 0; i < ids.length; i++) {
        const exp = await nativePhotosExportAsset({ assetId: ids[i], maxEdge: 1440 });
        if (exp?.ok && exp.data) {
          const ext = exp.kind === 'video' ? 'mp4' : 'jpg';
          files.push(b64ToFileLocal(exp.data, exp.mime || (exp.kind === 'video' ? 'video/mp4' : 'image/jpeg'), `retrogram-pk-${Date.now()}-${i}.${ext}`));
        }
      }
      if (files.length) done({ kind: 'files', files });
      else done({ kind: 'cancel' });
    };

    $('#pk-cancel', sheet)?.addEventListener('click', () => done({ kind: 'cancel' }));
    albumBtn?.addEventListener('click', () => { haptic('light'); albumsOpen = !albumsOpen; renderAlbums(); });
    albumMenu?.addEventListener('click', ev => {
      const row = ev.target.closest('[data-alb-id]');
      if (!row) return;
      const found = albums.find(a => a.id === row.dataset.albId);
      if (!found) return;
      haptic('light');
      activeAlbum = found;
      albumsOpen = false;
      renderAlbums();
      loadAssets(false);
    });
    rightBtn?.addEventListener('click', () => {
      haptic('light');
      if (!multiMode) { multiMode = true; selectedIds = []; syncRightBtn(); renderGrid(); return; }
      if (!selectedIds.length) { multiMode = false; syncRightBtn(); renderGrid(); return; }
      exportAndFinish(selectedIds);
    });
    moreBtn?.addEventListener('click', () => { if (!loading && hasMore) loadAssets(true); });
    gridEl?.addEventListener('click', ev => {
      if (ev.target.closest('#pk-settings')) { nativeOpenSettings(); return; }
      if (ev.target.closest('#pk-cam-tile')) { haptic('light'); done({ kind: 'camera' }); return; }
      const tile = ev.target.closest('[data-pk-id]');
      if (!tile) return;
      const aid = tile.dataset.pkId, kind = tile.dataset.pkKind;
      haptic('light');
      if (multiMode && kind === 'image') {
        const idx = selectedIds.indexOf(aid);
        if (idx >= 0) selectedIds.splice(idx, 1);
        else if (selectedIds.length < 10) selectedIds.push(aid);
        syncRightBtn();
        renderGrid();
        return;
      }
      exportAndFinish([aid]);
    });

    (async () => {
      const albRes = await nativePhotosListAlbums();
      if (albRes?.ok && Array.isArray(albRes.albums) && albRes.albums.length) {
        albums = albRes.albums;
        activeAlbum = albums[0];
        renderAlbums();
      }
      await loadAssets(false);
    })();
  });
  window.__rgOpenHeadlessPhotoKit = openHeadlessPhotoKitGallery;

  // Top-left "+" Create Menu (Post: Full-Height Polaroid Sheet + Native Albums + Camera Tile #1 | Story: Retrogram 9:16 Camera)
  const openPostGalleryFlow = async () => {
    stopAllMusic();
    // 1. Native iOS v3.0+ IPA: OTA-editable Full-Height Retrogram Polaroid Gallery powered by real PhotoKit!
    if (hasNativeCap('photokit')) {
      const pkRes = await openHeadlessPhotoKitGallery({ allowMulti: true });
      if (pkRes?.kind === 'camera') {
        newStudioCtrl?.openCamera(activeTabIdx, { defaultDest: 'post', defaultAspect: '3:4' });
      } else if (pkRes?.kind === 'files' && pkRes.files?.length) {
        await newStudioCtrl?.loadPickedFiles(pkRes.files, { targetDest: 'post' });
      }
      return;
    }
    // 2. Older Native iOS v2.5/v2.6 IPA: standalone Swift PhotoKit picker
    const nativeRes = await openNativeGalleryPicker({ allowMulti: true });
    if (nativeRes) {
      if (nativeRes.kind === 'camera') {
        newStudioCtrl?.openCamera(activeTabIdx, { defaultDest: 'post', defaultAspect: '3:4' });
      } else if (nativeRes.kind === 'files' && nativeRes.files?.length) {
        await newStudioCtrl?.loadPickedFiles(nativeRes.files, { targetDest: 'post' });
      }
      return;
    }
    // 3. Web / Home Screen PWA: Calm Full-Height Retrogram Polaroid Sheet (Camera Tile #1 + Recent Photos + Native Albums)
    const lastLocal = getLatestPhotoThumb();
    const tiles = [];
    if (lastLocal) tiles.push({ thumb: lastLocal, full: lastLocal, isLocal: true });
    for (const r of recentUserThumbs) {
      if (r?.thumb && !tiles.some(t => t.thumb === r.thumb)) tiles.push(r);
      if (tiles.length >= 23) break;
    }
    const { sheet, close: closeSheet } = openFullGallerySheet(`
      <div class="gal-sheet-handle"><span></span></div>
      <div class="gal-leather-bar">
        <button type="button" class="gal-bar-btn" id="gal-cancel">Cancel</button>
        <span class="gal-bar-title">Recents</span>
        <button type="button" class="gal-bar-btn" id="gal-albums-btn">Albums ▾</button>
      </div>
      <div class="gal-sheet-scroll">
        <div class="gal-grid" id="gal-grid">
          <button type="button" class="gal-tile cam-tile" id="gal-cam-tile">
            ${ICON.camera}
            <span>Camera</span>
          </button>
          ${tiles.map((t, i) => `
            <button type="button" class="gal-tile" data-gal-idx="${i}">
              <img src="${esc(t.thumb)}" alt="Recent photo" loading="lazy">
            </button>`).join('')}
        </div>
      </div>
      <div class="gal-sheet-foot">
        <button type="button" class="btn primary wide" id="gal-browse">Browse All Photos &amp; Albums</button>
      </div>`);

    $('#gal-cancel', sheet)?.addEventListener('click', () => closeSheet(true));
    const openSystemAlbums = () => {
      closeSheet(false);
      newStudioCtrl?.openLibrary(activeTabIdx, { allowMulti: true, targetDest: 'post' });
    };
    $('#gal-albums-btn', sheet)?.addEventListener('click', openSystemAlbums);
    $('#gal-browse', sheet)?.addEventListener('click', openSystemAlbums);
    $('#gal-cam-tile', sheet)?.addEventListener('click', () => {
      closeSheet(false);
      newStudioCtrl?.openCamera(activeTabIdx, { defaultDest: 'post', defaultAspect: '3:4' });
    });
    $('#gal-grid', sheet)?.addEventListener('click', async ev => {
      const tile = ev.target.closest('[data-gal-idx]');
      if (!tile) return;
      const item = tiles[+tile.dataset.galIdx];
      if (!item) return;
      closeSheet(false);
      try {
        const resp = await fetch(item.full);
        const blob = await resp.blob();
        const file = new File([blob], `retrogram-recent-${Date.now()}.jpg`, { type: blob.type || 'image/jpeg' });
        await newStudioCtrl?.loadPickedFiles([file], { targetDest: 'post' });
      } catch {
        newStudioCtrl?.openLibrary(activeTabIdx, { allowMulti: true, targetDest: 'post' });
      }
    });
  };

  let createPopBackdrop = null;
  const closeCreateMenu = () => {
    document.querySelectorAll('.create-menu-pop').forEach(el => el.remove());
    if (createPopBackdrop) { createPopBackdrop.remove(); createPopBackdrop = null; }
  };

  $('#top-create')?.addEventListener('click', e => {
    e.stopPropagation();
    haptic('light');
    if (document.querySelector('.create-menu-pop')) { closeCreateMenu(); return; }
    createPopBackdrop = document.createElement('div');
    createPopBackdrop.style.cssText = 'position:fixed;inset:0;z-index:95;background:rgba(0,0,0,.18)';
    createPopBackdrop.addEventListener('click', closeCreateMenu);
    document.body.appendChild(createPopBackdrop);

    const pop = document.createElement('div');
    pop.className = 'create-menu-pop';
    pop.innerHTML = `<div class="create-menu-inner">
      <button type="button" class="create-menu-item" id="cm-post">
        <span class="create-menu-ico">${ICON.grid}</span>
        <span>Post<span class="create-menu-sub">Photos, albums &amp; camera</span></span>
      </button>
      <button type="button" class="create-menu-item" id="cm-story">
        <span class="create-menu-ico">${ICON.camera}</span>
        <span>Story<span class="create-menu-sub">Open 9:16 Retrogram camera</span></span>
      </button>
    </div>`;
    document.body.appendChild(pop);

    $('#cm-post', pop).addEventListener('click', () => {
      closeCreateMenu();
      haptic('light');
      openPostGalleryFlow();
    });
    $('#cm-story', pop).addEventListener('click', () => {
      closeCreateMenu();
      haptic('light');
      if (newStudioCtrl) newStudioCtrl.openCamera(activeTabIdx, { defaultDest: 'story', defaultAspect: '9:16' });
      else openCreateStoryModal(() => refreshTab(0));
    });
  });

  unlockAudioOnce();

  $('#back-btn').addEventListener('click', () => {
    closeCreateMenu();
    if (navStack.length) commitPopAnimated({ syncHistory: true });
    else go('/');
  });
  $('#top-left-action')?.addEventListener('click', () => { closeCreateMenu(); if (topLeftActionHandler) topLeftActionHandler(); });
  $('#top-action').addEventListener('click', () => { closeCreateMenu(); if (topActionHandler) topActionHandler(); });
  // Tap top leather bar to smoothly scroll the active screen to top (classic iOS behavior!)
  $('.topbar')?.addEventListener('click', e => {
    if (e.target.closest('button, a')) return;
    const sc = activeScrollEl();
    if (sc && sc.scrollTop > 10) { haptic('light'); sc.scrollTo({ top: 0, behavior: 'smooth' }); }
  });

  // Native Instagram-Style Fixed Horizontal Swipes (ZERO floating labels, ZERO reload!):
  // 1. Pushed sub-screens (navStack.length > 0): swipe left-to-right anywhere for smooth 30% iOS parallax pop
  //    revealing the real underlying screen already alive beneath!
  // 2. Root tabs (navStack.length === 0): fixed rail horizontal paging between side-by-side mounted tabs
  //    (Home ↔ Explore ↔ Share ↔ Activity ↔ Profile) — fixed edges at Home-left & Profile-right!
  const isBlockedSwipeTarget = target => {
    if (!target) return true;
    if (target.closest('.topbar, .tabbar, .carousel-track, .crop-wrap, .crop-circle-wrap, .tag-editor-wrap, input, textarea, select, [contenteditable]')) return true;
    const scroller = target.closest('.stories-tray, .highlights-tray, .notes-tray, .suggest-strip, .tag-chips, .col-bar, .filters, .adjust-tray, .slide-tray, .loc-quick');
    if (scroller && scroller.scrollWidth > scroller.clientWidth + 2) return true;
    return false;
  };

  let gsx = 0, gsy = 0, gdx = 0, gt0 = 0, gVw = 402;
  let gActive = false, gMode = null;

  $view.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || !$modal.hidden || $('.story-viewer') || $('.lightbox')
      || document.body.classList.contains('dm-screen') || document.body.classList.contains('auth-page') || poppingLock) {
      gActive = false; return;
    }
    if (isBlockedSwipeTarget(e.target)) { gActive = false; return; }
    gsx = e.touches[0].clientX;
    gsy = e.touches[0].clientY;
    gdx = 0; gt0 = Date.now();
    gVw = $view.clientWidth || window.innerWidth || 402;
    gActive = true; gMode = null;
  }, { passive: true });

  $view.addEventListener('touchmove', e => {
    if (!gActive) return;
    const dx = e.touches[0].clientX - gsx;
    const dy = e.touches[0].clientY - gsy;
    if (!gMode) {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dy) >= Math.abs(dx) * 0.9) { gActive = false; return; }
      if (navStack.length > 0) {
        if (dx > 0 && beginPopDrag()) gMode = 'pop';
        else { gActive = false; return; }
      } else {
        // Fixed edges: swiping right on Home (0) or left on Profile (4) stays fixed and does not move!
        if ((activeTabIdx === 0 && dx > 0) || (activeTabIdx === 4 && dx < 0)) {
          gActive = false; return;
        }
        gMode = 'pager';
        $track.style.transition = 'none';
      }
    }
    e.preventDefault();
    gdx = dx;
    if (gMode === 'pop') {
      updatePopDrag(dx);
    } else if (gMode === 'pager') {
      const minDx = activeTabIdx === 4 ? 0 : -gVw;
      const maxDx = activeTabIdx === 0 ? 0 : gVw;
      const clamped = Math.max(minDx, Math.min(maxDx, dx));
      $track.style.transform = `translate3d(${Math.round(-activeTabIdx * gVw + clamped)}px, 0, 0)`;
    }
  }, { passive: false });

  const endGlobalSwipe = () => {
    if (!gActive) return;
    const mode = gMode;
    gActive = false; gMode = null;
    if (!mode) { gdx = 0; return; }
    swipeJustEndedAt = Date.now();
    const dt = Math.max(16, Date.now() - gt0);
    const vx = Math.abs(gdx) / dt;
    if (mode === 'pop') {
      endPopDrag(gdx, Math.max(0, gdx) / dt);
    } else if (mode === 'pager') {
      if (Math.abs(gdx) > gVw * 0.25 || (vx > 0.35 && Math.abs(gdx) > 24)) {
        const nextIdx = gdx < 0 ? Math.min(4, activeTabIdx + 1) : Math.max(0, activeTabIdx - 1);
        if (nextIdx !== activeTabIdx) haptic('light');
        selectTab(nextIdx, { animate: true, syncUrl: true });
      } else {
        selectTab(activeTabIdx, { animate: true, syncUrl: false });
      }
    }
    gdx = 0;
  };
  $view.addEventListener('touchend', endGlobalSwipe, { passive: true });
  $view.addEventListener('touchcancel', endGlobalSwipe, { passive: true });

  // Zero-reload bottom tab bar clicks! Tapping Camera tab launches Retrogram Camera immediately!
  document.querySelectorAll('.tabbar a').forEach((a, idx) => a.addEventListener('click', e => {
    e.preventDefault();
    haptic('light');
    if (idx === 3) $('#activity-pill').hidden = true;
    if (!api.currentUser()) return;
    if (idx === 2) {
      if (newStudioCtrl && !newStudioCtrl.hasMedia()) {
        newStudioCtrl.openCamera(activeTabIdx, { defaultDest: 'story', defaultAspect: '9:16' });
        return;
      }
    }
    if (navStack.length === 0 && activeTabIdx === idx) {
      const sc = tabStates[idx]?.el;
      if (sc && sc.scrollTop > 20) sc.scrollTo({ top: 0, behavior: 'smooth' });
      else if (idx === 0) refreshTab(0);
      return;
    }
    clearNavStackImmediate();
    selectTab(idx, { animate: true, syncUrl: true });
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

  tabPaneEls[0].innerHTML = spinner();
  try {
    await api.init();
  } catch (e) {
    console.error(e);
    tabPaneEls[0].innerHTML = errorBox('Couldn’t connect to the server. Check your Supabase settings in js/config.js. (' + e.message + ')');
    return;
  }
  // Tap live in-app banner to jump directly to the chat/post, or swipe up to dismiss!
  const pbEl = $('#push-banner');
  if (pbEl) {
    let pbY = 0, pbDy = 0;
    pbEl.addEventListener('touchstart', e => { pbY = e.touches[0].clientY; pbDy = 0; }, { passive: true });
    pbEl.addEventListener('touchmove', e => {
      pbDy = Math.min(0, e.touches[0].clientY - pbY);
      if (pbDy < -4) pbEl.style.transform = `translate3d(0, ${pbDy}px, 0)`;
    }, { passive: true });
    pbEl.addEventListener('touchend', () => {
      if (pbDy < -24) hidePushBanner();
      else pbEl.style.transform = '';
      pbY = pbDy = 0;
    }, { passive: true });
    pbEl.addEventListener('click', () => {
      const dest = bannerUrl;
      hidePushBanner();
      if (dest) go(dest.replace(/^#/, ''));
    });
  }

  // Deep-link when tapping a Web Push lock-screen notification while app is open
  navigator.serviceWorker?.addEventListener('message', e => {
    if (e.data?.type === 'rg-open-url' && e.data.url) {
      go(String(e.data.url).replace(/^#/, ''));
    }
  });

  // Native iOS v3.0+ App Lifecycle & retrogram:// Deep Links
  window.__rgAppLifecycle = ev => {
    if (ev?.state === 'background') {
      pauseActiveMusic();
    } else if (ev?.state === 'foreground' && api.currentUser()) {
      checkDirectBadge();
      checkActivity();
      preloadDirectInbox();
    }
  };
  window.__rgDeepLink = ev => {
    const raw = String(ev?.url || '').trim();
    if (!raw) return;
    let target = raw;
    if (target.startsWith('retrogram://')) target = '/' + target.slice('retrogram://'.length).replace(/^\/+/, '');
    else if (target.includes('#/')) target = target.slice(target.indexOf('#/') + 1);
    if (target.startsWith('/')) go(target);
  };

  // Keep Direct unread badge, preloaded Direct Inbox, & Live In-App Banners active across the app
  let globalDmUnsub = null;
  let globalNotifUnsub = null;
  const bindGlobalSubs = u => {
    if (globalDmUnsub) { try { globalDmUnsub(); } catch {} globalDmUnsub = null; }
    if (globalNotifUnsub) { try { globalNotifUnsub(); } catch {} globalNotifUnsub = null; }
    if (u) {
      globalDmUnsub = api.subscribeDirect(() => { checkDirectBadge(); preloadDirectInbox(); });
      globalNotifUnsub = api.subscribeLiveNotifications(handleLiveNotification);
      syncExistingPushSub();
      maybePromptForPush();
    }
  };
  bindGlobalSubs(api.currentUser());
  api.onAuthChange(u => {
    bindGlobalSubs(u);
    if ((u?.id || null) !== routedAs) route();
  });
  window.addEventListener('hashchange', route);
  route();
})();
