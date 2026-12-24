const CACHE_NAME = "cvsu-classroom-attendance-v13";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./pass.html",
  "./manifest.json",
  "./scanner-manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./styles.css",
  "./theme-init.js",
  "./config.js",
  "./common.js",
  "./schedule-import.js",
  "./scanner.js",
  "./pass.js",
  "./vendor/html5-qrcode.min.js",
  "./vendor/qr-encoder.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("cvsu-classroom-attendance-") && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never intercept Grade Consultation Portal subpath; docs/grades/sw.js owns /grades/
  if (url.pathname.includes("/grades/")) return;

  // Network-first for HTML navigations so updates apply immediately and still work offline
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return resp;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  // Static assets: stale-while-revalidate with waitUntil so updates apply automatically on next load
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const networkFetch = fetch(req)
        .then((resp) => {
          if (resp && resp.ok && resp.type === "basic") {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => cached || Response.error());
      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return networkFetch;
    })
  );
});
