// evm/core/stocks/readings-window.test.mjs: the window's points say whether the deepest pool's price stood still since
// the token's previous reading with a price (peg audit, 05.12: a pool that does not trade keeps its price, and its
// "premium" moves only with the issuer's reference). Synthetic day files only.
//
// Run: node evm/core/stocks/readings-window.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadWindow, readingsOf, seriesPoints } from './readings-window.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20), C = '0x' + 'c3'.repeat(20)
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
  ]
  // 1e999 is how a file can hold an age that JSON.parse reads as Infinity.
  fs.writeFileSync(path.join(root, 'stock-peg', 'stock-peg-2026-12-02.jsonl'), rows.map((r) => JSON.stringify(r).replace('"INF"', '1e999')).join('\n') + '\n')
  const w = await loadWindow(root, NOW, 24)
  const pa = w.byToken.get(A).points
  check('every point is [time, premium, still, reference age], oldest first', pa.length === 7 && pa.every((p) => p.length === 4) && pa.every((p, i) => i === 0 || p[0] > pa[i - 1][0]), JSON.stringify(pa))
  check('the first reading has nothing to stand still against: null', pa[0][2] === null)
  check('the same pool at the same price as the reading before: still', pa[1][2] === true)
  check('a price that moved: not still', pa[2][2] === false && pa[3][2] === true)
  check('a reading with no DEX price: null, and the next one is judged against the last price seen', pa[4][2] === null)
  check('the same price from another pool: not still', pa[5][2] === false && pa[6][2] === true, JSON.stringify(pa.map((p) => p[2])))
  check('the latest full row carries its own flag', w.byToken.get(A).latest.dex_still === true && w.byToken.get(B).latest.dex_still === true)
  const pb = w.byToken.get(B).points
  check("a point carries the reading's reference age, null when it is not a number", [0, null, 1200, null].every((want, i) => pb.length === 4 && Object.is(pb[i][3], want)) && pa.every((p) => p[3] === null), String(pb.map((p) => p[3])))
  const rs = readingsOf(w.byToken.get(A), A)
  check('readings rebuilt from the window carry the flag, the latest row last', rs.length === 7 && rs[1].dex_still === true && rs[2].dex_still === false && rs[4].dex_still === null && rs[6] === w.byToken.get(A).latest)
  const pc = w.byToken.get(C).points
  check('a reading with no DEX price between two at one price from one pool: the second is still', pc.length === 3 && pc[1][2] === null && pc[2][2] === true, JSON.stringify(pc))
  check('the chart\'s points are unchanged in shape: [time, premium, session]', seriesPoints(w.byToken.get(A)).every((p) => p.length === 3 && typeof p[2] === 'string'))
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
