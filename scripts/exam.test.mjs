// scripts/exam.test.mjs: the exam scores a site that tells the truth as perfect, and catches each way a site could lie
// or fail: a look-alike called listed, a listed token called not listed or a fake, a list proof that is not the
// issuer's, price evidence that does not replay, a refusal. Its workflow publishes to the exam branch only.
//
// Run: node scripts/exam.test.mjs
import fs from 'node:fs'
import { runExam, reportMarkdown, strangers, tooFewAsked, freeMinuteOf, createPacer, FREE_MINUTE_DEFAULT } from './exam.mjs'
import { apiPage } from '../apps/stocks-api-page.mjs'
import { ADDRESSES_PER_UNIT } from '../apps/stocks-mcp-http.mjs'
import { WIDGET_PER_MIN } from '../apps/stocks-widget.mjs'
import { addressesSha256 } from '../evm/core/stocks/list-proof.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const a = (n) => '0x' + String(n).repeat(40).slice(0, 40)
const CB = [a(1), a(2), '0xb20000000000000000000078ee7ce2fe4908108c'], CB_NOSUPPLY = a(3), RH = [a(4)], IMP = a(5), PAIR = a(6)
const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body })
const cbSha = addressesSha256([...CB, CB_NOSUPPLY].map((address) => ({ address }))), rhSha = addressesSha256(RH.map((address) => ({ address })))

function site (lie = null) {
  const listed = (c) => (c === 'base' ? [...CB, CB_NOSUPPLY] : RH)
  return async (url, init = {}) => {
    const u = new URL(String(url))
    if (u.host === 'api.coinbase.com') return json(200, { tokens: [...CB.map((x) => ({ contract_address: x, total_supply: 5 })), { contract_address: CB_NOSUPPLY }] })
    if (u.host === 'api.robinhood.com') return json(200, { assets: RH.map((x) => ({ deployments: [{ chainId: 4663, contractAddress: x }] })) })
    if (u.pathname.endsWith('/api/impostors')) return json(200, { chains: { base: { items: [{ address: IMP }] }, robinhood: { items: [] } } })
    if (u.pathname.endsWith('/api/passport')) {
      if (u.searchParams.get('address') === '0xb20000000000000000000078ee7ce2fe4908108c' || u.searchParams.get('address') === '0x322f0929c4625ed5bad873c95208d54e1c003b2d') return json(200, { sources: { pools_counted: { paired_with_addresses: [PAIR] } }, latest: { price_evidence: { evidence: 'onchain', rpc: 'https://rpc.example', multicall: '0xca11', calldata: '0x01', block_number: 7, return_data: '0xaa' } } })
      return json(200, { latest: { price_evidence: { evidence: 'none' } } })
    }
    if (u.host === 'rpc.example') return json(200, { result: lie === 'replay' ? '0xbb' : '0xaa' })
    if (u.pathname.endsWith('/verify')) {
      const c = u.searchParams.get('chain')
      if (lie === 'refuse') return json(503, { error: 'registry unavailable' })
      const results = u.searchParams.get('addresses').split(',').map((x) => {
        let listed_ = listed(c).includes(x)
        if (lie === 'impostor-listed' && x === IMP) listed_ = true
        if (lie === 'drop' && x === CB[0]) listed_ = false
        return { address: x, listed: listed_, impostor: x === IMP || (lie === 'fake' && x === CB[1]) ? { imitates_symbol: 'X' } : null, minted: c === 'base' && listed_ ? (lie === 'minted' ? true : x !== CB_NOSUPPLY) : null, listed_on_other_chain: c === 'robinhood' && [...CB, CB_NOSUPPLY].includes(x) ? { chain: 'base' } : null }
      })
      return json(200, { results, list_proof: { addresses_sha256: lie === 'proof' && c === 'base' ? 'f'.repeat(64) : c === 'base' ? cbSha : rhSha } })
    }
    return json(404, {})
  }
}
const exam = (lie) => runExam({ fetchImpl: site(lie), pauseMs: 0, sleep: async () => {} })

