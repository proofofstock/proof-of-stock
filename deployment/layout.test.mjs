// deployment/layout.test.mjs: POS stands on its own data and its own user (deployment/CUTOVER.md).
//   - Every unit and every script default points our data at /var/lib/pos; nothing writes under /var/lib/stp (the
//     read-only links to the other project's token dataset) or under /root.
//   - No unit runs as root. Only the units that must read the other project's directories (stp-impostors for the
//     streams, stp-health for their age) hold a capability, and only CAP_DAC_READ_SEARCH: read, never write.
//   - The token dataset is passed explicitly, read only, to exactly those units.
//
// Run: node deployment/layout.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { POS_DATA_ROOT, TOKEN_DATASET, TOKEN_DATASET_FIELDS, dataRoot, tokenDataset } from '../scripts/stocks/data-roots.mjs'
import { RUN_BUDGET } from '../scripts/stocks/impostor-buyers.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const UNITS_DIR = path.join(ROOT, 'deployment', 'systemd')
// Any command that puts pos into the signer's group, whatever the tool (outside review of #695, 21.12).
const ADDS_POS_TO_SIGNER_GROUP = /\busermod\b[^\n]*\bstp-signer\b|\bgpasswd\b[^\n]*(?:-a|--add|-M|--members)\b[^\n]*\bstp-signer\b|\badduser\s+pos\s+stp-signer\b|\baddgroup\b[^\n]*\bstp-signer\b|\bgroupmod\b[^\n]*\bstp-signer\b/
const units = Object.fromEntries(fs.readdirSync(UNITS_DIR).filter((f) => f.endsWith('.service')).map((f) => [f, fs.readFileSync(path.join(UNITS_DIR, f), 'utf8')]))
const values = (text, key) => [...text.matchAll(new RegExp(`^${key}=(.*)$`, 'gm'))].map((m) => m[1].trim())
const words = (text, key) => values(text, key).flatMap((v) => v.split(/\s+/)).filter(Boolean)
const OLD = /^-?(\/var\/lib\/stp(\/|$)|\/root(\/|$))/
// The units that read the other project's directories, and why (each says so in its own comments).
const READERS = new Set(['stp-impostors.service', 'stp-health.service'])

