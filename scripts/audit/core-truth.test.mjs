// scripts/audit/core-truth.test.mjs: the core-truth audit cuts each answer to its few fields, aggregates them per chain
// and issuer without naming a token, picks the strange cases by its own rules, and never sends or prints the key.
// Synthetic answers only.
//
// Run: node scripts/audit/core-truth.test.mjs
import fs from 'node:fs'
import { slimOf, summarize, quantile, strangeOf, markdownOf, ask, gapOf, offOf, inheritsUp } from './core-truth.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const A = (n) => '0x' + String(n).padStart(40, '0')

/** A synthetic simulate answer: quoted from `source` with a sell-back losing `loss`, a second venue `other` tokens. */
function answer ({ source = 'kyberswap', loss = 0.02, fit = true, tokens = 1, other = null, mid = 0.001, unfit = [] } = {}) {
  const venues = other === null ? {} : { [source === 'kyberswap' ? 'aerodrome' : 'kyberswap']: { result: 'ok', tokens_out: other, fit: true, unfit: [], sell_back_share: 1 - loss - 0.01 } }
  return {
    outcome: fit ? 'quoted' : 'checked',
    quote: { result: 'ok', source, tokens_out: tokens, fit, unfit, sell_back_share: 1 - loss, pool_price_impact: 0.001 },
    sell_back: { result: 'ok', round_trip_cost: loss },
    premium: { mid_premium: mid, effective_premium: mid + 0.003 },
    premium_check: { within: true },
    venues,
  }
}
const noFit = (share) => ({ outcome: 'checked', quote: { result: 'unknown', reason: 'no_fit_quote', source: null, fit: null, unfit: [] }, sell_back: { result: 'unknown', reason: 'no_buy_quote', round_trip_cost: null }, premium: {}, venues: { kyberswap: { result: 'ok', tokens_out: 3, fit: false, unfit: ['sell_back_low'], sell_back_share: share } } })
const refused = (reason) => ({ outcome: 'refused', verdict: { reason }, quote: null })

// slimOf
const s1 = slimOf({ chain: 'base', issuer: 'coinbase', address: A(1), minted: true, usd: 100, status: 200, body: answer({ source: 'aerodrome', loss: 0.48, tokens: 0.75, other: 0.76 }) })
check('a quoted answer is priced, with its source, fit, round trip and both venues\' tokens', s1.kind === 'priced' && s1.source === 'aerodrome' && s1.fit === true && s1.round_trip === 0.48 && s1.aero === 0.75 && s1.kyber === 0.76, JSON.stringify(s1))
check('...and its best line is the least loss of every line read', Math.abs(s1.best_loss - 0.48) < 1e-9 && s1.lines_read === 2)
const s2 = slimOf({ chain: 'robinhood', issuer: 'robinhood', address: A(2), usd: 1000, status: 200, body: noFit(0.29) })
check('no fit quote is unknown with its reason, and the unfit line\'s loss and reason are kept', s2.kind === 'unknown' && s2.reason === 'no_fit_quote' && Math.abs(s2.best_loss - 0.71) < 1e-9 && s2.unfit.includes('sell_back_low'), JSON.stringify(s2))
const s3 = slimOf({ chain: 'base', issuer: 'dinari', address: A(3), usd: 100, status: 200, body: refused('not_minted') })
check('a refusal is refused with the verdict\'s reason', s3.kind === 'refused' && s3.reason === 'not_minted')
const s4 = slimOf({ chain: 'base', issuer: 'dinari', address: A(4), usd: 100, status: 503, body: { error: 'the quote source is busy; try again in a few seconds' } })
check('a failed call is http with its status', s4.kind === 'http' && s4.reason === 'http_503')
const big = JSON.stringify(slimOf({ chain: 'base', issuer: 'coinbase', address: A(5), usd: 100, status: 200, body: { ...answer(), summary: 'X'.repeat(500), verdict: { list_proof: { registry_hash: 'h' } } } }))
check('the slim row keeps nothing of the answer but its fields (no summary, no verdict)', !big.includes('XXXX') && !big.includes('registry_hash'))

