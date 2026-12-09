// apps/stocks-web/pwa.js: installs the app's service worker (sw.js), and nothing else. The worker keeps the site's own
// files and the "no network" page; it never keeps an answer (see sw.js). A browser without service workers, or one
// that refuses this one, simply goes on as a web page.
;(function () {
  if (!('serviceWorker' in navigator)) return
  window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}) })
})()
