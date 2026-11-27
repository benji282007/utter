// Offline shell: Utter must keep talking with no signal.
// __BUILD_ID__ is replaced at build time (see vite.config.ts) so each deploy gets a fresh cache
// and old hashed assets are dropped on activate.
const CACHE = 'utter-' + '__BUILD_ID__';
// The assets placeholder below is replaced at build time with the hashed JS/CSS files.
const SHELL = ['/', '/index.html', '/favicon.svg', '/manifest.webmanifest', '__ASSETS__'].filter((u) => u !== '__ASSETS__');
const NAV_TIMEOUT_MS = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const isHtml = (r) => (r.headers.get('content-type') || '').includes('text/html');

function put(req, res) {
  const copy = res.clone();
  return caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
}

// Navigations: network-first with a timeout, falling back to the cached shell.
function navigate(e) {
  const network = fetch(e.request).then((r) => {
    if (r.ok && isHtml(r)) e.waitUntil(put('/index.html', r));
    return r;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, NAV_TIMEOUT_MS)).then(() =>
    caches.match('/index.html'),
  );
  // Whichever gives a usable response first; if the timeout has no cache, keep waiting on network.
  return Promise.race([network.catch(() => null), timeout]).then(
    (first) =>
      first ||
      network.catch(() => caches.match('/index.html')).then((r) => r || Response.error()),
  );
}

// Hashed build assets: cache-first. Never cache an HTML fallback served under a JS/CSS URL.
function asset(req) {
  return caches.match(req).then(
    (hit) =>
      hit ||
      fetch(req).then((r) => {
        if (r.ok && !isHtml(r)) put(req, r);
        return r;
      }),
  );
}

// Other static files (manifest, favicon, fonts): stale-while-revalidate.
function swr(e, allowOpaque) {
  const req = e.request;
  return caches.match(req).then((hit) => {
    const refresh = fetch(req)
      .then((r) => {
        if ((r.ok && !isHtml(r)) || (allowOpaque && r.type === 'opaque')) return put(req, r).then(() => r);
        return r;
      })
      .catch(() => hit);
    if (hit) {
      e.waitUntil(refresh);
      return hit;
    }
    return refresh.then((r) => r || Response.error());
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!sameOrigin && !isFont) return; // never touch API traffic (firebase, googleapis, etc.)
  if (sameOrigin && url.pathname.startsWith('/__/')) return; // Firebase Hosting reserved (auth, init)
  if (req.mode === 'navigate') {
    e.respondWith(navigate(e));
    return;
  }
  if (sameOrigin && url.pathname.startsWith('/assets/')) {
    e.respondWith(asset(req));
    return;
  }
  e.respondWith(swr(e, isFont));
});
