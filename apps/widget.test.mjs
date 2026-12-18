// apps/widget.test.mjs: the widget partners put on their token pages (apps/stocks-widget.mjs, owner 17.12). What it must
// never do, held here: say green on a list that is not fresh; send us anything of the host page but the chain, the
// address or ticker and the theme; load anything from anyone else; print a shortened address as identity; grow past
// 10 KB gzipped. And what it must do: the four verdicts, the look-alike count over the free window only, CORS on the
// script and the JSON, a frame any site may embed under a CSP of its own, its own limit, the SRI hash the docs publish.
//
// Run: node apps/widget.test.mjs
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import zlib from 'node:zlib'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { checksumAddress } from '../evm/core/stocks/evm-tx.mjs'
import { listFreshS, widgetScript, widgetModel, widgetArgs, widgetFrame, lookalikeCount, sriOf, refreshOf, WIDGET_REFRESH_JITTER, WIDGET_BACKOFF_MAX, WIDGET_GZIP_MAX, WIDGET_PER_MIN, WIDGET_WINDOW_DAYS, WIDGET_VERSION, WIDGET_RATE_LIMITED, WIDGET_REFRESH_S, WIDGET_LOOKALIKE_STALE_H } from './stocks-widget.mjs'
import { REGISTRY_FRESH_S } from '../evm/core/stocks/verify.mjs'
import { isBlocked } from '../deployment/cloudflare/killswitch/logic.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const PROD = 'https://proofofstock.com'

