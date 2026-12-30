// scripts/stocks/limit-alerts.test.mjs: stp-health's rate-limit alerts (scripts/stocks/limit-alerts.mjs) on synthetic
// counts: a partner refused once is told, a partner near its limit for NEAR_MINUTES minutes is told and one below is not,
// the free minute is told above its threshold and not at it, a quiet key clears, a stale file is its own alert, and the
// daily lines carry counts only. No text carries an address or a key.
//
// Run: node scripts/stocks/limit-alerts.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { limitChecks, limitDigestLines, readLimits, partnerKeyName, NEAR_MINUTES, FREE_REFUSALS_PER_HOUR } from './limit-alerts.mjs'
import { normalState } from '../../apps/limit-refusals.mjs'
import { heartbeatText } from './health-check.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-10T14:20:00Z')
const ID = '1a2b3c4d', RAW_KEY = 'pos_pk_1a2b3c4d_' + 'Q'.repeat(43)
const partner = (o = {}) => ({ name: 'Acme agents', limit: 600, calls: 100, units: 900, refused: 0, refused_units: 0, peak_units_min: 300, near_minutes: 0, ...o })
const stateOf = (hours, extra = {}) => normalState({ updated_at: new Date(NOW - 60e3).toISOString(), hours, ...extra })
const hour = (h, o = {}) => ({ hour: h, partners: {}, free: { refused: 0, units: 0, limit: 60 }, passes: {}, ...o })
const by = (cs, k) => cs.find((c) => c.key === k)
const K = 'limit:partner:' + partnerKeyName(ID, 'Acme agents')
const KN = 'limit:partner-near:' + partnerKeyName(ID, 'Acme agents')

