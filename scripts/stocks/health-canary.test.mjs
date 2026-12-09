// scripts/stocks/health-canary.test.mjs: the host tells the outside canary's failures (owner, 02.12): two completed runs in a
// row that failed is an alert, read from GitHub's public API with no token; GitHub not answering is neither alert nor clear.
// Run: node scripts/stocks/health-canary.test.mjs
import { canaryChecks, canaryRunsOf, CANARY_RUNS_URL } from './health-check.mjs'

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
check('the day-old staleness check is as it was', by(canaryChecks({ newestAt: '2026-11-30T00:00:00Z', now: NOW }), 'canary:runs').bad === true)
const runs = canaryRunsOf({ workflow_runs: [{ conclusion: 'failure', html_url: URL1 }, { conclusion: 'success', html_url: 'https://evil.example/x' }] })
check('runs are read newest first; a link outside the public repository is dropped', runs.length === 2 && runs[0].url === URL1 && runs[1].url === null && runs[1].conclusion === 'success', JSON.stringify(runs))
check('asks for two completed runs, from the public repository', /proofofstock\/proof-of-stock\/actions\/workflows\/canary\.yml\/runs\?per_page=2&status=completed$/.test(CANARY_RUNS_URL))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
