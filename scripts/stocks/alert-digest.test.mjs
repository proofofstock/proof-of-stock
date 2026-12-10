// scripts/stocks/alert-digest.test.mjs: what is told once a day stays out of the instant alerts, what is urgent stays
// in them, a flap is counted and not described, a long condition is described once, the daily message fits Telegram,
// holds back what does not fit instead of dropping it, and empties only what it showed.
//
// Run: node scripts/stocks/alert-digest.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { digestKind, foldDigest, addPools, digestMessage, emptyDigest, normalDigest, readDigest, writeDigest, seedFromAlertState, runDigest, DIGEST_MIN_MS, DIGEST_FORGET_MS, DIGEST_POOL_LINES, TELEGRAM_MAX_CHARS } from './alert-digest.mjs'
import { evaluate } from './health-check.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const T0 = Date.parse('2026-12-05T04:00:00Z')
const MIN = 60e3
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-digest-'))

console.log('which checks wait for the daily message')
{
  check('a lone pool, sources disagreeing, DexScreener, slow runs and publishing lag wait for the day', ['lone-pool:robinhood', 'disagree:base', 'dexscreener:base', 'slow:base', 'stale:npm-guard', 'stale:mcp-registry', 'stale:release'].every((k) => digestKind(k) === 'state'))
  check('a format change is a one-off event of the day', digestKind('shape:base:coinbase:2026-12-05T04:00:00Z') === 'event')
  check('only the exact keys: a new key that merely starts like one is told at once', ['stale:something-new', 'slow:base:extra', 'lone-pool:solana', 'stale-since', 'rpc:lone-pool:base', 'shape:solana:x', '', undefined].every((k) => digestKind(k) === null))
  // Every key evaluate() gives when everything it watches is wrong: the ones that wait for the day are exactly these.
  const fresh = { registry_age_s: 99999, registry_error: 'x', newest_reading_age_s: 99999, impostors_age_s: 99999, factory_check: { state: 'unavailable' }, held_conflicts: 1, held_awaiting_since: '2026-12-05T00:00:00Z' }
  const run = { finished_at: '2026-12-05T03:59:00Z', tokens_considered: 100, pair_read_errors: 50, onchain: { error: 'x' }, refused: { sources_disagree: 50, pools_disagree: 1 }, lone_pools: [], pool_life: { error: 'x' }, duration_s: 90, budget_s: 100, shape_changes: { 'coinbase:x': ['new field'] } }
  const keys = evaluate({ status: { base: { ...fresh, b20: { reader: 'on' } }, robinhood: fresh }, runs: { base: run, robinhood: run }, prevRuns: { base: run, robinhood: run }, mirrors: {}, now: T0 }).map((c) => c.key)
  const waiting = keys.filter((k) => digestKind(k)).map((k) => k.replace(/:\d{4}-.*$/, '')).sort()
  const expected = ['dexscreener:base', 'dexscreener:robinhood', 'disagree:base', 'disagree:robinhood', 'lone-pool:base', 'lone-pool:robinhood', 'shape:base:coinbase:x', 'shape:robinhood:coinbase:x', 'slow:base', 'slow:robinhood']
  check('of every key the checks give, exactly the informational ones wait for the day', JSON.stringify(waiting) === JSON.stringify(expected), waiting.join())
  check('...and the site, the lists, the readings, the recorder, the chain and the B20 reader are told at once', ['site:down', 'b20:base:blind', 'registry:base', 'readings:base', 'run:base', 'rpc:base', 'factory-check:base', 'list-conflict:base', 'impostors:base', 'pool-life:base'].every((k) => keys.includes(k) && digestKind(k) === null), keys.join())
  check('payments, backups, disks, anchors, restarts, the canary and the digest itself are told at once', ['x402:gas', 'x402:late:0xab', 'x402:paused', 'backup:pos', 'disk:/var/lib/pos', 'anchor:daily', 'restarts:stp-web.service', 'canary:failed', 'canary:runs', 'payments:unreadable', 'token-streams:base', 'mirror-stale:base', 'pools:state', 'digest:state'].every((k) => digestKind(k) === null))
}

