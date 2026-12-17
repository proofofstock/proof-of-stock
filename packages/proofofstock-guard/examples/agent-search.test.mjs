// packages/proofofstock-guard/examples/agent-search.test.mjs: the search flow (examples/agent-search.mjs) with every answer
// a fake. It must take as candidates only tokens that carry the stock's name, ask the guard about all of them in one
// batch, buy only the one the issuer lists (never a look-alike, never a token it cannot vouch for), call a token outside
// the list "not on the issuer's list" and not "fake", keep strangers' names short and linkless, and stop on anything it
// could not read.
//
// Run: node packages/proofofstock-guard/examples/agent-search.test.mjs
import { withBaseRpc } from './fake-base-rpc.mjs'
import { searchFlow, searchCandidates, cleanLabel, termsFor, parseIntent, GECKO } from './agent-search.mjs'
import { KYBER_ROUTER } from './agent-buy.mjs'
import { encodeSwapCall, KYBER_EXECUTOR } from './router-call.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const REAL = '0xb2' + '0'.repeat(20) + 'b2'.repeat(9), FAKE1 = '0x' + 'f1'.repeat(20), FAKE2 = '0x' + 'f2'.repeat(20), OTHER = '0x' + 'd1'.repeat(20), USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', MEME = '0x' + 'ee'.repeat(20)
const proof = { issuer: 'coinbase', addresses_sha256: 'a'.repeat(64), reproduce: 'curl ...', stale: false }
const res = (status, body) => ({ status, json: async () => body })
const tok = (address, symbol, name) => ({ id: 'base_' + address, type: 'token', attributes: { address, symbol, name } })
const pool = (base, quote, reserve) => ({ attributes: { reserve_in_usd: String(reserve) }, relationships: { base_token: { data: { id: 'base_' + base } }, quote_token: { data: { id: 'base_' + quote } } } })
const answer = (a) => a === REAL ? { address: REAL, listed: true, issuer: 'coinbase', symbol: 'CRCLc', registries_checked: ['coinbase:base'], registry_age_s: 60 }
  : a === FAKE1 || a === FAKE2 ? { address: a, listed: false, registries_checked: ['coinbase:base'], impostor: { kinds: ['registry_symbol'], imitates_symbol: 'CRCLc', listed_address: REAL } }
    : { address: a, listed: false, registries_checked: ['coinbase:base'] }

