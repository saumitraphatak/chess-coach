/* Installable-app support: registers the service worker and drives the
 * "Get the app" page (install button on Android/desktop Chrome, steps on iPhone).
 * Safe to load on every page; does nothing where service workers are unsupported. */
(function () {
  var script = document.currentScript;
  // The site root: one level above js/pwa.js, unless the tag says otherwise (data-root="./").
  var root = script ? new URL(script.getAttribute('data-root') || '../', script.src) : new URL('./', location.href);

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register(new URL('sw.js', root).href, { scope: root.pathname })
        .catch(function () { /* the site still works without it */ });
    });
  }

  var deferred = null;
  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;
  var ua = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/.test(ua);

  function each(sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); }
  function show(sel, on) { each(sel, function (el) { el.hidden = !on; }); }

  function refresh() {
    document.documentElement.classList.toggle('is-app', standalone);
    show('[data-pwa-installed]', standalone);
    each('[data-pwa-cta]', function (el) { el.style.display = standalone ? 'none' : ''; });
    show('[data-pwa-install]', !standalone && !!deferred && !isIOS);
    show('[data-pwa-ios]', !standalone && isIOS);
    show('[data-pwa-android]', !standalone && isAndroid && !deferred);
    show('[data-pwa-desktop]', !standalone && !isIOS && !isAndroid && !deferred);
    renderPanels();
  }


  /* ---------- On-page "Get the app" panel: <section data-pwa-panel data-name=".." ...> ---------- */
  var ICON = {
    share: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8"/></svg>',
    dots: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    kebab: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>',
    add: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>'
  };
  var PANEL_KEY = 'pwa-panel-dismissed';
  function panelDismissed() {
    try { var t = +localStorage.getItem(PANEL_KEY); return t && (Date.now() - t) < 30 * 864e5; } catch (e) { return false; }
  }
  var browser = /CriOS/.test(ua) ? 'chrome' : /FxiOS/.test(ua) ? 'firefox' : /EdgiOS/.test(ua) ? 'edge' : 'safari';
  function key(icon, label) { return '<span class="pp-key">' + (icon ? ICON[icon] : '') + (label ? '<span>' + label + '</span>' : '') + '</span>'; }
  function steps(list) { return '<ol class="pp-steps">' + list.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ol>'; }

  // Small drawings of the browser controls, so visitors can match what they see.
  function host() { return location.host.replace(/^www\./, ''); }
  function mockSafari() {
    return '<div class="pp-mock pp-mock-bar" aria-hidden="true"><span class="pp-m-btn">‹</span>' +
      '<span class="pp-m-url">' + host() + '</span><span class="pp-m-btn pp-hl">' + ICON.dots + '</span></div>';
  }
  function mockChrome() {
    return '<div class="pp-mock pp-mock-bar" aria-hidden="true"><span class="pp-m-url">' + host() + '</span>' +
      '<span class="pp-m-btn pp-hl">' + ICON.share + '</span></div>';
  }
  function mockRow(icon, label) {
    return '<div class="pp-mock pp-mock-row" aria-hidden="true"><span>' + label + '</span><span class="pp-hl pp-m-ico">' + ICON[icon] + '</span></div>';
  }

  function panelBody(name, url) {
    if (deferred && !isIOS) {
      return '<button type="button" class="pp-install" data-pwa-install-now>📲 Install ' + name + '</button>' +
        '<p class="pp-small">One tap. It appears on your home screen like any other app.</p>';
    }
    if (isIOS && browser === 'safari') {
      return steps([
        'Tap the <strong>⋯</strong> button beside the address bar at the bottom of Safari' + mockSafari() +
          '<em>Don’t see the bar? Scroll up a little. On older iPhones, tap ' + key('share') + ' instead and go to step 3.</em>',
        'Tap <strong>Share</strong>' + mockRow('share', 'Share'),
        'Scroll down the list and tap <strong>Add to Home Screen</strong>' + mockRow('add', 'Add to Home Screen'),
        'Tap <strong>Add</strong> at the top right. Done!'
      ]);
    }
    if (isIOS) {
      return steps([
        'Tap the <strong>Share</strong> button in the address bar' + mockChrome() +
          '<em>Not there? Tap ⋯ and then Share.</em>',
        'Scroll down the list and tap <strong>Add to Home Screen</strong>' + mockRow('add', 'Add to Home Screen'),
        'Tap <strong>Add</strong>. Done!'
      ]);
    }
    if (isAndroid) {
      return steps([
        'Tap ' + key('kebab') + ' at the top right of Chrome',
        'Tap <strong>Install app</strong>' + mockRow('add', 'Install app') +
          '<em>It may say “Install and create shortcut” or “Add to Home screen”.</em>',
        'Tap <strong>Install</strong>. Done!'
      ]);
    }
    return '<p class="pp-text">Open this page on your phone and you’ll see a one-tap install button (Android) or three quick steps (iPhone).</p>' +
      '<button type="button" class="pp-install pp-copy" data-pwa-copy="' + url + '">📋 Copy the link to send to your phone</button>' +
      '<p class="pp-small">On a computer, Chrome and Edge can also install it: look for the install icon at the right end of the address bar.</p>';
  }


  var panelCss = false;
  function renderPanels() {
    each('[data-pwa-panel]', function (el) {
      if (standalone || panelDismissed()) { el.hidden = true; return; }
      var d = el.dataset;
      if (!panelCss) {
        panelCss = true;
        var css = document.createElement('style');
        css.textContent =
          '[data-pwa-panel]{scroll-margin-top:90px}' +
          '.pp-card{position:relative;max-width:760px;margin:0 auto;padding:22px clamp(18px,4vw,30px) 24px;border-radius:18px;border:1px solid var(--pp-border);background:var(--pp-bg);color:var(--pp-fg);box-shadow:0 10px 30px rgba(0,0,0,.10);font-family:var(--pp-font,inherit)}' +
          '.pp-head{display:flex;gap:14px;align-items:center;margin-bottom:14px}' +
          '.pp-head img{width:56px;height:56px;border-radius:13px;flex:none}' +
          '.pp-head h2{margin:0;font-size:clamp(20px,4.5vw,26px);line-height:1.2;color:var(--pp-fg)}' +
          '.pp-head p{margin:4px 0 0;font-size:14px;opacity:.75}' +
          '.pp-steps{margin:0;padding:0;list-style:none;counter-reset:pp}' +
          '.pp-steps li{counter-increment:pp;position:relative;padding:10px 0 10px 44px;font-size:16px;line-height:1.6;border-top:1px solid var(--pp-border)}' +
          '.pp-steps li:first-child{border-top:0}' +
          '.pp-steps li:before{content:counter(pp);position:absolute;left:0;top:10px;width:30px;height:30px;border-radius:50%;background:var(--pp-accent);color:var(--pp-accent-fg);display:grid;place-items:center;font-weight:700;font-size:15px}' +
          '.pp-steps em{opacity:.7;font-size:14px}' +
          '.pp-key{display:inline-flex;align-items:center;gap:6px;vertical-align:middle;padding:3px 10px;margin:0 2px;border-radius:9px;border:1px solid var(--pp-border);background:var(--pp-key);font-weight:600;font-size:15px;line-height:1.3}' +
          '.pp-key svg{flex:none}' +
          '.pp-install{display:inline-flex;align-items:center;gap:10px;padding:16px 28px;border:0;border-radius:999px;background:var(--pp-accent);color:var(--pp-accent-fg);font-weight:700;font-size:18px;line-height:1;font-family:inherit;cursor:pointer;box-shadow:0 8px 22px rgba(0,0,0,.18)}' +
          '.pp-install:hover{filter:brightness(.93)}' +
          '.pp-copy{font-size:15px;padding:12px 20px}' +
          '.pp-small,.pp-text{margin:12px 0 0;font-size:14px;line-height:1.6;opacity:.8}.pp-text{font-size:16px;opacity:1;margin-top:0}' +
          '.pp-mock{display:flex;align-items:center;gap:8px;margin:10px 0 6px;padding:7px 8px;border-radius:14px;background:var(--pp-key);border:1px solid var(--pp-border);max-width:330px;font-size:14px}' +
          '.pp-mock-bar .pp-m-url{flex:1;text-align:center;padding:6px 10px;border-radius:999px;background:var(--pp-bg);opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
          '.pp-m-btn{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;font-size:22px;line-height:1;flex:none}' +
          '.pp-mock-row{justify-content:space-between;padding:10px 14px;font-weight:600}' +
          '.pp-m-ico{display:grid;place-items:center;width:30px;height:30px;border-radius:8px}' +
          '.pp-hl{background:var(--pp-accent);color:var(--pp-accent-fg);box-shadow:0 0 0 0 var(--pp-accent);animation:pp-ring 1.8s ease-out infinite}' +
          '@keyframes pp-ring{0%{box-shadow:0 0 0 0 var(--pp-accent)}70%,100%{box-shadow:0 0 0 9px transparent}}' +
          '.pp-steps em{display:block;margin-top:2px}' +
          '@media (max-width:520px){.pp-head img{width:46px;height:46px}.pp-head h2{font-size:20px}.pp-head p{font-size:13px}.pp-steps li{font-size:15px}}' +
          '.pp-x{display:block;margin:14px 0 -8px auto;border:0;background:none;color:inherit;opacity:.55;font-size:13px;font-family:inherit;cursor:pointer;padding:6px}' +
          '.pp-flash{animation:pp-flash 1.6s ease-out}@keyframes pp-flash{0%,30%{box-shadow:0 0 0 4px var(--pp-accent),0 10px 30px rgba(0,0,0,.1)}100%{box-shadow:0 10px 30px rgba(0,0,0,.1)}}' +
          '@media (prefers-reduced-motion:reduce){.pp-hl,.pp-flash{animation:none}}@media print{[data-pwa-panel]{display:none}}';
        document.head.appendChild(css);
      }
      var vars = { '--pp-bg': d.bg || '#ffffff', '--pp-fg': d.fg || '#1c1c1a', '--pp-accent': d.accent || '#9a3833', '--pp-accent-fg': d.accentFg || '#ffffff', '--pp-border': d.border || 'rgba(0,0,0,.12)', '--pp-key': d.key || 'rgba(0,0,0,.05)', '--pp-font': d.font || 'inherit' };
      var style = Object.keys(vars).map(function (k) { return k + ':' + vars[k]; }).join(';');
      el.hidden = false;
      el.innerHTML = '<div class="pp-card" style="' + style + '">' +
        '<div class="pp-head">' + (d.icon ? '<img alt="" src="' + d.icon + '">' : '') +
        '<div><h2>Get ' + (d.name || 'the app') + ' on your phone</h2><p>Free · opens from your home screen · works offline · no app store</p></div></div>' +
        panelBody(d.name || 'the app', d.url || location.href) +
        '<button type="button" class="pp-x" data-pwa-panel-close>Not now ✕</button></div>';
    });
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target : null;
    if (!t) return;
    var now = t.closest('[data-pwa-install-now]');
    if (now && deferred) {
      deferred.prompt();
      deferred.userChoice.finally(function () { deferred = null; refresh(); });
      return;
    }
    var cta = t.closest('[data-pwa-cta]');
    if (cta) {
      if (deferred && !isIOS) {                 // Android / desktop Chrome: install straight away
        e.preventDefault();
        deferred.prompt();
        deferred.userChoice.finally(function () { deferred = null; refresh(); });
        return;
      }
      var sec0 = document.getElementById('get-app');
      if (sec0 && sec0.hasAttribute('data-pwa-panel')) {
        e.preventDefault();
        if (sec0.hidden) {                      // dismissed earlier: the visitor is asking again, so show it
          try { localStorage.removeItem(PANEL_KEY); } catch (err) {}
          renderPanels();
        }
        sec0.scrollIntoView({ behavior: 'smooth', block: 'start' });
        var card = sec0.querySelector('.pp-card');
        if (card) { card.classList.remove('pp-flash'); void card.offsetWidth; card.classList.add('pp-flash'); }
        return;
      }
    }
    var close = t.closest('[data-pwa-panel-close]');
    if (close) {
      try { localStorage.setItem(PANEL_KEY, String(Date.now())); } catch (err) {}
      var sec = close.closest('[data-pwa-panel]'); if (sec) sec.hidden = true;
      return;
    }
    var copy = t.closest('[data-pwa-copy]');
    if (copy) {
      var link = copy.getAttribute('data-pwa-copy');
      var done = function () { copy.textContent = '✓ Link copied'; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, function () { window.prompt('Copy this link:', link); });
      else window.prompt('Copy this link:', link);
    }
  });

  /* ---------- "Get the app" banner (home pages: <script ... data-banner>) ---------- */
  var KEY = 'pwa-banner-dismissed';
  function dismissedRecently() {
    try { var t = +localStorage.getItem(KEY); return t && (Date.now() - t) < 14 * 864e5; } catch (e) { return false; }
  }
  function remember() { try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {} }

  function buildBanner() {
    if (!script || !script.hasAttribute('data-banner') || standalone || dismissedRecently()) return;
    if (!(isIOS || isAndroid || deferred)) return;            // phones, or a browser that can install
    if (document.getElementById('pwa-banner')) return;
    if (document.querySelector('[data-pwa-panel]:not([hidden])')) return;   // the on-page panel already explains it
    var d = script.dataset;
    var bg = d.bannerBg || '#18242d', fg = d.bannerFg || '#ffffff';
    var accent = d.bannerAccent || '#9a3833', accentFg = d.bannerAccentFg || '#ffffff';
    var href = d.bannerHref || 'app.html';
    var css = document.createElement('style');
    css.textContent =
      '#pwa-banner{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:9999;' +
      'max-width:560px;margin:0 auto;display:flex;align-items:center;gap:12px;padding:12px 12px 12px 14px;border-radius:16px;' +
      'background:' + bg + ';color:' + fg + ';box-shadow:0 12px 36px rgba(0,0,0,.35);font:500 14px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
      'transform:translateY(140%);transition:transform .45s cubic-bezier(.2,.8,.2,1)}' +
      '#pwa-banner.show{transform:none}' +
      '#pwa-banner img{width:46px;height:46px;border-radius:11px;flex:none}' +
      '#pwa-banner .pb-txt{flex:1;min-width:0}#pwa-banner strong{display:block;font-size:15px;margin-bottom:2px}' +
      '#pwa-banner .pb-txt span{opacity:.8;font-size:13px}' +
      '#pwa-banner .pb-go{flex:none;border:0;border-radius:999px;padding:10px 16px;background:' + accent + ';color:' + accentFg + ';font-weight:700;font-size:14px;line-height:1;font-family:inherit;cursor:pointer;text-decoration:none}' +
      '#pwa-banner .pb-x{flex:none;border:0;background:none;color:inherit;opacity:.6;font-size:22px;line-height:1;padding:4px 6px;cursor:pointer}' +
      '@media (prefers-reduced-motion:reduce){#pwa-banner{transition:none}}' +
      '@media print{#pwa-banner{display:none}}';
    document.head.appendChild(css);
    var el = document.createElement('div');
    el.id = 'pwa-banner';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Install the app');
    el.innerHTML =
      (d.bannerIcon ? '<img alt="" src="' + d.bannerIcon + '">' : '') +
      '<div class="pb-txt"><strong></strong><span></span></div>' +
      '<a class="pb-go" href="' + href + '">' + (deferred ? 'Install' : 'Get the app') + '</a>' +
      '<button class="pb-x" type="button" aria-label="Not now">×</button>';
    el.querySelector('strong').textContent = d.bannerTitle || 'Get the app';
    el.querySelector('.pb-txt span').textContent = d.bannerText || 'Free, works offline, no app store needed.';
    el.querySelector('.pb-x').addEventListener('click', function () { remember(); hideBanner(); });
    el.querySelector('.pb-go').addEventListener('click', function (e) {
      if (!deferred) return;                                 // iPhone etc.: open the steps page
      e.preventDefault();
      deferred.prompt();
      deferred.userChoice.finally(function () { deferred = null; hideBanner(); refresh(); });
    });
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add('show'); }, 1800);
  }
  function hideBanner() {
    var el = document.getElementById('pwa-banner');
    if (!el) return;
    el.classList.remove('show');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 500);
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    refresh();
    var go = document.querySelector('#pwa-banner .pb-go');
    if (go) go.textContent = 'Install'; else buildBanner();
  });
  window.addEventListener('appinstalled', function () {
    deferred = null;
    standalone = true;
    hideBanner();
    refresh();
  });

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-pwa-install]');
    if (!btn || !deferred) return;
    e.preventDefault();
    deferred.prompt();
    deferred.userChoice.finally(function () { deferred = null; refresh(); });
  });

  function start() { refresh(); buildBanner(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
