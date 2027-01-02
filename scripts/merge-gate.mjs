#!/usr/bin/env node
// @ts-check
// scripts/merge-gate.mjs: may this pull request head be merged? The CI half of the merge rule, as a command, so it is
// not memory. The merge script runs the copy on origin/main (never the pull request's own), so this file imports
// nothing of the repository.
//
//   node scripts/merge-gate.mjs --pr <n> --head <full sha> [--repo <checkout>]
//
// Every path: the pull request is no draft, the head is still its head and already contains origin/main (else merge
// main in and let both runs go again), and the short private run (job "short") of THIS pull request is green on that
// exact commit. A head that changes what CI or the export run (SENSITIVE, or package.json "scripts") needs the full
// private run too, and no rule can judge it: a person does. POS_GATE_ACK must name the full head sha, set only after
// the lead has seen the diff. Both are asked for before any of its code is run here. Then, by the label:
//   - no label: the public candidate (scripts/public-candidate.mjs) is green on the same tree the export of this head
//     builds, jobs test and every lock shard;
//   - label "security": the fix must not go public before it is live, so instead the full private run
//     (workflow_dispatch, input full) is green on that exact commit, jobs test and every lock shard.
// Green is a completed successful run in which no required job is missing, skipped or cancelled.
// Exit 0: may merge. Exit 1: refused, with the reason.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export const PUBLIC_REPOSITORY = 'proofofstock/proof-of-stock'
export const SECURITY_LABEL = 'security'
/** A change to one of these, or to .github/workflows/, changes what judges the change. */
export const SENSITIVE = ['scripts/export-public.sh', 'scripts/private-checks.mjs', 'scripts/run-tests.mjs', 'scripts/run-locks.mjs', 'scripts/mutate-lock.mjs', 'scripts/merge-gate.mjs', 'scripts/release.mjs', 'apps/stocks-articles-gate.mjs', 'scripts/lib/private-tmp.mjs', 'scripts/typecheck.mjs', 'scripts/ts-ratchet.mjs']

/**
 * @typedef {{ id: number, event: string, status: string, conclusion: string | null, head_sha: string, head_branch: string, created_at: string, head_commit?: { tree_id?: string }, pull_requests?: { number: number }[] }} Run
 * @typedef {{ name: string, status: string, conclusion: string | null }} Job
 * @typedef {{ headRefOid: string, state: string, isDraft: boolean, baseRefName: string, labels: { name: string }[] }} Pr
 * @typedef {{
 *   pr: (n: number) => Pr,
 *   containsMain: (head: string) => boolean,
 *   privateRuns: (head: string) => Run[],
 *   publicRuns: () => Run[],
 *   jobs: (where: 'private' | 'public', runId: number) => Job[],
 *   exported: (head: string) => { tree: string, ci: string },
 *   workflow: (head: string) => string,
 *   changed: (head: string) => string[],
 *   packageJson: (rev: 'main' | string) => string
 * }} Io
 */

class Refused extends Error {}
/** @param {string} why @returns {never} */
const refuse = (why) => { throw new Refused(why) }

/**
 * The job names a full run of this workflow must show green: test and every lock shard of its matrix.
 * @param {string} ci a ci.yml
 */