function world (over = {}) {
  const w = {
    gecko: () => ({ data: [pool(REAL, USDC, 900000), pool(FAKE1, USDC, 1200), pool(FAKE2, USDC, 50), pool(OTHER, USDC, 7000), pool(MEME, USDC, 99999)],
      included: [tok(REAL, 'CRCLc', 'Circle Internet Group Inc.'), tok(FAKE1, 'CRCLc', 'Circle'), tok(FAKE2, 'CRCLc', 'Visit crcl-airdrop.com now'), tok(OTHER, 'CRCL.D', 'Dinari CRCL'), tok(USDC, 'USDC', 'USD Coin'), tok(MEME, 'PEPE', 'Pepe')] }),
    verify: (list) => ({ results: list.map(answer), list_proof: proof }),
    find: () => ({ match: 'exact', matches: [{ chain: 'robinhood', symbol: 'CRCL', name: 'Circle' }, { chain: 'base', symbol: 'CRCLc', name: 'Circle Internet Group Inc.', address: REAL }] }),
    passport: () => ({ issuer: { minted: true, paused: [] }, reference: { price_usd: 46 }, market_now: { session: 'regular' } }),
    // simulate_buy (/api/simulate), every number made up: $46.20 a token against a $46 reference, within the limit.
    // The quote's minimum sits just under the fake KyberSwap route below, so a built swap passes it.
    simulate: (a) => ({ outcome: 'quoted', chain: a.chain, verdict: { listed: true, address: String(a.token).toLowerCase() }, amount_in: { usd: Number(a.usd) },
      quote: { result: 'ok', source: 'aerodrome', fit: true, tokens_out: Number(a.usd) / 46.2, decimals: 8, min_received_base_units: String(Math.floor(Number(a.usd) / 46.2 * 1e8 * 0.995)), effective_price_usd: 46.2, slippage_bps: Number(a.slippage_bps) },
      premium: { reference_usd: 46, effective_premium: 46.2 / 46 - 1 }, premium_check: { limit: Number(a.max_premium), within: Math.abs(46.2 / 46 - 1) <= Number(a.max_premium) },
      context: { transfers: { state: 'open', reason: null } }, ...(a.wallet ? { simulation: { result: 'would_succeed', reason: null, wallet: a.wallet, revert: null, sell_leg: { result: 'would_succeed', reason: null, sell_reverted: false } } } : {}) }),
    routes: (q) => ({ data: { routeSummary: { tokenIn: q.get('tokenIn'), tokenOut: q.get('tokenOut'), amountIn: q.get('amountIn'), amountOut: String(Math.round(Number(q.get('amountIn')) / 1e6 / 46.2 * 1e8)), route: [] } } }),
    build: (b) => ({ data: { routerAddress: KYBER_ROUTER, data: encodeSwapCall({ callTarget: KYBER_EXECUTOR, approveTarget: '0x' + '0'.repeat(40), targetData: '0x' + [b.routeSummary.tokenOut, b.recipient, b.routeSummary.amountIn].map((x) => BigInt(x).toString(16).padStart(64, '0')).join(''), clientData: '0x', srcToken: String(b.routeSummary.tokenIn).toLowerCase(), dstToken: String(b.routeSummary.tokenOut).toLowerCase(), srcReceivers: [KYBER_EXECUTOR], srcAmounts: [BigInt(b.routeSummary.amountIn)], feeReceivers: [], feeAmounts: [], dstReceiver: String(b.recipient).toLowerCase(), amount: BigInt(b.routeSummary.amountIn), minReturnAmount: BigInt(b.routeSummary.amountOut) * BigInt(10000 - b.slippageTolerance) / 10000n, flags: 0x200n, permit: '0x' }) } }),
    ...over,
  }
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url); calls.push({ url: String(url), init })
    const pick = (fn, arg) => { const b = fn(arg); return b instanceof Error ? Promise.reject(b) : b && b.__status ? res(b.__status, {}) : res(200, b) }
    if (String(url).startsWith(GECKO + '/search/pools')) return pick(w.gecko, u.searchParams)
    if (u.pathname === '/verify' && u.searchParams.get('addresses')) return pick(w.batch || w.verify, u.searchParams.get('addresses').split(','))
    if (u.pathname === '/verify') return pick((a) => { const b = w.verify([a]); return b && b.results ? { ...b.results[0], list_proof: proof } : b }, u.searchParams.get('address'))
    if (u.pathname === '/api/find') return pick(w.find, u.searchParams.get('q'))
    if (u.pathname === '/api/passport') return pick(w.passport, u.searchParams.get('address'))
    if (u.pathname === '/api/simulate') return pick(w.simulate, init.method === 'POST' ? JSON.parse(init.body) : Object.fromEntries(u.searchParams))
    if (u.pathname.endsWith('/routes')) return pick(w.routes, u.searchParams)
    if (u.pathname.endsWith('/route/build')) return pick(w.build, JSON.parse(init.body))
    // The guard reads Coinbase's own list itself (0.3.0): the issuer-listed contract is on it, nothing else.
    if (u.host === 'api.coinbase.com') return res(200, { tokens: [{ contract_address: REAL, symbol: 'CRCLc', nav_price: '46' }] }) // the issuer's own price, read by the buy (outside audit, 08.12)
    return res(404, {})
  }
  // The guard reads Base itself (0.5.0): a node that says not paused, sequencer up.
  return { fetchImpl: withBaseRpc(fetchImpl), calls }
}
// verify answers a single address too (the buy re-checks the pick): the fake above maps it through the same table.
async function go (args, over) {
  const { fetchImpl, calls } = world(over), out = [], steps = []
  const r = await searchFlow({ fetchImpl, print: (s) => out.push(s), endpoint: 'https://pos.test', onStep: (e) => steps.push(e), ...args }).catch((e) => ({ code: 'threw', error: String(e) }))
  return { ...r, text: out.join('\n'), calls, steps }
}
const stepOf = (r, name) => r.steps.find((e) => e.step === name)
const sims = (r) => r.calls.filter((c) => new URL(c.url).pathname === '/api/simulate')
const simArgs = (c) => (c.init.method === 'POST' ? JSON.parse(c.init.body) : Object.fromEntries(new URL(c.url).searchParams))