const ok = await exam(null)
check('a truthful site scores perfect, with no failures', ok.failures_total === 0 && ok.metrics.false_listed === 0 && ok.metrics.false_not_listed === 0 && ok.metrics.lookalikes_caught === 1 && ok.metrics.list_proof.base.match && ok.metrics.list_proof.robinhood.match, JSON.stringify(ok.failures))
check('the set has every group, with a reproducible hash', ok.set.counts.A === 5 && ok.set.counts.B === 1 && ok.set.counts.C > 2 && ok.set.counts.D === 4 && /^[0-9a-f]{64}$/.test(ok.set.sha256) && ok.set.sha256 === (await exam(null)).set.sha256)
check('strangers are derived from the day: the same day gives the same, another day other ones', strangers('2026-11-12base').join() === strangers('2026-11-12base').join() && strangers('2026-11-12base')[0] !== strangers('2026-11-13base')[0])
const cases = [
  ['impostor-listed', (r) => r.metrics.false_listed === 1, 'a look-alike answered listed'],
  ['drop', (r) => r.metrics.false_not_listed === 1, 'a listed token answered not listed'],
  ['fake', (r) => r.metrics.real_called_fake === 1, 'a listed token flagged as a fake'],
  ['minted', (r) => r.metrics.minted_wrong === 1, 'minted disagreeing with total_supply'],
  ['proof', (r) => r.metrics.list_proof.base.match === false, 'a list proof that is not the issuer\'s'],
  ['replay', (r) => r.metrics.price_evidence.same_bytes === 0 && r.failures.some((f) => f.group === 'price'), 'price evidence that does not replay'],
  ['refuse', (r) => r.metrics.refused > 0 && r.metrics.false_not_listed === 0, 'a refusal counted as a refusal, never as not listed'],
]
for (const [lie, test, what] of cases) { const r = await exam(lie); check(`it catches: ${what}`, test(r), JSON.stringify(r.metrics)) }
const md = reportMarkdown(ok)
check('the report says what was asked, the set hash, every check and how to rerun', md.includes(ok.set.sha256) && /node scripts\/exam\.mjs/.test(md) && /False "listed"/.test(md) && /hello@proofofstock.com/.test(md))
let threw = false
try { await runExam({ fetchImpl: async () => json(503, {}), pauseMs: 0, sleep: async () => {} }) } catch (_) { threw = true }
check('no exam without the truth: an issuer list that cannot be read stops it', threw)

