// @ts-check
// apps/solana-verify.test.mjs: Solana with its switch on, beside BNB Chain, through the site: /verify, the batch, the
// badge, MCP, /api/list and the state route. The issuer's list alone decides "listed", the mint only holds, an address
// keeps its letter case all the way, and no request is charged and then refused. Synthetic fixtures only.
//
// Run: node apps/solana-verify.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { mintBytes, keyOf } from '../scripts/lib/test-mint.mjs'

process.env.STP_CHAIN_SOLANA = '1' // read once, when the chain table is loaded: before any import of it
process.env.STP_CHAIN_BSC = '1'
const { createStocksWeb, FREE_PER_MINUTE } = await import('./stocks-web.mjs')
const { createVerifyOnly, VERIFY_ONLY_CONFIG } = await import('./stocks-verify-only.mjs')
const { XSTOCKS_URL, XSTOCKS_WALLETS_URL } = await import('../evm/core/stocks/xstocks.mjs')
const { COINBASE_URL } = await import('../evm/core/stocks/registries.mjs')
const { readMints, SOLANA_NODES } = await import('./solana-mint-reader.mjs')
const { TOKEN_2022_PROGRAM, MINT_FACTS_FRESH_MS } = await import('../evm/core/stocks/token-2022.mjs')
const { decodeKey } = await import('../evm/core/stocks/base58.mjs')
const { LOCK_FRESH_MS } = await import('../evm/core/stocks/chain-lock.mjs')
const { newListingHoldMs } = await import('../evm/core/stocks/listing-hold.mjs')
const { chainsFor, verifyOnlyChains } = await import('../evm/core/stocks/chains.mjs')

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 500) : '')
  console.log(line); stopAtExpect(line)
}
const hex = (/** @type {number} */ n) => '0x' + n.toString(16).padStart(40, '0')
const [GOOD, WRONG, EMPTY, FOREIGN, ALIEN, NOBODY, ODD, TURNED, COPY, STATEFUL] = Array.from({ length: 10 }, (_, i) => keyOf(i + 60))
// The same letters in another case, and still an address: another one, that no list names.
const otherCase = (/** @type {string} */ k) => [...k].map((c, i) => k.slice(0, i) + (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()) + k.slice(i + 1)).find((s) => s !== k && decodeKey(s)) || ''
const OTHER_CASE = otherCase(GOOD), WRONG_CASE = otherCase(WRONG)
const MINTER = keyOf(7), LISTED_BASE = '0xb200000000000000000000' + 'ab'.repeat(9)

// ── The world: the issuer's list and its wallets, Solana's nodes, Coinbase's list. ──
let clock = Date.parse('2026-12-01T12:00:00Z')
const asset = (/** @type {number} */ n, /** @type {string} */ sol, bsc = hex(n + 5000)) => ({ id: `id-${n}`, symbol: `EX${n}x`, name: `Example ${n} xStock`, isin: 'CH0000000001', underlyingSymbol: `EX${n}`, underlyingIsin: 'US0000000001', isTradingHalted: false, trading: { isTradingHalted: false }, deployments: [{ network: 'BinanceSmartChain', chainId: 56, address: bsc }, { network: 'Solana', chainId: null, address: sol }] })
const assets = [asset(1, GOOD), asset(2, WRONG), asset(3, EMPTY), asset(4, FOREIGN), asset(5, ALIEN), asset(6, NOBODY), asset(7, ODD), asset(8, TURNED), asset(9, STATEFUL),
  ...Array.from({ length: 100 }, (_, i) => asset(100 + i, keyOf(i + 100)))]
/** What each mint is, where it is not the list's own symbol under the issuer's minter. @type {Record<string, any>} */
const mints = { [WRONG]: { symbol: 'EX9x' }, [EMPTY]: null, [ALIEN]: { mintAuthority: keyOf(33) }, [NOBODY]: { mintAuthority: null }, [COPY]: { symbol: 'EX1x' },
  [STATEFUL]: { paused: true, state: 2, hook: keyOf(5), delegate: null, scale: { now: 1, next: 2, at: BigInt(clock / 1000 + 90 * 86400) } } }
