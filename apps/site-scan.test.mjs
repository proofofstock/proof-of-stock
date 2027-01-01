// apps/site-scan.test.mjs: what an outside scan of proofofstock.com asked of the site (04.12), held in place.
// The browser policy headers on every answer, without closing what other sites and agents are meant to reach (CORS
// answers, badges, the logo); a year's cache for every file a page names by content hash, and only at that hash; the
// accessibility tree an agent reads on / and /demo (a role its element allows, targets big enough, names that hold the
// words shown, text that meets 4.5:1); and HSTS on the one nginx location that sets headers of its own.
//
// Run: node apps/site-scan.test.mjs
import { terminalShell } from './stocks-terminal-frame.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createStocksWeb, SECURITY_HEADERS, sharedResource } from './stocks-web.mjs'
import { heroCardHtml } from './stocks-hero-card.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 12)

// WCAG 2 contrast of two #rrggbb colours.
const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

console.log('the headers, as written')
{
  const pp = SECURITY_HEADERS['permissions-policy'] || ''
  const feats = Object.fromEntries(pp.split(',').map((d) => d.trim().split('=')))
  check('Permissions-Policy grants no sensor, camera, microphone, location, payment or USB to anyone', ['accelerometer', 'camera', 'geolocation', 'gyroscope', 'magnetometer', 'microphone', 'payment', 'usb'].every((f) => feats[f] === '()'), pp)
  check('...and names only features Chrome knows, so it logs no warning to the console', !/interest-cohort|ambient-light-sensor|vr=|speaker=/.test(pp) && pp.split(',').every((d) => /^\s*[a-z-]+=\(\)$/.test(d)), pp)
  check('COOP same-origin and CORP same-origin by default', SECURITY_HEADERS['cross-origin-opener-policy'] === 'same-origin' && SECURITY_HEADERS['cross-origin-resource-policy'] === 'same-origin')
  check('no COEP: it would block the cross-origin reads /demo makes', !('cross-origin-embedder-policy' in SECURITY_HEADERS))
  check('a CORS answer for anyone, and any image, is a resource other sites may load', sharedResource('application/json', { 'access-control-allow-origin': '*' }) && sharedResource('image/svg+xml; charset=utf-8', {}) && sharedResource('image/png', {}))
  check('...and a page, a script, a stylesheet or a font is not', !sharedResource('text/html; charset=utf-8', {}) && !sharedResource('text/javascript; charset=utf-8', {}) && !sharedResource('text/css; charset=utf-8', {}) && !sharedResource('font/woff2', {}))
}

