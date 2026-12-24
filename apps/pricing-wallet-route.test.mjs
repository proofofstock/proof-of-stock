// @ts-check
// apps/pricing-wallet-route.test.mjs: what /pricing's route 1 for the 30-day key ("You, with a wallet") promises is what
// the wallet route really does once a payment settles (coordinator, 22.12: "verify on a test server what the wallet
// route shows after payment; if the key does not appear on the page, say what actually happens").
//
// A real server with the key on sale (the payment module is a stand-in that settles: nothing real is paid). The Buy
// script, apps/stocks-web/buy-key.js as the site serves it, runs against the order card /impostors renders, with a
// wallet stand-in that signs; it asks the real /api/key30 for its 402, pays, and the test reads what the page then
// shows. /pricing's route 1 must say what was seen: the key shown on that page, once, with a Copy button.
//
// Run: node apps/pricing-wallet-route.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { createStocksWeb } from './stocks-web.mjs'
import { KEY_RE, readKeysFile, hashKey } from './partner-keys.mjs'
import { addressOfKey } from '../evm/core/stocks/evm-tx.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const PAY_TO = '0xd68824b1386B5DF3c8503DEfEA9085EE23ab4B6F'
const PAYER = addressOfKey(Buffer.alloc(32, 0x11)).toLowerCase()
const REF = 'a7'.repeat(16)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pricing-wallet-'))
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const keysDir = path.join(tmp, 'keys')
fs.mkdirSync(keysDir)

/** @type {(string | undefined)[]} */
const settled = []
/** A stand-in x402 module that settles every payment it is handed, as the key30 offer. */
const x402 = () => ({
  enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: () => 0, passActive: () => false, passRateOf: () => null,
  accepts: (/** @type {{ resource: string, error: string }} */ { resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  offers: { pass: { usd: 0.01, atomic: '10000' }, key30: { usd: 50, atomic: '50000000' }, case: { usd: 0.05, atomic: '50000' } },
  network: { v1: 'base', v2: 'eip155:8453', chainId: 8453, testnet: false, usdc: USDC },
  payTo: PAY_TO,
  offerAcceptsV2: (/** @type {string} */ o, /** @type {{ resource: string, error: string, extensions?: object }} */ { resource, error, extensions }) => (o === 'key30' || o === 'pass' ? { x402Version: 2, error, resource: { url: resource }, ...(extensions ? { extensions } : {}), accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: o === 'pass' ? '10000' : '50000000', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo: PAY_TO, maxTimeoutSeconds: 120, extra: { name: 'USD Coin', version: '2' } }] } : null),
  // The stand-in settles every payment it is handed: a confirmed settlement of the key30 offer, from the wallet that signed.
  purchase: async (/** @type {string} */ raw, /** @type {string} */ k, /** @type {{ name?: string } | undefined} */ offer) => { settled.push(offer && offer.name); return { ok: true, header: 'r', headerV2: 'r2', offer: offer && offer.name, ref: REF, payer: PAYER } },
})

