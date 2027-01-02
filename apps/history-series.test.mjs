// apps/history-series.test.mjs: the paid history series (apps/stocks-series.mjs) and the daily summaries it is served
// from (scripts/stocks/peg-daily.mjs). Synthetic rows only: no reading of the real archive is in this file.
//
// What must hold:
//   - a summary is aggregates of one day, built in one pass, and names the bytes it was built from (the anchor's hash);
//   - a request never reads a day of readings, only summaries, and covers a bounded range;
//   - every refusal comes before the payment, and a pass buys a bounded number of credits, then a new pass buys more;
//   - the free window and the free routes are untouched.
//
// Run: node apps/history-series.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import net from 'node:net'
import { summarizeRows, buildDay, daysToBuild, aggregate, dailyName, DAILY_DIR, SETTLE_MS, main as dailyMain } from '../scripts/stocks/peg-daily.mjs'
import { parseSeriesQuery, createSeriesBudget, createSeriesStore, SERIES_MAX_DAYS, SERIES_COST_PER_DAY, SERIES_OLD_FACTOR, createOldDayCap, SERIES_CREDITS_PER_PASS, SERIES_SINCE, SERIES_UNITS } from './stocks-series.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { apiPage } from './stocks-api-page.mjs'
import { ADDRESSES_PER_UNIT } from './stocks-mcp-http.mjs'
import { WIDGET_PER_MIN } from './stocks-widget.mjs'
import { seriesBazaar, openApiOf } from './x402-discovery.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')

const TOKEN = '0x' + 'ab'.repeat(20)
const OTHER = '0x' + 'cd'.repeat(20)
const row = (at, { token = TOKEN, premium = 0.01, liq = 50000, eligible = 2, age = 60, refused = null, quote = 'USDC', run = 'r1' } = {}) => ({
  run_id: run, observed_at: at, token_address: token, symbol: 'TSTc',
  reference: { age_s: age }, pools: { eligible, top: liq == null ? [] : [{ liquidity_usd: liq, quote_symbol: quote }] },
  premium: refused ? null : premium, premium_refused: refused
})

console.log('a day summarised')
{
  const d = '2026-11-10'
  const rows = [
    row('2026-11-10T13:00:00Z', { premium: 0.01, liq: 100, age: 10, run: 'a' }),
    row('2026-11-10T13:15:00Z', { premium: 0.03, liq: 300, age: 30, run: 'b' }),
    row('2026-11-10T13:30:00Z', { premium: -0.02, liq: 200, age: 20, run: 'c' }),
    row('2026-11-10T14:00:00Z', { refused: 'no_eligible_pool', liq: null, eligible: 0, run: 'd' }),
    row('2026-11-11T00:00:00Z'), // the next day
    { observed_at: '2026-11-10T13:00:00Z' } // no token
  ]
  const s = summarizeRows(rows, d)
  const t = s.tokens[TOKEN]
  check('rows outside the day or without a token are left out and counted', s.rows === 4 && s.skipped === 2, JSON.stringify([s.rows, s.skipped]))
  check('the day: readings and priced', t.d.n === 4 && t.d.priced === 3)
  check('the day: premium median, min, max', JSON.stringify(t.d.p) === JSON.stringify([0.01, -0.02, 0.03]), JSON.stringify(t.d.p))
  check('the deepest pool\'s liquidity: median and min', JSON.stringify(t.d.l) === JSON.stringify([200, 100]), JSON.stringify(t.d.l))
  check('the reference age: median and max', JSON.stringify(t.h[13].a) === JSON.stringify([20, 30]))
  check('the refusals by reason', t.d.r.no_eligible_pool === 1 && t.h[14].r.no_eligible_pool === 1 && t.h[14].p === null)
  check('24 hours, empty ones null', t.h.length === 24 && t.h[0] === null && t.h[13].n === 3)
  check('an even count takes the middle two', JSON.stringify(aggregate({ n: 2, prem: [1, 3], liq: [], pools: [], age: [], refused: {} }).p) === '[2,1,3]')
  check('the runs are counted once each', s.runs === 4)
  // Quarantine: 09.11 17:30-19:55, a priced pool not against a reference asset.
  const q = summarizeRows([row('2026-11-09T18:00:00Z', { quote: 'MEME' }), row('2026-11-09T18:00:00Z', { quote: 'USDC' })], '2026-11-09')
  check('a reading under quarantine is left out of every aggregate and counted', q.quarantined === 1 && q.tokens[TOKEN].d.n === 1)
  // Before 09.11 18:40 the Robinhood recorder did not track how long a bid/ask quote had stood (quarantine.mjs ageUnknown).
  const untracked = { ...row('2026-11-09T10:00:00Z', { age: 30 }), issuer: 'robinhood', reference: { kind: 'token_bid_ask_mid', age_s: 30 } }
  const tracked = { ...row('2026-11-09T19:00:00Z', { age: 40 }), issuer: 'robinhood', reference: { kind: 'token_bid_ask_mid', age_s: 40 } }
  const ag = summarizeRows([untracked, tracked], '2026-11-09')
  check('a reference age the recorder did not yet track is left out of the age, the reading still counts', ag.tokens[TOKEN].d.n === 2 && JSON.stringify(ag.tokens[TOKEN].d.a) === '[40,40]', JSON.stringify(ag.tokens[TOKEN].d.a))
}

