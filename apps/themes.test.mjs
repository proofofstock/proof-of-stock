// @ts-check
// apps/themes.test.mjs: dark by default, light by the visitor's own choice (owner, 01.01.2027).
//   - No stylesheet and no page follows the device's colour scheme: a visitor whose system is light gets dark.
//   - The light theme is the warm one; text keeps at least 4.5:1 on every surface in both themes.
//   - theme.js: dark until the switch is pressed, the choice remembered, the browser bar's colour with it.
//   - Every page the server renders loads it in its head; the widget's frame, a card on other sites, does not.
//
// Run: node apps/themes.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB = path.join(HERE, 'stocks-web')
/** @param {string} f */
const read = (f) => fs.readFileSync(path.join(WEB, f), 'utf8')

/** WCAG contrast of two #rrggbb colours. @param {string} a @param {string} b */
const ratio = (a, b) => {
  const lum = (/** @type {string} */ hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
/** @param {string} block @returns {Record<string, string>} */
const vars = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2].toLowerCase()]))
/** The body of the first `selector {` rule. @param {string} css @param {string} selector */
const rule = (css, selector) => { const i = css.indexOf(selector + ' {'); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)) }

console.log('no stylesheet and no page follows the device')
{
  const sheets = fs.readdirSync(WEB).filter((f) => /\.(css|html)$/.test(f))
  const pages = fs.readdirSync(HERE).filter((f) => /^stocks-.*\.(mjs|ts)$/.test(f) && !/\.test\./.test(f) && f !== 'stocks-widget.mjs')
  const following = [...sheets.map((f) => [f, read(f)]), ...pages.map((f) => [f, fs.readFileSync(path.join(HERE, f), 'utf8')])]
    .filter(([, s]) => /prefers-color-scheme/.test(s)).map(([f]) => f)
  check('a system set to light gets the dark site: nothing asks for prefers-color-scheme', sheets.length > 8 && following.length === 0, following.join(' '))
}

console.log('text contrast in both themes')
{
  const css = read('style.css')
  const dark = vars((css.match(/:root \{\s*--i-check-src[\s\S]*?\n\}/) ?? [''])[0])
  const light = vars(rule(css, ':root[data-theme="light"]'))
  check('the light theme is the warm one', light.ink === '#e4ded2' && light['glass-2'] === '#ebe6dc' && light.glass === '#f0ece3' && light.line === '#d1c9b9' && light.edge === '#bfb5a1', JSON.stringify(light))
  for (const [name, p] of /** @type {const} */ ([['dark', dark], ['light', light]])) {
    for (const fg of ['text', 'dim', 'faint', 'accent-hi', 'ok', 'bad', 'warn']) {
      for (const bg of ['ink', 'glass', 'glass-2']) {
        const r = p[fg] && p[bg] ? ratio(p[fg], p[bg]) : 0
        check(`${name}: --${fg} on --${bg} is at least 4.5:1`, r >= 4.5, `${p[fg]} on ${p[bg]}: ${r.toFixed(2)}`)
      }
    }
    const r = ratio('#ffffff', p.accent ?? '#ffffff')
    check(`${name}: white on the accent fill is at least 4.5:1`, r >= 4.5, r.toFixed(2))
  }
  // The terminal takes the page's text and verdict colours and sets only its own panels.
  const tn = { ...light, ...vars(rule(read('terminal-next.css'), ':root[data-theme="light"] .tn-shell')) }
  for (const fg of ['text', 'tn-dim', 'accent-hi', 'ok', 'bad', 'warn']) {
    for (const bg of ['tn-panel', 'tn-card']) check(`light terminal: --${fg} on --${bg} is at least 4.5:1`, tn[fg] && tn[bg] && ratio(tn[fg], tn[bg]) >= 4.5, `${tn[fg]} on ${tn[bg]}`)
  }
}

