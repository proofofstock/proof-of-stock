// apps/limit-refusals.test.mjs: the rate limit's refusals, counted for stp-health (owner, 09.12.2026). The counter on its
// own: per partner key, the free minute and passes, bounded, salted per UTC day, with no address and no key anywhere in
// what it writes. Then the site itself: a partner key refused past its minute, and the free minute refused, show in the
// file stp-health reads and, as totals with no name, in /api/status/limits.
//
// Run: node apps/limit-refusals.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createLimitLog, readLimitsFile, nameOf, HOURS_KEPT, PASSES_MAX, PARTNERS_MAX, DISTINCT_MAX, OTHER } from './limit-refusals.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { newKey, writeKeysFile } from './partner-keys.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-limits-'))
const T0 = Date.parse('2026-12-09T14:00:10Z')
const KEY = { id: '1a2b3c4d', name: 'Acme agents', units_per_minute: 100 }
const RAW_KEY = 'pos_pk_1a2b3c4d_' + 'A'.repeat(43)

console.log('a partner key')
{
  let t = T0
  const l = createLimitLog({ now: () => t, salt: () => Buffer.alloc(16, 1) })
  for (let i = 0; i < 9; i++) l.partnerServed(KEY, 10) // 90 units in one minute: 90% of 100
  l.partnerRefused(KEY, 15)
  t += 60e3
  l.partnerServed(KEY, 10) // the next minute: 10 units
  t += 60e3
  const s = l.snapshot(), p = s.hours[0].partners[KEY.id]
  check('calls, units, refusals and units refused are counted per key', p.calls === 10 && p.units === 100 && p.refused === 1 && p.refused_units === 15, JSON.stringify(p))
  check('the peak is the most units of one minute, with the key\'s limit beside it', p.peak_units_min === 90 && p.limit === 100, JSON.stringify(p))
  check('a minute at 80% or more of the limit is a near minute; one below is not', p.near_minutes === 1, JSON.stringify(p))
  check('the key is named by its id and the owner\'s name, never the key', p.name === 'Acme agents' && !JSON.stringify(s).includes('pos_pk_'))
  check('a name that carries a key has it cut out', nameOf('mine ' + RAW_KEY) === 'mine [key]')
}
console.log('the free minute')
{
  let t = T0
  const salts = [Buffer.alloc(16, 7), Buffer.alloc(16, 9)]
  let drawn = 0
  const file = path.join(tmp, 'free', 'limits.json')
  const l = createLimitLog({ file, now: () => t, salt: () => salts[drawn++] })
  const IP_A = '203.0.113.7', IP_B = '2001:db8:1234:5600::/56'
  l.freeRefused(IP_A, 3, 60); l.freeRefused(IP_A, 1, 60); l.freeRefused(IP_B, 10, 60)
  const s = l.snapshot()
  check('refusals and units asked, with the limit', s.hours[0].free.refused === 3 && s.hours[0].free.units === 14 && s.hours[0].free.limit === 60, JSON.stringify(s.hours[0].free))
  check('distinct callers refused that day: two, not three', s.days['2026-12-09'].free_distinct === 2, JSON.stringify(s.days))
  check('one salt a day, drawn when first needed', drawn === 1)
  t += 86400e3
  l.freeRefused(IP_A, 1, 60)
  check('a new UTC day draws a new salt', drawn === 2)
  l.flush()
  const raw = fs.readFileSync(file, 'utf8')
  check('the file holds no address, in any form', !raw.includes('203.0.113') && !raw.includes('2001:db8') && !/\b[0-9a-f]{16}\b/.test(raw), raw.slice(0, 300))
  check('the file reads back the same counts', readLimitsFile(file).days['2026-12-10'].free_distinct === 1)
  // A restart keeps the counts: the hour's and, as "at most", the day's distinct callers.
  const l2 = createLimitLog({ file, now: () => t, salt: () => Buffer.alloc(16, 3) })
  l2.freeRefused(IP_B, 1, 60)
  const s2 = l2.snapshot()
  check('after a restart the hour goes on from the file', s2.hours.find((h) => h.hour === '2026-12-10T14').free.refused === 2)
  check('...and the day\'s distinct count adds to what was counted before', s2.days['2026-12-10'].free_distinct === 2)
}
console.log('passes')
{
  const l = createLimitLog({ now: () => T0, salt: () => Buffer.alloc(16, 5) })
  l.passRefused('198.51.100.9', 5, 600); l.passRefused('198.51.100.9', 5, 600)
  const passes = l.snapshot().hours[0].passes, ids = Object.keys(passes)
  check('a pass is named by 8 hex of its salted hash, never the address', ids.length === 1 && /^[0-9a-f]{8}$/.test(ids[0]) && passes[ids[0]].refused === 2 && passes[ids[0]].limit === 600, JSON.stringify(passes))
  check('...and no address is in it', !JSON.stringify(l.snapshot()).includes('198.51.100'))
}
console.log('bounded memory')
{
  let t = T0
  const l = createLimitLog({ now: () => t, salt: () => Buffer.alloc(16, 2) })
  for (let h = 0; h < HOURS_KEPT + 10; h++) { l.freeRefused('a', 1, 60); t += 3600e3 }
  check(`at most ${HOURS_KEPT} hours are kept`, l.sizes().hours === HOURS_KEPT, JSON.stringify(l.sizes()))
  for (let i = 0; i < PASSES_MAX + 50; i++) l.passRefused('10.0.' + (i >> 8) + '.' + (i & 255), 1, 600)
  const passes = l.snapshot().hours.at(-1).passes
  check(`at most ${PASSES_MAX} passes an hour, the rest summed under ${OTHER}`, Object.keys(passes).length <= PASSES_MAX + 1 && passes[OTHER] && passes[OTHER].refused >= 50, String(Object.keys(passes).length))
  for (let i = 0; i < PARTNERS_MAX + 20; i++) l.partnerRefused({ id: i.toString(16).padStart(8, '0'), name: 'k' + i, units_per_minute: 600 }, 1)
  const partners = l.snapshot().hours.at(-1).partners
  check(`at most ${PARTNERS_MAX} partners an hour, the rest under ${OTHER}`, Object.keys(partners).length === PARTNERS_MAX + 1 && partners[OTHER].refused === 20, String(Object.keys(partners).length))
  for (let i = 0; i < DISTINCT_MAX + 10; i++) l.freeRefused('c' + i, 1, 60)
  const day = l.snapshot().days[new Date(t).toISOString().slice(0, 10)]
  check(`the day's set of callers stops at ${DISTINCT_MAX} and says so`, day.free_distinct === DISTINCT_MAX && l.sizes().distinct <= DISTINCT_MAX + l.sizes().days && day.distinct_capped === true, JSON.stringify([l.sizes(), day]))
}
console.log('a file that is not ours to trust')
{
  const f = path.join(tmp, 'odd.json')
  fs.writeFileSync(f, JSON.stringify({ hours: [{ hour: 'x' }, { hour: '2026-12-09T14', partners: { 'not-an-id': { refused: 9 }, '1a2b3c4d': { name: 'ok', refused: -3, calls: 2.5 } }, free: { refused: 'many' } }], days: { bad: 1 } }))
  const s = readLimitsFile(f)
  check('a malformed hour, id or count is dropped, never trusted', s.hours.length === 1 && Object.keys(s.hours[0].partners).join() === '1a2b3c4d' && s.hours[0].partners['1a2b3c4d'].refused === 0 && s.hours[0].partners['1a2b3c4d'].calls === 0 && s.hours[0].free.refused === 0 && Object.keys(s.days).length === 0, JSON.stringify(s))
  check('a file that is not JSON reads as null', (() => { fs.writeFileSync(f, '{'); return readLimitsFile(f) === null })())
}

