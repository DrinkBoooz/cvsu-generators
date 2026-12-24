/**
 * docs/sw.js
 * Lightweight Service Worker for the static portal shell.
 * - Uses network-first for page navigations (falling back to cached ./index.html offline)
 *   so new releases appear immediately and ?id= / &admin=1 URLs never cache stale shells.
 * - Uses stale-while-revalidate for static assets (CSS, JS, icons).
 * - Never caches dynamic Apps Script (/exec) API responses or student data.
 */
const SHELL_CACHE = 'cvsu-grade-portal-shell-v2.10.13';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './js/theme-init.js',
  './js/api.js',
  './js/signature.js',
  './js/student.js',
  './js/app.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      return cache.addAll(SHELL_ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return k.indexOf('cvsu-grade-portal-shell-') === 0 && k !== SHELL_CACHE; }).map(function (k) { return caches.delete(k); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (!req || req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-first for HTML navigations so deployments apply immediately and query links work offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(SHELL_CACHE).then(function (cache) { cache.put('./index.html', clone); }).catch(function () {});
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html').then(function (fallback) {
          return fallback || Response.error();
        });
      })
    );
    return;
  }

  // Static assets: stale-while-revalidate with event.waitUntil so mobile SW finishes cache update
  event.respondWith(
    caches.match(req).then(function (cached) {
      const networkFetch = fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(SHELL_CACHE).then(function (cache) { cache.put(req, clone); }).catch(function () {});
        }
        return res;
      }).catch(function () {
        return cached || Response.error();
      });
      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return networkFetch;
    })
  );
});
