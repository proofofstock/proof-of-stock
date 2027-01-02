// @ts-check
// scripts/merge-gate.test.mjs: the merge rule's red cases, with gh and git stood in for.
// Run: node scripts/merge-gate.test.mjs
import { fullJobs, gate } from './merge-gate.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {boolean} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const HEAD = 'a'.repeat(40), OTHER = 'b'.repeat(40), TREE = 'c'.repeat(40)
const CI = "    shard: ['1/3', '2/3', '3/3']\n"
const FULL = ['test', 'locks 1/3', 'locks 2/3', 'locks 3/3']
/** @param {number} id @param {string} event @param {Partial<import('./merge-gate.mjs').Run>} [more] */
const runOf = (id, event, more) => ({ id, event, status: 'completed', conclusion: 'success', head_sha: HEAD, head_branch: 'candidate/x', created_at: `2027-01-02T00:00:${String(id % 60).padStart(2, '0')}Z`, head_commit: { tree_id: TREE }, pull_requests: [{ number: 7 }], ...more })
/** @param {string[]} names @param {Record<string, string>} [not] */
const jobsOf = (names, not = {}) => names.map((name) => ({ name, status: 'completed', conclusion: not[name] || 'success' }))
const SHORT = runOf(1, 'pull_request')
const DISPATCH = runOf(2, 'workflow_dispatch')
const PUBLIC = runOf(3, 'push')

/**
 * @param {{ labels?: string[], prHead?: string, fresh?: boolean, private?: import('./merge-gate.mjs').Run[], public?: import('./merge-gate.mjs').Run[], jobs?: Record<number, import('./merge-gate.mjs').Job[]>, state?: string, draft?: boolean, changed?: string[], scripts?: Record<string, string>, ack?: string }} [w]
 */
function ask (w = {}) {
  const jobs = { 1: jobsOf(['short'], {}), 2: jobsOf(FULL), 3: jobsOf(FULL), ...w.jobs }
  /** @type {string[]} */
  const said = []
  /** @type {string[]} */
  const used = []
  const status = gate({ pr: 7, head: HEAD, ack: w.ack }, {
    pr: () => ({ headRefOid: w.prHead || HEAD, state: w.state || 'OPEN', isDraft: w.draft === true, baseRefName: 'main', labels: (w.labels || []).map((name) => ({ name })) }),
    containsMain: () => w.fresh !== false,
    privateRuns: () => w.private || [SHORT],
    publicRuns: () => { used.push('public'); return w.public || [PUBLIC] },
    jobs: (_where, id) => jobs[/** @type {1} */ (id)] || [],
    exported: () => { used.push('export'); return { tree: TREE, ci: CI } },
    workflow: () => CI,
    changed: () => w.changed || ['apps/a.mjs'],
    packageJson: (rev) => JSON.stringify({ version: rev, scripts: rev === 'main' ? { test: 'x' } : w.scripts || { test: 'x' } })
  }, (line) => said.push(line))
  return { status, said: said.join('\n'), used }
}
/** @param {string} label @param {ReturnType<typeof ask>} r @param {RegExp} why */
const red = (label, r, why) => check(label, r.status === 1 && why.test(r.said) && !/merge gate: OK/.test(r.said), r.said)

console.log('the two paths')
{
  const r = ask()
  check('a fresh head with a green short run and a green candidate of the same tree passes', r.status === 0, r.said)
  check('...and says it took the public candidate path', /PATH PUBLIC CANDIDATE \(no security label\)/.test(r.said), r.said)
  const s = ask({ labels: ['security'], private: [SHORT, DISPATCH] })
  check('a security fix passes on the short and the full private runs', s.status === 0, s.said)
  check('...says it took the security path, and never asks the public repository', /PATH SECURITY \(label "security"\)/.test(s.said) && s.used.length === 0, s.said)
}

console.log('a candidate built on a different tree')
red('is refused', ask({ public: [runOf(3, 'push', { head_commit: { tree_id: 'd'.repeat(40) } })] }), /public run on the exported tree .*no run/)
red('...so is a green pull_request run there (it tests a merge commit, not this tree)', ask({ public: [runOf(3, 'pull_request')] }), /no run/)
red('...and a green run on a branch that is neither main nor a candidate', ask({ public: [runOf(3, 'push', { head_branch: 'other' })] }), /no run/)

console.log('cancelled and skipped')
red('a cancelled short run is not green', ask({ private: [runOf(1, 'pull_request', { conclusion: 'cancelled' })] }), /every run was skipped or cancelled/)
red('a cancelled candidate is not green', ask({ public: [runOf(3, 'push', { conclusion: 'cancelled' })] }), /every run was skipped or cancelled/)
red('a run still going is not green, whatever was green before', ask({ private: [SHORT, runOf(4, 'pull_request', { status: 'in_progress', conclusion: null })] }), /run 4 is in_progress/)
red('a newer failure is not hidden by an older success', ask({ public: [PUBLIC, runOf(4, 'push', { conclusion: 'failure' })] }), /run 4 is failure/)
check('a run a closed pull request left behind does not hide the green one', ask({ private: [SHORT, runOf(4, 'pull_request', { conclusion: 'skipped' })] }).status === 0)
red('a successful run whose required job was skipped is not green', ask({ jobs: { 1: jobsOf(['short'], { short: 'skipped' }) } }), /job "short" is skipped/)
red('...nor one whose lock shard was cancelled', ask({ jobs: { 3: jobsOf(FULL, { 'locks 2/3': 'cancelled' }) } }), /job "locks 2\/3" is cancelled/)
red('...nor one that lacks a lock shard altogether', ask({ jobs: { 3: jobsOf(FULL.slice(0, -1)) } }), /has no job "locks 3\/3"/)
red('...nor one without the test job', ask({ jobs: { 3: jobsOf(FULL.slice(1)) } }), /has no job "test"/)
red('a run of another commit is not this head\'s', ask({ private: [runOf(1, 'pull_request', { head_sha: OTHER })] }), /short private run of pull request 7: no run/)

