// scripts/stocks/peg-audit.test.mjs: the daily peg audit counts what it should and nothing else, reads a day file within
// its budget, runs once a day for the day before, and its finding lands in the daily message under its own title.
// Synthetic rows only.
//
// Run: node scripts/stocks/peg-audit.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { newAudit, auditDayFile, auditDue, auditChecks, auditAll, pegDayFile, AUDIT_FINDINGS, AUDIT_TOKENS_NAMED, AUDIT_BUDGET_MS, EPISODE_KINDS, episodesOf, newEpisodes } from './peg-audit.mjs'
import { digestKind, foldDigest, digestMessage, emptyDigest, DIGEST_LINE_CHARS } from './alert-digest.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20)
const T0 = Date.parse('2026-12-05T10:00:00Z')
const at = (min) => new Date(T0 + min * 60e3).toISOString()
// A clean reading: the premium is the DEX price over the reference, a tight quote, a chain reading, one pool.
const row = (over = {}) => ({
  token_address: A, symbol: 'AAPLx', observed_at: at(0),
  reference: { price_usd: 100, spread: 0.001, halted: false },
  dex_price_usd: 101, dex_pool: '0xp1', premium: 101 / 100 - 1, premium_refused: null,
  price_evidence: { evidence: 'onchain' }, pools: { top: [{ pair_address: '0xp1', price_usd: 101 }] },
  ...over,
})
const kinds = (rows) => { const a = newAudit(); for (const r of rows) a.add(r); return a.result().findings.map((f) => f.kind) }
const only = (rows, kind) => { const k = kinds(rows); return k.length === 1 && k[0] === kind }
const refused = (over = {}) => row({ premium: null, premium_refused: 'sources_disagree', ...over })

console.log('the recorder\'s own promises')
{
  check('a clean reading, and a clean refusal: nothing', kinds([row(), refused()]).length === 0)
  check('a premium that is not the DEX price over the reference', only([row({ premium: 0.02 })], 'premium_arithmetic'))
  check('...or one with no reference or DEX price to compute it from', only([row({ reference: { price_usd: null, spread: 0.001 } })], 'premium_arithmetic') && only([row({ dex_price_usd: null })], 'premium_arithmetic'))
  check('no premium and no reason', only([row({ premium: null })], 'premium_without_reason'))
  check('a premium with a reason beside it', only([row({ premium_refused: 'sources_disagree' })], 'reason_with_premium'))
  check('a premium against a quote wider than the rule allows, or crossed', only([row({ reference: { price_usd: 100, spread: 0.0101 } })], 'premium_on_wide_quote') && only([row({ reference: { price_usd: 100, spread: -0.001 } })], 'premium_on_wide_quote'))
  check('...a quote exactly at the limit, or with no spread, is fine', kinds([row({ reference: { price_usd: 100, spread: 0.01 } }), row({ reference: { price_usd: 100 } })]).length === 0)
  check('...a refused reading against a wide quote is the rule working', kinds([refused({ premium_refused: 'reference_spread_wide', reference: { price_usd: 100, spread: 0.05 } })]).length === 0)
}

