// @ts-check
// apps/stocks-web/theme.js: the visitor's theme (owner, 01.01.2027). Dark is what every visitor sees, whatever their
// system says; light is only their own choice, made with the switch in the site bar and remembered on their device.
// Loaded in the head, without defer: the choice is on <html> before the first paint, so no page flashes the other
// theme. A file and not an inline script: the site's CSP allows only its own files (script-src 'self').
;(function () {
  var KEY = 'pos-theme'
  var LIGHT_PAGE = '#e4ded2' // style.css, :root[data-theme="light"] --ink: the browser's own bar takes the page colour
  var root = document.documentElement

  /**
   * The remembered choice, or null where the device keeps nothing (storage blocked).
   * @returns {boolean | null}
   */
  function remembered () {
    try { return window.localStorage.getItem(KEY) === 'light' } catch (_) { return null }
  }

  /** @param {boolean} light */
  function apply (light) {
    if (light) root.setAttribute('data-theme', 'light')
    else root.removeAttribute('data-theme')
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (meta) {
      var dark = meta.getAttribute('data-dark') || meta.getAttribute('content') || ''
      meta.setAttribute('data-dark', dark)
      meta.setAttribute('content', light ? LIGHT_PAGE : dark)
    })
    document.querySelectorAll('[data-theme-toggle]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(light))
    })
  }

  /** What is on the page now. */
  function isLight () { return root.getAttribute('data-theme') === 'light' }

  // The switch is drawn only where this script runs (style.css): without it there is nothing to switch.
  root.classList.add('has-theme')
  apply(remembered() === true)
  // The bar is below this script in the page: its button learns its state once it is there.
  document.addEventListener('DOMContentLoaded', function () { apply(isLight()) })
  document.addEventListener('click', function (event) {
    var target = event.target
    if (!(target instanceof Element) || !target.closest('[data-theme-toggle]')) return
    var light = !isLight()
    apply(light)
    try { window.localStorage.setItem(KEY, light ? 'light' : 'dark') } catch (_) { /* not kept: this page only */ }
  })
  // Another tab changed it, or the page came back from the back/forward cache with the old one.
  window.addEventListener('storage', function (event) { if (event.key === KEY) apply(event.newValue === 'light') })
  window.addEventListener('pageshow', function () { var light = remembered(); if (light !== null) apply(light) })
})()
