/* Our Airdrie — PWA runtime (Phase 9)
 * - Registers the service worker (sw.js).
 * - Shows a friendly "Add to home screen" prompt, but only from the SECOND
 *   visit, only on phones, only if not already installed, and not if recently
 *   dismissed. Android/Chrome gets a one-tap Install button; iPhone gets the
 *   manual Share -> Add to Home Screen instructions (iOS has no install event).
 * Loaded from the outer shell <head>; its globals/listeners persist across the
 * app's hydration, and the banner is inserted only once the bottom tab bar
 * exists so it sits above it.
 */
(function () {
  'use strict';

  /* ---------- service worker ---------- */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    });
  }

  /* ---------- install prompt ---------- */
  var LS_VISITS = 'oa_pwa_visits';
  var LS_DISMISS = 'oa_pwa_dismissed';
  var SS_COUNTED = 'oa_pwa_session';
  var DISMISS_DAYS = 45;
  var BANNER_ID = 'oa-install-banner';
  // Preview hook: /?pwaforce=ios | android | auto shows the prompt immediately,
  // ignoring the visit count, so the prompt can be checked on a real phone.
  var FORCE = '';
  try { FORCE = (new URLSearchParams(location.search).get('pwaforce') || '').toLowerCase(); } catch (e) {}
  var NAVY = '#163c4f', CREAM = '#fbf6f0', BRICK = '#c8572f', INK = '#22302e', MUTE = '#5c665f';

  function getLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function setLS(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }
  function isPhone() {
    var narrow = window.matchMedia && window.matchMedia('(max-width: 760px)').matches;
    var touch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
    return narrow && touch;
  }
  function isiOS() {
    return /iphone|ipod|ipad/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function dismissedRecently() {
    var t = parseInt(getLS(LS_DISMISS) || '0', 10);
    return t > 0 && (Date.now() - t) < DISMISS_DAYS * 86400000;
  }

  // Count one visit per browser session.
  var visits = parseInt(getLS(LS_VISITS) || '0', 10);
  try {
    if (!sessionStorage.getItem(SS_COUNTED)) {
      visits += 1;
      setLS(LS_VISITS, String(visits));
      sessionStorage.setItem(SS_COUNTED, '1');
    }
  } catch (e) {}

  var deferredPrompt = null;

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    maybeShow();
  });
  window.addEventListener('appinstalled', function () {
    setLS(LS_DISMISS, String(Date.now()));
    removeBanner();
  });

  function eligible() {
    if (isStandalone()) return false;
    if (FORCE) return true;
    return visits >= 2 && isPhone() && !dismissedRecently();
  }

  function removeBanner() {
    var b = document.getElementById(BANNER_ID);
    if (b && b.parentNode) b.parentNode.removeChild(b);
  }

  function dismiss() {
    setLS(LS_DISMISS, String(Date.now()));
    removeBanner();
  }

  // Find the bottom tab bar so the banner sits just above it.
  function tabBar() {
    return document.querySelector('nav[aria-label="Primary"]') ||
      document.querySelector('[data-oa-tabbar]');
  }

  function waitForApp(cb, tries) {
    tries = tries || 0;
    if (tabBar() || tries > 40) { cb(); return; }
    setTimeout(function () { waitForApp(cb, tries + 1); }, 200);
  }

  function makeEl(tag, styleText, text) {
    var el = document.createElement(tag);
    if (styleText) el.setAttribute('style', styleText);
    if (text != null) el.textContent = text;
    return el;
  }

  function showBanner() {
    if (!eligible() || document.getElementById(BANNER_ID)) return;

    var bar = tabBar();
    var lift = bar ? (bar.offsetHeight || 60) + 10 : 14;

    var wrap = makeEl('div', [
      'position:fixed', 'left:12px', 'right:12px',
      'bottom:calc(' + lift + 'px + env(safe-area-inset-bottom,0px))',
      'z-index:59', 'max-width:520px', 'margin:0 auto',
      'background:' + CREAM, 'border:1px solid #ece3d6',
      'border-radius:16px', 'box-shadow:0 10px 30px rgba(22,60,79,.18)',
      'padding:14px 14px 13px', 'font-family:Arial,Helvetica,sans-serif',
      'color:' + INK, 'animation:oaSlideUp .28s ease'
    ].join(';'));
    wrap.id = BANNER_ID;
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', 'Add Our Airdrie to your home screen');

    var row = makeEl('div', 'display:flex;align-items:center;gap:12px');

    var icon = makeEl('img', 'width:44px;height:44px;border-radius:11px;flex-shrink:0;box-shadow:0 1px 3px rgba(22,60,79,.2)');
    icon.src = '/assets/brand/icon-192.png';
    icon.alt = '';
    icon.setAttribute('aria-hidden', 'true');

    var txt = makeEl('div', 'flex:1;min-width:0');
    txt.appendChild(makeEl('div', 'font-weight:700;font-size:15px;color:' + NAVY + ';line-height:1.25', 'Add Our Airdrie to your home screen'));

    var hasPrompt = !!deferredPrompt || FORCE === 'android';
    var ios = FORCE === 'ios' || (isiOS() && !hasPrompt);
    var sub = makeEl('div', 'font-size:12.5px;color:' + MUTE + ';line-height:1.45;margin-top:3px');
    if (ios) {
      sub.appendChild(document.createTextNode('Tap the Share button '));
      var share = makeEl('span', 'display:inline-block;transform:translateY(2px)');
      share.textContent = '↑︎';
      sub.appendChild(share);
      sub.appendChild(document.createTextNode(', then "Add to Home Screen".'));
    } else if (hasPrompt) {
      sub.textContent = 'Open it like an app, and it works even offline.';
    } else {
      sub.textContent = 'Open your browser menu, then "Install app" or "Add to Home Screen".';
    }
    txt.appendChild(sub);

    var close = makeEl('button', [
      'flex-shrink:0', 'width:30px', 'height:30px', 'border:none',
      'background:transparent', 'color:' + MUTE, 'font-size:22px',
      'line-height:1', 'cursor:pointer', 'border-radius:8px', 'align-self:flex-start'
    ].join(';'), '×');
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', dismiss);

    row.appendChild(icon);
    row.appendChild(txt);
    row.appendChild(close);
    wrap.appendChild(row);

    // Android / Chrome: one-tap install button.
    if (hasPrompt) {
      var btn = makeEl('button', [
        'margin-top:11px', 'width:100%', 'border:none', 'cursor:pointer',
        'background:' + BRICK, 'color:#fff', 'font-weight:700', 'font-size:14.5px',
        'font-family:Arial,Helvetica,sans-serif', 'padding:11px 14px', 'border-radius:11px'
      ].join(';'), 'Add to home screen');
      btn.addEventListener('click', function () {
        var dp = deferredPrompt;
        deferredPrompt = null;
        removeBanner();
        if (dp) {
          dp.prompt();
          dp.userChoice.then(function (choice) {
            setLS(LS_DISMISS, String(Date.now()));
          });
        }
      });
      wrap.appendChild(btn);
    }

    document.body.appendChild(wrap);
  }

  function maybeShow() {
    if (!eligible()) return;
    waitForApp(showBanner);
  }

  // one keyframe for the slide-up
  try {
    var st = document.createElement('style');
    st.textContent = '@keyframes oaSlideUp{from{transform:translateY(14px);opacity:0}to{transform:translateY(0);opacity:1}}';
    (document.head || document.documentElement).appendChild(st);
  } catch (e) {}

  window.addEventListener('load', function () {
    setTimeout(maybeShow, 1400);
  });
})();