// The move to our own user and our own data root is written once, as a procedure, in CUTOVER.md. A unit added after
// it was written is a unit that procedure does not stop, does not wait for and does not start again: stp-anchor-mirror
// was missing from all three for a week (16.11). It is the one that signs, so a run of it caught by a data move is a
// transaction in flight. Every timer there is has to be named in each of the three places, this one most of all.
console.log('the cutover knows every unit')
{
  const cutover = fs.readFileSync(path.join(ROOT, 'deployment', 'CUTOVER.md'), 'utf8')
  // watchdog-* units run on the other host (deployment/ALERTS.md, "The watchdog on the other host"): a data move here
  // does not touch them, and they must keep watching while it runs.
  const timers = fs.readdirSync(UNITS_DIR).filter((f) => f.endsWith('.timer') && !f.startsWith('watchdog-')).map((f) => f.replace(/\.timer$/, ''))
  // A unit NOT-INSTALLED.txt names is not on a host until the operator puts it there, and `systemctl stop` or `start`
  // of a missing unit fails. Such a writer has its own lines, guarded by `systemctl cat`, and is in no other list.
  const absentUnits = fs.readFileSync(path.join(UNITS_DIR, 'NOT-INSTALLED.txt'), 'utf8')
  const optional = (t) => new RegExp('^' + t + '\\.timer:', 'm').test(absentUnits)
  const guarded = /^systemctl cat (\S+) >\/dev\/null 2>&1 && systemctl (stop|start) \1.*$/gm
  const own = [...cutover.matchAll(guarded)].map((m) => `${m[2]} ${m[1]}`)
  const unguarded = cutover.replace(guarded, '')
  const stops = [...unguarded.matchAll(/systemctl stop ([^\n]+)/g)].map((m) => m[1])
  const starts = [...unguarded.matchAll(/systemctl (?:start|enable --now) ([^\n#]+)/g)].map((m) => m[1]).filter((l) => l.includes('.timer'))
  const waits = [...cutover.matchAll(/while systemctl[^\n]*do sleep[^\n]*/g)].map((m) => m[0])
  check('there are the three places: stop the timers, wait for the runs, start the timers again', stops.length >= 2 && starts.length >= 2 && waits.length >= 2, `${stops.length} stop, ${waits.length} wait, ${starts.length} start`)
  // The wait has to be true WHILE a run is going, and these are oneshots: mid-run they read `activating`, which is
  // what `systemctl is-active --quiet` calls false. The loop here asked that question for a year and returned at
  // once (measured on the host, 16.11). A wait that cannot wait is worse than none: it reads as a guarantee.
  const blind = waits.filter((w) => /is-active/.test(w) || !/ActiveState/.test(w) || !/activating/.test(w))
  check('...and the wait asks a question that is true while a oneshot runs', blind.length === 0, blind.join(' | ').slice(0, 120))
  // The ones that matter in all three places are the ones that write the data being moved: their StateDirectory is
  // our own data or the anchors. The rest (the site, the health check, the backup, the alert) are named where the
  // procedure needs them and are not part of this rule.
  const writes = (t) => /(^|\s)(pos\/|stp-anchors)/.test(values(units[t + '.service'] || '', 'StateDirectory').join(' '))
  const WRITERS = timers.filter((t) => writes(t) && !optional(t))
  const times = (what) => own.filter((o) => o === what).length
  const loose = timers.filter((t) => writes(t) && optional(t)).filter((t) => times(`stop ${t}.timer`) < 2 || times(`start ${t}.timer`) < 2 || !waits.every((w) => w.includes(t + '.service')))
  check('a writer that may be absent is stopped, waited for and started only where it is installed', loose.length === 0 && timers.every((t) => !optional(t) || !writes(t) || ![...stops, ...starts].some((l) => l.includes(t + '.timer'))), loose.join())
  check('the writers are the ones we think they are', WRITERS.length >= 5 && WRITERS.includes('stp-anchor-mirror'), WRITERS.join())
  // Named in a command, not only in a sentence about it: prose moves nothing.
  const commands = cutover.split('\n').filter((l) => /systemctl|journalctl/.test(l))
  const absent = timers.filter((t) => !commands.some((l) => l.includes(t)))
  check('no timer is a stranger to the procedure', absent.length === 0, absent.join())
  // A line that moves one writer moves all of them: a procedure that stops four of the five and starts four again is
  // how one gets left running over a data move. Lines about something else (the backup's own timer) are not in it.
  const about = (lines, suffix) => lines.filter((l) => WRITERS.some((t) => l.includes(t + suffix)))
  const missing = (lines, suffix) => WRITERS.filter((t) => !about(lines, suffix).every((l) => l.includes(t + suffix)))
  check('every writer is stopped, in each place that stops them', about(stops, '.timer').length >= 2 && missing(stops, '.timer').length === 0, missing(stops, '.timer').join())
  check('...and started again, in each place that starts them', about(starts, '.timer').length >= 2 && missing(starts, '.timer').length === 0, missing(starts, '.timer').join())
  check('...and waited for before anything moves: a run in flight is the whole risk', missing(waits, '.service').length === 0, missing(waits, '.service').join())
  // ...and the one that signs is explained where it is stopped, in the same breath as its own name: a reader who
  // skips the paragraph is the reader who kills the run.
  const para = cutover.split(/\n\s*\n/).find((b) => /only unit in this project that signs/.test(b.replace(/\n/g, ' ')))
  check('and the one that signs is explained by name, not left as an item in a list', !!para && /stp-anchor-mirror/.test(para) && /nonce/.test(para.replace(/\n/g, ' ')), (para || '').slice(0, 60))
}

console.log('every unit')
{
  check('the units are all here', ['stp-web.service', 'stp-peg.service', 'stp-impostors.service', 'stp-mirror.service', 'stp-anchor.service', 'stp-anchor-mirror.service', 'stp-health.service', 'stp-alert@.service', 'pos-backup.service', 'stp-signer.service'].every((u) => units[u]), Object.keys(units).join())
  for (const [name, text] of Object.entries(units)) {
    const user = values(text, 'User')
    check(`${name}: runs as a dedicated user, never root`, user.length === 1 && (name === 'stp-canary.service' ? user[0] === 'stp-canary' : name === 'pos-guard-beat@.service' ? user[0] === 'posguard' : name === 'stp-signer.service' ? user[0] === 'stp-signer' : name === 'stp-web.service' ? user[0] === 'stp-web' : ['pos', 'pos-backup'].includes(user[0])) && values(text, 'Group')[0] === user[0], user.join())
    check(`${name}: the file system is read-only to it except what it names`, values(text, 'ProtectSystem').join() === 'strict' && values(text, 'NoNewPrivileges').join() === 'true')
    const writes = [...words(text, 'ReadWritePaths'), ...words(text, 'StateDirectory').map((d) => '/var/lib/' + d), ...words(text, 'CacheDirectory').map((d) => '/var/cache/' + d)]
    check(`${name}: writes nothing under /var/lib/stp or /root`, writes.every((p) => !OLD.test(p)), writes.join(' '))
    const roots = [...text.matchAll(/--root=(\S+)/g)].map((m) => m[1])
    check(`${name}: every --root= is under /var/lib/pos`, roots.every((r) => r.startsWith('/var/lib/pos/')), roots.join(' '))
    const envRoots = values(text, 'Environment').filter((e) => e.startsWith('STOCKS_ROOT_'))
    check(`${name}: STOCKS_ROOT_* (our data) is under /var/lib/pos`, envRoots.every((e) => /=\/var\/lib\/pos\//.test(e)), envRoots.join(' '))
    const amb = words(text, 'AmbientCapabilities'), bound = words(text, 'CapabilityBoundingSet')
    if (READERS.has(name) || name === 'pos-backup.service') {
      check(`${name}: holds exactly one capability, to read past permissions`, amb.join() === 'CAP_DAC_READ_SEARCH' && bound.join() === 'CAP_DAC_READ_SEARCH', `${amb} / ${bound}`)
    } else {
      check(`${name}: holds no capability at all`, amb.length === 0 && bound.length === 0 && values(text, 'CapabilityBoundingSet').length === 1, `${amb} / ${bound}`)
    }
    // systemd replaces a bare $name in a command line with its own (usually empty) value: the shell must get $$name.
    const bare = [...values(text, 'ExecStart'), ...values(text, 'ExecStartPre')].filter((c) => /(?<!\$)\$(?!\$)[A-Za-z_(]/.test(c))
    check(`${name}: no shell variable in a command line that systemd would replace`, bare.length === 0, bare.join(' | ').slice(0, 160))
    const readsDataset = /--token-dataset=|POS_TOKEN_DATASET_/.test(text)
    check(`${name}: ${READERS.has(name) ? 'is given' : 'is not given'} the token dataset`, readsDataset === READERS.has(name))
  }
}

console.log('the watchdog on the other host')
{
  const wd = units['watchdog-pos.service']
  const timer = fs.readFileSync(path.join(UNITS_DIR, 'watchdog-pos.timer'), 'utf8')
  check('watchdog-pos: the bot comes from a root file systemd reads, required, and its own process cannot see /etc/pos', values(wd, 'EnvironmentFile').join() === '/etc/pos/watchdog.env' && words(wd, 'InaccessiblePaths').includes('-/etc/pos') && !/TELEGRAM_TOKEN=/.test(wd.replace(/^#.*$/gm, '')))
  check('...it runs the copy of the script outside any release, and reads no data', values(wd, 'ExecStart').join() === '/usr/bin/node /opt/pos-watchdog/watchdog.mjs' && ['-/var/lib/pos', '-/var/lib/stp'].every((p) => words(wd, 'InaccessiblePaths').includes(p)) && !values(wd, 'Environment').some((e) => e.startsWith('STOCKS_ROOT_')))
  check('...it writes only its own state directory', words(wd, 'StateDirectory').join() === 'pos-watchdog' && !values(wd, 'ReadWritePaths').length)
  check('...every 5 minutes', values(timer, 'OnCalendar').join() === '*:0/5' && values(timer, 'Unit').join() === 'watchdog-pos.service')
}

console.log('the quote job and the peg readings')
{
  // *:M/S fires at M, M+S, ... within the hour; anything else is refused here, so a new form gets read by hand.
  const minutes = (cal) => { const m = /^\*:(\d+)\/(\d+)$/.exec(cal); if (!m) return null; const out = []; for (let x = +m[1]; x < 60; x += +m[2]) out.push(x); return out }
  const q = fs.readFileSync(path.join(UNITS_DIR, 'stp-peg-quotes.timer'), 'utf8')
  const peg = minutes(values(fs.readFileSync(path.join(UNITS_DIR, 'stp-peg.timer'), 'utf8'), 'OnCalendar').join())
  const quotes = minutes(values(q, 'OnCalendar').join())
  check('stp-peg-quotes: never starts on a peg-reading minute (a peg run takes minutes, so this is no guard: the reader takes finished runs only, scripts/stocks/peg-quotes.test.mjs)', Array.isArray(peg) && Array.isArray(quotes) && quotes.length > 0 && quotes.every((x) => !peg.includes(x)), JSON.stringify({ peg, quotes }))
  check('...at most 72 runs a day, so a day of runs fits under the 500-call cap', Array.isArray(quotes) && quotes.length * 24 <= 72 && values(q, 'Unit').join() === 'stp-peg-quotes.service')
}

console.log('the units that write our data')
{
  for (const name of ['stp-peg.service', 'stp-impostors.service', 'stp-mirror.service']) {
    const text = units[name]
    check(`${name}: writes only each chain's stock-peg/ under /var/lib/pos, created for pos`, words(text, 'StateDirectory').filter((d) => !(d === 'stp-impostor-buyers' && name === 'stp-impostors.service')).sort().join() === 'pos/base/stock-peg,pos/robinhood/stock-peg' && values(text, 'StateDirectoryMode').join() === '0755')
    check(`${name}: both chains on /var/lib/pos`, /--chain=base --root=\/var\/lib\/pos\/base/.test(text) && /--chain=robinhood --root=\/var\/lib\/pos\/robinhood/.test(text))
  }
  for (const name of ['stp-peg.service', 'stp-impostors.service']) {
    const pre = values(units[name], 'ExecStartPre')
    check(`${name}: refuses to start while either chain's history/ holds no archive`, pre.length === 1 && pre[0].includes('for c in base robinhood') && pre[0].includes('/var/lib/pos/$$c/stock-peg/history/*.jsonl') && /exit 1/.test(pre[0]) && /^OnFailure=stp-alert@%n\.service$/m.test(units[name]), pre.join())
  }
  for (const [name, text] of Object.entries(units)) {
    const hidden = words(text, 'InaccessiblePaths')
    check(`${name}: the owner's secrets (/etc/pos, /etc/stp) do not exist for it`, hidden.includes('-/etc/pos') && hidden.includes('-/etc/stp'), hidden.join(' '))
    if (READERS.has(name) || name === 'pos-backup.service') check(`${name}: with its capability, the password files and the host's TLS and SSH keys are hidden too`, hidden.includes('-/etc/shadow') && hidden.includes('-/etc/gshadow') && hidden.includes('-/etc/letsencrypt') && hidden.includes('-/etc/ssh'))
  }
  const imp = units['stp-impostors.service']
  // Who bought the look-alikes (pre-merge audit, 08.12): the salt and the hashed buyers live outside the data root the
  // site reads, in a directory only the collector's unit is given and that the site and the bot cannot see at all.
  check('stp-impostors: the buyers\' private state has its own directory, outside /var/lib/pos', words(imp, 'StateDirectory').includes('stp-impostor-buyers') && imp.includes('impostor-buyers.mjs --chain=base --root=/var/lib/pos/base --state-dir=/var/lib/stp-impostor-buyers/base ') && imp.includes('impostor-buyers.mjs --chain=robinhood --root=/var/lib/pos/robinhood --state-dir=/var/lib/stp-impostor-buyers/robinhood '))
  check('...no other unit is given it', Object.entries(units).filter(([n, t]) => n !== 'stp-impostors.service' && /stp-impostor-buyers/.test([...words(t, 'StateDirectory'), ...words(t, 'ReadWritePaths'), ...words(t, 'ReadOnlyPaths')].join(' '))).length === 0)
  check('...and the site and the bot cannot see it', ['stp-web.service', 'stp-tg-bot.service'].every((n) => words(units[n], 'InaccessiblePaths').includes('-/var/lib/stp-impostor-buyers')))
  // Outside review, 09.12: every step of stp-impostors is cut at its own budget, and the budgets plus each kill-after
  // stay under TimeoutStartSec, which stays under the hour of the timer: raise one budget and this goes red, rather than
  // systemd killing the step after it. A buyers step's budget is longer than the run's own deadline (RUN_BUDGET), so
  // the collector stops itself and writes its state before coreutils would cut it.
  {
    const secs = (v) => { const m = /^(\d+)(s|m|min|h)?$/.exec(String(v).trim()); return m ? Number(m[1]) * ({ s: 1, m: 60, min: 60, h: 3600 }[m[2] || 's']) : NaN }
    const exec = values(imp, 'ExecStart').join(' ')
    const steps = [...exec.matchAll(/\/usr\/bin\/timeout --kill-after=(\S+) (\S+) \/usr\/bin\/node (?:--\S+ )*(\S+)/g)].map((m) => ({ kill: secs(m[1]), budget: secs(m[2]), script: m[3] }))
    const nodeRuns = (exec.match(/\/usr\/bin\/node /g) || []).length
    const sum = steps.reduce((n, x) => n + x.budget + x.kill, 0)
    const limit = secs(values(imp, 'TimeoutStartSec').join(''))
    check('stp-impostors: every step has its own budget, and budgets plus kill-afters stay under TimeoutStartSec, under the hour', steps.length === 4 && nodeRuns === steps.length && steps.every((x) => x.budget > 0 && x.kill > 0) && sum < limit && limit < 3600 && /^\*-\*-\* \*:\d\d:00$/.test(values(fs.readFileSync(path.join(UNITS_DIR, 'stp-impostors.timer'), 'utf8'), 'OnCalendar').join('')), JSON.stringify({ steps, sum, limit }))
    check('...and a buyers step outlasts the collector\'s own deadline, so it stops itself first', steps.filter((x) => /impostor-buyers\.mjs$/.test(x.script)).length === 2 && steps.filter((x) => /impostor-buyers\.mjs$/.test(x.script)).every((x) => x.budget * 1000 > RUN_BUDGET.ms + 60_000), JSON.stringify(steps))
  }
  // Since 09.12 it also holds the buyers' addresses (the purchase ledger): every other unit, whatever its user, is run so
  // that the path does not exist for it, but the backup, which copies it encrypted (pre-merge audit of #444, 09.12).
  const seeing = Object.entries(units).filter(([n, t]) => n !== 'stp-impostors.service' && n !== 'pos-backup.service' && !words(t, 'InaccessiblePaths').includes('-/var/lib/stp-impostor-buyers')).map(([n]) => n)
  check('...nor any other unit but the backup', Object.keys(units).length > 10 && seeing.length === 0, seeing.join(','))
  check('stp-impostors: reads each chain\'s token dataset explicitly', /--root=\/var\/lib\/pos\/base --token-dataset=\/var\/lib\/stp\/base /.test(imp) && /--root=\/var\/lib\/pos\/robinhood --token-dataset=\/var\/lib\/stp\/robinhood /.test(imp))
  // The buyers take the co-issuer lists stp-web keeps (10.12): the same directory, given to them read only.
  const keptDir = values(units['stp-web.service'], 'Environment').find((e) => e.startsWith('STP_CO_ISSUERS_DIR='))
  check("stp-impostors: the buyers read the co-issuer lists from the directory stp-web keeps them in", Boolean(keptDir) && values(imp, 'Environment').includes(keptDir), keptDir)
  const keptPath = keptDir ? keptDir.split('=')[1] : null
  const stateOf = (d) => '/var/lib/' + d
  check('...read only, never written', Boolean(keptPath) && words(imp, 'ReadOnlyPaths').includes('-' + keptPath) && ![...words(imp, 'ReadWritePaths'), ...words(imp, 'StateDirectory').map(stateOf), ...words(imp, 'InaccessiblePaths')].some((p) => p.replace(/^-/, '') === keptPath))
  check('stp-peg: reads no token dataset', !/token-dataset|\/var\/lib\/stp\//.test(units['stp-peg.service'].replace(/^#.*$/gm, '')))
  check('stp-anchor: reads our data roots, writes only its own directory', values(units['stp-anchor.service'], 'Environment').filter((e) => e.startsWith('STOCKS_ROOT_')).join() === 'STOCKS_ROOT_BASE=/var/lib/pos/base,STOCKS_ROOT_ROBINHOOD=/var/lib/pos/robinhood' && words(units['stp-anchor.service'], 'ReadWritePaths').join() === '/var/lib/stp-anchors' && words(units['stp-anchor.service'], 'StateDirectory').join() === 'stp-anchors')
  // The one key in the repository's units (spec H4). It reaches exactly one unit, by LoadCredential, which systemd reads
  // as root before the unit's sandbox exists: no unit can read /etc/pos itself, this one included. If a second unit ever
  // asks for a credential here, this fails, because a key that spreads is a key nobody can reason about any more. The
  // settlement key for paid passes is the one other key, and it is deliberately not in these files: it reaches stp-web
  // by a host-only drop-in (deployment/PUBLISHING.md "Paid passes"), because a host without it must still start.
  const mirror = units['stp-anchor-mirror.service']
  const credentialed = Object.entries(units).filter(([, t]) => values(t, 'LoadCredential').length).map(([n]) => n)
  // The Telegram bot (23.11) is the one other unit given a credential, and it was let in by name: its token speaks for a
  // chat bot, it signs nothing and moves nothing, so it goes by the same LoadCredential path rather than the environment.
  // The two alert units take their token as a credential too (security audit, 08.12), but through a host-only drop-in
  // (deployment/ALERTS.md), not from these files: see below. Any other unit still fails here.
  // The Stamp signer (17.12) is let in by name: its key signs nothing but Stamp digests, holds no funds, and the unit has
  // no network (checked below).
  // The PosGuard beat (18.12, testnet) is the fourth, let in by name: its key holds BEATER on the Base Sepolia guard and
  // nothing else (it cannot halt, lift a halt or grant a role), and it runs as its own user, posguard, away from pos.
  // One template, one instance per beater key (two from launch, audit 18.12): each instance its own key file.
  check('exactly four units are given a credential: the anchor mirror and the Stamp signer (keys), the Telegram bot (a chat token) and the PosGuard testnet beat', credentialed.sort().join() === 'pos-guard-beat@.service,stp-anchor-mirror.service,stp-signer.service,stp-tg-bot.service', credentialed.join())
  const signer = units['stp-signer.service']
  check('stp-signer: its own user, the key from the owner file by name, and no network at all', values(signer, 'User').join() === 'stp-signer' && values(signer, 'LoadCredential').join() === 'stamp-key:/etc/pos/stamp.key' && values(signer, 'RestrictAddressFamilies').join() === 'AF_UNIX' && values(signer, 'PrivateNetwork').join() === 'true' && values(signer, 'IPAddressDeny').join() === 'any')
  check('...it cannot see /etc/pos or the buyers ledger, and writes only its own log', words(signer, 'InaccessiblePaths').includes('-/etc/pos') && words(signer, 'InaccessiblePaths').includes('-/var/lib/stp-impostor-buyers') && words(signer, 'ReadWritePaths').join() === '/var/lib/stp-signer' && words(signer, 'StateDirectory').join() === 'stp-signer')
  check('no unit in the repository takes the signer\'s group: it comes from a host drop-in for stp-web only, so a host without the signer still starts every unit', Object.values(units).every((t) => !/^\s*SupplementaryGroups\s*=.*\bstp-signer\b/m.test(t)))
  {
    const runbook = fs.readFileSync(path.join(path.dirname(UNITS_DIR), 'STAMP-SIGNER.md'), 'utf8')
    // Only the commands count, not the prose around them (outside review of #695): a drop-in that names another group
    // would pass a check of the text and leave stp-web unable to start.
    const commands = [...runbook.matchAll(/^```[a-z]*\n([\s\S]*?)^```$/gm)].map((m) => m[1]).join('')
    check('...the runbook gives the group to stp-web\'s processes by drop-in, never to the user pos, which every site-side unit runs as', /^printf '\[Service\]\\nSupplementaryGroups=stp-signer\\n' \| sudo tee \/etc\/systemd\/system\/stp-web\.service\.d\/stp-signer\.conf$/m.test(commands) && !ADDS_POS_TO_SIGNER_GROUP.test(commands))
    // No migration for a host that ran the earlier runbook (none did): uninstall first, so a reboot can never start an
    // enabled signer ahead of the gate (outside review of #695, 21.12).
    check('...and a host that ran the earlier runbook uninstalls the signer first, with no migration that restarts it', runbook.includes("No host ran the earlier runbook; if one ever did, uninstall the signer (disable and remove its unit) and take `pos` out of its group (`gpasswd -d pos stp-signer`) before anything else.") && !/\breboot\b/.test(commands) && !/Upgrading a host/.test(runbook))
    check('...and stp-web may open a Unix socket at all', words(units['stp-web.service'], 'RestrictAddressFamilies').includes('AF_UNIX'))
    check('...and the runbook names the limit that is left: stp-web shares its user with the collectors', /stp-web and the collectors run as the same user/.test(runbook))
    // Not installable until stp-web has a user of its own (outside review of #695, 21.12): no shell gate in the runbook,
    // which kept drawing edge cases, and no block a reader could paste and run.
    const notYet = runbook.indexOf("**Not installable yet. The signer may be installed only after stp-web runs under its own user, a separate change. That change will carry the install steps and its own check.**")
    check('...the runbook says first that the signer is not installable yet, and holds no runnable shell block', notYet > 0 && notYet < runbook.indexOf('```') && !/^```(?:sh|bash|shell|console|zsh)\s*$/m.test(runbook))
  }
  check('...and no other unit names the Stamp key', Object.entries(units).filter(([n, t]) => n !== 'stp-signer.service' && /stamp\.key|stamp-key/.test(t.replace(/^#.*$/gm, ''))).length === 0)
  {
    const beat = units['pos-guard-beat@.service']
    const beatTimers = ['1', '2'].map((i) => fs.readFileSync(path.join(UNITS_DIR, `pos-guard-beat-${i}.timer`), 'utf8'))
    check('pos-guard-beat@: each instance its own beater key from the owner file by name, never the environment or a command line', values(beat, 'LoadCredential').join() === 'posguard-beater:/etc/pos/posguard-beater-%i.key' && !/KEY=|--key/.test(beat.replace(/^#.*$/gm, '')) && !values(beat, 'EnvironmentFile').length)
    check('...and its own status file, so one beater never overwrites the other\'s', values(beat, 'Environment').includes('POSGUARD_STATUS=/var/lib/posguard/beat-status-%i.json'))
    check('...as posguard, writing only its own state directory, blind to our data, the ledgers and the alerts', words(beat, 'StateDirectory').join() === 'posguard' && !values(beat, 'ReadWritePaths').length && ['-/var/lib/pos', '-/var/lib/stp-x402', '-/var/lib/stp-paid', '-/var/lib/stp-alerts', '-/var/lib/stp-impostor-buyers'].every((p) => words(beat, 'InaccessiblePaths').includes(p)) && values(beat, 'Environment').every((e) => !e.startsWith('STOCKS_ROOT_')))
    check('...capped in memory, CPU and tasks, so a runaway or hung beat cannot starve stp-web on the same host', values(beat, 'MemoryMax').join() === '256M' && values(beat, 'CPUQuota').join() === '50%' && values(beat, 'TasksMax').join() === '64')
    check('...the same closed sandbox as the anchor mirror', /^SystemCallFilter=@system-service$/m.test(beat) && /^UMask=0077$/m.test(beat) && /^ProcSubset=pid$/m.test(beat) && words(beat, 'RestrictAddressFamilies').sort().join() === 'AF_INET,AF_INET6,AF_UNIX')
    check('...two beaters, each a beat every 5 minutes, 2.5 minutes apart, well under the 30 of MAX_STALENESS, and a run cut before the next',
      values(beatTimers[0], 'OnCalendar').join() === '*:0/5' && values(beatTimers[1], 'OnCalendar').join() === '*:2/5:30' &&
      values(beatTimers[0], 'Unit').join() === 'pos-guard-beat@1.service' && values(beatTimers[1], 'Unit').join() === 'pos-guard-beat@2.service' && values(beat, 'TimeoutStartSec').join() === '4min')
  }
  const tg = units['stp-tg-bot.service']
  check('stp-tg-bot: the token comes from the owner file, by name, never from the environment or a command line', values(tg, 'LoadCredential').join() === 'tg-bot:/etc/pos/tg-bot.env' && !/TG_BOT_TOKEN=/.test(tg.replace(/^#.*$/gm, '')))
  // Two directories of its own (08.12): its state (the alert keys, the usage salt and hashed chats) and a counts-only
  // usage summary for /stats. The site sees the second and not the first.
  // The summary's directory is shared with the site's own user by group (deployment/WEB-USER.md), so it is no
  // StateDirectory (systemd would give it back to pos:pos 0700 at every start) but a ReadWritePaths the host makes.
  check('...it reads none of our data roots and writes only its own state directories (its own, the wallet watch\'s) and the summary\'s', values(tg, 'Environment').every((e) => !e.startsWith('STOCKS_ROOT_')) && words(tg, 'ReadWritePaths').join() === '-/var/lib/stp-tg-bot-stats' && words(tg, 'StateDirectory').join() === 'stp-tg-bot,stp-wallet-watch' && values(tg, 'StateDirectoryMode').join() === '0700' && words(tg, 'InaccessiblePaths').includes('-/var/lib/pos'))
  // The wallet watch (owner 22.12): full wallet addresses and sealed chat ids. The bot's alone: every other unit is run
  // so that the path does not exist for it, the backup included (it is in no backup, deployment/BACKUP.md).
  check('...the wallet watch\'s store is the bot\'s StateDirectory, its path set for it', values(tg, 'Environment').includes('STP_WATCH_DIR=/var/lib/stp-wallet-watch') && !words(tg, 'InaccessiblePaths').includes('-/var/lib/stp-wallet-watch'))
  const seeWatch = Object.entries(units).filter(([n, t]) => n !== 'stp-tg-bot.service' && !words(t, 'InaccessiblePaths').includes('-/var/lib/stp-wallet-watch')).map(([n]) => n)
  check('...and no other unit can see it, the site and the backup included', Object.keys(units).length > 10 && seeWatch.length === 0, seeWatch.join(','))
  const giveWatch = Object.entries(units).filter(([n, t]) => n !== 'stp-tg-bot.service' && /stp-wallet-watch/.test([...words(t, 'StateDirectory'), ...words(t, 'ReadWritePaths'), ...words(t, 'ReadOnlyPaths')].join(' '))).map(([n]) => n)
  check('...nor is given it to read or write', giveWatch.length === 0, giveWatch.join(','))
  check('...and the site cannot see the bot state directory', words(units['stp-web.service'], 'InaccessiblePaths').includes('-/var/lib/stp-tg-bot'))
  check('...and it may only reach the network and name resolution: nothing group-readable, no other process visible', words(tg, 'RestrictAddressFamilies').sort().join() === 'AF_INET,AF_INET6,AF_UNIX' && /^UMask=0077$/m.test(tg) && /^ProtectProc=invisible$/m.test(tg) && /^SystemCallFilter=@system-service$/m.test(tg))
  check('stp-anchor-mirror: the key comes from the owner file, by name, never from the environment', values(mirror, 'LoadCredential').join() === 'anchor-key:/etc/pos/anchor.key' && !/anchor.key=|STP_ANCHOR_KEY=/.test(mirror))
  check('...it writes only the anchors directory and runs after the anchor itself', words(mirror, 'ReadWritePaths').join() === '/var/lib/stp-anchors' && /^After=stp-anchor\.service$/m.test(mirror))
  // AF_UNIX is name resolution (nss-resolve and nscd both answer over a unix socket), not a path of ours.
  check('...and it may reach the two chains and nothing else of the host', words(mirror, 'RestrictAddressFamilies').sort().join() === 'AF_INET,AF_INET6,AF_UNIX')
  check('...the unit with the key is the most closed of them: no stray syscall, nothing group-readable, no other process visible', /^SystemCallFilter=@system-service$/m.test(mirror) && /^SystemCallArchitectures=native$/m.test(mirror) && /^UMask=0077$/m.test(mirror) && /^ProcSubset=pid$/m.test(mirror))
  check('the unit that holds the key never reads our data roots: it needs the manifest hash, not the rows', values(mirror, 'Environment').every((e) => !e.startsWith('STOCKS_ROOT_')))
  const web = units['stp-web.service']
  check('stp-web: reads our data only, writes only its own counter, the agent test store, the B20 outbox, the signal feed, the sold 30-day keys and the payment alert outbox', values(web, 'Environment').filter((e) => e.startsWith('STOCKS_ROOT_')).join() === 'STOCKS_ROOT_BASE=/var/lib/pos/base,STOCKS_ROOT_ROBINHOOD=/var/lib/pos/robinhood' && words(web, 'ReadWritePaths').join() === '/var/lib/stp-analytics,/var/lib/stp-agent-test,/var/lib/stp-b20,/var/lib/stp-signals,-/var/lib/stp-key30-keys,-/var/lib/stp-paid' && values(web, 'Environment').includes('STP_B20_DIR=/var/lib/stp-b20') && values(web, 'Environment').includes('STP_AGENT_TEST_DIR=/var/lib/stp-agent-test') && values(web, 'Environment').includes('STP_SIGNALS_DIR=/var/lib/stp-signals') && values(web, 'Environment').includes('STP_PARTNER_KEYS_DIR=/var/lib/stp-partner-keys') && !words(web, 'ReadWritePaths').includes('/var/lib/stp-partner-keys') && !/stp-partner-keys/.test(values(web, 'StateDirectory').join(' ')))
  // The scanned wallets (owner, 21.12): their own 0700 state directory, which stp-web alone writes and no other unit is
  // given, and which the backup leaves out.
  check('stp-web: the scanned wallets in their own 0700 state directory, no other unit given it', values(web, 'Environment').includes('STP_WALLET_SCANS_DIR=/var/lib/stp-wallet-scans') && words(web, 'StateDirectory').includes('stp-wallet-scans') && values(web, 'StateDirectoryMode').join() === '0700' && Object.entries(units).filter(([n, t]) => n !== 'stp-web.service' && /stp-wallet-scans/.test([...words(t, 'ReadWritePaths'), ...words(t, 'StateDirectory'), ...words(t, 'ReadOnlyPaths'), ...values(t, 'Environment')].join(' '))).length === 0)
  // The end agents per partner key (owner, 22.12): the same, a 0700 directory of its own that no other unit is given.
  check('stp-web: the end-agent counts in their own 0700 state directory, no other unit given it', values(web, 'Environment').includes('STP_ON_BEHALF_DIR=/var/lib/stp-on-behalf') && words(web, 'StateDirectory').includes('stp-on-behalf') && values(web, 'StateDirectoryMode').join() === '0700' && Object.entries(units).filter(([n, t]) => n !== 'stp-web.service' && /stp-on-behalf/.test([...words(t, 'ReadWritePaths'), ...words(t, 'StateDirectory'), ...words(t, 'ReadOnlyPaths'), ...values(t, 'Environment')].join(' '))).length === 0)
  // The sold 30-day keys apart (owner, 20.12): the one keys directory stp-web writes, never the owner's; no other unit
  // writes it.
  check('stp-web: the sold 30-day keys in their own directory, which it writes, apart from the owner\'s keys it only reads', values(web, 'Environment').includes('STP_KEY30_KEYS_DIR=/var/lib/stp-key30-keys') && words(web, 'ReadWritePaths').includes('-/var/lib/stp-key30-keys') && !words(web, 'ReadWritePaths').some((p) => /stp-partner-keys/.test(p)) && Object.entries(units).filter(([n, t]) => n !== 'stp-web.service' && /stp-key30-keys/.test([...words(t, 'ReadWritePaths'), ...words(t, 'StateDirectory')].join(' '))).length === 0)
  // The port held across restarts (deploy 502s, 20.11): the socket listens exactly where the server would bind, hands
  // over to this service, and the service only orders itself after it, so disabling the socket is a real way back.
  const sock = fs.readFileSync(path.join(UNITS_DIR, 'stp-web.socket'), 'utf8')
  const webAt = `${values(web, 'Environment').find((e) => e.startsWith('STOCKS_WEB_HOST='))?.split('=')[1]}:${values(web, 'Environment').find((e) => e.startsWith('STOCKS_WEB_PORT='))?.split('=')[1]}`
  check('stp-web.socket listens where stp-web would bind, and hands over to it', values(sock, 'ListenStream').join() === webAt && webAt === '127.0.0.1:3005' && values(sock, 'Service').join() === 'stp-web.service' && values(sock, 'WantedBy').join() === 'sockets.target', `${values(sock, 'ListenStream')} vs ${webAt}`)
  check('...stp-web is ordered after it and does not pull it in', values(web, 'After').includes('stp-web.socket') && !/stp-web\.socket/.test([...values(web, 'Wants'), ...values(web, 'Requires'), ...values(web, 'BindsTo')].join(' ')))
  check('...and the server takes a socket only through the protocol, never a fixed descriptor', /systemdListenFd\(\)/.test(fs.readFileSync(path.join(ROOT, 'apps', 'stocks-web.mjs'), 'utf8')))
  const health = units['stp-health.service']
  check('stp-health: our roots, the token datasets, and the backup status', /^Environment=POS_TOKEN_DATASET_BASE=\/var\/lib\/stp\/base$/m.test(health) && /^Environment=POS_TOKEN_DATASET_ROBINHOOD=\/var\/lib\/stp\/robinhood$/m.test(health) && /^Environment=POS_BACKUP_STATUS=\/var\/lib\/pos-backup\/status\.json$/m.test(health))
  // The partner key of the live checks of simulate_buy (scripts/stocks/simulate-probe.mjs, live-invariants.mjs) is read
  // from its own owner file, beside the bot token, by the two units that ask the site and by no other.
  const PROBE = '-/etc/pos/probe.env'
  const RPC_ENV = '-/etc/pos/rpc.env'
  // The payment alert outbox (outside audit, 15.12): the time and amount of each payment name it on chain, so every unit
  // walled off from the payment ledger is walled off from it too; only stp-web and stp-paid-alert write it.
  {
    const hidesLedger = Object.entries(units).filter(([n, t]) => n !== 'stp-paid-alert.service' && words(t, 'InaccessiblePaths').includes('-/var/lib/stp-x402')).map(([n]) => n)
    check('the payment alert outbox is hidden from every unit the payment ledger is hidden from', hidesLedger.length > 0 && hidesLedger.every((n) => words(units[n], 'InaccessiblePaths').includes('-/var/lib/stp-paid')), hidesLedger.join())
    check('...and so is the record of alerts sent (/var/lib/stp-alerts/paid-sent.json), the units that write it apart', hidesLedger.every((n) => words(units[n], 'InaccessiblePaths').includes('-/var/lib/stp-alerts')) && /STP_PAID_ALERT_STATE=\/var\/lib\/stp-alerts\//.test(units['stp-paid-alert.service']), hidesLedger.join())
    const writers = Object.entries(units).filter(([, t]) => [...words(t, 'ReadWritePaths').map((p) => p.replace(/^-/, '')), ...words(t, 'StateDirectory').map((d) => '/var/lib/' + d)].includes('/var/lib/stp-paid')).map(([n]) => n).sort()
    check('...and only stp-web (which appends) and stp-paid-alert (which trims) may write it', writers.join() === 'stp-paid-alert.service,stp-web.service', writers.join())
  }
  for (const name of ['stp-health.service', 'stp-alert@.service', 'stp-invariants.service', 'stp-paid-alert.service']) {
    check(`${name}: the chat from /etc/pos/alert.env, the old /etc/stp file only until it exists`, values(units[name], 'EnvironmentFile').filter((f) => f !== PROBE && f !== RPC_ENV).join() === '-/etc/stp/alert.env,-/etc/pos/alert.env')
    // 09.12: a unit naming an absent credential file does not start, and on the host's systemd 255 an empty SetCredential=
    // does not save it. An alert unit that cannot start is silence, so the repository's alert units name no credential
    // of any kind: the token comes as one only through the host-only drop-in, written after the file (deployment/ALERTS.md).
    const credLines = units[name].split('\n').filter((l) => /^\s*(LoadCredential|LoadCredentialEncrypted|ImportCredential|SetCredential|SetCredentialEncrypted)\s*=/.test(l))
    check(`${name}: ...names no credential file, so it starts on a host without one`, credLines.length === 0, credLines.join(' | '))
  }
  {
    // The host step that adds the credential: it refuses to write the drop-in without a non-empty token file, the
    // drop-in names exactly that file under the name alert.mjs reads, and it covers the three units that alert.
    const doc = fs.readFileSync(path.join(ROOT, 'deployment', 'ALERTS.md'), 'utf8')
    const step = (doc.match(/```sh\n(\s*install -d -m 0755 \/etc\/pos[\s\S]*?)```/) || [])[1] || ''
    const write = step.indexOf("> /etc/pos/alert-telegram-token"), guard = step.indexOf('test -s /etc/pos/alert-telegram-token ||'), dropin = step.indexOf('alert-token.conf')
    check('ALERTS.md: the drop-in is written only after the token file, and only when that file is not empty', write > 0 && guard > write && dropin > guard && /test -s \/etc\/pos\/alert-telegram-token \|\| \{ echo [^}]*exit 1; \}/.test(step))
    check('...it names that file under the credential name the alert code reads, for the four units that alert, then reloads systemd', /printf '\[Service\]\\nLoadCredential=alert-telegram-token:\/etc\/pos\/alert-telegram-token\\n' > \/etc\/systemd\/system\/\$u\.d\/alert-token\.conf/.test(step) && /for u in stp-health\.service stp-alert@\.service stp-invariants\.service stp-paid-alert\.service; do/.test(step) && step.indexOf('systemctl daemon-reload') > dropin)
    check('...and says to remove the drop-ins before the file, never the file alone', /Never remove `\/etc\/pos\/alert-telegram-token` while the drop-in is there/.test(doc) && /remove the drop-ins first/.test(doc))
  }
  {
    const { alertToken, ALERT_TOKEN_CREDENTIAL } = await import('../scripts/lib/alert.mjs')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-cred-'))
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-cred-'))
    fs.writeFileSync(path.join(dir, ALERT_TOKEN_CREDENTIAL), 'FROM-CRED\n')
    fs.writeFileSync(path.join(empty, ALERT_TOKEN_CREDENTIAL), '')
    check('the alert token is read from the credential first, by the name the units hand it under', ALERT_TOKEN_CREDENTIAL === 'alert-telegram-token' && alertToken({ CREDENTIALS_DIRECTORY: dir, STP_ALERT_TELEGRAM_TOKEN: 'FROM-ENV' }) === 'FROM-CRED')
    check('...and from the environment only while the credential is empty or absent (no drop-in)', alertToken({ CREDENTIALS_DIRECTORY: empty, STP_ALERT_TELEGRAM_TOKEN: 'FROM-ENV' }) === 'FROM-ENV' && alertToken({ STP_ALERT_TELEGRAM_TOKEN: 'FROM-ENV' }) === 'FROM-ENV' && alertToken({}) === '')
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(empty, { recursive: true, force: true })
  }
  // The owner's keyed RPC nodes (09.12): /etc/pos/rpc.env, optional, read by systemd for exactly the units that ask a
  // chain node. Not stp-anchor-mirror: a keyed node there would take its operator out of the anchor's witnesses.
  const rpcd = Object.entries(units).filter(([, t]) => values(t, 'EnvironmentFile').includes(RPC_ENV)).map(([n]) => n).sort()
  check('the RPC file reaches exactly the units that ask a chain node, optional (a leading -), never on a command line', rpcd.join() === 'stp-health.service,stp-impostors.service,stp-mirror.service,stp-peg.service,stp-web.service' && Object.values(units).every((t) => !/^EnvironmentFile=\/etc\/pos\/rpc\.env$/m.test(t) && !/(STP_RPC_|STP_LOGS_RPC_)[A-Z]+=https?:/.test(t.replace(/^#.*$/gm, ''))), rpcd.join())
  check('...each unit given it still hides /etc/pos from its process: only systemd reads the file', rpcd.every((n) => values(units[n], 'InaccessiblePaths').join(' ').split(/\s+/).includes('-/etc/pos')))
  check('...and the stp-anchor-mirror keeps it out', !values(units['stp-anchor-mirror.service'], 'EnvironmentFile').includes(RPC_ENV))
  // The site asks no log range and reads no Robinhood mirror (outside review, 09.12): those values of the file are the
  // collectors' and are unset for it; the nodes it does ask (STP_RPC_*, the B20 pair's STP_LOGS_RPC_BASE) stay.
  const unsetWeb = values(units['stp-web.service'], 'UnsetEnvironment').join(' ').split(/\s+/).filter(Boolean)
  check('stp-web: the log ranges and the Robinhood logs node unset, its own nodes kept', ['STP_LOGS_RANGE_BASE', 'STP_LOGS_RANGE_ROBINHOOD', 'STP_LOGS_RPC_ROBINHOOD'].every((v) => unsetWeb.includes(v)) && !unsetWeb.some((v) => /^(STP_RPC_|STP_LOGS_RPC_BASE$|STP_VERIFY_RPC_)/.test(v)), unsetWeb.join())
  check('...and nothing the site runs reads a log range', fs.readdirSync(path.join(ROOT, 'apps')).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).every((f) => !/logsRangeOf|mirrorRangeOf|buysLogsRange|STP_LOGS_RANGE_/.test(fs.readFileSync(path.join(ROOT, 'apps', f), 'utf8'))))
  const probed = Object.entries(units).filter(([, t]) => values(t, 'EnvironmentFile').includes(PROBE)).map(([n]) => n).sort()
  check('the probe key reaches only the two units that ask the site, by EnvironmentFile, never in a command line', probed.join() === 'stp-health.service,stp-invariants.service' && Object.values(units).every((t) => !/STP_PROBE_KEY=/.test(t.replace(/^#.*$/gm, ''))), probed.join())
  // Signed verdicts (17.12, test stage): the switch reaches only the site, optional; the key is never in a unit's text
  // and never a required credential in the repository's units (a host drop-in hands it over, so a missing file cannot
  // stop the site).
  const switched = Object.entries(units).filter(([, t]) => values(t, 'EnvironmentFile').some((f) => /signed-verdicts\.env$/.test(f))).map(([n]) => n).sort()
  check('the signing switch reaches only stp-web, optional, and no unit carries the signer key or its credential', switched.join() === 'stp-web.service' && values(units['stp-web.service'], 'EnvironmentFile').includes('-/etc/pos/signed-verdicts.env') && words(units['stp-web.service'], 'InaccessiblePaths').includes('-/etc/pos') && Object.values(units).every((t) => !/STP_VERDICT_KEY=|pos-testnet-signer/.test(t.replace(/^#.*$/gm, ''))), switched.join())
  check('stp-invariants: runs the live check against the site itself, and tells what it finds', /^ExecStart=\/usr\/bin\/node scripts\/stocks\/live-invariants\.mjs --site http:\/\/127\.0\.0\.1:3005\/stocks --alert$/m.test(units['stp-invariants.service'] || '') && /^OnFailure=stp-alert@%n\.service$/m.test(units['stp-invariants.service'] || ''))
  const invTimer = fs.readFileSync(path.join(UNITS_DIR, 'stp-invariants.timer'), 'utf8')
  check('stp-invariants.timer: daily, before the morning message, starts its own service, never made up at boot', values(invTimer, 'OnCalendar').join() === '*-*-* 04:30:00' && values(invTimer, 'Unit').join() === 'stp-invariants.service' && values(invTimer, 'WantedBy').join() === 'timers.target' && !/^Persistent=true/m.test(invTimer))
  // The run's own budget (live-invariants.mjs --budget-min, default 100) ends inside the unit's timeout, so it alerts.
  check('...and the run ends inside the unit\'s timeout', values(units['stp-invariants.service'], 'TimeoutStartSec').join() === '2h' && /opt\('budget-min', '100'\)/.test(fs.readFileSync(path.join(ROOT, 'scripts', 'stocks', 'live-invariants.mjs'), 'utf8')))
}

console.log('the script defaults')
{
  check('our data root is /var/lib/pos/<chain>', POS_DATA_ROOT.base === '/var/lib/pos/base' && POS_DATA_ROOT.robinhood === '/var/lib/pos/robinhood' && dataRoot('base', { env: {} }) === '/var/lib/pos/base')
  check('the token dataset is a separate, explicit default with its own env', TOKEN_DATASET.base === '/var/lib/stp/base' && tokenDataset('robinhood', { env: { POS_TOKEN_DATASET_ROBINHOOD: '/x' } }) === '/x' && tokenDataset('base', { arg: '/y', env: { POS_TOKEN_DATASET_BASE: '/x' } }) === '/y' && tokenDataset('base', { env: {} }) === '/var/lib/stp/base')
  check('the read contract names its files and fields', Object.keys(TOKEN_DATASET_FIELDS).join() === 'static/token-static-,deployers/token-deployer-' && Object.keys(TOKEN_DATASET_FIELDS['static/token-static-']).sort().join() === 'deployer,name,observed_at,symbol,token_address')
  // Every source file (tests aside) that names /var/lib/stp/<chain> as a path does it only through data-roots.mjs.
  const files = []
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name.startsWith('.') || e.name === 'node_modules') continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(mjs|js|sh)$/.test(e.name) && !/\.test\.mjs$/.test(e.name)) files.push(p) } }
  for (const d of ['apps', 'scripts', 'evm']) walk(path.join(ROOT, d))
  const code = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|#|\*)/.test(l)).join('\n')
  const naming = files.filter((f) => /['"`]\/var\/lib\/stp\//.test(code(f))).map((f) => path.relative(ROOT, f).split(path.sep).join('/'))
  check('no script or app defaults to /var/lib/stp/<chain> except the token dataset in data-roots.mjs', naming.join() === 'scripts/stocks/data-roots.mjs', naming.join())
  const rootHome = files.filter((f) => /['"`]\/root(\/|['"`])/.test(code(f))).map((f) => path.relative(ROOT, f))
  check('no script or app names /root', rootHome.length === 0, rootHome.join())
  const web = fs.readFileSync(path.join(ROOT, 'apps', 'stocks-web.mjs'), 'utf8')
  check('the site defaults to /var/lib/pos', /STOCKS_ROOT_BASE \|\| '\/var\/lib\/pos\/base'/.test(web) && /STOCKS_ROOT_ROBINHOOD \|\| '\/var\/lib\/pos\/robinhood'/.test(web))
  // passport.mjs and passport-mcp.mjs read no root: they ask the site (security audit, 08.12).
  for (const s of ['impostor-list', 'impostor-census', 'health-check', 'stock-peg']) {
    check(`scripts/stocks/${s}.mjs takes its roots from data-roots.mjs`, /data-roots\.mjs/.test(fs.readFileSync(path.join(ROOT, 'scripts', 'stocks', s + '.mjs'), 'utf8')))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
