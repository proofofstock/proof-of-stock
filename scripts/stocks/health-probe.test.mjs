// scripts/stocks/health-probe.test.mjs: stp-health asks simulate_buy and check_before_buy live, and tells the faults the
// site served (owner, 05.12.2026: it broke several times in a week and the host noticed none of it). The answers judged
// here are the SHAPE the site serves: made by the simulator and check_before_buy themselves against the fake chain and
// aggregator (apps/simulate/fake-world.mjs), then sent through JSON, as the site sends them (owner, 02.12: a fixture in a
// shape the site never serves is how a bug reached prod).
// Run: node scripts/stocks/health-probe.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  judgeSimulate, judgeCheck, sourceLines, runProbe, probeChecks, probeLine, probeUrl, readProbeState, writeProbeState, probeStateFile,
  faultChecks, faultCounts, PROBE_CALLS, PROBE_TOKENS, PROBE_FAILED_IN_A_ROW, PROBE_UNITS, PROBE_UA, FAULT_WINDOW_MS, SILENT_REASONS,
  probeDue, PROBE_EVERY_MS, PROBE_APART_MIN,
} from './simulate-probe.mjs'
import { createFaultLog } from '../../apps/route-faults.mjs'
import { IGNORE_UA } from '../../apps/stocks-analytics.mjs'
import { QUOTE_REASONS } from '../../evm/core/stocks/simulate.mjs'
import { createSimulator } from '../../apps/stocks-simulate.mjs'
import { createChecker } from '../../apps/stocks-check-before-buy.mjs'
import { parseInput } from '../../evm/core/stocks/simulate.mjs'
import { currentOf } from '../../evm/core/stocks/check-before-buy.mjs'
import { world, T } from '../../apps/simulate/fake-world.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const NOW = Date.parse('2026-12-01T15:00:00Z')
// A marker no message may carry: it stands in the answer's own text.
const MARK = 'SECRET-ANSWER-TEXT'

/** The site's own functions as stocks-web hands them to the simulator (apps/stocks-simulate.test.mjs siteData). */
const siteData = (chain) => ({
  snapshot: () => ({ at: 1 }),
  find: (c, q) => ({ match: 'exact', matches: [{ chain: c, symbol: 'TSLAc', address: T, match_quality: 'exact' }] }),
  verify: (c, a) => ({ status: 'ok', body: { listed: true, chain: c, address: a, issuer: chain === 'base' ? 'coinbase' : 'robinhood', symbol: 'TSLAc', impostor: null } }),
  listProof: () => ({ registry_hash: 'sha256:' + 'ab'.repeat(32) }),
  passport: async () => ({ status: 200, body: { issuer: { symbol: 'TSLAc', minted: chain === 'base' ? true : null, paused: [] }, reference: { kind: 'nav', price_usd: 100, updated_at: '2026-12-01T14:59:20Z', age_s: 40, halted: false }, latest: null, notes: [], market_now: { session: 'regular' } } }),
})
/** One served simulate_buy answer: { status, json } as the probe reads it off the wire. */
async function served (chain, o = {}) {
  const wd = world(chain, o)
  const sim = createSimulator({ data: siteData(chain), fetchImpl: wd.fetchImpl, env: {}, now: () => NOW, log: () => {} })
  const r = await sim.run(parseInput({ chain, token: T, usd: 25 }).input, { client: 'probe' })
  return { status: r.status, json: JSON.parse(JSON.stringify(r.body)), sim }
}
const clone = (x) => JSON.parse(JSON.stringify(x))

console.log('simulate_buy as served')
const base = await served('base'), rh = await served('robinhood')
const baseKyberDown = await served('base', { aggregatorDown: true }), rhDown = await served('robinhood', { aggregatorDown: true })
check('Base, quoted with a sell-back: passes', base.json.outcome === 'quoted' && judgeSimulate(base).ok === true, JSON.stringify(judgeSimulate(base)))
check('Robinhood Chain, quoted with a sell-back: passes', rh.json.outcome === 'quoted' && judgeSimulate(rh).ok === true, JSON.stringify(judgeSimulate(rh)))
check('...and every Base line answered (Uniswap\'s too, since 10.12)', JSON.stringify(sourceLines(base.json)) === JSON.stringify({ aerodrome: 'answered', kyberswap: 'answered', uniswap: 'answered' }), JSON.stringify(sourceLines(base.json)))
check('Base with KyberSwap down: still a valid answer, and the kyberswap line is silent', judgeSimulate(baseKyberDown).ok === true && sourceLines(baseKyberDown.json).kyberswap === 'silent' && sourceLines(baseKyberDown.json).aerodrome === 'answered', JSON.stringify([judgeSimulate(baseKyberDown), sourceLines(baseKyberDown.json)]))
check('Robinhood Chain with its only aggregator down: checked, unknown with a reason from the enum, a valid answer; the line silent', rhDown.json.outcome === 'checked' && rhDown.json.quote.result === 'unknown' && judgeSimulate(rhDown).ok === true && sourceLines(rhDown.json).kyberswap === 'silent', JSON.stringify([rhDown.json.outcome, judgeSimulate(rhDown)]))