// inheritsUp: only nothing read, for a reason a size does not change
const nr = slimOf({ chain: 'base', issuer: 'dinari', address: A(6), usd: 100, status: 200, body: { outcome: 'checked', quote: { result: 'no_route' }, sell_back: {}, premium: {}, venues: {} } })
const vu = slimOf({ chain: 'base', issuer: 'dinari', address: A(6), usd: 100, status: 200, body: { outcome: 'checked', quote: { result: 'unknown', reason: 'venue_unchecked' }, sell_back: {}, premium: {}, venues: {} } })
const to = slimOf({ chain: 'base', issuer: 'dinari', address: A(6), usd: 100, status: 200, body: { outcome: 'checked', quote: { result: 'unknown', reason: 'timed_out' }, sell_back: {}, premium: {}, venues: {} } })
check('a larger size inherits no route and an unchecked venue, never a timeout, an unfit line or a price', inheritsUp(nr) && inheritsUp(vu) && !inheritsUp(to) && !inheritsUp(s2) && !inheritsUp(s1) && !inheritsUp(s3))

// quantile, gap, off
check('quantile: median, p90 and linear between ranks', quantile([1, 2, 3, 4], 0.5) === 2.5 && quantile([0, 10], 0.9) === 9 && quantile([], 0.5) === null && quantile([null, 5], 0.5) === 5)
check('the venue gap is a share of the larger, null unless both priced', Math.abs(gapOf({ aero: 0.9, kyber: 1 }) - 0.1) < 1e-9 && gapOf({ aero: null, kyber: 1 }) === null)
check('off the reference reads the pool mid first, the effective premium without one', offOf({ mid_premium: 0.01, eff_premium: 0.5 }) === 0.01 && offOf({ mid_premium: null, eff_premium: 0.05 }) === 0.05)

// summarize
const rows = []
const add = (address, usd, body, issuer = 'coinbase', status = 200) => rows.push(slimOf({ chain: 'base', issuer, address, minted: true, usd, status, body }))
add(A(10), 100, answer({ loss: 0.01, mid: 0.001 }))
add(A(11), 100, answer({ loss: 0.05, mid: 0.03 }))
add(A(12), 100, answer({ loss: 0.30, mid: -0.05 }))
add(A(13), 100, noFit(0.4))
add(A(14), 100, refused('paused'))
add(A(15), 100, { error: 'x' }, 'coinbase', 429)
add(A(10), 1000, answer({ loss: 0.2, tokens: 10, other: 9 }))
add(A(20), 100, answer({ loss: 0.03 }), 'dinari')
const sum = summarize(rows, { 'base:coinbase': { listed: 9, minted: 6, minted_unknown: 0 } }, { sizes: [100, 1000], rules: [0.5, 0.1] })
const c = sum['base:coinbase'].by_size[100]
check('counts per chain and issuer: listed from the list, asked and quotable from the rows', sum['base:coinbase'].listed === 9 && sum['base:coinbase'].asked === 6 && sum['base:coinbase'].quotable === 3 && sum['base:dinari'].asked === 1)
check('answered leaves out refusals and failed calls; priced counts only quotes', c.asked === 6 && c.answered === 4 && c.priced === 3)
check('the served round trip is over priced answers only', c.round_trip.n === 3 && Math.abs(c.round_trip.median - 0.05) < 1e-9)
check('the best line counts the unfit line too', c.best_loss.n === 4 && Math.abs(c.best_loss.p90 - (0.3 + (0.6 - 0.3) * 0.7)) < 1e-9, JSON.stringify(c.best_loss))
check('fit at a rule: lines at or under the loss, per rule', c.fit_at_rule['0.5'] === 3 && c.fit_at_rule['0.1'] === 2, JSON.stringify(c.fit_at_rule))
check('the server\'s own fit yes counts quoted fit answers', c.server_fit_yes === 3)
check('not priced, by kind and reason', c.not_priced['unknown:no_fit_quote'] === 1 && c.not_priced['refused:paused'] === 1 && c.not_priced['http:http_429'] === 1, JSON.stringify(c.not_priced))
check('unfit reasons are counted from every line read', c.unfit_reasons.sell_back_low === 1)
check('off the reference: over 2% either side', c.off_reference.n === 3 && c.off_reference.over === 2)
check('the venue gap at a size where both venues priced', sum['base:coinbase'].by_size[1000].venue_gap.n === 1 && sum['base:coinbase'].by_size[1000].venue_gap.over_strange === 1)
check('nothing in the summary names a token', !JSON.stringify(sum).includes('0x'))
const md = markdownOf(sum, { sizes: [100, 1000], rules: [0.5, 0.1] })
check('the markdown names no token, and has a row per size', !md.includes('0x') && md.includes('| $100 |') && md.includes('| $1000 |') && md.includes('### base:dinari'))
check('every table row has as many cells as its header', md.split('\n').filter((l) => l.startsWith('| ')).every((l, _, all) => l.split(' | ').length === all[0].split(' | ').length))

