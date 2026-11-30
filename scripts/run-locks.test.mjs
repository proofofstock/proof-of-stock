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
for (const n of [2, 3, 5]) {
  const parts = Array.from({ length: n }, (_, i) => list('--shard', `${i + 1}/${n}`).names)
  const joined = parts.flat().sort()
  check(`${n} shards cover every lock exactly once`, JSON.stringify(joined) === JSON.stringify(all), `${joined.length} of ${all.length}`)
  check(`${n} shards are within one lock of each other`, Math.max(...parts.map((p) => p.length)) - Math.min(...parts.map((p) => p.length)) <= 1)
}
for (const a of ['0/2', '3/2', '1/0', 'x', '']) check(`--shard ${a || '(empty)'} is refused`, list('--shard', a).status === 2)
// The private CI's matrix must list shards 1..n of the same n, or some locks never run there.
const ci = fs.readFileSync('.github/workflows/ci.yml', 'utf8')
const shards = [...ci.matchAll(/shard: \[([^\]]*)\]/g)].map((m) => m[1].split(',').map((s) => s.trim().replace(/['"]/g, '')))
check('the private CI has one lock-shard matrix', shards.length === 1, JSON.stringify(shards))
if (shards.length === 1) {
  const n = shards[0].length
  check('its shards are 1/n..n/n', JSON.stringify(shards[0]) === JSON.stringify(Array.from({ length: n }, (_, i) => `${i + 1}/${n}`)), JSON.stringify(shards[0]))
}
console.log(bad ? `\n${bad} failed` : '\nall passed')
process.exit(bad ? 1 : 0)