console.log('the job')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'series-'))
const roots = { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg'), { recursive: true })
const dayFile = (r, d, rows) => fs.writeFileSync(path.join(r, 'stock-peg', `stock-peg-${d}.jsonl`), rows.map((x) => JSON.stringify(x)).join('\n') + '\n')
const days = ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14']
for (const d of days) dayFile(roots.base, d, [row(`${d}T10:00:00Z`), row(`${d}T10:15:00Z`, { premium: 0.02 }), row(`${d}T11:00:00Z`, { token: OTHER })])
{
  const now = Date.parse('2026-11-14T12:00:00Z')
  const r = await buildDay({ chain: 'base', root: roots.base, day: '2026-11-10', now })
  const j = JSON.parse(fs.readFileSync(path.join(roots.base, 'stock-peg', DAILY_DIR, dailyName('2026-11-10')), 'utf8'))
  const bytes = fs.readFileSync(path.join(roots.base, 'stock-peg', 'stock-peg-2026-11-10.jsonl'))
  check('the summary names the SHA-256 and size of the day file, as the anchor hashes it', j.source.sha256 === crypto.createHash('sha256').update(bytes).digest('hex') && j.source.bytes === bytes.length && j.source.file === 'stock-peg-2026-11-10.jsonl')
  check('a settled day is complete', r.complete === true && j.complete === true)
  const today = await buildDay({ chain: 'base', root: roots.base, day: '2026-11-14', now })
  check('today is partial', today.complete === false)
  const justAfter = await buildDay({ chain: 'base', root: roots.base, day: '2026-11-13', now: Date.parse('2026-11-14T00:00:00Z') + SETTLE_MS - 1 })
  check('a day built before it settled is partial', justAfter.complete === false)
  check('the summary holds aggregates, never a row', !JSON.stringify(j).includes('observed_at') && !JSON.stringify(j).includes('run_id'))
  const plan = daysToBuild(roots.base, { now, maxDays: 2 })
  check('a run builds today, then at most max-days older days without a complete summary, newest first', JSON.stringify(plan) === JSON.stringify(['2026-11-14', '2026-11-13', '2026-11-12']), JSON.stringify(plan))
  const out = []
  await dailyMain(['--chain=base', `--root=${roots.base}`, '--max-days=5'], { now: Date.parse('2026-11-20T12:00:00Z'), print: (l) => out.push(l) })
  check('the job prints counts and states only, never a value', out.length === 4 && out.every((l) => /^base 2026-11-1\d: \d+ tokens, \d+ rows, (complete|partial)$/.test(l)), out.join(' | '))
  const again = daysToBuild(roots.base, { now: Date.parse('2026-11-20T12:00:00Z'), maxDays: 5 })
  check('...and a complete day is not built again', again.length === 0, JSON.stringify(again))
}

console.log('the question, checked before any payment')
{
  const now = Date.parse('2026-11-20T12:00:00Z')
  const q = (s) => parseSeriesQuery(new URLSearchParams(s), { chains: ['base', 'robinhood'], now })
  const ok = q(`chain=base&token=${TOKEN.toUpperCase().replace('0X', '0x')}&from=2026-11-10&to=2026-11-14`)
  check('a good question: its days and the most it can cost', ok.days === 5 && ok.max_cost === 5 * SERIES_COST_PER_DAY.day && ok.token === TOKEN, JSON.stringify(ok))
  check('by the hour costs more a day', q(`chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-11&interval=hour`).max_cost === 2 * SERIES_COST_PER_DAY.hour && SERIES_COST_PER_DAY.hour > SERIES_COST_PER_DAY.day)
  check('a range longer than one request covers is refused', q(`chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-17&interval=hour`).status === 400)
  check('the longest range is allowed, one day more is not', !q(`chain=base&token=${TOKEN}&from=2026-11-14&to=2026-11-20&interval=hour`).status && q(`chain=base&token=${TOKEN}&from=2026-11-13&to=2026-11-20&interval=hour`).status === 400)
  check('no to: as far as one request goes, never past today', q(`chain=base&token=${TOKEN}&from=2026-11-15&interval=hour`).to === '2026-11-20' && q(`chain=base&token=${TOKEN}&from=2026-11-10&interval=hour`).to === '2026-11-16')
  check('a bad chain, token, interval or day is a 400', [`chain=eth&token=${TOKEN}&from=2026-11-10`, 'chain=base&token=0x12&from=2026-11-10', `chain=base&token=${TOKEN}&from=2026-11-10&interval=minute`, `chain=base&token=${TOKEN}&from=2026-02-30`, `chain=base&token=${TOKEN}&from=2026-11-12&to=2026-11-10`, `chain=base&token=${TOKEN}&from=2026-11-21`].every((s) => q(s).status === 400))
  check(`a range wholly before ${SERIES_SINCE} is refused; one that starts before it starts there`, q(`chain=base&token=${TOKEN}&from=2026-11-01&to=2026-11-07`).status === 400 && q(`chain=base&token=${TOKEN}&from=2026-11-05&to=2026-11-09`).from === SERIES_SINCE && q(`chain=base&token=${TOKEN}&from=2026-11-05&to=2026-11-09`).days === 2)
  check('the bounds: a month by the day, a week by the hour, a pass covers the longest request', SERIES_MAX_DAYS.day === 31 && SERIES_MAX_DAYS.hour === 7 && SERIES_CREDITS_PER_PASS >= Math.max(SERIES_MAX_DAYS.day * SERIES_COST_PER_DAY.day, SERIES_MAX_DAYS.hour * SERIES_COST_PER_DAY.hour))
}

console.log('credits per pass')
{
  let t = 1000
  const b = createSeriesBudget({ now: () => t, perPass: 10 })
  check('a live pass holds its credits', b.has('c', 5000, 10) && b.take('c', 5000, 6) && b.left('c', 5000) === 4)
  check('...and refuses what it no longer holds, spending nothing', !b.take('c', 5000, 5) && b.left('c', 5000) === 4)
  check('another pass (a later end) buys new credits', b.left('c', 9000) === 10)
  check('another client has its own', b.left('d', 5000) === 10)
  t = 6000
  check('an ended pass holds nothing', b.left('c', 5000) === 0 && !b.has('c', 5000, 1))
}

const NOW = Date.parse('2026-11-16T12:00:00Z')
// A payment module stand-in: a pass is bought by any request that carries X-PAYMENT, for 10 minutes; purchases counted.
const fakeX402 = () => {
  const passes = new Map(), state = { purchases: 0, t: NOW }
  const mod = () => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass', settlesV2: 'self',
    pausedUntil: () => 0, passUntil: (k) => passes.get(k) || 0, passActive: (k) => state.t < (passes.get(k) || 0), passRateOf: () => 600,
    accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }), acceptsV2: () => null,
    purchase: async (header, k) => { state.purchases++; if (header === 'bad') return { ok: false, status: 402, error: 'no' }; passes.set(k, Math.max(state.t, passes.get(k) || 0) + 600e3 + state.purchases); return { ok: true, header: 'r' } }
  })
  return { mod, state, passes }
}
const serve = async (x402Module, fn, { now = NOW, seriesOldPerDay } = {}) => {
  const app = createStocksWeb({ listLocks: false, roots, now: () => now, seriesOldPerDay, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, glama: { url: null }, b20: { enabled: false }, x402Module })
  const { port } = await app.start(0, '127.0.0.1')
  try { return await fn(`http://127.0.0.1:${port}/stocks`) } finally { await app.stop() }
}
const url = (o, s) => `${o}/api/history/series?${s}`

