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
    show('[data-pwa-install]', !standalone && !!deferred && !isIOS);
    show('[data-pwa-ios]', !standalone && isIOS);
    show('[data-pwa-android]', !standalone && isAndroid && !deferred);
    show('[data-pwa-desktop]', !standalone && !isIOS && !isAndroid && !deferred);
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    refresh();
  });
  window.addEventListener('appinstalled', function () {
    deferred = null;
    standalone = true;
    refresh();
  });

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-pwa-install]');
    if (!btn || !deferred) return;
    e.preventDefault();
    deferred.prompt();
    deferred.userChoice.finally(function () { deferred = null; refresh(); });
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh);
  else refresh();
})();