const symbolOf = new Map(assets.map((a) => [a.deployments[1].address, a.symbol]))
/** @type {Array<{ address: string, networkType: string }>} */
let wallets = [{ address: hex(9), networkType: 'Evm' }, { address: MINTER, networkType: 'Svm' }]
let nodesUp = true, walletsUp = true, slot = 1000
/** @type {{ list: number[], wallets: number, nodes: Array<[string, string[]]>, other: string[] }} */
const asked = { list: [], wallets: 0, nodes: [], other: [] }
const NODE_URLS = new Set(SOLANA_NODES.map((n) => n.url))
const fetchImpl = /** @type {typeof fetch} */ (/** @type {unknown} */ (async (/** @type {unknown} */ url, /** @type {any} */ o) => {
  const u = String(url), json = (/** @type {unknown} */ body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (u === XSTOCKS_WALLETS_URL) { asked.wallets++; return walletsUp ? json({ nodes: wallets }) : json({}, 503) }
  if (u.startsWith(XSTOCKS_URL)) {
    const q = new URL(u).searchParams, page = Number(q.get('page') ?? 0), size = Number(q.get('pageSize'))
    asked.list.push(size)
    return json({ nodes: assets.slice(page * size, (page + 1) * size), page: { currentPage: page, hasNextPage: (page + 1) * size < assets.length } })
  }
  if (NODE_URLS.has(u)) {
    const { params } = JSON.parse(o.body)
    asked.nodes.push([u, params[0]])
    if (!nodesUp) return json({}, 503)
    return json({ jsonrpc: '2.0', id: 1, result: { context: { slot: ++slot }, value: params[0].map((/** @type {string} */ k) => {
      if (mints[k] === null) return null
      const b = mintBytes(k, { symbol: symbolOf.get(k) ?? 'EXx', ...mints[k] })
      return { owner: k === FOREIGN ? keyOf(6) : TOKEN_2022_PROGRAM, data: [(k === ODD ? b.subarray(0, 200) : b).toString('base64'), 'base64'] }
    }) } })
  }
  if (u.startsWith(COINBASE_URL)) return json({ tokens: [{ contract_address: LISTED_BASE, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] })
  asked.other.push(u)
  return json({}, 503)
}))

// The nodes' pace is the reader's own suite's; here nothing waits. BNB Chain's contracts are its own suite's: unread here.
const config = { bsc: { ...VERIFY_ONLY_CONFIG.bsc, readTokens: async () => new Map() }, solana: { ...VERIFY_ONLY_CONFIG.solana, readTokens: (/** @type {any} */ o) => readMints({ ...o, sleep: async () => {} }) } }

const tmp = tempDir('solana-')
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const passes = new Map(), state = { purchases: 0 }
const x402Module = () => ({
  enabled: true, wallet: hex(2), priceUsd: 0.01, passMinutes: 10, passRate: 120, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: (/** @type {string} */ k) => passes.get(k) || 0, passActive: (/** @type {string} */ k) => clock < (passes.get(k) || 0), passRateOf: () => 120,
  accepts: (/** @type {any} */ { resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  purchase: async (/** @type {unknown} */ _h, /** @type {string} */ k) => { state.purchases++; passes.set(k, clock + 600e3); return { ok: true, header: 'r' } },
})
let ips = 0
const newIp = () => `198.18.7.${++ips}`

const app = createStocksWeb(/** @type {any} */ ({ listLocks: false, roots, now: () => clock, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module, signals: { dir: path.join(tmp, 'keys') }, verifyOnly: { config } }))
const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
const site = `http://127.0.0.1:${port}/stocks`
/** @param {string} p @param {Record<string, string>} [h] @returns {Promise<{ status: number, j: any, t: string }>} */
const get = async (p, h = {}) => { const r = await fetch(site + p, { headers: { 'x-real-ip': newIp(), ...h } }); const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (_) {} return { status: r.status, j, t } }
const verify = (/** @type {string} */ address, chain = 'solana') => get(`/api/verify?chain=${chain}&address=${address}`)
/** @param {string | null} name @param {any} args @param {Record<string, string>} [h] @returns {Promise<{ j: any, out: any, lead: string, isError: boolean }>} */
const mcp = async (name, args = {}, h = {}) => { const r = await fetch(`${site}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': newIp(), ...h }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: name === null ? 'tools/list' : 'tools/call', params: name === null ? {} : { name, arguments: args } }) }); const j = await r.json(); return { j, out: j?.result?.structuredContent, lead: j?.result?.content?.[0]?.text || '', isError: j?.result?.isError === true || Boolean(j?.error) } }
const later = async (/** @type {number} */ ms) => { clock += ms; await app.refreshAll(); await app.verifyOnlyRefresh() }

try {
  console.log('the lists, read once for both chains')
  check('Solana verifies and does nothing else, beside BNB Chain', chainsFor('verify').join() === 'base,robinhood,bsc,solana' && verifyOnlyChains().join() === 'bsc,solana' && chainsFor('simulate').join() === 'base,robinhood')
  await app.verifyOnlyRefresh()
  // The list has two pages of a hundred, and page 0 is asked for once more without a number; then the second read by ninety.
  check('the first read, twice over other page edges, is one read for the two chains', asked.list.join() === '100,100,100,90,90,90', asked.list.join())
  const w = await verify(GOOD)
  check('a list seen for the first time waits the new-listing window', w.status === 503 && w.j.held === true && !('listed' in w.j), w.t)
  asked.list = []
  await later(newListingHoldMs() + 60e3)
  check('...and every read after it is one too', asked.list.join() === '100,100,100', asked.list.join())

  console.log('/verify')
  {
    const { status, j } = await verify(GOOD)
    check('a mint on the xStocks list, as the issuer made it: listed', status === 200 && j.listed === true && j.issuer === 'xstocks' && j.symbol === 'EX1x' && j.chain === 'solana' && j.address === GOOD, JSON.stringify(j))
    check('the code says issuer listed, and the action asks a human', j.code === 'issuer_listed' && j.action === 'ask_human')
    check('the mint\'s own state is told as facts, with when it was read', JSON.stringify(j.chain_facts) === JSON.stringify({ read_at: new Date(clock).toISOString(), slot: j.chain_facts.slot, paused: false, default_account_state: 'initialized', transfer_hook: false, transfer_hook_program: null, permanent_delegate: true, permanent_delegate_address: keyOf(9), multiplier: 1, multiplier_pending: false, next_multiplier: null, next_multiplier_at: null }) && j.chain_facts.slot > 1000, JSON.stringify(j.chain_facts))
    const page = fs.readFileSync(new URL('../deployment/SOLANA.md', import.meta.url), 'utf8')
    check('every fact is a field the text to publish explains', Object.keys(j.chain_facts).every((k) => page.includes(`\`${k}\``)), Object.keys(j.chain_facts).filter((k) => !page.includes(`\`${k}\``)).join())
    const s = (await verify(STATEFUL)).j
    check('paused, frozen by default, a hook, a pending multiplier: facts, and still listed', s.listed === true && s.chain_facts.paused === true && s.chain_facts.default_account_state === 'frozen' && s.chain_facts.transfer_hook_program === keyOf(5) && s.chain_facts.permanent_delegate === false && s.chain_facts.multiplier_pending === true && s.chain_facts.next_multiplier === 2, JSON.stringify(s.chain_facts))
    const c = (await verify(COPY)).j
    check('a look-alike with the issuer\'s symbol and every authority is not listed', c.listed === false && c.code === 'not_listed' && c.chain_facts === null, JSON.stringify(c))
    const o = await verify(OTHER_CASE)
    check('the listed address in another letter case: no verdict, told that the case was changed, and the listed one is not named', OTHER_CASE.toLowerCase() === GOOD.toLowerCase() && o.status === 400 && o.j.code === 'bad_arguments' && /letter case of this address was changed/.test(o.j.error) && !('listed' in o.j) && !o.t.includes(GOOD), o.t)
    check('...a held one the same, and an address like no listed one has its verdict', (await verify(WRONG_CASE)).status === 400 && (await verify(COPY)).j.listed === false)
    check('"not listed" names an issuer whose own list is not read here', /Ondo among them/.test(c.coverage_note) && c.coverage_verdict === 'definite', c.coverage_note)
    const lines = [...assets.map((a) => a.deployments[1].address)].sort().map((x) => x + '\n').join('')
    check('the proof hashes the addresses as they are written, and says so', j.list_proof.addresses_sha256.endsWith(createHash('sha256').update(lines).digest('hex')) && /as written/.test(JSON.stringify(j.list_proof)) && !/lowercase/.test(JSON.stringify(j.list_proof)), JSON.stringify(j.list_proof))
    const list = await get(`/api/list/${j.list_proof.registry_hash.slice('sha256:'.length)}/addresses`)
    check('...and the list is served under its hash, letter for letter', list.status === 200 && list.t === lines, list.t.slice(0, 200))
    const b = (await verify(hex(5001), 'bsc'))
    check('BNB Chain answers for its own, with none of Solana\'s fields', b.j.reason === 'chain_unread' && !('chain_facts' in (await verify(hex(1), 'bsc')).j), b.t)
    const base = (await verify(hex(1), 'base')).j
    check('Base\'s own answer carries none of them', !('chain_facts' in base) && !('not_available_on_chain' in base))
  }

  console.log('what holds a listed mint')
  {
    const [wrong, empty, foreign, alien, nobody, odd] = await Promise.all([WRONG, EMPTY, FOREIGN, ALIEN, NOBODY, ODD].map((x) => verify(x)))
    const held = (/** @type {{ status: number, j: any }} */ r, /** @type {string} */ reason) => r.status === 503 && r.j.reason === reason && r.j.held === true && !('listed' in r.j)
    check('another symbol on the chain: held, and the chain\'s symbol is never shown', held(wrong, 'chain_mismatch') && !wrong.t.includes('EX9x'), wrong.t)
    check('no account at the address: held', held(empty, 'chain_mismatch'), empty.t)
    check('an account of another program: held', held(foreign, 'chain_mismatch'), foreign.t)
    check('a mint authority the issuer does not publish: held', held(alien, 'mint_authority_mismatch') && /mint authority/.test(alien.j.error), alien.t)
    check('no mint authority at all: held', held(nobody, 'mint_authority_mismatch'), nobody.t)
    check('an account that does not read: held as unread', held(odd, 'chain_unread'), odd.t)
    const vo = (await get('/api/status/verify-only')).j.chains
    check('the state route counts each reason, and says when the wallets were read', vo.map((/** @type {any} */ x) => x.chain).join() === 'bsc,solana' && vo[1].held.mint_authority_mismatch === 2 && vo[1].held.chain_mismatch === 3 && vo[1].held.chain_unread === 1 && Date.parse(vo[1].issuer_wallets_read_at) > 0 && !('issuer_wallets_read_at' in vo[0]), JSON.stringify(vo.map((/** @type {any} */ x) => x.held)))
    check('/api/status keeps its two chains', Object.keys((await get('/api/status')).j).join() === 'base,robinhood')
  }

  console.log('nothing is charged and then refused')
  {
    const ip = newIp()
    for (let i = 0; i < FREE_PER_MINUTE; i++) await get('/api/status', { 'x-real-ip': ip })
    const paid = { 'x-real-ip': ip, 'x-payment': 'e30=' }
    /** @type {Array<[string, string, number]>} */
    const refusals = [
      ['an EVM address asked on Solana', `/api/verify?chain=solana&address=${hex(5001)}`, 400], ['a Solana address asked on BNB Chain', `/api/verify?chain=bsc&address=${GOOD}`, 400], ['a Solana address asked on Base', `/api/verify?chain=base&address=${GOOD}`, 400],
      ['one of them in a batch', `/api/verify?chain=solana&addresses=${GOOD},${hex(5001)}`, 400], ['the reverse in a batch', `/api/verify?chain=bsc&addresses=${hex(5001)},${GOOD}`, 400], ['a listed address in another letter case', `/api/verify?chain=solana&address=${OTHER_CASE}`, 400], ['one of those in a batch', `/api/verify?chain=solana&addresses=${GOOD},${OTHER_CASE}`, 400],
      ['base58 that is no 32 bytes', `/api/verify?chain=solana&address=${GOOD.slice(0, -2)}`, 400],
      ['a held mint', `/api/verify?chain=solana&address=${ALIEN}`, 503], ['a batch with a held mint', `/api/verify?chain=solana&addresses=${GOOD},${WRONG}`, 503],
      ['a signed verdict', `/api/verify?chain=solana&address=${GOOD}&signed=1`, 400], ['a receipt', `/api/verify?chain=solana&address=${GOOD}&receipt=1`, 400],
      ['a passport', `/api/passport?chain=solana&address=${GOOD}`, 400], ['a ticker search', '/api/find?chain=solana&q=EX1', 400], ['the look-alikes', '/api/impostors?chain=solana', 400], ['the history', '/api/history/cases?chain=solana', 400],
      ['a simulation', `/api/simulate?chain=solana&token=${GOOD}&usd=25`, 400], ['a buy check', `/api/check_before_buy?chain=solana&token=${GOOD}&usd=25`, 400],
    ]
    for (const [what, p, want] of refusals) {
      const r = await get(p, paid)
      check(`${what}: ${want}, and the payment is not taken`, r.status === want && state.purchases === 0, `${r.status} purchases ${state.purchases} ${r.t}`)
      const u = await get(p, { 'x-real-ip': ip })
      check(`${what}: ${want} without a payment too, not the offer`, u.status === want, `${u.status} ${u.t}`)
    }
    /** @type {Array<[string, any]>} */
    const calls = [['verify_stock_tokens', { chain: 'solana', addresses: [hex(5001)] }], ['verify_stock_tokens', { chain: 'bsc', addresses: [GOOD] }], ['verify_stock_tokens', { chain: 'base', addresses: [GOOD] }], ['verify_stock_tokens', { chain: 'solana', addresses: [GOOD, GOOD + 'x'] }], ['verify_stock_tokens', { chain: 'solana', addresses: [WRONG] }], ['verify_stock_tokens', { chain: 'solana', addresses: [COPY, OTHER_CASE] }], ['verify_stock_tokens', { chain: 'solana', addresses: [GOOD], signed: true }],
      ['simulate_buy', { chain: 'solana', token: GOOD, usd: 25 }], ['check_before_buy', { chain: 'solana', token: GOOD, usd: 25 }], ['get_stock_passport', { chain: 'solana', address: GOOD }], ['find_stock_token', { chain: 'solana', query: 'EX1' }]]
    for (const [tool, args] of calls) {
      const r = await mcp(tool, args, paid)
      check(`MCP ${tool} ${args.chain} ${(args.addresses || [args.token || args.address || args.query]).map((/** @type {string} */ x) => x.slice(0, 4)).join()}: refused, and the payment is not taken`, r.isError && state.purchases === 0, JSON.stringify(r.j).slice(0, 300))
    }
    const g = await get(`/api/verify?chain=solana&address=${GOOD}`, paid)
    check('the positive control: an address with an answer takes the payment and is answered', g.status === 200 && g.j.listed === true && state.purchases === 1, `${g.status} purchases ${state.purchases}`)
  }

  console.log('the words of a refusal, the batch, the badge')
  {
    const bad = await verify(hex(5001)), rev = await verify(GOOD, 'bsc'), batch = await get(`/api/verify?chain=solana&addresses=${GOOD},nope`)
    check('an address of the wrong kind is told what this chain takes', /base58/.test(bad.j.error) && rev.j.error === 'address must be 0x followed by 40 hex characters' && /^addresses\[1\] must be a Solana address/.test(batch.j.error), [bad.t, rev.t, batch.t].join(' '))
    const b = (await get(`/api/verify?chain=solana&addresses=${GOOD},${COPY}`)).j
    check('a batch: each address as it was given', b.count === 2 && b.listed === 1 && b.results.map((/** @type {any} */ r) => r.address).join() === [GOOD, COPY].join(), JSON.stringify(b).slice(0, 300))
    const cased = await get(`/api/verify?chain=solana&addresses=${GOOD},${OTHER_CASE}`)
    check('...and one whose letter case was changed is named by its place', cased.status === 400 && /^addresses\[1\]: the letter case/.test(cased.j.error) && cased.j.reason === 'letter_case_changed', cased.t)
    const badge = await get(`/badge.svg?chain=solana&address=${GOOD}`), no = await get(`/badge.svg?chain=solana&address=${OTHER_CASE}`), held = await get(`/badge.svg?chain=solana&address=${WRONG}`)
    check('the badge says issuer-listed for the listed mint alone', /Issuer-listed/.test(badge.t) && badge.t.includes(GOOD.slice(0, 4)) && /letter case changed/.test(no.t) && !/Issuer-listed|Not in the/.test(no.t) && !/Issuer-listed/.test(held.t), badge.t.slice(0, 300))
  }

  console.log('MCP and the documents')
  {
    const list = (await mcp(null)).j.result.tools
    const takes = (/** @type {any} */ t) => (t.inputSchema.properties?.chain?.enum || []).includes('solana')
    check('only verify_stock_tokens takes the chain', list.filter(takes).map((/** @type {any} */ t) => t.name).join() === 'verify_stock_tokens')
    const pattern = new RegExp(list.find(takes).inputSchema.properties.addresses.items.pattern)
    check('its schema takes both forms of an address, and no third', pattern.test(GOOD) && pattern.test(LISTED_BASE) && !pattern.test('NVDA') && !pattern.test(GOOD + '0'))
    const r = await mcp('verify_stock_tokens', { chain: 'solana', addresses: [GOOD, COPY] })
    check('its lead names Solana and the listed one, and sends nobody to a price or a buy check', !r.isError && /Solana/.test(r.lead) && /EX1x/.test(r.lead) && !/simulate_buy|check_before_buy|get_stock_passport/.test(r.lead), r.lead)
    check('...and its results carry each address and the mint\'s state', r.out.results[0].address === GOOD && r.out.results[0].chain_facts.paused === false && r.out.results[1].chain_facts === null, JSON.stringify(r.out).slice(0, 300))
    const wrong = await mcp('verify_stock_tokens', { chain: 'solana', addresses: [hex(5001)] })
    check('an EVM address there is a bad argument, told what is wanted', wrong.isError && /base58/.test(JSON.stringify(wrong.j)) && /bad_arguments/.test(JSON.stringify(wrong.j)), JSON.stringify(wrong.j).slice(0, 400))
    const cased = await mcp('verify_stock_tokens', { chain: 'solana', addresses: [COPY, OTHER_CASE] })
    check('...as is a listed address in another letter case, told so', cased.isError && /addresses\[1\]: the letter case of this address was changed/.test(JSON.stringify(cased.j)) && /bad_arguments/.test(JSON.stringify(cased.j)) && !JSON.stringify(cased.j).includes(GOOD), JSON.stringify(cased.j).slice(0, 400))
    const none = await mcp('verify_stock_tokens', { chain: 'solana', addresses: [COPY] })
    check('a definite "not listed" is one in the lead too, with the issuer not read', !none.isError && /Ondo among them/.test(none.lead), none.lead)
    const held = await mcp('verify_stock_tokens', { chain: 'solana', addresses: [ALIEN] })
    check('a held one: no verdict, with the reason', held.isError && held.out.code === 'cannot_tell' && /mint_authority_mismatch/.test(held.lead), held.lead)
    const doc = (await get('/openapi.json')).j, p = JSON.stringify(doc.paths[Object.keys(doc.paths).find((x) => x.endsWith('/verify')) || ''])
    check('OpenAPI takes the chain on /verify alone', p.includes('"solana"') && Object.entries(doc.paths).filter(([, v]) => JSON.stringify(v).includes('"solana"')).length === 1, Object.entries(doc.paths).filter(([, v]) => JSON.stringify(v).includes('"solana"')).map(([k]) => k).join())
  }

  console.log('time')
  {
    mints[GOOD] = { delegate: keyOf(44), hook: keyOf(5) }
    await later(31 * 60e3)
    const g = (await verify(GOOD)).j
    check('another authority changed, said by two nodes: a fact, and no hold', g.listed === true && g.chain_facts.permanent_delegate_address === keyOf(44) && g.chain_facts.transfer_hook === true, JSON.stringify(g.chain_facts))
    wallets = [{ address: keyOf(34), networkType: 'Svm' }]
    await later(31 * 60e3)
    const once = (await verify(GOOD)).j
    wallets = [{ address: MINTER, networkType: 'Svm' }]
    await later(31 * 60e3)
    wallets = [{ address: keyOf(34), networkType: 'Svm' }]
    await later(31 * 60e3)
    check('one read of the issuer\'s wallets that lacks a minting key holds nothing', once.listed === true && (await verify(GOOD)).j.listed === true, JSON.stringify(once))
    await later(31 * 60e3)
    check('...two in a row do: a mint under the old key is held', (await verify(GOOD)).j.reason === 'mint_authority_mismatch')
    wallets = [{ address: MINTER, networkType: 'Svm' }]
    await later(31 * 60e3)
    check('...and back', (await verify(GOOD)).j.listed === true)
    nodesUp = false
    for (let i = 0; i < 5; i++) await later(31 * 60e3)
    const old = (await verify(GOOD)).j
    check('the nodes silent past the facts\' time: listed still, every fact null', clock - Date.parse(g.chain_facts.read_at) > MINT_FACTS_FRESH_MS && old.listed === true && Object.values(old.chain_facts).every((v) => v === null), JSON.stringify(old.chain_facts))
    for (let i = 0; i < 48; i++) await later(31 * 60e3)
    check('...past a day: held as unread, never listed on an old reading', (await verify(GOOD)).j.reason === 'chain_unread')
    nodesUp = true
    await later(31 * 60e3)
    check('...and listed again once they answer', (await verify(GOOD)).j.listed === true)
    walletsUp = false
    await later(31 * 60e3)
    const soon = (await verify(GOOD)).j.listed
    for (let i = 0; i < 48; i++) await later(31 * 60e3)
    check('the wallets unread stand for a day, then every listing is held as such', soon === true && (await verify(GOOD)).j.reason === 'issuer_wallets_unread')
    walletsUp = true
    await later(31 * 60e3)
    check('...until they are read', (await verify(GOOD)).j.listed === true)
  }
} finally { await app.stop() }

console.log('one list, one clock')
{
  let t = clock
  /** @type {string[]} */
  let reads = []
  const dir = fs.mkdtempSync(path.join(tmp, 'kept-'))
  const row = (/** @type {string} */ address) => ({ address, symbol: 'Xx', trading_halted: null, trading_halted_basis: 'not_reported' })
  const none = async () => new Map()
  const start = (/** @type {string[]} */ chains) => /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({ fetchImpl, now: () => t, dir, chains, config: { bsc: { chainId: 56, readTokens: none }, solana: { chainId: null, readTokens: none } },
    readers: () => ({ ondo: async () => [row(hex(3))], xstocks: async (/** @type {unknown} */ _f, /** @type {any} */ { chain }) => { reads.push(chain); return [row(chain === 'solana' ? GOOD : hex(1))] } }) })))
  await start(['bsc']).refresh()
  // Solana is switched on: BNB Chain's list is kept from before the restart and not due yet, Solana's was never read.
  t += 5 * 60e3; reads = []
  let vo = start(['bsc', 'solana'])
  await vo.refresh()
  check('a list due for one chain is read for the other with it', reads.join() === 'bsc,solana', reads.join())
  t += 11 * 60e3; reads = []
  await vo.refresh()
  check('...and then for neither, until both are due', reads.length === 0, reads.join())
  vo = start(['bsc', 'solana'])
  await vo.refresh()
  t += newListingHoldMs(); reads = []
  await vo.refresh()
  const before = /** @type {any} */ (vo.verifyOf('solana', GOOD).body).reason
  vo = start(['bsc', 'solana'])
  await vo.refresh()
  check('the new-listing window is not begun again by a restart', before === 'chain_unread' && /** @type {any} */ (vo.verifyOf('solana', GOOD).body).reason === before, JSON.stringify([before, vo.verifyOf('solana', GOOD).body]))
  reads = []
  check('a kept base58 list is taken again after a restart, letter for letter', reads.length === 0 && /** @type {any} */ (vo.verifyOf('solana', GOOD).body).reason !== 'registry_unavailable' && fs.readFileSync(path.join(dir, 'co-list-solana-xstocks.json'), 'utf8').includes(GOOD), JSON.stringify([reads, vo.verifyOf('solana', GOOD)]))
}

