// @ts-check
// apps/verify-only-pay.test.mjs: a chain served for verify alone (apps/stocks-verify-only.mjs) and money. A refusal never
// takes a payment, a unit of a key or a use of a pass, however the call is written and whoever sends it; an answer is
// charged as on every chain; and an answer that a payment was taken for is given, even when the chain's state turned while
// the payment settled. Through the site, over /verify and MCP, one address and many. Synthetic fixtures only, no network.
//
// Run: node apps/verify-only-pay.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { keyOf } from '../scripts/lib/test-mint.mjs'

process.env.STP_CHAIN_BSC = '1' // read once, when the chain table is loaded: before any import of it
process.env.STP_CHAIN_SOLANA = '1'
const { createStocksWeb, FREE_PER_MINUTE } = await import('./stocks-web.mjs')
const { VERIFY_ONLY_CONFIG } = await import('./stocks-verify-only.mjs')
const { COINBASE_URL } = await import('../evm/core/stocks/registries.mjs')
const { decodeKey } = await import('../evm/core/stocks/base58.mjs')
const { newListingHoldMs } = await import('../evm/core/stocks/listing-hold.mjs')
const { verifyOnlyChains } = await import('../evm/core/stocks/chains.mjs')
const { newKey, writeKeysFile } = await import('./partner-keys.mjs')

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 500) : '')
  console.log(line); stopAtExpect(line)
}
const hex = (/** @type {number} */ n) => '0x' + n.toString(16).padStart(40, '0')
const LISTED_BASE = '0xb200000000000000000000' + 'ab'.repeat(9)
const MINTER = keyOf(7)
const FACTS = { paused: false, default_account_state: 'initialized', transfer_hook: null, permanent_delegate: null, multiplier: 1, next_multiplier: 1, next_at: 0 }
let slot = 1000
/** The same letters in another case, and still an address. @param {string} k */
const otherCase = (k) => [...k].map((c, i) => k.slice(0, i) + (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()) + k.slice(i + 1)).find((s) => s !== k && decodeKey(s)) || ''
/** The chains, how an address is written on each, and what its reader adds to a reading. @type {Record<string, { at: (n: number) => string, more: () => object, config: object }>} */
const WORLD = {
  bsc: { at: (n) => hex(n + 0x1000), more: () => ({}), config: {} },
  solana: { at: (n) => keyOf(n + 20), more: () => ({ mintAuthority: MINTER, slot: ++slot, facts: FACTS }), config: { readWallets: async () => new Set([MINTER]) } },
}

let clock = Date.parse('2026-12-01T12:00:00Z')
const row = (/** @type {string} */ address, /** @type {string} */ symbol) => ({ address, symbol, trading_halted: null, trading_halted_basis: 'not_reported' })
/** Number 1 is listed and as the list says; number 2 is listed and another token on the chain, so it is held. */
let worked = 0 // answers worked out for a listed address
const config = Object.fromEntries(Object.entries(WORLD).map(([chain, w]) => [chain, { ...VERIFY_ONLY_CONFIG[chain], ...w.config,
  factsOf: (/** @type {any[]} */ ...a) => { worked++; const own = /** @type {any} */ (VERIFY_ONLY_CONFIG[chain]).factsOf; return own ? own(...a) : null },
  readTokens: async (/** @type {any} */ { addresses, onFacts = () => {} }) => {
    const all = new Map(addresses.map((/** @type {string} */ x) => [x, { exists: true, symbol: x === w.at(2) ? 'ZZZ' : 'EXx', by: 'node', ...w.more() }]))
    onFacts(all)
    return all
  } }]))
