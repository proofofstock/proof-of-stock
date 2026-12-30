// apps/stocks-check-before-buy.test.mjs: check_before_buy as the site serves it. The order of the two calls (simulate_buy,
// then the passport), the wallet only in a POST body and never in the answer, the units charged before the work, a busy
// quote source passed on as a 503 rather than read as "unknown", no verdict answered as a decision, and the MCP tool
// (listed, a key refused before anything runs, the answer's lead first).
//
// Run: node apps/stocks-check-before-buy.test.mjs
import http from 'node:http'
import { createChecker, createCheckRoute, CHECK_TOOLS, CHECK_PATH, checkToolCall, TICKER_REFUSALS, withResolved } from './stocks-check-before-buy.mjs'
import { createMcpHttp, toolsFor } from './stocks-mcp-http.mjs'
import { readJsonBody } from './stocks-agent-test.mjs'
import { batchUnits } from './stocks-web.mjs'
import { assemble as simAssemble, parseInput as simParse, selectPrimary } from '../evm/core/stocks/simulate.mjs'
import { KEY_WARNING, currentOf } from '../evm/core/stocks/check-before-buy.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-01T15:00:02Z')
const A = '0xb2000000000000000000001e800a7f5189430cd0', W = '0x' + '11'.repeat(20), POOL = '0x' + 'c0'.repeat(20)
const USDC = { symbol: 'USDC', address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', decimals: 6 }
const LP = { issuer: 'coinbase', addresses_sha256: 'ab'.repeat(32), stale: false }
const listed = { listed: true, chain: 'base', address: A, issuer: 'coinbase', symbol: 'TSLAc', impostor: null, registries_checked: ['coinbase:base'] }
const passport = { address: A, list_proof: LP, issuer: { symbol: 'TSLAc', minted: true, paused: [], multiplier: 1, multiplier_pending: null },
  reference: { kind: 'nav_total_return', price_usd: 100, updated_at: '2026-12-01T14:59:22Z', age_s: 40, halted: false },
  latest: { observed_at: '2026-12-01T14:55:02Z', dex_price_usd: 100.3, dex_pool: POOL, age_s: 300, premium: 0.003, premium_refused: null, pools: { eligible: 1 }, liquidity: { deepest_pool_usd: 2e6, thin: false, pool_life_error: null, deepest_pool_life: { pool: POOL, state: 'alive', last_at: '2026-12-01T14:55:02Z', pending_fall: null }, pool_events_24h: [] } },
  notes: [], market_now: { session: 'regular' } }
// The pool's own mid read with the quote (slot0 at its block): a made-up $100.00, so the impact is +0.40%.
const quote = { result: 'ok', source: 'aerodrome', amountIn: '25000000', amountOut: '24900000', quotedAt: NOW - 2000, route: { kind: 'single_pool', pool: POOL }, mid: { sqrtPriceX96: (1n << 96n).toString(), zeroForOne: true } }
// The sell-back of the quoted tokens, the same one the line was judged on, as the server hands both to assemble.
const sellBack = { result: 'ok', source: 'aerodrome', amountIn: '24900000', amountOut: '24950000', quotedAt: NOW }
const selection = selectPrimary({ aerodrome: quote, sells: { aerodrome: sellBack }, amountIn: '25000000' })

// The issuer's record as the list holds it now: Coinbase's NAV carries no halt field.
// Base's sequencer up since long ago, as the site's simulate_buy says it on Base (without it, nothing is compared).
const SEQ_UP = { state: 'up', reason: null, status_since: '2026-06-01T00:00:00.000Z', grace_until: null, grace_s: 3600, block: 1, source: 'sequencer feed' }
const CURRENT = currentOf({ address: A, reference: { kind: 'nav_total_return', halted: null }, multiplier: 1, multiplier_pending: null })

// A fake site: simulateOf answers from simulate.mjs's own assemble; every call is logged in order.
// The site's search for a ticker (simulate_buy's data.find): exact matches, name matches, held records.
const B2 = '0x' + 'b2'.repeat(20)
const FOUND = {
  TSLAC: { match: 'exact', matches: [{ chain: 'base', symbol: 'TSLAc', address: A, match_quality: 'exact' }], held: [] },
  TWO: { match: 'exact', matches: [{ chain: 'base', symbol: 'TWO', address: A, match_quality: 'exact' }, { chain: 'base', symbol: 'TWO', address: B2, match_quality: 'exact' }], held: [] },
  ONRH: { match: 'exact', matches: [{ chain: 'robinhood', symbol: 'ONRH', address: B2, match_quality: 'exact' }], held: [] },
  // Base's live shape for a bare ticker: Coinbase's TSLAc by the bare ticker, Dinari's TSLA by its literal symbol.
  TSLA: { match: 'exact', query_normalized: 'tsla', matches: [{ chain: 'base', issuer: 'coinbase', symbol: 'TSLAc', address: A, match_quality: 'exact' }], co_issuer_matches: [{ chain: 'base', issuer: 'dinari', symbol: 'TSLA', address: B2, match_quality: 'exact' }], held: [] },
  TESLA: { match: 'fuzzy', matches: [{ chain: 'base', symbol: 'TSLAc', address: A, match_quality: 'name' }], held: [] },
}
function site ({ simStatus = 200, simBody = null, busy = false, current = CURRENT, withFind = true } = {}) {
  const calls = []
  const simulate = async (args, ctx) => {
    calls.push(['simulate', args, ctx])
    if (busy) return { status: 503, busy: true, body: { error: 'the quote source is busy; try again in a few seconds', retry_after_s: 2 }, headers: { 'retry-after': '2' } }
    if (simStatus !== 200) return { status: simStatus, body: simBody }
    const input = simParse(args).input
    return { status: 200, body: simAssemble({ input, verify: listed, listProof: LP, passport, quote, sellBack, selection, stable: USDC, decimals: 8, transfers: { state: 'open', reason: null }, sequencer: SEQ_UP, simulation: args.wallet ? { result: 'would_succeed', wallet: args.wallet, sell_leg: { result: 'would_succeed', reason: null, venue: 'aerodrome', sell_reverted: false } } : null, now: NOW }) }
  }
  // The site's passport comes with the issuer's record from the same read of the list (currentOf).
  const pass = async (c, a) => { calls.push(['passport', c, a]); return { status: 200, body: passport, ...(current ? { current } : {}) } }
  const find = (c, q) => {
    calls.push(['find', c, q])
    const f = FOUND[String(q).toUpperCase()] || { match: 'none', matches: [], held: [] }
    const matches = f.matches.filter((m) => m.chain === c)
    return { coverage_verdict: 'definite', lists_unread: [], ...f, match: matches.length ? f.match : 'none', matches }
  }
  return { calls, checker: createChecker({ simulate, passport: pass, ...(withFind ? { find } : {}), now: () => NOW, origin: 'https://example.test' }) }
}

console.log('the order of the calls')
{
  const s = site()
  const r = await s.checker.run({ chain: 'base', token: A, usd: 25, policy: { max_premium: 0.02, strict: false } }, { ip: '1.2.3.4', charge: { units: 10 }, startedAt: 1 })
  check('simulate_buy first, then the passport of the same token', s.calls.map((c) => c[0]).join() === 'simulate,passport' && s.calls[1][2] === A)
  check('simulate_buy is asked with the policy\'s limit, the caller\'s ip, charge and start', s.calls[0][1].max_premium === 0.02 && s.calls[0][2].ip === '1.2.3.4' && s.calls[0][2].charge.units === 10 && s.calls[0][2].startedAt === 1)
  check('a 200 with a decision and the links', r.status === 200 && r.body.decision === 'allow' && /\/api\/simulate\?chain=base&token=/.test(r.body.links.simulate), JSON.stringify(r.body.unchecked))
  check('policy allow carries buy_allowed and buy_ok', r.body.code === 'buy_allowed' && r.body.action === 'buy_ok')
  // strict is on by default on Base (owner, 15.12): the same token, no policy, is no allow, and says whose choice it is.
  const d0 = await s.checker.run({ chain: 'base', token: A, usd: 25 }, { ip: '1.2.3.4', charge: { units: 10 }, startedAt: 1 })
  check('Base, no policy: 200, unknown, buy_unverified and ask_human, strict on by default', d0.status === 200 && d0.body.decision === 'unknown' && d0.body.code === 'buy_unverified' && d0.body.action === 'ask_human' && d0.body.policy.strict === true && d0.body.policy_source.strict === 'default' && d0.body.unchecked.join() === 'trading_not_halted,multiplier_not_pending', JSON.stringify([d0.body.decision, d0.body.code, d0.body.unchecked]))
  // The list now, handed in beside the passport, decides the halt and the pending multiplier (audit, 05.12).
  const halted = site({ current: { ...CURRENT, halted: true } })
  const hl = await halted.checker.run({ chain: 'base', token: A, usd: 25 })
  check('the record of the list now says halted (not the passport reading): deny on trading_not_halted', hl.body.decision === 'deny' && hl.body.failed.includes('trading_not_halted'), JSON.stringify(hl.body.failed))
  check('a listed token halted by policy carries buy_denied, never buy_ok', hl.body.code === 'buy_denied' && hl.body.action === 'do_not_buy')
  const pend = site({ current: { ...CURRENT, multiplier_pending: 2 } })
  const pm = await pend.checker.run({ chain: 'base', token: A, usd: 25 })
  check('...and a pending multiplier in the list now: deny on multiplier_not_pending', pm.body.decision === 'deny' && pm.body.failed.includes('multiplier_not_pending'))
  const none = site({ current: null })
  const n = await none.checker.run({ chain: 'base', token: A, usd: 25 })
  check('a passport with no record of the list now: unknown, never allow on the reading alone', n.body.decision === 'unknown' && n.body.unchecked.includes('trading_not_halted'))
  const bad = site()
  const b = await bad.checker.run({ chain: 'base', token: A, usd: 0 })
  check('bad arguments: a 400 and no call at all', b.status === 400 && bad.calls.length === 0)
  const busy = site({ busy: true })
  const bz = await busy.checker.run({ chain: 'base', token: A, usd: 25 })
  check('a busy quote source is a 503 with Retry-After, not an unknown decision, and no passport is read', bz.status === 503 && bz.headers['retry-after'] === '2' && busy.calls.length === 1)
  // A simulation that could not finish in time is the server's own 503 (cause, never reason): passed on as it is, to be
  // asked again, never turned into a no-verdict decision about the token.
  const late = site({ simStatus: 503, simBody: { error: 'the simulation could not finish in time', code: 'simulation_timeout', cause: 'simulation_timeout', retry_after_s: 2 } })
  const lt = await late.checker.run({ chain: 'base', token: A, usd: 25 })
  check('a simulation past its deadline is a 503 simulation_timeout, not a decision', lt.status === 503 && lt.body.code === 'simulation_timeout' && lt.body.decision === undefined, JSON.stringify(lt.body))
  const held = site({ simStatus: 503, simBody: { error: 'no verdict', reason: 'factory_conflict', address: A } })
  const h = await held.checker.run({ chain: 'base', token: A, usd: 25 })
  check('no verdict because the chain contradicts the list: a 200 deny, and no passport read', h.status === 200 && h.body.decision === 'deny' && held.calls.length === 1)
  const reg = site({ simStatus: 503, simBody: { error: 'registry unavailable', registry_age_s: 2000 } })
  const g = await reg.checker.run({ chain: 'base', token: A, usd: 25 })
  check('the issuer\'s list could not be read: a 200 unknown', g.status === 200 && g.body.decision === 'unknown')
  check('unread registry carries buy_unknown and asks again', g.body.code === 'buy_unknown' && g.body.action === 'ask_again_later')
  const reread = site({ simStatus: 503, simBody: { error: 'the issuer list was read again while answering; ask again', chain: 'base' } })
  const rr = await reread.checker.run({ chain: 'base', token: A, usd: 25 })
  check('any other 503 (a list read again mid-answer) is passed on as a 503, not made a decision', rr.status === 503 && !rr.body.decision)
  const throws = createChecker({ simulate: site().checker ? (async (a) => ({ status: 200, body: simAssemble({ input: simParse(a).input, verify: listed, listProof: LP, passport, quote, stable: USDC, decimals: 8, transfers: { state: 'open' }, now: NOW }) })) : null, passport: async () => { throw new Error('boom') }, now: () => NOW })
  const t = await throws.run({ chain: 'base', token: A, usd: 25 })
  check('a passport that throws is no passport: unknown, never allow', t.status === 200 && t.body.decision === 'unknown')
}

console.log('a ticker, one call (owner, 15.12)')
{
  const s = site()
  // strict: false, as the by-address allows above: on Base the default is strict (15.12), and this compares the paths.
  const r = await s.checker.run({ chain: 'base', token: 'TSLAc', usd: 25, policy: { strict: false } })
  check('a ticker with one exact issuer-listed match is resolved first, then simulate_buy and the passport of that address', s.calls.map((c) => c[0]).join() === 'find,simulate,passport' && s.calls[1][1].token === A && s.calls[2][2] === A, s.calls.map((c) => c[0]).join())
  const inp = { chain: 'base', token: A, ticker: 'TSLAc' }
  const dn = withResolved({ decision: 'deny', summary: 'DENY for $25 of TSLAc on Base: max_premium 0.05 above 0.03. Under this policy; not advice.' }, inp)
  check('a DENY by ticker still opens with DENY; the contract follows it (review of #539, r2)', dn.summary.startsWith('DENY for $25') && dn.summary.indexOf('The ticker resolved to') > dn.summary.indexOf('DENY for') && dn.summary.endsWith('Under this policy; not advice.'), dn.summary)
  const uk = withResolved({ decision: 'unknown', summary: 'The US market is closed. UNKNOWN for $25 of TSLAc on Base: no rule failed. No evidence, no allow.' }, inp)
  check('...an UNKNOWN after a market note too: the note, the decision, then the contract', /^The US market is closed\. UNKNOWN for \$25 of TSLAc on Base: no rule failed\. The ticker resolved to /.test(uk.summary), uk.summary)
  check('...and an answer by address is left as it is', withResolved({ summary: 'ALLOW for x. y' }, { chain: 'base', token: A }).summary === 'ALLOW for x. y')
  const wt = site(), WAL = '0x' + '77'.repeat(20)
  await wt.checker.run({ chain: 'base', token: 'TSLAc', usd: 25, wallet: WAL, slippage_bps: 80, policy: { max_premium: 0.01 } })
  const sa = wt.calls.find((c) => c[0] === 'simulate')?.[1] || {}
  check('a ticker keeps every other argument: the amount, the wallet, the slippage and the policy reach simulate_buy with the resolved address (review of #539, r2)', sa.token === A && sa.usd === 25 && sa.wallet === WAL && sa.slippage_bps === 80 && sa.max_premium === 0.01, JSON.stringify(sa))
  check('the search is asked on the chain the caller named', s.calls[0][1] === 'base' && s.calls[0][2] === 'TSLAc', JSON.stringify(s.calls[0]))
  check('...the answer names the contract it resolved to, at the top and right after the decision\'s own sentence, never before it', r.body.token_address === A && r.body.token === A && /^(.*\. )?ALLOW for [^.]*(\.\d[^.]*)*\. The ticker resolved to /.test(r.body.summary) && r.body.summary.includes(`The ticker resolved to ${A} on Base; this answer is for that exact contract only`), r.body.summary)
  const dp = site(), rd = await dp.checker.run({ chain: 'base', token: 'TSLA', usd: 25, policy: { strict: false } })
  check('a bare ticker on Base decides Coinbase\'s token, and names Dinari\'s as also listed', rd.status === 200 && rd.body.token_address === A && dp.calls[1]?.[1]?.token === A && JSON.stringify(rd.body.also_listed) === JSON.stringify([{ address: B2, issuer: 'dinari' }]), JSON.stringify([rd.status, rd.body.token_address, rd.body.also_listed]))
  check('...in one sentence of ours after the summary, its address and the issuer\'s label', rd.body.summary.endsWith(`The ticker also names ${B2} on Dinari's list: this answer took ${A}, whose issuer's list publishes its pause state; pass another address to ask about it.`), rd.body.summary)
  const oc = site(), ro = await oc.checker.run({ chain: 'base', token: 'ONRH', usd: 25 })
  check('a ticker listed only on the other chain is refused on this one, nothing quoted', ro.status === 400 && ro.body.reason === 'ticker_not_exact' && !JSON.stringify(ro.body).includes(B2) && oc.calls.map((c) => c[0]).join() === 'find', JSON.stringify(ro.body))
  const ur = createChecker({ simulate: async () => { throw new Error('not asked') }, passport: async () => ({ status: 200, body: {} }), find: () => ({ match: 'none', matches: [], held: [], coverage_verdict: 'partial' }), now: () => NOW, origin: 'https://example.test' })
  const ru = await ur.run({ chain: 'base', token: 'TSLAc', usd: 25 })
  check('a list not read fresh is a 503 to ask again, never "no issuer-listed token has that ticker"', ru.status === 503 && ru.headers?.['retry-after'] === '30' && /could not be read/.test(ru.body.error) && !/has exactly that ticker/.test(ru.body.error), JSON.stringify(ru))
  check('...the same decision as by address, and the answer names the ticker it was resolved from', r.status === 200 && r.body.decision === 'allow' && r.body.code === 'buy_allowed' && r.body.resolved_from_ticker === 'TSLAc' && r.body.links.passport.includes(A), JSON.stringify([r.body.decision, r.body.resolved_from_ticker]))
  const a = site(), ra = await a.checker.run({ chain: 'base', token: 'TWO', usd: 25 })
  check('an ambiguous ticker is refused with bad_arguments, reason ticker_ambiguous and both candidates; nothing quoted', ra.status === 400 && ra.body.code === 'bad_arguments' && ra.body.reason === 'ticker_ambiguous' && ra.body.candidates.map((c) => c.address).join() === [A, B2].join() && a.calls.map((c) => c[0]).join() === 'find', JSON.stringify(ra.body))
  check('...its sentence names the count and the addresses, never a pick', /^2 issuer-listed tokens on Base have exactly that ticker or ISIN, and none is picked for you: /.test(ra.body.error) && ra.body.error.includes(B2) && !/TWO/.test(ra.body.error), ra.body.error)
  const n = site(), rn = await n.checker.run({ chain: 'base', token: 'tesla', usd: 25 })
  check('a ticker with name matches only is refused, ticker_not_exact, with the candidates; never the closest guessed', rn.status === 400 && rn.body.reason === 'ticker_not_exact' && rn.body.candidates[0]?.address === A && n.calls.map((c) => c[0]).join() === 'find', JSON.stringify(rn.body))
  const z = site(), rz = await z.checker.run({ chain: 'base', token: 'ZZZZ', usd: 25 })
  check('a ticker with no match at all is ticker_not_exact with no candidates, and says to search', rz.status === 400 && rz.body.reason === 'ticker_not_exact' && rz.body.candidates.length === 0 && /find_stock_token/.test(rz.body.error), rz.body.error)
  const nf = site({ withFind: false }), rf = await nf.checker.run({ chain: 'base', token: 'TSLAc', usd: 25 })
  check('check_before_buy without the search refuses a ticker, never quotes it', rf.status === 400 && nf.calls.length === 0)
  const bad = site(), rb = await bad.checker.run({ chain: 'base', token: 'not a ticker!', usd: 25 })
  check('a token that is neither an address nor a ticker is refused as before', rb.status === 400 && /^token must be a contract address \(0x and 40 hex digits\) or a ticker/.test(rb.body.error))
  check('the refusal reasons are simulate_buy\'s own, closed', TICKER_REFUSALS.join() === 'ticker_not_exact,ticker_ambiguous')
  const mt = await checkToolCall((x) => site().checker.run(x), { chain: 'base', token: 'TWO', usd: 25 }, {}, { text: (o, l) => ({ o, l }), fail: (m, c) => ({ isError: true, m, c }) })
  check('MCP: an ambiguous ticker is an error result with code bad_arguments / fix_arguments, the reason and the candidates as data', mt.isError === true && mt.structuredContent?.code === 'bad_arguments' && mt.structuredContent?.action === 'fix_arguments' && mt.structuredContent?.reason === 'ticker_ambiguous' && mt.structuredContent?.candidates.length === 2 && mt.content[0].text.includes(B2), JSON.stringify(mt))
}

console.log('over HTTP')
{
  const s = site()
  const charged = []
  const send = (res, status, body, type, headers = {}) => { res.writeHead(status, { 'content-type': type || 'application/json', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)) }
  const routeCheck = createCheckRoute({ checker: s.checker, limitGate: async (req, res, o) => { charged.push(o.units); return false }, readJsonBody, send, clientIp: () => '9.9.9.9', now: () => NOW })
  const server = http.createServer((req, res) => { const url = new URL(req.url, 'http://x'); return url.pathname === CHECK_PATH ? routeCheck(req, res, url) : send(res, 404, { error: 'not found' }) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}${CHECK_PATH}`
  const get = await fetch(`${base}?chain=base&token=${A}&usd=25&max_premium=0.02&min_liquidity_usd=off`)
  const gj = await get.json()
  check('GET: the policy from flat query fields, "off" turns a rule off', get.status === 200 && gj.policy.max_premium === 0.02 && gj.policy.min_liquidity_usd === null && gj.policy_source.max_premium === 'caller')
  check('GET without a wallet is charged 10 units, before the work', charged[0] === 10)
  check('no-store and CORS on the answer', get.headers.get('cache-control') === 'no-store' && get.headers.get('access-control-allow-origin') === '*')
  const wurl = await fetch(`${base}?chain=base&token=${A}&usd=25&wallet=${W}`)
  check('a wallet in a URL: 400 with the reason, one unit as on MCP, nothing run', wurl.status === 400 && /POST body/.test((await wurl.json()).error) && charged.join() === '10,1')
  const fixed = await fetch(`${base}?chain=base&token=${A}&usd=25&issuer_listed=false`)
  check('a fixed rule in the query: 400, one unit as on MCP', fixed.status === 400 && /always checked/.test((await fixed.json()).error) && charged.join() === '10,1,1')
  const post = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: A, usd: 25, wallet: W, policy: { require_dry_run: true, strict: false } }) })
  const pj = await post.json()
  check('POST with a wallet: 15 units, the dry run is a rule, the wallet is not in the answer', post.status === 200 && charged[3] === 15 && pj.wallet_checked === true && pj.decision === 'allow' && !JSON.stringify(pj).includes(W.slice(2)), JSON.stringify(pj.unchecked))
  const before = charged.length
  const both = await fetch(`${base}?chain=base`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  check('POST with a query: 400, one unit', both.status === 400 && charged.length === before + 1 && charged.at(-1) === 1)
  const big = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: A, usd: 25, pad: 'x'.repeat(2000) }) })
  check('a body over 1 KB: 413, one unit', big.status === 413 && charged.length === before + 2 && charged.at(-1) === 1)
  const key = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base', token: A, usd: 25, policy: { x: 'ab'.repeat(32) } }) })
  const kj = await key.json()
  check('a key in the policy: 400 with the warning, never echoed', key.status === 400 && kj.error === KEY_WARNING && !JSON.stringify(kj).includes('abab'))
  const put = await fetch(base, { method: 'PUT' })
  check('another method: 405', put.status === 405)
  const noEarly = charged.length
  const unk = await fetch(`${base}?chain=solana&token=${A}&usd=25`)
  check('without the site\'s early rule, an unknown chain is the one-unit refusal, as before', unk.status === 400 && /^chain must be one of /.test((await unk.json()).error) && charged.length === noEarly + 1 && charged.at(-1) === 1)
  server.close()
}

console.log('over HTTP, an unknown chain before the gate')
{
  const s = site()
  const charged = [], asked = []
  let allow = true
  const send = (res, status, body, type, headers = {}) => { res.writeHead(status, { 'content-type': type || 'application/json', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)) }
  const early = (req, res, units) => { asked.push(units); return allow }
  const routeCheck = createCheckRoute({ checker: s.checker, limitGate: async (req, res, o) => { charged.push(o.units); return false }, readJsonBody, send, clientIp: () => '9.9.9.9', now: () => NOW, early })
  const server = http.createServer((req, res) => routeCheck(req, res, new URL(req.url, 'http://x')))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}${CHECK_PATH}`
  const g = await fetch(`${base}?chain=solana&token=${A}&usd=25`)
  const gj = await g.json()
  const p = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: '__proto__', token: A, usd: 25 }) })
  check('GET and POST with an unknown chain: 400 in the same words with the fix, asked of the early rule for one unit, never the gate', g.status === 400 && /^chain must be one of /.test(gj.error) && typeof gj.fix === 'string' && g.headers.get('access-control-allow-origin') === '*' && p.status === 400 && asked.join() === '1,1' && charged.length === 0, JSON.stringify({ asked, charged, gj }))
  const usd = await fetch(`${base}?chain=base&token=${A}`)
  check('another refusal goes through the gate for its unit, never the early rule', usd.status === 400 && charged.join() === '1' && asked.length === 2)
  allow = false
  const left = await fetch(`${base}?chain=solana&token=${A}&usd=25`)
  check('when the early rule leaves it to the gate (a refused key), the gate answers first, as before', left.status === 400 && charged.join() === '1,1' && asked.length === 3)
  server.close()
}

