// apps/free-rate.test.mjs: the free minute and the owner's time-limited raise of it (stocks-web.mjs freeRateOf).
// The raise holds only with both settings well-formed, only up to 600, and ends on its own at the time it names.
//
// Run: node apps/free-rate.test.mjs
import { freeRateOf, FREE_PER_MINUTE } from './stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const UNTIL = '2026-12-12T23:59:59Z'
const before = () => Date.parse('2026-12-10T00:00:00Z'), after = () => Date.parse('2026-12-13T00:00:00Z')
check('no setting: the free minute is 60 units', FREE_PER_MINUTE === 60 && freeRateOf({}, before).perMinute === 60)
check('a raise to 120 until a time: 120 before it', freeRateOf({ STP_FREE_PER_MINUTE: '120', STP_FREE_UNTIL: UNTIL }, before).perMinute === 120)
check('...and 60 again after it, with no restart', freeRateOf({ STP_FREE_PER_MINUTE: '120', STP_FREE_UNTIL: UNTIL }, after).perMinute === 60)
{
  let t = before()
  const r = freeRateOf({ STP_FREE_PER_MINUTE: '120', STP_FREE_UNTIL: UNTIL }, () => t)
  const a = r.perMinute; t = after()
  check('...the same object reads the clock at each request', a === 120 && r.perMinute === 60)
}
check('a raise with no end time is no raise', freeRateOf({ STP_FREE_PER_MINUTE: '120' }, before).perMinute === 60)
check('an end time that cannot be read is no raise', freeRateOf({ STP_FREE_PER_MINUTE: '120', STP_FREE_UNTIL: 'next week' }, before).perMinute === 60)
check('over 600, under the free minute, or not a whole number: no raise', ['601', '30', '60', '120.5', 'x', ''].every((n) => freeRateOf({ STP_FREE_PER_MINUTE: n, STP_FREE_UNTIL: UNTIL }, before).perMinute === 60))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
