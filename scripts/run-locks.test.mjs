// The lock shards CI runs in parallel must cover every lock exactly once: none dropped, none run twice.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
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
  check(`${n} shards are within one lock of each other`, Math.max(...parts.map((p) => p.length)) - Math.min(...parts.map((p) => p.length)) <= 1)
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
// Both CI files (this repository's workflow and the public one written by export-public.sh) give every lock shard 30 minutes
// and run four of them (08.12: two shards of 20 min were cancelled by the timeout when the suite grew).
const pub = fs.readFileSync('scripts/export-public.sh', 'utf8')
for (const [label, text] of [["this repository's CI", ci], ['the public CI', pub]]) {
  const m = /locks:[\s\S]*?timeout-minutes: (\d+)/.exec(text)
  check(`${label} gives a lock shard at least 30 minutes`, !!m && +m[1] >= 30, m ? m[1] : 'no locks job')
  const sh = /shard: \[([^\]]*)\]/.exec(text)
  check(`${label} runs at least four lock shards`, !!sh && sh[1].split(',').length >= 4, sh ? sh[1] : 'no matrix')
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
