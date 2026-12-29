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

  async function copySiteLink(customMsg) {
    const url = location.hash && /^#\/u\/[a-z0-9_.]{2,30}$/i.test(location.hash)
      ? `${SITE_URL}${location.hash}`
      : SITE_URL;
    try {
      await navigator.clipboard.writeText(url);
      showToast(customMsg || 'Link copied! Paste it into Safari.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); showToast(customMsg || 'Link copied! Paste it into Safari.'); }
      catch { showToast(url); }
      ta.remove();
    }
  }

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
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a6.8 6.8 0 0 0 11 11z"/></svg>';
    }
  };
  syncThemeIcon();
  themeBtn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('retrogram-theme', next); } catch {}
    syncThemeIcon();
    // Auto-match phone showcase preview when toggling Dark Mode!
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
        s3.innerHTML = `Tap the new <b>Retrogram</b> icon on your Home Screen. It launches full-screen as the real app — sign up, search <b>@${who}</b>, and turn on push alerts in Settings.`;
      }
    }
  }
  syncInvite();
  window.addEventListener('hashchange', syncInvite);

  // 3. Interactive iPhone preview switcher
  const CAPTIONS = {
    feed: 'Chronological square feed with 16 retro film filters, Stories, and music tracks.',
    dm: 'Mutuals-only Direct chat styled with classic glossy bubbles, replies, and photo sharing.',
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
  const safariBar = $('#lp-safari-bar');

  const ICON_COMPASS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9.5"/><polygon points="16.2 7.8 14 14 7.8 16.2 10 10 16.2 7.8" fill="currentColor" stroke="none"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><path d="M8.5 12.5l2.3 2.3 4.8-5.2"/></svg>';
  const ICON_PHONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2.5" width="12" height="19" rx="3"/><path d="M10.5 5.5h3M11.5 18.5h1"/></svg>';

  if (isInAppIOS || isOtherIOSBrowser) {
    const label = isOtherIOSBrowser ? 'another iPhone browser' : 'an in-app browser';
    detectEl.className = 'lp-detect warn';
    detectEl.innerHTML = `
      <div class="lp-detect-body">
        <div class="lp-detect-title">${ICON_COMPASS}<span>Open in Safari first to install</span></div>
        <p class="lp-detect-text">You’re viewing this in <b>${label}</b>. Apple only lets you add Retrogram to your Home Screen from <b>Safari</b>. Tap the Safari compass icon (or <b>••• → Open in Safari</b>), or copy the link below and paste it into Safari.</p>
      </div>
      <div class="lp-detect-act">
        <button type="button" class="lp-cta primary" id="lp-detect-copy" style="min-height:40px;padding:0 15px;font-size:13.5px">Copy Link for Safari</button>
      </div>`;
    $('#lp-detect-copy')?.addEventListener('click', () => copySiteLink('Copied! Open Safari and paste into the address bar.'));
    selectGuide('inapp');
    if (qrBox) qrBox.hidden = true;
  } else if (isSafariIOS) {
    detectEl.className = 'lp-detect ok';
    detectEl.innerHTML = `
      <div class="lp-detect-body">
        <div class="lp-detect-title">${ICON_CHECK}<span>You’re in Safari — ready to install!</span></div>
        <p class="lp-detect-text">Follow the 3 quick taps below. Once <b>Retrogram</b> is on your Home Screen, tap its icon to launch the full app automatically.</p>
      </div>`;
    selectGuide('safari');
    if (qrBox) qrBox.hidden = true;
    if (safariBar) safariBar.hidden = false;
  } else if (isAndroid) {
    detectEl.className = 'lp-detect ok';
    detectEl.innerHTML = `
      <div class="lp-detect-body">
        <div class="lp-detect-title">${ICON_PHONE}<span>Install Retrogram on Android</span></div>
        <p class="lp-detect-text">Tap the <b>⋮</b> menu in Chrome and choose <b>Add to Home screen</b> or <b>Install app</b>. Retrogram opens full-screen like a native app.</p>
      </div>
      <div class="lp-detect-act" id="lp-android-cta"></div>`;
    selectGuide('android');
    if (qrBox) qrBox.hidden = true;
  } else {
    detectEl.className = 'lp-detect';
    detectEl.innerHTML = `
      <div class="lp-detect-body">
        <div class="lp-detect-title">${ICON_COMPASS}<span>Designed for your iPhone Home Screen</span></div>
        <p class="lp-detect-text">Scan the QR code below with your iPhone Camera or open <b>retrogramapp.github.io</b> in <b>Safari</b>, then tap <b>Share → Add to Home Screen</b>.</p>
      </div>`;
    selectGuide('safari');
    if (qrBox) qrBox.hidden = false;
  }

  // Android one-tap install prompt if Chrome provides it
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredInstall = e;
    const slot = $('#lp-android-cta');
    if (slot && !$('#lp-install-native')) {
      slot.innerHTML = '<button type="button" class="lp-cta primary" id="lp-install-native" style="min-height:40px;padding:0 16px;font-size:13.5px">Install App</button>';
      $('#lp-install-native').addEventListener('click', async () => {
        if (!deferredInstall) return;
        deferredInstall.prompt();
        await deferredInstall.userChoice;
        deferredInstall = null;
      });
    }
  });

  // 6. Buttons & Smooth Anchors
  $$('[data-copy-link]').forEach(btn => btn.addEventListener('click', () => copySiteLink()));
  $('#lp-safari-bar-close')?.addEventListener('click', () => { if (safariBar) safariBar.hidden = true; });
  $('#lp-open-web')?.addEventListener('click', () => {
    try { sessionStorage.setItem('rg-web-app', '1'); } catch {}
  });
  $$('a[href="#lp-install"]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    $('#lp-install')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
})();