console.log('a stale head')
red('the pull request moved on: refused', ask({ prHead: OTHER }), /stale head/)
red('origin/main is not in the head: refused', ask({ fresh: false }), /stale head: origin\/main is not in it/)
red('...on the security path too', ask({ fresh: false, labels: ['security'], private: [SHORT, DISPATCH] }), /stale head: origin\/main is not in it/)
red('a closed pull request', ask({ state: 'MERGED' }), /is MERGED/)

console.log('a security label without a full run')
red('is refused, a green candidate notwithstanding', ask({ labels: ['security'] }), /full private run .*no run/)
red('...the label in another case is the same label', ask({ labels: ['Security'] }), /full private run .*no run/)
red('...a dispatch with full unticked skips every job: not a full run', ask({ labels: ['security'], private: [SHORT, runOf(2, 'workflow_dispatch', { conclusion: 'skipped' })] }), /full private run .*skipped or cancelled/)
red('...nor one with a skipped lock shard', ask({ labels: ['security'], private: [SHORT, DISPATCH], jobs: { 2: jobsOf(FULL, { 'locks 1/3': 'skipped' }) } }), /job "locks 1\/3" is skipped/)
red('...nor a full run of another commit', ask({ labels: ['security'], private: [SHORT, runOf(2, 'workflow_dispatch', { head_sha: OTHER })] }), /full private run .*no run/)
red('...and the full run does not replace the short one', ask({ labels: ['security'], private: [DISPATCH] }), /short private run of pull request 7: no run/)

console.log('a draft, and another pull request\'s run')
red('a draft is refused', ask({ draft: true }), /draft PR = refused/)
red('the short run of another pull request on the same commit does not count', ask({ private: [runOf(1, 'pull_request', { pull_requests: [{ number: 8 }] })] }), /short private run of pull request 7: no run/)
red('...nor a run that names no pull request', ask({ private: [runOf(1, 'pull_request', { pull_requests: [] })] }), /no run/)

console.log('a change to what judges the change')
for (const file of ['.github/workflows/ci.yml', '.github/workflows/new.yml', 'scripts/export-public.sh', 'scripts/private-checks.mjs', 'scripts/run-tests.mjs', 'scripts/run-locks.mjs', 'scripts/mutate-lock.mjs', 'scripts/merge-gate.mjs', 'scripts/release.mjs', 'apps/stocks-articles-gate.mjs', 'scripts/lib/private-tmp.mjs', 'scripts/typecheck.mjs', 'scripts/ts-ratchet.mjs']) {
  const r = ask({ changed: [file] })
  check(file + ': refused without a full run, printed, and the head\'s export script not run', r.status === 1 && r.said.includes('    ' + file) && /full private run .*no run/.test(r.said) && !r.used.includes('export'), r.said)
}
{
  const r = ask({ changed: ['package.json'], scripts: { test: 'true' } })
  check('package.json with other scripts: the same', r.status === 1 && r.said.includes('package.json (scripts)') && !r.used.includes('export'), r.said)
  check('package.json with the same scripts needs no full run', ask({ changed: ['package.json'] }).status === 0)
  const both = { changed: ['scripts/run-tests.mjs'], private: [SHORT, DISPATCH] }
  const s = ask({ ...both, ack: HEAD })
  check('with a green full run and the acknowledgement it still needs the candidate, and passes with all three', s.status === 0 && s.used.includes('export') && s.used.includes('public'), s.said)
  check('...and says a person judges it, with the list', /HUMAN-JUDGED/.test(s.said) && s.said.includes('    scripts/run-tests.mjs'), s.said)
  for (const [label, ack] of [['no acknowledgement', undefined], ['one of another head', OTHER], ['a short sha', HEAD.slice(0, 8)], ['a bare yes', '1']]) {
    const r = ask({ ...both, ack })
    check(`${label}: refused, and the head's export script not run`, r.status === 1 && /no acknowledgement of this head/.test(r.said) && !r.used.includes('export'), r.said)
  }
  const sec = ask({ ...both, labels: ['security'] })
  check('the security path needs it too', sec.status === 1 && /no acknowledgement/.test(sec.said), sec.said)
  red('the acknowledgement does not replace the full run', ask({ changed: ['scripts/run-tests.mjs'], ack: HEAD }), /full private run .*no run/)
  check('a pull request that changes none of these needs no acknowledgement', ask().status === 0)
}
red('no candidate: the refusal says what a security fix does instead', ask({ public: [] }), /label the PR "security" instead/)

console.log('what cannot be read')
{
  /** @type {string[]} */
  const said = []
  const status = gate({ pr: 7, head: HEAD }, /** @type {any} */ ({ pr: () => { throw new Error('gh is down') } }), (l) => said.push(l))
  check('a gh that fails is a refusal', status === 1 && /REFUSED: gh is down/.test(said.join()), said.join())
  /** @type {string[]} */
  const names = (() => { try { return fullJobs("shard: ['1/3', '3/3']") } catch { return [] } })()
  check('a shard list with a hole names no required jobs', names.length === 0)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