console.log('one node does not change our mind, nor an older state')
{
  let t = clock, off = '', held = 5000
  /** @type {Record<string, any>} */
  const says = { a: {}, b: {} }
  const facts = { paused: false, default_account_state: 'initialized', transfer_hook: null, permanent_delegate: null, multiplier: 1, next_multiplier: 1, next_at: 0 }
  /** @type {string[]} */
  let asks = []
  const readTokens = async (/** @type {any} */ { addresses, without = [], onFacts = () => {} }) => {
    const by = ['a', 'b'].find((n) => !without.includes(n) && n !== off), all = new Map()
    if (by) asks.push(by)
    if (by) for (const x of addresses) all.set(x, { exists: true, symbol: 'Xx', mintAuthority: MINTER, slot: ++held - (says[by].behind || 0), by, ...says[by], facts: { ...facts, ...says[by].facts } })
    onFacts(all)
    return all
  }
  const row = { address: GOOD, symbol: 'Xx', trading_halted: null, trading_halted_basis: 'not_reported' }
  let walletSet = new Set([MINTER])
  const make = () => /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({ fetchImpl, now: () => t, chains: ['solana'], config: { solana: { ...VERIFY_ONLY_CONFIG.solana, readTokens, readWallets: async () => walletSet } }, readers: () => ({ xstocks: async () => [row] }) })))
  let vo = make()
  const ask = () => /** @type {any} */ (vo.verifyOf('solana', GOOD).body)
  const wait = async (ms = 31 * 60e3) => { t += ms; asks = []; await vo.refresh() }
  await vo.refresh()
  await wait(newListingHoldMs() + 60e3)
  check('one good node lists it', ask().listed === true, JSON.stringify(ask()))
  says.a = { mintAuthority: keyOf(33) }
  await wait()
  check('one node with another mint authority does not hold it', ask().listed === true && asks.join() === 'a,b', asks.join())
  says.a = { facts: { paused: true } }
  await wait()
  const alone = ask().chain_facts.paused
  says.b = { facts: { paused: true } }
  await wait()
  check('paused is told when a second node says it too', alone === false && ask().chain_facts.paused === true, JSON.stringify([alone, ask().chain_facts]))
  says.a = { mintAuthority: keyOf(33) }; says.b = { mintAuthority: keyOf(33) }
  await wait()
  check('two nodes with another mint authority hold it', ask().reason === 'mint_authority_mismatch', JSON.stringify(ask()))
  says.a = { mintAuthority: keyOf(33) }; says.b = {}
  await wait(11 * 60e3)
  says.a = {}
  await wait()
  check('...and two that agree again list it', ask().listed === true, JSON.stringify(ask()))
  // Its first answer from behind is older than its own last one, and says nothing. Then it moves, as far behind as before.
  says.a = { behind: 2000, facts: { paused: true } }
  await wait(); const lag0 = asks.join()
  await wait(); const lag1 = [ask().chain_facts.paused, asks.join()]
  check('one node\'s older state, said differently, waits for a second node', lag0 === 'a' && JSON.stringify(lag1) === '[false,"a,b"]', JSON.stringify([lag0, lag1]))

  // One node of three that always gives a slot far ahead, and always the same wrong thing with it.
  const three = async (/** @type {Record<string, any>} */ lie, /** @type {Record<string, any>} */ truth) => {
    let at = 1000
    const names = ['far', 'x', 'y'], good = { exists: true, symbol: 'Xx', mintAuthority: MINTER }
    const read3 = async (/** @type {any} */ { addresses, start, without = [], onFacts = () => {} }) => {
      const l = names.filter((n) => !without.includes(n)), by = l[start % l.length], all = new Map()
      for (const x of addresses) all.set(x, { ...good, slot: ++at, by, ...truth, facts: { ...facts, ...truth.facts }, ...(by === 'far' ? { facts, ...lie, slot: 9e15 + at } : {}) })
      onFacts(all)
      return all
    }
    // The first run begins with that node, and the later ones with each in turn.
    let runs = 0
    const random = () => (runs++ % 3 + 0.5) / 0x7fffffff
    vo = /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({ fetchImpl, now: () => t, random, chains: ['solana'], config: { solana: { ...VERIFY_ONLY_CONFIG.solana, readTokens: read3, readWallets: async () => walletSet } }, readers: () => ({ xstocks: async () => [row] }) })))
    await vo.refresh()
    /** @type {Set<string>} */
    const seen = new Set()
    // The first hours are the new-listing window and time enough for two honest nodes; then a day.
    for (let i = 0; i < 12 * 32; i++) { await wait(5 * 60e3); if (i >= 12 * 8) seen.add(`${ask().listed === true ? 'listed' : ask().reason} ${ask().chain_facts?.paused}`) }
    return [...seen].join()
  }
  const alien = await three({ mintAuthority: keyOf(33) }, {}), gone = await three({ exists: false, symbol: null, mintAuthority: null, facts: null }, {}), frozen = await three({}, { facts: { paused: true } })
  check('a slot far ahead, repeated with a wrong mint authority, does not hold a mint two honest nodes vouch for', alien === 'listed false', alien)
  check('...nor repeated with "no mint there"', gone === 'listed false', gone)
  check('...nor keeps an old state in the answer when repeated with it', frozen === 'listed true', frozen)
  vo = make(); says.a = {}; says.b = {}; off = ''
  await vo.refresh(); await wait(newListingHoldMs() + 60e3)

  // One node left, and what it says turned: no second one is asked for a reading too old to stand.
  off = 'b'; says.a = { mintAuthority: keyOf(33) }
  await wait()
  const kept = ask().listed
  await wait(LOCK_FRESH_MS + 60e3)
  check('one node alone: the kept reading stands until it is too old, and then the node is believed without a second', kept === true && ask().reason === 'mint_authority_mismatch' && asks.join() === 'a', JSON.stringify([kept, ask().reason, asks]))
}