console.log('folding a run into the digest')
{
  const r = foldDigest(emptyDigest(), [{ key: 'site:down', bad: true, text: 'down' }, { key: 'lone-pool:robinhood', bad: true, text: 'AAPL apart' }], T0)
  check('an urgent check is passed on to be told at once, a digest one is not', r.instant.length === 1 && r.instant[0].key === 'site:down')
  check('a digest check that turns bad opens, from this run', r.digest.open['lone-pool:robinhood'] && r.digest.open['lone-pool:robinhood'].since === T0)
  const again = foldDigest(r.digest, [{ key: 'lone-pool:robinhood', bad: true, text: 'AAPL and TSLA apart' }], T0 + 15 * MIN).digest
  check('...while it lasts, it keeps when it started and says what is true now', again.open['lone-pool:robinhood'].since === T0 && again.open['lone-pool:robinhood'].text === 'AAPL and TSLA apart')
  const flap = foldDigest(r.digest, [{ key: 'lone-pool:robinhood', bad: false, text: 'agrees again' }], T0 + 15 * MIN).digest
  check('a condition that clears within the hour is a flap: counted, not described', !flap.open['lone-pool:robinhood'] && flap.closed.length === 0 && flap.flaps['lone-pool:robinhood'] === 1)
  const long = foldDigest(r.digest, [{ key: 'lone-pool:robinhood', bad: false, text: 'agrees again' }], T0 + DIGEST_MIN_MS).digest
  check('one that lasted the hour is described once, with when it started and ended', long.closed.length === 1 && long.closed[0].since === T0 && long.closed[0].until === T0 + DIGEST_MIN_MS && long.closed[0].text === 'AAPL apart' && long.flaps['lone-pool:robinhood'] === undefined)
  const quiet = foldDigest(emptyDigest(), [{ key: 'lone-pool:base', bad: false, text: 'agrees' }], T0).digest
  check('a check that was never bad adds nothing', JSON.stringify(quiet) === JSON.stringify(emptyDigest()))
  const absent = foldDigest(r.digest, [], T0 + 5 * 3600e3).digest
  check('a check not evaluated this run changes nothing', absent.open['lone-pool:robinhood'] && absent.open['lone-pool:robinhood'].since === T0)
  const gone = foldDigest(r.digest, [], T0 + DIGEST_FORGET_MS + MIN).digest
  check('a check not evaluated for two days (a key renamed or retired) is closed, not open for ever', !gone.open['lone-pool:robinhood'] && gone.closed.length === 1 && /no longer checked/.test(gone.closed[0].text))
  const ev = { key: 'shape:base:coinbase:x', bad: true, text: 'new field' }
  const e2 = foldDigest(foldDigest(emptyDigest(), [ev], T0).digest, [ev], T0 + 15 * MIN).digest
  check('a format change is kept once, however many runs report the same one', e2.events.length === 1 && e2.events[0].at === T0)
}

console.log('a key already red when the digest began')
{
  const state = { 'lone-pool:robinhood': { at: T0 - 3 * 86400e3, resolved: false }, 'lone-pool:base': { at: T0 - 86400e3, resolved: true }, 'site:down': { at: T0, resolved: false } }
  const d = seedFromAlertState(emptyDigest(), state, T0)
  check('an unresolved digest-kind key is opened from when it was last told', Object.keys(d.open).join() === 'lone-pool:robinhood' && d.open['lone-pool:robinhood'].since === T0 - 3 * 86400e3)
  const cleared = foldDigest(d, [{ key: 'lone-pool:robinhood', bad: false, text: 'ok' }], T0 + 10 * MIN).digest
  check('...so clearing soon after the deploy is described, not taken for a flap', cleared.closed.length === 1 && !cleared.flaps['lone-pool:robinhood'])
}

console.log('pool events')
{
  const d = addPools(emptyDigest(), 'Proof of Stock: pools changed (a depth fact, not a verdict):\nBase INTCc: lost half\nBase HOODc: drained')
  check('the lines of a pool message are kept, without its title', d.pools.length === 2 && d.pools[0] === 'Base INTCc: lost half')
  const more = addPools(d, 'title\nRobinhood Chain TTEQ: lost half\n...and 4 more (/api/history/pools?chain=base).')
  check('...and the count of the lines a message left out is added up', more.pools.length === 3 && more.poolsMore === 4)
  let full = emptyDigest()
  for (let i = 0; i < DIGEST_POOL_LINES + 5; i++) full = addPools(full, 'title\nline ' + i)
  check('past the cap the lines are counted, not kept', full.pools.length === DIGEST_POOL_LINES && full.poolsMore === 5)
}

