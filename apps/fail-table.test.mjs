// apps/fail-table.test.mjs: the failed-payment windows per client (apps/stocks-web.mjs createFailTable). Pentest, 14.12:
// past 10,000 clients every failure walked the whole table and nothing capped it. Now the table has a bound, drops what
// expired from its front only, and a failure costs O(1) amortised. Synthetic keys and clock.
import { createFailTable, PASS_FAIL_KEYS_MAX, PASS_FAIL_WINDOW_MS } from './stocks-web.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ' :: ' + detail : '')) }
}

{
  const clock = { t: 0 }
  const f = createFailTable({ now: () => clock.t, max: 1000, windowMs: 600e3 })
  f.note('a'); f.note('a'); f.note('a')
  check('a client\'s failures in one window are counted', f.get('a')?.n === 3 && f.size === 1)
  clock.t += 600e3
  f.note('a')
  check('...and a failure past the window starts a new one', f.get('a')?.n === 1 && f.get('a')?.since === clock.t, JSON.stringify(f.get('a')))
  check('...and the bound and the window are the module\'s own', PASS_FAIL_KEYS_MAX === 10_000 && PASS_FAIL_WINDOW_MS === 600e3)
}
{
  // Past the bound the oldest window goes; a client whose window is still live keeps its place, and one whose window
  // started again is now the newest.
  const clock = { t: 0 }
  const f = createFailTable({ now: () => clock.t, max: 3, windowMs: 600e3 })
  for (const k of ['a', 'b', 'c']) { f.note(k); clock.t += 1000 }
  f.note('a') // a live window: counted, not moved
  f.note('d')
  check('the table never holds more than its bound: past it, the oldest window is dropped', f.size === 3 && f.get('a') === undefined && f.get('b') && f.get('c') && f.get('d'), JSON.stringify([f.size, Boolean(f.get('a'))]))
  clock.t += 600e3
  f.note('b') // b's window expired: a new one, now the newest
  f.note('e')
  check('...the expired windows are dropped from the front, and a window begun again is the newest', f.size === 2 && f.get('b')?.n === 1 && f.get('e') && f.get('c') === undefined && f.get('d') === undefined, JSON.stringify([f.size]))
  f.delete('b')
  check('...and a settled purchase clears its client', f.get('b') === undefined && f.size === 1)
}
{
  // The cost of a failure does not grow with the table: 60,000 failures from distinct clients inside one window, at the
  // real bound. Before, each failure past 10,000 clients walked them all (about 5e8 steps here).
  const clock = { t: 0 }
  const f = createFailTable({ now: () => clock.t })
  const start = process.hrtime.bigint()
  for (let i = 0; i < 60_000; i++) { f.note('k' + i); clock.t += 1 }
  const ms = Number(process.hrtime.bigint() - start) / 1e6
  // Each failure looks at the entries it drops and one more: never the table (outside audit of the fix: count, not time).
  check('60,000 failures from distinct clients stay at the bound and take no walk of the table', f.size === PASS_FAIL_KEYS_MAX && f.visited <= 2 * 60_000 && ms < 5000, `${f.size} kept, ${f.visited} entries looked at, ${Math.round(ms)} ms`)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
