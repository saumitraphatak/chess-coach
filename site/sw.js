/* Chess Coach service worker: lets the site install as a phone app and work offline.
 *
 * - Pages, CSS and JS: network first (updates show up as soon as you are online),
 *   falling back to the saved copy when offline.
 * - Images and Google Fonts: saved copy first, refreshed in the background.
 * - Audio, video and PDFs are left to the network (large; audio uses range requests).
 * - On install it saves the core files.
 *
 * Bump VERSION to make installed copies re-download everything.
 */
const VERSION = 'v2';
const CACHE = `chess-coach-${VERSION}`;
const FONT_CACHE = 'chess-coach-fonts-v1';
const SITE = 'https://saumitraphatak.github.io/chess-coach/site/';          // the live address; sitemap URLs are mapped onto wherever this runs
const HOME = 'index.html';          // shown for an unknown page while offline
const SITEMAP = null;      // pages to save on install (null = none)
const NEVER = /\/engine\//;          // same-origin URLs never to cache (null = none)

const CORE = [
  "./",
  "index.html",
  "app.html",
  "styles.css",
  "data.js",
  "activity.js",
  "vendor/minichess.js",
  "chess-ui.js",
  "bots.js",
  "arena.js",
  "extras-data.js",
  "extras.js",
  "live-loader.js",
  "chat.js",
  "endgames.js",
  "cinema.js",
  "salon-3d.js",
  "app.js",
  "pwa.js",
  "manifest.webmanifest",
  "app-icons/icon-192.png",
  "app-icons/icon-512.png",
  "app-icons/apple-touch-icon.png",
  "app-icons/favicon-32.png",
  "app-icons/app-qr.svg",
];

const ROOT = new URL('./', self.location).href;
const sameOrigin = (url) => url.startsWith(ROOT);
const cacheable = (res) => res && res.ok && res.type === 'basic' && !res.redirected;
const SKIP = /\.(mp3|m4a|wav|ogg|mp4|webm|mov|pdf|zip|ipynb)(\?|#|$)/i;

async function save(cache, url) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (cacheable(res)) { await cache.put(url, res.clone()); return res; }
  } catch (e) { /* offline or missing: skip */ }
  return null;
}

// Save each sitemap page plus the scripts and stylesheets it uses (best effort).
async function warm(cache) {
  if (!SITEMAP) return;
  try {
    const res = await fetch(SITEMAP, { cache: 'no-cache' });
    if (!res.ok) return;
    const xml = await res.text();
    const pages = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
      .map((m) => m[1].trim().replace(SITE, ROOT))
      .filter((u) => sameOrigin(u) && !SKIP.test(u));
    const seen = new Set(CORE.map((u) => new URL(u, ROOT).href));
    const queue = pages.slice();
    const worker = async () => {
      while (queue.length) {
        const url = queue.shift();
        if (seen.has(url)) continue;
        seen.add(url);
        const r = await save(cache, url);
        if (!r || !(r.headers.get('content-type') || '').includes('text/html')) continue;
        const html = await r.text();
        for (const m of html.matchAll(/<(?:script[^>]+src|link[^>]+rel=["']stylesheet["'][^>]*href)=["']([^"']+)["']/gi)) {
          const sub = new URL(m[1], url).href;
          if (sameOrigin(sub) && !seen.has(sub) && !SKIP.test(sub)) queue.push(sub);
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  } catch (e) { /* ignore */ }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(CORE.map((u) => save(cache, new URL(u, ROOT).href)));
    await warm(cache);
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith('chess-coach-') && k !== CACHE && k !== FONT_CACHE)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// A redirected response must not be handed to a navigation (Safari refuses it).
const safe = (req, res) => (res && res.redirected && req.mode === 'navigate') ? Response.redirect(res.url, 302) : res;

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (cacheable(res)) await cache.put(req, res.clone());
    return safe(req, res);
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const home = await cache.match(new URL(HOME, ROOT).href);
      if (home) return home;
    }
    return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const refresh = fetch(req).then(async (res) => {
    if (res && (res.ok || res.type === 'opaque') && !res.redirected) await cache.put(req, res.clone());
    return res;
  }).catch(() => null);
  return hit || (await refresh) || new Response('', { status: 504 });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = req.url;
  if (url.startsWith('https://fonts.googleapis.com/') || url.startsWith('https://fonts.gstatic.com/')) {
    event.respondWith(cacheFirst(req, FONT_CACHE));
    return;
  }
  if (!sameOrigin(url)) return;            // analytics, APIs, other sites
  if (req.headers.has('range') || SKIP.test(url) || (NEVER && NEVER.test(url))) return;
  if (/\.(png|jpe?g|webp|gif|svg|ico)(\?|$)/i.test(url)) {
    event.respondWith(cacheFirst(req, CACHE));
    return;
  }
  event.respondWith(networkFirst(req));
});