console.log('the site itself')
{
  const fx = (f) => JSON.parse(fs.readFileSync(new URL('../tests/fixtures/issuers/' + f, import.meta.url), 'utf8'))
  const CB = fx('coinbase-tokenized-stocks.json'), RHA = fx('robinhood-assets.json'), RHP = fx('robinhood-prices.json')
  const ok = (body) => ({ ok: true, status: 200, json: async () => structuredClone(body) })
  const fetchImpl = async (url) => {
    const u = String(url)
    if (u.startsWith(COINBASE_URL)) return ok(CB)
    if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok(RHP)
    if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok(RHA)
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const keysDir = path.join(tmp, 'keys'), file = path.join(tmp, 'site', 'limits.json')
  const { key, record } = newKey({ name: 'Acme agents', unitsPerMinute: 5 })
  writeKeysFile(keysDir, { keys: [record] })
  const logs = []
  const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots: { base: path.join(tmp, 'b'), robinhood: path.join(tmp, 'r') }, fetchImpl, now: () => Date.now(), log: (m) => logs.push(String(m)), analytics: { enabled: false },
    signals: { keysDir, dir: null }, limits: { file } })
  const { port } = await app.start(0, '127.0.0.1')
  const at = (p) => `http://127.0.0.1:${port}/stocks${p}`
  const LISTED = CB.tokens[0].contract_address.toLowerCase()
  const q = `/api/verify?chain=base&address=${LISTED}`
  const codes = []
  for (let i = 0; i < 7; i++) codes.push((await fetch(at(q), { headers: { 'x-pos-key': key, 'x-real-ip': '198.51.100.1' } })).status)
  check('the key is served to its 5 units a minute, then refused', codes.slice(0, 5).every((c) => c === 200) && codes.slice(5).every((c) => c === 429), codes.join())
  const wrong = await fetch(at(q), { headers: { 'x-pos-key': 'pos_pk_00000000_' + 'B'.repeat(43), 'x-real-ip': '198.51.100.1' } })
  const free = []
  for (let i = 0; i < 62; i++) free.push((await fetch(at(q), { headers: { 'x-real-ip': '203.0.113.50' } })).status)
  check('the free minute refuses past 60 units', free.filter((c) => c === 429).length === 2, free.slice(-3).join())
  const totals = await (await fetch(at('/api/status/limits'), { headers: { 'x-real-ip': '203.0.113.51' } })).json()
  check('/api/status/limits gives totals by class this hour', totals.partner_refused === 2 && totals.free_refused === 2 && totals.pass_refused === 0, JSON.stringify(totals))
  check('...with no partner name, id or key in it', !/Acme|pos_pk_|[0-9a-f]{8}"/.test(JSON.stringify(totals)) && !JSON.stringify(totals).includes(record.id), JSON.stringify(totals))
  await app.stop()
  const s = readLimitsFile(file)
  const p = s && s.hours.at(-1).partners[record.id]
  check('the file stp-health reads names the key by id and name, with its refusals and calls', p && p.refused === 2 && p.calls === 5 && p.name === 'Acme agents' && p.limit === 5 && p.peak_units_min === 5, JSON.stringify(p))
  check('a wrong key is a 401, never counted as a limit', wrong.status === 401 && Object.keys(s.hours.at(-1).partners).length === 1)
  check('the free minute\'s refusals are in it, with one distinct caller', s.hours.at(-1).free.refused === 2 && Object.values(s.days)[0].free_distinct === 1, JSON.stringify([s.hours.at(-1).free, s.days]))
  const raw = fs.readFileSync(file, 'utf8')
  check('no address and no key in the file or the journal', !raw.includes('203.0.113') && !raw.includes('198.51.100') && !raw.includes(key) && !logs.some((m) => m.includes(key)), raw.slice(0, 300))
}

console.log('the new rules\' hits: counts per rule, never a caller')
{
  const t = Date.parse('2026-12-22T10:00:00Z')
  const lg = createLimitLog({ now: () => t, log: () => {}, file: null })
  lg.ruleHit('node_share', false); lg.ruleHit('node_share', false); lg.ruleHit('scan_daily', true); lg.ruleHit('no_such_rule', true); lg.ruleHit('scan_reserve', '203.0.113.9')
  const h = lg.snapshot().hours.at(-1)
  check('shadow counts would, enforce counts refused; an unknown rule is dropped; only true is a refusal', JSON.stringify(h.rules) === '{"node_share":{"would":2,"refused":0},"scan_reserve":{"would":1,"refused":0},"scan_daily":{"would":0,"refused":1}}', JSON.stringify(h.rules))
  check('...and nothing of a caller is in the state', !JSON.stringify(lg.snapshot()).includes('203.0.113'))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failures.length) console.log(failures.join('\n'))
process.exit(failed ? 1 : 0)
