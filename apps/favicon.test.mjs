// @ts-check
// apps/favicon.test.mjs: the tab's icon (owner, 01.01.2027: /desk showed the shield inside a black square).
// Every page the site serves names the transparent SVG shield, once, at a path that resolves from the page's own depth,
// and after the opaque logo.png that stays for search results and home screens.
// The pages are walked from the site itself: the named ones, then every link found on them, on this origin.
//
// Run: node apps/favicon.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-favicon-'))
const app = createStocksWeb({ listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 503, json: async () => ({}) })),
  log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
const SHIELD = 'M40 4 72 13v30'
const ORIGIN = `http://127.0.0.1:${port}`, BASE = ORIGIN + '/stocks'
try {
  const named = ['/', '/scan', '/desk', '/impostors', '/now', '/demo', '/pricing', '/integrators', '/api', '/about', '/status', '/history', '/record', '/privacy', '/terms', '/security',
    '/agent-test', '/widget', '/docs/', '/docs/explanation/methodology.md', '/guides/', '/articles/', '/impostors/digest/', '/offline.html', '/token/NVDA', '/no-such-page', '/no/such/deep/page']
  const queue = named.map((p) => BASE + p), seen = new Set(queue), walked = new Map()
  while (queue.length && walked.size < 250) {
    const url = /** @type {string} */ (queue.shift())
    const r = await fetch(url, { headers: { accept: 'text/html' } })
    if (!/^text\/html/.test(r.headers.get('content-type') ?? '')) { await r.arrayBuffer(); continue }
    const html = await r.text()
    walked.set(url, r.status)
    const head = html.slice(0, html.indexOf('</head>'))
    const icons = [...head.matchAll(/<link rel="icon" type="image\/svg\+xml"([^>]*)>/g)]
    const href = icons[0]?.[1].match(/href="([^"]*)"/)?.[1] ?? ''
    const at = url.slice(ORIGIN.length)
    // A page's own link carries the same shield inline; every other names the file, from its own depth.
    const inline = href.startsWith('data:image/svg+xml,') && decodeURIComponent(href).includes(SHIELD)
    check(`${at}: one SVG icon, the shield: inline, or favicon.svg from this depth`, icons.length === 1 && (inline || new URL(href, url).href === BASE + '/favicon.svg'), href.slice(0, 60) || 'none')
    for (const m of html.matchAll(/<a\s[^>]*href="([^"#]+)[^"]*"/g)) {
      const next = new URL(m[1].replace(/&amp;/g, '&'), url)
      if (next.origin !== ORIGIN || !next.pathname.startsWith('/stocks/') || /\/(api|mcp|verify|watch)(\/|$)/.test(next.pathname.slice(7))) continue
      next.search = ''
      if (!seen.has(next.href)) { seen.add(next.href); queue.push(next.href) }
    }
  }
  check('the walk reached the site\'s pages', walked.size > 40, String(walked.size))
  const icon = await fetch(BASE + '/favicon.svg')
  const svg = await icon.text()
  check('favicon.svg is served as an image with no plate behind the shield', icon.status === 200 && /image\/svg/.test(icon.headers.get('content-type') ?? '') && !/<rect [^>]*fill="#/.test(svg))
} finally { await app.stop?.(); fs.rmSync(tmp, { recursive: true, force: true }) }

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.slice(0, 40).join('\n')); process.exit(1) }
process.exit(0)
