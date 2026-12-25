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
  }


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
