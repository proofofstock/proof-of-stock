// Run every mutation lock: each breaks the code on purpose and requires its test to go red.
// --shard i/n runs the i-th of n shards (1-based); the n shards together run each lock exactly once. --list prints the
// chosen lock files and runs nothing; --plan prints every shard's estimated minutes and runs nothing.
//
// THE SHARDS ARE SPLIT BY MEASURED TIME, NOT BY COUNT. Every n-th lock used to go to the same shard, and the locks
// differ by more than a hundred times (a browser page lock takes minutes, most take seconds): on 09-11.12 the four
// shards came out at about 39 / 31 / 36 / 43 minutes of work for a 30-minute limit, and three in four lock jobs were
// cancelled. Each lock now weighs its median time in CI (scripts/lock-weights.json, made by scripts/lock-weights.mjs
// from the jobs' own logs); one the table does not hold yet weighs its runs times its suite's time per run. The
// heaviest lock goes first, each to the lightest shard so far: the shards end within one lock's time of each other.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { runnerKey } from './lock-weights.mjs'
import { isEntryPoint } from './lib/invoked-directly.mjs'

/** The weight of each lock in seconds, from the table, else from its suite's time per run, else the median per run. */
export function lockWeights (files, manifests, table) {
  const perRun = Object.values(table.per_run_s || {}).sort((a, b) => a - b)
  const fallback = perRun.length ? perRun[Math.floor(perRun.length / 2)] : 1
  return files.map((f) => {
    if (table.lock_s && table.lock_s[f] > 0) return table.lock_s[f]
    const m = manifests[f]
    const runs = (m && Array.isArray(m.mutations) ? m.mutations.length : 0) + 1
    const pr = m && Array.isArray(m.runner) && table.per_run_s ? table.per_run_s[runnerKey(m)] : undefined
    return runs * (pr > 0 ? pr : fallback)
  })
}

/** n shards of the sorted lock list, heaviest first into the lightest; ties go by name and lowest shard, so every job
 * computes the same plan. Returns [{ files, seconds }] in shard order. */
export function planShards (files, weights, n) {
  const order = files.map((f, i) => i).sort((a, b) => weights[b] - weights[a] || (files[a] < files[b] ? -1 : 1))
  const shards = Array.from({ length: n }, () => ({ files: [], seconds: 0 }))
  for (const i of order) {
    let k = 0
    for (let j = 1; j < n; j++) if (shards[j].seconds < shards[k].seconds) k = j
    shards[k].files.push(files[i]); shards[k].seconds += weights[i]
  }
  for (const s of shards) s.files.sort()
  return shards
}

function main () {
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
  const manifests = {}
  for (const f of all) { try { manifests[f] = JSON.parse(fs.readFileSync('tests/locks/' + f, 'utf8')) } catch (_) { /* the lock itself reports it */ } }
  // A missing or broken table splits by suite cost alone: still every lock exactly once, only less even.
  let table = {}
  try { table = JSON.parse(fs.readFileSync('scripts/lock-weights.json', 'utf8')) } catch (_) {}
  const plan = planShards(all, lockWeights(all, manifests, table), of)
  if (args.includes('--plan')) {
    plan.forEach((s, i) => console.log(`shard ${i + 1}/${of}: ${s.files.length} locks, about ${(s.seconds / 60).toFixed(1)} min`))
    process.exit(0)
  }
  const locks = plan[shard - 1].files
  if (args.includes('--list')) { console.log(locks.join('\n')); process.exit(0) }
  console.log(`shard ${shard}/${of}: ${locks.length} locks, about ${(plan[shard - 1].seconds / 60).toFixed(1)} min by scripts/lock-weights.json`)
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
}

if (isEntryPoint(import.meta.url)) main()
