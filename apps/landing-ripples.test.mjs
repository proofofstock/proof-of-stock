// apps/landing-ripples.test.mjs: the landing's soft rings (apps/stocks-web/ripples.js) cost nothing: a fine pointer only,
// never with prefers-reduced-motion, never while hidden, at most RING_MAX alive, each removed; served as a file of our own
// (the CSP allows no inline script), with its version in the page.
// Run: node apps/landing-ripples.test.mjs
import fs from 'node:fs'
import vm from 'node:vm'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const src = fs.readFileSync(new URL('./stocks-web/ripples.js', import.meta.url), 'utf8')
const html = fs.readFileSync(new URL('./stocks-web/index.html', import.meta.url), 'utf8')
const server = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')

/** Runs ripples.js in a fake page; returns the move function and the page's state. */
function page ({ fine = true, reduce = false, hidden = false } = {}) {
  const kids = [], timers = []
  let move = null
  const el = () => { const e = { style: { setProperty () {} }, className: '', parentNode: null, listeners: {}, addEventListener (k, f) { this.listeners[k] = f } }; return e }
  const bg = { appendChild (c) { c.parentNode = bg; kids.push(c) }, removeChild (c) { kids.splice(kids.indexOf(c), 1); c.parentNode = null } }
  const ctx = {
    document: { querySelector: (s) => (s === '.bg' ? bg : null), createElement: el, hidden },
    window: { addEventListener: (k, f) => { if (k === 'pointermove') move = f } },
    matchMedia: (q) => ({ matches: q.includes('pointer: fine') ? fine : q.includes('reduce') ? reduce : false }),
    setTimeout: (f) => timers.push(f), Math,
  }
  ctx.window.matchMedia = ctx.matchMedia
  vm.runInNewContext(src, ctx)
  return { move: (x, y, type = 'mouse') => move && move({ clientX: x, clientY: y, pointerType: type }), kids, timers, bound: () => move !== null }
}

{
  const p = page()
  for (let i = 0; i < 100; i++) p.move(i * 100, 300)
  check('a ring every 90 px of mouse travel, at most 14 alive', p.kids.length === 14, String(p.kids.length))
  p.kids.slice().forEach((k) => k.listeners.animationend && k.listeners.animationend())
  check('each ring removes itself when its animation ends', p.kids.length === 0)
  const q = page(); q.move(0, 0); q.move(10, 10)
  check('less than 90 px of travel leaves no second ring', q.kids.length === 1)
  const t = page(); t.move(0, 0); t.timers.forEach((f) => f())
  check('a ring whose animation never ends still goes', t.kids.length === 0)
  const touch = page(); touch.move(0, 0, 'touch'); touch.move(500, 500, 'pen')
  check('a touch or pen never leaves a ring', touch.kids.length === 0)
}
check('nothing at all without a fine pointer', !page({ fine: false }).bound())
check('nothing at all with prefers-reduced-motion', !page({ reduce: true }).bound())
{ const h = page({ hidden: true }); h.move(0, 0); check('nothing while the tab is hidden', h.kids.length === 0) }
check('served as its own file, versioned in the page, never inline (the CSP allows no inline script)', /'\/ripples\.js': \['ripples\.js'/.test(server) && server.includes("replace('src=\"ripples.js\"'") && html.includes('<script src="ripples.js" defer></script>'))
check('the ring animates transform and opacity only, and is hidden with prefers-reduced-motion', /@keyframes bg-ring \{ 0% \{ opacity: [.\d]+; transform: [^}]+\} 100% \{ opacity: 0; transform: [^}]+\} \}/.test(css) && /prefers-reduced-motion: reduce\) \{ \.bg-ring \{ display: none; \} \}/.test(css))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