console.log('simulate_buy, broken')
const why = (a) => judgeSimulate(a).why
check('a 5xx fails, named by its status', why({ status: 500, json: { error: 'internal error' } }) === 'http_500' && why({ status: 503, json: { error: MARK } }) === 'http_503')
check('any status but 200 fails: a refused partner key, the limiter', why({ status: 401, json: {} }) === 'http_401' && why({ status: 429, json: {} }) === 'http_429')
check('a body that is not JSON fails', why({ status: 200, json: undefined }) === 'not_json' && why({ status: 200, json: [1] }) === 'not_an_object' && why({ status: 200, json: null }) === 'not_an_object')
check('a timeout and an unreachable site fail, apart', why({ error: 'timeout' }) === 'timeout' && why({ error: 'unreachable' }) === 'unreachable')
const bent = (f, src = base) => { const j = clone(src.json); f(j); return { status: 200, json: j } }
check('an outcome outside the enum fails', why(bent((j) => { j.outcome = 'go' })) === 'bad_outcome')
check('quoted without a buy quote fails', why(bent((j) => { j.quote.result = 'unknown'; j.quote.reason = 'timed_out' })) === 'quote_not_ok')
check('quoted with no tokens out fails', why(bent((j) => { j.quote.tokens_out = 0 })) === 'no_tokens_out' && why(bent((j) => { j.quote.tokens_out = null })) === 'no_tokens_out')
check('quoted with the sell-back not read fails (the 05.12 kind)', why(bent((j) => { j.sell_back = { result: 'unknown', reason: 'aggregator_unavailable' } })) === 'sell_back_not_ok' && why(bent((j) => { delete j.sell_back })) === 'sell_back_not_ok')
check('an unknown quote with a reason outside the enum fails', why(bent((j) => { j.quote.reason = MARK }, rhDown)) === 'bad_reason' && why(bent((j) => { delete j.quote.reason }, rhDown)) === 'bad_reason')
check('checked with a quote ok is not the documented shape', why(bent((j) => { j.quote.result = 'ok' }, rhDown)) === 'bad_outcome')
check('checked with no_route is an answer: the market has no route', judgeSimulate(bent((j) => { j.quote.result = 'no_route'; delete j.quote.reason }, rhDown)).ok === true)
const refusedAs = (r) => bent((j) => { j.outcome = 'refused'; j.quote = null; j.sell_back = null; j.verdict.reason = r })
check('the probe token refused as not listed or a look-alike fails: the token or the list is wrong', why(refusedAs('not_listed')) === 'refused' && why(refusedAs('ticker_not_exact')) === 'refused' && why(refusedAs('impostor')) === 'refused')
check('refused for the issuer\'s own pause is an answer', judgeSimulate(refusedAs('paused')).ok === true && judgeSimulate(refusedAs('paused_unknown')).ok === true)
check('a refusal reason outside the enum fails', why(refusedAs(MARK)) === 'bad_reason')
const lineAs = (reason) => sourceLines(bent((j) => { j.venues = { kyberswap: { result: 'unknown', ...(reason ? { reason } : {}) } } }).json).kyberswap
check('a line unknown for an outage is silent; with no reason at all too', SILENT_REASONS.every((r) => lineAs(r) === 'silent') && lineAs(null) === 'silent' && SILENT_REASONS.every((r) => QUOTE_REASONS.includes(r)))
check('a line unknown for a fact about the venue (not served, not allowed) says nothing of the source: not counted', lineAs('venue_unsupported') === undefined && lineAs('venue_not_allowed_by_issuer') === undefined && lineAs('no_buy_quote') === undefined)
check('quoted, checked and refused are told apart for the quote alert', judgeSimulate(base).quoted === true && judgeSimulate(rhDown).quoted === false && judgeSimulate(refusedAs('paused')).quoted === null)

