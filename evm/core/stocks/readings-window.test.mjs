// evm/core/stocks/readings-window.test.mjs: the window's points say whether the deepest pool's price stood still since
// the token's previous reading with a price (peg audit, 05.12: a pool that does not trade keeps its price, and its
// "premium" moves only with the issuer's reference). Synthetic day files only.
//
// Run: node evm/core/stocks/readings-window.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadWindow, readingsOf, seriesPoints, createWindowCache, frozenSinceOf } from './readings-window.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20), C = '0x' + 'c3'.repeat(20), D = '0x' + 'd4'.repeat(20)
const NOW = Date.parse('2026-12-02T12:00:00Z')
const iso = (min) => new Date(NOW - min * 60e3).toISOString()
const row = (token, min, dex, pool = '0xp1', premium = 0.01) => ({ token_address: token, observed_at: iso(min), premium: dex == null ? null : premium, dex_price_usd: dex, dex_pool: dex == null ? null : pool })

console.log('a still pool, in time order')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readings-window-'))
  fs.mkdirSync(path.join(root, 'stock-peg'))
  // Written out of order on purpose: the flag follows time, not the file.
  const rows = [
    row(A, 60, 100), row(A, 30, 100.5), row(A, 45, 100), row(A, 15, 100.5), row(A, 10, null), row(A, 5, 100.5, '0xp2'), row(A, 1, 100.5, '0xp2'),
    { ...row(B, 20, 50), reference: { age_s: 1200 } }, { ...row(B, 2, 50), reference: { age_s: 'x' } },
    { ...row(B, 30, 50), reference: { age_s: 0 } }, { ...row(B, 25, 50), reference: { age_s: 'INF' } },
    row(C, 40, 70), row(C, 20, null), row(C, 3, 70),
    { ...row(D, 50, 10), reference: { halted: false } }, { ...row(D, 40, 10), reference: { halted: true } }, { ...row(D, 30, 10), reference: { halted: 'yes' } },
  ]
  // 1e999 is how a file can hold an age that JSON.parse reads as Infinity.
  fs.writeFileSync(path.join(root, 'stock-peg', 'stock-peg-2026-12-02.jsonl'), rows.map((r) => JSON.stringify(r).replace('"INF"', '1e999')).join('\n') + '\n')
  // The same checks on a whole read and on the five-minute cache: the cache decides `still` in its own code.
  for (const [by, read] of [['', () => loadWindow(root, NOW, 24)], [' (the five-minute cache)', async () => { const c = createWindowCache({ root, windowH: 24, now: () => NOW }); await c.refresh(); return c.get().window }]]) {
    const w = await read()
    const pa = w.byToken.get(A).points
    check('every point is [time, premium, still, reference age, frozen since, halted], oldest first' + by, pa.length === 7 && pa.every((p) => p.length === 6) && pa.every((p, i) => i === 0 || p[0] > pa[i - 1][0]), JSON.stringify(pa))
    check('the first reading has nothing to stand still against: null' + by, pa[0][2] === null)
    // The issuer's halt flag (halt_changed reads it): a row with none (Coinbase, or an older row) is null, never false.
    check('the sixth field is the issuer\'s halt flag: null where a row carries none' + by, pa.every((p) => p[5] === null) && w.byToken.get(D).points.map((p) => p[5]).join() === 'false,true,')
    check('the same pool at the same price as the reading before: still' + by, pa[1][2] === true)
    check('a price that moved: not still' + by, pa[2][2] === false && pa[3][2] === true)
    check('a reading with no DEX price: null, and the next one is judged against the last price seen' + by, pa[4][2] === null)
    check('the same price from another pool: not still' + by, pa[5][2] === false && pa[6][2] === true, JSON.stringify(pa.map((p) => p[2])))
    check('the latest full row carries its own flag' + by, w.byToken.get(A).latest.dex_still === true && w.byToken.get(B).latest.dex_still === true)
    const pb = w.byToken.get(B).points
    check("a point carries the reading's reference age, null when it is not a number" + by, [0, null, 1200, null].every((want, i) => pb.length === 4 && Object.is(pb[i][3], want)) && pa.every((p) => p[3] === null), String(pb.map((p) => p[3])))
    const rs = readingsOf(w.byToken.get(A), A)
    check('readings rebuilt from the window carry the flag, the latest row last' + by, rs.length === 7 && rs[1].dex_still === true && rs[2].dex_still === false && rs[4].dex_still === null && rs[6] === w.byToken.get(A).latest)
    const pc = w.byToken.get(C).points
    check('a reading with no DEX price between two at one price from one pool: the second is still' + by, pc.length === 3 && pc[1][2] === null && pc[2][2] === true, JSON.stringify(pc))
    check('the chart\'s points are unchanged in shape: [time, premium, session]', seriesPoints(w.byToken.get(A)).every((p) => p.length === 3 && typeof p[2] === 'string'))
  }
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('a refresh reads only what was appended, and answers what a whole read would (site speed, 08.12)')
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readings-window-inc-'))
  const dir = path.join(root, 'stock-peg')
  fs.mkdirSync(dir)
  let clock = Date.parse('2026-12-02T23:30:00Z')
  const H = 24
  const at = (ms) => new Date(ms).toISOString()
  const r = (token, ms, dex, pool = '0xp1', premium = 0.01) => JSON.stringify({ token_address: token, observed_at: at(ms), premium: dex == null ? null : premium, dex_price_usd: dex, dex_pool: dex == null ? null : pool, reference: { age_s: 60 } }) + '\n'
  const file = (d) => path.join(dir, `stock-peg-${d}.jsonl`)
  // Two days already written, the second one still open.
  fs.writeFileSync(file('2026-12-01'), r(A, clock - 30 * 3600e3, 100) + r(A, clock - 20 * 3600e3, 100) + r(B, clock - 22 * 3600e3, 50) + 'not json\n' + r(C, clock - 23.9 * 3600e3, 70))
  fs.writeFileSync(file('2026-12-02'), r(A, clock - 3600e3, 100) + r(B, clock - 1800e3, 51) + r(A, clock - 600e3, 100.5))
  // Count the bytes the cache reads: fs.promises.open is the only way it reads a plain file.
  let readBytes = 0
  const open = fs.promises.open
  fs.promises.open = async (...a) => { const fh = await open(...a); const read = fh.read.bind(fh); fh.read = async (...b) => { const x = await read(...b); readBytes += x.bytesRead; return x }; return fh }
  const cache = createWindowCache({ root, windowH: H, now: () => clock })
  const same = async (label) => {
    await cache.refresh()
    const got = cache.get(), want = await loadWindow(root, clock, H)
    const norm = (w) => JSON.stringify([...w.byToken].sort(([a], [b]) => a.localeCompare(b)).map(([k, e]) => [k, e.points, e.latest, e.latestAt]))
    check(label, !got.error && norm(got.window) === norm(want) && got.window.quarantined === want.quarantined && got.window.files === want.files && got.window.loaded_at === want.loaded_at, got.error || `${norm(got.window).slice(0, 200)} / ${norm(want).slice(0, 200)}`)
  }
  await same('the first refresh reads the window as a whole read does')
  const sizeAfterFirst = fs.statSync(file('2026-12-01')).size + fs.statSync(file('2026-12-02')).size
  check('...reading each file once', readBytes === sizeAfterFirst, `${readBytes} of ${sizeAfterFirst}`)

  readBytes = 0
  clock += 5 * 60e3
  await same('nothing appended: the same window, slid by the clock')
  check('...and no file is read at all', readBytes === 0, String(readBytes))

  const half = r(C, clock - 60e3, 71)
  fs.appendFileSync(file('2026-12-02'), r(A, clock - 120e3, 100.5) + half.slice(0, 20))
  readBytes = 0
  clock += 60e3
  await same('lines appended, the last one still being written: the complete ones are in, the torn one waits')
  check('...and only the appended bytes are read', readBytes === r(A, 0, 100.5).length + 20, String(readBytes))
  fs.appendFileSync(file('2026-12-02'), half.slice(20) + r(B, clock - 30e3, 51, '0xp2'))
  readBytes = 0
  await same('the torn line completed: read from where it began, once')
  check('...reading the line from its start, and the next one', readBytes === half.length + r(B, clock - 30e3, 51, '0xp2').length, String(readBytes))

  // Midnight: a new day file; the clock moves the window past the oldest rows.
  clock = Date.parse('2026-12-03T00:20:00Z')
  fs.writeFileSync(file('2026-12-03'), r(A, clock - 60e3, 100.5) + r(C, clock + 120e3, 72))
  await same('a new day\'s file and an older reading aged out of the window')
  clock += 5 * 60e3
  await same('a reading stamped ahead of the clock joins the window once the clock reaches it')
  check('...and it is there', cache.get().window.byToken.get(C)?.latestAt === clock - 5 * 60e3 + 120e3, String(cache.get().window.byToken.get(C)?.latestAt))

  // A file rewritten shorter, or gzipped, is read whole again.
  fs.writeFileSync(file('2026-12-02'), r(A, clock - 3 * 3600e3, 99))
  readBytes = 0
  await same('a file rewritten shorter: the window is read whole again')
  check('...every file read again', readBytes === fs.statSync(file('2026-12-01')).size + fs.statSync(file('2026-12-02')).size + fs.statSync(file('2026-12-03')).size, String(readBytes))
  const zlib = await import('node:zlib')
  fs.writeFileSync(file('2026-12-01') + '.gz', zlib.gzipSync(fs.readFileSync(file('2026-12-01'))))
  fs.rmSync(file('2026-12-01'))
  await same('a day file gzipped: read whole again, the .gz included')
  clock += 3 * 86400e3
  await same('the whole window aged out: nothing is held')
  check('...an empty window, not an error', cache.get().window.byToken.size === 0 && !cache.get().error)
  fs.promises.open = open
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('since when the deepest pool is frozen (peg audit follow-up, 12.12)')
{
  const top = (frozen, since = '2026-12-02T03:00:00.000Z', pool = '0xp1') => ({ pools: { top: [{ pair_address: '0xother', frozen: true, still_since: since }, { pair_address: pool, frozen, still_since: since }] } })
  check('the deepest pool frozen: since when, in ms', frozenSinceOf({ dex_pool: '0xp1', ...top(true) }) === Date.parse('2026-12-02T03:00:00.000Z'))
  check('...not frozen, another pool frozen, no field, no pool: null', frozenSinceOf({ dex_pool: '0xp1', ...top(false) }) === null && frozenSinceOf({ dex_pool: '0xp9', ...top(true, undefined, '0xp9x') }) === null && frozenSinceOf({ dex_pool: '0xp1', pools: { top: [{ pair_address: '0xp1' }] } }) === null && frozenSinceOf({ dex_pool: null }) === null)
  check('...an unreadable time: null', frozenSinceOf({ dex_pool: '0xp1', ...top(true, 'yesterday') }) === null)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readings-window-frozen-'))
  fs.mkdirSync(path.join(root, 'stock-peg'))
  const since = '2026-12-02T02:00:00.000Z'
  const rows = [{ ...row(A, 30, 100), ...top(false, since) }, { ...row(A, 15, 100), ...top(true, since) }]
  fs.writeFileSync(path.join(root, 'stock-peg', 'stock-peg-2026-12-02.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  const w = await loadWindow(root, NOW, 24)
  const c = createWindowCache({ root, windowH: 24, now: () => NOW }); await c.refresh()
  const pa = w.byToken.get(A).points, pc = c.get().window.byToken.get(A).points
  check('the window keeps it as the fifth field, the cache the same', pa[0][4] === null && pa[1][4] === Date.parse(since) && JSON.stringify(pa) === JSON.stringify(pc), JSON.stringify(pa))
  fs.rmSync(root, { recursive: true, force: true })
}


console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