console.log('the market search')
{
  const { fetchImpl, calls } = world()
  const c = await searchCandidates({ ticker: 'CRCL', name: 'Circle Internet Group Inc.' }, { fetchImpl })
  check('it searches GeckoTerminal on Base by the ticker', calls.length === 1 && calls[0].url === `${GECKO}/search/pools?query=CRCL&network=base&include=base_token,quote_token`)
  check('candidates are the tokens carrying the ticker or the company\'s name, never the quote token or an unrelated one', c.map((x) => x.address).sort().join() === [REAL, FAKE1, FAKE2, OTHER].sort().join(), c.map((x) => x.symbol).join())
  check('...most liquid first, with the liquidity of their pools', c[0].address === REAL && c[0].liquidityUsd === 900000 && c[0].pools === 1 && c.at(-1).address === FAKE2)
  check('...and a stranger\'s name is shown without its link', c.find((x) => x.address === FAKE2).name === 'Visit … now')
  const down = await searchCandidates({ ticker: 'CRCL' }, { fetchImpl: world({ gecko: () => ({ __status: 429 }) }).fetchImpl })
  check('a search that cannot be read is null, not an empty market', down === null)
  check('terms: the ticker and the company\'s first word', termsFor({ ticker: 'crcl', name: 'Circle Internet Group Inc.' }).join() === 'CRCL,CIRCLE' && termsFor({ ticker: 'NVDA', name: 'NVDA' }).join() === 'NVDA')
}

console.log('a stranger\'s text')
{
  check('a link or a domain is cut out', cleanLabel('claim at https://x.co/a now') === 'claim at … now' && cleanLabel('go www.evil.io') === 'go …' && cleanLabel('TSLA tesla-drop.xyz/claim') === 'TSLA …')
  check('control and direction characters go, lines become one, length is capped', cleanLabel('a‮b\nc\u0000d') === 'a b c d' && cleanLabel('x'.repeat(60)).length === 28 && cleanLabel('x'.repeat(60)).endsWith('…'))
}

console.log('the search, then the buy')
{
  const r = await go({ query: 'Circle', ticker: 'CRCL' })
  check('the steps in order: search, candidates, verdicts, the pick, then the buy of the pick', r.steps.map((e) => e.step).join() === 'search,candidates,verdicts,pick,request,handed,guard_handed,guard_real,passport,quote,issuer_price,link', r.steps.map((e) => e.step).join())
  const batch = r.calls.filter((c) => c.url.includes('/verify?chain=base&addresses='))
  check('every candidate is asked about in one batch', batch.length === 1 && new URL(batch[0].url).searchParams.get('addresses').split(',').length === 4)
  const v = stepOf(r, 'verdicts').verdicts
  check('the look-alikes are refused as impostors, naming what they copy', v.filter((x) => x.decision === 'impostor').map((x) => x.address).sort().join() === [FAKE1, FAKE2].sort().join() && v.filter((x) => x.decision === 'impostor').every((x) => x.imitates === 'CRCLc' && !x.allow))
  check('another issuer\'s token is "not listed", refused, and said not to be fake for that', v.find((x) => x.address === OTHER).decision === 'not_listed' && !v.find((x) => x.address === OTHER).allow && /does not make it fake/.test(v.find((x) => x.address === OTHER).reason) && !/scam/i.test(v.find((x) => x.address === OTHER).reason))
  check('the pick is the one the issuer lists', stepOf(r, 'pick').address === REAL && stepOf(r, 'pick').how === 'search' && v.find((x) => x.address === REAL).listed_symbol === 'CRCLc')
  check('the quote is asked for the pick only, never a look-alike', sims(r).length === 1 && simArgs(sims(r)[0]).token === REAL && r.code === 0 && r.outcome === 'quoted', r.text)
  check('...and nothing is ever sent', !r.calls.some((c) => /eth_send|signature|private/i.test(String(c.init.body || '') + c.url)))
  const w = await go({ query: 'Circle', ticker: 'CRCL', from: '0x' + 'ab'.repeat(20), usd: 2 })
  check('with a wallet: the unsigned swap of the amount asked, for the pick', w.code === 0 && w.outcome === 'built' && w.calls.some((c) => c.url.includes('/routes') && new URL(c.url).searchParams.get('amountIn') === '2000000'), w.text)
  check('...dry-run first for that wallet, in a POST body', simArgs(sims(w)[0]).wallet === '0x' + 'ab'.repeat(20) && sims(w)[0].init.method === 'POST' && stepOf(w, 'dry_run').example === false)
  const ex = await go({ query: 'Circle', ticker: 'CRCL', dryRunWallet: '0x' + '11'.repeat(20) })
  check('a dry-run wallet is handed on to the buy: dry-run for, named an example, nothing built', simArgs(sims(ex)[0]).wallet === '0x' + '11'.repeat(20) && stepOf(ex, 'dry_run').example === true && ex.outcome === 'quoted' && !ex.calls.some((c) => c.url.includes('/route')), ex.text)
}