console.log('check_before_buy as served')
const CURRENT = currentOf({ address: T, reference: { kind: 'nav', halted: null }, multiplier: 1, multiplier_pending: null })
const checker = (src) => createChecker({ simulate: async () => ({ status: src.status, body: clone(src.json) }), passport: async () => ({ ...(await siteData('base').passport()), current: CURRENT }), now: () => NOW })
const cb = { status: 200, json: clone((await checker(base).run({ chain: 'base', token: T, usd: 25 })).body) }
const cbDown = { status: 200, json: clone((await checker(rhDown).run({ chain: 'robinhood', token: T, usd: 25 })).body) }
check('a decision made of its rules passes', ['allow', 'deny', 'unknown'].includes(cb.json.decision) && judgeCheck(cb).ok === true, JSON.stringify([cb.json.decision, judgeCheck(cb)]))
check('unknown, with every unchecked rule\'s reason from the enum, passes', cbDown.json.decision === 'unknown' && judgeCheck(cbDown).ok === true, JSON.stringify([cbDown.json.decision, judgeCheck(cbDown)]))
const cwhy = (f, src = cb) => { const j = clone(src.json); f(j); return judgeCheck({ status: 200, json: j }).why }
check('a decision outside the enum fails', cwhy((j) => { j.decision = 'go' }) === 'bad_decision')
check('a decision that is not its rules\' fails', cwhy((j) => { j.decision = j.decision === 'allow' ? 'deny' : 'allow' }) === 'decision_not_its_rules' && cwhy((j) => { j.decision = 'allow' }, cbDown) === 'decision_not_its_rules')
check('a rule unchecked without a reason from the enum fails', cwhy((j) => { const r = j.rules.find((x) => x.ok === null); delete r.reason }, cbDown) === 'rule_without_reason' && cwhy((j) => { j.rules.find((x) => x.ok === null).reason = MARK }, cbDown) === 'rule_without_reason')
check('no rules fails', cwhy((j) => { j.rules = [] }) === 'no_rules' && cwhy((j) => { delete j.rules }) === 'no_rules')
check('a 5xx, a timeout, not JSON: fail as for simulate_buy', judgeCheck({ status: 502 }).why === 'http_502' && judgeCheck({ error: 'timeout' }).why === 'timeout' && judgeCheck({ status: 200, json: undefined }).why === 'not_json')