console.log('served')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'site-scan-'))
const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = await app.start(0, '127.0.0.1')
const origin = `http://127.0.0.1:${port}`
const get = async (p, opts = {}) => { const r = await fetch(origin + p, opts); const body = Buffer.from(await r.arrayBuffer()); return { status: r.status, h: r.headers, body } }
try {
  for (const p of ['/stocks/', '/stocks/demo', '/stocks/status']) {
    const r = await get(p)
    check(`${p}: Permissions-Policy, COOP and CORP same-origin, beside the CSP`, r.status === 200 && r.h.get('permissions-policy') === SECURITY_HEADERS['permissions-policy'] && r.h.get('cross-origin-opener-policy') === 'same-origin' && r.h.get('cross-origin-resource-policy') === 'same-origin' && !!r.h.get('content-security-policy'), `${r.status} ${r.h.get('cross-origin-resource-policy')}`)
  }
  const pre = await get('/stocks/mcp', { method: 'OPTIONS', headers: { origin: 'https://agent.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type, mcp-protocol-version' } })
  check('the MCP preflight still answers every origin, and its answer may be read cross-origin', pre.status === 204 && pre.h.get('access-control-allow-origin') === '*' && /mcp-protocol-version/.test(pre.h.get('access-control-allow-headers')) && pre.h.get('cross-origin-resource-policy') === 'cross-origin')
  const init = await get('/stocks/mcp', { method: 'POST', headers: { origin: 'https://agent.example', 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '198.51.100.9' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } }) })
  check('...and a cross-origin initialize still works, with CORS and CORP cross-origin', init.status === 200 && JSON.parse(init.body).result?.protocolVersion === '2025-06-18' && init.h.get('access-control-allow-origin') === '*' && init.h.get('cross-origin-resource-policy') === 'cross-origin')
  const sim = await get('/stocks/api/simulate', { method: 'OPTIONS', headers: { origin: 'https://agent.example', 'access-control-request-method': 'POST' } })
  check('the simulate_buy preflight (the x402 route) still answers every origin', sim.status === 204 && sim.h.get('access-control-allow-origin') === '*' && sim.h.get('cross-origin-resource-policy') === 'cross-origin')
  const badge = await get('/stocks/badge.svg?chain=base&address=0x0000000000000000000000000000000000000001')
  check('the badge other sites put in an <img> is cross-origin', /^image\/svg/.test(badge.h.get('content-type')) && badge.h.get('cross-origin-resource-policy') === 'cross-origin', `${badge.status} ${badge.h.get('cross-origin-resource-policy')}`)
  const logo = await get('/stocks/logo.png')
  check('so is the logo the MCP registries show', logo.status === 200 && logo.h.get('cross-origin-resource-policy') === 'cross-origin')
  const list = await get('/stocks/tokenlist.json')
  check('and the token list, read by URL from others\' configs', list.h.get('access-control-allow-origin') === '*' && list.h.get('cross-origin-resource-policy') === 'cross-origin', `${list.status}`)

  // The long cache: only at the hash the page names.
  const home = (await get('/stocks/')).body.toString()
  const assets = [...home.matchAll(/(?:href|src)="([a-z]+\.(?:css|js))\?v=([0-9a-f]{12})"/g)].map((m) => [m[1], m[2]])
  check('the home page names its stylesheet and scripts by hash', assets.length >= 4 && assets.some(([f]) => f === 'style.css') && assets.some(([f]) => f === 'app.js'), JSON.stringify(assets))
  for (const [f, v] of assets) {
    const r = await get(`/stocks/${f}?v=${v}`)
    check(`${f} at the hash the page names is kept a year, immutable`, r.status === 200 && r.h.get('cache-control') === 'public, max-age=31536000, immutable' && hash(r.body) === v, r.h.get('cache-control'))
  }
  const stale = await get('/stocks/style.css?v=000000000000'), bare = await get('/stocks/style.css')
  check('at any other hash, an old page\'s, or none, it keeps the short cache', stale.h.get('cache-control') === 'public, max-age=86400' && bare.h.get('cache-control') === 'public, max-age=86400', `${stale.h.get('cache-control')} / ${bare.h.get('cache-control')}`)
  const demo = (await get('/stocks/demo')).body.toString()
  const dv = /src="demo\.js\?v=([0-9a-f]{12})"/.exec(demo)?.[1]
  check('/demo\'s script, at its hash, is kept a year too', !!dv && (await get(`/stocks/demo.js?v=${dv}`)).h.get('cache-control') === 'public, max-age=31536000, immutable')
  // The fonts are named by hash inside the served stylesheet, and the hash is the served font's.
  const css = bare.body.toString()
  const fonts = [...css.matchAll(/url\('(fonts\/[a-z0-9-]+\.woff2)\?v=([0-9a-f]{12})'\)/g)]
  check('the served stylesheet names all four fonts by hash', fonts.length === 4 && !/url\('fonts\/[a-z0-9-]+\.woff2'\)/.test(css), String(fonts.length))
  let fontsOk = fonts.length === 4
  for (const [, f, v] of fonts) { const r = await get(`/stocks/${f}?v=${v}`); fontsOk = fontsOk && r.status === 200 && hash(r.body) === v && r.h.get('cache-control') === 'public, max-age=31536000, immutable' && r.h.get('cross-origin-resource-policy') === 'same-origin' }
  check('...and each font at that hash is that font, kept a year', fontsOk)
  // The first screen's two faces are asked for with the stylesheet (site speed, 08.12): a preload at any other URL than
  // the one the stylesheet names is a second download, and one without crossorigin is never used for the face.
  const preloads = [...home.matchAll(/<link rel="preload" href="(fonts\/[a-z0-9-]+\.woff2)\?v=([0-9a-f]{12})" as="font" type="font\/woff2" crossorigin>/g)].map((m) => m[1] + '?v=' + m[2])
  const named = new Set(fonts.map(([, f, v]) => f + '?v=' + v))
  check('the home page preloads the latin faces, at the very URLs the stylesheet names', preloads.length === 2 && preloads.every((p) => named.has(p)) && preloads.some((p) => p.startsWith('fonts/onest-latin.')) && preloads.some((p) => p.startsWith('fonts/martian-mono-latin.')) && !/<link rel="preload" href="fonts\/[^"?]+"/.test(home), JSON.stringify(preloads))
  check('the file on disk is unchanged: the hash is written as it is served', !/\?v=/.test(read('./stocks-web/style.css').split('\n').filter((l) => l.includes('@font-face')).join('')))
} finally { await app.stop(); fs.rmSync(root, { recursive: true, force: true }) }

