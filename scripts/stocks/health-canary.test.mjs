// scripts/stocks/health-canary.test.mjs: the host tells the outside canary's failures (owner, 02.12): two completed runs in a
// row that failed is an alert, read from GitHub's public API with no token; GitHub not answering is neither alert nor clear.
// Run: node scripts/stocks/health-canary.test.mjs
import { canaryChecks, canaryRunsOf, canaryFailedSteps, canaryJobsUrl, CANARY_RUNS_URL, CANARY_MAX_AGE_S } from './health-check.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const NOW = Date.parse('2026-12-02T16:00:00Z'), RECENT = '2026-12-02T15:41:00Z'
const URL1 = 'https://github.com/proofofstock/proof-of-stock/actions/runs/1'
const by = (r, key) => r.find((c) => c.key === key)
const at = (runs) => canaryChecks({ newestAt: RECENT, now: NOW, runs })

check('two passing runs: both checks clear', by(at([{ conclusion: 'success' }, { conclusion: 'success' }]), 'canary:failed').bad === false && by(at([{ conclusion: 'success' }, { conclusion: 'success' }]), 'canary:runs').bad === false)
check('one failure is not an alert yet (it can be GitHub\'s network)', by(at([{ conclusion: 'failure', url: URL1 }, { conclusion: 'success' }]), 'canary:failed').bad === false)
const two = by(at([{ conclusion: 'failure', url: URL1 }, { conclusion: 'failure' }]), 'canary:failed')
check('two failures in a row are an alert, with the run linked', two.bad === true && two.text.includes(URL1), two.text)
check('a cancelled or timed-out run counts as not passing', by(at([{ conclusion: 'cancelled' }, { conclusion: 'timed_out' }]), 'canary:failed').bad === true)
check('fewer completed runs than that: no failure check either way', !by(at([{ conclusion: 'failure' }]), 'canary:failed') && !by(at(null), 'canary:failed'))
check('GitHub not answering: no check at all (neither alert nor clear)', canaryChecks({ error: 'HTTP 403', now: NOW, runs: [{ conclusion: 'failure' }, { conclusion: 'failure' }] }).length === 0)
check('GitHub\'s canary is stale past 12 hours (16.12: the host canary answers within the hour)', CANARY_MAX_AGE_S === 12 * 3600 && by(canaryChecks({ newestAt: '2026-12-02T03:30:00Z', now: NOW }), 'canary:runs').bad === true && by(canaryChecks({ newestAt: '2026-12-02T04:30:00Z', now: NOW }), 'canary:runs').bad === false)
check('the day-old staleness check is as it was', by(canaryChecks({ newestAt: '2026-11-30T00:00:00Z', now: NOW }), 'canary:runs').bad === true)
const runs = canaryRunsOf({ workflow_runs: [{ conclusion: 'failure', html_url: URL1 }, { conclusion: 'success', html_url: 'https://evil.example/x' }] })
check('runs are read newest first; a link outside the public repository is dropped', runs.length === 2 && runs[0].url === URL1 && runs[1].url === null && runs[1].conclusion === 'success', JSON.stringify(runs))
check('asks for two completed runs, from the public repository', /proofofstock\/proof-of-stock\/actions\/workflows\/canary\.yml\/runs\?per_page=2&status=completed$/.test(CANARY_RUNS_URL))

console.log('which check failed (owner, 16.12: the alert names it)')
const JOBS = { jobs: [{ steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'site: answers, lists and proofs, read as a program', conclusion: 'success' }, { name: 'browser: /demo picks NVIDIA, finds the original, simulates the buy, console clean', conclusion: 'failure' }, { name: 'browser: /now ranks a token on every chain', conclusion: 'failure' }, { name: 'browser: the exam chip on / is filled and shown', conclusion: 'skipped' }] }] }
const steps = canaryFailedSteps(JOBS)
check('the failed steps are read by name, and only those', JSON.stringify(steps) === JSON.stringify(['browser: /demo picks NVIDIA, finds the original, simulates the buy, console clean', 'browser: /now ranks a token on every chain']), JSON.stringify(steps))
const named = by(canaryChecks({ newestAt: RECENT, now: NOW, runs: [{ conclusion: 'failure', url: URL1 }, { conclusion: 'failure' }], failedSteps: steps }), 'canary:failed')
check('...and the alert names them, with the run linked', named.bad && named.text.includes('Failed: browser: /demo picks NVIDIA') && named.text.includes('/now ranks') && named.text.includes(URL1), named.text)
check('...a step name is plain text, cut short, at most five', canaryFailedSteps({ jobs: [{ steps: Array.from({ length: 8 }, (_, i) => ({ name: 'x\u202e'.repeat(80) + i, conclusion: 'failure' })) }] }).every((n) => n.length <= 100 && !/\u202e/.test(n)) && canaryFailedSteps({ jobs: [{ steps: Array.from({ length: 8 }, (_, i) => ({ name: 's' + i, conclusion: 'failure' })) }] }).length === 5)
const hung = canaryFailedSteps({ jobs: [{ steps: [{ name: 'browser: /demo picks NVIDIA', conclusion: 'timed_out' }, { name: 'browser: /now ranks', conclusion: 'cancelled' }, { name: 'browser: the exam chip', conclusion: 'skipped' }, { name: 'site: answers', conclusion: 'success' }] }] })
{
  const many = canaryChecks({ newestAt: RECENT, now: NOW, runs: [{ id: 2, conclusion: 'failure' }, { id: 1, conclusion: 'failure' }], failedSteps: ['browser: <b>bold</b> `x`', ...Array.from({ length: 9 }, (_, i) => 'browser: step ' + i + ' at https://evil.example/' + i)] })
  const t = many.find((c) => c.key === 'canary:failed').text
  check('step names on their way to Telegram: no markup, no live link to a stranger\'s host, six at most and how many more', !/[<>`]/.test(t) && !/evil\.example/.test(t) && /and 4 more/.test(t), t)
}
check('a step killed by its timeout, or cancelled, is named too, with how it ended; a skipped one is not', JSON.stringify(hung) === JSON.stringify(['browser: /demo picks NVIDIA (timed out)', 'browser: /now ranks (cancelled)']), JSON.stringify(hung))
check('...a jobs answer that is not one: no names, and the alert still goes out', canaryFailedSteps({}) === null && by(canaryChecks({ newestAt: RECENT, now: NOW, runs: [{ conclusion: 'failure' }, { conclusion: 'failure' }], failedSteps: null }), 'canary:failed').bad === true)
const withId = canaryRunsOf({ workflow_runs: [{ id: 123, conclusion: 'failure' }, { id: '9; rm', conclusion: 'failure' }] })
check('a run\'s id is kept only as a number, and its jobs are asked from the public repository', withId[0].id === 123 && withId[1].id === null && canaryJobsUrl(123) === 'https://api.github.com/repos/proofofstock/proof-of-stock/actions/runs/123/jobs?per_page=10')

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