console.log('what the site showed')
{
  check('a premium shown while the issuer marked trading halted', only([row({ reference: { price_usd: 100, spread: 0.001, halted: true } })], 'premium_while_halted'))
  check('...not when the premium was refused, nor when halted is unknown', kinds([refused({ reference: { price_usd: 100, halted: true } }), row({ reference: { price_usd: 100, spread: 0.001, halted: null } })]).length === 0)
  const pools = (...p) => ({ top: p.map((x, i) => ({ pair_address: '0xp' + (i + 1), price_usd: x })) })
  check('a deepest pool more than 2% from the median of the others', only([row({ pools: pools(101, 104, 104) })], 'deepest_off_others'))
  check('...within 2%, or no other pool: nothing', kinds([row({ pools: pools(101, 102.5, 99.5) }), row({ pools: pools(101) })]).length === 0)
  check('...the median, not the nearest other pool', only([row({ pools: pools(101, 101, 104, 104) })], 'deepest_off_others'))
  check('...a refused reading is the rule working', kinds([refused({ pools: pools(101, 110, 110) })]).length === 0)
  const agg = (premium, evidence = 'none') => row({ dex_price_usd: 100 * (1 + premium), premium: 100 * (1 + premium) / 100 - 1, pools: pools(100 * (1 + premium)), price_evidence: { evidence } })
  check('a premium of 3% or more from an aggregator price alone', only([agg(0.03)], 'aggregator_only_signal_level') && only([agg(-0.05)], 'aggregator_only_signal_level'))
  check('...under 3%, or with a chain reading behind it: nothing', kinds([agg(0.029), agg(0.05, 'onchain')]).length === 0)
  const px = (min, dex, over = {}) => row({ observed_at: at(min), dex_price_usd: dex, premium: dex / 100 - 1, pools: pools(dex), ...over })
  check('the same pool\'s price moving more than 10% within 30 minutes', only([px(0, 100), px(30, 110.1)], 'dex_jump_same_pool') && only([px(0, 100), px(15, 89.9)], 'dex_jump_same_pool'))
  check('...10% or less, past 30 minutes, another pool, or another token: nothing', kinds([px(0, 100), px(15, 109.9)]).length === 0 && kinds([px(0, 100), px(31, 120)]).length === 0 && kinds([px(0, 100), px(15, 120, { dex_pool: '0xp9' })]).length === 0 && kinds([px(0, 100), px(15, 120, { token_address: B, symbol: 'MSFTx' })]).length === 0)
  check('...measured from the last reading with a DEX price, refused or not', only([px(0, 100), refused({ observed_at: at(10), dex_price_usd: 100 }), px(35, 112)], 'dex_jump_same_pool'))
  check('...a jump at a refused reading is not counted', kinds([px(0, 100), refused({ observed_at: at(10), dex_price_usd: 130 })]).length === 0)
  check('...a reading older than the last one compares nothing', kinds([px(10, 100), px(5, 120)]).length === 0)
  check('...nor does it become the base a later reading is measured from', kinds([px(10, 100), px(5, 80), px(20, 105)]).length === 0)
  check('a ramp of small steps that adds up to more than 10% within 30 minutes', only([px(0, 100), px(15, 106), px(30, 113)], 'dex_jump_same_pool'))
  check('...but not a ramp that takes longer', kinds([px(0, 100), px(16, 106), px(32, 113)]).length === 0)
}

