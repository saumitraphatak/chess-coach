/* Installable-app support, shared by Siyahi, Curious Writings, AMO Toolkit and Chess Coach
 * (design from Gemini's Chess Coach version, 512e9fa; colours come from the page's
 * <section data-pwa-panel data-bg data-fg data-accent ...>). Registers the service worker,
 * shows a subtle offline pill and update toast, and provides an obvious "Install App" button
 * (hero/top bar, top card, and app.html). Tapping it triggers the native one-tap install
 * dialog on Android/Chrome/Edge, or opens a clean visual step-by-step sheet on
 * iPhone, in-app browsers, and other browsers that don't expose a prompt. */
(function () {
  var script = document.currentScript;
  var root = script ? new URL(script.getAttribute('data-root') || '../', script.src) : new URL('./', location.href);

  var waitingWorker = null;
  var refreshing = false;
  // First visit: the new service worker takes control, but that is not an update, so don't reload.
  var hadController = !!(navigator.serviceWorker && navigator.serviceWorker.controller);

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register(new URL('sw.js', root).href, { scope: root.pathname })
        .then(function (reg) {
          if (reg.waiting && navigator.serviceWorker.controller) {
            showUpdateToast(reg.waiting);
          }
          reg.addEventListener('updatefound', function () {
            var nw = reg.installing;
            if (!nw) return;
            nw.addEventListener('statechange', function () {
              if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                showUpdateToast(nw);
              }
            });
          });
        })
        .catch(function () { /* the site still works without it */ });
    });

    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (refreshing || !hadController) return;
      refreshing = true;
      location.reload();
    });
  }

  var deferred = null;
  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;
  var ua = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/.test(ua);
  var isInApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|MicroMessenger|Twitter|TikTok|Snapchat|LinkedInApp/i.test(ua);
  var browser = /CriOS/.test(ua) ? 'chrome' : /FxiOS/.test(ua) ? 'firefox' : /EdgiOS/.test(ua) ? 'edge' : 'safari';

  var PANEL_KEY = 'pwa-panel-dismissed';
  var BANNER_KEY = 'pwa-banner-dismissed';
  function dismissedFor(key, days) {
    try { var t = +localStorage.getItem(key); return t && (Date.now() - t) < days * 864e5; } catch (e) { return false; }
  }
  function remember(key) { try { localStorage.setItem(key, String(Date.now())); } catch (e) {} }

  function each(sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); }
  function show(sel, on) { each(sel, function (el) { el.hidden = !on; }); }

  function host() { return location.host ? location.host.replace(/^www\./, '') : 'this site'; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var ICON = {
    download: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/></svg>',
    share: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8"/></svg>',
    dots: '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    kebab: '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>',
    add: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>',
    knight: '<span style="font-size:20px;line-height:1" aria-hidden="true">♞</span>'
  };

  function keyChip(icon, label) {
    return '<span class="pp-key">' + (icon ? ICON[icon] : '') + (label ? '<span>' + label + '</span>' : '') + '</span>';
  }
  function stepsHtml(list) {
    return '<ol class="pp-steps">' + list.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ol>';
  }
  function mockSafari() {
    return '<div class="pp-mock pp-mock-bar" aria-hidden="true"><span class="pp-m-btn">‹</span>' +
      '<span class="pp-m-url">' + esc(host()) + '</span><span class="pp-m-btn pp-hl">' + ICON.dots + '</span></div>';
  }
  function mockChrome() {
    return '<div class="pp-mock pp-mock-bar" aria-hidden="true"><span class="pp-m-url">' + esc(host()) + '</span>' +
      '<span class="pp-m-btn pp-hl">' + ICON.share + '</span></div>';
  }
  function mockRow(icon, label) {
    return '<div class="pp-mock pp-mock-row" aria-hidden="true"><span>' + label + '</span><span class="pp-hl pp-m-ico">' + ICON[icon] + '</span></div>';
  }

  function iosVisualCue(name) {
    var firstIcon = (browser === 'safari') ? ICON.dots : ICON.share;
    var firstLabel = (browser === 'safari') ? '1. Share menu' : '1. Tap Share';
    return '<div class="pp-cue" aria-hidden="true">' +
      '<div class="pp-cue-frame f1">' +
        '<div class="pp-cue-ico">' + firstIcon + '</div>' +
        '<span>' + firstLabel + '</span>' +
      '</div>' +
      '<div class="pp-cue-arrow">›</div>' +
      '<div class="pp-cue-frame f2">' +
        '<div class="pp-cue-ico">' + ICON.add + '</div>' +
        '<span>2. Add to Home</span>' +
      '</div>' +
      '<div class="pp-cue-arrow">›</div>' +
      '<div class="pp-cue-frame f3">' +
        '<div class="pp-cue-ico pp-cue-app">' + ICON.knight + '</div>' +
        '<span>3. ' + esc(name.split(' ')[0] || 'Open') + '</span>' +
      '</div>' +
    '</div>';
  }

  function instructionsHtml(name, url) {
    if (isInApp) {
      return '<p class="pp-text">You opened this inside another app\'s browser, which blocks installing.</p>' +
        stepsHtml([
          'Tap the menu button (' + keyChip('dots', '') + ' or ' + keyChip('kebab', '') + ') and choose <strong>Open in ' + (isIOS ? 'Safari' : 'Chrome') + '</strong>.',
          'Then tap the <strong>Install App</strong> button again!'
        ]) +
        '<button type="button" class="pp-copy-btn" data-pwa-copy="' + esc(url) + '">📋 Copy link to open in browser</button>';
    }
    if (isIOS && browser === 'safari') {
      return iosVisualCue(name) + stepsHtml([
        'Tap ' + keyChip('dots', '') + ' beside the address bar at the bottom of Safari' + mockSafari() +
          '<em>On older iPhones, tap ' + keyChip('share', '') + ' directly and skip to step 3.</em>',
        'Tap <strong>Share</strong>' + mockRow('share', 'Share'),
        'Scroll down and tap <strong>Add to Home Screen</strong>' + mockRow('add', 'Add to Home Screen'),
        'Leave <strong>Open as Web App</strong> on, then tap <strong>Add</strong>. Done!'
      ]);
    }
    if (isIOS) {
      return iosVisualCue(name) + stepsHtml([
        'Tap the <strong>Share</strong> button in the address bar' + mockChrome() +
          '<em>Not there? Tap ' + keyChip('dots', '') + ' then Share.</em>',
        'Scroll down and tap <strong>Add to Home Screen</strong>' + mockRow('add', 'Add to Home Screen'),
        'Tap <strong>Add</strong>. Done!'
      ]);
    }
    if (isAndroid) {
      return stepsHtml([
        'Tap ' + keyChip('kebab', '') + ' at the top right of Chrome.',
        'Tap <strong>Install app</strong>' + mockRow('add', 'Install app') +
          '<em>Newer Chrome calls it “Install and create shortcut”; older versions say “Add to Home screen”.</em>',
        'Tap <strong>Install</strong>. Done!'
      ]);
    }
    return '<p class="pp-text">Open this link on your phone for a one-tap install (Android) or 3 quick steps (iPhone):</p>' +
      '<button type="button" class="pp-copy-btn" data-pwa-copy="' + esc(url) + '">📋 Copy link for your phone</button>' +
      '<p class="pp-small">On a computer, Chrome and Edge also show an install icon at the right end of the address bar.</p>';
  }

  var stylesInjected = false;
  function ensureStyles() {
    if (stylesInjected) return;
    stylesInjected = true;
    var css = document.createElement('style');
    css.textContent =
      '[data-pwa-panel]{scroll-margin-top:90px}' +
      '.pp-card{position:relative;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:14px 18px;border-radius:16px;border:1px solid var(--pp-border);background:var(--pp-bg);color:var(--pp-fg);box-shadow:0 8px 24px rgba(0,0,0,.14);font-family:var(--pp-font,inherit)}' +
      '.pp-left{display:flex;align-items:center;gap:12px;min-width:0;flex:1 1 220px}' +
      '.pp-left img{width:46px;height:46px;border-radius:12px;flex:none;box-shadow:0 4px 12px rgba(0,0,0,.25)}' +
      '.pp-left h2{margin:0;font-size:17px;line-height:1.2;color:var(--pp-fg)}' +
      '.pp-left p{margin:3px 0 0;font-size:13px;line-height:1.35;opacity:.76}' +
      '.pp-actions{display:flex;align-items:center;gap:8px;flex:none}' +
      '.pp-install{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:13px 22px;border:0;border-radius:999px;background:var(--pp-accent);color:var(--pp-accent-fg);font-weight:800;font-size:15px;line-height:1;font-family:inherit;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.18);white-space:nowrap}' +
      '.pp-install:hover,.pp-install:focus-visible{filter:brightness(.94);outline:0}' +
      '.pp-dismiss{width:32px;height:32px;display:grid;place-items:center;border:0;border-radius:50%;background:var(--pp-key);color:inherit;opacity:.68;font-size:16px;cursor:pointer}' +
      '.pp-dismiss:hover{opacity:1}' +
      '.pp-modal-wrap{position:fixed;inset:0;z-index:10050;background:rgba(8,7,6,.72);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);display:flex;align-items:flex-end;justify-content:center;padding:16px;padding-bottom:max(16px,env(safe-area-inset-bottom,16px))}' +
      '@media(min-width:600px){.pp-modal-wrap{align-items:center}}' +
      '.pp-modal{width:100%;max-width:440px;max-height:88vh;overflow-y:auto;overscroll-behavior-y:contain;border-radius:20px;border:1px solid var(--pp-border);background:var(--pp-bg);color:var(--pp-fg);padding:22px 20px 20px;box-shadow:0 24px 60px rgba(0,0,0,.45);font-family:var(--pp-font,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif)}' +
      '.pp-modal-head{display:flex;align-items:center;gap:12px;margin-bottom:14px}' +
      '.pp-modal-head img{width:48px;height:48px;border-radius:12px;flex:none}' +
      '.pp-modal-head h3{margin:0;font-size:19px;line-height:1.2;color:var(--pp-fg)}' +
      '.pp-modal-head p{margin:3px 0 0;font-size:13px;opacity:.75}' +
      '.pp-modal-x{margin-left:auto;width:34px;height:34px;border:0;border-radius:50%;background:var(--pp-key);color:var(--pp-fg);font-size:18px;cursor:pointer;display:grid;place-items:center;flex:none}' +
      '.pp-cue{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:0 0 14px;padding:10px;border-radius:14px;background:rgba(0,0,0,.22);border:1px solid var(--pp-border)}' +
      '.pp-cue-frame{flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 4px;border-radius:10px;border:1px solid transparent;font-size:11.5px;font-weight:600;text-align:center;opacity:.58;animation:pp-cue-step 4.8s ease-in-out infinite}' +
      '.pp-cue-frame.f2{animation-delay:1.6s}' +
      '.pp-cue-frame.f3{animation-delay:3.2s}' +
      '@keyframes pp-cue-step{0%,28%{opacity:1;border-color:var(--pp-accent);background:rgba(212,168,83,.12);transform:translateY(-1px)}34%,100%{opacity:.56;border-color:transparent;background:transparent;transform:none}}' +
      '.pp-cue-ico{width:38px;height:38px;border-radius:11px;display:grid;place-items:center;background:var(--pp-key);border:1px solid var(--pp-border);color:var(--pp-fg)}' +
      '.pp-cue-app{background:linear-gradient(135deg,#e0bc6f,#c4963f);color:#17120a;border-color:rgba(255,232,173,.45)}' +
      '.pp-cue-arrow{opacity:.45;font-size:18px;font-weight:700;flex:none}' +
      '.pp-steps{margin:0;padding:0;list-style:none;counter-reset:pp}' +
      '.pp-steps li{counter-increment:pp;position:relative;padding:10px 0 10px 40px;font-size:15px;line-height:1.5;border-top:1px solid var(--pp-border)}' +
      '.pp-steps li:first-child{border-top:0}' +
      '.pp-steps li:before{content:counter(pp);position:absolute;left:0;top:10px;width:28px;height:28px;border-radius:50%;background:var(--pp-accent);color:var(--pp-accent-fg);display:grid;place-items:center;font-weight:800;font-size:14px}' +
      '.pp-steps em{display:block;margin-top:3px;opacity:.72;font-size:13px;font-style:normal}' +
      '.pp-key{display:inline-flex;align-items:center;gap:5px;vertical-align:middle;padding:2px 8px;margin:0 2px;border-radius:8px;border:1px solid var(--pp-border);background:var(--pp-key);font-weight:600;font-size:13.5px;line-height:1.3}' +
      '.pp-mock{display:flex;align-items:center;gap:8px;margin:8px 0 4px;padding:6px 8px;border-radius:12px;background:var(--pp-key);border:1px solid var(--pp-border);max-width:300px;font-size:13px}' +
      '.pp-mock-bar .pp-m-url{flex:1;text-align:center;padding:5px 10px;border-radius:999px;background:var(--pp-bg);opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.pp-m-btn{display:grid;place-items:center;width:30px;height:30px;border-radius:50%;font-size:18px;line-height:1;flex:none}' +
      '.pp-mock-row{justify-content:space-between;padding:8px 12px;font-weight:600}' +
      '.pp-m-ico{display:grid;place-items:center;width:28px;height:28px;border-radius:8px}' +
      '.pp-hl{background:var(--pp-accent);color:var(--pp-accent-fg);box-shadow:0 0 0 0 var(--pp-accent);animation:pp-ring 1.8s ease-out infinite}' +
      '@keyframes pp-ring{0%{box-shadow:0 0 0 0 var(--pp-accent)}70%,100%{box-shadow:0 0 0 9px transparent}}' +
      '.pp-copy-btn{width:100%;margin-top:12px;padding:12px 16px;border:1px solid var(--pp-accent);border-radius:12px;background:var(--pp-key);color:var(--pp-fg);font-weight:700;font-size:14px;cursor:pointer;font-family:inherit}' +
      '.pp-done-btn{width:100%;margin-top:14px;padding:13px 16px;border:0;border-radius:12px;background:var(--pp-accent);color:var(--pp-accent-fg);font-weight:800;font-size:15px;cursor:pointer;font-family:inherit}' +
      '.pp-text{margin:0 0 10px;font-size:15px;line-height:1.5;opacity:.92}' +
      '.pp-small{margin:10px 0 0;font-size:13px;line-height:1.45;opacity:.72}' +
      '#pwa-offline-pill{position:fixed;top:calc(12px + env(safe-area-inset-top,0px));left:50%;transform:translateX(-50%);z-index:10020;display:inline-flex;align-items:center;gap:8px;padding:7px 14px;border-radius:999px;border:1px solid rgba(212,168,83,.45);background:#1b1713;color:#f3ece1;font:600 12.5px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.45);white-space:nowrap}' +
      '#pwa-offline-pill .po-dot{width:8px;height:8px;border-radius:50%;background:#d4a853}' +
      '#pwa-update-toast{position:fixed;left:12px;right:12px;bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:10030;max-width:440px;margin:0 auto;display:flex;align-items:center;gap:10px;padding:11px 12px 11px 16px;border-radius:14px;border:1px solid rgba(212,168,83,.5);background:#1b1713;color:#f3ece1;box-shadow:0 12px 34px rgba(0,0,0,.5);font:500 13.5px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
      '#pwa-update-toast strong{flex:1;font-weight:600}' +
      '#pwa-update-toast .pu-go{border:0;border-radius:999px;padding:8px 14px;background:#d4a853;color:#17120a;font-weight:800;font-size:13px;cursor:pointer;font-family:inherit;white-space:nowrap}' +
      '#pwa-update-toast .pu-x{border:0;background:none;color:inherit;opacity:.65;font-size:18px;padding:2px 6px;cursor:pointer}' +
      '@media(max-width:520px){.pp-card{padding:12px 14px}.pp-actions{width:100%}.pp-install{flex:1;padding:13px 16px;font-size:15px}}' +
      '@media(prefers-reduced-motion:reduce){.pp-hl,.pp-cue-frame{animation:none;opacity:1}}' +
      '@media print{[data-pwa-panel],.pp-modal-wrap,#pwa-banner,#pwa-offline-pill,#pwa-update-toast{display:none!important}}';
    document.head.appendChild(css);
  }

  function updateOfflinePill() {
    if (!document.body) return;
    ensureStyles();
    var existing = document.getElementById('pwa-offline-pill');
    if (navigator.onLine === false) {
      if (existing) return;
      var pill = document.createElement('div');
      pill.id = 'pwa-offline-pill';
      pill.setAttribute('role', 'status');
      pill.innerHTML = '<span class="po-dot" aria-hidden="true"></span><span>Offline — saved coach ready; live stats paused</span>';
      document.body.appendChild(pill);
    } else if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  }

  function showUpdateToast(worker) {
    waitingWorker = worker;
    if (!document.body) return;
    ensureStyles();
    if (document.getElementById('pwa-update-toast')) return;
    var el = document.createElement('div');
    el.id = 'pwa-update-toast';
    el.setAttribute('role', 'status');
    el.innerHTML =
      '<strong>New version ready</strong>' +
      '<button type="button" class="pu-go">Refresh</button>' +
      '<button type="button" class="pu-x" aria-label="Dismiss">✕</button>';
    el.querySelector('.pu-go').addEventListener('click', function () {
      if (waitingWorker) waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    });
    el.querySelector('.pu-x').addEventListener('click', function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    document.body.appendChild(el);
  }

  // Colours for the card and the sheet, from the page's data-pwa-panel attributes.
  function themeStyle(d) {
    var vars = {
      '--pp-bg': d.bg || '#1d1914',
      '--pp-fg': d.fg || '#f3ece1',
      '--pp-accent': d.accent || '#d4a853',
      '--pp-accent-fg': d.accentFg || '#17120a',
      '--pp-border': d.border || 'rgba(212,168,83,.35)',
      '--pp-key': d.key || 'rgba(255,255,255,.07)',
      '--pp-font': d.font || 'inherit'
    };
    return Object.keys(vars).map(function (k) { return k + ':' + vars[k]; }).join(';');
  }

  function renderPanels() {
    ensureStyles();
    each('[data-pwa-panel]', function (el) {
      if (standalone || dismissedFor(PANEL_KEY, 1)) { el.hidden = true; return; }
      var d = el.dataset;
      var style = themeStyle(d);
      var name = d.name || 'the app';
      var sub = (deferred && !isIOS)
        ? 'One tap to add to your home screen · Works offline · Free'
        : isInApp
          ? 'Open in ' + (isIOS ? 'Safari' : 'Chrome') + ' to add to your home screen'
          : 'Tap Install App for your home screen · Works offline · Free';
      el.hidden = false;
      el.innerHTML =
        '<div class="pp-card" style="' + style + '">' +
          '<div class="pp-left">' +
            (d.icon ? '<img alt="" src="' + esc(d.icon) + '">' : '') +
            '<div><h2>Install ' + esc(name) + '</h2><p>' + esc(sub) + '</p></div>' +
          '</div>' +
          '<div class="pp-actions">' +
            '<button type="button" class="pp-install" data-pwa-cta>' + ICON.download + '<span>Install App</span></button>' +
            '<button type="button" class="pp-dismiss" data-pwa-panel-close aria-label="Hide install card">✕</button>' +
          '</div>' +
        '</div>';
    });
  }

  function closeModal() {
    var m = document.getElementById('pwa-install-modal');
    if (m && m.parentNode) m.parentNode.removeChild(m);
  }

  function openInstallModal() {
    ensureStyles();
    closeModal();
    var panel = document.querySelector('[data-pwa-panel]');
    var d = (panel && panel.dataset) || {};
    var name = d.name || document.title.split(/[|—-]/)[0].trim() || 'the app';
    var url = d.url || location.href;
    var icon = d.icon || '';

    var wrap = document.createElement('div');
    wrap.id = 'pwa-install-modal';
    wrap.className = 'pp-modal-wrap';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', 'Install ' + name);
    wrap.setAttribute('style', themeStyle(d));
    wrap.innerHTML =
      '<div class="pp-modal">' +
        '<div class="pp-modal-head">' +
          (icon ? '<img alt="" src="' + esc(icon) + '">' : '') +
          '<div><h3>Install ' + esc(name) + '</h3><p>Free · Works offline · No app store</p></div>' +
          '<button type="button" class="pp-modal-x" data-pwa-modal-close aria-label="Close">✕</button>' +
        '</div>' +
        instructionsHtml(name, url) +
        '<button type="button" class="pp-done-btn" data-pwa-modal-close>Got it</button>' +
      '</div>';
    wrap.addEventListener('click', function (ev) { if (ev.target === wrap) closeModal(); });
    document.body.appendChild(wrap);
  }

  function triggerInstall() {
    if (standalone) return;
    if (deferred && !isIOS) {
      deferred.prompt();
      deferred.userChoice.finally(function () {
        deferred = null;
        hideBanner();
        refresh();
      });
      return;
    }
    openInstallModal();
  }

  function refresh() {
    document.documentElement.classList.toggle('is-app', standalone);
    show('[data-pwa-installed]', standalone);
    each('[data-pwa-cta]', function (el) {
      if (el.closest('[data-pwa-panel]')) return;
      el.style.display = standalone ? 'none' : '';
    });
    show('[data-pwa-install]', !standalone);
    show('[data-pwa-ios]', !standalone && isIOS);
    show('[data-pwa-android]', !standalone && isAndroid && !deferred);
    show('[data-pwa-desktop]', !standalone && !isIOS && !isAndroid && !deferred);
    renderPanels();
  }

  function buildBanner() {
    if (!script || !script.hasAttribute('data-banner') || standalone || dismissedFor(BANNER_KEY, 1)) return;
    if (!(isIOS || isAndroid || deferred)) return;
    if (document.getElementById('pwa-banner')) return;
    ensureStyles();
    var d = script.dataset;
    var css = document.createElement('style');
    css.textContent =
      '#pwa-banner{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:9999;' +
      'max-width:520px;margin:0 auto;display:flex;align-items:center;gap:12px;padding:12px 12px 12px 14px;border-radius:16px;' +
      'border:1px solid rgba(212,168,83,.4);background:' + (d.bannerBg || '#1b1713') + ';color:' + (d.bannerFg || '#f3ece1') + ';' +
      'box-shadow:0 12px 36px rgba(0,0,0,.45);font:500 14px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
      'transform:translateY(140%);transition:transform .4s cubic-bezier(.2,.8,.2,1)}' +
      '#pwa-banner.show{transform:none}' +
      '#pwa-banner img{width:44px;height:44px;border-radius:11px;flex:none}' +
      '#pwa-banner .pb-txt{flex:1;min-width:0}#pwa-banner strong{display:block;font-size:15px;margin-bottom:2px}' +
      '#pwa-banner .pb-txt span{opacity:.8;font-size:12.5px}' +
      '#pwa-banner .pb-go{flex:none;border:0;border-radius:999px;padding:11px 16px;background:' + (d.bannerAccent || '#d4a853') + ';color:' + (d.bannerAccentFg || '#17120a') + ';font-weight:800;font-size:14px;line-height:1;font-family:inherit;cursor:pointer;white-space:nowrap}' +
      '#pwa-banner .pb-x{flex:none;border:0;background:none;color:inherit;opacity:.65;font-size:20px;line-height:1;padding:4px 6px;cursor:pointer}';
    document.head.appendChild(css);
    var el = document.createElement('div');
    el.id = 'pwa-banner';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Install the app');
    el.innerHTML =
      (d.bannerIcon ? '<img alt="" src="' + esc(d.bannerIcon) + '">' : '') +
      '<div class="pb-txt"><strong></strong><span></span></div>' +
      '<button class="pb-go" type="button" data-pwa-cta>Install App</button>' +
      '<button class="pb-x" type="button" aria-label="Not now">✕</button>';
    el.querySelector('strong').textContent = d.bannerTitle || 'Install the app';
    el.querySelector('.pb-txt span').textContent = d.bannerText || 'Free · Works offline · Home screen';
    el.querySelector('.pb-x').addEventListener('click', function () { remember(BANNER_KEY); hideBanner(); });
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add('show'); }, 800);
  }

  function hideBanner() {
    var el = document.getElementById('pwa-banner');
    if (!el) return;
    el.classList.remove('show');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 450);
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target : null;
    if (!t) return;
    if (t.closest('[data-pwa-modal-close]')) {
      closeModal();
      return;
    }
    if (t.closest('[data-pwa-panel-close]')) {
      remember(PANEL_KEY);
      var sec = t.closest('[data-pwa-panel]');
      if (sec) sec.hidden = true;
      return;
    }
    var copy = t.closest('[data-pwa-copy]');
    if (copy) {
      var link = copy.getAttribute('data-pwa-copy');
      var done = function () { copy.textContent = '✓ Link copied!'; };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(done, function () { window.prompt('Copy this link:', link); });
      } else {
        window.prompt('Copy this link:', link);
      }
      return;
    }
    if (t.closest('[data-pwa-install]') || t.closest('[data-pwa-install-now]') || t.closest('[data-pwa-cta]')) {
      e.preventDefault();
      triggerInstall();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeModal();
  });

  window.addEventListener('online', updateOfflinePill);
  window.addEventListener('offline', updateOfflinePill);

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    refresh();
    buildBanner();
  });

  window.addEventListener('appinstalled', function () {
    deferred = null;
    standalone = true;
    closeModal();
    hideBanner();
    refresh();
  });

  function start() { refresh(); buildBanner(); updateOfflinePill(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
