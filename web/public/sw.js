/* MISSOUBLIN service worker: lets the customer, merchant and driver apps OPEN without a connection.
 * - Never caches the API (/v1/...): orders, prices and stock are always live, and nothing is sent or queued offline.
 * - Pages: network first; without a connection, the last copy of that app's page is shown (the app then says it is offline).
 * - Built files (/assets/..., they have a content hash in their name): cache first.
 */
var CACHE = 'msb-shell-v1';
var SHELLS = { '/shop/': '/shop.html', '/merchant/': '/merchant.html', '/driver/': '/driver.html' };

/** What to do with a request: 'network' (never cached), 'page' (network first, then the saved app page), 'asset' (cache first). */
function route(pathname, isNavigation) {
  if (pathname.indexOf('/v1/') === 0 || pathname === '/v1') return { kind: 'network' };
  if (isNavigation) {
    for (var p in SHELLS) if (pathname === p.slice(0, -1) || pathname.indexOf(p) === 0) return { kind: 'page', shell: SHELLS[p] };
    return { kind: 'network' };            // the back office is not offered offline
  }
  if (pathname.indexOf('/assets/') === 0 || /\.(webmanifest|svg|png)$/.test(pathname)) return { kind: 'asset' };
  return { kind: 'network' };
}

if (typeof self !== 'undefined' && typeof self.skipWaiting === 'function') {
  self.addEventListener('install', function (e) {
    e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(['/shop.html', '/merchant.html', '/driver.html', '/favicon.svg']).catch(function () {}); }).then(function () { return self.skipWaiting(); }));
  });
  self.addEventListener('activate', function (e) {
    e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
  });
  self.addEventListener('fetch', function (e) {
    var req = e.request; if (req.method !== 'GET') return;
    var url = new URL(req.url); if (url.origin !== self.location.origin) return;
    var r = route(url.pathname, req.mode === 'navigate');
    if (r.kind === 'network') return;
    if (r.kind === 'asset') {
      e.respondWith(caches.match(req).then(function (hit) { return hit || fetch(req).then(function (res) { if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); } return res; }); }));
      return;
    }
    e.respondWith(fetch(req).then(function (res) {
      if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(r.shell, copy); }); }
      return res;
    }).catch(function () { return caches.match(r.shell).then(function (hit) { return hit || Response.error(); }); }));
  });
}
if (typeof module !== 'undefined') module.exports = { route: route, CACHE: CACHE };
