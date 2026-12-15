// apps/ticker-arg.test.mjs: one ticker rule for every tool that takes a token (owner, 15.12): check_before_buy,
// simulate_buy, get_stock_passport (and /api/passport) and the symbols filter of list_recent_signals (and /api/signals).
// A ticker resolves only against the issuer's own list on that chain, exactly one token; several is refused with the
// candidates, none too; a look-alike's ticker never resolves; the resolved address is said in the answer.
// First the resolver (evm/core/stocks/ticker-arg.mjs) on its own, then each tool on the site on the loopback, whose
// Coinbase list holds NVDAc once and DUPc twice, beside a published look-alike of NVDAc whose own ticker is FAKEc.
//
// Run: node apps/ticker-arg.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveTokenArg, tickerRefusalSentence, TICKER_REFUSALS, TICKER, byTicker } from '../evm/core/stocks/ticker-arg.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { createSignals } from './stocks-signals.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const J = (x) => JSON.stringify(x)

const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20), X = '0x' + 'e9'.repeat(20)
const m = (address, symbol, q = 'exact') => ({ chain: 'base', symbol, address, match_quality: q })

console.log('the resolver')
{
  // A fake search that answers per chain, as the site's does, records what it was asked, and reads a fresh list
  // (coverage_verdict definite) unless told otherwise. `rows` are { chain, symbol, address, match_quality }.
  const D = { coverage_verdict: 'definite' }
  const asked = []
  const fake = (rows, extra = {}) => (chain, q) => { asked.push([q, chain]); return { ...D, match: rows.some((r) => r.chain === chain && r.match_quality === 'exact') ? 'exact' : 'none', matches: rows.filter((r) => r.chain === chain), held: [], ...extra } }
  const one = resolveTokenArg(fake([m(A.toUpperCase().replace('0X', '0x'), 'TSLAc')]), 'base', 'tslac')
  check('one exact match on the issuer\'s list resolves, and the address comes back lower case', one.address === A && !one.refusal, J(one))
  check('the search is asked on the chain the caller named', J(asked[0]) === J(['tslac', 'base']), J(asked))
  const two = resolveTokenArg(fake([m(A, 'DUPc'), m(B, 'DUPc')]), 'base', 'DUPc')
  check('two exact matches are ticker_ambiguous with both candidates, never a pick', two.refusal === 'ticker_ambiguous' && two.candidates.length === 2 && !two.address)
  const imp = resolveTokenArg(fake([], { impostor_matches: [{ address: X, symbol: 'FAKEc', imitates_symbol: 'TSLAc' }] }), 'base', 'FAKEc')
  check('a look-alike\'s ticker does not resolve: ticker_not_exact, and the look-alike is no candidate', imp.refusal === 'ticker_not_exact' && imp.candidates.length === 0 && !J(imp).includes(X), J(imp))
  const forged = resolveTokenArg(fake([m(X, 'TSLAc')], { impostor_matches: [{ address: X }] }), 'base', 'TSLAc')
  check('...even an address that got into the matches is refused when the same search calls it a look-alike', forged.refusal === 'ticker_not_exact' && !J(forged).includes(X), J(forged))
  const forgedUp = resolveTokenArg(fake([m(X, 'TSLAc')], { impostor_matches: [{ address: X.toUpperCase().replace('0X', '0x') }] }), 'base', 'TSLAc')
  check('...whatever the case of the look-alike\'s address', forgedUp.refusal === 'ticker_not_exact' && !J(forgedUp).toLowerCase().includes(X), J(forgedUp))
  const nearImp = resolveTokenArg(fake([m(A, 'TSLAc', 'name'), m(X, 'TSLAX', 'prefix')], { impostor_matches: [{ address: X }] }), 'base', 'tsla')
  check('a look-alike is never a candidate, even a near match', nearImp.refusal === 'ticker_not_exact' && nearImp.candidates.length === 1 && !J(nearImp).includes(X), J(nearImp))
  const both = fake([m(A, 'TSLAc'), { ...m(B, 'TSLAc'), chain: 'robinhood' }])
  const onBase = resolveTokenArg(both, 'base', 'TSLAc'), onRh = resolveTokenArg(both, 'robinhood', 'TSLAc')
  check('a ticker listed on both chains resolves per chain, each to its own address', onBase.address === A && onRh.address === B, J([onBase, onRh]))
  const other = resolveTokenArg(fake([{ ...m(A, 'TSLAc'), chain: 'robinhood' }]), 'base', 'TSLAc')
  check('a ticker listed only on the other chain is refused on this one', other.refusal === 'ticker_not_exact' && !J(other).includes(A), J(other))
  const leak = resolveTokenArg(() => ({ ...D, match: 'exact', matches: [{ ...m(A, 'TSLAc'), chain: 'robinhood' }], held: [] }), 'base', 'TSLAc')
  check('...even when the search hands back another chain\'s record', leak.refusal === 'ticker_not_exact', J(leak))
  const none = resolveTokenArg(fake([]), 'base', 'ZZZZ')
  check('an unknown ticker on a list read fresh is ticker_not_exact with no candidates', none.refusal === 'ticker_not_exact' && none.candidates.length === 0)
  const name = resolveTokenArg(fake([m(A, 'TSLAc', 'name')]), 'base', 'tesla')
  check('a name match only is refused, the near match a candidate', name.refusal === 'ticker_not_exact' && name.candidates[0].address === A)
  const co = (rows, extra = {}) => () => ({ ...D, match: 'none', matches: [], held: [], co_issuer_matches: rows, ...extra })
  check('an exact match on a co-issuer\'s list of the chain resolves', resolveTokenArg(co([{ ...m(B, 'EXAon'), issuer: 'ondo' }]), 'base', 'EXAon').address === B)
  check('...but not one on another chain', resolveTokenArg(co([{ ...m(B, 'EXAon'), chain: 'robinhood' }]), 'base', 'EXAon').refusal === 'ticker_not_exact')
  check('...nor a co-issuer match the same search calls a look-alike', resolveTokenArg(co([m(X, 'EXAon')], { impostor_matches: [{ address: X }] }), 'base', 'EXAon').refusal === 'ticker_not_exact')
  check('...and the issuer\'s exact match beside a co-issuer\'s is ticker_ambiguous, never a pick', resolveTokenArg(co([m(B, 'EXA')], { match: 'exact', matches: [m(A, 'EXA')] }), 'base', 'EXA').refusal === 'ticker_ambiguous')
  // The live shape (hotfix after #539): the search calls Coinbase's NVDAc and Dinari's NVDA exact for one query.
  const I = 'US67066G1040'
  const cbRow = { chain: 'base', issuer: 'coinbase', symbol: 'NVDAc', isin: I, address: A, match_quality: 'exact' }
  const dnRow = { chain: 'base', issuer: 'dinari', symbol: 'NVDA', isin: I, address: B, match_quality: 'exact' }
  const live = () => ({ ...D, match: 'exact', matches: [cbRow], co_issuer_matches: [dnRow], held: [] })
  check('a ticker names a symbol: NVDAc is Coinbase\'s NVDAc, though Dinari\'s NVDA shares its ISIN', resolveTokenArg(live, 'base', 'NVDAc').address === A)
  check('...NVDA is Dinari\'s NVDA, its exact symbol, not Coinbase\'s NVDAc less its "c"', resolveTokenArg(live, 'base', 'NVDA').address === B)
  check('...the ISIN names both: ticker_ambiguous with both', (() => { const r = resolveTokenArg(live, 'base', I); return r.refusal === 'ticker_ambiguous' && J(r.candidates).includes(A) && J(r.candidates).includes(B) })())
  check('...NVDA with no other list using that symbol is Coinbase\'s NVDAc less its "c"', resolveTokenArg(() => ({ ...D, match: 'exact', matches: [cbRow], held: [] }), 'base', 'NVDA').address === A)
  check('...two lists with the exact symbol stay ambiguous', resolveTokenArg(() => ({ ...D, match: 'exact', matches: [cbRow], co_issuer_matches: [{ ...dnRow, symbol: 'NVDAc' }], held: [] }), 'base', 'NVDAc').refusal === 'ticker_ambiguous')
  check('byTicker: a ticker never counts a row by its ISIN alone', byTicker([{ symbol: 'X', isin: 'ABC' }], 'ABC').length === 0 && byTicker([{ symbol: 'X', isin: I }], I).length === 1)
  check('the reasons are closed', TICKER_REFUSALS.join() === 'ticker_not_exact,ticker_ambiguous')
  const s = tickerRefusalSentence('ticker_ambiguous', 'base', two.candidates, { tool: 'get_stock_passport', nothing: 'No passport was given.' })
  check('the sentence names the tool to call again and the addresses, never a symbol', s.includes('Call get_stock_passport again') && s.includes(A) && !s.includes('DUPc') && s.endsWith('No passport was given.'), s)
  const up = tickerRefusalSentence('ticker_not_exact', 'base', [{ address: A.toUpperCase().replace('0X', '0x') }])
  check('a candidate in mixed case is still named in the sentence', up.includes(A) && /1 match by/.test(up), up)
  console.log('a list that was not read is no answer (review of #539)')
  const thrown = (f) => { try { f(); return null } catch (e) { return e } }
  const unread = [
    ['the search returns nothing', () => null],
    ['the search returns no matches list', () => ({ match: 'none' })],
    ['the list is a last good copy', () => ({ ...D, list_stale: true, match: 'none', matches: [], held: [] })],
    ['no definite verdict (a list not read fresh)', () => ({ coverage_verdict: 'partial', match: 'none', matches: [], held: [] })],
  ]
  for (const [label, f] of unread) {
    const e = thrown(() => resolveTokenArg(f, 'base', 'TSLAc'))
    check(`${label}: thrown as unavailable, never "no issuer-listed token has that ticker"`, e && e.unread === true && e.public === true && !/has exactly that ticker/.test(e.message) && /could not be read/.test(e.message), e ? e.message : 'not thrown')
  }
  check('an issuer-listed ticker still resolves while another list of the chain is not fresh: an exact match is a fact', resolveTokenArg(() => ({ coverage_verdict: 'partial', match: 'exact', matches: [m(A, 'TSLAc')], held: [] }), 'base', 'TSLAc').address === A)
  check('a cut-off address (0x1234abcd) is not a ticker', !TICKER.test('0x1234abcd') && TICKER.test('TSLAc') && TICKER.test('US88160R1014'))
}

