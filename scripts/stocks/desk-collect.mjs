// @ts-check
// scripts/stocks/desk-collect.mjs: the command stp-desk.service runs: one collection for /desk. The collector itself is
// not part of the public copy (apps/private/README.md); without it this says so and ends well.
import fs from 'node:fs'
import path from 'node:path'
import { loadPrivate } from '../lib/optional-private.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

// The free limit is shared, so one refused run is ordinary and pages nobody: a failed run ends badly (OnFailure) only
// when it is the third in a row or the board on disk is not known to be under three hours old. Until then it ends well.
// ⚠ A RUN THAT ENDS WELL RESOLVES THE ALERT (OnSuccess, notify-failure.mjs), so a failed run may end well only while
//   none is open: after a run that ended badly, or one killed before it could say (the `running` mark it left), every
//   failed run ends badly until a run collects.
const ALERT_AFTER = 3
const ALERT_AGE_MS = 3 * 3600e3
const COUNT_FILE = 'failures.json'

/** @param {string} file @returns {any} */
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { return null } }

/**
 * @param {string[]} argv
 * @param {{ root?: string, log?: (line: string) => void, now?: () => number }} [p]
 */
export async function main (argv, { root, log = console.log, now = () => Date.now() } = {}) {
  const dir = argv.find((a) => a.startsWith('--dir='))?.slice(6)
  if (!dir) { log('usage: node scripts/stocks/desk-collect.mjs --dir=<output directory>'); return 2 }
  const collector = await loadPrivate('scripts', 'desk-collector.mjs', root)
  if (!collector) { log('desk: the collector is not part of this copy, nothing collected'); return 0 }
  const count = path.join(dir, COUNT_FILE)
  const before = readJson(count)
  // The mark is still there: that run was killed, systemd alerted for it, and it was never counted.
  const killed = before?.running === true
  const sofar = (Number(before?.in_a_row) || 0) + (killed ? 1 : 0)
  const open = killed || before?.alerting === true
  const note = (/** @type {object} */ state) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(count, JSON.stringify(state)) }
  note({ in_a_row: sofar, alerting: open, running: true })
  try {
    await collector.collect({ dir, log })
  } catch (e) {
    const failures = sofar + 1
    const age = now() - Date.parse(readJson(path.join(dir, 'board.json'))?.collected_at)
    // No board, an unreadable one or one dated ahead has no age: it counts as old.
    const alerting = open || failures >= ALERT_AFTER || !(age >= 0 && age <= ALERT_AGE_MS)
    note({ in_a_row: failures, alerting })
    if (alerting) throw e
    log(`desk: ${/** @type {Error} */ (e).message} (failed run ${failures} in a row, no alert yet)`)
    return 0
  }
  fs.rmSync(count, { force: true })
  return 0
}

if (isEntryPoint(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code }, (e) => { console.error(`desk: ${e.message}`); process.exitCode = 1 })
}