let listUp = true
const readers = () => ({
  xstocks: async (/** @type {unknown} */ _f, /** @type {{ chainId: number }} */ { chainId }) => { if (!listUp) throw new Error('down'); const chain = Object.keys(WORLD).find((c) => VERIFY_ONLY_CONFIG[c].chainId === chainId) ?? ''; return [row(WORLD[chain].at(1), 'EXx'), row(WORLD[chain].at(2), 'EXx')] },
  ondo: async () => { if (!listUp) throw new Error('down'); return [row(hex(0x99), 'EXon')] },
})
const fetchImpl = async (/** @type {unknown} */ url) => (String(url).startsWith(COINBASE_URL)
  ? new Response(JSON.stringify({ tokens: [{ contract_address: LISTED_BASE, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] }))
  : new Response('{}', { status: 503 }))

const tmp = tempDir('verify-only-pay-')
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const keysDir = path.join(tmp, 'keys')
const keyFor = Object.fromEntries(['http', 'mcp', 'obo'].flatMap((k) => Object.keys(WORLD).map((c) => [k + c, newKey({ name: `${k} ${c}`, unitsPerMinute: 4, now: clock })])))
writeKeysFile(keysDir, { keys: Object.values(keyFor).map((k) => k.record) })
// The payment module's stand-in: every payment is taken and counted, and `settling` runs while it settles.
const passes = new Map(), taken = { n: 0 }
/** @type {() => Promise<void>} */
let settling = async () => {}
const x402Module = () => ({
  enabled: true, wallet: hex(2), priceUsd: 0.01, passMinutes: 10, passRate: 120, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: (/** @type {string} */ k) => passes.get(k) || 0, passActive: (/** @type {string} */ k) => clock < (passes.get(k) || 0), passRateOf: () => 120,
  accepts: (/** @type {any} */ { resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  purchase: async (/** @type {unknown} */ _h, /** @type {string} */ k) => { taken.n++; await settling(); passes.set(k, clock + 600e3); return { ok: true, header: 'r' } },
})
const app = createStocksWeb(/** @type {any} */ ({ listLocks: false, roots, now: () => clock, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module, signals: { dir: keysDir }, verifyOnly: { config, readers } }))
const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
const site = `http://127.0.0.1:${port}/stocks`
let ips = 0
const newIp = () => `198.18.${20 + Math.floor(ips / 250)}.${(ips++ % 250) + 1}`
const PAY = { 'x-payment': 'e30=' }
/** @typedef {{ status: number, j: any, t: string }} Answer */
/** @param {string} p @param {Record<string, string>} h @returns {Promise<Answer>} */
const get = async (p, h) => { const r = await fetch(site + p, { headers: h }); const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (_) {} return { status: r.status, j, t } }
/** @param {unknown} args @param {Record<string, string>} h @param {string} [name] @returns {Promise<Answer>} */
const mcp = async (args, h, name = 'verify_stock_tokens') => { const r = await fetch(`${site}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...h }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); const t = await r.text(); return { status: r.status, j: JSON.parse(t), t } }
/** A client with `left` units of its free minute left. @param {number} left */
const client = async (left) => { const h = { 'x-real-ip': newIp() }; for (let i = left; i < FREE_PER_MINUTE; i++) await get('/api/status', h); return h }
const answered = (/** @type {Answer} */ r) => r.status === 200 && !r.j.error && r.j.result?.isError !== true
const listed = (/** @type {Answer} */ r) => answered(r) && (r.j.result ? r.j.result.structuredContent?.results?.[0] ?? r.j.result.structuredContent : r.j.results?.[0] ?? r.j).listed === true
/** Refused by this chain's own words: not by the limit, and not by an offer. */
const refused = (/** @type {Answer} */ r) => (r.j.jsonrpc ? r.status === 200 && (r.j.result?.isError === true || r.j.error?.code === -32602) : r.status === 503 || r.status === 400)
const said = (/** @type {Answer} */ r) => `${r.status} ${r.t.slice(0, 260)} taken ${taken.n}`

try {
  check('every chain served for verify alone is walked here', verifyOnlyChains().join() === Object.keys(WORLD).join())
  {
    // No request reaches this today: a refusal gets as far as the gate only with a key, and the gate answers a key before it
    // looks at a payment. So the word is looked for where it is said, for the day that order changes.
    const src = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
    check('the gate that answers a refusal of these chains is told that it sells nothing', src.includes('limitGate(req, res, { cors, noPay: Boolean(vo), ...o })') && /const refuseEarly = async \(body, status = 400, headers = \{\}\) => \{ if \(earlyAllowed\(req, res, 1\) \|\| !\(await limitGate\(req, res, \{ units: 1, cors, keyRead: sentKey, noPay: true \}\)\)\)/.test(src))
  }
  await app.refreshAll(); await app.verifyOnlyRefresh()
  clock += newListingHoldMs() + 60e3
  const renew = async () => { listUp = true; clock += 16 * 60e3; await app.refreshAll(); await app.verifyOnlyRefresh() }
  await renew()

  for (const [chain, { at }] of Object.entries(WORLD)) {
    const strangers = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => at(i + 100))
    const GOOD = at(1), HELD = at(2)
    const one = (/** @type {string} */ x, more = '') => `/api/verify?chain=${chain}&address=${x}${more}`, many = (/** @type {string[]} */ xs, more = '') => `/api/verify?chain=${chain}&addresses=${xs.join()}${more}`
    /** Every way to ask for what this chain does not answer. @type {Array<[string, (h: Record<string, string>) => Promise<Answer>]>} */
    const REFUSALS = [
      ['one held address', (h) => get(one(HELD), h)], ['a batch with a held address', (h) => get(many([GOOD, HELD]), h)], ['a paid-size batch with a held address', (h) => get(many([...strangers(60), HELD]), h)],
      ['a signed verdict', (h) => get(one(GOOD, '&signed=1'), h)], ['a signed batch', (h) => get(many([GOOD], '&signed=1'), h)], ['a receipt', (h) => get(one(GOOD, '&receipt=1'), h)],
      ['MCP, one held address', (h) => mcp({ chain, addresses: [HELD] }, h)], ['MCP, a batch with a held address', (h) => mcp({ chain, addresses: [...strangers(30), HELD] }, h)],
      ['MCP, a batch that names the chain by another word', (h) => mcp({ network: chain, addresses: [...strangers(30), HELD] }, h)], ['MCP, a signed verdict', (h) => mcp({ chain, addresses: [GOOD], signed: true }, h)],
      ['MCP, a passport of a listed address', (h) => mcp({ chain, address: GOOD }, h, 'get_stock_passport')], ['MCP, a batch on a chain this server has no word for', (h) => mcp({ chain: `${chain} mainnet two`, addresses: strangers(31) }, h)],
    ]
    if (chain === 'solana') {
      REFUSALS.splice(6, 0, ['a listed address in another letter case', (h) => get(one(otherCase(GOOD)), h)], ['a batch with one', (h) => get(many([GOOD, otherCase(GOOD)]), h)])
      REFUSALS.push(['MCP, a batch with a listed address in another letter case', (h) => mcp({ network: chain, addresses: [...strangers(30), otherCase(GOOD)] }, h)])
    }
    const HTTP = REFUSALS.filter(([what]) => !what.startsWith('MCP'))
    /** Every way to ask for an answer, with its cost in units. @type {Array<[string, (h: Record<string, string>) => Promise<Answer>, number]>} */
    const ANSWERS = [
      ['one address', (h) => get(one(GOOD), h), 1], ['a batch', (h) => get(many([GOOD, ...strangers(30)]), h), 4], ['a paid-size batch', (h) => get(many([GOOD, ...strangers(60)]), h), 7],
      ['MCP, one address', (h) => mcp({ chain, addresses: [GOOD] }, h), 1], ['MCP, a batch', (h) => mcp({ chain, addresses: [GOOD, ...strangers(30)] }, h), 4],
      ['MCP, a batch that names the chain by another word', (h) => mcp({ network: chain, addresses: [GOOD, ...strangers(30)] }, h), 4],
    ]

    const g = await get(one(GOOD), { 'x-real-ip': newIp() }), l = await get(one(HELD), { 'x-real-ip': newIp() })
    check(`${chain}: the one address is listed, and the other held by the chain`, listed(g) && l.status === 503 && l.j.reason === 'chain_mismatch', said(g) + ' | ' + said(l))

    console.log(`${chain}: a refusal takes nothing`)
    for (const [what, ask] of REFUSALS) {
      for (const left of [0, 1]) {
        const h = await client(left)
        taken.n = 0
        const r = await ask({ ...h, ...PAY })
        check(`${chain}, ${what}, ${left ? 'one unit of the free minute left' : 'the free minute used up'}: refused, and the payment sent with it is not taken`, refused(r) && taken.n === 0, said(r))
      }
    }
    for (const word of [chain.toUpperCase(), ` ${chain} `, 'BNB Chain', 'Solana Mainnet', 56, 'sol', undefined]) {
      const h = await client(1)
      taken.n = 0
      const r = await mcp({ chain: word, addresses: strangers(31) }, { ...h, ...PAY })
      check(`${chain}, MCP, a batch with the chain written ${JSON.stringify(word)}: answered, or refused with the payment not taken`, answered(r) || (refused(r) && taken.n === 0), said(r))
    }
    {
      const h = await client(0)
      worked = 0
      const offer = await get(many([GOOD, ...strangers(60)]), h), unpaid = worked
      worked = 0; taken.n = 0
      const r = await get(many([GOOD, ...strangers(60)]), { ...h, ...PAY })
      check(`${chain}, a paid-size batch: its answers are worked out once, with a payment and without`, offer.status === 402 && unpaid === 1 && listed(r) && taken.n === 1 && worked === 1, `${offer.status} ${unpaid}, then ${worked} ${said(r)}`)
    }
    {
      const h = { 'x-real-ip': newIp(), 'x-pos-key': keyFor['http' + chain].key, ...PAY }
      taken.n = 0
      const all = []
      for (const [, ask] of HTTP) all.push(await ask(h))
      check(`${chain}, a key: every refusal of /verify is given, and none takes a unit or the payment`, all.every(refused) && taken.n === 0, all.map((r) => r.status).join())
      const after = []
      for (let i = 0; i < 5; i++) after.push((await get(one(GOOD), h)).status)
      check(`${chain}, a key: its minute is whole after them, and each answer takes one unit`, after.join() === '200,200,200,200,429' && taken.n === 0, after.join())
      const m = { 'x-real-ip': newIp(), 'x-pos-key': keyFor['mcp' + chain].key, ...PAY }
      const three = [await mcp({ chain, addresses: [...strangers(30), HELD] }, m), await mcp({ network: chain, addresses: [...strangers(30), HELD] }, m), await mcp({ chain, addresses: [HELD] }, m)]
      const last = [answered(await mcp({ chain, addresses: [GOOD] }, m)), (await mcp({ chain, addresses: [GOOD] }, m)).status]
      check(`${chain}, a key over MCP: a refused batch takes the call's own unit and none of its addresses'`, three.every(refused) && last.join() === 'true,429' && taken.n === 0, three.map((r) => r.status).join() + ' then ' + last.join())
      const o = { 'x-real-ip': newIp(), 'x-pos-key': keyFor['obo' + chain].key, 'x-pos-on-behalf-of': 'not a token!', ...PAY }
      const odd = [await get(one(HELD), o), await get(many([HELD]), o)]
      check(`${chain}, a key with a malformed on-behalf-of header: its 400, and the payment is not taken`, odd.every((r) => r.status === 400 && !/held/.test(r.t)) && taken.n === 0, odd.map(said).join(' | '))
      const u = { 'x-real-ip': newIp(), 'x-pos-key': 'pos_unknown', ...PAY }
      const none = [await get(one(HELD), u), await get(many([...strangers(60), HELD]), u), await mcp({ chain, addresses: [HELD] }, u)]
      check(`${chain}, a key this server does not hold: its 401, and the payment is not taken`, none.every((r) => r.status === 401) && taken.n === 0, none.map(said).join(' | '))
    }
    {
      const h = { ...await client(0), ...PAY }
      await get(one(GOOD), h)
      taken.n = 0
      let ok = true
      for (let i = 0; i < 21; i++) for (const [, ask] of HTTP) ok = refused(await ask(h)) && ok
      const r = await get(one(GOOD), h)
      check(`${chain}, a live pass: more refusals than its minute has units, then an answer, and no second payment`, ok && listed(r) && taken.n === 0, said(r))
    }

    console.log(`${chain}: an answer is charged as before`)
    for (const [what, ask, units] of ANSWERS) {
      const big = what === 'a paid-size batch'
      const spent = await client(0)
      const offer = await ask(spent)
      taken.n = 0
      const r = await ask({ ...spent, ...PAY })
      check(`${chain}, ${what}, the free minute used up: the offer without a payment, one payment taken with one, and the answer`, offer.status === 402 && listed(r) && taken.n === 1, `${offer.status} then ${said(r)}`)
      if (big) continue
      taken.n = 0
      const exact = await client(units), f = await ask({ ...exact, ...PAY }), next = await get('/api/find?chain=base&q=nvda', exact)
      check(`${chain}, ${what}, within the free minute: answered, its units counted, and the payment is not taken`, listed(f) && next.status === 402 && taken.n === 0, `${said(f)} then ${next.status}`)
    }

    console.log(`${chain}: the state turns while the payment settles`)
    for (const [what, ask] of ANSWERS) {
      const h = { ...await client(what.startsWith('MCP, a batch') ? 1 : 0), ...PAY }
      taken.n = 0
      settling = async () => { listUp = false; clock += 61 * 60e3; await app.verifyOnlyRefresh() }
      const r = await ask(h)
      settling = async () => {}
      const now = await get(one(GOOD), { 'x-real-ip': newIp() })
      check(`${chain}, ${what}: the list grew too old meanwhile, and what was paid for is still given`, listed(r) && taken.n === 1 && now.status === 503, `${said(r)} then ${now.status}`)
      await renew()
    }
  }
} finally { await app.stop() }

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
