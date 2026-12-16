// scripts/stocks/health-exam.test.mjs: the host tells the owner when the public exam stops (owner, 16.12). From 15.12
// the daily run stopped at Coinbase's list, no report landed, the site hid its exam, and nobody was told. A report older
// than 36 hours is an alert once, and a "reports again" once one lands; the exam workflow's newest completed run that
// did not pass is an alert, cleared by one that passes. Both read with no token; GitHub not answering is neither.
// Run: node scripts/stocks/health-exam.test.mjs
import { examChecks, readExamReport, canaryRunsOf, EXAM_RUNS_URL, EXAM_REPORT_URL } from './health-check.mjs'
import { EXAM_RAW_URL, EXAM_MAX_AGE_MS } from '../../apps/stocks-exam.mjs'
import { levelOf } from '../lib/severity.mjs'
import fs from 'node:fs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const NOW = Date.parse('2026-12-16T12:00:00Z')
const H = 3600e3
const iso = (t) => new Date(t).toISOString()
const RUN = 'https://github.com/proofofstock/proof-of-stock/actions/runs/7'
const by = (r, key) => r.find((c) => c.key === key)
const stale = (finishedAt) => by(examChecks({ finishedAt, now: NOW }), 'exam:stale')

// Freshness: the site's own limit, 36 hours.
check('the site\'s limit is the one used: 36 hours', EXAM_MAX_AGE_MS === 36 * H)
check('a report from this morning: clear', stale(iso(NOW - 6 * H)).bad === false)
check('a report just inside 36 hours: clear', stale(iso(NOW - 36 * H + 60e3)).bad === false)
const old = stale(iso(NOW - 36 * H - 60e3))
check('a report past 36 hours: an alert, with when the newest finished', old.bad === true && old.text.includes('36 hours') && old.text.includes('2026-12-14 23:59 UTC'), old.text)
check('...and the same report a day later is still the same open alert (told once, by its key)', stale(iso(NOW - 60 * H)).bad === true && stale(iso(NOW - 60 * H)).key === old.key)
const back = stale(iso(NOW - 1 * H))
check('a fresh report again: cleared, said once', back.bad === false && /reports again/.test(back.text), back.text)
check('a report that cannot be dated (none, not ISO, missing): an alert', stale(null).bad === true && stale('yesterday').bad === true && stale('2026-12-16').bad === true && /cannot be dated/.test(stale(null).text))
check('GitHub not answering for the report: no freshness check either way', !by(examChecks({ reportError: 'HTTP 503', now: NOW }), 'exam:stale'))

// The workflow's newest completed run.
const run = (conclusion, url = RUN) => by(examChecks({ finishedAt: iso(NOW - H), runs: [{ conclusion, url }], now: NOW }), 'exam:failed') || { bad: null, text: '' }
check('the newest run passed: clear', run('success').bad === false && /passes again/.test(run('success').text))
check('the newest run failed: an alert at once (the exam runs once a day), with the run linked', run('failure').bad === true && run('failure').text.includes(RUN), run('failure').text)
check('a cancelled or timed-out run counts as not passing', run('cancelled').bad === true && run('timed_out').bad === true && run(null).bad === true)
check('no runs read (GitHub not answering, or none yet): no run check either way', !by(examChecks({ finishedAt: iso(NOW - H), runs: null, now: NOW }), 'exam:failed') && !by(examChecks({ finishedAt: iso(NOW - H), runs: [], now: NOW }), 'exam:failed'))
const runs = canaryRunsOf({ workflow_runs: [{ conclusion: 'failure', html_url: 'https://evil.example/x' }] })
check('a run link outside the public repository is dropped from the message', runs[0].url === null && !run(runs[0].conclusion, runs[0].url).text.includes('evil'))

// Where it reads, with no token.
check('the report is the one the site reads, from the public exam branch', EXAM_REPORT_URL === EXAM_RAW_URL && /^https:\/\/raw\.githubusercontent\.com\/proofofstock\/proof-of-stock\/exam\/reports\/latest\.json$/.test(EXAM_REPORT_URL))
check('the runs: the newest completed one of exam.yml, from the public repository', /^https:\/\/api\.github\.com\/repos\/proofofstock\/proof-of-stock\/actions\/workflows\/exam\.yml\/runs\?per_page=1&status=completed$/.test(EXAM_RUNS_URL))
const res = (status, body) => ({ status, text: async () => body })
let asked = null
const r1 = await readExamReport({ fetchImpl: async (url, init) => { asked = init; return res(200, JSON.stringify({ finished_at: '2026-12-16T06:40:00.000Z', failures: ['x'] })) } })
check('the report read: finished_at only, no redirect followed, no token sent', r1.finishedAt === '2026-12-16T06:40:00.000Z' && Object.keys(r1).join() === 'finishedAt' && asked.redirect === 'error' && !JSON.stringify(asked.headers).toLowerCase().includes('authorization'))
check('...a missing report (404) cannot be dated: the alert, not silence', (await readExamReport({ fetchImpl: async () => res(404, '') })).finishedAt === null)
check('...GitHub failing (5xx, a throw) is an error: no check', (await readExamReport({ fetchImpl: async () => res(502, '') })).error === 'HTTP 502' && Boolean((await readExamReport({ fetchImpl: async () => { throw new TypeError('fetch failed') } })).error))
check('...a body that is not JSON, or past the cap, cannot be dated', (await readExamReport({ fetchImpl: async () => res(200, '<html>') })).finishedAt === null && (await readExamReport({ maxBytes: 10, fetchImpl: async () => res(200, JSON.stringify({ finished_at: '2026-12-16T06:40:00Z' })) })).finishedAt === null)

// Told how, and wired in.
check('both keys are medium, like the canary, and told at once', levelOf('exam:stale') === 'medium' && levelOf('exam:failed') === 'medium')
const src = fs.readFileSync(new URL('./health-check.mjs', import.meta.url), 'utf8')
check('the health check runs both every pass', /checks\.push\(\.\.\.examChecks\(\{ finishedAt: examReport\.finishedAt \?\? null, reportError: examReport\.error \|\| null, runs: examRuns, now \}\)\)/.test(src) && /await fetch\(EXAM_RUNS_URL/.test(src))
const alerts = fs.readFileSync(new URL('../../deployment/ALERTS.md', import.meta.url), 'utf8')
check('ALERTS.md names both alerts', alerts.includes('| `exam:stale` |') && alerts.includes('| `exam:failed` |'))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
