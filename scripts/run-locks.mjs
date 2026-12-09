// Run every mutation lock: each breaks the code on purpose and requires its test to go red.
// --shard i/n runs every n-th lock starting at the i-th (1-based) of the sorted list, so n jobs together run each lock
// exactly once. --list prints the chosen lock files and runs nothing.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
const args = process.argv.slice(2)
let shard = 1, of = 1
const si = args.indexOf('--shard')
if (si >= 0) {
  const m = /^(\d+)\/(\d+)$/.exec(args[si + 1] || '')
  if (!m || +m[2] < 1 || +m[1] < 1 || +m[1] > +m[2]) { console.log('FAIL --shard wants i/n with 1 <= i <= n'); process.exit(2) }
  shard = +m[1]; of = +m[2]
}
const all = fs.readdirSync('tests/locks').filter((f) => f.endsWith('.mutations.json')).sort()
// No lock found is a broken runner (a moved directory, a renamed suffix), not a pass.
if (!all.length) { console.log('FAIL no mutation locks found'); process.exit(1) }
const locks = all.filter((_, i) => i % of === shard - 1)
if (args.includes('--list')) { console.log(locks.join('\n')); process.exit(0) }
let bad = 0
for (const l of locks) {
  const r = spawnSync(process.execPath, ['scripts/mutate-lock.mjs', 'tests/locks/' + l], { encoding: 'utf8' })
  const last = (r.stdout.trim().split('\n').pop() || '').trim()
  console.log((r.status === 0 ? 'ok   ' : 'FAIL ') + l + '  ' + last)
  // Which mutation, and why: a hosted runner's log is all there is to go on, and the count alone named none (09.12).
  if (r.status !== 0) {
    bad++
    for (const x of r.stdout.split('\n').filter((x) => /^\s*[\d.]+s FAIL \[/.test(x))) console.log('       ' + x.trim())
  }
}
console.log(`\n${locks.length - bad}/${locks.length} locks held` + (of > 1 ? ` (shard ${shard}/${of} of ${all.length})` : ''))
process.exit(bad ? 1 : 0)