console.log('one run')
{
  const asked = [], slept = []
  const bodies = { 'simulate:base': base, 'simulate:robinhood': rh, 'check:base': cb }
  const fetchImpl = async (url, o) => {
    asked.push({ url, headers: o.headers, signal: Boolean(o.signal) })
    const name = url.includes('check_before_buy') ? 'check:base' : url.includes('chain=robinhood') ? 'simulate:robinhood' : 'simulate:base'
    const b = bodies[name]
    return { status: b.status, text: async () => JSON.stringify(b.json) }
  }
  const r = await runProbe({ site: 'http://127.0.0.1:3005/stocks/', key: 'k-123', fetchImpl: async (url, o) => { if (o.redirect !== 'manual') throw new Error('a redirect would be followed'); return fetchImpl(url, o) }, sleep: async (ms) => { slept.push(ms) } })
  check('three calls, in order: simulate_buy on each chain, then one check_before_buy', asked.length === 3 && r.map((x) => x.name).join() === 'simulate:base,simulate:robinhood,check:base' && r.every((x) => x.ok), JSON.stringify(r))
  check('each asks the deep token of its chain by ticker, for $25, at the site given', asked[0].url === 'http://127.0.0.1:3005/stocks/api/simulate?chain=base&token=NVDAc&usd=25' && asked[1].url.includes('chain=robinhood&token=TSLA') && asked[2].url === `http://127.0.0.1:3005/stocks/api/check_before_buy?chain=base&token=${T}&usd=25`, asked.map((a) => a.url).join(' '))
  check('check_before_buy takes an address: the one simulate_buy resolved from the ticker in the same run', asked[2].url.includes('token=' + T) && !asked[2].url.includes('NVDAc'))
  const noAddr = []
  const sk = await runProbe({ site: 'http://x', sleep: async () => {}, fetchImpl: async (u) => { noAddr.push(u); return u.includes('robinhood') ? { status: 200, text: async () => JSON.stringify(rh.json) } : { status: 503, text: async () => '{}' } } })
  check('when simulate_buy on its chain resolved no address, the check is skipped: asked nothing, neither passed nor failed', noAddr.length === 2 && sk[2].skipped === true && sk[2].ok === null && !probeChecks({ results: sk }).checks.some((c) => c.key === 'probe:check:base') && !('check:base' in probeChecks({ results: sk }).state.calls), JSON.stringify(sk))
  check('...and the journal line says skipped', probeLine(sk).includes('"call":"check:base","ok":"skipped"'), probeLine(sk))
  check('the partner key goes in X-POS-Key, and the probe names itself', asked.every((a) => a.headers['x-pos-key'] === 'k-123' && a.headers['user-agent'] === PROBE_UA))
  check('no redirect is followed: the key never goes where a 3xx points', r.every((x) => x.ok) && runProbe.toString().includes("redirect: 'manual'"))
  check('the site\'s analytics leave the probe out (its name is one they ignore)', IGNORE_UA.test(PROBE_UA) && IGNORE_UA.test('proofofstock-invariants'))
  check('paced: a pause between calls, never a burst; each call has its own timeout', slept.length === 2 && slept.every((ms) => ms >= 1000) && asked.every((a) => a.signal))
  const nokey = []
  await runProbe({ site: 'http://x', fetchImpl: async (u, o) => { nokey.push(o.headers); return { status: 200, text: async () => '{}' } }, sleep: async () => {} })
  check('without a key no X-POS-Key header is sent at all', nokey.every((h) => !('x-pos-key' in h)))
  const plain = []
  await runProbe({ site: 'http://proofofstock.example', key: 'k-123', fetchImpl: async (u, o) => { plain.push(o.headers); return { status: 200, text: async () => '{}' } }, sleep: async () => {} })
  check('the key goes only over https or to this host itself, never in clear text across a network', plain.length > 0 && plain.every((h) => !('x-pos-key' in h)))
  const odd = await runProbe({ site: 'http://x', sleep: async () => {}, fetchImpl: async (u) => {
    if (u.includes('robinhood')) { const e = new Error('t'); e.name = 'TimeoutError'; throw e }
    if (u.includes('check')) return { status: 200, text: async () => '<html>' + MARK }
    return { status: 200, text: async () => JSON.stringify(base.json) }
  } })
  const down = await runProbe({ site: 'http://x', sleep: async () => {}, fetchImpl: async () => { throw new TypeError('fetch failed') } })
  check('never throws: a timeout, a page that is not JSON and an unreachable site are each a named failure', odd.map((x) => x.why).join() === ',timeout,not_json' && down[0].why === 'unreachable', JSON.stringify([odd, down[0]]))
  check('a run costs what a free minute holds, so even without its key it is not refused for its own size', PROBE_UNITS <= 60 && PROBE_CALLS.length === 3)
  check('one deep token per chain', Object.keys(PROBE_TOKENS).sort().join() === 'base,robinhood' && probeUrl('http://s', PROBE_CALLS[1]).includes('token=TSLA'))
  const line = probeLine([{ name: 'simulate:base', ok: false, why: 'http_500', sources: {} }, ...r])
  check('the journal line carries call names, reason codes and line states, never an answer', line.includes('http_500') && line.includes('"kyberswap":"answered"') && !line.includes(MARK) && !line.includes('k-123') && !/summary|tokens_out|0x[0-9a-f]{40}/.test(line), line)
}

