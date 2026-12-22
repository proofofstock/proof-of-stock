// scripts/stocks/partner-key.mjs: the owner issues, lists and revokes partner keys (apps/partner-keys.mjs). Runs on the
// host as the site's user (stp-web, deployment/WEB-USER.md), against the site's own state directory:
//
//   sudo -u stp-web node scripts/stocks/partner-key.mjs issue --name "<partner>" [--units 600] [--webhooks 3] [--days 90] [--opens-pass]
//   sudo -u stp-web node scripts/stocks/partner-key.mjs list
//   sudo -u stp-web node scripts/stocks/partner-key.mjs revoke <id>
//   sudo -u stp-web node scripts/stocks/partner-key.mjs thaw <id>      (a 30-day key frozen for fought-over sessions)
//
// --opens-pass: the key also opens what a pass opens (the batch of up to 150 addresses and History). Off unless given:
// a partner gets it only when the owner means it. A sold 30-day key always has it.
//
// The directory is STP_PARTNER_KEYS_DIR (on the host /var/lib/stp-partner-keys, which the site reads and cannot write),
// else STP_SIGNALS_DIR, or --dir. The site reads the file again within seconds: no restart.
// The 30-day keys the site sold are in a directory of their own, STP_KEY30_KEYS_DIR (on the host /var/lib/stp-key30-keys),
// or --key30-dir: `list` shows them too, marked sold; `revoke` and `thaw` of a sold key's id write there. `issue` writes
// only the owner's directory.
//
// ⚠ THE KEY IS PRINTED ONCE AND STORED NOWHERE. Only its SHA-256 goes into the file. Hand it to the partner over a
//   channel you trust, and do not paste it into a chat log, a ticket or a commit. A lost key is revoked and reissued.
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { newKey, readKeysFile, writeKeysFile, withKeysLock, DEFAULT_UNITS_PER_MINUTE, DEFAULT_WEBHOOKS_MAX } from '../../apps/partner-keys.mjs'

export const USAGE = 'usage: partner-key.mjs issue --name <partner> [--units N] [--webhooks N] [--days N] [--opens-pass] | list | revoke <id> | thaw <id>   [--dir <STP_PARTNER_KEYS_DIR>] [--key30-dir <STP_KEY30_KEYS_DIR>]'

function argOf (args, name) { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined }
function readOrEmpty (dir) { try { return readKeysFile(dir) } catch (e) { if (e && e.code === 'ENOENT') return { keys: [] }; throw e } }

/** One command; returns { code, out } so a test can run it without a process. */
export function run (args, { env = process.env, now = Date.now() } = {}) {
  const dir = argOf(args, 'dir') || env.STP_PARTNER_KEYS_DIR || env.STP_SIGNALS_DIR
  const soldDir = argOf(args, 'key30-dir') || env.STP_KEY30_KEYS_DIR || null
  if (!dir) return { code: 2, out: 'neither STP_PARTNER_KEYS_DIR nor STP_SIGNALS_DIR is set and no --dir was given\n' + USAGE }
  if (args[0] === 'list') {
    const own = runLocked(args, dir, now)
    if (!soldDir) return own
    const sold = runLocked(args, soldDir, now)
    return { code: 0, out: `${own.out}\n\nsold 30-day keys (${soldDir}):\n${sold.out}` }
  }
  if (args[0] === 'revoke' || args[0] === 'thaw') {
    // The id's own file: a sold key's in the sold-keys directory, an owner's in the owner's. An id is in one only (the
    // site leaves out a sold record with an owner's id), and the owner's is looked at first.
    const id = String(args[1] || '')
    let target = dir
    try { if (soldDir && !readOrEmpty(dir).keys.some((k) => k && k.id === id) && readOrEmpty(soldDir).keys.some((k) => k && k.id === id)) target = soldDir } catch (e) { return { code: 1, out: String(e && e.message || e) } }
    try { return withKeysLock(target, () => runLocked(args, target, now)) } catch (e) { return { code: 1, out: String(e && e.message || e) } }
  }
  if (args[0] === 'issue') {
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
    const opens = args.includes('--opens-pass')
    const j = readOrEmpty(dir)
    let made = newKey({ name, unitsPerMinute: units, webhooksMax: webhooks, expiresAt: days ? new Date(now + days * 86400e3).toISOString() : null, now, opensPass: opens })
    // Ids are 8 hex characters: a clash is unlikely, and would shadow a live key, so it is drawn again.
    while (j.keys.some((k) => k.id === made.record.id)) made = newKey({ name, unitsPerMinute: units, webhooksMax: webhooks, expiresAt: made.record.expires_at, now, opensPass: opens })
    const { key, record } = made
    j.keys.push(record)
    writeKeysFile(dir, j)
    return { code: 0, out: `issued ${record.id} for ${record.name}: ${units} units a minute, ${webhooks} webhooks${opens ? ', opens what a pass opens' : ''}${record.expires_at ? ', until ' + record.expires_at : ''}\n\n${key}\n\nThe key is shown once and stored nowhere. The partner sends it in the X-POS-Key header.` }
  }
  if (cmd === 'list') {
    const j = readOrEmpty(dir)
    if (!j.keys.length) return { code: 0, out: 'no keys' }
    return { code: 0, out: j.keys.map((k) => `${k.id}  ${k.revoked_at ? 'revoked ' + k.revoked_at : k.frozen_at ? 'frozen ' + k.frozen_at : k.expires_at && Date.parse(k.expires_at) <= now ? 'expired ' + k.expires_at : 'active'}  ${k.units_per_minute}/min  ${k.webhooks_max} webhooks${k.opens_pass === true || k.source === 'x402' ? '  opens pass' : ''}  ${k.name}  (since ${k.created_at})`).join('\n') }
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
  // A 30-day key frozen because its sessions were fought over (apps/stocks-key-session.mjs): only the owner thaws it, here,
  // never over HTTP. The site takes it again within minutes (its own hold of the freeze, then its reread of the file);
  // the next session must still be signed by the wallet that paid.
  if (cmd === 'thaw') {
    const id = args[1]
    const j = readOrEmpty(dir)
    const k = j.keys.find((x) => x.id === id)
    if (!k) return { code: 1, out: `no key ${String(id).slice(0, 20)}` }
    if (!k.frozen_at) return { code: 0, out: `${id} is not frozen` }
    const was = k.frozen_at
    delete k.frozen_at
    k.thawed_at = new Date(now).toISOString()
    writeKeysFile(dir, j)
    return { code: 0, out: `thawed ${id} (frozen since ${was}); the site takes it again within a few minutes, and its next session needs the paying wallet's signature.` }
  }
  return { code: 2, out: USAGE }
}

if (isEntryPoint(import.meta.url)) {
  const r = run(process.argv.slice(2))
  console.log(r.out)
  process.exit(r.code)
}