console.log('the daily message')
{
  check('an empty digest adds nothing', digestMessage(emptyDigest(), T0).text === '')
  let d = foldDigest(emptyDigest(), [{ key: 'lone-pool:robinhood', bad: true, text: 'AAPL apart' }, { key: 'dexscreener:base', bad: true, text: 'DexScreener failing' }], T0).digest
  d = foldDigest(d, [{ key: 'dexscreener:base', bad: false, text: 'ok' }], T0 + 2 * 3600e3).digest
  d = foldDigest(d, [{ key: 'slow:base', bad: true, text: 'slow' }], T0).digest
  d = foldDigest(d, [{ key: 'slow:base', bad: false, text: 'ok' }], T0 + 5 * MIN).digest
  d = foldDigest(d, [{ key: 'shape:robinhood:assets:x', bad: true, text: 'Robinhood Chain: the format of assets changed' }], T0).digest
  d = addPools(d, 'title\nBase WDCc: drained')
  const m = digestMessage(d, T0 + 3 * 3600e3)
  check('what came and went is said, with its start and end', /Came and went:\n🟢 12-05 04:00 to 12-05 06:00 UTC: DexScreener failing/.test(m.text), m.text)
  check('format changes and pool lines are in it', /Format changes:\n🟢 12-05 04:00 UTC: Robinhood Chain: the format of assets changed/.test(m.text) && /Pools changed \(depth facts, not verdicts\):\n🟢 Base WDCc: drained/.test(m.text), m.text)
  check('a flap is only counted', /Short flaps \(under an hour, not described\): slow:base 1x\./.test(m.text), m.text)
  check('what is still open is said last, with since when', /Still open:\n🟢 since 12-05 04:00 UTC \(3 h\): AAPL apart$/.test(m.text), m.text)
  check('once delivered, what it showed is dropped and what is still open stays', Object.keys(m.rest.open).join() === 'lone-pool:robinhood' && m.rest.closed.length === 0 && Object.keys(m.rest.flaps).length === 0 && m.rest.events.length === 0 && m.rest.pools.length === 0 && m.rest.poolsMore === 0 && !/held back/.test(m.text))
  let big = emptyDigest()
  for (let i = 0; i < 60; i++) big = addPools(big, 'title\nBase TOKEN' + i + ': ' + 'y'.repeat(100))
  for (let i = 0; i < 40; i++) big.closed.push({ key: 'slow:base', since: T0, until: T0 + 3600e3, text: 'closed ' + i + ' ' + 'z'.repeat(80) })
  const cut = digestMessage(big, T0, 2000)
  check('a long digest stays under its budget', cut.text.length <= 2000, String(cut.text.length))
  check('...shows the first items, in order', /^Came and went:\n🟢 12-05 04:00 to 12-05 05:00 UTC: closed 0 /.test(cut.text), cut.text.slice(0, 80))
  const shown = (cut.text.match(/closed \d+ /g) || []).length
  check('...and holds back the rest for the next message instead of dropping it, saying how many', cut.rest.closed.length === 40 - shown && cut.rest.closed[0].text.startsWith('closed ' + shown + ' ') && cut.rest.pools.length === DIGEST_POOL_LINES && cut.rest.poolsMore === 30 && /more item\(s\) held back/.test(cut.text), `${shown} ${cut.rest.closed.length} ${cut.rest.pools.length} ${cut.rest.poolsMore}`)
  const one = { ...emptyDigest(), events: [{ key: 'shape:base:x', at: T0, text: 'q'.repeat(5000) }] }
  check('one very long line is clipped, never holding everything behind it', /\.\.\.$/m.test(digestMessage(one, T0, 3000).text) && digestMessage(one, T0, 3000).rest.events.length === 0)
}

console.log('the file')
{
  const f = path.join(tmp, 'digest.json')
  const r0 = readDigest(f)
  check('a missing file is an empty digest, missing and no error', JSON.stringify(r0.digest) === JSON.stringify(emptyDigest()) && r0.missing === true && r0.error === null)
  const d = foldDigest(emptyDigest(), [{ key: 'lone-pool:base', bad: true, text: 'x' }], T0).digest
  check('a written digest reads back the same', writeDigest(f, d) && JSON.stringify(readDigest(f).digest) === JSON.stringify(d))
  fs.writeFileSync(f, '{not json')
  const bad = readDigest(f)
  check('an unreadable file is an empty digest and an error, never a throw', JSON.stringify(bad.digest) === JSON.stringify(emptyDigest()) && bad.error === 'not JSON' && bad.missing === false)
  const odd = normalDigest({ open: { a: { since: 'x', text: 1 }, b: { since: T0, text: 't' } }, closed: [{}], flaps: { a: -1, b: 2 }, events: [null], pools: [1, 'p'], poolsMore: 'x' })
  check('malformed entries are dropped, not trusted', Object.keys(odd.open).join() === 'b' && odd.closed.length === 0 && JSON.stringify(odd.flaps) === '{"b":2}' && odd.events.length === 0 && odd.pools.join() === 'p' && odd.poolsMore === 0)
  check('a directory that cannot be written is a false, never a throw', writeDigest(path.join(tmp, 'no', 'such', 'dir', 'd.json'), d) === false)
}