console.log('when the search does not surface the original')
{
  const noReal = { gecko: () => ({ data: [pool(FAKE1, USDC, 10)], included: [tok(FAKE1, 'CRCLc', 'Circle')] }) }
  const r = await go({ query: 'Circle', ticker: 'CRCL' }, noReal)
  check('a look-alike\'s answer names the real one: that is the pick, never the look-alike', stepOf(r, 'pick').address === REAL && stepOf(r, 'pick').how === 'pointer' && r.code === 0)
  const none = await go({ query: 'Circle', ticker: 'CRCL' }, { gecko: () => ({ data: [], included: [] }) })
  check('nothing found: no batch, and the buy looks the issuer\'s own up itself', stepOf(none, 'candidates').candidates.length === 0 && !none.calls.some((c) => c.url.includes('addresses=')) && none.calls.some((c) => c.url.includes('/api/find')) && none.code === 0, none.text)
}

console.log('a name, not a ticker')
{
  const r = await go({ query: 'Circle' })
  check('the ticker comes from the issuer-listed search on Base', stepOf(r, 'search').ticker === 'CRCL' && r.calls[0].url === 'https://pos.test/api/find?q=Circle')
  const unknown = await go({ query: 'Acme' }, { find: () => ({ match: 'none', matches: [] }) })
  check('a name the issuer does not list on Base: refused, nothing searched', unknown.code === 1 && !unknown.calls.some((c) => c.url.startsWith(GECKO)))
}

