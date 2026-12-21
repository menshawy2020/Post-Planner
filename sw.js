/* Service worker: makes Post Planner installable and quick to open.
   App files: network first, cached copy when offline. media/*.bin: cached once (each file name never changes).
   Sign-in and post data (Supabase) are never cached. Bump VERSION after editing app files. */
const VERSION = "pp-v1";
const MEDIA = "pp-media-v1";
const SHELL = ["./", "index.html", "pp.css?v=1", "config.js?v=1", "shim.js?v=1", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== MEDIA).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.includes("/media/") && url.pathname.endsWith(".bin")) {
    e.respondWith(caches.open(MEDIA).then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((res) => { if (res.ok) c.put(e.request, res.clone()); return res; }))));
    return;
  }
  e.respondWith(
    fetch(e.request).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); } return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: url.pathname.endsWith("/") }).then((r) => r || caches.match("index.html")))
  );
});
