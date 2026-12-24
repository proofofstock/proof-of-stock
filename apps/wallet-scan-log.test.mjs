// apps/wallet-scan-log.test.mjs: how the wallet scan is used, counted for /stats (owner, 21.12; apps/wallet-scan-log.mjs).
// Checked here, on a clock the test moves and with the timer driven by hand (flush, tick):
//   - per UTC day: scans by source, chain and outcome, our own wallets apart, and the distinct wallets as a count only,
//     two wallets that share their last four characters counted as two;
//   - a row is the last four hex characters, the source, the chain(s) and `own`: never more of the address, never the
//     outcome; no file holds five hex characters of a scanned address in a row, nor the day's salt or a hash;
//   - a scan never touches the disk: the timer writes, in one write however many scans came (outside review of #697);
//   - a restart counts again and says "at most"; a capped set says "at least";
//   - day 360 is kept, day 361 is gone, whatever its suffix (a .tmp a crash left) or, undated, by its mtime: at start,
//     on the hourly tick with no scan and no visit, after a new day's first scan, and when /stats reads;
//   - a scan on one of our own partner keys (the MCP watch's probe, STP_STATS_OWN_KEYS) is own, whatever the wallet;
//     the same wallet without that key is anyone's;
//   - a day keeps its newest rows; /stats (scansCard) shows the counts and `…2b07`, never more; no log line carries an
//     address.
//
// Run: node apps/wallet-scan-log.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createScanLog, ownKeysOf, tailOf, outcomeOf, cutoffOf, normalDay, SCANS_KEEP_DAYS, TAIL_CHARS, PRUNE_MS, WRITE_DEADLINE_MS } from './wallet-scan-log.mjs'
import { scansCard, statsPage } from './stocks-stats.mjs'