console.log('a partner refused')
{
  const cs = limitChecks({ state: stateOf([hour('2026-12-10T14', { partners: { [ID]: partner({ refused: 1, refused_units: 12, peak_units_min: 600 }) } })]), now: NOW })
  const c = by(cs, K)
  check('one 429 in the hour is an alert', c && c.bad === true, JSON.stringify(c))
  check('the alert key names the key by name and id', K === 'limit:partner:acme-agents-1a2b3c4d')
  check('the text has the name, the count, the hour and what to do', c && /"Acme agents" \(1a2b3c4d\)/.test(c.text) && /refused 1 time/.test(c.text) && /2026-12-10 14:00-15:00 UTC/.test(c.text) && /Raise its limit/.test(c.text), c && c.text)
  const prev = limitChecks({ state: stateOf([hour('2026-12-10T13', { partners: { [ID]: partner({ refused: 4 }) } })]), now: NOW })
  check('a refusal in the hour before is still told (the last hour, not only this one)', by(prev, K).bad === true)
  const old = limitChecks({ state: stateOf([hour('2026-12-10T11', { partners: { [ID]: partner({ refused: 4 }) } }), hour('2026-12-10T14', { partners: { [ID]: partner() } })]), now: NOW })
  check('a key refused three hours ago and quiet since clears', by(old, K).bad === false)
  const quiet = limitChecks({ state: stateOf([hour('2026-12-10T14', { partners: { [ID]: partner() } })]), now: NOW })
  check('a key served and never refused is no alert', by(quiet, K).bad === false)
}
console.log('a partner near its limit')
{
  const at = (n) => by(limitChecks({ state: stateOf([hour('2026-12-10T14', { partners: { [ID]: partner({ near_minutes: n, peak_units_min: 590 }) } })]), now: NOW }), KN)
  check(`${NEAR_MINUTES} minutes at 80% in an hour is an alert`, at(NEAR_MINUTES).bad === true, JSON.stringify(at(NEAR_MINUTES)))
  check(`${NEAR_MINUTES - 1} minutes is not`, at(NEAR_MINUTES - 1).bad === false)
  check('the text suggests raising the limit', /suggest raising its limit/.test(at(NEAR_MINUTES).text) && /5 minutes of 2026-12-10 14:00-15:00 UTC/.test(at(NEAR_MINUTES).text), at(NEAR_MINUTES).text)
}
console.log('the free minute')
{
  const at = (n) => by(limitChecks({ state: stateOf([hour('2026-12-10T14', { free: { refused: n, units: n * 3, limit: 60 } })]), now: NOW }), 'limit:free')
  check(`over ${FREE_REFUSALS_PER_HOUR} refusals in an hour is an alert`, at(FREE_REFUSALS_PER_HOUR + 1).bad === true)
  check(`${FREE_REFUSALS_PER_HOUR} is not`, at(FREE_REFUSALS_PER_HOUR).bad === false)
  check('the text gives the count, the hour and what to do', /refused 1001 call/.test(at(1001).text) && /14:00-15:00 UTC/.test(at(1001).text) && /STP_FREE_PER_MINUTE/.test(at(1001).text), at(1001).text)
}
console.log('the file itself')
{
  const stale = limitChecks({ state: normalState({ updated_at: new Date(NOW - 3 * 3600e3).toISOString(), hours: [] }), now: NOW })
  check('a file not written for hours is an alert of its own', by(stale, 'limit:state').bad === true)
  check('a fresh file is not', by(limitChecks({ state: stateOf([]), now: NOW }), 'limit:state').bad === false)
  check('a file that cannot be read is an alert', by(limitChecks({ state: null, missing: false, now: NOW }), 'limit:state')?.bad === true)
  check('no file at all (the counter is off, or new) is no alert and no check', limitChecks({ state: null, missing: true, now: NOW }).length === 0)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-limit-alerts-'))
  check('readLimits tells a missing file from an unreadable one', readLimits(path.join(tmp, 'none.json')).missing === true && (() => { const f = path.join(tmp, 'bad.json'); fs.writeFileSync(f, '{'); const r = readLimits(f); return r.missing === false && r.state === null })())
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log('an alert whose key left the file')
{
  const cs = limitChecks({ state: stateOf([]), now: NOW, alertState: { [K]: { at: NOW - 86400e3, resolved: false }, 'limit:partner-near:gone-00000000': { at: 1, resolved: false }, 'limit:partner:done-11111111': { at: 1, resolved: true }, 'site:down': { at: 1, resolved: false } } })
  check('an open partner alert with no counts left is cleared', by(cs, K)?.bad === false && by(cs, 'limit:partner-near:gone-00000000')?.bad === false)
  check('...and nothing else is touched', !by(cs, 'limit:partner:done-11111111') && !by(cs, 'site:down'))
}
console.log('the daily lines')
{
  const day = '2026-12-09'
  const s = stateOf([
    hour(day + 'T10', { partners: { [ID]: partner({ calls: 40, peak_units_min: 300, refused: 2 }) }, free: { refused: 7, units: 20, limit: 60 }, passes: { abcdef01: { refused: 3, units: 9, limit: 600 } } }),
    hour(day + 'T11', { partners: { [ID]: partner({ calls: 60, peak_units_min: 550, refused: 1 }) }, free: { refused: 5, units: 9, limit: 60 } }),
    hour('2026-12-10T09', { partners: { [ID]: partner({ calls: 999, refused: 50 }) } }),
  ], { days: { [day]: { free_distinct: 4, distinct_capped: false } } })
  const lines = limitDigestLines(s, NOW)
  check('per partner key: calls, peak units a minute and refusals over the day before', lines.some((l) => l === '- partner "Acme agents" (1a2b3c4d): 100 call(s), peak 550/600 units a minute, 3 refused'), JSON.stringify(lines))
  check('the free minute: refusals and distinct callers refused', lines.some((l) => l === '- free minute: 12 refused, 4 distinct caller(s) refused'), JSON.stringify(lines))
  check('passes refused past their rate', lines.some((l) => l === '- passes: 3 refused past their own rate'))
  check('a quiet day says nothing', limitDigestLines(stateOf([]), NOW).length === 0)
  const hb = heartbeatText([{ key: 'a', bad: false }], [], lines)
  check('the lines go under the daily heartbeat', hb.includes('\nRate limits on 2026-12-09 (UTC):\n- partner'), hb)
}

console.log('the new rules, phased in: a would-have-refused line of counts')
{
  const day = '2026-12-09'
  const rules = (o) => ({ node_share: { would: 0, refused: 0 }, scan_reserve: { would: 0, refused: 0 }, scan_daily: { would: 0, refused: 0 }, ...o })
  const s = stateOf([
    hour(day + 'T10', { rules: rules({ node_share: { would: 4, refused: 0 }, scan_daily: { would: 2, refused: 0 } }) }),
    hour(day + 'T11', { rules: rules({ node_share: { would: 3, refused: 0 }, scan_daily: { would: 0, refused: 5 } }) }),
    hour('2026-12-10T09', { rules: rules({ node_share: { would: 900, refused: 0 } }) }),
  ])
  const lines = limitDigestLines(s, NOW)
  check('one line, each rule\'s would-have-refused over the day before, in the rules\' order', lines.includes('- would-have-refused (calls, not callers): node_share 7, scan_reserve 0, scan_daily 2'), JSON.stringify(lines))
  check('...and a line of the refusals of a rule switched on', lines.includes('- refused by the new rules (calls): node_share 0, scan_reserve 0, scan_daily 5'), JSON.stringify(lines))
  const zero = limitDigestLines(stateOf([hour(day + 'T10', { rules: rules({}) })]), NOW)
  check('a day the site counted with no hit says zeros, not silence; no refusals line', zero.includes('- would-have-refused (calls, not callers): node_share 0, scan_reserve 0, scan_daily 0') && !zero.some((l) => l.startsWith('- refused by')), JSON.stringify(zero))
  check('an hour from before the rules came gives no line', !limitDigestLines(stateOf([hour(day + 'T10', { free: { refused: 1, units: 0, limit: 60 } })]), NOW).some((l) => l.includes('would-have-refused')))
  check('the line holds rule names and counts only: no address, no key, no wallet', lines.filter((l) => l.includes('refused')).every((l) => /^- (would-have-refused \(calls, not callers\)|refused by the new rules \(calls\)): (node_share|scan_reserve|scan_daily) \d+, (node_share|scan_reserve|scan_daily) \d+, (node_share|scan_reserve|scan_daily) \d+$/.test(l) || /^- (free minute|passes|partner)/.test(l)))
}
console.log('nothing secret in any text')
{
  // A name the owner pasted a key into, and addresses where none belong: the texts carry neither.
  const s = normalState({ updated_at: new Date(NOW).toISOString(), hours: [hour('2026-12-10T14', { partners: { [ID]: partner({ name: 'leak ' + RAW_KEY, refused: 1, near_minutes: 9 }) }, free: { refused: 5000, units: 1, limit: 60 } })] })
  const texts = [...limitChecks({ state: s, now: NOW }).map((c) => c.key + ' ' + c.text), ...limitDigestLines(normalState({ ...s, hours: s.hours.map((h) => ({ ...h, hour: '2026-12-09T14' })) }), NOW)].join('\n')
  check('no partner key reaches a text or an alert key', !texts.includes(RAW_KEY) && !/pos_pk_[0-9a-f]{8}_/.test(texts), texts.slice(0, 400))
  check('no address shape in any text', !/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(texts) && !/[0-9a-f]{1,4}:[0-9a-f]{1,4}:[0-9a-f]{1,4}::/.test(texts))
}

console.log('stp-health runs them')
{
  const src = fs.readFileSync(new URL('./health-check.mjs', import.meta.url), 'utf8')
  check('health-check pushes the limit checks into its alerts', /checks\.push\(\.\.\.limitChecks\(\{ \.\.\.limits, now, alertState: /.test(src))
  check('...and puts the day\'s lines under the daily heartbeat', /heartbeatText\(instant, notChecked, \[\.\.\.limitDigestLines\(limits\.state, now\), /.test(src))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failures.length) console.log(failures.join('\n'))
process.exit(failed ? 1 : 0)
