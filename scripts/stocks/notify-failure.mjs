// scripts/stocks/notify-failure.mjs: a systemd unit failed, or ran fine again; tell the owner (scripts/lib/alert.mjs).
// Started by stp-alert@<unit>.service, which every unit names in OnFailure=, and by stp-alert@ok:<unit>.service, which
// one-shot jobs name in OnSuccess=. Persistent services recover through stp-health while active (deployment/systemd/).
//
// ⚠ A FAILURE IS RESOLVED (12.12). Only failures were told, so an alert for a unit stayed open for good, and any later
//   failure within two reminder periods came as "STILL (since <the first one>)", as if it had failed all along. A run
//   that ends well now sends RESOLVED, once, and only when an alert for that unit is open (alert() returns 'none'
//   otherwise: nothing is sent for the hourly success of a unit that never failed).
// ⚠ A STOP IS NOT A FAILURE (12.12). A deploy or an operator that stops or restarts a unit while its timer job runs
//   kills it with SIGTERM, and systemd counts a oneshot killed that way as failed. systemd hands the alert unit how the
//   watched unit ended ($MONITOR_SERVICE_RESULT, $MONITOR_EXIT_STATUS, systemd 251 and later): a result of "signal"
//   with TERM is said in the journal and not alerted. A timeout ("timeout"), a step that exceeded its own budget (an
//   exit code), the OOM killer and any other signal still alert.
//
// Usage: node scripts/stocks/notify-failure.mjs <unit name> | ok:<unit name>
import { alert } from '../lib/alert.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

const WHAT = {
  'stp-peg.service': 'the price recorder failed: readings or the issuer list may be missing for this run',
  'stp-impostors.service': 'the look-alike list was not rebuilt',
  'stp-web.service': 'the site process failed; systemd restarts it',
  'stp-health.service': 'the health check itself failed',
  'stp-invariants.service': 'the daily live check of simulate_buy answers did not finish (the token list could not be read, or an alert could not be delivered)',
}

/** The signal names systemd may give for SIGTERM in $MONITOR_EXIT_STATUS. */
const TERM = new Set(['TERM', 'SIGTERM', '15'])

/**
 * What to tell for one start of the alert unit: { action: 'alert' | 'resolve' | 'skip', key, text, why }.
 * `instance`: the alert unit's instance, "<unit>" for a failure or "ok:<unit>" for a success.
 */
export function noticeOf (instance, env = {}) {
  const raw = String(instance || '')
  const ok = raw.startsWith('ok:')
  const unit = (ok ? raw.slice(3) : raw).replace(/[^\w@.\-:]/g, '').slice(0, 80) || 'a unit'
  const key = `unit:${unit}`
  if (ok && ['stp-web.service', 'stp-tg-bot.service'].includes(unit)) return { action: 'skip', key, why: `${unit} stopped; recovery is checked by stp-health while it is active` }
  if (ok) return { action: 'resolve', key, text: `${unit} ran fine again.` }
  const result = String(env.MONITOR_SERVICE_RESULT || ''), status = String(env.MONITOR_EXIT_STATUS || '').toUpperCase()
  if (result === 'signal' && TERM.has(status)) {
    return { action: 'skip', key, why: `${unit} was stopped (SIGTERM: a stop or a restart, e.g. a deploy), not a failure: no alert` }
  }
  // The first failure is told at once; failing again within the reminder period (6 h, scripts/lib/alert.mjs) is not
  // told again (owner, 10.12: stp-impostors failing every hour sent the same message every hour).
  return { action: 'alert', key, text: `${unit}: ${WHAT[unit] || 'it failed'}. See journalctl -u ${unit} on the host.` }
}

if (isEntryPoint(import.meta.url)) {
  const n = noticeOf(process.argv[2], process.env)
  if (n.action === 'skip') console.log('[notify-failure] ' + n.why)
  else await alert({ key: n.key, text: n.text, ok: n.action === 'resolve' })
}