// Cast: the server's JSDoc names only some of its options, and this hands it test-only ones (glama, signals).
const app = createStocksWeb(/** @type {any} */ ({ listLocks: false, roots, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module: x402, signals: { dir: keysDir, keysDir: keysDir + '-owner', key30KeysDir: keysDir } }))
const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
const o = `http://127.0.0.1:${port}/stocks`
try {
  const page = await (await fetch(`${o}/impostors`, { headers: { accept: 'text/html' } })).text()
  const boxTag = (page.match(/<div class="ir-buy"[^>]*>/) || [''])[0]
  /** @param {string} n @returns {string | null} */
  const attr = (n) => (new RegExp(`${n}="([^"]*)"`).exec(boxTag) || [])[1] ?? null
  check('/impostors renders the order card with the Buy button (the key is on sale here)', Boolean(boxTag) && attr('data-buy-key') === 'api/key30', boxTag.slice(0, 120))
  const src = (page.match(/<script src="(buy-key\.js\?v=[0-9a-f]+)" defer><\/script>/) || [])[1]
  const js = await (await fetch(`${o}/${src || 'buy-key.js'}`)).text()

  // The order card as the script sees it: the elements it reads, each starting as the page renders it (hidden).
  /** A stand-in element the page script reads and writes. @returns {any} */
  const el = () => ({ hidden: true, disabled: false, textContent: '', listeners: {}, classList: { toggle () {} },
    addEventListener (/** @type {string} */ t, /** @type {() => unknown} */ f) { this.listeners[t] = f }, getAttribute () { return null }, querySelector () { return null } })
  /** @type {Record<string, any>} */
  const parts = { '[data-buy]': el(), '[data-buy-status]': el(), '[data-buy-out]': el(), '[data-key]': el(), '[data-copy-key]': el(), '[data-start-session]': el(), '[data-session-out]': el(), '[data-session]': el(), '[data-copy-session]': el() }
  parts['[data-buy]'].hidden = false
  const fold = { open: false }
  const box = { getAttribute: attr, querySelector: (/** @type {string} */ q) => parts[q] ?? null, closest: (/** @type {string} */ q) => (q === 'details[data-key-offer]' ? fold : null) }
  const wallet = { request: async (/** @type {{ method: string }} */ { method }) => {
    if (method === 'eth_requestAccounts') return [PAYER]
    if (method === 'eth_chainId') return '0x2105'
    if (method === 'eth_signTypedData_v4') return '0x' + 'ab'.repeat(65)
    throw new Error('unexpected ' + method)
  } }
  /** @type {Map<string, string>} */
  const store = new Map()
  const ctx = vm.createContext({ document: { querySelector: (/** @type {string} */ q) => (q === '[data-buy-key]' ? box : null) },
    window: { ethereum: wallet, sessionStorage: { getItem: (/** @type {string} */ k) => store.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {unknown} */ v) => store.set(k, String(v)), removeItem: (/** @type {string} */ k) => store.delete(k) }, location: { hash: '' }, addEventListener: () => {} },
    fetch: (/** @type {string} */ u, /** @type {RequestInit | undefined} */ init) => fetch(`${o}/${u}`, init), crypto: globalThis.crypto, TextEncoder, btoa, navigator: {}, setTimeout: (/** @type {() => void} */ f) => setImmediate(f), clearTimeout: () => {}, Promise, Date, JSON, Math, Number, String, Uint8Array, Error })
  vm.runInContext(js, ctx)
  await parts['[data-buy]'].listeners.click()
  for (let i = 0; i < 200 && store.size; i++) await new Promise((r) => setImmediate(r))

  const key = parts['[data-key]'].textContent
  const said = parts['[data-buy-status]'].textContent
  const rec = readKeysFile(keysDir).keys.find((/** @type {any} */ k) => k.paid_ref === REF)
  check('the payment settles as the key30 offer through the real /api/key30', settled.includes('key30'), JSON.stringify(settled))
  check('right after settlement the key appears on the page: in its box, unhidden, with the Copy button beside it', KEY_RE.test(key) && parts['[data-buy-out]'].hidden === false && Boolean(parts['[data-copy-key]']) && fold.open === true, `${KEY_RE.test(key)} ${parts['[data-buy-out]'].hidden}`)
  check('...said to be shown once, to copy now; the Buy button gone', /Paid\. Here is your key, shown once: copy it now\./.test(said) && parts['[data-buy]'].hidden === true, said)
  check('...and it is the key the server wrote for that payment (its hash), kept nowhere in the tab', Boolean(rec) && rec.hash === hashKey(key) && ![...store.values()].some((v) => v.includes(key)))

  const pricing = await (await fetch(`${o}/pricing`, { headers: { accept: 'text/html' } })).text()
  // v4 (owner, 22.12) words it in one line; the line must still send the reader to the place where the key was just
  // shown: the Impostor Report's #key30 order card, the one this run paid through.
  const way1Html = (/<div class="pr-ways">[\s\S]*?<p>(<b>In a browser:<\/b>[\s\S]*?)<\/p>/.exec(pricing) || [])[1] || ''
  const way1 = way1Html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')
  const impostors = await (await fetch(`${o}/impostors`, { headers: { accept: 'text/html' } })).text()
  check('/pricing route 1 sends the reader to where the key was shown: the Impostor Report\'s #key30 card, a wallet, one payment',
    way1 === 'In a browser: buy on the Impostor Report. Your wallet signs each one-hour session by hand.' && way1Html.includes('<a href="impostors#key30">Impostor Report</a>') && /id="key30"[^>]*>[\s\S]*data-buy-key/.test(impostors), way1)
} finally {
  await app.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
