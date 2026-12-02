// apps/stocks-web/ripples.js: soft rings left along the cursor's path in the landing's background (owner, 02.12.2026:
// "a quiet, calming interactivity", variant C of three prototypes).
//
// ⚠ IT MUST COST NOTHING. A ring is one element animated by CSS on transform and opacity (the compositor's work, no
//   per-frame script); one is left every RING_STEP_PX of travel, at most RING_MAX alive, each removes itself. Nothing at
//   all runs on a touch-only device, with prefers-reduced-motion, or while the tab is hidden; the listener is passive.
(function () {
  'use strict'
  var RING_STEP_PX = 90, RING_MAX = 14
  var bg = document.querySelector('.bg')
  if (!bg || !window.matchMedia) return
  if (!matchMedia('(pointer: fine)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  var lx = -1e9, ly = -1e9, alive = 0
  window.addEventListener('pointermove', function (e) {
    if (e.pointerType && e.pointerType !== 'mouse') return
    if (document.hidden || alive >= RING_MAX) return
    var x = e.clientX, y = e.clientY
    if (Math.hypot(x - lx, y - ly) < RING_STEP_PX) return
    lx = x; ly = y; alive++
    var r = document.createElement('div')
    r.className = 'bg-ring'
    r.style.setProperty('--rx', x + 'px')
    r.style.setProperty('--ry', y + 'px')
    var done = function () { if (r.parentNode) r.parentNode.removeChild(r); alive-- }
    r.addEventListener('animationend', done, { once: true })
    // A ring whose animation never ends (a browser that dropped it) still goes.
    setTimeout(function () { if (r.parentNode) done() }, 4000)
    bg.appendChild(r)
  }, { passive: true })
})()
