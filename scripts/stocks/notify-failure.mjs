// scripts/stocks/notify-failure.mjs: a systemd unit failed; tell the owner (scripts/lib/alert.mjs). Started by
// stp-alert@<unit>.service, which every unit names in OnFailure= (deployment/systemd/).
//
// Usage: node scripts/stocks/notify-failure.mjs <unit name>
import { alert } from '../lib/alert.mjs'

const unit = String(process.argv[2] || 'a unit').replace(/[^\w@.\-:]/g, '').slice(0, 80)
const what = {
  'stp-peg.service': 'the price recorder failed: readings or the issuer list may be missing for this run',
  'stp-impostors.service': 'the look-alike list was not rebuilt',
  'stp-web.service': 'the site process failed; systemd restarts it',
  'stp-health.service': 'the health check itself failed',
  'stp-invariants.service': 'the daily live check of simulate_buy answers did not finish (the token list could not be read, or an alert could not be delivered)',
}[unit] || 'it failed'
// The first failure is told at once; failing again within the reminder period (6 h, scripts/lib/alert.mjs) is not told
// again (owner, 10.12: stp-impostors failing every hour sent the same message every hour).
await alert({ key: `unit:${unit}`, text: `${unit}: ${what}. See journalctl -u ${unit} on the host.` })
