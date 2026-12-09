/* Our Airdrie service worker — Phase 9 PWA
 * Strategy:
 *   - App shell (index.html + static JSON config + brand assets): precached on
 *     install, served stale-while-revalidate so the site opens offline.
 *   - Live data (Supabase REST GET, open-meteo weather): network-first with a
 *     cache fallback, so the LAST-LOADED events / pickup / weather show offline.
 *   - Navigations: network-first, fall back to the cached shell ('/').
 *   - Images and other cross-origin GETs: cache-first, best effort.
 * Bump CACHE_VERSION to force clients onto a new shell.
 */
'use strict';

var CACHE_VERSION = 'oa-v1-2026-12-09';
var SHELL_CACHE = 'oa-shell-' + CACHE_VERSION;
var DATA_CACHE = 'oa-data-' + CACHE_VERSION;
var IMG_CACHE = 'oa-img-' + CACHE_VERSION;

// Everything needed to render the app with no network.
var SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/waste/waste-schedule.json',
  '/event-images.json',
  '/venues.json',
  '/featured.json',
  '/sponsors.json',
  '/volunteer-featured.json',
  '/assets/brand/icon-192.png',
  '/assets/brand/icon-512.png',
  '/assets/brand/apple-touch-icon.png',
  '/assets/brand/favicon.svg',
  '/assets/brand/logo/our-airdrie-wordmark-reversed.svg',
  '/assets/brand/logo/our-airdrie-wordmark-tagline-reversed.svg'
];

var DATA_HOSTS = ['qehxqhgpypublcqxocgt.supabase.co', 'api.open-meteo.com'];
var IMG_HOSTS = ['images.unsplash.com', 'wsrv.nl'];
var MAX_IMG = 60;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      // add individually so one missing file does not abort the whole install
      return Promise.all(SHELL_URLS.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  var keep = [SHELL_CACHE, DATA_CACHE, IMG_CACHE];
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.map(function (n) {
        if (keep.indexOf(n) === -1) return caches.delete(n);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function trimCache(cacheName, max) {
  caches.open(cacheName).then(function (cache) {
    cache.keys().then(function (keys) {
      if (keys.length > max) cache.delete(keys[0]).then(function () { trimCache(cacheName, max); });
    });
  });
}

// Network first, fall back to cache. Used for live data + navigations.
function networkFirst(req, cacheName, fallbackUrl) {
  return fetch(req).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(cacheName).then(function (c) { c.put(req, copy); });
    }
    return res;
  }).catch(function () {
    return caches.match(req).then(function (hit) {
      if (hit) return hit;
      if (fallbackUrl) return caches.match(fallbackUrl);
      return Response.error();
    });
  });
}

// Serve from cache immediately, refresh in the background.
function staleWhileRevalidate(req, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(req).then(function (hit) {
      var fetching = fetch(req).then(function (res) {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(function () { return hit; });
      return hit || fetching;
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return; // skip blob:, chrome-extension:, etc.

  // App navigations -> network-first, fall back to the cached shell.
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, SHELL_CACHE, '/'));
    return;
  }

  // Live data (Supabase / weather) -> network-first so offline shows last load.
  if (DATA_HOSTS.indexOf(url.hostname) !== -1) {
    event.respondWith(networkFirst(req, DATA_CACHE, null));
    return;
  }

  // Images -> cache-first, capped.
  if (IMG_HOSTS.indexOf(url.hostname) !== -1) {
    event.respondWith(
      caches.open(IMG_CACHE).then(function (cache) {
        return cache.match(req).then(function (hit) {
          if (hit) return hit;
          return fetch(req).then(function (res) {
            if (res && res.ok) { cache.put(req, res.clone()); trimCache(IMG_CACHE, MAX_IMG); }
            return res;
          }).catch(function () { return hit || Response.error(); });
        });
      })
    );
    return;
  }

  // Same-origin assets + static JSON -> stale-while-revalidate.
  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(req, SHELL_CACHE));
    return;
  }

  // Other cross-origin GETs (fonts, Leaflet CDN) -> cache-first, best effort.
  event.respondWith(
    caches.match(req).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(SHELL_CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return hit || Response.error(); });
    })
  );
});

// Let the page tell a waiting worker to take over immediately.
self.addEventListener('message', function (event) {
  if (event.data === 'skipWaiting') self.skipWaiting();
});