console.log('alerts: two runs in a row')
{
  const ok = (name, sources = {}) => ({ name, chain: name.split(':')[1], ok: true, why: null, sources })
  const bad = (name, w = 'http_500') => ({ name, chain: name.split(':')[1], ok: false, why: w, sources: {} })
  const k = (r, key) => r.checks.find((c) => c.key === key)
  const r1 = probeChecks({ results: [bad('simulate:base')] })
  check('one failed run says nothing either way: it can be the network', !k(r1, 'probe:simulate:base') && r1.state.calls['simulate:base'].fails === 1)
  const r2 = probeChecks({ results: [bad('simulate:base', 'timeout')], state: r1.state })
  const a = k(r2, 'probe:simulate:base')
  check(`${PROBE_FAILED_IN_A_ROW} failed runs in a row are an alert, naming the call and the last reason`, PROBE_FAILED_IN_A_ROW === 2 && a && a.bad === true && /simulate_buy on Base/.test(a.text) && /last: timeout/.test(a.text), a && a.text)
  const r3 = probeChecks({ results: [ok('simulate:base')], state: r2.state })
  check('the first run that passes clears it, and the count starts over', k(r3, 'probe:simulate:base')?.bad === false && r3.state.calls['simulate:base'].fails === 0)
  const r4 = probeChecks({ results: [bad('simulate:base')], state: r3.state })
  check('a failure after a pass is a first failure again', !k(r4, 'probe:simulate:base'))
  const ch = probeChecks({ results: [bad('check:base', 'decision_not_its_rules')], state: { calls: { 'check:base': { fails: 1 } }, sources: {} } })
  check('check_before_buy alerts under its own name and key', k(ch, 'probe:check:base')?.bad === true && /check_before_buy on Base/.test(k(ch, 'probe:check:base')?.text))
  check('calls are counted apart: one call failing moves no other', probeChecks({ results: [bad('simulate:robinhood'), ok('simulate:base')], state: { calls: { 'simulate:base': { fails: 1 } }, sources: {} } }).state.calls['simulate:base'].fails === 0)

  const silent = { kyberswap: 'silent', aerodrome: 'answered' }
  const s1 = probeChecks({ results: [ok('simulate:base', silent)] })
  check('a source line that did not answer once: nothing yet', !k(s1, 'probe-source:base:kyberswap') && s1.state.sources['base:kyberswap'].silent === 1 && k(s1, 'probe-source:base:aerodrome')?.bad === false)
  const s2 = probeChecks({ results: [ok('simulate:base', silent)], state: s1.state })
  check('...twice in a row: an alert of its own, by chain and source', k(s2, 'probe-source:base:kyberswap')?.bad === true && /Base: the kyberswap line/.test(k(s2, 'probe-source:base:kyberswap')?.text))
  const s3 = probeChecks({ results: [bad('simulate:base')], state: s2.state })
  check('a call that failed says nothing of its lines and moves no count', !k(s3, 'probe-source:base:kyberswap') && s3.state.sources['base:kyberswap'].silent === 2)
  const s4 = probeChecks({ results: [ok('simulate:base', { kyberswap: 'answered', aerodrome: 'answered' })], state: s3.state })
  check('the line answering again clears it', k(s4, 'probe-source:base:kyberswap')?.bad === false && s4.state.sources['base:kyberswap'].silent === 0)
  const rhs = probeChecks({ results: [ok('simulate:robinhood', { kyberswap: 'silent' })], state: { calls: {}, sources: { 'robinhood:kyberswap': { silent: 1 } } } })
  check('Robinhood Chain\'s one line has its own key', k(rhs, 'probe-source:robinhood:kyberswap')?.bad === true && /Robinhood Chain/.test(k(rhs, 'probe-source:robinhood:kyberswap')?.text))

  const unq = (sources = { kyberswap: 'answered' }) => ({ ...ok('simulate:robinhood', sources), quoted: false })
  const q1 = probeChecks({ results: [unq()] })
  check('the deep token unquoted once while its lines answered: nothing yet', !k(q1, 'probe-quote:robinhood') && q1.state.quotes.robinhood.none === 1)
  const q2 = probeChecks({ results: [unq()], state: q1.state })
  check('...twice in a row: an alert, naming the chain and the token, no number from the answer', k(q2, 'probe-quote:robinhood')?.bad === true && /Robinhood Chain/.test(k(q2, 'probe-quote:robinhood').text) && k(q2, 'probe-quote:robinhood').text.includes(PROBE_TOKENS.robinhood))
  const q3 = probeChecks({ results: [unq({ kyberswap: 'silent' })], state: q1.state })
  check('unquoted with a line silent moves no count: the source alert says it', !k(q3, 'probe-quote:robinhood') && q3.state.quotes.robinhood.none === 1)
  const q4 = probeChecks({ results: [{ ...ok('simulate:robinhood'), quoted: true }], state: q2.state })
  check('quoted again clears it', k(q4, 'probe-quote:robinhood')?.bad === false && q4.state.quotes.robinhood.none === 0)
  check('a refusal or a failed call moves no quote count', probeChecks({ results: [ok('simulate:robinhood'), bad('simulate:base')], state: q1.state }).state.quotes.robinhood.none === 1)
  const texts = [...r2.checks, ...ch.checks, ...s2.checks].map((c) => c.text).join(' ')
  check('the messages carry counts and reason codes, never an answer', !texts.includes(MARK) && !/0x[0-9a-f]{40}|tokens_out|summary/.test(texts))
  check('the alerts say how far apart the runs are: about 30 min, not 15', /about 30 min apart/.test(a.text) && /about 30 min apart/.test(k(s2, 'probe-source:base:kyberswap').text) && !/15 min/.test(texts))
}