export function fullJobs (ci) {
  const m = /shard: \[([^\]]*)\]/.exec(ci)
  const shards = m ? m[1].split(',').map((s) => s.trim().replace(/['"]/g, '')) : []
  const n = shards.length
  if (!n || shards.some((s, i) => s !== `${i + 1}/${n}`)) refuse('the lock shard list of ci.yml is not 1/n..n/n: the required jobs cannot be named')
  return ['test', ...shards.map((s) => 'locks ' + s)]
}

/**
 * The run that speaks for these: the newest that was neither skipped nor cancelled (a closed pull request leaves such
 * runs behind, and they prove nothing either way). Newest red, or still running, is red, whatever was green before.
 * @param {Run[]} runs @param {Job['name'][]} required @param {(id: number) => Job[]} jobs @param {string} what
 * @returns {Run}
 */
export function greenRun (runs, required, jobs, what) {
  const newest = [...runs].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
    .find((r) => r.conclusion !== 'skipped' && r.conclusion !== 'cancelled')
  if (!newest) refuse(`${what}: ` + (runs.length ? 'every run was skipped or cancelled' : 'no run'))
  if (newest.status !== 'completed' || newest.conclusion !== 'success') refuse(`${what}: run ${newest.id} is ${newest.conclusion || newest.status}`)
  const have = jobs(newest.id)
  for (const name of required) {
    const named = have.filter((j) => j.name === name)
    if (!named.length) refuse(`${what}: run ${newest.id} has no job "${name}"`)
    const bad = named.find((j) => j.status !== 'completed' || j.conclusion !== 'success')
    if (bad) refuse(`${what}: run ${newest.id}, job "${name}" is ${bad.conclusion || bad.status}`)
  }
  return newest
}

/**
 * The changed files that decide how the change itself is judged.
 * @param {string} head @param {Io} io @returns {string[]}
 */
export function sensitive (head, io) {
  const files = io.changed(head)
  const hit = files.filter((f) => f.startsWith('.github/workflows/') || SENSITIVE.includes(f))
  const scripts = (/** @type {string} */ rev) => JSON.stringify(JSON.parse(io.packageJson(rev)).scripts || {})
  if (files.includes('package.json') && scripts('main') !== scripts(head)) hit.push('package.json (scripts)')
  return hit
}

/**
 * @param {{ pr: number, head: string, ack?: string }} ask ack: POS_GATE_ACK
 * @param {Io} io
 * @param {(line: string) => void} [log]
 * @returns {number} 0 may merge, 1 refused
 */
export function gate ({ pr, head, ack }, io, log = console.log) {
  try {
    if (!/^[0-9a-f]{40}$/.test(head)) refuse('--head must be a full commit id')
    const info = io.pr(pr)
    if (info.state !== 'OPEN') refuse(`pull request ${pr} is ${info.state}`)
    if (info.isDraft !== false) refuse(`draft PR = refused: pull request ${pr} is a draft`)
    if (info.baseRefName !== 'main') refuse(`pull request ${pr} targets ${info.baseRefName}, not main`)
    if (info.headRefOid !== head) refuse(`stale head: pull request ${pr} is at ${info.headRefOid.slice(0, 8)}, not ${head.slice(0, 8)}`)
    if (!io.containsMain(head)) refuse('stale head: origin/main is not in it. Merge main into the branch, then both runs again')
    const security = info.labels.some((l) => l.name.toLowerCase() === SECURITY_LABEL)
    log('merge gate: PATH ' + (security ? `SECURITY (label "${SECURITY_LABEL}"): short and full private runs, no public candidate` : 'PUBLIC CANDIDATE (no security label): short private run and the candidate of the same tree'))

    const runs = io.privateRuns(head).filter((r) => r.head_sha === head)
    const jobs = (/** @type {'private' | 'public'} */ where) => (/** @type {number} */ id) => io.jobs(where, id)
    // Two pull requests can share a head commit; only this one's run compared it with this one's base.
    const own = runs.filter((r) => r.event === 'pull_request' && (r.pull_requests || []).some((p) => p.number === pr))
    const short = greenRun(own, ['short'], jobs('private'), `short private run of pull request ${pr}`)
    log(`  short private run ${short.id}: green`)

    // Before anything of the head runs on this machine (its export script, below).
    const judges = sensitive(head, io)
    if (judges.length) log('  HUMAN-JUDGED: it changes what CI or the export run, so the rule cannot judge it alone. A full private run and an acknowledgement are required too:\n' + judges.map((f) => '    ' + f).join('\n'))
    if (security || judges.length) {
      const full = greenRun(runs.filter((r) => r.event === 'workflow_dispatch'), fullJobs(io.workflow(head)), jobs('private'), 'full private run (gh workflow run ci.yml --ref <branch> -f full=true)')
      log(`  full private run ${full.id}: green`)
    }
    if (judges.length) {
      if (ack !== head) refuse(`no acknowledgement of this head: after the lead has seen the diff, run with POS_GATE_ACK=${head}`)
      log('  acknowledged for this head (POS_GATE_ACK)')
    }
    if (!security) {
      const copy = io.exported(head)
      const same = io.publicRuns().filter((r) => r.event === 'push' && (r.head_branch === 'main' || r.head_branch.startsWith('candidate/')) && r.head_commit?.tree_id === copy.tree)
      const pub = greenRun(same, fullJobs(copy.ci), jobs('public'), `public run on the exported tree ${copy.tree.slice(0, 8)} (scripts/public-candidate.mjs; a security fix gets no candidate: label the PR "${SECURITY_LABEL}" instead)`)
      log(`  public run ${pub.id} on ${pub.head_branch}, tree ${copy.tree.slice(0, 8)}: green`)
    }
    log('merge gate: OK ' + head)
    return 0
  } catch (e) {
    // Whatever could not be read is a refusal, never a pass.
    log('merge gate: REFUSED: ' + (e instanceof Error ? e.message : String(e)))
    return 1
  }
}

/** @param {string} repo the checkout of the private repository @returns {Io} */
export function realIo (repo) {
  const env = { ...process.env }
  for (const k of ['GH_REPO', 'GH_HOST', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k]
  /** @param {string} cmd @param {string[]} args @param {string} [cwd] */
  const exec = (cmd, args, cwd = repo) => spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 1 << 28 })
  /** @param {string} cmd @param {string[]} args @param {string} [cwd] */
  const out = (cmd, args, cwd) => {
    const r = exec(cmd, args, cwd)
    if (r.status !== 0) refuse(`${cmd} ${args.slice(0, 2).join(' ')} failed: ${String(r.stderr || r.error).trim().split('\n').pop()}`)
    return r.stdout
  }
  const api = (/** @type {string} */ url) => JSON.parse(out('gh', ['api', '--hostname', 'github.com', url]))
  // gh fills {owner}/{repo} from the checkout's origin.
  const base = { private: 'repos/{owner}/{repo}', public: 'repos/' + PUBLIC_REPOSITORY }
  const runsOf = (/** @type {string} */ url) => /** @type {Run[]} */ (api(url).workflow_runs)
  return {
    pr: (n) => JSON.parse(out('gh', ['pr', 'view', String(n), '--json', 'headRefOid,state,isDraft,baseRefName,labels'])),
    containsMain: (head) => {
      const r = exec('git', ['merge-base', '--is-ancestor', 'refs/remotes/origin/main', head])
      if (r.status !== 0 && r.status !== 1) refuse('git could not compare the head with origin/main')
      return r.status === 0
    },
    privateRuns: (head) => runsOf(`${base.private}/actions/workflows/ci.yml/runs?head_sha=${head}&per_page=100`),
    publicRuns: () => runsOf(`${base.public}/actions/workflows/ci.yml/runs?event=push&per_page=100`),
    jobs: (where, id) => {
      const r = api(`${base[where]}/actions/runs/${id}/jobs?filter=latest&per_page=100`)
      if (r.total_count > r.jobs.length) refuse(`run ${id} has more jobs than one page`)
      return r.jobs
    },
    workflow: (head) => out('git', ['show', head + ':.github/workflows/ci.yml']),
    changed: (head) => out('git', ['diff', '--name-only', '--no-renames', '-z', 'refs/remotes/origin/main', head]).split('\0').filter(Boolean),
    packageJson: (rev) => out('git', ['show', (rev === 'main' ? 'refs/remotes/origin/main' : rev) + ':package.json']),
    // The same export script on the same commit as scripts/public-candidate.mjs runs: the candidate's tree.
    exported: (head) => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-gate-'))
      try {
        const script = path.join(tmp, 'export-public.sh')
        fs.writeFileSync(script, out('git', ['show', head + ':scripts/export-public.sh']))
        const dest = path.join(tmp, 'public')
        // Forward slashes: tar -C and the script read the paths inside bash.
        const slashed = (/** @type {string} */ p) => p.split(path.sep).join('/')
        out('bash', [slashed(script), slashed(dest), head])
        return { tree: out('git', ['rev-parse', 'HEAD^{tree}'], dest).trim(), ci: fs.readFileSync(path.join(dest, '.github/workflows/ci.yml'), 'utf8') }
      } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
    }
  }
}

/** @param {string[]} argv */
function main (argv) {
  const o = { pr: 0, head: '', repo: process.cwd() }
  for (let i = 0; i < argv.length; i += 2) {
    const [a, v] = [argv[i], argv[i + 1]]
    if (a === '--pr') o.pr = Number(v)
    else if (a === '--head') o.head = v || ''
    else if (a === '--repo') o.repo = v || ''
    else { console.log('merge gate: REFUSED: unknown option ' + a); return 1 }
  }
  if (!Number.isInteger(o.pr) || o.pr < 1 || !o.repo) { console.log('usage: merge-gate.mjs --pr <n> --head <full sha> [--repo <checkout>]'); return 1 }
  return gate({ ...o, ack: process.env.POS_GATE_ACK }, realIo(o.repo))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)))