// ── the site ──
console.log('the signals route searches inside the limiter (review of #539)')
{
  const order = []
  const sigs = createSignals({ chains: ['base', 'robinhood'], origin: 'https://example.test', history: null, readingsOf: () => [], trustedOf: () => null, trustedSet: () => new Set(), resolveSymbol: (c, s) => { order.push('search'); return { refusal: 'ticker_not_exact', candidates: [] } } })
  const fakeRes = () => ({ out: null })
  const send = (res, status, body) => { res.out = { status, body } }
  const req = { method: 'GET', headers: {} }
  const go = async (qs, gate) => { const res = fakeRes(); await sigs.route(req, res, new URL('https://example.test/api/signals' + qs), '/api/signals', { send, limitGate: async () => { order.push('gate'); return gate }, passActive: () => false }); return res.out }
  await go('?symbols=ZZZZ', false)
  check('the issuer lists are searched after the charge, never before it', order.join() === 'gate,search,search', order.join())
  order.length = 0
  await go('?symbols=ZZZZ', true)
  check('a caller over its limit gets no search at all', order.join() === 'gate', order.join())
  order.length = 0
  const bad = await go('?symbols=' + encodeURIComponent('A!'), false)
  check('a symbol of the wrong form is refused before the charge, as other bad requests are', bad.status === 400 && order.length === 0, JSON.stringify([bad, order]))
  sigs.stop?.()
}