console.log('every other pass (owner, 25.12)')
{
  // stp-health passes are 15 minutes apart (*:2/15); the probe runs when 25 minutes or more have gone since its last run.
  const T0 = Date.parse('2026-12-25T10:02:00Z')
  const PASS = 15 * 60e3
  check('the gap is 25 minutes, the runs about 30 apart', PROBE_EVERY_MS === 25 * 60e3 && PROBE_APART_MIN === 30)
  check('no run kept (a first pass, a lost state file): it runs', probeDue({ now: T0 }) === true && probeDue({ lastRunAt: null, now: T0 }) === true)
  check('the pass after a run skips it', probeDue({ lastRunAt: T0, now: T0 + PASS }) === false)
  check('the pass after that runs it', probeDue({ lastRunAt: T0, now: T0 + 2 * PASS }) === true)
  check('a pass that starts late still runs on the second pass, not the third', probeDue({ lastRunAt: T0 + 90e3, now: T0 + 2 * PASS }) === true && probeDue({ lastRunAt: T0, now: T0 + PROBE_EVERY_MS }) === true && probeDue({ lastRunAt: T0, now: T0 + PROBE_EVERY_MS - 1 }) === false)
  check('a clock that stepped back runs it: a kept time in the future is not "just ran"', probeDue({ lastRunAt: T0 + PASS, now: T0 }) === true)
  check('a kept time that is not a number runs it', probeDue({ lastRunAt: /** @type {any} */ ('x'), now: T0 }) === true && probeDue({ lastRunAt: NaN, now: T0 }) === true)
  // Over a day of passes: half of them run it, and never two skipped in a row.
  let last = null, runs = 0, skippedInARow = 0, worst = 0
  for (let i = 0; i < 96; i++) {
    const t = T0 + i * PASS + (i % 5) * 20e3
    if (probeDue({ lastRunAt: last, now: t })) { runs++; last = t; skippedInARow = 0 } else { skippedInARow++; worst = Math.max(worst, skippedInARow) }
  }
  check('a day of passes: every other one runs it, never two skipped in a row', runs === 48 && worst === 1, JSON.stringify({ runs, worst }))
  // Two failed runs are still the alert: counted in runs, so the alert comes on the second failed run, not the second pass.
  const bad = { name: 'simulate:base', chain: 'base', ok: false, why: 'http_500', sources: {} }
  const f1 = probeChecks({ results: [bad] })
  const f2 = probeChecks({ results: [bad], state: f1.state })
  check('"two in a row" still means two failed runs', !f1.checks.some((c) => c.bad) && f2.checks.some((c) => c.key === 'probe:simulate:base' && c.bad))
}