console.log('a request in a person\'s words (owner, 25.11: "Tesla 7000$" was searched as a stock called "Tesla 7000")')
{
  const cases = [
    ['Tesla 7000$', 'Tesla', 7000], ['buy $20 of SNDK on Base', 'SNDK', 20], ['\u043a\u0443\u043f\u0438 \u0442\u0435\u0441\u043b\u0443 \u043d\u0430 7000 \u0434\u043e\u043b\u043b\u0430\u0440\u043e\u0432', 'Tesla', 7000], ['\u0442\u0435\u0441\u043b\u044b \u043d\u0430 7 \u0442\u044b\u0441\u044f\u0447', 'Tesla', 7000],
    ['nvidia 7k', 'NVIDIA', 7000], ['$2 circle', 'Circle', 2], ['TSLA 50 usdc', 'TSLA', 50], ['$7,000 tesla', 'Tesla', 7000], ['NVDA $1,250.50', 'NVDA', 1250.5],
    ['7,5$ tesla', 'Tesla', 7.5], ['buy tesla for $50', 'Tesla', 50], ['Find me Tesla 7000 on Base', 'Tesla', 7000], ['Circle', 'Circle', null], ['apple', 'Apple', null], ['AAPL', 'AAPL', null],
  ]
  const bad = cases.filter(([t, q, u]) => { const r = parseIntent(t); return r.query !== q || r.usd !== u }).map(([t]) => `${t} -> ${JSON.stringify(parseIntent(t))}`)
  check('the stock and the amount come apart, in any order, in English or Russian, with $, usd, k or \u0442\u044b\u0441\u044f\u0447', bad.length === 0, bad.join(' | '))
  check('an amount alone names no stock', parseIntent('7000').query === '' && parseIntent('7000').usd === 7000)
  const r = await go({ query: 'Tesla 7000$' }, { find: () => ({ match: 'exact', matches: [{ chain: 'base', symbol: 'CRCLc', name: 'Circle Internet Group Inc.' }] }) })
  check('...and the flow searches for the stock and quotes the amount', r.calls[0].url === 'https://pos.test/api/find?q=Tesla' && stepOf(r, 'search').usd === 7000 && sims(r).length === 1 && simArgs(sims(r)[0]).usd === '7000', r.text)
  const field = await go({ query: 'Circle', ticker: 'CRCL', usd: 5 })
  check('without an amount in the words, the amount given beside them is used', sims(field).length === 1 && simArgs(sims(field)[0]).usd === '5')
  const none = await go({ query: '7000 usd', ticker: null })
  check('an amount with no stock: asked which stock, nothing bought', none.code === 2 && /which stock/.test(none.text))
}

console.log('the market search out (a third party\'s, limited by address): said, and the issuer-listed search instead')
// In a browser a limited search does not even show its 429: the answer carries no CORS header, so fetch throws.
for (const [status, gecko] of [['429', () => ({ __status: 429 })], ['500', () => ({ __status: 500 })], ['nothing a browser may read (fetch throws)', () => new TypeError('Failed to fetch')]]) {
  const r = await go({ query: 'Circle', ticker: 'CRCL' }, { gecko })
  check(`a market search that answers ${status}: said as out, never as an empty market`, (stepOf(r, 'candidates') || {}).unavailable === true && (stepOf(r, 'candidates') || {}).candidates.length === 0 && (stepOf(r, 'pick') || {}).how === 'market_search_unavailable' && /did not answer/.test(r.text), JSON.stringify({ c: stepOf(r, 'candidates'), pick: stepOf(r, 'pick') }))
  check('...then the original from the issuer-listed search, checked by the guard and quoted: the agent does not stop', r.calls.some((c) => c.url.includes('/api/find')) && stepOf(r, 'guard_real') && stepOf(r, 'guard_real').address === REAL && sims(r).length === 1 && simArgs(sims(r)[0]).token === REAL && r.code === 0, r.text)
}
{
  const r = await go({ query: 'Circle', ticker: 'CRCL' }, { gecko: () => ({ __status: 429 }), find: () => ({ __status: 503 }) })
  check('...and when the issuer-listed search is out too, it stops: exit 3, no quote', r.code === 3 && !sims(r).length && /issuer-listed search could not be read/.test(r.text), r.text)
}
{
  const none = await go({ query: 'Circle', ticker: 'CRCL' }, { gecko: () => ({ data: [], included: [] }) })
  check('a market search that answers with nothing is an empty market, not one that is out', stepOf(none, 'candidates').unavailable === false && stepOf(none, 'pick').how === 'issuer_search', JSON.stringify(stepOf(none, 'candidates')))
}

console.log('anything of ours unread stops it (exit 3)')
for (const [label, over] of [['the batch check', { batch: () => ({ __status: 503 }) }], ['the issuer-listed search', { find: () => ({ __status: 503 }) }]]) {
  const r = await go({ query: 'Circle', ticker: label === 'the issuer-listed search' ? null : 'CRCL' }, over)
  check(`${label} unreadable: exit 3, no quote`, r.code === 3 && !sims(r).length && !r.calls.some((c) => c.url.includes('/routes')), r.text)
}
{
  const bad = await go({ query: '', ticker: 'CRCL' })
  check('no stock named: exit 2', bad.code === 2)
  const badT = await go({ query: 'Circle', ticker: 'CR CL' })
  check('a ticker that is not one: exit 2', badT.code === 2)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
