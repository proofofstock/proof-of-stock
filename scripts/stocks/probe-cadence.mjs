// @ts-check
// scripts/stocks/probe-cadence.mjs: how often stp-health asks simulate_buy and check_before_buy live
// (scripts/stocks/simulate-probe.mjs). stp-health runs every 15 minutes (deployment/systemd/stp-health.timer, `*:2/15`);
// the probe runs on every other pass, about every 30 minutes (owner, 25.12: each run's quotes reach the host's paid node,
// and the outside canary (30 min) and the MCP tool watch (hourly) cover the same path besides).
//
// ⚠ BY TIME, NOT BY COUNT. A pass runs the probe when PROBE_EVERY_MS or more have gone since the last run the state file
//   holds (`last_run_at`). 25 minutes, not 30: a pass that starts a little late must not push the next run a whole pass
//   further. A pass that failed before it reached the probe, a lost state file, or a timer that stopped and came back
//   never makes it skip twice in a row: no time kept, or a time past PROBE_EVERY_MS, is a run.
// ⚠ A CLOCK THAT STEPPED BACK runs the probe: a kept time in the future is not trusted to mean "ran just now".
// ⚠ TWO FAILED RUNS ARE STILL THE ALERT (PROBE_FAILED_IN_A_ROW in simulate-probe.mjs counts runs, not passes): a
//   simulate_buy that broke is told about an hour later now, not half an hour.
// Pure: no clock, no file.

/** The least time between two runs of the probe. stp-health passes are 15 minutes apart, so this is every other one. */
export const PROBE_EVERY_MS = 25 * 60e3
/** About how far apart two runs are, for the alerts' text. */
export const PROBE_APART_MIN = 30

/**
 * Whether this pass runs the probe.
 * @param {{ lastRunAt?: number|null, now: number, everyMs?: number }} p
 *   lastRunAt  the time (ms) of the last run the state file holds; null or missing when there is none
 * @returns {boolean}
 */
export function probeDue ({ lastRunAt, now, everyMs = PROBE_EVERY_MS }) {
  if (typeof lastRunAt !== 'number' || !Number.isFinite(lastRunAt)) return true
  if (lastRunAt > now) return true
  return now - lastRunAt >= everyMs
}

/**
 * The last run's time as a state file keeps it: a finite, positive number of milliseconds, else null.
 * @param {unknown} v
 * @returns {number|null}
 */
export function lastRunOf (v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}