// 15.12: Coinbase's list passed 500 tokens. Read as one page of 500, a list that long could not be told from a cut one,
// so the exam refused it and no report landed. It is read now as the site reads it: every page, cursor by cursor, and a
// full last page with no cursor kept only when a read at a smaller page holds the same addresses.
const big = (n) => Array.from({ length: n }, (_, i) => '0x' + (i + 1).toString(16).padStart(40, '0'))
function pagedSite (tokens, mode) {
  const base = site(null), cbProof = addressesSha256(tokens.map((address) => ({ address })))
  let coinbaseReads = 0
  const f = async (url, init = {}) => {
    const u = new URL(String(url))
    if (u.host === 'api.coinbase.com') {
      coinbaseReads++
      const size = Number(u.searchParams.get('page_size')), from = Number(u.searchParams.get('page_token') || 0)
      // 'cut': the big page stops at its size with no cursor; a smaller page follows its cursors to the end.
      const page = tokens.slice(from, from + size)
      const more = mode === 'cut' && size >= 500 ? false : from + size < tokens.length
      return json(200, { tokens: page.map((x) => ({ contract_address: x, total_supply: 1 })), ...(more ? { next_page_token: String(from + size) } : {}) })
    }
    if (u.pathname.endsWith('/verify') && u.searchParams.get('chain') === 'base') {
      const results = u.searchParams.get('addresses').split(',').map((x) => ({ address: x, listed: tokens.includes(x), impostor: x === IMP ? { imitates_symbol: 'X' } : null, minted: tokens.includes(x) ? true : null, listed_on_other_chain: null }))
      return json(200, { results, list_proof: { addresses_sha256: cbProof } })
    }
    // Base's tokens asked on Robinhood Chain (group D): not listed there, listed on Base.
    if (u.pathname.endsWith('/verify') && u.searchParams.get('chain') === 'robinhood') {
      const r = await (await base(url, init)).json()
      for (const x of r.results) if (tokens.includes(x.address)) x.listed_on_other_chain = { chain: 'base' }
      return json(200, r)
    }
    return base(url, init)
  }
  f.reads = () => coinbaseReads
  return { f, cbProof }
}
{
  const tokens = big(1234), { f, cbProof } = pagedSite(tokens, 'paged')
  let r = null, why = ''
  try { r = await runExam({ fetchImpl: f, pauseMs: 0, sleep: async () => {} }) } catch (e) { why = e.message }
  check('a Coinbase list longer than one page is read whole, page by page', r && r.set.counts.A === tokens.length + RH.length && r.metrics.list_proof.base.issuer === cbProof && f.reads() === 3, why || `A ${r.set.counts.A}, reads ${f.reads()}`)
  check('...and the exam scores it as before, with no failures', r && r.failures_total === 0 && r.metrics.false_not_listed === 0, why || JSON.stringify(r.metrics).slice(0, 300))
}
{
  const { f } = pagedSite(big(1234), 'cut')
  let why = null
  try { await runExam({ fetchImpl: f, pauseMs: 0, sleep: async () => {} }) } catch (e) { why = e.message }
  check('a full page with no cursor that a smaller read does not confirm is a cut list: no exam', /coinbase list could not be read \(coinbase: list_may_be_cut/.test(String(why)), String(why))
}
{
  const tokens = big(500), { f, cbProof } = pagedSite(tokens, 'paged')
  let r = null, why = ''
  try { r = await runExam({ fetchImpl: f, pauseMs: 0, sleep: async () => {} }) } catch (e) { why = e.message }
  check('a list of exactly one full page is kept once a smaller read confirms it', r && r.set.counts.A === 500 + RH.length && r.metrics.list_proof.base.issuer === cbProof && f.reads() === 6, why || `A ${r.set.counts.A}, reads ${f.reads()}`)
}
{
  const seen = []
  const f = async (url, init = {}) => { if (String(url).includes('api.coinbase.com')) seen.push(init.headers?.['user-agent']); return site(null)(url, init) }
  try { await runExam({ fetchImpl: f, pauseMs: 0, sleep: async () => {} }) } catch (_) { /* the check below says it */ }
  check('the exam still names itself to Coinbase', seen.length > 0 && seen.every((x) => x === 'proofofstock-exam'), seen.join())
}

// 16.12: one held new listing refused its whole batch of 50 (503), the exam asked on without a pause, the free minute
// was spent and every batch after it came back as the pass's 402, scored as a site failure. Now every call is paced by
// the units the site charges, a 402 or 429 is waited out and asked again, and a held listing refuses only itself.
// A site that keeps the free minute as stp-web does: a sliding 60 s of units on the exam's own clock, 402 past it.
function meteredSite (tokens, { held = [], unheld = [], stuck = [], holdLookalike = false, reasons = ['newly_listed'], cap = 60, apiMinute = null, refuseFirst = 0, retryAfter = null, always = null } = {}) {
  const { f } = pagedSite(tokens, 'paged')
  let t = 1_800_000_000_000
  const spent = [], log = []
  let refusalsLeft = refuseFirst
  const now = () => t
  const sleep = async (ms) => { t += ms }
  const units = (u) => (u.pathname.endsWith('/api/passport') ? 3 : u.searchParams.get('addresses') ? Math.max(1, Math.ceil(u.searchParams.get('addresses').split(',').length / 10)) : 1)
  const withHeaders = (r, h = {}) => ({ ...r, headers: { get: (k) => h[k.toLowerCase()] ?? null } })
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url))
    if (u.host !== 'proofofstock.com') return f(url, init)
    if (u.pathname === '/api') return { status: apiMinute ? 200 : 404, ok: !!apiMinute, text: async () => (apiMinute ? `<div class="ap-tier free"><span class="ap-tier-k">Free</span><b>${apiMinute} units</b><span>a minute</span></div>` : '') }
    if (always) { log.push({ t, status: always }); return withHeaders(json(always, { error: 'the free minute is used up' }), retryAfter ? { 'retry-after': String(retryAfter) } : {}) }
    const u_ = units(u)
    while (spent.length && spent[0].t <= t - 60_000) spent.shift()
    const used = spent.reduce((a, x) => a + x.u, 0)
    if (refusalsLeft > 0 || used + u_ > cap) {
      if (refusalsLeft > 0) refusalsLeft--
      log.push({ t, status: 402 })
      return withHeaders(json(402, { error: 'the free minute is used up' }), retryAfter ? { 'retry-after': String(retryAfter) } : {})
    }
    spent.push({ t, u: u_ })
    log.push({ t, status: 200, u: u_, path: u.pathname })
    const list = (u.searchParams.get('addresses') || '').split(',')
    const h = u.searchParams.get('chain') === 'base' && (list.find((x) => held.includes(x)) || (holdLookalike && list.find((x) => x && !tokens.includes(x))))
    if (u.pathname.endsWith('/verify') && h) return withHeaders(json(503, { error: 'no verdict yet', reason: reasons[held.indexOf(h) % reasons.length] ?? 'newly_listed', held: true, held_since: new Date(t - (stuck.includes(h) ? (stuck.indexOf(h) % 2 ? -2 : 9) : 1) * 86400e3).toISOString(), chain: u.searchParams.get('chain'), address: h }), { 'retry-after': '60' })
    const o = u.searchParams.get('chain') === 'base' && list.find((x) => unheld.includes(x))
    if (u.pathname.endsWith('/verify') && o) return withHeaders(json(503, { error: 'our mirror is out', reason: ['factory_check_unavailable', 'a_later_reason', 'newly_listed'][unheld.indexOf(o) % 3], held: unheld.indexOf(o) % 3 === 1, held_since: new Date(t).toISOString(), chain: u.searchParams.get('chain'), address: o }), { 'retry-after': '60' })
    return withHeaders(await f(url, init))
  }
  // The most units the site counted in any 60 s.
  const peak = () => Math.max(0, ...log.filter((x) => x.u).map((x) => log.filter((y) => y.u && y.t > x.t - 60_000 && y.t <= x.t).reduce((a, y) => a + y.u, 0)))
  return { fetchImpl, now, sleep, log, peak }
}
{
  const tokens = big(1234), held = [tokens[7], tokens[60], tokens[61], tokens[1200]]
  const s = meteredSite(tokens, { held })
  let r = null, why = ''
  try { r = await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (e) { why = e.message }
  check('a long list is asked whole within the free minute: no call is refused for the rate', r && r.metrics.rate_refused === 0 && !s.log.some((x) => x.status === 402) && s.peak() <= 60, why || `rate_refused ${r?.metrics.rate_refused}, 402s ${s.log.filter((x) => x.status === 402).length}, peak ${s.peak()}`)
  check('...and each is counted as held (refused_held), the site answering as designed', r && r.metrics.refused_held === held.length && r.metrics.refused_held === r.metrics.refused)
  check('...a held new listing refuses only itself, and its batch neighbours are answered', r && r.metrics.refused === held.length && r.metrics.unasked === 0 && r.failures_total === 0 && r.metrics.asked === Object.values(r.set.counts).reduce((x, y) => x + y, 0) - held.length, why || JSON.stringify({ refused: r?.metrics.refused, unasked: r?.metrics.unasked, failures: r?.failures.slice(0, 3) }))
  check('...and the run is an exam', r && !tooFewAsked(r), why)
}
{
  // A named refusal the site does not mark held (our own mirror outage) is a refusal, never counted as held.
  // unheld: our mirror outage (held false), a later reason marked held, and a pinned reason not marked held.
  const tokens = big(300), held = [tokens[7]], unheld = [tokens[60], tokens[61], tokens[62]]
  const s = meteredSite(tokens, { held, unheld })
  let r = null, why = ''
  try { r = await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (e) { why = e.message }
  check('a named refusal the site does not mark held is not counted as held', r && r.metrics.refused === 4 && r.metrics.refused_held === 1, why || JSON.stringify({ refused: r?.metrics.refused, held: r?.metrics.refused_held }))
}
{
  // A hold that began over a week ago is stuck: a refusal, never held by design.
  const tokens = big(300), held = [tokens[7], tokens[8], tokens[9]], stuck = [tokens[8], tokens[9]]
  const s = meteredSite(tokens, { held, stuck })
  let r = null, why = ''
  try { r = await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (e) { why = e.message }
  check('a hold older than a week, or starting in the future, is not counted as held', r && r.metrics.refused === 3 && r.metrics.refused_held === 1, why || JSON.stringify({ refused: r?.metrics.refused, held: r?.metrics.refused_held }))
}
{
  // Each hold reason of listing-hold.mjs counts as held.
  const tokens = big(300), held = [tokens[7], tokens[8], tokens[9]]
  const s = meteredSite(tokens, { held, reasons: ['newly_listed', 'listing_burst', 'chain_unconfirmed'] })
  let r = null, why = ''
  try { r = await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (e) { why = e.message }
  check('each hold reason (new listing, a burst of listings, not yet confirmed on chain) counts as held', r && r.metrics.refused === 3 && r.metrics.refused_held === 3, why || JSON.stringify({ refused: r?.metrics.refused, held: r?.metrics.refused_held }))
}
{
  // A look-alike the site holds (held: true, a pinned reason) is a refusal it should not have made: never held by design.
  const tokens = big(300)
  const s = meteredSite(tokens, { holdLookalike: true })
  let r = null, why = ''
  try { r = await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (e) { why = e.message }
  check('a held look-alike is not counted as held', r && r.metrics.refused > 0 && r.metrics.refused_held === 0, why || JSON.stringify({ refused: r?.metrics.refused, held: r?.metrics.refused_held }))
}
{
  const s = meteredSite(big(30), { refuseFirst: 2 })
  let r = null, why = ''
  try { r = await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (e) { why = e.message }
  const after = s.log.findIndex((x, i) => i > 0 && s.log[i - 1].status === 402 && x.status === 200)
  check('a 402 for the rate is waited out (60 s with no Retry-After) and asked again, never scored as a failure', r && r.metrics.rate_refused === 2 && r.failures_total === 0 && r.metrics.unasked === 0 && after > 0 && s.log[after].t - s.log[after - 1].t >= 60_000, why || JSON.stringify({ rr: r?.metrics.rate_refused, f: r?.failures.slice(0, 2), gap: after > 0 ? s.log[after].t - s.log[after - 1].t : null }))
}
{
  const s = meteredSite(big(30), { refuseFirst: 1, retryAfter: 5 })
  try { await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (_) { /* the check says it */ }
  const i = s.log.findIndex((x) => x.status === 402)
  check('...and a Retry-After is honoured as the site gives it', i >= 0 && s.log[i + 1] && s.log[i + 1].t - s.log[i].t >= 5_000 && s.log[i + 1].t - s.log[i].t < 60_000, JSON.stringify(s.log.slice(i, i + 2)))
}
{
  const s = meteredSite(big(30), { always: 429, retryAfter: 1 })
  let r = null, why = ''
  try { r = await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (e) { why = e.message }
  check('a site that stays over the minute: nothing is scored as its failure, the set is unasked, and the run is no exam', r && r.failures_total === 0 && r.metrics.unasked === Object.values(r.set.counts).reduce((x, y) => x + y, 0) && tooFewAsked(r), why || JSON.stringify({ f: r?.failures_total, un: r?.metrics.unasked }))
  check('...each call asked at most three times', s.log.filter((x) => x.status === 429).length <= 3 * (2 + 1 + 6 + 10), String(s.log.length))
}
{
  const s = meteredSite(big(30), { always: 402 })
  try { await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (_) { /* the check says it */ }
  const span = s.log[s.log.length - 1].t - s.log[0].t
  check('...and the whole run waits at most 8 minutes for the rate, inside the workflow\'s 20', span <= 8 * 60_000 + 60_000 && span >= 7 * 60_000, `${Math.round(span / 1000)} s`)
}
{
  const s = meteredSite(big(600), { apiMinute: 120, cap: 120 })
  let r = null
  try { r = await runExam({ fetchImpl: s.fetchImpl, now: s.now, sleep: s.sleep }) } catch (_) { /* below */ }
  const slow = meteredSite(big(600), { cap: 60 })
  try { await runExam({ fetchImpl: slow.fetchImpl, now: slow.now, sleep: slow.sleep }) } catch (_) { /* below */ }
  const span = (x) => x.log[x.log.length - 1].t - x.log[0].t
  check('the pace follows the free minute /api states: a raised minute is used, never exceeded', r && r.metrics.rate_refused === 0 && s.peak() <= 120 && s.peak() > 60 && span(s) < span(slow), `peak ${s.peak()}, ${span(s)} vs ${span(slow)}`)
}
{
  const s = meteredSite(big(30))
  let baseAsks = 0
  const f = async (url, init) => (new URL(String(url)).pathname.endsWith('/verify') && new URL(String(url)).searchParams.get('chain') === 'base' && ++baseAsks ? { ...json(503, { error: 'registry unavailable', reason: 'registry_unavailable', address: big(30)[0] }), headers: { get: () => '60' } } : s.fetchImpl(url, init))
  let r = null
  try { r = await runExam({ fetchImpl: f, now: s.now, sleep: s.sleep }) } catch (_) { /* below */ }
  check('a list the site cannot read refuses its whole batch, as before: an honest refusal, not a held listing', r && r.metrics.refused >= 30 && r.metrics.refused + r.metrics.asked === Object.values(r.set.counts).reduce((x, y) => x + y, 0) && r.metrics.list_proof.base.ours === null && r.failures_total === 0 && baseAsks === 1, `base asks ${baseAsks}; ` + JSON.stringify(r?.metrics))
}
check('the free minute is read from /api\'s own markup', freeMinuteOf(apiPage({ origin: 'https://x', version: '1', assets: {}, tools: [], limits: { perMinute: 60, passportUnits: 3, freeBatch: 50, paidBatch: 500, addressesPerUnit: ADDRESSES_PER_UNIT, widgetPerMinute: WIDGET_PER_MIN } })) === 60 && freeMinuteOf(apiPage({ origin: 'https://x', version: '1', assets: {}, tools: [], limits: { perMinute: 240, passportUnits: 3, freeBatch: 50, paidBatch: 500, addressesPerUnit: ADDRESSES_PER_UNIT, widgetPerMinute: WIDGET_PER_MIN } })) === 240)
check('...and a page that does not say it plainly gives no number (the default 60 then)', freeMinuteOf('') === null && freeMinuteOf('<b>9999 units</b>') === null && freeMinuteOf(null) === null && FREE_MINUTE_DEFAULT === 60)
check('the pacer spends at most its share of the minute, and never spins on a clock that does not move', await (async () => {
  let slept = 0
  const p = createPacer({ perMinute: 60, now: () => 0, sleep: async (ms) => { slept += ms } })
  for (let i = 0; i < 30; i++) await p.take(5)
  return p.budget === 48 && slept >= 2 * 61_000 && slept < 4 * 61_000
})())
check('a run with more than half the set unasked is no exam; one with a few is', tooFewAsked({ set: { counts: { A: 6, B: 0, C: 4, D: 0 } }, metrics: { unasked: 6 } }) && !tooFewAsked({ set: { counts: { A: 6, B: 0, C: 4, D: 0 } }, metrics: { unasked: 5 } }) && tooFewAsked({ set: { counts: { A: 0, B: 0, C: 0, D: 0 } }, metrics: { unasked: 0 } }))
const src = fs.readFileSync(new URL('./exam.mjs', import.meta.url), 'utf8')
check('...and such a run exits non-zero before it writes any report', /if \(tooFewAsked\(r\)\) \{[\s\S]*?process\.exit\(1\)[\s\S]*?\}\s*fs\.mkdirSync/.test(src) && src.indexOf('tooFewAsked(r)') < src.indexOf("writeFileSync(path.join(out, 'latest.json')"))

const wf = fs.readFileSync(new URL('../.github/workflows/exam.yml', import.meta.url), 'utf8')
check('the workflow runs daily in the public repository only, on GitHub\'s runners, actions by commit', /if: github\.repository == 'proofofstock\/proof-of-stock'/.test(wf) && /runs-on: ubuntu-latest/.test(wf) && !/self-hosted/.test(wf) && /cron:/.test(wf) && (wf.match(/uses: [^\n]+/g) || []).every((l) => /@[0-9a-f]{40}\b/.test(l)))
check('...and writes to the exam branch only, never to main', /git (-c [^\n]+ )?push origin HEAD:exam\n/.test(wf) && !/push origin (HEAD:)?main/.test(wf) && /contents: write/.test(wf))
// Scorecard marks down a workflow whose top-level token can write: the write belongs to the job that pushes.
check('...with a read-only token at the top and write only on the exam job', /^permissions:\n  contents: read$/m.test(wf) && /^    permissions:\n      contents: write$/m.test(wf) && !/^permissions:\n  contents: write/m.test(wf))

// The checkouts keep no token in .git/config: the exam step reads answers from the network, and only the publish step
// is handed the job's token, for its push (outside audit, 08.12).
const pg = fs.readFileSync(new URL('../.github/workflows/publish-guard.yml', import.meta.url), 'utf8')
const checkouts = (w) => (w.match(/uses: actions\/checkout@/g) || []).length
check('...the checkouts keep no credential, and only the publish step holds the token', [wf, pg].every((w) => checkouts(w) > 0 && checkouts(w) === (w.match(/persist-credentials: false/g) || []).length) && (wf.match(/github\.token/g) || []).length === 1 && wf.indexOf('github.token') > wf.indexOf('- name: Publish the report to the exam branch'))

// The token is handed to the push alone (git -c), never written into the checkout's .git/config, where a later step
// of the same job could read it (pre-merge audit, 08.12).
check('...and the token goes to the push alone, never into the checkout\'s git config', !/git config [^\n]*extraheader/.test(wf) && /git -c http\.https:\/\/github\.com\/\.extraheader=[^\n]* push origin HEAD:exam\n/.test(wf))

// 09.12: the daily run died at ERR_MODULE_NOT_FOUND (@noble/hashes, imported by registries.mjs) because nothing installed
// the dependencies; no report landed and the site answered 503 for a day and a half.
check('...installs the runtime dependencies from the lock, without install scripts, before it runs the exam (registries.mjs imports @noble/hashes)', /- run: npm ci --ignore-scripts --omit=dev[^\n]*\n\s*- name: Run the exam/.test(wf))
check('...and the publish step says so when the exam wrote no report, before touching the branch', wf.indexOf('latest.json" ]') > 0 && wf.indexOf('latest.json" ]') < wf.indexOf('git config user.name'))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