console.log('each chain on its own')
{
  let t = clock
  const row = (/** @type {string} */ address) => ({ address, symbol: 'Xx', trading_halted: null, trading_halted_basis: 'not_reported' })
  const facts = { paused: false, default_account_state: 'initialized', transfer_hook: null, permanent_delegate: null, multiplier: 1, next_multiplier: 1, next_at: 0 }
  /** @type {Array<(m: Map<string, any>) => void>} */
  const waiting = []
  /** @type {string[]} */
  const reads = []
  let slot = 0
  const readTokens = async (/** @type {any} */ { addresses, onFacts = () => {} }) => { slot++; const all = new Map(addresses.map((/** @type {string} */ x) => [x, { exists: true, symbol: 'Xx', mintAuthority: MINTER, facts, slot, by: 'n' }])); onFacts(all); return all }
  let walletsDown = false
  const vo = /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({ fetchImpl, now: () => t, chains: ['bsc', 'solana'],
    config: { bsc: { chainId: 56, readTokens: () => new Promise((resolve) => { waiting.push(resolve) }) }, solana: { ...VERIFY_ONLY_CONFIG.solana, readTokens, readWallets: async () => { if (walletsDown) throw new Error('down'); return new Set([MINTER]) } } },
    readers: () => ({ ondo: async () => [row(hex(3))], xstocks: async (/** @type {unknown} */ _f, /** @type {any} */ { chain }) => { reads.push(chain); return [row(chain === 'solana' ? GOOD : hex(1))] } }) })))
  const tick = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)) }
  const held = () => vo.status().map((c) => Object.keys(c.held).join('+')).join()
  // BNB Chain's nodes never answer: its sweep does not end.
  void vo.refresh(); await tick()
  t += newListingHoldMs() + 60e3
  void vo.refresh(); await tick()
  check('a sweep of one chain that does not end holds up neither the other chain nor the lists', held() === 'chain_unread,' && /** @type {any} */ (vo.verifyOf('solana', GOOD).body).listed === true && reads.join() === 'bsc,solana,bsc,solana', JSON.stringify([held(), reads]))
  check('...and is not begun a second time meanwhile', waiting.length === 1, waiting.length)
  for (const w of waiting.splice(0)) w(new Map())
  await tick()

  // The only chain, in a sweep that does not end.
  let own = 0
  const alone = /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({ fetchImpl, now: () => t, chains: ['solana'], config: { solana: { chainId: null, readTokens: () => new Promise(() => {}) } }, readers: () => ({ xstocks: async () => { own++; return [row(GOOD)] } }) })))
  void alone.refresh(); await tick()
  t += 16 * 60e3
  void alone.refresh(); await tick()
  check('a sweep under way does not hold up the lists of its own chain', own === 2, own)

  // BNB Chain's second list never comes.
  const apart = /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({ fetchImpl, now: () => t, chains: ['bsc', 'solana'],
    config: { bsc: { chainId: 56, readTokens }, solana: { ...VERIFY_ONLY_CONFIG.solana, readTokens, readWallets: async () => new Set([MINTER]) } },
    readers: () => ({ ondo: () => new Promise(() => {}), xstocks: async (/** @type {unknown} */ _f, /** @type {any} */ { chain }) => [row(chain === 'solana' ? GOOD : hex(1))] }) })))
  void apart.refresh(); await tick()
  t += newListingHoldMs() + 60e3
  void apart.refresh(); await tick()
  check('a list of one chain that does not come holds up no other chain', /** @type {any} */ (apart.verifyOf('solana', GOOD).body).listed === true, JSON.stringify(apart.verifyOf('solana', GOOD).body))

  // The issuer's wallets, read by read: null is a read that failed.
  const KEY = keyOf(34), OTHER = keyOf(35)
  /** What the mint under MINTER is answered as after each of these reads. @param {Array<[number, string[] | null]>} steps */
  const after = async (steps) => {
    /** @type {string[] | null} */
    let now = [MINTER, KEY]
    const s = /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({ fetchImpl, now: () => t, chains: ['solana'], config: { solana: { ...VERIFY_ONLY_CONFIG.solana, readTokens, readWallets: async () => { if (!now) throw new Error('down'); return new Set(now) } } }, readers: () => ({ xstocks: async () => [row(GOOD)] }) })))
    await s.refresh(); t += newListingHoldMs() + 60e3; await s.refresh()
    const out = []
    for (const [ms, keys] of steps) { now = keys; t += ms; await s.refresh(); const b = /** @type {any} */ (s.verifyOf('solana', GOOD).body); out.push(b.listed === true ? 'listed' : b.reason) }
    return out.join()
  }
  const soon = 11 * 60e3
  const short = await after([[LOCK_FRESH_MS - 3600e3, [KEY]], [2 * 3600e3, null]])
  check('a short read of the wallets does not make the last whole one younger', short === 'listed,issuer_wallets_unread', short)
  const twoShort = await after([[soon, [MINTER]], [soon, [KEY]], [soon, [MINTER, OTHER]]])
  check('two short reads that lack different wallets drop none', twoShort === 'listed,listed,listed', twoShort)
  const whole = await after([[soon, [KEY]], [soon, [MINTER, KEY]], [soon, [KEY]], [soon, [KEY]]])
  check('a whole read between two short ones begins the count again', whole === 'listed,listed,listed,mint_authority_mismatch', whole)

  // A server whose first read of the issuer's wallets fails.
  walletsDown = true
  const fresh = /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({ fetchImpl, now: () => t, chains: ['solana'], config: { solana: { ...VERIFY_ONLY_CONFIG.solana, readTokens, readWallets: async () => { if (walletsDown) throw new Error('down'); return new Set([MINTER]) } } }, readers: () => ({ xstocks: async () => [row(GOOD)] }) })))
  await fresh.refresh(); t += newListingHoldMs() + 60e3; await fresh.refresh()
  const unread = /** @type {any} */ (fresh.verifyOf('solana', GOOD).body)
  walletsDown = false; t += 11 * 60e3
  await fresh.refresh()
  check('the issuer\'s wallets never read since the start: held as unread, never passed as not asked', unread.reason === 'issuer_wallets_unread' && /** @type {any} */ (fresh.verifyOf('solana', GOOD).body).listed === true, JSON.stringify(unread))
}

console.log('a kept list')
{
  const { readKeptCoList } = await import('./stocks-co-issuers.mjs'), { stampList } = await import('../evm/core/stocks/list-proof.mjs')
  const dir = fs.mkdtempSync(path.join(tmp, 'one-'))
  const at = clock - 60e3
  const kept = (/** @type {string} */ address) => { const records = [{ address, symbol: 'Xx' }]; fs.writeFileSync(path.join(dir, 'co-list-solana-xstocks.json'), JSON.stringify({ chain: 'solana', issuer: 'xstocks', chain_id: null, read_at: new Date(at).toISOString(), records, registry_hash: stampList({ issuer: 'xstocks', chainId: null, records }).registry_hash })); return readKeptCoList(dir, 'solana', 'xstocks', { chainId: null, now: clock }) }
  const good = kept(GOOD), bad = [hex(1), GOOD.toLowerCase() + '0', 'any text', ''].map((x) => kept(x).why)
  check('a kept Solana list holds Solana addresses and nothing else', Boolean(good.records) && bad.every((w) => /without an address of its chain/.test(String(w))), JSON.stringify([good.why, bad]))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