console.log('over MCP')
{
  const s = site()
  const mcp = createMcpHttp({ chains: ['base', 'robinhood'], maxHours: 24, check: (args, ctx) => s.checker.run(args, ctx) })
  const call = async (args, id = 1) => (await mcp.handle(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'check_before_buy', arguments: args } }), { ip: '5.5.5.5' })).json
  check('the tool is listed, open-world and not idempotent, read-only', toolsFor(24).some((t) => t.name === 'check_before_buy' && t.annotations.openWorldHint === true && t.annotations.idempotentHint === false && t.annotations.readOnlyHint === true))
  // Owner, 25.12: Coinbase may change a Base multiplier with no notice. The tool says so, and what to do, where an agent
  // reads the rule: in the description and on the policy field; "nothing published" is never "nothing coming".
  const noNotice = /Coinbase may change (?:a Base|the) multiplier with no notice/
  check('the tool says Coinbase may change a Base multiplier with no notice, and to read it again before signing', noNotice.test(CHECK_TOOLS[0].description) && /read it again right before you sign/.test(CHECK_TOOLS[0].description))
  check('...and so does the multiplier_not_pending policy field: true on Base means none published, not none coming', noNotice.test(CHECK_TOOLS[0].inputSchema.properties.policy.properties.multiplier_not_pending.description) && /none published, not none coming/.test(CHECK_TOOLS[0].inputSchema.properties.policy.properties.multiplier_not_pending.description))
  check('every argument and policy field is described', Object.values(CHECK_TOOLS[0].inputSchema.properties).every((p) => typeof p.description === 'string' && p.description.length >= 15) && Object.values(CHECK_TOOLS[0].inputSchema.properties.policy.properties).every((p) => p.description.length >= 15))
  const ok = await call({ chain: 'base', token: A, usd: 25, policy: { strict: false } })
  check('an answer: the lead first, then the JSON, and structuredContent', ok.result && /^ALLOW /.test(ok.result.content[0].text) && ok.result.structuredContent.decision === 'allow' && JSON.parse(ok.result.content[1].text).decision === 'allow')
  check('MCP carries the policy code and action in both representations', ok.result.structuredContent.code === 'buy_allowed' && ok.result.structuredContent.action === 'buy_ok' && JSON.parse(ok.result.content[1].text).code === 'buy_allowed')
  const k = await call({ chain: 'base', token: A, usd: 25, wallet: 'ab'.repeat(32) })
  check('a key-shaped wallet: -32602 with the warning, before anything runs, never echoed', k.error && k.error.code === -32602 && k.error.message.includes(KEY_WARNING) && !k.error.message.includes('abab') && s.calls.filter((c) => c[0] === 'simulate').length === 1)
  const strictCalls = s.calls.length
  const dflt = await call({ chain: 'base', token: A, usd: 25 })
  check('MCP, Base, no policy: UNKNOWN, buy_unverified and ask_human in both representations, the lead says strict: false is the weaker check', s.calls.length > strictCalls && /^UNKNOWN /.test(dflt.result.content[0].text) && /strict: false, the weaker check/.test(dflt.result.content[0].text) && dflt.result.structuredContent.code === 'buy_unverified' && dflt.result.structuredContent.action === 'ask_human' && JSON.parse(dflt.result.content[1].text).action === 'ask_human', dflt.result && dflt.result.content[0].text)
  // What clears each rule left unknown, and the question for the human (27.12): in both representations, and over HTTP too.
  const bodies = [dflt.result.structuredContent, JSON.parse(dflt.result.content[1].text), (await s.checker.run({ chain: 'base', token: A, usd: 25 })).body]
  check('unchecked_detail and human_question are the same in structuredContent, in the JSON text and in the HTTP body', bodies.every((b) => JSON.stringify(b.unchecked_detail) === JSON.stringify([{ rule: 'trading_not_halted', reason: 'no_source', clears: 'human_only' }, { rule: 'multiplier_not_pending', reason: 'no_source', clears: 'human_only' }]) && /^Before buying \$25 of TSLAc on Base, I could not check /.test(b.human_question) && b.human_question === bodies[0].human_question), JSON.stringify(bodies.map((b) => [b.unchecked_detail, b.human_question])))
  const okd = ok.result.structuredContent
  check('...an allow is never ask_human: an empty list and no question', okd.action === 'buy_ok' && JSON.stringify(okd.unchecked_detail) === '[]' && okd.human_question === null)
  check('the tool names both fields', /unchecked_detail/.test(CHECK_TOOLS[0].description) && /human_question/.test(CHECK_TOOLS[0].description))
  const kp = await call({ chain: 'base', token: A, usd: 25, policy: { max_premium: 'ab'.repeat(32) } })
  // The same refusal as a key at the top level, before anything else: never the parser's later refusal of the policy
  // (which carries a call that works), so the key check itself holds.
  check('...and a key inside the policy, the same', kp.error && kp.error.code === -32602 && kp.error.message === `invalid arguments for check_before_buy: ${KEY_WARNING}`, kp.error && kp.error.message)
  const fx = await call({ chain: 'base', token: A, usd: 25, policy: { issuer_listed: false } })
  // Refused by the tool's own parser in the server's precheck, before a held payment is taken (26.12): -32602, as the
  // schema's refusals are, never a result.
  check('a fixed rule in the policy: -32602 bad_arguments, not a decision', fx.error && fx.error.code === -32602 && fx.error.data?.code === 'bad_arguments' && /always checked/.test(fx.error.message) && !fx.result, JSON.stringify(fx).slice(0, 300))
  const busy = site({ busy: true })
  const bm = createMcpHttp({ chains: ['base'], maxHours: 24, check: (a, c) => busy.checker.run(a, c) })
  const b = (await bm.handle(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'check_before_buy', arguments: { chain: 'base', token: A, usd: 25 } } }), {})).json
  check('busy: an error result that says when to retry', b.result.isError === true && /retry after 2 s/.test(b.result.content[0].text))
  const none = await checkToolCall(undefined, {}, {}, { text: (o) => o, fail: (m) => ({ isError: true, m }) })
  check('a server without the check says so', none.isError && /not available/.test(none.m))
  const units = (args) => batchUnits(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_before_buy', arguments: args } }))
  check('the MCP charge: 10, 15 with a wallet, 1 for arguments that do not parse', units({ chain: 'base', token: A, usd: 25 }) === 10 && units({ chain: 'base', token: A, usd: 25, wallet: W }) === 15 && units({ chain: 'base', token: 'not a ticker!', usd: 25 }) === 1 && units({ chain: 'base', token: 'TSLAc', usd: 25 }) === 10)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