const NV = '0xb200000000000000000000' + 'ab'.repeat(9), D1 = '0xb200000000000000000000' + 'd1'.repeat(9), D2 = '0xb200000000000000000000' + 'd2'.repeat(9)
const IMP = '0x' + '44'.repeat(20), IMP2 = '0x' + '45'.repeat(20)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ticker-arg-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
const lookalikes = [
  { address: IMP, symbol: 'NVDAc', name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: NV, first_seen_at: '2026-12-09T00:00:00Z' },
  { address: IMP2, symbol: 'FAKEc', name: 'NVIDIA', kind: 'registry_name', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: NV, first_seen_at: '2026-12-09T00:00:00Z' },
]
for (const [c, items] of [['base', lookalikes], ['robinhood', []]]) {
  fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-11T06:00:00Z', chain: c, counts: {}, items }))
}
const ONDO_REC = { issuer: 'ondo', chain_id: 4663, address: '0x' + 'd0'.repeat(20), symbol: 'EXAon', name: 'Example (Ondo Tokenized)', isin: null, underlying_symbol: 'EXA', multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true }
const DN = '0x92ecf6' + '00'.repeat(16) + 'dd'
const DINARI = Object.assign([{ address: '0x' + 'f1'.repeat(20), symbol: 'EXA.d', name: 'Example - Dinari', isin: null }, { address: DN, symbol: 'NVDA', name: 'NVIDIA - Dinari', isin: 'US67066G1040' }], { source: 'https://basescan.org/address/0x' + '11'.repeat(20), block: 256 })
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
const tok = (a, s, n, isin) => ({ contract_address: a, symbol: s, name: n, isin, multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-11T20:50:00Z', total_supply: '5' })
const fetchImpl = async (url) => {
  const u = String(url)
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [tok(NV, 'NVDAc', 'NVIDIA', 'US67066G1040'), tok(D1, 'DUPc', 'Dup One', 'US0000000001'), tok(D2, 'DUPc', 'Dup Two', 'US0000000002')] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: '0x' + 'cc'.repeat(20) }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  throw new Error('offline')
}
const t = Date.parse('2026-12-11T20:59:00Z')
const app = createStocksWeb({ listLocks: false, coIssuers: { readers: { ondo: async () => [ONDO_REC], dinari: async () => DINARI } }, b20: { enabled: false }, roots, fetchImpl, now: () => t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), code: { enabled: false }, signals: { dir: path.join(tmp, 'sig'), pools: null } })
const { port } = await app.start(0, '127.0.0.1')
const base = `http://127.0.0.1:${port}/stocks`
let ipN = 0
const ip = () => ({ 'x-real-ip': `198.51.100.${(ipN++ % 250) + 1}` })
const get = async (p) => { const r = await fetch(base + p, { headers: ip() }); return { status: r.status, j: await r.json() } }
const mcp = async (name, args) => (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...ip() }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json())
const refusedAs = (r, reason) => r.result?.isError === true && r.result.structuredContent?.code === 'bad_arguments' && r.result.structuredContent?.action === 'fix_arguments' && r.result.structuredContent?.reason === reason