console.log('the home page panels (home.css) in both themes')
{
  const style = read('style.css'), home = read('home.css')
  const dark = vars((style.match(/:root \{\s*--i-check-src[\s\S]*?\n\}/) ?? [''])[0])
  const light = { ...dark, ...vars(rule(style, ':root[data-theme="light"]')) }
  /** @param {string} block */
  const declared = (block) => Object.fromEntries([...block.matchAll(/--(hm-[a-z]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
  const first = declared(rule(home, ':root body'))
  const both = { ...first, ...declared(home.slice(home.indexOf('@supports (color: light-dark'), home.indexOf(':root .bg'))) }
  /** The two arguments of a CSS function, split at its top-level commas. @param {string} s */
  const args = (s) => {
    /** @type {string[]} */
    const out = []
    let depth = 0, from = 0
    const body = s.slice(s.indexOf('(') + 1, s.lastIndexOf(')'))
    for (let i = 0; i <= body.length; i++) {
      if (body[i] === '(') depth++
      else if (body[i] === ')') depth--
      else if (i === body.length || (body[i] === ',' && depth === 0)) { out.push(body.slice(from, i).trim()); from = i + 1 }
    }
    return out
  }
  /** [r, g, b, alpha] of a value as home.css writes it. @param {string} value @param {boolean} isLight @returns {number[]} */
  const colour = (value, isLight) => {
    if (value === 'transparent') return [0, 0, 0, 0]
    if (value.startsWith('#')) return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)).concat(1)
    if (value.startsWith('light-dark(')) return colour(args(value)[isLight ? 0 : 1], isLight)
    if (value.startsWith('var(')) {
      const name = value.slice(6, -1)
      const v = name.startsWith('hm-') ? both[name] : (isLight ? light : dark)[name]
      if (!v) throw new Error('home.css names an unknown variable --' + name)
      return colour(v, isLight)
    }
    const [, one, two] = args(value) // color-mix(in srgb, X p%, Y)
    const m = /^(.*) (\d+)%$/.exec(one)
    if (!value.startsWith('color-mix(') || !m) throw new Error('a colour this test cannot read: ' + value)
    const p = Number(m[2]) / 100, a = colour(m[1], isLight), b = colour(two, isLight)
    const alpha = a[3] * p + b[3] * (1 - p)
    return [0, 1, 2].map((i) => (alpha ? (a[i] * a[3] * p + b[i] * b[3] * (1 - p)) / alpha : 0)).concat(alpha)
  }
  const hex = (/** @type {number[]} */ c) => '#' + c.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')
  /** @param {number[]} top @param {number[]} under */
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1)
  for (const [name, isLight] of /** @type {const} */ ([['dark', false], ['light', true]])) {
    const panels = [colour('var(--hm-panel)', isLight), colour('color-mix(in srgb, var(--accent) 5%, var(--ink))', isLight)]
    const cards = panels.map((panel) => over(colour('color-mix(in srgb, var(--hm-card) 60%, transparent)', isLight), panel))
    const surfaces = [...panels, ...cards].map(hex)
    for (const fg of ['text', 'dim', 'faint', 'hm-dim', 'accent-hi', 'ok', 'bad', 'warn']) {
      const ink = hex(colour(`var(--${fg})`, isLight))
      const worst = Math.min(...surfaces.map((bg) => ratio(ink, bg)))
      check(`home ${name}: --${fg} on its panels and cards is at least 4.5:1`, worst >= 4.5, `${ink} on ${surfaces.join(' ')}: ${worst.toFixed(2)}`)
    }
  }
  check('home light: no glow and no shine', colour('var(--hm-glow)', true)[3] === 0 && colour('var(--hm-shine)', true)[3] === 0)
  check('home dark keeps them', colour('var(--hm-glow)', false)[3] > 0 && colour('var(--hm-shine)', false)[3] > 0)
  check('home.css and the terminal\'s frame write no colour of their own for the page', !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(home.replace(/\/\*[\s\S]*?\*\//g, '')) && !/--(ink|text|accent-hi|ok|bad|warn):\s*#/.test(read('terminal-next.css')))
}

console.log('theme.js: dark until the visitor chooses')
{
  /** @param {{ stored?: string, blocked?: boolean, systemLight?: boolean }} o */
  const run = ({ stored, blocked = false, systemLight = false }) => {
    /** @type {Map<string, string>} */
    const attrs = new Map(), classes = new Set(), store = new Map(stored ? [['pos-theme', stored]] : [])
    /** @type {Record<string, (e: any) => void>} */
    const on = {}
    const node = (/** @type {Record<string, string>} */ a) => ({ a, getAttribute: (/** @type {string} */ k) => a[k] ?? null, setAttribute: (/** @type {string} */ k, /** @type {string} */ v) => { a[k] = v } })
    const meta = node({ content: '#050608' }), button = node({ 'aria-pressed': 'false' })
    class Element { closest () { return button } }
    const sandbox = {
      Element, String,
      document: {
        documentElement: { classList: { add: (/** @type {string} */ c) => classes.add(c) }, getAttribute: (/** @type {string} */ k) => attrs.get(k) ?? null, setAttribute: (/** @type {string} */ k, /** @type {string} */ v) => attrs.set(k, v), removeAttribute: (/** @type {string} */ k) => attrs.delete(k) },
        querySelectorAll: (/** @type {string} */ q) => (q.startsWith('meta') ? [meta] : [button]),
        addEventListener: (/** @type {string} */ t, /** @type {(e: any) => void} */ f) => { on[t] = f },
      },
      window: {
        matchMedia: () => ({ matches: systemLight }),
        localStorage: {
          getItem: (/** @type {string} */ k) => { if (blocked) throw new Error('blocked'); return store.get(k) ?? null },
          setItem: (/** @type {string} */ k, /** @type {string} */ v) => { if (blocked) throw new Error('blocked'); store.set(k, v) },
        },
        addEventListener: (/** @type {string} */ t, /** @type {(e: any) => void} */ f) => { on[t] = f },
      },
    }
    vm.runInNewContext(read('theme.js'), sandbox)
    return { theme: () => attrs.get('data-theme') ?? 'dark', classes, store, meta, button, press: () => on.click({ target: new Element() }), fire: on }
  }
  const fresh = run({ systemLight: true })
  check('a new visitor on a light system sees dark', fresh.theme() === 'dark' && fresh.meta.a.content === '#050608')
  check('the switch is shown once the script runs', fresh.classes.has('has-theme'))
  fresh.press()
  check('pressed: light, remembered, the browser bar warm, the switch pressed', fresh.theme() === 'light' && fresh.store.get('pos-theme') === 'light' && fresh.meta.a.content === '#e4ded2' && fresh.button.a['aria-pressed'] === 'true')
  fresh.press()
  check('pressed again: dark, and the bar\'s colour back', fresh.theme() === 'dark' && fresh.store.get('pos-theme') === 'dark' && fresh.meta.a.content === '#050608')
  check('a remembered light choice is on the page before the body is read', run({ stored: 'light' }).theme() === 'light')
  const blocked = run({ blocked: true })
  blocked.press()
  blocked.fire.pageshow({})
  check('with storage blocked the switch still works for the page', blocked.theme() === 'light')
}

console.log('every page the server renders loads it; the widget\'s frame does not')
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-themes-'))
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 503, json: async () => ({}) })),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
  const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
  const get = (/** @type {string} */ p) => fetch(`http://127.0.0.1:${port}/stocks${p}`, { headers: { accept: 'text/html' } })
  try {
    const pages = ['/', '/scan', '/demo', '/impostors', '/docs/', '/docs/explanation/methodology.md', '/pricing', '/integrators', '/api', '/about', '/status', '/history', '/record', '/desk', '/now', '/privacy', '/agent-test', '/widget', '/terms', '/offline.html', '/no-such-page']
    for (const p of pages) {
      const html = await (await get(p)).text()
      const head = html.slice(0, html.indexOf('</head>'))
      const tags = head.match(/<script src="(?:\.\/|(?:\.\.\/)+)?theme\.js\?v=[0-9a-f]{12}"><\/script>/g) || []
      check(`${p}: loads theme.js once, in the head, not deferred`, tags.length === 1, String(tags.length))
      check(`${p}: one theme-color, the dark page's`, (html.match(/name="theme-color"/g) || []).length === 1 && !/name="theme-color"[^>]*media=/.test(html))
    }
    const frame = await (await get('/widget/frame?ticker=NVDA')).text()
    check('the widget frame on a third party\'s page is as it was', frame.includes('data-theme="auto"') && !frame.includes('theme.js'))
    const js = await get('/theme.js')
    check('theme.js is served as a script', js.status === 200 && /javascript/.test(js.headers.get('content-type') ?? ''))
  } finally { await app.stop?.(); fs.rmSync(tmp, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
process.exit(0)