console.log('older days: three times the credits, and a day\'s allowance for all buyers')
{
  const store = createSeriesStore({ roots })
  store.refresh('base')
  const ask = (from, to, interval, at) => store.precheck({ chain: 'base', token: TOKEN, from, to, interval }, Date.parse(at))
  const fresh = ask('2026-11-10', '2026-11-14', 'day', '2026-11-16T12:00:00Z')
  check('days of the last seven take one credit each', fresh.cost === 5 && fresh.old === 0, JSON.stringify(fresh))
  const edge = ask('2026-11-10', '2026-11-14', 'day', '2026-11-17T00:00:00Z')
  check('the eighth day back is older', edge.cost === 7 && edge.old === 1, JSON.stringify(edge))
  const old = ask('2026-11-10', '2026-11-14', 'day', '2026-12-30T12:00:00Z')
  check('older days take three times the credits', old.cost === 15 && old.old === 5, JSON.stringify(old))
  const dear = ask('2026-11-10', '2026-11-12', 'hour', '2026-12-30T12:00:00Z')
  check('a range one pass cannot pay for is refused before payment', dear.status === 400 && /fewer days/.test(dear.error), JSON.stringify(dear))
  const open = store.precheck({ chain: 'base', token: TOKEN, from: '2026-11-10', to: '2026-11-14', interval: 'hour', open: true }, Date.parse('2026-12-30T12:00:00Z'))
  check('with no to, the range ends where one pass\'s credits end', open.cost === 24 && open.old === 2 && open.to === '2026-11-11', JSON.stringify(open))
  const shared = createOldDayCap({ now: () => Date.parse('2026-12-01T10:00:00Z'), perDay: 10, perBuyer: 4 })
  check('one buyer takes no more than a share, and another still buys', Boolean(shared.reserve(4, 'a')) && shared.reserve(1, 'a') === null && Boolean(shared.reserve(4, 'b')))
  let t = Date.parse('2026-12-01T10:00:00Z')
  const cap = createOldDayCap({ now: () => t, perDay: 10 })
  const a = cap.reserve(6)
  check('the allowance is reserved, and no more than it holds', Boolean(a) && cap.reserve(5) === null && Boolean(cap.reserve(4)))
  a()
  check('a reservation given back can be sold again', Boolean(cap.reserve(6)) && cap.reserve(1) === null)
  t += 864e5
  check('the next UTC day opens it again', Boolean(cap.reserve(10)))
  a()
  check('...and a give-back of yesterday does not add to today', cap.reserve(1) === null)
}
{
  const g = fakeX402()
  g.state.t = Date.parse('2026-11-20T12:00:00Z')
  await serve(g.mod, async (o) => {
    const q = `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-14`
    const dry = await fetch(url(o, q))
    const first = await fetch(url(o, q), { headers: { 'x-payment': 'p1' } })
    const sold = await fetch(url(o, q), { headers: { 'x-payment': 'p2' } })
    const why = await sold.json()
    check('an offer reserves nothing: the sale after it goes through', dry.status === 402 && first.status === 200)
    check('the allowance sold out: a 429 before any payment', sold.status === 429 && g.state.purchases === 1 && Number(sold.headers.get('retry-after')) > 0 && /sold out/.test(why.error), `${sold.status} ${g.state.purchases}`)
    const recent = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-14&to=2026-11-14`))
    check('...while recent days are still sold', recent.status === 200, String(recent.status))
  }, { now: Date.parse('2026-11-20T12:00:00Z'), seriesOldPerDay: 4 })
}

console.log('over HTTP')
{
  const off = await serve(null, async (o) => (await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10`))).status)
  check('where passes are off, the series is a 404, never served free', off === 404)
  // Credits belong to a pass by its end: a module that cannot say when a pass ends would take payments it cannot honour.
  const blind = fakeX402()
  const noUntil = () => { const m = blind.mod(); delete m.passUntil; return m }
  const nu = await serve(noUntil, async (o) => (await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10`), { headers: { 'x-payment': 'p' } })).status)
  check('a payment module without passUntil does not sell the series, and takes no payment', nu === 404 && blind.state.purchases === 0)

  const f = fakeX402()
  await serve(f.mod, async (o) => {
    const bad = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-12-31`), { headers: { 'x-payment': 'p0' } })
    const unknown = await fetch(url(o, `chain=base&token=${'0x' + 'ee'.repeat(20)}&from=2026-11-10`), { headers: { 'x-payment': 'p0' } })
    const empty = await fetch(url(o, `chain=robinhood&token=${TOKEN}&from=2026-11-10`), { headers: { 'x-payment': 'p0' } })
    const noData = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-15&to=2026-11-16`), { headers: { 'x-payment': 'p0' } })
    check('a bad range, an unknown token, a chain with no summary: refused before any payment', bad.status === 400 && unknown.status === 404 && [404, 503].includes(empty.status) && f.state.purchases === 0, `${bad.status} ${unknown.status} ${empty.status} ${f.state.purchases}`)
    check('a known token over days no summary holds: a 404 before any payment', noData.status === 404 && f.state.purchases === 0, String(noData.status))

    const ask = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-14`))
    const offer = await ask.json()
    check('without a pass: the 402 offer, saying what the series costs', ask.status === 402 && /history series is paid/.test(offer.error) && /5 of the/.test(offer.error) && f.state.purchases === 0, JSON.stringify(offer).slice(0, 200))

    // x402scan (17.12) probes a paid route with no query and lists it only if the 402 comes first.
    const bare = await fetch(url(o, ''))
    const bareOffer = await bare.json()
    check('a bare unpaid GET, no query at all: the 402 offer first, saying what to ask with, nothing taken', bare.status === 402 && /history series is paid/.test(bareOffer.error) && /chain, token and from/.test(bareOffer.error) && f.state.purchases === 0, `${bare.status} ${JSON.stringify(bareOffer).slice(0, 200)}`)
    // A question asked and malformed (a wrong token, a bad date) gets the 400 before any offer: paying on a 402 and
    // resending it would buy a pass for a request that can only be refused.
    const wrong = await fetch(url(o, `chain=base&token=nope&from=2026-11-10&to=2026-11-14`))
    const wrongDate = await fetch(url(o, `chain=base&token=${TOKEN}&from=yesterday`))
    check('an unpaid malformed question: the 400 first, never the 402 offer, nothing taken', wrong.status === 400 && wrongDate.status === 400 && !wrong.headers.get('payment-required') && f.state.purchases === 0, `${wrong.status} ${wrongDate.status}`)
    const barePaid = await fetch(url(o, ''), { headers: { 'x-payment': 'p0' } })
    check('a bare GET carrying a payment: the 400, and the payment is not taken', barePaid.status === 400 && f.state.purchases === 0, `${barePaid.status} ${f.state.purchases}`)
    const paid = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-14`), { headers: { 'x-payment': 'p1' } })
    const body = await paid.json()
    check('paid: 200, never cached by anyone', paid.status === 200 && paid.headers.get('cache-control') === 'private, no-store' && f.state.purchases === 1, `${paid.status} ${JSON.stringify(body).slice(0, 200)} ${f.state.purchases}`)
    const bareWithPass = await fetch(url(o, ''))
    check('...while a client holding a pass gets the 400 for the same bare GET, and is charged nothing', bareWithPass.status === 400 && f.state.purchases === 1, String(bareWithPass.status))
    check('one point a day, the median premium of the day\'s readings', body.points.length === 5 && body.points[0].t === '2026-11-10' && body.points[0].premium.median === 0.015 && body.points[0].readings === 2, JSON.stringify(body.points[0]))
    check('every day names its source file by hash, and its status', body.days.length === 5 && body.days.every((d) => /^[0-9a-f]{64}$/.test(d.source?.sha256 || '')) && body.days[0].status === 'complete', JSON.stringify(body.days[0]))
    check('the answer says what it is not, and what it cost', /not advice/.test(body.not) && body.credits.cost === 5 && body.credits.left === SERIES_CREDITS_PER_PASS - 5 && body.symbol === 'TSTc')

    const hourly = await (await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-11&interval=hour`))).json()
    check('by the hour: one point per hour with readings, under the same pass', hourly.points.length === 2 && hourly.points[0].t === '2026-11-10T10:00:00Z' && hourly.credits.left === SERIES_CREDITS_PER_PASS - 5 - 2 * SERIES_COST_PER_DAY.hour, JSON.stringify(hourly.points.map((p) => p.t)))

    // Spend the rest: the credits end before the pass does.
    let left = hourly.credits.left, last = null
    while (left > 0) { last = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-10`)); left = (await last.json()).credits?.left ?? -1 }
    const dry = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-10`))
    const dryBody = await dry.clone().json().catch(() => ({}))
    check('a live pass whose credits are spent is offered a new pass, not served', dry.status === 402 && f.state.purchases === 1, String(dry.status))
    check('...and the offer names the credits and the price, from the config', JSON.stringify(dryBody).includes(`of the ${SERIES_CREDITS_PER_PASS} series credits a pass buys for 0.01 USDC`), JSON.stringify(dryBody).slice(0, 300))
    const replay = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-14`), { headers: { 'x-payment': 'p2' } })
    check('paying again buys new credits', replay.status === 200 && (await replay.json()).credits.left === SERIES_CREDITS_PER_PASS - 5 && f.state.purchases === 2)

    // Summaries exist for 10.11 to 14.11 only: a range of 08.11 to 16.11 bills the five days with readings, not nine.
    const gap = await (await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-08&to=2026-11-16`))).json()
    check('only a day whose summary holds the token is billed; a gap in the record costs nothing', gap.credits?.cost === 5 * SERIES_COST_PER_DAY.day && gap.days.length === 9 && gap.days.filter((d) => d.billed).length === 5 && gap.days[0].status === 'not_summarized', JSON.stringify(gap.credits))
    const before = gap.credits.left
    // A summary that turns into something else after the last refresh is refused by the hours reader, not served.
    const f13 = path.join(roots.base, 'stock-peg', DAILY_DIR, dailyName('2026-11-13'))
    const good13 = fs.readFileSync(f13, 'utf8')
    fs.writeFileSync(f13, JSON.stringify({ format: 'something-else', day: '2026-11-13', tokens: {} }))
    const broken = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-13&to=2026-11-13&interval=hour`))
    const after = await (await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-10`))).json()
    check('a summary that is not one is never served by the hour, and the failed answer spends no credits', broken.status === 503 && after.credits.left === before - SERIES_COST_PER_DAY.day, `${broken.status} ${after.credits?.left} ${before}`)
    fs.writeFileSync(f13, good13)
    const hourly13 = await (await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-13&to=2026-11-13&interval=hour`))).json()
    check('...and the day by the hour is described by the file its hours came from', hourly13.days?.[0]?.source?.sha256 && hourly13.days[0].built_at === JSON.parse(good13).built_at, JSON.stringify(hourly13.days?.[0]))

    const free = await fetch(`${o}/api/archive/at?chain=base&address=${TOKEN}&date=2026-11-10`)
    check('the free window is untouched: no payment asked', free.status === 200)
  })
}

console.log('the series in the x402 catalogues (outside audit, 07.12)')
{
  // A module that speaks v2: the 402 carries PAYMENT-REQUIRED with what the gate named, and a purchase records what it
  // was told of the route, as the real module puts it into the facilitator's settle.
  const offered = []
  let passUntil = 0
  const v2 = () => ({
    enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass',
    pausedUntil: () => 0, passUntil: () => passUntil, passActive: () => NOW < passUntil, passRateOf: () => 600,
    accepts: ({ resource, error }) => ({ x402Version: 1, error, accepts: [{ resource }] }),
    acceptsV2: ({ resource, error, extensions }) => ({ x402Version: 2, error, resource: { url: resource }, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '10000' }], ...(extensions ? { extensions } : {}) }),
    purchase: async (h, k, o) => { offered.push(o); passUntil = NOW + 600e3; return { ok: true, header: 'r', headerV2: 'r2' } },
  })
  const decode = (h) => { try { return JSON.parse(Buffer.from(String(h), 'base64').toString('utf8')) } catch (_) { return null } }
  await serve(v2, async (o) => {
    const ask = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-14`))
    const bz = decode(ask.headers.get('payment-required'))?.extensions?.bazaar
    const input = bz?.info?.input || {}, inSchema = bz?.schema?.properties?.input, qs = inSchema?.properties?.queryParams
    check('the series\' 402 carries its Bazaar extension: a GET whose query names chain, token and days, within its schema', ask.status === 402 && JSON.stringify(bz) === JSON.stringify(seriesBazaar().bazaar) && input.method === 'GET' && Object.keys(input.queryParams || {}).every((k) => k in (qs?.properties || {})) && (qs?.required || []).every((k) => k in input.queryParams) && (inSchema?.required || []).every((k) => k in input), JSON.stringify(bz?.info))
    const paid = await fetch(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-14`), { headers: { 'payment-signature': 'p' } })
    const sold = offered.at(-1)
    check('...and a payment on it hands the purchase this route and the same extension, for the settle', paid.status === 200 && sold?.resource === 'https://proofofstock.com/api/history/series' && JSON.stringify(sold?.extensions) === JSON.stringify(seriesBazaar()), String(JSON.stringify(sold)).slice(0, 200))
  })
  // 08.12: the series' 402 answered 502 on the site while /api/pass's did not. The app sent about 4.1 KB of response
  // headers, mostly the offer in PAYMENT-REQUIRED with its Bazaar extension, past the 4 KB nginx reads from the app by
  // default (proxy_buffer_size), so nginx refused the answer and x402scan could not list the route. A stand-in the size
  // of the real offer (the payment module is a host file, absent here): a 500-character resource description (the
  // module's DESCRIPTION_MAX), its tags and icon, a whole exact-scheme requirement, the pass terms. The status line and
  // every header, as nginx reads them, must stay under 3.9 KB.
  const real = () => ({
    ...v2(), description: 'pay 0.01 USDC on base (x402) for a 10-minute pass at 600 units a minute',
    acceptsV2: ({ resource, error, extensions }) => ({ x402Version: 2, error, resource: { url: resource, description: 'd'.repeat(500), mimeType: 'application/json', serviceName: 'Proof of Stock', tags: ['rwa', 'tokenized-stocks', 'verification', 'token-safety', 'stocks'], iconUrl: 'https://proofofstock.com/logo.png' }, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '10000', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', payTo: '0x' + '02'.repeat(20), maxTimeoutSeconds: 300, extra: { name: 'USD Coin', version: '2' } }], ...(extensions ? { extensions } : {}) }),
  })
  passUntil = 0
  const headOf = (target) => new Promise((resolve, reject) => {
    const u = new URL(target)
    const c = net.connect(Number(u.port), u.hostname, () => c.write(`GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: proofofstock.com\r\nConnection: close\r\n\r\n`))
    let b = ''
    c.on('data', (d) => { b += d }).on('end', () => resolve(b.slice(0, b.indexOf('\r\n\r\n') + 4))).on('error', reject)
  })
  await serve(real, async (o) => {
    const head = await headOf(url(o, `chain=base&token=${TOKEN}&from=2026-11-10&to=2026-11-16`))
    const offer = decode((/\r\npayment-required: ([^\r]*)/i.exec(head) || [])[1])
    check('the series 402, status line and headers, stays under 3.9 KB, below the 4 KB nginx reads from the app by default', /^HTTP\/1\.1 402 /.test(head) && Buffer.byteLength(head) < 3994, String(Buffer.byteLength(head)))
    check('...its offer still carries the Bazaar extension, and its error the reason without the pass terms', JSON.stringify(offer?.extensions) === JSON.stringify(seriesBazaar()) && /history series is paid/.test(offer.error) && !offer.error.includes('pay 0.01 USDC'), offer?.error)
    // x402scan's own probe is a bare GET (17.12): its 402 is held to the same size, and its reason never carries the query.
    const garbled = await headOf(url(o, 'chain=%D0%B1&token=' + 'x'.repeat(3000)))
    // The status line and headers (headOf keeps those), and the body from a whole GET: neither carries the query.
    const garbledGet = await fetch(url(o, 'chain=%D0%B1&token=' + 'x'.repeat(3000)))
    const garbledBody = await garbledGet.text()
    check('a garbled question gets its 400, never the offer, and the 400 never echoes the query, in its headers or its body', /^HTTP\/1\.1 400 /.test(garbled) && !/xxxx|\u0431|%D0%B1/i.test(garbled) && garbledGet.status === 400 && garbledBody.length > 0 && !/xxxx|\u0431|%D0%B1/i.test(garbledBody), garbledBody.slice(0, 200))
    const bare = await headOf(url(o, ''))
    const bareOffer = decode((/\r\npayment-required: ([^\r]*)/i.exec(bare) || [])[1])
    check('...and so is the 402 to the bare GET, its error a fixed hint, without the pass terms', /^HTTP\/1\.1 402 /.test(bare) && Buffer.byteLength(bare) < 3994 && JSON.stringify(bareOffer?.extensions) === JSON.stringify(seriesBazaar()) && !/xxxx|\u0431/.test(bareOffer?.error || '') && !(bareOffer?.error || '').includes('pay 0.01'), String(Buffer.byteLength(bare)))
  })
  // The example a catalogue shows is a call that works: the parameters /openapi.json gives pass the series' own check.
  const api = openApiOf({ origin: 'https://proofofstock.com', priceUsd: 0.01, passMinutes: 10, passRate: 600, freeRate: 60, version: '0' })
  const ex = new URLSearchParams((api.paths['/api/history/series'].get.parameters || []).filter((p) => p.example != null).map((p) => [p.name, String(p.example)]))
  const bzq = new URLSearchParams(Object.entries(seriesBazaar().bazaar.info.input.queryParams))
  check('/openapi.json\'s and the Bazaar\'s example calls are valid series questions', !parseSeriesQuery(ex, { chains: ['base', 'robinhood'], now: NOW }).status && !parseSeriesQuery(bzq, { chains: ['base', 'robinhood'], now: NOW }).status)
}

console.log('the hooks and the page')
{
  const server = read('./stocks-web.mjs')
  // The whole function, to the next one: a fixed length cut the route short once the key's branch was added (22.12).
  const route = server.slice(server.indexOf('async function routeSeries'), server.indexOf('async function routeMcp'))
  // The gate that takes a payment comes after both checks; the one before them (the 402 a catalogue's bare probe needs)
  // is called with offerOnly, so it can only offer, never take.
  const paidGate = route.indexOf('passGate(req, res, { cors, why, extensions: SERIES_BAZAAR, brief: true, spent:')
  check('the route checks the question and the data before the pass', paidGate > 0 && route.indexOf('parseSeriesQuery(') < paidGate && route.indexOf('series.precheck(') < paidGate)
  const early = route.indexOf('passGate(')
  const offerAt = route.indexOf('offerOnly: true', early)
  check('...and its only earlier gate only offers (offerOnly), never takes', early === paidGate || (offerAt > early && offerAt < paidGate && route.indexOf('passGate(', early + 1) === paidGate))
  check('...spends credits only after the answer is built', route.indexOf('seriesAnswer(') < route.indexOf('seriesBudget.take('))
  check(`...and charges ${SERIES_UNITS} units of the rate beside the credits`, /limitGate\(req, res, \{ units: SERIES_UNITS, cors, keyRead: sentKey, charge, refuses: made\.refuses \}\)/.test(route))
  check('the series is routed before the generic 1-unit gate', server.indexOf("if (sub === '/api/history/series') return routeSeries") < server.indexOf("limitGate(req, res, { units: sub === '/api/passport' ? PASSPORT_UNITS : 1, ...o })"))
  const page = apiPage({ origin: 'https://proofofstock.com', version: '0', assets: { css: 'a', docsCss: 'b' }, tools: [], limits: { perMinute: 60, passportUnits: 3, freeBatch: 50, paidBatch: 150, addressesPerUnit: ADDRESSES_PER_UNIT, widgetPerMinute: WIDGET_PER_MIN }, pass: { priceUsd: 0.01, passMinutes: 10, passRate: 600 } })
  const card = (page.match(/<article class="[^"]*" id="r-series">[\s\S]*?<\/article>/) || [''])[0]
  check('/api states the price plainly: about the pass price for a full request', card.includes('about 0.01 USDC a request') && card.includes('About 0.01 USDC for a full request'))
  check('/api lists the series with its price units, from the module\'s constants', card.includes(`${SERIES_CREDITS_PER_PASS} series credits`) && card.includes(`a day costs ${SERIES_COST_PER_DAY.day} by the day, ${SERIES_COST_PER_DAY.hour} by the hour`) && card.includes(`${SERIES_MAX_DAYS.day} days by the day or ${SERIES_MAX_DAYS.hour} by the hour`))
  const doc = read('../docs/reference/http-api.md'), ds = read('../docs/explanation/history-dataset.md')
  check('the reference and the dataset page say a full request is about 0.01 USDC', [doc, ds].every((t) => t.includes('bout 0.01 USDC for a full request')))
  check('the reference and the dataset page state the same price units', [doc, ds].every((t) => t.includes(`${SERIES_CREDITS_PER_PASS} series credits`)) && doc.includes('<a id="route-series"></a>'))
  const howTo = fs.readFileSync(new URL('../docs/how-to/pay-per-call.md', import.meta.url), 'utf8')
  const stated = [...howTo.matchAll(/\b(\d+) (?:series credits|more\b)/g)].map((m) => Number(m[1]))
  check('the pay-per-call guide states the module\'s credits, and no other count', stated.length >= 2 && stated.every((n) => n === SERIES_CREDITS_PER_PASS), stated)
  const unit = read('../deployment/systemd/stp-peg-daily.service')
  check('the job asks no network and reads no token dataset', /^PrivateNetwork=true$/m.test(unit) && !/token-dataset/.test(unit))
  // A store that is asked for hours reads only the one summary file of that day.
  const store = createSeriesStore({ roots })
  store.refresh('base')
  check('the store holds days, not hours, in memory', [...store.of('base').days.values()].every((d) => [...d.tokens.values()].every((t) => !('h' in t))))
}

fs.rmSync(root, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