console.log('one run of stp-health')
{
  const file = path.join(tmp, 'run.json')
  const told = []
  const tell = async (ch) => { told.push(ch); return ch.bad ? 'sent' : 'none' }
  const checks = [{ key: 'site:down', bad: true, text: 'down' }, { key: 'lone-pool:robinhood', bad: true, text: 'AAPL apart' }]
  let onDiskWhenOk = null
  const tellPools = async (send) => { const r = await send('title\nBase WDCc: drained'); onDiskWhenOk = readDigest(file).digest.pools.slice(); return { told: 1, checks: [{ key: 'pools:base:read', bad: false, text: 'ok' }] } }
  const r1 = await runDigest({ file, checks, now: T0, tell, tellPools })
  check('the urgent check is told at once and the digest one is not', told.some((c) => c.key === 'site:down') && !told.some((c) => c.key === 'lone-pool:robinhood'))
  check('pool lines are on disk before the pool cursor is told it may move', JSON.stringify(onDiskWhenOk) === '["Base WDCc: drained"]')
  check('the digest is written at the end of the run, and its own check is green', readDigest(file).digest.open['lone-pool:robinhood'] && r1.sent.find(([k]) => k === 'digest:state') && told.find((c) => c.key === 'digest:state').bad === false)
  const msgs = []
  await runDigest({ file, checks: [], now: T0 + 2 * 3600e3, tell, due: () => true, heartbeat: () => 'daily check: all 3 checks green.', send: async (t) => { msgs.push(t); return { ok: false } } })
  check('a refused daily message keeps the whole digest for tomorrow', msgs.length === 1 && readDigest(file).digest.pools.length === 1 && readDigest(file).digest.open['lone-pool:robinhood'])
  check('the daily message is the heartbeat with the digest under it', /^🟢 Proof of Stock: daily check: all 3 checks green\.\n\nPools changed/.test(msgs[0]) && /Still open:/.test(msgs[0]), msgs[0])
  await runDigest({ file, checks: [], now: T0 + 3 * 3600e3, tell, due: () => true, heartbeat: () => 'x', send: async (t) => { msgs.push(t); return { ok: true } } })
  check('a delivered one empties what it showed and keeps what is open', readDigest(file).digest.pools.length === 0 && readDigest(file).digest.open['lone-pool:robinhood'])
  const huge = 'h'.repeat(1500)
  const many = { ...emptyDigest(), pools: Array.from({ length: 30 }, (_, i) => 'Base T' + i + ': ' + 'p'.repeat(150)) }
  writeDigest(file, many)
  let long = ''
  await runDigest({ file, checks: [], now: T0, tell, due: () => true, heartbeat: () => huge, send: async (t) => { long = t; return { ok: true } } })
  check('the whole message, heartbeat included, fits Telegram', long.length <= TELEGRAM_MAX_CHARS && long.startsWith('🟢 Proof of Stock: ' + huge), String(long.length))
  check('...and what did not fit waits for the next one', readDigest(file).digest.pools.length > 0)
  let graded = ''
  await runDigest({ file, checks: [{ key: 'impostors:robinhood', bad: true, text: 'old' }, { key: 'site:down', bad: true, text: 'down' }], now: T0, tell, due: () => true, heartbeat: () => 'red', send: async (t) => { graded = t; return { ok: true } } })
  check('the daily message takes the emoji of the worst red check told at once (owner, 10.12)', graded.startsWith('🔴 Proof of Stock: red'), graded.slice(0, 40))
  const pfile = path.join(tmp, 'ro', 'd.json')
  let cursorBack = null
  const told2 = []
  await runDigest({ file: pfile, checks: [], now: T0, tell: async (ch) => { told2.push(ch); return 'x' }, tellPools: async (send) => { cursorBack = (await send('title\nBase X: drained')).ok === false; return { told: 0, checks: [] } } })
  check('a digest that cannot be written refuses the pool lines, so their cursor goes back', cursorBack === true)
  check('...and is an alert at once', told2.find((c) => c.key === 'digest:state').bad === true)
  fs.writeFileSync(file, '{broken')
  const told3 = []
  await runDigest({ file, checks: [], now: T0, tell: async (ch) => { told3.push(ch); return 'x' } })
  check('a digest that cannot be read is an alert at once too', told3.find((c) => c.key === 'digest:state').bad === true && /cannot be read/.test(told3.find((c) => c.key === 'digest:state').text))
  const sfile = path.join(tmp, 'seed.json')
  await runDigest({ file: sfile, checks: [], now: T0, tell, alertState: { 'lone-pool:base': { at: T0 - 86400e3, resolved: false } } })
  await runDigest({ file: sfile, checks: [], now: T0 + MIN, tell, alertState: { 'lone-pool:base': { at: T0 - 86400e3, resolved: false }, 'slow:base': { at: T0, resolved: false } } })
  check('the alert state seeds only a digest that does not exist yet', Object.keys(readDigest(sfile).digest.open).join() === 'lone-pool:base')
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
