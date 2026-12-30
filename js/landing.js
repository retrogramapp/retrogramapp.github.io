// Retrogram Landing Page controller (runs ONLY when opened in a regular browser)
(function () {
  if (!document.documentElement.classList.contains('rg-landing')) return;

  const SITE_URL = `${location.origin}${location.pathname}`;
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isInAppIOS = isIOS && (
    /FBAN|FBAV|Instagram|Line\/|MicroMessenger|Snapchat|TikTok|BytedanceWebview|Twitter|WhatsApp|LinkedInApp|GSA\//i.test(ua) ||
    (!/Safari/i.test(ua) && /AppleWebKit/i.test(ua))
  );
  const isOtherIOSBrowser = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
  const isSafariIOS = isIOS && !isInAppIOS && !isOtherIOSBrowser && /Safari/i.test(ua);

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  let toastTimer = 0;
  function showToast(msg) {
    const el = $('#lp-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  async function copySiteLink(customMsg, triggerBtn) {
    const url = location.hash && /^#\/u\/[a-z0-9_.]{2,30}$/i.test(location.hash)
      ? `${SITE_URL}${location.hash}`
      : SITE_URL;
    let copied = false;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { copied = document.execCommand('copy'); } catch {}
      ta.remove();
    }
    showToast(copied ? (customMsg || 'Link copied — paste it into Safari!') : url);
    if (copied && triggerBtn) {
      const label = triggerBtn.querySelector('[data-copy-label]');
      if (label) {
        const orig = label.textContent;
        label.textContent = 'Copied! Open in Safari';
        setTimeout(() => { label.textContent = orig; }, 2200);
      }
    }
  }

  // Full-color Apple Safari Compass Icon (classic glossy blue dial + red/white needle)
  const SAFARI_ICON_SVG = (id) => `
    <svg class="lp-safari-badge-ico" viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38baff"/>
          <stop offset="100%" stop-color="#0066e6"/>
        </linearGradient>
      </defs>
      <circle cx="24" cy="24" r="22" fill="url(#${id})" stroke="#ffffff" stroke-width="2.2"/>
      <circle cx="24" cy="24" r="18.2" fill="none" stroke="rgba(255,255,255,.5)" stroke-width="1.3" stroke-dasharray="1.6 3.8"/>
      <polygon points="24,24 20.2,20.2 35,13 27.8,27.8" fill="#ff3b30"/>
      <polygon points="24,24 27.8,27.8 13,35 20.2,20.2" fill="#ffffff"/>
      <circle cx="24" cy="24" r="2.1" fill="#e5e5ea"/>
    </svg>`;

  const LINES_INLINE = `<span class="lp-inline-chip blue"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h10"/></svg>3 lines</span>`;
  const SHARE_INLINE = `<span class="lp-inline-chip blue"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>Share</span>`;
  const PLUS_INLINE = `<span class="lp-inline-chip ios"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>Add to Home Screen</span>`;

  // 1. Theme toggle (syncs with Retrogram's saved preference & Safari top theme-color)
  const themeBtn = $('#lp-theme-btn');
  const syncThemeIcon = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    const tc = $('#theme-color-meta');
    if (tc) tc.setAttribute('content', dark ? '#3b2a1f' : '#a07155');
    if (themeBtn) {
      themeBtn.setAttribute('aria-label', dark ? 'Switch to Light Mode' : 'Switch to Dark Mode');
      themeBtn.innerHTML = dark
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"/></svg>';
    }
  };
  syncThemeIcon();
  themeBtn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('retrogram-theme', next); } catch {}
    syncThemeIcon();
    if (next === 'dark') selectScreen('dark');
    else selectScreen('feed');
  });

  // 2. Invite link personalization (#/u/username)
  function syncInvite() {
    const inviteMatch = location.hash.match(/^#\/u\/([a-z0-9_.]{2,30})$/i);
    const box = $('#lp-invite');
    if (inviteMatch && box) {
      const who = inviteMatch[1].toLowerCase();
      $('#lp-invite-av').textContent = who.charAt(0).toUpperCase();
      $('#lp-invite-title').textContent = `@${who} invited you to Retrogram`;
      $('#lp-invite-sub').textContent = `Add Retrogram to your iPhone Home Screen below to sign up and send @${who} a follow request.`;
      box.hidden = false;
      const s3 = $('#lp-step3-text');
      if (s3) {
        s3.innerHTML = `Tap the new <b>Retrogram</b> icon on your Home Screen. It launches full-screen automatically — sign up, search <b>@${who}</b>, and turn on push alerts in Settings.`;
      }
    }
  }
  syncInvite();
  window.addEventListener('hashchange', syncInvite);

  // 3. Interactive iPhone preview switcher
  const CAPTIONS = {
    feed: 'Chronological square feed with 16 vintage film filters, Stories, and music tracks.',
    dm: 'Mutuals-only Direct chat styled with 2011 glossy bubbles, replies, and photo drops.',
    dark: 'Adaptive charcoal Dark Mode with deep brown leather accents and native swipe gestures.',
  };
  function selectScreen(key) {
    const screenEl = $('#lp-phone-screen');
    if (screenEl) screenEl.dataset.activeScreen = key;
    $$('.lp-screen-img').forEach(img => img.classList.toggle('active', img.dataset.screen === key));
    $$('.lp-screen-tab').forEach(btn => {
      const on = btn.dataset.screen === key;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const cap = $('#lp-screen-cap');
    if (cap && CAPTIONS[key]) cap.textContent = CAPTIONS[key];
  }
  $$('.lp-screen-tab').forEach(btn => btn.addEventListener('click', () => selectScreen(btn.dataset.screen)));
  if (document.documentElement.dataset.theme === 'dark') selectScreen('dark');

  // 4. Platform-specific Install Guide tabs
  function selectGuide(tabKey) {
    $$('.lp-guide-tab').forEach(btn => {
      const on = btn.dataset.guide === tabKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.lp-guide-panel').forEach(p => {
      p.hidden = p.dataset.guidePanel !== tabKey;
    });
  }
  $$('.lp-guide-tab').forEach(btn => btn.addEventListener('click', () => selectGuide(btn.dataset.guide)));

  // 5. Smart Browser Detection Banner + Safari Floating Helper
  const detectEl = $('#lp-detect');
  const qrBox = $('#lp-qr-box');
  const installBody = $('#lp-install-body');
  const safariBar = $('#lp-safari-bar');

  const hideQr = () => {
    if (qrBox) qrBox.hidden = true;
    installBody?.classList.add('no-qr');
  };

  if (isInAppIOS || isOtherIOSBrowser) {
    const label = isOtherIOSBrowser ? 'another iPhone browser' : 'an in-app browser';
    detectEl.className = 'lp-detect warn';
    detectEl.innerHTML = `
      <div class="lp-detect-left">
        ${SAFARI_ICON_SVG('saf-det-warn')}
        <div class="lp-detect-copy">
          <b>Open in Apple Safari first to install</b>
          <p>You’re in <b>${label}</b>. Apple only lets you add Home Screen apps from <b>Safari</b> — tap the blue Safari compass icon in the corner (or <b>••• → Open in Safari</b>), or copy the link below.</p>
        </div>
      </div>
      <div class="lp-detect-act">
        <button type="button" class="lp-cta primary" id="lp-detect-copy" style="min-height:38px;padding:0 14px;font-size:13px">Copy Link for Safari</button>
      </div>`;
    $('#lp-detect-copy')?.addEventListener('click', e => copySiteLink('Copied! Open Safari and paste into the address bar.', e.currentTarget));
    selectGuide('inapp');
    hideQr();
  } else if (isSafariIOS) {
    detectEl.className = 'lp-detect';
    detectEl.innerHTML = `
      <div class="lp-detect-left">
        ${SAFARI_ICON_SVG('saf-det-ok')}
        <div class="lp-detect-copy">
          <b>You’re in Safari — 3 quick taps below</b>
          <p>Tap ${LINES_INLINE} on Safari’s address bar → ${SHARE_INLINE} → ${PLUS_INLINE}, then open Retrogram from your Home Screen.</p>
        </div>
      </div>`;
    selectGuide('safari');
    hideQr();
    if (safariBar) safariBar.hidden = false;
  } else if (isAndroid) {
    detectEl.className = 'lp-detect';
    detectEl.innerHTML = `
      <div class="lp-detect-left">
        ${SAFARI_ICON_SVG('saf-det-and')}
        <div class="lp-detect-copy">
          <b>Install Retrogram on Android Chrome</b>
          <p>Tap the <b>⋮</b> menu in Chrome and pick <b>Install app</b> or <b>Add to Home screen</b> to open Retrogram full-screen.</p>
        </div>
      </div>
      <div class="lp-detect-act" id="lp-android-cta"></div>`;
    selectGuide('android');
    hideQr();
  } else {
    detectEl.className = 'lp-detect';
    detectEl.innerHTML = `
      <div class="lp-detect-left">
        ${SAFARI_ICON_SVG('saf-det-desk')}
        <div class="lp-detect-copy">
          <b>Made for your iPhone Home Screen via Safari</b>
          <p>Scan the QR code on the right with your iPhone Camera to open in <b>Safari</b>, then tap ${LINES_INLINE} → ${SHARE_INLINE} → ${PLUS_INLINE}.</p>
        </div>
      </div>`;
    selectGuide('safari');
    if (qrBox) qrBox.hidden = false;
    installBody?.classList.remove('no-qr');
  }

  // Android one-tap install prompt if Chrome provides it
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    let deferredInstall = e;
    const slot = $('#lp-android-cta');
    if (slot && !$('#lp-install-native')) {
      slot.innerHTML = '<button type="button" class="lp-cta primary" id="lp-install-native" style="min-height:38px;padding:0 15px;font-size:13px">Install App</button>';
      $('#lp-install-native').addEventListener('click', async () => {
        if (!deferredInstall) return;
        deferredInstall.prompt();
        await deferredInstall.userChoice;
        deferredInstall = null;
      });
    }
  });

  // 6. Buttons & Smooth Anchors
  $$('[data-copy-link]').forEach(btn => btn.addEventListener('click', () => copySiteLink(null, btn)));
  $('#lp-safari-bar-close')?.addEventListener('click', () => { if (safariBar) safariBar.hidden = true; });
  $('#lp-open-web')?.addEventListener('click', () => {
    try { sessionStorage.setItem('rg-web-app', '1'); } catch {}
  });
  $$('a[href="#lp-install"], a[href="#lp-darkroom"]').forEach(a => a.addEventListener('click', e => {
    const target = $(a.getAttribute('href'));
    if (!target) return;
    e.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
})();
