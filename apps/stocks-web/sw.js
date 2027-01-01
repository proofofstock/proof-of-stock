// apps/stocks-web/sw.js: the app's service worker (installed by pwa.js). It does two things only:
//   1. keeps the site's own files (styles, scripts, fonts, icons, the manifest) so the app opens quickly;
//   2. shows offline.html when a page cannot be reached.
//
// ⚠ IT NEVER KEEPS AN ANSWER. Pages, /api/*, /verify, /mcp, badges, the token list, anything that carries a verdict, a
// price or a reading are not touched here at all: the browser fetches them itself, under the API's own cache-control
// (/verify is max-age=60). Only paths that match SHELL are stored, and a page (a navigation) is never stored, only
// replaced by offline.html when the network fails.
//
// The server writes the version of the site's files into VERSION when it serves this file (apps/stocks-web.mjs), so a
// new release is a new worker, and the old store is deleted when it takes over.
const VERSION = '__SW_VERSION__'
const STORE = 'pos-shell-' + VERSION
const OFFLINE = 'offline.html'
// The site's own files, by path under the worker's scope. Nothing else is ever stored.
const SHELL = /^(?:style\.css|docs\.css|agent-test\.css|app\.js|docs\.js|api\.js|beacon\.js|ripples\.js|flow\.js|motion\.js|pwa\.js|theme\.js|offline\.html|manifest\.webmanifest|logo\.png|favicon\.svg|shield\.svg|icons\/[a-z0-9-]+\.png|fonts\/[a-z0-9-]+\.woff2)$/
// The "no network" page and what it names. The server writes these two at the versions offline.html names them at, so
// the page has its style and icon on the first offline visit too (outside review, 07.12).
const PRECACHE = [OFFLINE, 'style.css', 'icons/icon-192.png', 'theme.js']

const scopePath = () => new URL(self.registration.scope).pathname
// The path of a URL under the worker's scope, or null for anything outside it.
function relOf (url) {
  const base = scopePath()
  return url.pathname.startsWith(base) ? url.pathname.slice(base.length) : null
}

self.addEventListener('install', (e) => {
  // cache: 'reload' and 'no-cache' below: a new worker must store the files as they are now, never a copy the browser's
  // own HTTP cache still holds from the last release (seen in a browser, 07.12: the old stylesheet came back).
  e.waitUntil(caches.open(STORE).then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pos-shell-') && k !== STORE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()))
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  // A page: always from the network, never stored; offline.html only when the network fails.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match(new URL(OFFLINE, self.registration.scope).href).then((r) => r || Response.error())))
    return
  }
  const rel = relOf(url)
  // Everything else that is not the site's own file is left to the browser: answers are never touched here.
  if (rel == null || !SHELL.test(rel)) return
  e.respondWith(caches.open(STORE).then((c) => c.match(req).then((hit) => hit || fetch(req, { cache: 'no-cache' }).then((r) => {
    if (r.ok && r.type === 'basic') c.put(req, r.clone())
    return r
  }))))
})
