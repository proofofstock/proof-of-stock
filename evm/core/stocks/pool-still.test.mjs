// evm/core/stocks/pool-still.test.mjs: a pool is frozen only when its price stood exactly still for FROZEN_POOL_S while
// the issuer's reference moved past FROZEN_REF_MOVE; any change of price restarts the clock; a still reference never
// freezes a pool. Synthetic prices only.
//
// Run: node evm/core/stocks/pool-still.test.mjs
import { stillAt, forgetStill, FROZEN_POOL_S, FROZEN_REF_MOVE, STILL_FORGET_MS } from './pool-still.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const T0 = Date.parse('2026-12-10T09:00:00Z')
const at = (h) => new Date(T0 + h * 3600e3).toISOString()
const H = FROZEN_POOL_S / 3600
const moved = 100 * (1 + FROZEN_REF_MOVE * 2), barely = 100 * (1 + FROZEN_REF_MOVE / 2)

console.log('the clock')
{
  const s = {}
  const first = stillAt(s, 'p', 50, 100, at(0))
  check('a price seen for the first time starts the clock, not frozen', first.since === at(0) && first.frozen === false && first.ref_move === null)
  check('the same price an hour later: still since the first reading', stillAt(s, 'p', 50, 100, at(1)).since === at(0))
  check(`...for ${H} hours, the reference moved past the limit: frozen`, stillAt(s, 'p', 50, moved, at(H)).frozen === true)
  check('...just under the time: not yet', (() => { const x = {}; stillAt(x, 'p', 50, 100, at(0)); return stillAt(x, 'p', 50, moved, at(H - 0.01)).frozen === false })())
  check('...the reference moved, but not past the limit: not frozen, however long', (() => { const x = {}; stillAt(x, 'p', 50, 100, at(0)); return stillAt(x, 'p', 50, barely, at(H * 4)).frozen === false })())
  check('...the reference did not move at all (a weekend): not frozen', (() => { const x = {}; stillAt(x, 'p', 50, 100, at(0)); return stillAt(x, 'p', 50, 100, at(48)).frozen === false })())
  check('...the reference moved down as far: frozen too', (() => { const x = {}; stillAt(x, 'p', 50, 100, at(0)); return stillAt(x, 'p', 50, 100 * (1 - FROZEN_REF_MOVE * 2), at(H)).frozen === true })())
  const r = stillAt(s, 'p', 50.0001, moved, at(H + 1))
  check('any change of price restarts the clock', r.since === at(H + 1) && r.frozen === false)
  check('...and the reference is measured from where it stood then', stillAt(s, 'p', 50.0001, moved, at(2 * H + 2)).frozen === false)
  const u = {}
  stillAt(u, 'p', 50, null, at(0))
  check('a reference unknown at the start: the first one seen stands for it', stillAt(u, 'p', 50, 100, at(1)).frozen === false && stillAt(u, 'p', 50, moved, at(H)).frozen === true)
  check('no price: nothing kept, never frozen', (() => { const x = {}; const o = stillAt(x, 'p', null, 100, at(0)); return o.frozen === false && o.since === null && !('p' in x) })())
}

console.log('the state stays small')
{
  const s = {}
  stillAt(s, 'old', 1, 100, at(0)); stillAt(s, 'new', 1, 100, at(0)); stillAt(s, 'new', 1, 100, at(24 * 8))
  forgetStill(s, T0 + 8 * 864e5)
  check(`a pool not seen for ${STILL_FORGET_MS / 864e5} days is forgotten, one seen is kept`, !('old' in s) && 'new' in s)
  const bad = { x: { seen: 'not a time' } }
  check('an entry without a readable time is dropped', !('x' in forgetStill(bad, T0)))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
