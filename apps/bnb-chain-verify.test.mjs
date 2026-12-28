// apps/bnb-chain-verify.test.mjs: BNB Chain with its switch on, through the site: /verify, the batch, the badge, MCP,
// /api/list and /api/status (apps/stocks-verify-only.mjs). The issuer's list decides, the chain only holds, every decision
// tool refuses the chain, and no request is charged and then refused. Synthetic fixtures only.
//
// Run: node apps/bnb-chain-verify.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../scripts/lib/test-tmp.mjs'
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'

process.env.STP_CHAIN_BSC = '1' // read once, when the chain table is loaded: before any import of it
const { createStocksWeb, FREE_PER_MINUTE } = await import('./stocks-web.mjs')
const { createVerifyOnly, confirmingLosses, VERIFY_ONLY_CONFIG } = await import('./stocks-verify-only.mjs')
const { XSTOCKS_URL } = await import('../evm/core/stocks/xstocks.mjs')
const { COINBASE_URL, ONDO_ADDRESSES_URL } = await import('../evm/core/stocks/registries.mjs')
const { BSC_NODES, readTokenFacts } = await import('./evm-token-reader.mjs')
const { LOCK_FRESH_MS, LOCK_REREAD_MS, LOCK_RETRY_MS } = await import('../evm/core/stocks/chain-lock.mjs')
const { newListingHoldMs } = await import('../evm/core/stocks/listing-hold.mjs')
const { chainsFor, missingCapabilities, verifyOnlyChains } = await import('../evm/core/stocks/chains.mjs')
const { freshnessOf, createMcpHttp } = await import('./stocks-mcp-http.mjs')
const { newKey, writeKeysFile } = await import('./partner-keys.mjs')

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 400) : '')
  console.log(line); stopAtExpect(line)
}
const a = (n) => '0x' + n.toString(16).padStart(2, '0').repeat(20)
const GOOD = a(0x11), WRONG = a(0x12), EMPTY = a(0x13), MUTE = a(0x14), DISAGREE = a(0x15), ONDO = a(0x31), ONDO_WRONG = a(0x32), NOWHERE = a(0x51), FAR = a(0x16)
const LISTED_BASE = '0xb200000000000000000000' + 'ab'.repeat(9)

// ── The world: the issuer's list, Ondo's list, the chain's nodes, Coinbase's list. ──
let clock = Date.parse('2026-12-01T12:00:00Z')
const asset = (n, address, over = {}) => ({ id: `id-${n}`, symbol: `EX${n}x`, name: `Example ${n} xStock`, isin: 'CH0000000001', underlyingSymbol: `EX${n}`, underlyingIsin: 'US0000000001', isTradingHalted: false, trading: { isTradingHalted: false }, deployments: [{ network: 'BinanceSmartChain', chainId: 56, address }, { network: 'Solana', chainId: null, address: 'So1AbC' }], ...over })
let assets = [asset(1, GOOD), asset(2, WRONG), asset(3, EMPTY), asset(4, MUTE), asset(5, DISAGREE, { isTradingHalted: true }),
  // Enough others that the list has a second page, and one of ours on it.
  ...Array.from({ length: 100 }, (_, i) => asset(100 + i, '0xcc' + i.toString(16).padStart(38, '0'))), asset(6, FAR)]
