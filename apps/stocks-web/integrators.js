// @ts-check
// apps/stocks-web/integrators.js: the quick start on /integrators (owner, 29.12: "simple, like a purchase in two or
// three clicks"). Pick what you build, then copy. Without it the page shows all three panels, ready to copy by hand.
(function () {
  'use strict'
  const SITE = 'https://proofofstock.com'
  // The long sections below are closed; a link that points at one opens it (owner, 30.12: "the short variant").
  /** @param {string} hash */
  const open = (hash) => {
    const d = hash.length > 1 ? document.getElementById(hash.slice(1)) : null
    if (d && d.tagName === 'DETAILS') /** @type {HTMLDetailsElement} */ (d).open = true
  }
  if (typeof location !== 'undefined') {
    open(location.hash)
    addEventListener('hashchange', () => open(location.hash))
    // A second press on the same link changes no hash.
    document.addEventListener('click', (e) => {
      const a = e.target instanceof Element ? e.target.closest('a[href*="#"]') : null
      if (a) open(/** @type {HTMLAnchorElement} */ (a).hash)
    })
  }

  const root = document.getElementById('quick')
  if (!root) return
  /** @param {string} selector @returns {HTMLElement[]} */
  const all = (selector) => Array.from(root.querySelectorAll(selector))
  const tabs = all('[data-role]'), panels = all('[data-panel]')
  /** @param {string} role */
  const show = (role) => {
    for (const t of tabs) t.setAttribute('aria-pressed', String(t.getAttribute('data-role') === role))
    for (const p of panels) p.hidden = p.getAttribute('data-panel') !== role
  }
  for (const t of tabs) t.addEventListener('click', () => show(t.getAttribute('data-role') || ''))
  for (const p of panels) p.hidden = true

  for (const b of all('[data-copy]')) {
    const label = b.textContent
    b.addEventListener('click', () => {
      const from = document.getElementById(b.getAttribute('data-copy') || '')
      if (!from) return
      navigator.clipboard.writeText(from.textContent || '').then(
        () => { b.textContent = 'Copied ✓'; setTimeout(() => { b.textContent = label }, 2000) },
        () => { b.textContent = 'Select the text and copy it' })
    })
  }

  // The badge follows the chain and the address: what is previewed is what is copied.
  const input = /** @type {HTMLInputElement | null} */ (document.getElementById('qs-address'))
  const img = /** @type {HTMLImageElement | null} */ (document.getElementById('qs-badge'))
  const code = document.getElementById('qs-badge-code'), note = document.getElementById('qs-note')
  const chains = all('[data-chain]')
  const copyBadge = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-copy="qs-badge-code"]'))
  if (!input || !img || !code || !note || !copyBadge) return
  let chain = 'base'
  const draw = () => {
    const address = input.value.trim().toLowerCase()
    const ok = /^0x[0-9a-f]{40}$/.test(address)
    // Nothing to copy until the address is one: a snippet for half an address would be pasted as it is.
    note.textContent = ok ? '' : 'Paste a contract address: 0x and 40 characters.'
    copyBadge.disabled = !ok
    img.hidden = !ok
    code.textContent = ''
    if (!ok) return
    const q = 'chain=' + chain + '&address=' + address
    img.src = 'badge.svg?' + q
    code.textContent = '<a href="' + SITE + '/?' + q + '">\n  <img src="' + SITE + '/badge.svg?' + q + '" alt="Proof of Stock verdict" height="40">\n</a>'
  }
  for (const c of chains) {
    c.addEventListener('click', () => {
      chain = c.getAttribute('data-chain') || 'base'
      for (const x of chains) x.setAttribute('aria-pressed', String(x === c))
      draw()
    })
  }
  input.addEventListener('input', draw)
  draw()
})()