console.log('the accessibility tree')
{
  const html = read('./stocks-web/index.html'), css = read('./stocks-web/style.css'), demoCss = read('./stocks-web/demo.css'), docsCss = read('./stocks-web/docs.css')
  const app = read('./stocks-web/app.js')
  check('the chain switch is a group of buttons on a div, not a nav given role=group', /<div class="tn-seg" role="group" aria-label="Chain">/.test(terminalShell()) && !/<nav[^>]*role="group"/.test(html + terminalShell()))
  const dot = /\n\.dot \{([^}]*)\}/.exec(css)?.[1] || ''
  check('each window dot is a 24px target, the disc drawn inside it', /width: 24px/.test(dot) && /height: 24px/.test(dot) && /\.dot::before \{[^}]*inset: 5\.5px[^}]*background: var\(--dot\)/.test(css) && /\.dots \{[^}]*margin: -5\.5px/.test(css))
  const v = (name) => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(css)?.[1]
  check('--faint text reads at 4.5:1 on the lightest panel it sits on', contrast(v('faint'), v('glass-2')) >= 4.5 && contrast(v('faint'), '#13161d') >= 4.5, `${v('faint')} ${contrast(v('faint'), v('glass-2')).toFixed(2)}`)
  check('...and stays below --dim, so the two greys are still two', lum(v('faint')) < lum(v('dim')))
  const chipOn = /\.dm-chip\[aria-pressed="true"\] span \{ color: (#[0-9a-f]{6}); \}/.exec(demoCss)?.[1]
  check('a chosen stock chip\'s ticker reads at 4.5:1 on the accent', !!chipOn && contrast(chipOn, v('accent')) >= 4.5, `${chipOn}`)
  check('a link inside a lede is underlined, not told apart by colour alone', /\nbody\.dx \.ap-sec-lede a, body\.dx \.ap-params a \{[^}]*text-decoration: underline/.test(docsCss) && /\nbody\.dx a \{ text-decoration: none; \}/.test(docsCss))
  // Since the home cut (owner, 24.12) the exam is a line in the hero card's Proof, no longer a footer chip: its link is
  // named by the words on it, and the sentence is only its title.
  const examLine = (heroCardHtml({ generated_at: '2030-01-02T07:08:00.000Z', verdict: { listed: true } }, { exam: true }) || '').match(/<span class="ev-exam"[\s\S]*?<\/a><\/span>/)?.[0] || ''
  check('the exam line is named by what it shows; the sentence is its description', /now\.title = `Daily public exam/.test(app) && !/setAttribute\('aria-label'/.test((app.match(/async function examProof \(\) \{[\s\S]*?\n {2}\}\n/) || [''])[0]) && /<a [^>]*>daily public exam <span class="ev-exam-n"><\/span><\/a>/.test(examLine) && !/aria-label/.test(examLine))
}

console.log('nginx')
{
  const conf = read('../deployment/nginx/proofofstock.xyz.conf')
  // As a directive on a line of its own: a commented-out copy says nothing to nginx.
  const HSTS = /\n\s*add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;/
  // A location that sets any header of its own inherits none of the server's: each one must say HSTS again.
  // Blocks that open a line of their own; the one-line error locations (@pos_*) are held to HSTS, per server, in
  // deployment/nginx/nginx-conf.test.mjs (the plain-HTTP server sends none).
  const locs = [...conf.matchAll(/\n    location [^{\n]+\{\n([\s\S]*?)\n    \}/g)].map((m) => [m[0].split('\n')[1].trim(), m[1]])
  const own = locs.filter(([, b]) => /add_header/.test(b))
  check('every location with an add_header of its own repeats HSTS', own.length >= 1 && own.every(([, b]) => HSTS.test(b)), own.filter(([, b]) => !HSTS.test(b)).map(([l]) => l).join(' | '))
  check('/stats is one of them', own.some(([l]) => l.startsWith('location = /stats')))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