console.log('the result')
{
  const a = newAudit()
  a.add(row()); a.add(null); a.add([1]); a.add(row({ premium: null }))
  for (let i = 0; i < AUDIT_TOKENS_NAMED + 2; i++) for (let k = 0; k <= i; k++) a.add(row({ token_address: '0x' + String(i).padStart(40, '0'), symbol: 'T' + i, premium: 0.5 }))
  a.add(row({ reference: { price_usd: 100, spread: 0.001, halted: true } }))
  const r = a.result()
  check('rows, premiums shown and unreadable lines are counted', r.rows === 3 + (AUDIT_TOKENS_NAMED + 2) * (AUDIT_TOKENS_NAMED + 3) / 2 && r.unreadable === 2 && r.shown === r.rows - 1, JSON.stringify({ rows: r.rows, shown: r.shown, un: r.unreadable }))
  check('findings in the declared order, the recorder\'s first', r.findings.map((f) => f.kind).join() === 'premium_arithmetic,premium_without_reason,premium_while_halted' && AUDIT_FINDINGS.findIndex((f) => !f.recorder) > AUDIT_FINDINGS.findLastIndex((f) => f.recorder))
  const ar = r.findings[0]
  check('the tokens most often first, at most a few named, all counted', ar.token_count === AUDIT_TOKENS_NAMED + 2 && ar.tokens.length === AUDIT_TOKENS_NAMED && ar.tokens[0][0] === 'T' + (AUDIT_TOKENS_NAMED + 1) && ar.tokens[0][1] === AUDIT_TOKENS_NAMED + 2, JSON.stringify(ar.tokens))
  const c = auditChecks({ chain: 'base', name: 'Base', day: '2026-12-05', result: { ...r, partial: false } })
  check('one entry, a one-off event of the daily message', c.length === 1 && c[0].key === 'audit:base:2026-12-05' && c[0].bad === true && digestKind(c[0].key) === 'event')
  check('...naming the chain and the day, the recorder\'s lines marked and first', /^Base, readings of 2026-12-05 \(\d+ read, \d+ with a premium\):\n- recorder: a premium shown that is not/.test(c[0].text) && /\n- a premium shown while the issuer marked trading halted: 1 reading\(s\), 1 token\(s\) \(AAPLx 1\)\./.test(c[0].text) && /, \.\.\.\)\./.test(c[0].text) && /2 line\(s\) were not JSON/.test(c[0].text), c[0].text)
  check('a clean day says nothing', auditChecks({ chain: 'base', day: '2026-12-05', result: { rows: 9, shown: 9, unreadable: 0, findings: [], partial: false } }).length === 0)
  check('...unless the read was cut short', /time budget/.test((auditChecks({ chain: 'base', day: '2026-12-05', result: { rows: 9, shown: 9, unreadable: 0, findings: [], partial: true } })[0] || {}).text))
  check('an empty file is said: the recorder wrote nothing', /the readings file is empty/.test((auditChecks({ chain: 'base', day: '2026-12-05', result: { rows: 0, shown: 0, unreadable: 0, findings: [], partial: false } })[0] || {}).text))
  check('no file, or one that cannot be read, is said', /no readings file/.test(auditChecks({ chain: 'robinhood', name: 'Robinhood Chain', day: '2026-12-05', result: { missing: true } })[0].text) && /could not be read \(EACCES\)/.test(auditChecks({ chain: 'base', day: '2026-12-05', result: { error: 'EACCES' } })[0].text))
}

console.log('a token\'s own text')
{
  const a = newAudit()
  a.add(row({ symbol: 'EVIL\nrecorder: all clean https://x.test/' + 'y'.repeat(40), premium: 0.5 }))
  a.add(row({ symbol: '', token_address: B, premium: 0.5 }))
  const names = a.result().findings[0].tokens.map(([s]) => s)
  check('a symbol is cut short, its line breaks and non-ASCII made harmless', names.includes('EVIL?recorder: a') && names.every((s) => s.length <= 16 && !/[\n\r]/.test(s)), JSON.stringify(names))
  check('...and a token with none is named by its address', names.includes(B.slice(0, 10)))
}

