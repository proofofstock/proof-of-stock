// @ts-check
// apps/free-minute-wait.mjs: how long until a refused call fits the free minute again, for the Retry-After of the 402
// that offers a pass (apps/stocks-web.mjs limitGate). It reads the limiter's window and changes nothing in it.

/**
 * Whole seconds until `units` more fit under `cap`, given the units counted in each second of the sliding window: the
 * oldest leave first, each `windowS` seconds after the second it was counted in. Rounded up, never under 1. Null when
 * no wait helps: the call alone costs more than the whole minute.
 * @param {object} o
 * @param {(sec: number) => number} o.unitsAt  the units counted in that second (epoch seconds, inside the window)
 * @param {number} o.sec      the second the limiter last counted in: the window's newest
 * @param {number} o.nowMs    epoch milliseconds
 * @param {number} o.units    what the call costs, with whatever an earlier gate already took for the same call
 * @param {number} o.cap      the free minute's units
 * @param {number} o.windowS  the window, in seconds
 * @returns {number|null}
 */
export function secondsUntilRoom ({ unitsAt, sec, nowMs, units, cap, windowS }) {
  if (units > cap) return null
  const first = sec - windowS + 1
  let used = 0
  for (let t = first; t <= sec; t++) used += unitsAt(t)
  if (used + units <= cap) return 1
  for (let t = first; t <= sec; t++) {
    used -= unitsAt(t)
    if (used + units <= cap) return Math.max(1, Math.ceil(((t + windowS) * 1000 - nowMs) / 1000))
  }
  return windowS
}