try {
  await app.coRefresh()
  const f = await mcp('find_stock_token', { chain: 'base', query: 'FAKEc' })
  check('(the site\'s search does name the look-alike FAKEc, so the rule is what keeps it out)', J(f).includes(IMP2), J(f).slice(0, 300))

  console.log('get_stock_passport and /api/passport')
  const p = await mcp('get_stock_passport', { chain: 'base', ticker: 'NVDAc' })
  check('passport by ticker: the issuer\'s address, resolved_from_ticker, never the look-alike that copies the ticker', p.result?.structuredContent?.address === NV && p.result.structuredContent.resolved_from_ticker === 'NVDAc' && !J(p).includes(IMP), J(p).slice(0, 300))
  check('passport: an ambiguous ticker is refused with both candidates', refusedAs(p2 = await mcp('get_stock_passport', { chain: 'base', ticker: 'DUPc' }), 'ticker_ambiguous') && J(p2.result.structuredContent.candidates).includes(D1) && J(p2.result.structuredContent.candidates).includes(D2), J(p2))
  check('passport: a look-alike\'s own ticker does not resolve', refusedAs(p3 = await mcp('get_stock_passport', { chain: 'base', ticker: 'FAKEc' }), 'ticker_not_exact') && !J(p3).includes(IMP2), J(p3))
  check('passport: an unknown ticker is refused', refusedAs(await mcp('get_stock_passport', { chain: 'base', ticker: 'ZZZZ' }), 'ticker_not_exact'))
  const both = await mcp('get_stock_passport', { chain: 'base', ticker: 'NVDAc', address: NV })
  check('passport: address and ticker together, or neither, is bad_arguments', both.result?.structuredContent?.code === 'bad_arguments' && (await mcp('get_stock_passport', { chain: 'base' })).result?.structuredContent?.code === 'bad_arguments')
  const ap = await get('/api/passport?chain=base&ticker=NVDAc')
  check('/api/passport?ticker= resolves the same, and says so', ap.status === 200 && ap.j.address === NV && ap.j.resolved_from_ticker === 'NVDAc' && !J(ap.j).includes(IMP), ap.status + ' ' + J(ap.j).slice(0, 200))
  const ad = await get('/api/passport?chain=base&ticker=DUPc'), af = await get('/api/passport?chain=base&ticker=FAKEc')
  check('/api/passport: ambiguous and look-alike tickers are 400 bad_arguments with the reason', ad.status === 400 && ad.j.reason === 'ticker_ambiguous' && ad.j.candidates.length === 2 && af.status === 400 && af.j.reason === 'ticker_not_exact' && !J(af.j).includes(IMP2), J([ad, af]))

  console.log('list_recent_signals and /api/signals')
  const s = await mcp('list_recent_signals', { chain: 'base', symbols: ['NVDAc'] })
  check('signals by symbol: resolved to the issuer\'s address, said in resolved_symbols and the filter', J(s.result?.structuredContent?.resolved_symbols) === J([{ symbol: 'NVDAc', chain: 'base', address: NV }]) && J(s.result.structuredContent.filter.tokens) === J([NV]), J(s).slice(0, 400))
  const s0 = await mcp('list_recent_signals', { symbols: ['NVDAc'] })
  const s1 = await mcp('list_recent_signals', { symbols: ['TSLA'] })
  check('...with no chain, each chain is asked; a ticker on one chain only is fine', s0.result?.structuredContent?.resolved_symbols?.length === 1 && J(s1.result?.structuredContent?.resolved_symbols) === J([{ symbol: 'TSLA', chain: 'robinhood', address: '0x' + 'cc'.repeat(20) }]), J(s1).slice(0, 300))
  check('signals: an ambiguous ticker is refused with the candidates', refusedAs(s2 = await mcp('list_recent_signals', { chain: 'base', symbols: ['DUPc'] }), 'ticker_ambiguous') && s2.result.structuredContent.candidates.length === 2, J(s2))
  check('signals: a look-alike\'s ticker does not resolve', refusedAs(s3 = await mcp('list_recent_signals', { chain: 'base', symbols: ['FAKEc'] }), 'ticker_not_exact') && !J(s3).includes(IMP2), J(s3))
  check('signals: an unknown ticker is refused', refusedAs(await mcp('list_recent_signals', { symbols: ['ZZZZ'] }), 'ticker_not_exact'))
  const as = await get('/api/signals?chain=base&symbols=NVDAc'), ad2 = await get('/api/signals?chain=base&symbols=DUPc')
  check('/api/signals?symbols= resolves the same; an ambiguous one is a 400 with the reason', as.status === 200 && as.j.resolved_symbols?.[0]?.address === NV && ad2.status === 400 && ad2.j.reason === 'ticker_ambiguous', J([as.status, as.j.resolved_symbols, ad2.status, ad2.j.reason]))

  console.log('check_before_buy and simulate_buy')
  check('check_before_buy: ambiguous, look-alike and unknown tickers are refused', refusedAs(await mcp('check_before_buy', { chain: 'base', token: 'DUPc', usd: 100 }), 'ticker_ambiguous') && refusedAs(c3 = await mcp('check_before_buy', { chain: 'base', token: 'FAKEc', usd: 100 }), 'ticker_not_exact') && !J(c3).includes(IMP2) && refusedAs(await mcp('check_before_buy', { chain: 'base', token: 'ZZZZ', usd: 100 }), 'ticker_not_exact'))
  const sb = await mcp('simulate_buy', { chain: 'base', token: 'DUPc', usd: 100 })
  const sf = await mcp('simulate_buy', { chain: 'base', token: 'FAKEc', usd: 100 })
  check('simulate_buy: an ambiguous ticker is ticker_ambiguous, a look-alike\'s ticker ticker_not_exact, by the same rule', J(sb).includes('ticker_ambiguous') && J(sf).includes('ticker_not_exact') && !J(sf).includes(IMP2), J([sb, sf]).slice(0, 400))
  console.log('the ticker forms the changelog promises (review of #539)')
  const co = await mcp('get_stock_passport', { chain: 'robinhood', ticker: 'EXAon' })
  check('a co-issuer\'s own ticker (Ondo\'s EXAon on Robinhood Chain) resolves to its address', co.result?.structuredContent?.address === ONDO_REC.address && co.result.structuredContent.resolved_from_ticker === 'EXAon', J(co).slice(0, 300))
  const isin = await mcp('get_stock_passport', { chain: 'base', ticker: 'US67066G1040' })
  const co2 = await mcp('check_before_buy', { chain: 'robinhood', token: 'EXAon', usd: 100 })
  check('...and check_before_buy takes it the same way, naming that contract', co2.result?.structuredContent?.token_address === ONDO_REC.address || J(co2).includes(ONDO_REC.address), J(co2).slice(0, 300))
  check('an ISIN two issuers list on the chain (Coinbase NVDAc, Dinari NVDA) is ticker_ambiguous, both as candidates', refusedAs(isin, 'ticker_ambiguous') && J(isin.result.structuredContent.candidates).includes(NV) && J(isin.result.structuredContent.candidates).includes(DN), J(isin).slice(0, 400))
  console.log('a ticker names a symbol, not a share (hotfix after #539)')
  const cbN = await mcp('check_before_buy', { chain: 'base', token: 'NVDAc', usd: 50 })
  check('check_before_buy NVDAc on Base: Coinbase\'s NVDAc, though Dinari lists the same share as NVDA', cbN.result?.structuredContent?.token_address === NV && !J(cbN).includes('ticker_ambiguous'), J(cbN).slice(0, 300))
  const pN = await mcp('get_stock_passport', { chain: 'base', ticker: 'NVDAc' })
  check('...get_stock_passport NVDAc the same', pN.result?.structuredContent?.address === NV, J(pN).slice(0, 300))
  const pD = await mcp('get_stock_passport', { chain: 'base', ticker: 'NVDA' })
  check('...NVDA on Base: Dinari\'s NVDA, its exact symbol, not Coinbase\'s NVDAc', pD.result?.structuredContent?.address === DN, J(pD).slice(0, 300))
  const sN = await mcp('list_recent_signals', { chain: 'base', symbols: ['NVDAc'] })
  check('...the signals filter NVDAc names Coinbase\'s token only', J(sN.result?.structuredContent?.resolved_symbols) === J([{ symbol: 'NVDAc', chain: 'base', address: NV }]), J(sN).slice(0, 300))
  const cb = await mcp('check_before_buy', { chain: 'base', token: 'NVDAc', usd: 100 })
  const cs = cb.result?.structuredContent || {}
  check('check_before_buy by ticker: token_address is the issuer\'s contract, and the ticker as asked', cs.token_address === NV && cs.token === NV && cs.resolved_from_ticker === 'NVDAc' && !J(cb).includes(IMP), J(cs).slice(0, 300))
  check('...and its first sentence names that contract and says the decision is for it alone', typeof cs.summary === 'string' && cs.summary.startsWith(`The ticker resolved to ${NV} on Base, the issuer-listed token; this answer is for that exact contract only`) && cb.result.content[0].text.includes(NV), String(cs.summary).slice(0, 200))
  const cbAddr = await mcp('check_before_buy', { chain: 'base', token: NV, usd: 100 })
  check('...while an answer by address carries no ticker lead', !('resolved_from_ticker' in (cbAddr.result?.structuredContent || {})) && !/^The ticker resolved/.test(cbAddr.result?.structuredContent?.summary || ''))
  const sbOk = await mcp('simulate_buy', { chain: 'base', token: 'NVDAc', usd: 100 })
  check('simulate_buy by ticker quotes the issuer\'s address', J(sbOk).includes(NV) && !J(sbOk).includes(IMP) && !J(sbOk).includes('ticker_not_exact'), J(sbOk).slice(0, 300))
  const hs = await get('/api/signals?chain=base&symbols=DUPc')
  check('/api/signals tells an HTTP caller to call the route again, not an MCP tool', hs.status === 400 && /Call GET \/api\/signals again/.test(hs.j.error) && !/list_recent_signals/.test(hs.j.error), hs.j.error)
  const hu = await get('/api/signals?chain=base&symbols=ZZZZ')
  check('/api/signals: an unknown symbol is refused, never ignored for the whole feed', hu.status === 400 && hu.j.reason === 'ticker_not_exact' && !Array.isArray(hu.j.items), J(hu).slice(0, 200))
} catch (e) {
  check('the run', false, e && e.stack)
} finally {
  await app.stop?.()
  fs.rmSync(tmp, { recursive: true, force: true })
}
var p2, p3, s2, s3, c3

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
process.exit(0)
