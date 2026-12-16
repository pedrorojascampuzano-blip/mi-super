const CACHE = 'mi-super-v33';
const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './config.js',
  './app.js',
  './app.js?v=33',
  './icon-192.png?v=27',
  './icon-512.png?v=27',
  './apple-touch-icon.png?v=27'
];

// Install: precache and skipWaiting immediately.
// Trade-off: user may get reloaded mid-edit, but the previous behavior
// (waiting for explicit tap on the update banner) trapped users on
// stale builds when the banner was visually clipped by the notch.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      // cache: 'reload' salta la caché HTTP del navegador; si no, una versión nueva podía guardar el app.js anterior.
      .then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.href === new URL('sw.js?check=version', self.registration.scope).href) return;
  // Never cache live API calls
  if (url.hostname === 'generativelanguage.googleapis.com') return;
  if (url.hostname === 'api.deepseek.com') return;
  if (url.hostname === 'api.anthropic.com') return;
  if (url.hostname === 'api.openai.com') return;
  if (url.hostname.endsWith('.supabase.co')) return;
  // El colector de la orquesta (v29): el estado de un mensaje debe ser el de ahora, nunca el de la caché.
  if (url.hostname === 'anvil.tail8be012.ts.net') {
    // Solo el script del widget de TickTrack (v30) se guarda: red primero, caché si no hay red.
    if (url.pathname === '/ticktack/ticktack.js') {
      event.respondWith(
        fetch(req).then((res) => { const c = res.clone(); caches.open(CACHE).then((cache) => cache.put(req, c)); return res; })
          .catch(() => caches.match(req).then((hit) => hit || Response.error()))
      );
    }
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
            const clone = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