let passed = 0, failed = 0
function check (label, cond, detail = '') {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scanlog-'))
const A = '0x436f' + 'ab'.repeat(16) + '2b07'
const A2 = '0x' + '77'.repeat(18) + '2b07' // another wallet, the same last four characters
const B = '0x' + 'cd'.repeat(18) + '9e1f'
const OWN = '0x' + '0e'.repeat(18) + '00a1'
const DAY = 864e5
let t = Date.parse('2026-12-21T10:00:00Z')
const logs = []
const look = { original: 1, lookalike: 1, unlisted: 0, unknown: 0 }
const clean = { original: 2, lookalike: 0, unlisted: 0, unknown: 0 }
const opts = (dir, more = {}) => ({ dir, now: () => t, log: (m) => logs.push(m), timers: false, ...more })
/** Every run of five or more hex characters of a scanned address, in any file under `d`. */
const leaks = (d, ws) => {
  const text = fs.readdirSync(d).map((n) => fs.readFileSync(path.join(d, n), 'utf8')).join('\n').toLowerCase()
  return ws.filter((w) => { const h = w.slice(2); for (let i = 0; i + 5 <= h.length; i++) if (text.includes(h.slice(i, i + 5))) return true; return false })
}

console.log('the kept form')
{
  check('a wallet becomes its last four hex characters, never more', tailOf(A) === '2b07' && tailOf(A.toUpperCase().replace('0X', '0x')) === '2b07' && TAIL_CHARS === 4 && tailOf('0x12') === null && tailOf('nope') === null)
  check('the outcome: a look-alike found, clean (also an empty wallet), else unknown', outcomeOf(look, 'lookalike') === 'lookalike' && outcomeOf(clean, 'clean') === 'clean' && outcomeOf({}, 'empty') === 'clean' && outcomeOf({ unlisted: 1 }, 'mixed') === 'unknown' && outcomeOf({}, 'incomplete') === 'unknown' && outcomeOf({}, 'unavailable') === 'unknown')
  const n = normalDay('2026-12-21', { scans: 2, rows: [{ tail: '2b07', source: 'site', chains: ['base'], wallet: A, outcome: 'clean', at: 'x' }, { tail: A.slice(-6), source: 'site', chains: [] }, { tail: 'beef', source: 'cli', chains: [] }] })
  check('a row read back keeps only tail, source, chains: a longer tail, another source, any other field dropped', n.rows.length === 1 && Object.keys(n.rows[0]).sort().join() === 'chains,source,tail' && !JSON.stringify(n).includes(A.slice(2)))
}

console.log('counted per day, written by the timer')
const dir = path.join(tmp, 'scans')
{
  const sl = createScanLog(opts(dir, { own: [OWN] }))
  const file = path.join(dir, 'scans-2026-12-21.json')
  sl.record({ wallet: A, chains: ['base'], source: 'site', sum: look, verdict: 'lookalike' })
  for (let i = 0; i < 200; i++) sl.record({ wallet: B, chains: ['robinhood'], source: 'api', sum: {}, verdict: 'unavailable' })
  check('a scan never touches the disk: two hundred unavailable scans, no file yet', !fs.existsSync(file) && fs.readdirSync(dir).length === 0)
  await sl.flush()
  const j0 = JSON.parse(fs.readFileSync(file, 'utf8'))
  check('...the timer writes them in one go', j0.scans === 201 && j0.by_outcome.unknown === 200 && fs.readdirSync(dir).join() === 'scans-2026-12-21.json')
  fs.rmSync(file)
  const sl2 = createScanLog(opts(dir, { own: [OWN] }))
  sl2.record({ wallet: A, chains: ['base'], source: 'site', sum: look, verdict: 'lookalike' })
  t += 60e3; sl2.record({ wallet: A, chains: ['base', 'robinhood'], source: 'api', sum: clean, verdict: 'clean' })
  t += 60e3; sl2.record({ wallet: B, chains: ['robinhood'], source: 'mcp', sum: {}, verdict: 'incomplete' })
  t += 60e3; sl2.record({ wallet: OWN, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  t += 60e3; sl2.record({ wallet: A2, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  check('a source off the list, or an address off its form, is not counted', sl2.record({ wallet: A, chains: ['base'], source: 'cli', sum: clean }) === false && sl2.record({ wallet: '0x12', chains: ['base'], source: 'site', sum: clean }) === false)
  await sl2.flush()
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  check('the day: scans by source, by chain and by outcome', j.scans === 5 && j.by_source.site === 3 && j.by_source.api === 1 && j.by_source.mcp === 1 && j.by_chain.base === 4 && j.by_chain.robinhood === 2 && j.by_outcome.lookalike === 1 && j.by_outcome.clean === 3 && j.by_outcome.unknown === 1, JSON.stringify(j))
  check('distinct wallets a count only, our own wallet left out and counted as own', j.wallets === 3 && j.own === 1 && j.distinct_restarted === false)
  check('two wallets with the same last four characters count as two', j.rows.filter((r) => r.tail === '2b07').length === 3 && j.wallets === 3)
  check('a row is the last four characters, the source, the chains and own: no outcome, no time', j.rows.length === 5 && j.rows[0].tail === '2b07' && j.rows[2].tail === '9e1f' && j.rows[3].own === true && j.rows.every((r) => Object.keys(r).every((k) => ['tail', 'source', 'chains', 'own'].includes(k))))
  check('no file holds five hex characters of a scanned address in a row, our own included', leaks(dir, [A, A2, B, OWN]).length === 0, leaks(dir, [A, A2, B, OWN]).join())
  check('no salt and no hash is written: the file has no 16-hex or longer run', !/[0-9a-f]{16}/.test(fs.readFileSync(file, 'utf8')))
  if (process.platform !== 'win32') check('the directory is 0700 and the day file 0600', (fs.statSync(dir).mode & 0o777) === 0o700 && (fs.statSync(file).mode & 0o777) === 0o600)
  // A restart: a new salt, so the same wallet counts again, and the day says the count is "at most".
  const again = createScanLog(opts(dir, { own: [OWN] }))
  t += 60e3; again.record({ wallet: A, chains: ['base'], source: 'site', sum: look, verdict: 'lookalike' })
  await again.stop()
  const j2 = JSON.parse(fs.readFileSync(file, 'utf8'))
  check('after a restart the day carries on, and a stop writes what is left; its distinct count is "at most"', j2.scans === 6 && j2.wallets === 4 && j2.distinct_restarted === true)
  const html = scansCard(again.read({ days: 14, rows: 50 }))
  check('/stats: the counts, the chains per day, and each wallet as …tail, own marked', html.includes('Wallet scans') && html.includes('…2b07') && html.includes('…9e1f') && />own</.test(html) && html.includes('look-alike found 2') && /at most/.test(html) && />Robinhood</.test(html))
  check('...never more of an address, and no outcome beside a row', ![A, A2, B, OWN].some((w) => html.includes(w.slice(-5)) || html.includes(w.slice(2, 7))) && !/<td>(clean|lookalike|unknown)<\/td>/.test(html))
}

console.log('pruned at 360 days')
{
  const d2 = path.join(tmp, 'prune')
  fs.mkdirSync(d2)
  t = Date.parse('2026-12-21T10:00:00Z')
  const old = new Date(t - 360 * DAY).toISOString().slice(0, 10)
  const edge = new Date(t - 359 * DAY).toISOString().slice(0, 10)
  for (const d of [old, edge]) fs.writeFileSync(path.join(d2, `scans-${d}.json`), JSON.stringify({ scans: 1 }))
  fs.writeFileSync(path.join(d2, `scans-${old}.json.tmp`), '{}')
  const stale = path.join(d2, 'stray.txt'), fresh = path.join(d2, 'recent.txt')
  fs.writeFileSync(stale, 'x'); fs.writeFileSync(fresh, 'x')
  fs.utimesSync(stale, new Date(t - 361 * DAY), new Date(t - 361 * DAY))
  check('the cutoff keeps 360 whole days, today included', cutoffOf('2026-12-21') === edge && SCANS_KEEP_DAYS === 360)
  const sl = createScanLog(opts(d2))
  check('at start: day 361 is deleted, its .tmp too, and an undated file past its time by mtime; day 360 and a recent file stay', !fs.existsSync(path.join(d2, `scans-${old}.json`)) && !fs.existsSync(path.join(d2, `scans-${old}.json.tmp`)) && !fs.existsSync(stale) && fs.existsSync(path.join(d2, `scans-${edge}.json`)) && fs.existsSync(fresh))
  // No scan, no visit: the hourly tick alone deletes the day that has just passed its time.
  t += DAY
  await sl.tick()
  check('on the hourly tick, with no scan and no visit, the day now past 360 days goes', !fs.existsSync(path.join(d2, `scans-${edge}.json`)) && PRUNE_MS === 3600_000)
  // A tick within the hour does not read the directory again.
  const edge2 = new Date(t - 359 * DAY).toISOString().slice(0, 10)
  fs.writeFileSync(path.join(d2, `scans-${new Date(t - 360 * DAY).toISOString().slice(0, 10)}.json`), '{}')
  t += 60e3; await sl.tick()
  check('...once an hour, not every tick', fs.existsSync(path.join(d2, `scans-${new Date(t - 60e3 - 360 * DAY).toISOString().slice(0, 10)}.json`)) && edge2 < dayOfT(t))
  t += PRUNE_MS; await sl.tick()
  check('...and the next hour it goes', !fs.existsSync(path.join(d2, `scans-${new Date(t - PRUNE_MS - 60e3 - 360 * DAY).toISOString().slice(0, 10)}.json`)))
  // A new day's first scan: the next tick prunes at once, not an hour later.
  sl.record({ wallet: A, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  await sl.flush()
  const today = dayOfT(t)
  t += DAY
  const gone = new Date(t - 360 * DAY).toISOString().slice(0, 10)
  fs.writeFileSync(path.join(d2, `scans-${gone}.json`), '{}')
  sl.record({ wallet: A, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  await sl.tick()
  check('after a new day\'s first scan the next tick prunes, and both days are written', !fs.existsSync(path.join(d2, `scans-${gone}.json`)) && fs.existsSync(path.join(d2, `scans-${today}.json`)) && fs.existsSync(path.join(d2, `scans-${dayOfT(t)}.json`)))
  t += 361 * DAY
  const r = sl.read({ days: 14 })
  check('/stats past 360 days shows no old day, and deletes nothing itself', r.kept_days === 0 && r.rows.length === 0 && fs.readdirSync(d2).filter((n) => n.startsWith('scans-')).length > 0)
  await sl.tick()
  check('...the next tick does', fs.readdirSync(d2).filter((n) => n.startsWith('scans-')).length === 0)
}
function dayOfT (x) { return new Date(x).toISOString().slice(0, 10) }

console.log('a write that fails')
{
  const d4 = path.join(tmp, 'fail')
  t = Date.parse('2026-12-21T10:00:00Z')
  const flogs = []
  const sl = createScanLog({ dir: d4, now: () => t, log: (m) => flogs.push(m), timers: false })
  await sl.tick()
  // The temporary file's path taken by a directory: the write fails.
  fs.mkdirSync(path.join(d4, 'scans-2026-12-21.json.tmp'))
  sl.record({ wallet: A, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  await sl.tick(); await sl.tick()
  check('a failed write is said once, in fixed words, and counting goes on', flogs.length === 1 && !flogs.join().includes('2b07') && sl.on === true && sl.record({ wallet: B, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' }) === true, flogs.join(' | '))
  // The second scan failed too; then the blocker goes, and a tick with no new scan must still write both.
  await sl.tick()
  fs.rmSync(path.join(d4, 'scans-2026-12-21.json.tmp'), { recursive: true })
  await sl.tick()
  let j = {}
  try { j = JSON.parse(fs.readFileSync(path.join(d4, 'scans-2026-12-21.json'), 'utf8')) } catch (_) {}
  check('...the next tick writes what failed and what came since', j.scans === 2)
  // The prune keeps running whatever the writes do.
  fs.mkdirSync(path.join(d4, 'scans-2026-12-21.json.tmp'))
  sl.record({ wallet: A, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  t += 361 * DAY
  fs.writeFileSync(path.join(d4, `scans-${new Date(t - 360 * DAY).toISOString().slice(0, 10)}.json`), '{}')
  await sl.tick()
  check('...and a failing write never stops the hourly prune', !fs.existsSync(path.join(d4, 'scans-2026-12-21.json')) && !fs.existsSync(path.join(d4, `scans-${new Date(t - 360 * DAY).toISOString().slice(0, 10)}.json`)))
}

console.log('a restart\'s file is read back by the timer, never by a scan')
{
  const d5 = path.join(tmp, 'restart')
  t = Date.parse('2026-12-21T10:00:00Z')
  const a = createScanLog(opts(d5))
  a.record({ wallet: A, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  await a.stop()
  const b = createScanLog(opts(d5))
  const before = fs.readFileSync(path.join(d5, 'scans-2026-12-21.json'), 'utf8')
  b.record({ wallet: B, chains: ['base'], source: 'mcp', sum: clean, verdict: 'clean' })
  check('a scan before the first tick does not read or write the file', fs.readFileSync(path.join(d5, 'scans-2026-12-21.json'), 'utf8') === before)
  await b.tick()
  const j = JSON.parse(fs.readFileSync(path.join(d5, 'scans-2026-12-21.json'), 'utf8'))
  check('...the tick reads the file back and adds memory\'s counts under it', j.scans === 2 && j.by_source.site === 1 && j.by_source.mcp === 1 && j.rows.map((r) => r.tail).join() === '2b07,9e1f' && j.distinct_restarted === true)
}

console.log('a day file that cannot be read is never overwritten')
{
  const d6 = path.join(tmp, 'unreadable')
  t = Date.parse('2026-12-21T10:00:00Z')
  fs.mkdirSync(d6, { recursive: true })
  const file = path.join(d6, 'scans-2026-12-21.json')
  fs.writeFileSync(file, '{"scans": 7, "by_sou') // cut short by a crash of the disk, not by us
  const ulogs = []
  const sl = createScanLog({ dir: d6, now: () => t, log: (m) => ulogs.push(m), timers: false })
  sl.record({ wallet: A, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  await sl.tick(); await sl.tick()
  sl.record({ wallet: B, chains: ['base'], source: 'api', sum: clean, verdict: 'clean' })
  await sl.stop()
  check('only "no such file" is a fresh day: a file that cannot be read is left exactly as it was', fs.readFileSync(file, 'utf8') === '{"scans": 7, "by_sou')
  check('...said once, in fixed words, with no address', ulogs.length === 1 && /could not be read/.test(ulogs[0]) && !ulogs.join().includes('2b07') && !ulogs.join().includes('9e1f'), ulogs.join(' | '))
  check('...and the day is still counted in memory for /stats', sl.read({ days: 1 }).days[0].scans === 2)
  // A day with no file at all is a fresh day, written as usual.
  const d7 = path.join(tmp, 'fresh')
  const sl2 = createScanLog(opts(d7))
  sl2.record({ wallet: A, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  await sl2.tick()
  check('...while a day with no file is written as usual', JSON.parse(fs.readFileSync(path.join(d7, 'scans-2026-12-21.json'), 'utf8')).scans === 1)
}

console.log('a stalled write holds nothing')
{
  const d8 = path.join(tmp, 'stall')
  t = Date.parse('2026-12-21T10:00:00Z')
  let stall = true, aborted = false
  const io = {
    readFile: fs.promises.readFile,
    rename: fs.promises.rename,
    writeFile: (p, data, o) => stall
      ? new Promise((resolve, reject) => { o.signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) }) })
      : fs.promises.writeFile(p, data, o)
  }
  const slogs = []
  const t0 = t
  // A prune every 10 s here, so one falls due inside the write's 60 s deadline.
  const sl = createScanLog({ dir: d8, now: () => t, log: (m) => slogs.push(m), timers: false, io, pruneMs: 10e3 })
  await sl.tick()
  sl.record({ wallet: A, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  sl.tick() // the write stalls
  await new Promise((r) => setImmediate(r))
  const old = path.join(d8, 'scans-2025-01-01.json')
  fs.writeFileSync(old, '{}')
  t = t0 + 20e3
  const stalled = sl.tick() // within the deadline: the prune runs, the write is left to finish
  check('the prune runs on the tick while a write is stalled, never waiting for it', !fs.existsSync(old) && aborted === false)
  t = t0 + 61e3
  stall = false
  sl.record({ wallet: B, chains: ['base'], source: 'api', sum: clean, verdict: 'clean' })
  let h = null
  const r = await Promise.race([sl.tick().then(() => 'done'), new Promise((res) => { h = setTimeout(() => res('hung'), 2000) })])
  clearTimeout(h)
  if (r === 'done') await stalled
  let j = {}
  try { j = JSON.parse(fs.readFileSync(path.join(d8, 'scans-2026-12-21.json'), 'utf8')) } catch (_) {}
  check('...a write past its deadline is aborted, and the next tick writes it with what came since', r === 'done' && aborted === true && j.scans === 2 && WRITE_DEADLINE_MS === 60_000, JSON.stringify({ r, aborted, scans: j.scans }))
  check('...said once, in fixed words, with no address', slogs.filter((m) => /deadline/.test(m)).length === 1 && !slogs.join().includes('2b07'), slogs.join(' | '))
}

console.log('bounded, quiet, off')
{
  const d3 = path.join(tmp, 'cap')
  t = Date.parse('2026-12-21T10:00:00Z')
  const sl = createScanLog(opts(d3, { rowsPerDay: 2, distinctMax: 1 }))
  for (const w of [A, B, A, B]) sl.record({ wallet: w, chains: ['base'], source: 'site', sum: clean, verdict: 'clean' })
  sl.record({ wallet: OWN, chains: ['robinhood'], source: 'mcp', sum: clean, verdict: 'clean' })
  await sl.flush()
  const j = JSON.parse(fs.readFileSync(path.join(d3, 'scans-2026-12-21.json'), 'utf8'))
  check('a day keeps its newest rows, the oldest counted as dropped', j.scans === 5 && j.rows.length === 2 && j.rows_dropped === 3 && j.rows[0].tail === '9e1f' && j.rows[1].tail === '00a1', JSON.stringify(j.rows))
  check('the distinct set stops at its cap and says so; /stats calls it "at least"', j.wallets === 1 && j.distinct_capped === true && /at least/.test(scansCard(sl.read())))
  check('no log line in any of it', logs.length === 0, logs.join(' | '))
  check('no directory: nothing counted, nothing read, and the card says so', createScanLog({ dir: null }).record({ wallet: A, chains: ['base'], source: 'site', sum: clean }) === false && createScanLog({ dir: null }).read() === null && scansCard(null) === '' && /No data: [^<]*Wallet scans \(no scans counted on this server\)/.test(statsPage({ days: [], runs: {}, exam: null, now: Date.parse('2026-12-10T12:00:00Z'), version: 't', assets: { css: 'a', docsCss: 'b' } })))
}

console.log('our own probe, by its partner key')
{
  check('our keys from configuration: 8 hex ids, separated by commas, spaces or lines, # comments; anything else dropped', ownKeysOf('ab12cd34, 0011AAFF # the probe\nnot-a-key 123 pos_pk_ab12cd34_x').join() === 'ab12cd34,0011aaff' && ownKeysOf(undefined).length === 0)
  const d4 = path.join(tmp, 'probe')
  t = Date.parse('2026-12-21T10:00:00Z')
  const PROBE_ID = 'ab12cd34'
  const sl = createScanLog(opts(d4, { ownKeys: [PROBE_ID] }))
  sl.record({ wallet: A, chains: ['base'], source: 'mcp', sum: clean, verdict: 'clean', keyId: PROBE_ID })
  sl.record({ wallet: A, chains: ['base'], source: 'mcp', sum: clean, verdict: 'clean' })
  sl.record({ wallet: A, chains: ['base'], source: 'mcp', sum: clean, verdict: 'clean', keyId: '99999999' })
  await sl.flush()
  const j = JSON.parse(fs.readFileSync(path.join(d4, 'scans-2026-12-21.json'), 'utf8'))
  check('a scan by the probe with its key is own: counted under own, its row marked own', j.own === 1 && j.rows[0].own === true, JSON.stringify(j))
  check('an outsider scanning the same wallet without the key is not own, nor one on another partner key', !('own' in j.rows[1]) && !('own' in j.rows[2]) && j.scans === 3 && j.wallets === 1, JSON.stringify(j.rows))
  check('the wallet itself is not made ours by the probe: a later scan of it with no key is anyone\'s', (() => { sl.record({ wallet: A, chains: ['base'], source: 'api', sum: clean }); const r = sl.read(); return r && !('own' in r.rows[0]) && r.rows[0].source === 'api' })())
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
