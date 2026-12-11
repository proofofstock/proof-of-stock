// scripts/lock-weights.mjs: how long each mutation lock takes in CI, measured from the lock jobs' own logs.
//
// scripts/run-locks.mjs splits the locks into shards by these weights, so each shard gets about the same time. A split
// by count (every n-th lock) gave shards a third apart, because the locks differ by more than a hundred times: a lock
// on a browser page or on the simulate_buy suite takes minutes, most take seconds.
//
// Run: gh api repos/<owner>/<repo>/actions/jobs/<job id>/logs > job.log   (for several lock jobs, any shard, any end)
//      node scripts/lock-weights.mjs job1.log job2.log ... > scripts/lock-weights.json
//
// A lock's time is the gap between its result line and the line before it (the step's start for the first), and its
// weight is the median over the logs that hold it. A cancelled job's log counts too, up to where it was cut. A lock
// the logs do not hold yet is priced by its suite's measured time per run, times its runs (scripts/run-locks.mjs).
import fs from 'node:fs'
import { isEntryPoint } from './lib/invoked-directly.mjs'

export const runnerKey = (manifest) => manifest.runner.slice(1).join(' ')

/** Seconds per lock from one job log's text: { 'x.mutations.json': s }. */
export function lockSecondsOf (log) {
  const out = {}
  let prev = null
  for (const raw of String(log).split('\n')) {
    const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) (.*)$/.exec(raw.replace(/\r$/, ''))
    if (!m) continue
    const ts = Date.parse(m[1])
    if (/^##\[group\]Run npm run locks/.test(m[2])) { prev = ts; continue }
    const l = /^(?:ok {3}|FAIL )(\S+\.mutations\.json)/.exec(m[2])
    if (l && prev != null) { out[l[1]] = (ts - prev) / 1000; prev = ts }
  }
  return out
}

const median = (a) => { const b = [...a].sort((x, y) => x - y); return b.length % 2 ? b[(b.length - 1) / 2] : (b[b.length / 2 - 1] + b[b.length / 2]) / 2 }

/** The weight table from job logs and the manifests on disk. */
export function weightsFrom (logs, manifests) {
  const seen = {}
  let used = 0
  for (const log of logs) {
    const one = Object.entries(lockSecondsOf(log))
    if (one.length) used++
    for (const [k, s] of one) (seen[k] ||= []).push(s)
  }
  const lock_s = {}
  const perRun = {}
  for (const [f, mf] of Object.entries(manifests)) {
    if (!seen[f]) continue
    lock_s[f] = Math.round(median(seen[f]))
    ;(perRun[runnerKey(mf)] ||= []).push(median(seen[f]) / (mf.mutations.length + 1))
  }
  const per_run_s = Object.fromEntries(Object.entries(perRun).sort().map(([k, v]) => [k, Math.round(median(v) * 10) / 10]))
  return { logs: used, lock_s: Object.fromEntries(Object.entries(lock_s).sort()), per_run_s }
}

if (isEntryPoint(import.meta.url)) {
  const files = process.argv.slice(2)
  if (!files.length) { console.error('usage: node scripts/lock-weights.mjs job.log ... > scripts/lock-weights.json'); process.exit(2) }
  const manifests = {}
  for (const f of fs.readdirSync('tests/locks').filter((x) => x.endsWith('.mutations.json'))) manifests[f] = JSON.parse(fs.readFileSync('tests/locks/' + f, 'utf8'))
  const w = weightsFrom(files.map((f) => fs.readFileSync(f, 'utf8')), manifests)
  process.stdout.write(JSON.stringify({ _how: 'node scripts/lock-weights.mjs <lock job logs>; seconds on the CI runners, medians', ...w }, null, 1) + '\n')
}