// ---------------------------------------------------------------------------------------------------------------------
console.log('the script')
const js = widgetScript(PROD)
const gz = zlib.gzipSync(Buffer.from(js), { level: 9 }).length
check(`it is under ${WIDGET_GZIP_MAX} bytes gzipped`, gz < WIDGET_GZIP_MAX, `${gz} bytes`)
check('it parses as a classic script', (() => { try { new vm.Script(js); return true } catch (e) { return false } })())
// Strip the comment header, then look at the code alone.
const code = js.replace(/^\/\*![\s\S]*?\*\//, '')
check('it reads no cookie, storage, location, referrer or history of the host page', !/cookie|localStorage|sessionStorage|indexedDB|location|referrer\b|document\.URL|history\.|navigator/.test(code.replace(/referrerPolicy|'referrerpolicy'|'no-referrer'/g, '')))
check('it fetches nothing itself: no fetch, XHR, beacon, image or script it adds', !/fetch\(|XMLHttpRequest|sendBeacon|new Image|createElement\('(?:script|img|link)'|WebSocket|EventSource/.test(code))
check('it adds no global: one closure, strict', /^\s*\(function \(\) \{\s*'use strict'/.test(code) && !/window\.[A-Za-z_$]+\s*=|globalThis/.test(code))
const urls = [...js.matchAll(/https?:\/\/[^\s'"`)]+/g)].map((m) => m[0])
check('every address in it is ours: no third party', urls.length > 0 && urls.every((u) => u.startsWith(PROD + '/') || u === PROD), urls.join(' '))
check('the frame is sandboxed without same-origin, top navigation or forms', /sandbox', "allow-scripts allow-popups allow-popups-to-escape-sandbox"\)/.test(code) && !/allow-same-origin|allow-top-navigation|allow-forms/.test(code))
check('the frame is asked for with no referrer', /f\.referrerPolicy = 'no-referrer'/.test(code) && /setAttribute\('referrerpolicy', 'no-referrer'\)/.test(code))
check('styles are set through the CSSOM only, never a style attribute (a strict host CSP blocks those)', !/setAttribute\('style'|cssText|<style/.test(code))
check('the height message is taken only from one of its own frames', /frames\[i\]\.contentWindow === e\.source/.test(code))
check('it never writes to the host page or its frames: no postMessage, no import(), no document.write, no innerHTML', !/postMessage|import\(|document\.write|innerHTML|outerHTML|insertAdjacentHTML|createElement\("/.test(code))
check('the frame may use the clipboard for its copy button (allow=clipboard-write)', /setAttribute\('allow', 'clipboard-write'\)/.test(code))
check('a card the page took away is forgotten', /isConnected === false\) \{ frames\.splice\(i, 1\)/.test(code))
// ⚠ VERSION 1 IS FROZEN: partners pin this hash with integrity="…". A change to the script's bytes is a new version at a
//   new address (WIDGET_VERSION), never a new hash here: every pinned embed would silently stop running. Frozen on
//   17.12 at review round 2 of #597, before /widget@1.js was ever deployed: no partner held an earlier hash.
const V1_SRI_PROD = 'sha384-LXi17ymla09JQZXEII+gSZZ6qAJB7+xD33f6GTi4OFRG1zFu81VeZrs4ORHCgRTy'
check('version 1 at proofofstock.com is byte-for-byte the frozen one (its SRI hash pinned here)', WIDGET_VERSION !== 1 || sriOf(js) === V1_SRI_PROD, sriOf(js))
check('...and sriOf is sha384 of the bytes, worked out independently', sriOf(js) === 'sha384-' + crypto.createHash('sha384').update(Buffer.from(js, 'utf8')).digest('base64'))
check('the banner comment cannot be broken out of by an odd origin', !widgetScript('https://x.example/a*/b').split('\n')[0].includes('*/'))

// Run it in a host page that holds secrets in every place a script could read: none of them reaches the frame's URL.
console.log('the script in a host page')
function fakeHost ({ attrs, ...opts }) {
  const made = []
  const listeners = {}
  const el = {
    attrs: { 'data-pos-widget': '', ...attrs }, children: [{ text: 'placeholder' }],
    getAttribute (k) { return k in this.attrs ? this.attrs[k] : null },
    setAttribute (k, v) { this.attrs[k] = String(v) },
    get firstChild () { return this.children[0] || null },
    removeChild (c) { this.children = this.children.filter((x) => x !== c) },
    appendChild (c) { this.children.push(c) },
  }
  const document = {
    readyState: opts.readyState || 'complete', title: 'SECRET_TITLE', cookie: 'session=SECRET_COOKIE', URL: 'https://host.example/private/page?user=SECRET_USER',
    referrer: 'https://host.example/SECRET_REFERRER',
    querySelectorAll: (s) => s === '[data-pos-widget]' ? [el] : [],
    addEventListener: (t, f) => { (listeners['doc:' + t] ||= []).push(f) },
    createElement: (tag) => {
      const f = { tag, attrs: {}, style: {}, isConnected: true, setAttribute (k, v) { this.attrs[k] = String(v) }, contentWindow: { id: made.length } }
      made.push(f); return f
    },
  }
  const window = {
    location: { href: 'https://host.example/private/page?wallet=0xSECRETWALLET' }, name: 'SECRET_WINDOW_NAME',
    localStorage: { getItem: () => 'SECRET_STORAGE' },
    addEventListener: (t, f) => { (listeners['win:' + t] ||= []).push(f) },
  }
  return { el, made, listeners, ctx: { document, window, location: window.location, localStorage: window.localStorage, navigator: { userAgent: 'SECRET_UA' } } }
}
{
  const h = fakeHost({ attrs: { 'data-chain': 'base', 'data-ticker': 'NVDA', 'data-theme': 'dark', 'data-user': 'SECRET_ATTR' } })
  vm.runInNewContext(js, h.ctx)
  const f = h.made[0]
  check('it puts one iframe in the element', h.made.length === 1 && f.tag === 'iframe' && h.el.children.length === 1 && h.el.children[0] === f)
  const u = f && new URL(f.src)
  check('the frame is ours, at /widget/frame', u && u.origin === PROD && u.pathname === '/widget/frame')
  check('its query is the chain, the ticker, the theme and the version, nothing else', u && [...u.searchParams.keys()].sort().join(',') === 'chain,theme,ticker,v' && u.searchParams.get('ticker') === 'NVDA' && u.searchParams.get('chain') === 'base' && u.searchParams.get('theme') === 'dark')
  check('nothing of the host page reaches it: no cookie, URL, referrer, title, window name, storage, user agent or other attribute', f && !/SECRET/.test(f.src + JSON.stringify(f.attrs)))
  check('it fills its container from 280 px, rounded on the iframe itself', f && f.style.width === '100%' && f.style.minWidth === '280px' && f.style.borderRadius === '10px' && f.style.border === '0')
  // The height message: only from this frame, and clamped.
  const msg = h.listeners['win:message'][0]
  msg({ data: { posWidget: 1, h: 175.2 }, origin: 'null', source: f.contentWindow })
  check('the frame\'s height message sets its height', f.style.height === '176px', f.style.height)
  msg({ data: { posWidget: 1, h: 9999 }, origin: 'null', source: { other: true } })
  check('...a message from any other window is ignored', f.style.height === '176px')
  msg({ data: { posWidget: 1, h: 9999 }, origin: 'https://evil.example', source: f.contentWindow })
  check('...and one from any other origin', f.style.height === '176px')
  msg({ data: { posWidget: 1, h: 9999 }, origin: 'null', source: f.contentWindow })
  check('...and a height is clamped', f.style.height === '480px')
  // Mounted once: a second scan does not add a second frame.
  for (const g of h.listeners['doc:pos-widget:scan']) g()
  check('a second scan leaves a mounted card alone', h.made.length === 1)
}
{
  const h = fakeHost({ attrs: { 'data-chain': 'robinhood', 'data-address': '0x' + 'ab'.repeat(20) } })
  vm.runInNewContext(js, h.ctx)
  const u = new URL(h.made[0].src)
  check('by address: the chain, the address, the theme (auto) and the version', [...u.searchParams.keys()].sort().join(',') === 'address,chain,theme,v' && u.searchParams.get('theme') === 'auto' && u.searchParams.get('address') === '0x' + 'ab'.repeat(20))
}

{
  // The documented snippet is async and may run before the page is parsed: then it waits for DOMContentLoaded.
  const h = fakeHost({ attrs: { 'data-ticker': 'NVDA' }, readyState: 'loading' })
  vm.runInNewContext(js, h.ctx)
  check('run while the page is still loading, it mounts nothing yet', h.made.length === 0 && (h.listeners['doc:DOMContentLoaded'] || []).length === 1)
  h.listeners['doc:DOMContentLoaded'][0]()
  check('...and mounts the card once the page is parsed', h.made.length === 1)
}
{
  // A card the page has removed is dropped, and its messages do nothing.
  const h = fakeHost({ attrs: { 'data-ticker': 'NVDA' } })
  vm.runInNewContext(js, h.ctx)
  const f = h.made[0]
  f.isConnected = false
  h.listeners['win:message'][0]({ data: { posWidget: 1, h: 300 }, origin: 'null', source: f.contentWindow })
  check('a removed card\'s frame is not resized', f.style.height === '128px', f.style.height)
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('the model')
const A = '0xb200000000000000000000' + 'ab'.repeat(9)
const now0 = Date.parse('2026-11-27T12:00:00Z')
const okBody = { address: A, chain: 'base', listed: true, symbol: 'NVDAc', issuer: 'coinbase', registries_checked: ['coinbase:base'], checked_at: '2026-11-27T12:00:00Z', registry_age_s: 30, list_proof: { stale: false, read_at: '2026-11-27T11:59:30Z' } }
const args = widgetArgs(new URLSearchParams(`chain=base&address=${A}`))
const listed = widgetModel({ args, result: { status: 'ok', body: okBody }, origin: PROD, now: now0 })
check('a listed token on a fresh list is green, with symbol and issuer', listed.tone === 'green' && listed.state === 'listed' && listed.head === 'Issuer-listed' && /NVDAc · Coinbase · Base/.test(listed.detail))
check('...and its full checksummed address', listed.address === checksumAddress(A) && listed.address.length === 42)
const staleFlag = widgetModel({ args, result: { status: 'ok', body: { ...okBody, list_proof: { stale: true, read_at: '2026-11-27T11:59:00Z' } } }, origin: PROD, now: now0 })
check('a listed answer from a list whose last read failed is amber, never green', staleFlag.tone === 'amber' && staleFlag.state === 'stale' && /not fresh/.test(staleFlag.head), staleFlag.tone)
const staleAge = widgetModel({ args, result: { status: 'ok', body: { ...okBody, registry_age_s: 3600, list_proof: {} } }, origin: PROD, now: now0 })
check('...and one from a list older than the freshness window is amber too', staleAge.tone === 'amber' && staleAge.state === 'stale')
// Each list on its own cadence (issuers.mjs): Dinari's factory is read in full every 23 hours and checked for a change
// every 15 minutes, so a healthy Dinari list is up to a day old; Coinbase's list is read every few minutes.
{
  const D = '0x92ecf6' + 'cd'.repeat(17)
  const dArgs = widgetArgs(new URLSearchParams(`chain=base&address=${D}`))
  const dBody = (readAgoS, extra = {}) => ({ address: D, chain: 'base', listed: true, symbol: 'NVDA', issuer: 'dinari', registries_checked: ['coinbase:base', 'dinari:base'], checked_at: new Date(now0).toISOString(), registry_age_s: 30, list_proof: { issuer: 'dinari', stale: false, read_at: new Date(now0 - readAgoS * 1000).toISOString(), ...extra } })
  const dm = (body) => widgetModel({ args: dArgs, result: { status: 'ok', body }, origin: PROD, now: now0 })
  check('a Dinari list read 2 hours ago is fresh: green, by Dinari', listFreshS('base', 'dinari') === 24 * 3600 && dm(dBody(2 * 3600)).tone === 'green' && /Dinari/.test(dm(dBody(2 * 3600)).detail))
  check('...read 23 hours 59 minutes ago, still green; past 24 hours, amber', dm(dBody(24 * 3600 - 60)).tone === 'green' && dm(dBody(24 * 3600 + 60)).tone === 'amber' && dm(dBody(24 * 3600 + 60)).state === 'stale')
  check('...flagged stale (a read or a change check failed), amber however recent', dm(dBody(60, { stale: true })).tone === 'amber')
  check('...and the chain\'s own list past its window still amber (registry_age_s is the chain issuer\'s)', dm({ ...dBody(60), registry_age_s: REGISTRY_FRESH_S + 1 }).tone === 'amber')
  check('...a proof from another issuer\'s list never gets Dinari\'s window', dm({ ...dBody(2 * 3600), issuer: 'coinbase' }).tone === 'amber' && dm({ ...dBody(2 * 3600), list_proof: { ...dBody(2 * 3600).list_proof, issuer: undefined } }).tone === 'amber')
  check('...nor a Dinari proof on a chain Dinari is not co-listed on', listFreshS('robinhood', 'dinari') === REGISTRY_FRESH_S && listFreshS('base', 'nobody') === REGISTRY_FRESH_S && listFreshS('base', '__proto__') === REGISTRY_FRESH_S && listFreshS('base', null) === REGISTRY_FRESH_S)
  const cOld = widgetModel({ args, result: { status: 'ok', body: { ...okBody, list_proof: { issuer: 'coinbase', stale: false, read_at: new Date(now0 - (REGISTRY_FRESH_S + 60) * 1000).toISOString() } } }, origin: PROD, now: now0 })
  check('a Coinbase list read past 15 minutes is still amber', listFreshS('base', 'coinbase') === REGISTRY_FRESH_S && REGISTRY_FRESH_S === 900 && cOld.tone === 'amber' && cOld.state === 'stale')
  check('...and a Dinari read time a day ahead of our clock is no proof', dm(dBody(-86400)).tone === 'amber')
}
const unav = widgetModel({ args, result: { status: 'unavailable', body: { address: A } }, origin: PROD, now: now0 })
check('an answer that could not be given is amber', unav.tone === 'amber' && unav.head === 'Registry unavailable')
const imp = widgetModel({ args, result: { status: 'ok', body: { ...okBody, listed: false, symbol: 'NVDAc', impostor: { imitates_symbol: 'NVDAc' } } }, origin: PROD, now: now0 })
check('a look-alike is red, "Imitates" the listed symbol', imp.tone === 'red' && imp.head === 'Imitates NVDAc')
const nl = widgetModel({ args, result: { status: 'ok', body: { ...okBody, listed: false, registries_checked: ['coinbase:base'] } }, origin: PROD, now: now0 })
check('a token on no list is grey, "Not in the Coinbase registry"', nl.tone === 'grey' && nl.head === 'Not in the Coinbase registry')
check('a bad chain, address or ticker is amber and says how to embed it', ['chain=eth&ticker=NVDA', 'chain=base&address=0x12', 'chain=base&ticker=%3Cb%3E', 'chain=base', `chain=base&ticker=NVDA&address=${A}`].every((q) => { const m = widgetModel({ args: widgetArgs(new URLSearchParams(q)), origin: PROD, now: now0 }); return m.tone === 'amber' && m.address === null && m.error }))
check('lists that could not answer for a ticker are amber', widgetModel({ args: widgetArgs(new URLSearchParams('ticker=NVDA')), ticker: { unread: true }, origin: PROD, now: now0 }).tone === 'amber')
check('only a fresh "listed" is ever green', [listed, staleFlag, staleAge, unav, imp, nl].filter((m) => m.tone === 'green').length === 1)

console.log('the model: every way it cannot be sure is amber')
const M = (body, extra = {}) => widgetModel({ args, result: { status: 'ok', body: { ...okBody, ...body } }, origin: PROD, now: now0, ...extra })
const impBody = { listed: false, symbol: null, issuer: null, impostor: { imitates_symbol: 'NVDAc' } }
const nlBody = { listed: false, symbol: null, issuer: null }
const failedRead = { list_proof: { stale: true, read_at: '2026-11-27T11:59:00Z' } }
const oldRead = { registry_age_s: 3600, list_proof: { read_at: '2026-11-27T11:00:00Z' } }
check('a look-alike on a list whose last read failed is amber, never red', M({ ...impBody, ...failedRead }).tone === 'amber')
check('...on a list past the window, amber', M({ ...impBody, ...oldRead }).tone === 'amber')
check('a token on no list, from a failed read or an old list, is amber, never grey', M({ ...nlBody, ...failedRead }).tone === 'amber' && M({ ...nlBody, ...oldRead }).tone === 'amber')
check('an answer with no list age, a null one or a non-number one is amber', [undefined, null, '30', NaN, -1].every((v) => M({ registry_age_s: v }).tone === 'amber'))
check('a fresh age in an answer drawn after its list went old is amber (judged at the time it is drawn)', M({}, { now: now0 + 20 * 60e3 }).tone === 'amber')
check('a listed answer with no list_proof at all and a fresh age is green', M({ list_proof: undefined }).tone === 'green')
check('...with an unreadable read_at, the age decides: green', M({ list_proof: { read_at: 'not a time' } }).tone === 'green')
check('an ok answer on hold is amber, listed or flagged', M({ held: true }).tone === 'amber' && M({ ...impBody, held: true }).tone === 'amber' && widgetModel({ args: widgetArgs(new URLSearchParams('ticker=NVDA')), ticker: { address: A, held: true }, result: { status: 'ok', body: okBody }, origin: PROD, now: now0 }).tone === 'amber')
const other = '0x' + 'ee'.repeat(20)
const mixed = M({ address: other })
check('an answer about another address is amber, and the card names only the address asked', mixed.tone === 'amber' && mixed.address === checksumAddress(A))
check('...an answer about another chain is amber', M({ chain: 'robinhood' }).tone === 'amber')
check('an ok answer from no list read is amber, never grey', M({ ...nlBody, registries_checked: [] }).tone === 'amber' && M({ ...nlBody, registries_checked: undefined }).tone === 'amber' && widgetModel({ args, result: { status: 'ok' }, origin: PROD, now: now0 }).tone === 'amber')
check('a chain that is a property of every object is no chain', ['constructor', '__proto__', 'toString', 'hasOwnProperty'].every((c) => { const a = widgetArgs(new URLSearchParams(`chain=${c}&ticker=TSLA`)); const m = widgetModel({ args: a, origin: PROD, now: now0 }); return a.error === 'bad_chain' && m.tone === 'amber' && m.chain === null && !/function|native/.test(JSON.stringify(m)) }))
const tArgs = widgetArgs(new URLSearchParams('chain=base&ticker=ZZZ'))
const freshProof = { stale: false, read_at: new Date(now0 - 60e3).toISOString() }
check('a ticker no fresh list names exactly is grey', widgetModel({ args: tArgs, ticker: { refusal: 'ticker_not_exact' }, listProof: freshProof, origin: PROD, now: now0 }).tone === 'grey')
check('...but with no list proof, no read time, or a list read past the window at drawing time, amber: grey needs the proof green needs', [null, {}, { stale: false }, { read_at: 'x' }, { read_at: new Date(now0 - 16 * 60e3).toISOString() }].every((lp) => widgetModel({ args: tArgs, ticker: { refusal: 'ticker_not_exact' }, listProof: lp, origin: PROD, now: now0 }).tone === 'amber'))
check('...any other refusal, or a stale list behind it, is amber', widgetModel({ args: tArgs, ticker: { refusal: 'something_new' }, origin: PROD, now: now0 }).tone === 'amber' && widgetModel({ args: tArgs, ticker: { refusal: 'ticker_not_exact' }, listProof: { stale: true }, origin: PROD, now: now0 }).tone === 'amber')
check('...and it still counts the ticker\'s look-alikes', widgetModel({ args: tArgs, ticker: { refusal: 'ticker_not_exact' }, listProof: freshProof, lookalikes: { count: 2 }, origin: PROD, now: now0 }).lookalikes?.count === 2)
// A read time ahead of our clock proves nothing past a minute's skew: a collector a day fast must not keep a list fresh.
const ahead = new Date(now0 + 24 * 3600e3).toISOString()
check('a list read time a day ahead of our clock is no proof: grey by ticker and green both turn amber', widgetModel({ args: tArgs, ticker: { refusal: 'ticker_not_exact' }, listProof: { stale: false, read_at: ahead }, origin: PROD, now: now0 }).tone === 'amber' && M({ list_proof: { stale: false, read_at: ahead } }).tone === 'amber')
check('...while a few seconds ahead (two hosts\' clocks) is still believed', widgetModel({ args: tArgs, ticker: { refusal: 'ticker_not_exact' }, listProof: { stale: false, read_at: new Date(now0 + 20e3).toISOString() }, origin: PROD, now: now0 }).tone === 'grey' && M({ list_proof: { stale: false, read_at: new Date(now0 + 20e3).toISOString() } }).tone === 'green')
const lim = widgetModel({ args, limited: true, origin: PROD, now: now0 })
check('past the limit: amber, "Too many checks just now", never "not embedded correctly"', lim.tone === 'amber' && lim.head === 'Too many checks just now' && lim.error === WIDGET_RATE_LIMITED)
console.log('the model: another issuer, another chain')
const co = M({ issuer: 'ondo', symbol: 'TSLAon', registries_checked: ['coinbase:base', 'ondo:base'] })
check('a co-issuer\'s own listing on this chain is green, by that issuer', co.tone === 'green' && /TSLAon · Ondo · Base/.test(co.detail), co.detail)
const oc = M({ ...nlBody, listed_on_other_chain: { chain: 'robinhood', symbol: 'TSLA' } })
check('an issuer\'s token asked on the wrong chain is grey (never red), and says where it is listed', oc.tone === 'grey' && /TSLA's list on Robinhood Chain, not on Base/.test(oc.detail), oc.detail)

console.log('the frame escapes everything it prints')
{
  const evil = '"><script>alert(1)</script><b x="'
  const html = widgetFrame({ ...listed, head: evil, detail: evil, address: evil, tone: 'x" onload="y', checked_at: evil, site: PROD + '/"><i>', passport: PROD + '/"><i>', lookalikes: { count: evil, window_days: evil, url: evil } }, { theme: evil })
  const body = html.replace(/<script>[\s\S]*?<\/script>/, '')
  check('no markup from any field reaches the page', !/<b x=|<i>|<script>alert|onload="y/.test(body) && /data-theme="auto"/.test(html))
  check('...the tone is one of four, or amber', /class="c amber"/.test(html))
}
check('a wrong embed never asks again; a card past the limit, or an ambiguous ticker, backs off to 5 minutes', ['chain=eth&ticker=NVDA', 'chain=base&address=0x12', 'chain=base&ticker=%3Cb%3E', `chain=base&ticker=NVDA&address=${A}`].every((q) => widgetFrame(widgetModel({ args: widgetArgs(new URLSearchParams(q)), origin: PROD, now: now0 })).includes('data-refresh="0"')) && widgetFrame(lim).includes('data-refresh="300"') && widgetFrame(widgetModel({ args: tArgs, ticker: { refusal: 'ticker_ambiguous' }, origin: PROD, now: now0 })).includes('data-refresh="300"'))
check('...a stale or unavailable card asks again in a minute', widgetFrame(staleFlag).includes('data-refresh="60"') && widgetFrame(unav).includes('data-refresh="60"'))
check('a look-alike list too old to count shows as unreadable, never as 0', (() => { const m = widgetModel({ args: widgetArgs(new URLSearchParams('chain=base&ticker=NVDA')), ticker: { address: A }, result: { status: 'ok', body: okBody }, lookalikes: { error: 'stale' }, origin: PROD, now: now0 }); return m.lookalikes.unavailable === true && m.lookalikes.count === null && /cannot be read just now/.test(widgetFrame(m)) && !/<b>0<\/b>/.test(widgetFrame(m)) })())
check('the frame asks again: every 5 minutes for a verdict, every minute when amber', widgetFrame(listed).includes(`data-refresh="${WIDGET_REFRESH_S.verdict}"`) && widgetFrame(unav).includes(`data-refresh="${WIDGET_REFRESH_S.amber}"`) && WIDGET_REFRESH_S.verdict === 300 && WIDGET_REFRESH_S.amber === 60 && /location\.reload\(\)/.test(widgetFrame(listed)) && /visibilityState==='hidden'/.test(widgetFrame(listed)))

{
  // The frame's own reload code, run: what a card does with data-refresh is what the script does, not what the
  // attribute says. A fake document, timers that are recorded and never fire by themselves, a window.name that lives
  // across "reloads" as it does in a browser.
  const runFrame = (html, { name = '', random = 0.5, hidden = false } = {}) => {
    const js = (html.match(/<script>([\s\S]*?)<\/script>/) || [])[1]
    const body = (html.match(/<body([^>]*)>/) || [])[1] || ''
    const attr = (k) => { const m = new RegExp(`\\s${k}(?:="([^"]*)")?(?=\\s|$)`).exec(body); return m ? (m[1] ?? '') : null }
    const timers = [], listeners = []
    const out = { timers, reloads: 0 }
    const card = { getBoundingClientRect: () => ({ height: 120 }) }
    const document = {
      visibilityState: hidden ? 'hidden' : 'visible',
      body: { getAttribute: (k) => attr(k), hasAttribute: (k) => attr(k) != null },
      querySelector: (q) => q === '.c' ? card : null,
      getElementById: () => null,
      addEventListener: (t, f) => listeners.push([t, f]),
      removeEventListener: (t, f) => { const i = listeners.findIndex((l) => l[0] === t && l[1] === f); if (i >= 0) listeners.splice(i, 1) },
    }
    const ctx = {
      document, name,
      location: { reload: () => { out.reloads++ } },
      parent: { postMessage: () => {} },
      setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length },
      addEventListener: () => {},
      Math: Object.create(Math, { random: { value: () => random } }),
    }
    ctx.window = ctx
    vm.runInNewContext(js, ctx)
    out.name = () => ctx.name
    out.fire = () => { const t = timers.shift(); t.f() }
    out.show = () => { document.visibilityState = 'visible'; listeners.filter((l) => l[0] === 'visibilitychange').forEach((l) => l[1]()) }
    return out
  }
  const embeds = ['chain=eth&ticker=NVDA', 'chain=base&address=0x12', 'chain=base&ticker=%3Cb%3E', `chain=base&ticker=NVDA&address=${A}`, 'chain=base']
  const runs = embeds.map((q) => runFrame(widgetFrame(widgetModel({ args: widgetArgs(new URLSearchParams(q)), origin: PROD, now: now0 }))))
  check('the frame\'s own code, run: a wrong embed (data-refresh 0) sets no timer and never reloads, at any random draw', runs.every((r) => r.timers.length === 0 && r.reloads === 0) &&
    [0, 0.999].every((x) => { const r = runFrame(widgetFrame(widgetModel({ args: widgetArgs(new URLSearchParams('chain=eth')), origin: PROD, now: now0 })), { random: x }); return r.timers.length === 0 && r.reloads === 0 }))
  check('...nor does a refresh no number or no sane number of seconds, should one ever be served', ['0', '-5', 'x', 'Infinity', '1e9'].every((v) => { const r = runFrame(widgetFrame(listed).replace(/data-refresh="\d+"/, `data-refresh="${v}"`)); return r.timers.length === 0 && r.reloads === 0 }))
  const v = runFrame(widgetFrame(listed))
  check('...a verdict sets one timer, reloads only when it fires, once', v.timers.length === 1 && v.reloads === 0 && (v.fire(), v.reloads === 1))
  const h = runFrame(widgetFrame(listed), { hidden: true })
  h.fire()
  check('...and while the page is hidden waits for the reader to look', h.reloads === 0 && (h.show(), h.reloads === 1))
  const lo = (m, x) => runFrame(widgetFrame(m), { random: x }).timers[0].ms
  const J = WIDGET_REFRESH_JITTER
  check('every wait is spread at random, ±20%: cards drawn in one second do not ask in one second', J === 0.2 &&
    [[listed, 300], [unav, 60]].every(([m, s]) => Math.abs(lo(m, 0) - s * 1e3 * (1 - J)) < 1 && Math.abs(lo(m, 0.999999) - s * 1e3 * (1 + J)) < 1 && lo(m, 0.25) !== lo(m, 0.75)))
  // A card past the limit: refused again, it waits twice as long, to a cap; an answer starts it over.
  const lim2 = widgetModel({ args, limited: true, origin: PROD, now: now0 })
  let name = ''
  const waits = []
  for (let i = 0; i < 5; i++) { const r = runFrame(widgetFrame(lim2), { name }); waits.push(Math.round(r.timers[0].ms / 1e3)); name = r.name() }
  check('a card past the limit backs off: 300 s, 600, 1200, then stays at the cap', JSON.stringify(waits) === JSON.stringify([300, 600, 1200, 1200, 1200]) && WIDGET_BACKOFF_MAX === 2, JSON.stringify(waits))
  const back = runFrame(widgetFrame(listed), { name })
  check('...and once an answer comes, the next refusal starts at 300 s again', back.name() === '' && Math.round(back.timers[0].ms / 1e3) === 300 && Math.round(runFrame(widgetFrame(lim2), { name: back.name() }).timers[0].ms / 1e3) === 300)
  check('...only a card past the limit backs off: an ambiguous ticker or an amber card keeps its period whatever window.name says', [widgetModel({ args: tArgs, ticker: { refusal: 'ticker_ambiguous' }, origin: PROD, now: now0 }), unav].every((m) => { const r = runFrame(widgetFrame(m), { name: 'pos-wait:2' }); return Math.round(r.timers[0].ms / 1e3) === refreshOf(m) && r.name() === '' }))
  check('...and a window.name that is not ours is left alone', runFrame(widgetFrame(listed), { name: 'host-frame' }).name() === 'host-frame' && runFrame(widgetFrame(lim2), { name: 'host-frame' }).name() === 'pos-wait:0')
}

console.log('the look-alike count: the free window only')
const day = 86400e3
const items = [
  { address: '0x' + '11'.repeat(20), registry_address: A, ticker: 'NVDA', first_seen_at: new Date(now0 - 1 * day).toISOString() },
  { address: '0x' + '12'.repeat(20), registry_address: '0x' + '99'.repeat(20), ticker: 'NVDA', first_seen_at: new Date(now0 - 13 * day).toISOString() },
  { address: '0x' + '13'.repeat(20), registry_address: A, ticker: 'NVDA', first_seen_at: new Date(now0 - (WIDGET_WINDOW_DAYS + 1) * day).toISOString() },
  { address: '0x' + '14'.repeat(20), registry_address: '0x' + '98'.repeat(20), ticker: 'TSLA', first_seen_at: new Date(now0 - 1 * day).toISOString() },
]
check(`it counts look-alikes of this token first seen in the last ${WIDGET_WINDOW_DAYS} days, no older`, lookalikeCount(items, { address: A, ticker: 'NVDA', now: now0 }).count === 2)
check('a list that cannot be given is no count', lookalikeCount(null, { address: A, ticker: 'NVDA', now: now0 }).error === 'unavailable')
check(`a list not written in the last ${WIDGET_LOOKALIKE_STALE_H} hours is no count (its 0 could be a stalled collector)`, lookalikeCount([], { ticker: 'NVDA', now: now0, generatedAt: new Date(now0 - (WIDGET_LOOKALIKE_STALE_H + 1) * 3600e3).toISOString() }).error === 'stale' && lookalikeCount([], { ticker: 'NVDA', now: now0, generatedAt: null }).error === 'stale' && lookalikeCount([], { ticker: 'NVDA', now: now0, generatedAt: new Date(now0 - 3600e3).toISOString() }).count === 0)
check('by ticker alone (no issuer token), it counts by ticker', lookalikeCount(items, { ticker: 'TSLA', now: now0 }).count === 1)

// ---------------------------------------------------------------------------------------------------------------------
console.log('the server')
const IMP = '0x' + '44'.repeat(20)
const R = '0x' + 'cc'.repeat(20)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const [c, its] of [['base', [{ address: IMP, symbol: 'NVDAc', name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: A, first_seen_at: '2026-11-26T00:00:00Z' }]], ['robinhood', []]]) {
  fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-11-27T06:00:00Z', chain: c, counts: {}, items: its }))
}
let down = false
const ok = (body) => ({ ok: true, status: 200, json: async () => body })
const fetchImpl = async (url) => {
  const u = String(url)
  if (down && u.startsWith(COINBASE_URL)) throw new Error('down')
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-11-27T10:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
let t = now0
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { enabled: false }, roots, fetchImpl, now: () => t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), publicOrigin: PROD })
const { port } = await app.start(0, '127.0.0.1')
const get = (p, h = {}) => fetch(`http://127.0.0.1:${port}/stocks${p}`, { headers: h })
const cc = (r) => r.headers.get('cache-control')

try {
  const s1 = await get('/widget.js'), s2 = await get('/widget@1.js')
  const b1 = await s1.text(), b2 = await s2.text()
  check('/widget.js and /widget@1.js serve the same script', s1.status === 200 && s2.status === 200 && b1 === b2 && /^text\/javascript/.test(s1.headers.get('content-type')))
  check('...to any origin (CORS *, cross-origin resource policy), as SRI needs', s1.headers.get('access-control-allow-origin') === '*' && s1.headers.get('cross-origin-resource-policy') === 'cross-origin')
  check('...and set no cookie', !s1.headers.get('set-cookie'))

  const f = await get(`/widget/frame?v=1&chain=base&address=${A}&theme=dark`)
  const fh = await f.text()
  check('the frame for a listed token is green, with the full checksummed address and a copy button', f.status === 200 && /class="c green"/.test(fh) && fh.includes(checksumAddress(A)) && /data-copy/.test(fh), f.status)
  check('...no shortened address anywhere in it', !/0x[0-9a-fA-F]{3,8}(?:…|\.\.\.)/.test(fh))
  const csp = f.headers.get('content-security-policy') || ''
  check('any site may frame it: frame-ancestors *, no X-Frame-Options', /frame-ancestors \*/.test(csp) && !f.headers.get('x-frame-options') && f.headers.get('cross-origin-resource-policy') === 'cross-origin')
  check('...its own CSP loads nothing: default-src none, style and script by hash only', /default-src 'none'/.test(csp) && /style-src 'sha256-[A-Za-z0-9+/=]+'/.test(csp) && /script-src 'sha256-[A-Za-z0-9+/=]+'/.test(csp) && !/unsafe-inline|https?:/.test(csp))
  {
    const h256 = (x) => crypto.createHash('sha256').update(x, 'utf8').digest('base64')
    const st = (fh.match(/<style>([\s\S]*?)<\/style>/) || [])[1], sc = (fh.match(/<script>([\s\S]*?)<\/script>/) || [])[1]
    check('...the hashes match its one style and one script', st != null && sc != null && csp.includes(`'sha256-${h256(st)}'`) && csp.includes(`'sha256-${h256(sc)}'`))
  }
  check('...its style loads nothing: no url(), no @import, no address', (() => { const st = (fh.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || 'x url('; return !/url\(|@import|https?:/.test(st) })())
  check('...it loads nothing from anyone: no src, no stylesheet link, and every link is ours, in a new tab without referrer', !/\ssrc=|<link/.test(fh) && [...fh.matchAll(/href="([^"]+)"/g)].every((m) => m[1].startsWith(PROD + '/')) && [...fh.matchAll(/<a /g)].length === [...fh.matchAll(/rel="noopener noreferrer"/g)].length)
  check('...it sets no cookie and is kept a minute at most, in the reader\'s browser only', !f.headers.get('set-cookie') && cc(f) === 'private, max-age=60', cc(f))
  check('...and the theme asked for is the page\'s', /<html lang="en" data-theme="dark">/.test(fh))

  const fi = await (await get(`/widget/frame?chain=base&address=${IMP}`)).text()
  check('a look-alike\'s frame is red, "Imitates NVDAc"', /class="c red"/.test(fi) && fi.includes('Imitates NVDAc') && fi.includes(checksumAddress(IMP)))
  const ft = await (await get('/widget/frame?chain=base&ticker=NVDA&theme=light')).text()
  check('by ticker: the issuer\'s token, green, with its look-alikes counted and linked', /class="c green"/.test(ft) && /<b>1<\/b> look-alike seen in 14 days/.test(ft) && ft.includes(`href="${PROD}/token/NVDA"`))
  check('...and never the look-alike\'s address in the frame', !ft.toLowerCase().includes(IMP.slice(2)))
  // The route's own list proof, not a hand-made one: a ticker no fresh list names is drawn grey from what the server
  // really passes (its read time, on its clock), so grey can be drawn in production at all.
  const fz = await (await get('/widget/frame?chain=base&ticker=ZZZQ')).text()
  check('by ticker, a ticker no list names: grey from the route\'s real list proof', /class="c grey"/.test(fz) && fz.includes('ZZZQ'), (fz.match(/<b class="h">[^<]*/) || [])[0])
  const fx = await get('/widget/frame?chain=base&ticker=%22%3E%3Cb%3E&theme=%22%3E%3Ci%3E')
  const fxh = await fx.text()
  check('a hostile theme or ticker comes back as nothing: no markup, the theme auto, amber', fx.status === 200 && !/<b>|<i>|%3C/i.test(fxh.replace(/<b>\d+<\/b>/g, '')) && /data-theme="auto"/.test(fxh) && /class="c amber"/.test(fxh))
  const fc = await get('/widget/frame?chain=constructor&ticker=TSLA')
  check('?chain=constructor is a bad chain, not a 500', fc.status === 200 && /class="c amber"/.test(await fc.text()))
  const fb = await (await get('/widget/frame?chain=base&address=0x12')).text()
  check('a malformed address is amber, with no address printed', /class="c amber"/.test(fb) && !/<code id="addr"/.test(fb))

  const j = await get('/api/widget?chain=base&ticker=NVDA')
  const jb = await j.json()
  check('/api/widget gives the same verdict as JSON, to any origin', j.status === 200 && j.headers.get('access-control-allow-origin') === '*' && jb.state === 'listed' && jb.tone === 'green' && jb.address === checksumAddress(A) && jb.lookalikes.count === 1 && jb.lookalikes.window_days === WIDGET_WINDOW_DAYS)
  check('...kept a minute at most, in the reader\'s browser only, with no search engine listing it', cc(j) === 'private, max-age=60' && j.headers.get('x-robots-tag') === 'noindex' && /^application\/json/.test(j.headers.get('content-type')))
  check('...and never a look-alike\'s address, its own words or a buyer', !JSON.stringify(jb).includes(IMP.slice(2)) && !/buyer|wallet|deployer/.test(JSON.stringify(jb)))

  console.log('a read failed: the last good list is never green')
  down = true; t += 6 * 60e3
  await app.refreshAll()
  const fs2 = await get(`/widget/frame?chain=base&address=${A}`)
  const fs2h = await fs2.text()
  check('the frame for a listed token on the last good copy of a failed read is amber, not green', /class="c amber"/.test(fs2h) && !/class="c green"/.test(fs2h) && fs2h.includes('Issuer list not fresh'))
  check('...and is not stored', cc(fs2) === 'no-store', cc(fs2))
  const jr2 = await get(`/api/widget?chain=base&ticker=NVDA`)
  const js2 = await jr2.json()
  check('...nor by ticker, nor as JSON', js2.tone === 'amber')
  check('...an amber JSON answer is a 200, not stored', jr2.status === 200 && cc(jr2) === 'no-store', `${jr2.status} ${cc(jr2)}`)
  const ja = await get(`/api/widget?chain=base&address=${IMP}`)
  const jab = await ja.json()
  check('...and a look-alike on that list is amber too, never red', jab.tone === 'amber' && cc(ja) === 'no-store')
  t += 30 * 60e3
  await app.refreshAll()
  const fs3h = await (await get(`/widget/frame?chain=base&address=${A}`)).text()
  check('past the freshness window: amber still', /class="c amber"/.test(fs3h) && !/class="c green"/.test(fs3h))
  down = false; t += 60e3
  await app.refreshAll()

  console.log('its own limit')
  let last = null
  for (let i = 0; i <= WIDGET_PER_MIN; i++) last = await get(`/api/widget?chain=base&address=${A}`)
  const lb = await last.json()
  check(`past ${WIDGET_PER_MIN} a minute from one address: 429, amber, not stored`, last.status === 429 && lb.tone === 'amber' && cc(last) === 'no-store', `${last.status}`)
  check('...and it says so: "Too many checks just now", error rate_limited', lb.head === 'Too many checks just now' && lb.error === WIDGET_RATE_LIMITED)
  const lf = await get(`/widget/frame?chain=base&address=${A}`)
  const lfh = await lf.text()
  check('...the frame past the limit too: 429, an amber card that says so, not stored, still frameable', lf.status === 429 && /class="c amber"/.test(lfh) && lfh.includes('Too many checks just now') && /<body data-refresh="300" data-backoff>/.test(lfh) && cc(lf) === 'no-store' && /frame-ancestors \*/.test(lf.headers.get('content-security-policy') || ''))
  const v = await get(`/verify?chain=base&address=${A}`)
  check('...which takes nothing from the API\'s own minute', v.status === 200)

  console.log('the demo page')
  t += 61e3
  const p = await get('/widget')
  const ph = await p.text()
  check('/widget shows the snippet with the SRI of the script this server serves', p.status === 200 && ph.includes(sriOf(b1)) && ph.includes(`${PROD}/widget@1.js`))
  check('...which is the frozen version 1 the docs publish: the hash of the bytes the route serves, the pinned one and the docs\' agree', sriOf(b1) === V1_SRI_PROD && 'sha384-' + crypto.createHash('sha384').update(Buffer.from(b1, 'utf8')).digest('base64') === V1_SRI_PROD && read('../docs/how-to/embed-the-widget.md').includes(V1_SRI_PROD) && (read('../docs/how-to/embed-the-widget.md').match(/sha384-[A-Za-z0-9+/=]+/g) || []).every((h) => h === V1_SRI_PROD))
  check('...and the demo page shows that same hash and no other', (ph.match(/sha384-[A-Za-z0-9+/=]+/g) || []).length > 0 && (ph.match(/sha384-[A-Za-z0-9+/=]+/g) || []).every((h) => h === V1_SRI_PROD))
  check('...and its snippet and live cards ask for NVDAc, never the bare NVDA (Dinari\'s symbol on Base)', /data-ticker=(&quot;|")NVDAc\1/.test(ph) && !/data-ticker=(&quot;|")NVDA\1/.test(ph) && (ph.match(/data-ticker=(?:&quot;|")NVDAc/g) || []).length >= 3)
  check('...and lets its own live cards frame in: frame-src \'self\'', /frame-src 'self'/.test(p.headers.get('content-security-policy') || ''))
  check('...three live cards, at 280, 400 and 640 px', ['wg-w280', 'wg-w400', 'wg-w640'].every((c) => ph.includes(c)) && (ph.match(/data-pos-widget/g) || []).length >= 3)
  check('...never the word "checker"', !/checker/i.test(ph))
} finally {
  await app.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('the docs and the kill switch')
const how = read('../docs/how-to/embed-the-widget.md')
const sri = sriOf(widgetScript(PROD))
check('the how-to publishes the SRI hash of the script as served at proofofstock.com', how.includes(sri), sri)
check('...and the /widget page does not promise what the error log can break: no "never your page\'s URL", the Referer caveat as the how-to says it', (() => { const pg = read('./stocks-widget-page.mjs'); return !/never your page's URL|never your page\\'s URL/.test(pg) && /The frame is asked for with no Referer; the script tag sends none only with/.test(pg) && /The frame is asked for with no Referer; the script tag\s+sends none only with/.test(how) })())
check('...the CSP a host must allow', /script-src https:\/\/proofofstock\.com/.test(how) && /frame-src https:\/\/proofofstock\.com/.test(how))
check('the demo and the how-to name Coinbase\'s NVDAc, never the bare NVDA that is Dinari\'s symbol on Base', !/data-ticker="NVDA"/.test(how) && how.includes('data-ticker="NVDAc"') && /`NVDA` there is Dinari's, whose symbol it is exactly/.test(how))
check('...every state the card can take', ['Issuer-listed', 'Imitates', 'Not in the', 'Registry unavailable', 'Issuer list not fresh'].every((s) => how.includes(s)))
{
  // The privacy text promises what the web server keeps: these lines turn red if the log format, the error log's level
  // or the rotation changes without the text.
  const conf = read('../deployment/nginx/proofofstock.xyz.conf'), rot = read('../deployment/nginx/logrotate-proofofstock')
  const page = read('./stocks-widget-page.mjs')
  const noComments = conf.replace(/'[^']*'|#[^\n]*/g, (m) => m[0] === '#' ? '' : m)
  // Every log_format, all its quoted parts (a format may run over lines), and the variables in it, $name or ${name}.
  const formats = Object.fromEntries([...noComments.matchAll(/log_format\s+(\w+)((?:\s*'[^']*')+)\s*;/g)].map((m) => [m[1], [...m[2].matchAll(/'([^']*)'/g)].map((q) => q[1]).join('')]))
  const PATH_ONLY = ['remote_addr', 'time_local', 'request_method', 'uri', 'server_protocol', 'status', 'body_bytes_sent']
  const varsOf = (f) => [...f.matchAll(/\$\{?(\w+)\}?/g)].map((m) => m[1])
  const args = (d) => [...noComments.matchAll(new RegExp(`(?:^|[;{}\\s])${d}\\s+([^;]*);`, 'g'))].map((m) => m[1].trim().split(/\s+/))
  const logs = args('access_log')
  const bad = logs.filter((a) => !(a[0] === 'off' || (a.length >= 2 && formats[a[1]] && varsOf(formats[a[1]]).every((x) => PATH_ONLY.includes(x)))))
  check('...what it says the web server keeps holds: every access_log names a format that writes the path and nothing but allowed fields (never the query, Referer, cookie or body), or is off', formats.pos_access && formats.pos_access.includes('$uri') && logs.length > 0 && bad.length === 0 && how.includes('never the query'), JSON.stringify(bad.slice(0, 3)))
  // Each server block, found by its braces (quoted strings skipped), must set an access_log at its own level, so no
  // location in it falls back to nginx's own combined format.
  const servers = []
  {
    const src = noComments.replace(/'[^']*'/g, (m) => ' '.repeat(m.length))
    for (const m of src.matchAll(/(?:^|[;{}\s])server\s*\{/g)) {
      let depth = 0, k = m.index + m[0].length - 1, top = ''
      for (; k < src.length; k++) {
        const c = src[k]
        if (c === '{') { depth++; if (depth === 1) continue }
        if (c === '}') { depth--; if (depth === 0) break }
        if (depth === 1) top += c
      }
      servers.push(top)
    }
  }
  check('...and every server block sets one at its own level, so none falls back to nginx\'s own combined format', servers.length > 0 && servers.every((t) => /(?:^|[;\s])access_log\s+[^;]+;/.test(t)), `${servers.length} servers, ${servers.filter((t) => !/(?:^|[;\s])access_log\s/.test(t)).length} without`)
  // Each server block sets its own error_log too: one without it inherits the host's (another file, another rotation,
  // nginx's default level), which no check here would see.
  const noErrorLog = servers.filter((t) => !/(?:^|[;\s])error_log\s+[^;]+;/.test(t)).length
  check('...and every server block sets its own error_log, so none writes to the host\'s log under the host\'s rotation', servers.length > 0 && noErrorLog === 0, `${noErrorLog} of ${servers.length} without`)
  // The error log does write the whole request line, with the host and the Referer (a failure at the server, a refusal
  // for too many requests or connections), at nginx's default level, and the conf keeps that level for its own
  // operations. So the texts must say so, unless every server pins its error log at crit or above and the conf has no
  // limit_conn or limit_req at all (their refusals log at info to error only: nginx takes no higher level for them). A
  // server with no error_log of its own counts as the default level.
  const QUIET = ['crit', 'alert', 'emerg']
  const errs = args('error_log')
  const loud = (d) => { const lv = args(d).map((x) => x[0]); return lv.length === 0 || lv.some((x) => !QUIET.includes(x)) }
  const errorKeepsQuery = errs.length === 0 || noErrorLog > 0 || errs.some((a) => !QUIET.includes(a[1] || 'error')) ||
    (/(?:^|[;\s])limit_conn\s/.test(noComments) && loud('limit_conn_log_level')) || (/(?:^|[;\s])limit_req\s/.test(noComments) && loud('limit_req_log_level'))
  // Each clause in the error-log sentence itself, not a word anywhere in the text: the one sentence that names the error
  // log and the query.
  const errSentence = (t) => (/[^.]*error log[^.]*query included[^.]*\./.exec(t.replace(/\s+/g, ' ')) || [''])[0]
  const said = (t) => { const s = errSentence(t); return /too many requests or connections/.test(s) && /query included/.test(s) && /the reader's IP address, the host it was sent to and, when the browser sent one, the Referer \(the page it came from\)/.test(s) }
  const legal = read('../docs/legal.md')
  const legalSaid = /that line does hold the whole link, the search with it, the address your browser came from, the site's name it was sent to and, when your browser sent one, the page you came from\./.test(legal.replace(/\s+/g, ' ')) && /itself, or is refused for too many requests or connections at once/.test(legal.replace(/\s+/g, ' '))
  check('...and where the error log keeps the query, the how-to, the /widget page and the legal page say so: the whole line, the host, the Referer, failures and refusals for too many requests or connections', !errorKeepsQuery || (said(how) && said(page) && legalSaid), `errorKeepsQuery=${errorKeepsQuery} how=${said(how)} page=${said(page)} legal=${legalSaid}`)
  // The rotation: comments are not rules; daily and nothing finer or coarser; rotate 2; and it rotates every file the
  // conf logs to, so no log keeps the host's default retention.
  const rotRules = rot.replace(/#[^\n]*/g, '')
  const rotated = new Set(rotRules.split(/\{/)[0].split(/\s+/).filter(Boolean))
  const logPaths = [...new Set([...logs.filter((a) => a[0] !== 'off').map((a) => a[0]), ...errs.map((a) => a[0])])]
  check('...kept three days (daily, rotate 2), as it says', /(?:^|\n)\s*daily\b/.test(rotRules) && !/\b(hourly|weekly|monthly|yearly)\b/.test(rotRules) && (rotRules.match(/\brotate\s+\d+/g) || []).join() === 'rotate 2' && how.includes('three days'), [...rotRules.matchAll(/\brotate\s+\d+/g)].join())
  check('...for every file the conf logs to, access and error alike', logPaths.length > 0 && logPaths.every((p) => rotated.has(p)), JSON.stringify(logPaths.filter((p) => !rotated.has(p))))
}
check('...and it is in the docs index', read('../docs/README.md').includes('(how-to/embed-the-widget.md)'))
check('nowhere the word "checker"', !/checker/i.test(how + read('./stocks-widget.mjs') + read('./stocks-widget-page.mjs')))
check('the kill switch blocks the frame while tripped (it carries a verdict), not the script', isBlocked('/widget/frame') && isBlocked('/api/widget') && !isBlocked('/widget.js') && !isBlocked('/widget'))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
process.exit(0)
