// scripts/stocks/partner-key.mjs: the owner issues, lists and revokes partner keys (apps/partner-keys.mjs). Runs on the
// host as the site's user, against the site's own state directory:
//
//   sudo -u pos node scripts/stocks/partner-key.mjs issue --name "<partner>" [--units 600] [--webhooks 3] [--days 90]
//   sudo -u pos node scripts/stocks/partner-key.mjs list
//   sudo -u pos node scripts/stocks/partner-key.mjs revoke <id>
//
// The directory is STP_PARTNER_KEYS_DIR (on the host /var/lib/stp-partner-keys, which the site reads and cannot write),
// else STP_SIGNALS_DIR, or --dir. The site reads the file again within seconds: no restart.
//
// ⚠ THE KEY IS PRINTED ONCE AND STORED NOWHERE. Only its SHA-256 goes into the file. Hand it to the partner over a
//   channel you trust, and do not paste it into a chat log, a ticket or a commit. A lost key is revoked and reissued.
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { newKey, readKeysFile, writeKeysFile, withKeysLock, DEFAULT_UNITS_PER_MINUTE, DEFAULT_WEBHOOKS_MAX } from '../../apps/partner-keys.mjs'

export const USAGE = 'usage: partner-key.mjs issue --name <partner> [--units N] [--webhooks N] [--days N] | list | revoke <id>   [--dir <STP_SIGNALS_DIR>]'

function argOf (args, name) { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined }
function readOrEmpty (dir) { try { return readKeysFile(dir) } catch (e) { if (e && e.code === 'ENOENT') return { keys: [] }; throw e } }

/** One command; returns { code, out } so a test can run it without a process. */
export function run (args, { env = process.env, now = Date.now() } = {}) {
  const dir = argOf(args, 'dir') || env.STP_PARTNER_KEYS_DIR || env.STP_SIGNALS_DIR
  if (!dir) return { code: 2, out: 'neither STP_PARTNER_KEYS_DIR nor STP_SIGNALS_DIR is set and no --dir was given\n' + USAGE }
  if (args[0] === 'issue' || args[0] === 'revoke') {
    try { return withKeysLock(dir, () => runLocked(args, dir, now)) } catch (e) { return { code: 1, out: String(e && e.message || e) } }
  }
  return runLocked(args, dir, now)
}

function runLocked (args, dir, now) {
  const cmd = args[0]
  if (cmd === 'issue') {
    const name = argOf(args, 'name')
    if (!name || name.startsWith('--')) return { code: 2, out: USAGE }
    const units = argOf(args, 'units') != null ? Number(argOf(args, 'units')) : DEFAULT_UNITS_PER_MINUTE
    const webhooks = argOf(args, 'webhooks') != null ? Number(argOf(args, 'webhooks')) : DEFAULT_WEBHOOKS_MAX
    const days = argOf(args, 'days') != null ? Number(argOf(args, 'days')) : null
    if (!Number.isInteger(units) || units < 1 || units > 6000) return { code: 2, out: '--units must be a whole number from 1 to 6000' }
    if (!Number.isInteger(webhooks) || webhooks < 0 || webhooks > 20) return { code: 2, out: '--webhooks must be a whole number from 0 to 20' }
    if (days != null && (!Number.isInteger(days) || days < 1 || days > 3660)) return { code: 2, out: '--days must be a whole number from 1 to 3660' }
    const j = readOrEmpty(dir)
    let made = newKey({ name, unitsPerMinute: units, webhooksMax: webhooks, expiresAt: days ? new Date(now + days * 86400e3).toISOString() : null, now })
    // Ids are 8 hex characters: a clash is unlikely, and would shadow a live key, so it is drawn again.
    while (j.keys.some((k) => k.id === made.record.id)) made = newKey({ name, unitsPerMinute: units, webhooksMax: webhooks, expiresAt: made.record.expires_at, now })
    const { key, record } = made
    j.keys.push(record)
    writeKeysFile(dir, j)
    return { code: 0, out: `issued ${record.id} for ${record.name}: ${units} units a minute, ${webhooks} webhooks${record.expires_at ? ', until ' + record.expires_at : ''}\n\n${key}\n\nThe key is shown once and stored nowhere. The partner sends it in the X-POS-Key header.` }
  }
  if (cmd === 'list') {
    const j = readOrEmpty(dir)
    if (!j.keys.length) return { code: 0, out: 'no keys' }
    return { code: 0, out: j.keys.map((k) => `${k.id}  ${k.revoked_at ? 'revoked ' + k.revoked_at : k.expires_at && Date.parse(k.expires_at) <= now ? 'expired ' + k.expires_at : 'active'}  ${k.units_per_minute}/min  ${k.webhooks_max} webhooks  ${k.name}  (since ${k.created_at})`).join('\n') }
  }
  if (cmd === 'revoke') {
    const id = args[1]
    const j = readOrEmpty(dir)
    const k = j.keys.find((x) => x.id === id)
    if (!k) return { code: 1, out: `no key ${String(id).slice(0, 20)}` }
    if (k.revoked_at) return { code: 0, out: `${id} was revoked at ${k.revoked_at}` }
    k.revoked_at = new Date(now).toISOString()
    writeKeysFile(dir, j)
    return { code: 0, out: `revoked ${id} (${k.name}); the site stops taking it within seconds. Its webhook subscriptions stay on file and are no longer reachable by it.` }
  }
  return { code: 2, out: USAGE }
}

if (isEntryPoint(import.meta.url)) {
  const r = run(process.argv.slice(2))
  console.log(r.out)
  process.exit(r.code)
}
