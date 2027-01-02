// The lock shards CI runs in parallel must cover every lock exactly once: none dropped, none run twice.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { lockWeights, planShards } from './run-locks.mjs'
import { lockSecondsOf } from './lock-weights.mjs'
let bad = 0
const check = (name, ok, extra = '') => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '  ' + extra)); if (!ok) bad++ }
const list = (...a) => {
  const r = spawnSync(process.execPath, ['scripts/run-locks.mjs', '--list', ...a], { encoding: 'utf8' })
  return { status: r.status, names: r.stdout.trim().split('\n').filter(Boolean) }
}
const all = fs.readdirSync('tests/locks').filter((f) => f.endsWith('.mutations.json')).sort()
check('the whole list is every lock file', JSON.stringify(list().names) === JSON.stringify(all))
for (const n of [2, 3, 4, 5]) {
  const parts = Array.from({ length: n }, (_, i) => list('--shard', `${i + 1}/${n}`).names)
  const joined = parts.flat().sort()
  check(`${n} shards cover every lock exactly once`, JSON.stringify(joined) === JSON.stringify(all), `${joined.length} of ${all.length}`)
}
// The split is by measured time (scripts/lock-weights.json): shards end within one lock's time of each other, so no
// shard is left with the slow locks while another idles (09-11.12, split by count: about 39 / 31 / 36 / 43 minutes).
{
  const manifests = Object.fromEntries(all.map((f) => [f, JSON.parse(fs.readFileSync('tests/locks/' + f, 'utf8'))]))
  const table = JSON.parse(fs.readFileSync('scripts/lock-weights.json', 'utf8'))
  const w = lockWeights(all, manifests, table)
  check('every lock has a positive weight', w.every((x) => x > 0))
  // A lock that was removed or renamed takes its weight with it: a stale row only misleads the next reader of the table.
  const stale = Object.keys(table.lock_s || {}).filter((f) => !all.includes(f))
  check('the table weighs no lock that no longer exists', stale.length === 0, stale.join(' '))
  for (const n of [2, 4, 6]) {
    const plan = planShards(all, w, n)
    const s = plan.map((p) => p.seconds)
    check(`${n} weighted shards are within the heaviest lock of each other`, Math.max(...s) - Math.min(...s) <= Math.max(...w) + 1e-9, s.map((x) => (x / 60).toFixed(1)).join(' / '))
  }
  // A lock the table has not measured is priced by its own suite, not by the average lock: a new heavy lock must not
  // land on a shard as if it were a light one (the full-run gate in another repository learned this on 09.12).
  const known = Object.keys(table.per_run_s)[0]
  const fresh = { runner: ['node', ...known.split(' ')], mutations: [{}, {}, {}] }
  check('an unmeasured lock weighs its runs times the time per run of its suite',
    lockWeights(['new.mutations.json'], { 'new.mutations.json': fresh }, table)[0] === 4 * table.per_run_s[known])
  check('a lock the table measured weighs what was measured',
    lockWeights([all[0]], manifests, { lock_s: { [all[0]]: 42 }, per_run_s: {} })[0] === 42)
  const jobs = [1, 2, 3, 4].map((i) => list('--shard', `${i}/4`).names.join())
  check('the shard a job runs is the one the weighted plan gives it', JSON.stringify(jobs) === JSON.stringify(planShards(all, w, 4).map((p) => p.files.join())))
  const same = planShards(all, w, 4).map((p) => p.files.join()).join('|') === planShards([...all].reverse(), [...w].reverse(), 4).map((p) => p.files.join()).join('|')
  check('the plan does not depend on the order the locks are read in', same)
}
// The weight of a lock is read from a job log: the gap to the line before, the step's start for the first lock.
{
  const log = ['2026-12-11T07:00:00.0000000Z ##[group]Run npm run locks -- --shard 1/4',
    '2026-12-11T07:00:01.0000000Z shard 1/4: 2 locks, about 1.0 min by scripts/lock-weights.json',
    '2026-12-11T07:00:10.0000000Z ok   a.mutations.json  3/3 caught',
    '2026-12-11T07:01:10.0000000Z FAIL b.mutations.json  1/2 caught'].join('\r\n')
  check('a job log gives each lock the time since the line before it', JSON.stringify(lockSecondsOf(log)) === JSON.stringify({ 'a.mutations.json': 10, 'b.mutations.json': 60 }), JSON.stringify(lockSecondsOf(log)))
}
for (const a of ['0/2', '3/2', '1/0', 'x', '']) check(`--shard ${a || '(empty)'} is refused`, list('--shard', a).status === 2)
// This repository's CI must list shards 1..n of the same n, or some locks never run there. Here that is the private
// workflow; in the exported copy, the public one, so the labels name neither and the lock on this file holds in both.
const ci = fs.readFileSync('.github/workflows/ci.yml', 'utf8')
const shards = [...ci.matchAll(/shard: \[([^\]]*)\]/g)].map((m) => m[1].split(',').map((s) => s.trim().replace(/['"]/g, '')))
check("this repository's CI has one lock-shard matrix", shards.length === 1, JSON.stringify(shards))
if (shards.length === 1) {
  const n = shards[0].length
  check('its shards are 1/n..n/n', JSON.stringify(shards[0]) === JSON.stringify(Array.from({ length: n }, (_, i) => `${i + 1}/${n}`)), JSON.stringify(shards[0]))
}
// The private workflow (the self-hosted runners): a PR closed or merged cancels its branch's run, by a
// closed event in the same concurrency group whose own jobs do nothing. The public copy's hosted runners need no such
// step, and its workflow (scripts/export-public.sh) has none.
if (/self-hosted/.test(ci)) {
  const types = /pull_request:\s*\n\s*(?:#[^\n]*\n\s*)*types: \[([^\]]*)\]/.exec(ci)
  check("this repository's CI starts a run when a PR closes, so the run still going on its branch is cancelled", !!types && types[1].split(',').map((x) => x.trim()).includes('closed') && /concurrency:\s*\n\s*group: ci-\$\{\{ github\.ref \}\}\s*\n\s*cancel-in-progress: true/.test(ci), types ? types[1] : 'no types')
  const jobs = ci.slice(ci.indexOf('\njobs:')).split(/\n {2}(?=[a-z][a-z0-9_-]*:\n)/).slice(1)
  const SHORT_IF = "\n    if: github.event_name == 'pull_request' && github.event.action != 'closed'\n"
  const FULL_IF = "\n    if: github.event_name == 'workflow_dispatch' && inputs.full\n"
  const short = jobs.find((j) => j.startsWith('short:')) || ''
  const test = jobs.find((j) => j.startsWith('test:')) || ''
  const locks = jobs.find((j) => j.startsWith('locks:')) || ''
  check("...and every job of that closing run is skipped, never run on a closed PR", jobs.length === 3 && short.includes(SHORT_IF) && test.includes(FULL_IF) && locks.includes(FULL_IF), jobs.map((j) => j.split(':')[0]).join(' '))
  // The short run is the pull request's; the whole suite and the locks run only when asked for (workflow_dispatch).
  check("this repository's CI keeps the whole suite and the locks reachable by workflow_dispatch (input full)", /\n {2}workflow_dispatch:\n {4}inputs:\n {6}full:\n(?: {8}[^\n]*\n)*? {8}type: boolean\n/.test(ci) && /\n {6}- run: npm test\n/.test(test) && /\n {6}- run: npm run locks -- --shard /.test(locks))
  check("this repository's CI runs nothing on a push and nothing on a schedule", !/\n {2}(push|schedule):/.test(ci))
  check("this repository's short job runs the export check, the type check and the private checks", ['bash scripts/export-public.sh --check', 'node scripts/typecheck.mjs', 'node scripts/private-checks.mjs'].every((c) => short.includes('\n      - run: ' + c + '\n')) && !/\n {4,8}continue-on-error:/.test(short) && !/\n {8}if:/.test(short), short.slice(0, 300))
  // The list of untyped modules only shrinks (scripts/ts-ratchet.mjs): compared with the parent's, which a checkout of
  // one commit does not have. The rest of the ratchet runs in npm test, in both workflows.
  for (const [name, job, step, before] of [['short', short, /\n {6}- run: node scripts\/ts-ratchet\.mjs --base HEAD\^1\n(?: {8}[^\n]*\n)*/, '- run: npm ci'], ['test', test, /\n {6}- name: [^\n]*\n(?: {8}[^\n]*\n)*? {8}run: node scripts\/ts-ratchet\.mjs --base HEAD\^1\n(?: {8}[^\n]*\n)*/, '- run: npm test']]) {
    const found = (step.exec(job) || [''])[0]
    check(`this repository's ${name} job checks out the parent too and compares the untyped list with it`, /\n {6}- uses: actions\/checkout@[^\n]*\n {8}with:\n(?: {10}[^\n]*\n)*? {10}fetch-depth: 2\b/.test(job) && found.length > 0 && job.indexOf('ts-ratchet.mjs --base') < job.indexOf(before), job.slice(0, 300))
    // ...and nothing lets that step pass when it fails, or skips it.
    check(`...and the ${name} job's step can neither be skipped nor fail softly: no if, no continue-on-error`, found.length > 0 && !/\n {8}(?:if|continue-on-error):/.test(found), found)
  }
}
// Both CI files (this repository's workflow and the public one written by export-public.sh) give every lock shard 30 minutes
// and run at least ten of them (08.12: two shards of 20 min were cancelled when the suite grew; 11.12: four shards of
// about 27 min of work each, after the stop at the required line, left too little room on a busy host; 17.12: six
// shards of about 27 min were cut off at 30 once the locks had grown). The weighted plan for the shards a file runs
// must fit its limit with room for a lock taking 1.7 times as long on a busy host, the median spread measured in CI.
const busy = 1.7
const plannedMax = (n) => {
  const manifests = Object.fromEntries(all.map((f) => [f, JSON.parse(fs.readFileSync('tests/locks/' + f, 'utf8'))]))
  return Math.max(...planShards(all, lockWeights(all, manifests, JSON.parse(fs.readFileSync('scripts/lock-weights.json', 'utf8'))), n).map((p) => p.seconds))
}
const pub = fs.readFileSync('scripts/export-public.sh', 'utf8')
for (const [label, text] of [["this repository's CI", ci], ['the public CI', pub]]) {
  const m = /locks:[\s\S]*?timeout-minutes: (\d+)/.exec(text)
  check(`${label} gives a lock shard at least 30 minutes`, !!m && +m[1] >= 30, m ? m[1] : 'no locks job')
  const sh = /shard: \[([^\]]*)\]/.exec(text)
  check(`${label} runs at least ten lock shards`, !!sh && sh[1].split(',').length >= 10, sh ? sh[1] : 'no matrix')
  check(`${label}: its largest shard, by the measured weights, fits the limit with room for a busy host`, !!m && !!sh && plannedMax(sh[1].split(',').length) * busy <= +m[1] * 60, m && sh ? `${(plannedMax(sh[1].split(',').length) / 60).toFixed(1)} min x ${busy} vs ${m[1]}` : '')
  check(`${label} keeps cancel-in-progress`, /cancel-in-progress: true/.test(text))
  // One red shard must not cancel the others: a lock let through in one would hide what the rest say (09.12).
  check(`${label} lets every lock shard finish (fail-fast: false)`, /locks:[\s\S]*?fail-fast: false/.test(text))
}
// Every lock still lands: each mutation's `find` occurs in its target as often as it declares. A change that moves a
// locked line without its lock is caught here, in seconds, by the test job of its own pull request, not by the lock
// shards after the merge (09.12: #451 and #453 left fourteen mutations aimed at lines that were no longer there).
const stale = []
for (const f of all) {
  let j
  try { j = JSON.parse(fs.readFileSync('tests/locks/' + f, 'utf8')) } catch (e) { stale.push(`${f}: unreadable`); continue }
  for (const m of j.mutations || []) {
    const t = m.target || j.target
    let src
    try { src = fs.readFileSync(t, 'utf8').replace(/\r\n/g, '\n') } catch (_) { stale.push(`${f}: no target ${t}`); continue }
    const n = src.split(String(m.find).replace(/\r\n/g, '\n')).length - 1
    if (n !== (m.occurrences || 1)) stale.push(`${f} "${m.name}": found ${n} time(s) in ${t}`)
  }
}
check('every mutation of every lock still finds its line', stale.length === 0, stale.join('; '))
console.log(bad ?`\n${bad} failed` : '\nall passed')
process.exit(bad ? 1 : 0)