let listStatus = 200, nodesUp = true
const symbols = { [GOOD]: 'EX1x', [WRONG]: 'EX9x', [DISAGREE]: 'EX5x', [FAR]: 'EX6x', [ONDO]: 'EXAon', [ONDO_WRONG]: 'EXZon' }
const word = (n) => n.toString(16).padStart(64, '0')
const abi = (s) => '0x' + word(32) + word(s.length) + Buffer.from(s).toString('hex').padEnd(64, '0')
const CSV_URL = 'https://www.dropbox.com/scl/fi/abc/EXTERNAL-Ondo-GM-Tokens.csv?rlkey=k1&st=s1&dl=0'
const NODE_URLS = new Set(BSC_NODES.map((n) => n.url))
const asked = { sizes: [], node: 0, other: [] }
const fetchImpl = async (url, o) => {
  const u = String(url), json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  // As the real list: pages from 0, and page 0 when none is asked for.
  if (u.startsWith(XSTOCKS_URL)) {
    const q = new URL(u).searchParams, page = Number(q.get('page') ?? 0), size = Number(q.get('pageSize'))
    asked.sizes.push(size)
    return listStatus === 200 ? json({ nodes: assets.slice(page * size, (page + 1) * size), page: { currentPage: page, hasNextPage: (page + 1) * size < assets.length } }) : json({}, listStatus)
  }
  if (NODE_URLS.has(u)) {
    asked.node++
    if (!nodesUp) return json({}, 503)
    return json(JSON.parse(o.body).map((c) => {
      const to = c.method === 'eth_call' ? c.params[0].to : c.params[0]
      if (c.method === 'eth_chainId') return { jsonrpc: '2.0', id: c.id, result: '0x38' }
      if (c.method === 'eth_getCode') return { jsonrpc: '2.0', id: c.id, result: to === EMPTY ? '0x' : '0x6001' }
      return symbols[to] ? { jsonrpc: '2.0', id: c.id, result: abi(symbols[to]) } : { jsonrpc: '2.0', id: c.id, error: { code: 3, message: 'execution reverted' } }
    }))
  }
  if (u === ONDO_ADDRESSES_URL) return new Response(`# Addresses\n[the list](${CSV_URL.replace(/&/g, '\\&')})\n`)
  if (u.startsWith('https://www.dropbox.com/')) return new Response(`Name,Symbol,BSC Deployed Address,Robinhood Chain Deployed Address,Stock Ticker,ISIN\nExample Tokenized (Ondo),EXAon,${ONDO},${a(0x33)},EXA,US0000000001\nOther (Ondo),EXBon,${ONDO_WRONG},,EXB,US0000000002\n`)
  if (u.startsWith(COINBASE_URL)) return json({ tokens: [{ contract_address: LISTED_BASE, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-01T11:00:00Z', total_supply: '5' }] })
  asked.other.push(u)
  return json({}, 503)
}

// The nodes' pace is the reader's own suite's; here nothing waits.
const unpaced = { bsc: { ...VERIFY_ONLY_CONFIG.bsc, readTokens: (o) => readTokenFacts({ ...o, chainId: 56, nodes: BSC_NODES, sleep: async () => {} }) } }

const tmp = tempDir('bnb-chain-')
const roots = { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const keysDir = path.join(tmp, 'keys')
const key = newKey({ name: 'A partner', unitsPerMinute: 2, now: clock })
writeKeysFile(keysDir, { keys: [key.record] })
const passes = new Map(), state = { purchases: 0 }
const x402Module = () => ({
  enabled: true, wallet: a(2), priceUsd: 0.01, passMinutes: 10, passRate: 120, description: 'a pass', settlesV2: 'self',
  pausedUntil: () => 0, passUntil: (k) => passes.get(k) || 0, passActive: (k) => clock < (passes.get(k) || 0), passRateOf: () => 120,
  accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
  purchase: async (header, k) => { state.purchases++; passes.set(k, clock + 600e3); return { ok: true, header: 'r' } },
})
let ips = 0
const newIp = () => `198.18.9.${++ips}`

const app = createStocksWeb({ listLocks: false, roots, now: () => clock, fetchImpl, log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module, signals: { dir: keysDir }, verifyOnly: { config: unpaced } })
const { port } = await app.start(0, '127.0.0.1')
const site = `http://127.0.0.1:${port}/stocks`
const get = async (p, h = {}) => { const r = await fetch(site + p, { headers: { 'x-real-ip': newIp(), ...h } }); const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch (_) {} return { status: r.status, j, t, h: r.headers } }
const verify = (address, more = '') => get(`/api/verify?chain=bsc&address=${address}${more}`)
const mcp = async (name, args, h = {}) => { const r = await fetch(`${site}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': newIp(), ...h }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: name === null ? 'tools/list' : 'tools/call', params: name === null ? {} : { name, arguments: args } }) }); const j = await r.json(); return { status: r.status, j, out: j?.result?.structuredContent, lead: j?.result?.content?.[0]?.text || '', isError: j?.result?.isError === true || Boolean(j?.error) } }

try {
  console.log('the table with the switch on')
  check('bsc verifies and does nothing else', chainsFor('verify').join() === 'base,robinhood,bsc' && verifyOnlyChains().join() === 'bsc' && missingCapabilities('bsc').length > 0 && missingCapabilities('bsc').every((c) => !chainsFor(c).includes('bsc')))

  console.log('before the list is read, and in the new-listing window')
  {
    const fresh = createVerifyOnly({ fetchImpl, now: () => clock })
    const r = [GOOD, NOWHERE].map((x) => fresh.verifyOf('bsc', x))
    check('no list read yet: no verdict, for a listed address and a stranger alike', r.every((x) => x.status === 'unavailable' && x.body.reason === 'registry_unavailable' && !('listed' in x.body)), JSON.stringify(r))
    await app.verifyOnlyRefresh()
    const w = await verify(GOOD)
    check('a list seen for the first time waits the new-listing window: held, not listed', w.status === 503 && w.j.held === true && !('listed' in w.j), w.t)
    clock += newListingHoldMs() + 60e3
    await app.refreshAll()
    await app.verifyOnlyRefresh()
  }

  console.log('/verify')
  {
    const { status, j, h } = await verify(GOOD)
    check('an address on the xStocks list, backed by its chain: listed, by xStocks', status === 200 && j.listed === true && j.issuer === 'xstocks' && j.asset_class === 'stock' && j.symbol === 'EX1x' && j.chain === 'bsc', JSON.stringify(j))
    check('an asset on the list\'s first page and one on its last are both listed', j.listed === true && (await verify(FAR)).j.listed === true)
    check('the first read of the list was made twice, over other page edges', new Set(asked.sizes).size === 2, [...new Set(asked.sizes)].join())
    check('the code says issuer listed, and the action asks a human, never check_before_buy', j.code === 'issuer_listed' && j.action === 'ask_human' && !JSON.stringify(j.next ?? []).includes('check_before_buy'), JSON.stringify([j.code, j.action, j.next]))
    check('what this chain cannot answer is named', ['simulate', 'check_before_buy', 'peg', 'impostors', 'passport'].every((c) => j.not_available_on_chain.includes(c)) && !j.not_available_on_chain.includes('verify'))
    check('both lists are named as read, and the proof is the xStocks list\'s', j.registries_checked.join() === 'xstocks:bsc,ondo:bsc' && j.list_proof?.issuer === 'xstocks' && /^sha256:[0-9a-f]{64}$/.test(j.list_proof.registry_hash) && j.list_proof.stale === false, JSON.stringify(j.list_proof))
    check('no price, no premium, no passport link, no case, no factory fact', !['price', 'premium', 'peg', 'passport', 'issuer_factory', 'page_by_ticker'].some((k) => j[k] != null) && j.case === null && j.code_fingerprint == null)
    check('open to any origin, a minute in a cache', h.get('access-control-allow-origin') === '*' && /max-age=60/.test(h.get('cache-control')))
    const d = (await verify(DISAGREE)).j
    check('the halt as the list says it; two fields that disagree are null, never false', j.trading_halted === false && d.listed === true && d.trading_halted === null && d.trading_halted_basis === 'halt_fields_disagree', JSON.stringify([d.trading_halted, d.trading_halted_basis]))
    const n = await verify(NOWHERE)
    check('an address on neither list: not listed, both lists read', n.status === 200 && n.j.listed === false && n.j.issuer === null && n.j.registries_checked.length === 2 && n.j.code === 'not_listed', n.t)
    const b = await verify(LISTED_BASE)
    check('a Base token asked for on this chain is not listed here, and Base is named', b.j.listed === false && JSON.stringify(b.j).includes('"base"'), b.t)
    const o = (await verify(ONDO)).j
    check('an address on Ondo\'s own list: listed, by Ondo, with Ondo\'s proof', o.listed === true && o.issuer === 'ondo' && o.symbol === 'EXAon' && o.list_proof?.issuer === 'ondo' && o.trading_halted === null && o.action === 'ask_human', JSON.stringify(o))
    const base = (await get(`/api/verify?chain=base&address=${NOWHERE}`)).j
    check('Base\'s own answer carries none of this chain\'s fields', !('not_available_on_chain' in base) && !('trading_halted' in base), JSON.stringify(base))
  }

  console.log('the consistency lock')
  {
    const w = await verify(WRONG), e = await verify(EMPTY), m = await verify(MUTE), o = await verify(ONDO_WRONG)
    check('listed with another symbol on the chain: held, never listed', w.status === 503 && w.j.reason === 'chain_mismatch' && w.j.held === true && !('listed' in w.j), w.t)
    check('...the chain\'s symbol, its creator\'s text, is never shown', !w.t.includes('EX9x'))
    check('listed with no contract at the address: held', e.status === 503 && e.j.reason === 'chain_mismatch', e.t)
    check('listed with a symbol that could not be read: held as unread', m.status === 503 && m.j.reason === 'chain_unread', m.t)
    check('the same lock on Ondo\'s list', o.status === 503 && o.j.reason === 'chain_mismatch' && o.j.listed_by === 'ondo', o.t)
    // The chain changes its word: the lock follows after the retry wait, not before.
    symbols[WRONG] = 'EX2x'
    await app.verifyOnlyRefresh()
    const before = (await verify(WRONG)).status
    clock += LOCK_RETRY_MS
    await app.verifyOnlyRefresh()
    check('a mismatch is read again after the retry wait, and lifts when the chain agrees', before === 503 && (await verify(WRONG)).j.listed === true)
    // A good reading that is due again: a symbol that does not come back leaves it standing, another symbol does not.
    clock += LOCK_REREAD_MS
    delete symbols[GOOD]
    symbols[WRONG] = 'EX9x'
    await app.verifyOnlyRefresh()
    const kept = await verify(GOOD), turned = await verify(WRONG)
    check('a symbol that did not come back once does not unlist a token read well lately; another symbol holds it at once', kept.j.listed === true && turned.j.reason === 'chain_mismatch', kept.t + turned.t)
    symbols[GOOD] = 'EX1x'
    clock += LOCK_FRESH_MS + 60e3
    nodesUp = false
    await app.verifyOnlyRefresh()
    const old = await verify(GOOD)
    check('readings too old to stand, the nodes down: held as unread, never listed on an old reading', old.status === 503 && old.j.reason === 'chain_unread', old.t)
    nodesUp = true
    clock += LOCK_RETRY_MS
    await app.verifyOnlyRefresh()
    check('...and listed again once the nodes answer', (await verify(GOOD)).j.listed === true)
  }

  console.log('nothing is charged and then refused')
  {
    const PAY = { 'x-payment': 'e30=' }
    const useMinute = async (ip) => { for (let i = 0; i < FREE_PER_MINUTE; i++) await get('/api/status', { 'x-real-ip': ip }) }
    const ip = newIp()
    await useMinute(ip)
    const paid = { 'x-real-ip': ip, ...PAY }
    const many = Array.from({ length: 60 }, (_, i) => '0x' + (i + 1).toString(16).padStart(40, '0'))
    const refusals = [
      ['a held address', `/api/verify?chain=bsc&address=${WRONG}`, 503], ['a batch with a held address', `/api/verify?chain=bsc&addresses=${GOOD},${WRONG}`, 503],
      ['a paid-size batch with a held address', `/api/verify?chain=bsc&addresses=${[...many, WRONG].join()}`, 503],
      ['a signed verdict', `/api/verify?chain=bsc&address=${GOOD}&signed=1`, 400], ['a nonce', `/api/verify?chain=bsc&address=${GOOD}&nonce=0x${'11'.repeat(32)}`, 400], ['a receipt', `/api/verify?chain=bsc&address=${GOOD}&receipt=1`, 400],
      ['a signed batch', `/api/verify?chain=bsc&addresses=${GOOD}&signed=1`, 400],
      ['a malformed address', '/api/verify?chain=bsc&address=0x12', 400],
      ['a passport', `/api/passport?chain=bsc&address=${GOOD}`, 400], ['a ticker search', '/api/find?chain=bsc&q=EX1', 400], ['the look-alikes', '/api/impostors?chain=bsc', 400], ['the history', '/api/history/cases?chain=bsc', 400],
      ['a simulation', `/api/simulate?chain=bsc&token=${GOOD}&usd=25`, 400], ['a buy check', `/api/check_before_buy?chain=bsc&token=${GOOD}&usd=25`, 400],
    ]
    for (const [what, p, want] of refusals) {
      const r = await get(p, paid)
      check(`${what}: ${want} past the free minute with a payment attached, and the payment is not taken`, r.status === want && state.purchases === 0, `${r.status} purchases ${state.purchases} ${r.t}`)
      const { 'x-payment': _p, ...unpaid } = paid
      const u = await get(p, unpaid)
      check(`${what}: ${want} past the free minute without a payment, not the offer`, u.status === want, `${u.status} ${u.t}`)
    }
    for (const [tool, args] of [['verify_stock_tokens', { chain: 'bsc', addresses: [WRONG] }], ['verify_stock_tokens', { chain: 'bsc', addresses: [GOOD], signed: true }], ['verify_stock_tokens', { chain: 'bsc', addresses: [...many.slice(0, 30), WRONG] }],
      ['simulate_buy', { chain: 'bsc', token: GOOD, usd: 25 }], ['check_before_buy', { chain: 'bsc', token: GOOD, usd: 25 }], ['get_stock_passport', { chain: 'bsc', address: GOOD }], ['find_stock_token', { chain: 'bsc', query: 'EX1' }]]) {
      const r = await mcp(tool, args, paid)
      check(`MCP ${tool} ${JSON.stringify(Object.keys(args))} (${args.addresses?.length ?? 1}): refused, and the payment is not taken`, r.isError && state.purchases === 0, JSON.stringify(r.j).slice(0, 300) + ' purchases ' + state.purchases)
    }
    // The site makes these chains' whole answer before a payment (apps/verify-only-pay.test.mjs), so this check is the first of two.
    const own = createMcpHttp({ chains: ['base', 'robinhood', 'bsc'], unanswered: () => ({ status: 'unavailable', body: { error: 'registry unavailable', reason: 'registry_unavailable' } }) })
      .precheck({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: { chain: 'bsc', addresses: [GOOD] } } })
    check('the check before a payment names what the chain cannot answer, by itself', own?.json?.result?.isError === true, JSON.stringify(own))
    const kh = { 'x-pos-key': key.key }
    const codes = []
    for (let i = 0; i < 4; i++) codes.push((await get(`/api/verify?chain=bsc&addresses=${GOOD},${WRONG}`, kh)).status)
    const after = await get(`/api/verify?chain=bsc&address=${GOOD}`, kh)
    check('a partner key is charged nothing for a refused answer', codes.every((c) => c === 503) && after.status === 200, codes.join() + ' then ' + after.status)
    const more = [(await get(`/api/verify?chain=bsc&address=${GOOD}`, kh)).status, (await get(`/api/verify?chain=bsc&address=${GOOD}`, kh)).status]
    check('...while an answer is charged to its own minute', more.join() === '200,429', more.join())
    const g = await get(`/api/verify?chain=bsc&address=${GOOD}`, paid)
    check('the positive control: an address with an answer takes the payment and is answered', g.status === 200 && g.j.listed === true && state.purchases === 1, `${g.status} purchases ${state.purchases}`)
    const big = await get(`/api/verify?chain=bsc&addresses=${many.join()}`, paid)
    check('...and a paid-size batch on that pass is answered', big.status === 200 && big.j.count === 60 && big.j.listed === 0, big.t)
  }

  console.log('the batch, the badge, /api/list and /api/status')
  {
    const b = (await get(`/api/verify?chain=bsc&addresses=${GOOD},${ONDO},${NOWHERE}`)).j
    check('a batch: each result by its own list, the top proof the primary\'s', b.count === 3 && b.listed === 2 && b.results[1].list_proof?.issuer === 'ondo' && b.list_proof?.issuer === 'xstocks', JSON.stringify(b).slice(0, 400))
    const badge = await get(`/badge.svg?chain=bsc&address=${GOOD}`), held = await get(`/badge.svg?chain=bsc&address=${WRONG}`)
    check('the badge says issuer-listed for a listed token and never for a held one', badge.status === 200 && /Issuer-listed/.test(badge.t) && !/Issuer-listed/.test(held.t), badge.t.slice(0, 200))
    const hash = b.list_proof.registry_hash.slice('sha256:'.length)
    const l = await get(`/api/list/${hash}/addresses`)
    check('the list is served under the hash its proof gives', l.status === 200 && l.t.includes(GOOD) && !l.t.includes(NOWHERE), l.status + ' ' + l.t.slice(0, 120))
    const s = (await get('/api/status')).j, vo = (await get('/api/status/verify-only')).j
    check('its state has a route of its own, with why its listings are held', vo.chains?.[0]?.chain === 'bsc' && vo.chains[0].lists.length === 2 && vo.chains[0].held.chain_mismatch >= 2, JSON.stringify(vo))
    // An installed stdio MCP server hands the whole of /api/status to freshnessOf: each key is a chain to it.
    check('/api/status holds the chains with every part and no other key', Object.keys(s).join() === 'base,robinhood', Object.keys(s).join())
    // The verdict on the same numbers without this chain: what freshnessOf says of the two chains alone.
    const at = clock, whole = freshnessOf(s, at), two = freshnessOf({ base: s.base, robinhood: s.robinhood }, at)
    check('get_data_freshness, here and in an installed copy, says the same as with the switch off', whole.overall === two.overall && Object.keys(whole.chains).join() === 'base,robinhood' && JSON.stringify(whole) === JSON.stringify(two))
  }

  console.log('MCP')
  {
    const list = (await mcp(null)).j.result.tools
    const chainOf = (t) => t.inputSchema.properties?.chain?.enum || []
    check('only verify_stock_tokens takes the chain', list.filter((t) => chainOf(t).includes('bsc')).map((t) => t.name).join() === 'verify_stock_tokens', list.filter((t) => chainOf(t).includes('bsc')).map((t) => t.name).join())
    const r = await mcp('verify_stock_tokens', { chain: 'bsc', addresses: [GOOD, NOWHERE] })
    check('its lead names BNB Chain and the xStocks list', !r.isError && /BNB Chain/.test(r.lead) && /EX1x, on xStocks'/.test(r.lead), r.lead)
    check('...and sends nobody to a price, a simulation or a buy check', /no price, no simulation and no buy check/.test(r.lead) && !/simulate_buy|check_before_buy|get_stock_passport|find_stock_token/.test(r.lead) && !JSON.stringify(r.out.next ?? []).includes('check_before_buy') && r.out.action !== 'check_before_buy', r.lead + JSON.stringify([r.out.next, r.out.action]))
    const one = await mcp('verify_stock_tokens', { chain: 'bsc', addresses: [GOOD] })
    check('a listed token alone: issuer_listed, ask a human', /^issuer_listed/.test(one.out.code) && one.out.action === 'ask_human' && one.out.results[0].action === 'ask_human', JSON.stringify([one.out.code, one.out.action]))
    check('...with the fields the switched-on text names (deployment/BNB-CHAIN.md)', one.out.results[0].trading_halted === false && one.out.results[0].trading_halted_basis === 'reported' && one.out.results[0].not_available_on_chain.includes('check_before_buy'), JSON.stringify(one.out.results[0]))
    const buy = await mcp('check_before_buy', { chain: 'bsc', token: GOOD, usd: 25 }), page = await get(`/api/passport?chain=bsc&address=${GOOD}`)
    check('...and every other tool and route refuses the chain as a bad argument', (buy.out?.code ?? buy.j.error?.data?.code) === 'bad_arguments' && page.status === 400 && page.j.code === 'bad_arguments', JSON.stringify([buy.j, page.j]))
    const held = await mcp('verify_stock_tokens', { chain: 'bsc', addresses: [WRONG] })
    check('a held one: no verdict, with the reason', held.isError && held.out.code === 'cannot_tell' && /chain_mismatch/.test(held.lead), held.lead)
  }

  console.log('a list that cannot be read')
  {
    listStatus = 503
    clock += 20 * 60e3
    await app.verifyOnlyRefresh()
    check('a failed read keeps the last good list', (await verify(GOOD)).j.listed === true)
    clock += 60 * 60e3
    await app.verifyOnlyRefresh()
    const r = await verify(GOOD), n = await verify(NOWHERE), o = await verify(ONDO)
    check('past its hour: 503 for everyone, never "not listed", on Ondo\'s list or not', [r, n, o].every((x) => x.status === 503 && x.j.reason === 'registry_unavailable'), [r, n, o].map((x) => x.t).join(' '))
    listStatus = 200
  }
} finally { await app.stop() }

console.log('a co-issuer list or a last read that failed is said (what was not read is never "read")')
{
  let t = clock, ondoDown = false, xDown = false, asked = []
  let named = 'Xx', extra = false
  const nodes = { a: {}, b: {} }, X = a(0x61), O = a(0x62), S = a(0x63), P = a(0x64), off = new Set()
  const facts = (by, x) => ({ exists: true, symbol: x === X ? 'Xx' : 'Oon', by, ...nodes[by][x] })
  let release = null, gate = null
  const readTokens = async ({ addresses, without = [], onFacts = () => {} }) => {
    const by = ['a', 'b'].find((n) => !without.includes(n) && !off.has(n)), all = new Map()
    asked.push(...addresses)
    if (!by) return all
    for (const x of addresses) { const one = new Map([[x, facts(by, x)]]); onFacts(one); all.set(x, one.get(x)); if (gate) await gate }
    return all
  }
  const row = (address, symbol) => ({ address, symbol, trading_halted: null, trading_halted_basis: 'not_reported' })
  const list = (rows, down) => async () => { if (down()) throw new Error('down'); return rows() }
  const dir = fs.mkdtempSync(path.join(tmp, 'kept-'))
  const start = () => createVerifyOnly({ fetchImpl, now: () => t, dir, config: { bsc: { chainId: 56, readTokens } }, readers: () => ({ xstocks: list(() => [row(X, named)], () => xDown), ondo: list(() => [row(O, 'Oon'), ...(extra ? [row(P, 'Oon')] : [])], () => ondoDown) }) })
  let vo = start()
  const ask = (x) => vo.verifyOf('bsc', x)
  const later = async (ms) => { t += ms; await vo.refresh() }

  await vo.refresh()
  await later(newListingHoldMs() + 60e3)
  check('both lists read: both tokens listed, a stranger definitely not', ask(X).body.listed === true && ask(O).body.listed === true && ask(S).body.listed === false && ask(S).body.code === 'not_listed', JSON.stringify(ask(S).body.code))

  // A restart: the lists are kept, the contracts are read again. The sweep stops after its first token.
  gate = new Promise((resolve) => { release = resolve })
  vo = start()
  check('after a restart every listing waits for its contract', [X, O].every((x) => ask(x).body.reason === 'chain_unread'), JSON.stringify([X, O].map((x) => ask(x).body.reason)))
  const sweep = vo.refresh()
  await new Promise((resolve) => setTimeout(resolve, 50))
  const mid = [X, O].map((x) => (ask(x).body.listed === true ? 'listed' : ask(x).body.reason))
  check('a token already read is not held for the rest of the sweep', mid.join() === 'listed,chain_unread', mid.join())
  release(); gate = null
  await sweep

  // The last read of the primary list failed, its good one still inside the hour.
  xDown = true
  await later(20 * 60e3)
  const s1 = ask(S)
  check('the last read of the list failed: a stranger is not a definite "not listed"', s1.status === 'ok' && s1.body.list_proof.stale === true && s1.body.coverage_verdict !== 'definite' && s1.body.code !== 'not_listed', JSON.stringify([s1.body.coverage_verdict, s1.body.code, s1.body.list_proof?.stale]))
  xDown = false
  await later(20 * 60e3)

  // Ondo unread for over an hour, while the contract of another list's token is asked for again and again.
  nodes.a[X] = nodes.b[X] = { symbol: 'Zz' }
  await later(LOCK_REREAD_MS + 60e3)
  ondoDown = true
  for (let i = 0; i < 5; i++) await later(16 * 60e3)
  const o2 = ask(O), s2 = ask(S)
  asked = []
  await later(16 * 60e3)
  check('...a mismatch is asked for again meanwhile', asked.includes(X) && !asked.includes(O), asked.length)
  check('Ondo unread for over an hour: its token and a stranger both say its list was not read', [o2, s2].every((r) => r.status === 'ok' && r.body.co_registries_unavailable.join() === 'ondo:bsc' && r.body.coverage_verdict !== 'definite' && r.body.code !== 'not_listed'), JSON.stringify([o2.body, s2.body].map((b) => [b.co_registries_unavailable, b.coverage_verdict, b.code])))
  ondoDown = false
  delete nodes.a[X]; delete nodes.b[X]
  await later(16 * 60e3)
  check('...and is listed as soon as the list is read again, with no contract read twice for it', ask(O).body.listed === true && !asked.includes(O), JSON.stringify([ask(O).body.reason, asked]))

  // One node says otherwise.
  nodes.a[X] = { symbol: 'Zz' }
  await later(LOCK_REREAD_MS)
  await later(16 * 60e3)
  check('one node that says otherwise does not hold a token read well lately', ask(X).body.listed === true, JSON.stringify(ask(X).body.reason))
  nodes.b[X] = { symbol: 'Zz' }
  await later(16 * 60e3)
  check('...two do', ask(X).body.reason === 'chain_mismatch', JSON.stringify(ask(X).body.reason))
  delete nodes.a[X]
  await later(16 * 60e3)
  check('one node that agrees does not lift a mismatch', ask(X).body.reason === 'chain_mismatch', JSON.stringify(ask(X).body.reason))
  delete nodes.b[X]
  await later(16 * 60e3)
  check('...two do, and the token is listed again', ask(X).body.listed === true, JSON.stringify(ask(X).body.reason))

  // The primary list unread for over an hour, while a co-issuer's token is asked for again and again.
  nodes.a[O] = nodes.b[O] = { symbol: 'Zz' }
  await later(LOCK_REREAD_MS + 60e3)
  xDown = true
  for (let i = 0; i < 5; i++) await later(16 * 60e3)
  asked = []
  await later(16 * 60e3)
  const x3 = ask(X), due3 = asked.includes(O) && !asked.includes(X)
  xDown = false
  await later(16 * 60e3)
  check('the primary list unread for over an hour keeps its readings: listed as soon as it is read again', due3 && x3.body.reason === 'registry_unavailable' && ask(X).body.listed === true && !asked.includes(X), JSON.stringify([due3, x3.body.reason, ask(X).body.reason]))

  // A token off every list is forgotten: back on one, its contract is read again.
  extra = true
  await later(16 * 60e3)
  extra = false
  await later(16 * 60e3)
  extra = true; asked = []
  await later(16 * 60e3)
  check('a token off every list is forgotten, and read again when it is back', asked.includes(P), asked.length)
  extra = false

  // No contract, then a contract that gives no symbol.
  nodes.a[O] = nodes.b[O] = { exists: false, symbol: null }
  await later(16 * 60e3)
  const gone = ask(O).body.reason
  nodes.a[O] = nodes.b[O] = { exists: true, symbol: null }
  await later(16 * 60e3)
  check('a symbol that did not come back says nothing new about a contract that was not there', gone === 'chain_mismatch' && ask(O).body.reason === 'chain_mismatch', JSON.stringify([gone, ask(O).body.reason]))
  delete nodes.a[O]; delete nodes.b[O]

  // One node left. A reading too old to stand asks for no second one.
  vo = start()
  off.add('b'); nodes.a[X] = { symbol: 'Zz' }
  await vo.refresh()
  const wrong = ask(X).body.reason
  off.delete('b'); off.add('a')
  await later(16 * 60e3)
  const still = ask(X).body.reason
  await later(LOCK_FRESH_MS)
  check('a bad node\'s wrong symbol, then one honest node alone: held only until the wrong reading is too old', wrong === 'chain_mismatch' && still === 'chain_mismatch' && ask(X).body.listed === true, JSON.stringify([wrong, still, ask(X).body.reason]))
  named = 'Xy'; nodes.b[X] = { symbol: 'Xy' }
  await later(16 * 60e3)
  const renamed = ask(X).body.reason
  await later(LOCK_FRESH_MS)
  check('a rename by the issuer, one node alone: held only until the old symbol\'s reading is too old', renamed === 'chain_mismatch' && ask(X).body.listed === true, JSON.stringify([renamed, ask(X).body.reason]))
}

console.log('a list whose pages move under the read')
{
  const rec = (...xs) => xs.map((x) => ({ address: x, symbol: 'X' }))
  const run = async (...reads) => { let i = 0; const r = confirmingLosses(async () => reads[i++]); const out = []; try { while (i < reads.length) out.push((await r(fetch, { chain: 'bsc' })).map((x) => x.address).join('')) } catch (e) { out.push('refused') } return out.join('|') }
  check('the first read is taken when a second one agrees', await run(rec('a', 'b'), rec('a', 'b')) === 'ab' && await run(rec('a'), rec('a', 'b')) === 'refused')
  check('a new address needs no second read', await run(rec('a'), rec('a'), rec('a', 'b')) === 'a|ab')
  check('a lost one does: gone twice is gone, back in the second refuses both', await run(rec('a', 'b'), rec('a', 'b'), rec('a'), rec('a')) === 'ab|a' && await run(rec('a', 'b'), rec('a', 'b'), rec('a'), rec('a', 'b')) === 'ab|refused')
  const none = createVerifyOnly({ fetchImpl, now: () => clock, chains: [] })
  check('no chain switched on: no service at all', none === null)
  let threw = false
  try { createVerifyOnly({ fetchImpl, now: () => clock, chains: ['ethereum'] }) } catch (_) { threw = true }
  check('a chain with no configuration here is an error at start, never a chain that answers nothing', threw)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