console.log('the state file')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-probe-'))
  const f = path.join(dir, 'probe.json')
  check('missing: a clean start', JSON.stringify(readProbeState(f)) === JSON.stringify({ calls: {}, sources: {}, quotes: {}, faults: {} }))
  check('kept beside the alert state, or where STP_PROBE_STATE says', probeStateFile({ STP_ALERT_STATE: '/var/lib/stp-alerts/state.json' }).replace(/\\/g, '/') === '/var/lib/stp-alerts/probe.json' && probeStateFile({ STP_PROBE_STATE: '/x/p.json' }) === '/x/p.json')
  const st = { calls: { 'simulate:base': { fails: 2, why: 'http_500' } }, sources: { 'base:kyberswap': { silent: 3 } }, quotes: { robinhood: { none: 1 } }, faults: { since: 'x', routes: {} } }
  check('written and read back', writeProbeState(f, st) && JSON.stringify(readProbeState(f)) === JSON.stringify(st))
  const timed = { ...st, last_run_at: Date.parse('2026-12-25T10:02:00Z') }
  check('the last run\'s time is kept and read back', writeProbeState(f, timed) && readProbeState(f).last_run_at === timed.last_run_at)
  fs.writeFileSync(f, JSON.stringify({ ...st, last_run_at: 'soon' }))
  check('a run time that is not a number is not kept: the next pass runs the probe', !('last_run_at' in readProbeState(f)) && readProbeState(f).calls['simulate:base'].fails === 2)
  fs.writeFileSync(f, '{"calls":{"simulate:base":{"fails":-1},"x":{"fails":"2"}},"sources":[1],"quotes":{"base":{"none":0.5}},"faults":7}')
  check('anything malformed is dropped, not trusted', JSON.stringify(readProbeState(f)) === JSON.stringify({ calls: {}, sources: {}, quotes: {}, faults: {} }))
  check('a state that cannot be written says so (false), for the caller to alert', writeProbeState(path.join(f, 'probe.json'), st) === false)
  fs.writeFileSync(f, 'not json')
  check('a file that is not JSON starts over', readProbeState(f).calls && Object.keys(readProbeState(f).calls).length === 0)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('faults the site served')
{
  const T0 = Date.parse('2026-12-05T10:00:00Z')
  const zero = { exception: 0, server_error: 0, unavailable: 0 }
  const ans = (since, sim = 0, cbb = 0, o = {}) => ({ since, alerting: sim + cbb, routes: { simulate: { exception: sim, server_error: 0, unavailable: o.unavailable || 0 }, check_before_buy: { exception: 0, server_error: cbb, unavailable: 0 }, 'mcp:simulate_buy': { exception: o.mcp || 0, server_error: 0, unavailable: 0 }, 'mcp:check_before_buy': zero, mcp: zero }, last: null })
  const S = '2026-12-05T08:00:00.000Z'
  const base0 = faultChecks({ faults: ans(S, 4), prev: {}, now: T0 })
  check('no state yet (a first run, a lost file): what the site counted is the baseline, never news', base0.checks.length === 0 && base0.fresh === 0 && base0.state.since === S && base0.state.routes.simulate.exception === 4)
  const first = faultChecks({ faults: ans(S), prev: { since: S, routes: ans(S).routes }, now: T0 })
  check('no fault: the check clears', first.checks.length === 1 && first.checks[0].key === 'faults:simulate' && first.checks[0].bad === false && first.fresh === 0)
  const one = faultChecks({ faults: ans(S, 1), prev: first.state, now: T0 + 900e3 })
  check('the first fault is enough: an alert at once, with where and what', one.checks[0].bad === true && one.fresh === 1 && /\/api\/simulate: 1 uncaught exception/.test(one.checks[0].text), one.checks[0].text)
  const more = faultChecks({ faults: ans(S, 3, 2, { mcp: 1 }), prev: one.state, now: T0 + 1800e3 })
  check('only what grew since the last run is new, by route and kind', more.fresh === 5 && /\/api\/simulate: 2 uncaught exceptions/.test(more.checks[0].text) && /\/api\/check_before_buy: 2 5xx answers/.test(more.checks[0].text) && /MCP simulate_buy: 1 uncaught exception/.test(more.checks[0].text), more.checks[0].text)
  const quiet = faultChecks({ faults: ans(S, 3, 2, { mcp: 1 }), prev: more.state, now: T0 + 1800e3 + 30 * 60e3 })
  check('no new fault within the window: still red (one message an hour, not a flap)', quiet.checks[0].bad === true && quiet.fresh === 0)
  const later = faultChecks({ faults: ans(S, 3, 2, { mcp: 1 }), prev: quiet.state, now: T0 + 1800e3 + FAULT_WINDOW_MS })
  check('a whole window without one clears it', later.checks[0].bad === false && FAULT_WINDOW_MS === 3600e3)
  const restart = faultChecks({ faults: ans('2026-12-05T11:00:00.000Z', 1), prev: later.state, now: T0 + 3 * 3600e3 })
  check('another process (a restart): everything it counted is new, never a negative', restart.checks[0].bad === true && restart.fresh === 1)
  check('designed 503s (unavailable) are not faults here', faultChecks({ faults: ans(S, 0, 0, { unavailable: 9 }), prev: first.state, now: T0 }).checks[0].bad === false)
  check('the site not answering: no check (its own check says it is down), and the state is kept', faultChecks({ faults: null, prev: one.state, now: T0 }).checks.length === 0 && faultChecks({ faults: null, prev: one.state, now: T0 }).state === one.state)
  check('an answer in another shape: no check', faultChecks({ faults: { since: 'yesterday', routes: {} }, prev: {}, now: T0 }).checks.length === 0 && faultCounts({ since: S, routes: [] }) === null)
  check('a route this code does not know is not counted', !('x' in faultCounts({ since: S, routes: { ...ans(S).routes, x: { exception: 5 } } }).routes))
  const lost = ans(S); delete lost.routes.mcp
  check('an answer that lost a known route is not read as "no fault" there: no check, said as not checked', faultCounts(lost) === null && faultChecks({ faults: lost, prev: { since: S, routes: ans(S).routes }, now: T0 }).checks.length === 0)
  const back = faultChecks({ faults: ans(S, 3, 2, { mcp: 1 }), prev: more.state, now: T0 - 2 * FAULT_WINDOW_MS })
  check('a clock that stepped back keeps nothing red past a window, and says no negative minutes', back.checks[0].bad === false && !/-\d/.test(back.checks[0].text))

  // The site's own counter, as stocks-web serves it on /api/status/faults (not a hand-built shape).
  let t = Date.parse('2026-12-05T08:00:00Z')
  const log = createFaultLog({ now: () => t })
  const wire = () => JSON.parse(JSON.stringify(log.status()))
  const w0 = faultChecks({ faults: wire(), prev: {}, now: t })
  log.note('mcp', 'exception'); log.note('check_before_buy', 'unavailable', 503); t += 900e3
  const w1 = faultChecks({ faults: wire(), prev: w0.state, now: t })
  check('the site\'s own counter: an exception on /mcp is an alert, a designed 503 is not', w1.checks[0].bad === true && w1.fresh === 1 && /\/mcp: 1 uncaught exception/.test(w1.checks[0].text) && !/\/api\/check_before_buy/.test(w1.checks[0].text), w1.checks[0].text)
}