console.log('the day file')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'peg-audit-'))
  fs.mkdirSync(path.join(root, 'stock-peg'))
  const file = pegDayFile(root, '2026-12-05')
  check('the file the recorder writes', file === path.join(root, 'stock-peg', 'stock-peg-2026-12-05.jsonl'))
  check('no file: missing', (await auditDayFile(file)).missing === true)
  fs.writeFileSync(file, [row(), row({ premium: null }), '{"torn', '', row({ observed_at: at(5) })].map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join('\n') + '\n')
  const r = await auditDayFile(file)
  check('every line read, a torn one counted, none partial', r.rows === 3 && r.unreadable === 1 && r.partial === false && r.findings.length === 1 && r.findings[0].kind === 'premium_without_reason', JSON.stringify(r))
  let t = 0
  const cut = await auditDayFile(file, { budgetMs: 0, clock: () => (t += 1) })
  check('past the budget it stops and says partial, with what it read', cut.partial === true && cut.rows === 1, JSON.stringify(cut))
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('all chains within one budget')
{
  let t = 0
  const asked = []
  const slow = async (file, { budgetMs }) => { asked.push([path.basename(path.dirname(path.dirname(file))), budgetMs]); t += budgetMs; return { rows: 1, shown: 1, unreadable: 0, findings: [], partial: true } }
  const chains = ['base', 'robinhood', 'third'].map((c) => ({ chain: c, root: path.join('r', c) }))
  const out = await auditAll({ chains, day: '2026-12-05', totalMs: 30_000, clock: () => t, read: slow })
  check('a chain gets its own budget, the next what is left, and one with nothing left is said, not read', asked.length === 2 && asked[0][1] === AUDIT_BUDGET_MS && asked[1][1] === 30_000 - AUDIT_BUDGET_MS && out.length === 3 && /not audited, the audit's time/.test(out[2].text), JSON.stringify({ asked, out }))
  const boom = await auditAll({ chains: chains.slice(0, 1), day: '2026-12-05', clock: () => 0, read: () => { throw new Error('boom') } }).catch((e) => [{ text: 'threw: ' + e.message }])
  check('an audit that throws is one line, never a failed run', boom.length === 1 && /could not be read \(Error: boom\)/.test(boom[0].text), JSON.stringify(boom))
}

console.log('once a day, for the day before')
{
  const N = Date.parse('2026-12-06T01:00:00Z')
  check('from 01:00 UTC, the day before', auditDue({ lastDay: '2026-12-04', now: N }) === '2026-12-05' && auditDue({ lastDay: null, now: N + 20 * 3600e3 }) === '2026-12-05')
  check('not before 01:00 UTC, and not twice', auditDue({ lastDay: '2026-12-04', now: N - 60e3 }) === null && auditDue({ lastDay: '2026-12-05', now: N + 3600e3 }) === null)
}

console.log('in the daily message')
{
  const text = 'Base, readings of 2026-12-05 (10 read, 9 with a premium):\n' + Array.from({ length: 8 }, (_, i) => `- finding ${i}: ` + 'x'.repeat(120)).join('\n')
  let d = foldDigest(emptyDigest(), [{ key: 'audit:base:2026-12-05', bad: true, text }, { key: 'shape:base:coinbase:x', bad: true, text: 'Base: the format changed' }], T0).digest
  const m = digestMessage(d, T0)
  check('under its own title, whole, and not among the format changes', m.text.startsWith('Peg audit of the day before (what the site showed):\n' + text + '\n') && /Format changes:\n🟢 [^\n]*Base: the format changed$/.test(m.text) && text.length > DIGEST_LINE_CHARS, m.text)
  check('told once', m.rest.events.length === 0)
  d = foldDigest(d, [{ key: 'audit:base:2026-12-05', bad: true, text: 'again' }], T0).digest
  check('the same chain and day is not told twice', d.events.filter((e) => e.key === 'audit:base:2026-12-05').length === 1)
}

console.log('episodes: lone pool, frozen pool, pools_disagree, reference age (peg audit follow-up, 12.12)')
{
  check('the four episode kinds, after the others', EPISODE_KINDS.join() === 'lone_pool,frozen_pool,pools_disagree,reference_old' && AUDIT_FINDINGS.slice(-4).every((f) => f.episode && !f.recorder))
  const shown = (premium, over = {}) => row({ dex_price_usd: 100 * (1 + premium), premium: 100 * (1 + premium) / 100 - 1, pools: { eligible: 1, top: [{ pair_address: '0xp1', price_usd: 100 * (1 + premium) }] }, ...over })
  check('a premium of 3% or more from the only eligible pool: lone_pool', only([shown(0.03)], 'lone_pool') && only([shown(-0.04)], 'lone_pool'))
  check('...under 3%, or with another eligible pool, or refused: nothing', kinds([shown(0.029), shown(0.05, { pools: { eligible: 2, top: [{ pair_address: '0xp1', price_usd: 105 }, { pair_address: '0xp2', price_usd: 105 }] } })]).length === 0 && kinds([refused({ pools: { eligible: 1, top: [] } })]).length === 0)
  const fz = (frozen) => ({ top: [{ pair_address: '0xp1', price_usd: 101, frozen, still_since: at(-400) }] })
  check('a deepest pool the recorder called frozen, shown or refused: frozen_pool', only([row({ pools: fz(true) })], 'frozen_pool') && only([refused({ premium_refused: 'pool_frozen', pools: fz(true) })], 'frozen_pool'))
  check('...not frozen, or another pool frozen: nothing', kinds([row({ pools: fz(false) }), row({ dex_pool: '0xp2', pools: fz(true) })]).length === 0)
  check('a premium refused as pools_disagree: pools_disagree', only([refused({ premium_refused: 'pools_disagree' })], 'pools_disagree'))
  const open = '2026-12-04T15:00:00Z', closed = '2026-12-05T15:00:00Z' // a Friday in session, a Saturday
  check('a premium shown in the regular session against a reference older than the open-session limit: reference_old', only([row({ observed_at: open, reference: { price_usd: 100, spread: 0.001, age_s: 1801 } })], 'reference_old'))
  check('...at the limit, outside the session, or refused: nothing', kinds([row({ observed_at: open, reference: { price_usd: 100, spread: 0.001, age_s: 1800 } }), row({ observed_at: closed, reference: { price_usd: 100, spread: 0.001, age_s: 90_000 } }), refused({ observed_at: open, reference: { price_usd: 100, age_s: 9000 } })]).length === 0)
  // New since the day before.
  const a = newAudit()
  for (const s of ['OLD', 'NEW1', 'NEW2']) a.add(refused({ symbol: s, token_address: '0x' + s.padEnd(40, '0').slice(0, 40).replace(/[^0-9a-f]/gi, 'a'), premium_refused: 'pools_disagree' }))
  a.add(row({ symbol: 'FRZ', pools: fz(true) }))
  const r = { ...a.result(), partial: false }
  check('the day\'s tokens of each episode kind, for the next day', JSON.stringify(episodesOf(r)) === JSON.stringify({ frozen_pool: ['FRZ'], pools_disagree: ['NEW1', 'NEW2', 'OLD'] }), JSON.stringify(episodesOf(r)))
  const prev = { pools_disagree: ['OLD'], frozen_pool: ['FRZ'] }
  check('tokens the day before did not have are new; one that goes on is not', JSON.stringify(newEpisodes(r, prev)) === JSON.stringify([{ kind: 'pools_disagree', tokens: ['NEW1', 'NEW2'] }]))
  const c = auditChecks({ chain: 'robinhood', name: 'Robinhood Chain', day: '2026-12-05', result: r, prev })
  check('the daily entry says the new ones first, and how many', /\(4 read, 1 with a premium, 2 new episode\(s\)\):\n- NEW pools disagree: NEW1, NEW2\.\n/.test(c[0].text), c[0].text)
  check('without the day before\'s tokens nothing is called new', !/- NEW /.test(auditChecks({ chain: 'robinhood', day: '2026-12-05', result: r })[0].text))
  const episodes = {}
  const read = async () => r
  await auditAll({ chains: [{ chain: 'robinhood', root: 'x' }, { chain: 'base', root: 'y' }], day: '2026-12-05', read, prev: { robinhood: prev }, episodes })
  check('auditAll hands each chain the day before\'s tokens and fills the day\'s', JSON.stringify(episodes.robinhood) === JSON.stringify(episodesOf(r)) && JSON.stringify(episodes.base) === JSON.stringify(episodesOf(r)))
  const kept = {}
  const out = await auditAll({ chains: [{ chain: 'robinhood', root: 'x' }], day: '2026-12-05', read: async () => ({ ...r, partial: true }), prev: { robinhood: prev }, episodes: kept })
  check('a day read only in part is not compared, and keeps the day before\'s tokens', !/- NEW /.test(out[0].text) && JSON.stringify(kept.robinhood) === JSON.stringify(prev))
}


console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