// strangeOf
const odd = []
const addOdd = (address, body) => odd.push(slimOf({ chain: 'base', issuer: 'coinbase', address, minted: true, usd: 100, status: 200, body }))
addOdd(A(30), answer({ loss: 0.02 }))
addOdd(A(31), answer({ loss: 0.6, fit: false }))
addOdd(A(32), answer({ loss: 0.02, tokens: 1, other: 0.8 }))
addOdd(A(33), { ...answer({ loss: 0.02 }), sell_back: { result: 'no_route', round_trip_cost: null } })
addOdd(A(34), answer({ loss: 0.7, fit: false }))
const picks = strangeOf(odd, 3)
check('strange cases: a fit with no exit, venues apart and a loss over half, one of each first', picks.length === 3 && picks[0].why.includes('fit_with_no_exit') && picks.some((p) => p.why.includes('venues_apart')) && picks.some((p) => p.why.includes('loss_over_half')), JSON.stringify(picks.map((p) => p.why)))
check('...and an ordinary answer is never picked', !picks.some((p) => p.address === A(30)))
check('...one per token', new Set(picks.map((p) => p.address)).size === picks.length)

// ask: the key goes in its header to the site only, and a busy answer is asked again
const seen = []
const KEY = 'pk_' + 'z'.repeat(30)
let n = 0
const fake = async (url, init) => { seen.push({ url, init }); n++; return n === 1 ? { status: 503, headers: new Headers({ 'retry-after': '2' }), json: async () => ({ error: 'the quote source is busy; try again in a few seconds' }) } : { status: 200, headers: new Headers(), json: async () => answer() } }
const waits = []
const got = await ask({ site: 'https://example.test', chain: 'base', address: A(1), usd: 100, key: KEY, fetchImpl: fake, wait: async (ms) => { waits.push(ms) } })
check('a busy 503 waits its Retry-After and asks again', got.status === 200 && waits[0] === 2000 && n === 2)
check('the key is sent in x-pos-key and never in the URL', seen.every((s) => s.init.headers['x-pos-key'] === KEY && !s.url.includes(KEY)))
const noKey = []
await ask({ site: 'https://example.test', chain: 'base', address: A(1), usd: 100, fetchImpl: async (url, init) => { noKey.push(init); return { status: 200, headers: new Headers(), json: async () => answer() } } })
check('without a key no x-pos-key header is sent', !('x-pos-key' in noKey[0].headers))
const src = fs.readFileSync(new URL('./core-truth.mjs', import.meta.url), 'utf8')
check('the script never prints the key (no console call names it)', !/console\.\w+\([^)]*\bkey\b(?!-file|\s*\?)/.test(src.replace(/'partner key'/g, '')))
check('the script never writes rows or the report under the repository by default (--rows is required)', /--rows=<file\.jsonl> is required/.test(src))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