console.log('stp-health runs it')
{
  // health-check.mjs runs only on the host; its wiring is read from its source, so a refactor cannot drop it unseen.
  const hc = fs.readFileSync(new URL('./health-check.mjs', import.meta.url), 'utf8')
  check('the probe runs while the site answers and it is due, with the key from the environment, and its checks are told', /if \(status && probeDue\(\{ lastRunAt: pst\.last_run_at, now: probeAt \}\)\) \{\s*const results = await runProbe\(\{ site, key: process\.env\.STP_PROBE_KEY \|\| null \}\)/.test(hc) && /checks\.push\(\.\.\.pc\.checks\)/.test(hc))
  check('a run keeps its time in the state; a pass that skips keeps the state as read', /probeState = \{ \.\.\.pc\.state, faults: pst\.faults, last_run_at: probeAt \}/.test(hc) && /let probeState = pst\n/.test(hc))
  // A pass that skips the probe must never stamp its time: a stamp on a skipped pass would keep it due never again.
  const stamps = (hc.match(/last_run_at: /g) || []).length
  const sets = (hc.match(/(?<!let )\bprobeState = /g) || []).length
  check('a skipped pass never stamps the run time: it is set in one place only, inside the run', stamps === 1 && sets === 1 && /if \(status && probeDue\([^\n]*\) \{\n(?:      [^\n]*\n)*?      probeState = \{ \.\.\.pc\.state, faults: pst\.faults, last_run_at: probeAt \}\n/.test(hc), JSON.stringify({ stamps, sets }))
  check('the faults are told on every pass, whether the probe ran or not', /\n  const fc = faultChecks\(\{ faults: faultsAnswer, prev: pst\.faults, now: Date\.now\(\) \}\)\n  checks\.push\(\.\.\.fc\.checks\)\n/.test(hc))
  check('the faults the site counted are read and told', /fetch\(site \+ '\/api\/status\/faults'/.test(hc) && /faultChecks\(\{ faults: faultsAnswer, prev: pst\.faults/.test(hc) && /checks\.push\(\.\.\.fc\.checks\)/.test(hc))
  check('a state that cannot be written is an alert of its own', /checks\.push\(\{ key: 'probe:state', bad: !stateKept/.test(hc))
  check('a probe that throws costs no other check', /\} catch \(e\) \{ notChecked\.push\('the live probe/.test(hc))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
