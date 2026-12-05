// Todo Hub service worker: keeps the app files on the phone so it opens even without a connection.
// Online it always fetches fresh files first (so updates arrive by themselves).
const CACHE = 'todohub-2f05ae2935';
const SHELL = ["./","app.js","icon-192.png","icon-512.png","icon-maskable-512.png","index.html","lib.js","manifest.webmanifest","mode.js","pages/home.js","pages/settings.js","pages/tasks.js","standalone.js","style.css"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./')))
  );
});
