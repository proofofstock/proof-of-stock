#!/usr/bin/env node
// scripts/stocks/host-canary.mjs: the browser canary, run from the host every 30 minutes (owner, 16.12: "so that from now
// on I know when something does not work", within half an hour). GitHub runs the public canary when it likes, hours
// apart; this one runs on a timer of ours (deployment/systemd/stp-canary.timer).
//
// It runs every check of scripts/canary-browser.mjs against the live site through Cloudflare, as a visitor would, and a
// check that failed once more a minute later, so one slow answer is not an alarm. It writes what it found to one small
// file, and alerts nobody itself: stp-health reads the file on its next pass and tells the owner through its own path
// (scripts/stocks/health-check.mjs hostCanaryChecks), the failed checks by name and URL, and that the canary stopped
// when the file is older than HOST_CANARY_MAX_AGE_MS.
//
// A DEPLOY DOES NOT PAGE THE OWNER (owner, 17.12: a run overlapped a deploy's restart and two checks failed). scripts/
// deploy.sh leaves two markers in its base directory: .deploying while it runs, .last-switch when `current` moved. A
// check that still fails after its minute's retry, while a deploy runs or within DEPLOY_NEAR_MS of a switch, is asked
// once more DEPLOY_RECHECK_MS later and fails only if it fails then too. One that passes is not dropped quietly: it is
// logged, kept in the state's `suppressed` list and counted (`deploy_suppressed_total`), and a second run in a row
// with one suppressed alerts anyway. A failure with no deploy near is told as before. A .deploying older than
// DEPLOYING_STALE_MS (a deploy that died without its trap) is no deploy, and neither is a marker this file cannot read.
//
// The file holds check names, URLs and a short reason, plain text: what the live pages show to anyone, no data of ours.
// It exits 0 when it wrote the file, whatever the checks said; 1 only when it could not write it (stp-health then says
// the canary stopped).
//
// Run: STP_HOST_CANARY_STATE=/var/lib/stp-canary/state.json node scripts/stocks/host-canary.mjs
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { runBrowserCanary, CHECK_NAMES, EXPECTED, SITE } from '../canary-browser.mjs'

export const HOST_CANARY_STATE = '/var/lib/stp-canary/state.json'
export const RETRY_MS = 60e3
export const DEPLOY_BASE = '/opt/stp'
export const DEPLOY_NEAR_MS = 3 * 60e3
export const DEPLOY_RECHECK_MS = 90e3
export const DEPLOYING_STALE_MS = 20 * 60e3
const plain = (s, n) => String(s ?? '').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)

/** deploy.sh's markers, as times in ms: null for one that is missing, too large, or not "<unix seconds> <sha7>". */
// STP_DEPLOY_BASE only for tests: the deploy gate runs them on the host while its own .deploying is there.
export function readDeployMarks (base = process.env.STP_DEPLOY_BASE || DEPLOY_BASE) {
  const one = (name) => {
    try {
      const t = fs.readFileSync(path.join(base, name), 'utf8')
      const m = t.length <= 64 && /^(\d{9,11}) (?:[0-9a-f]{7}|none)\n?$/.exec(t)
      return m ? Number(m[1]) * 1000 : null
    } catch (_) { return null }
  }
  return { deployingAt: one('.deploying'), switchAt: one('.last-switch') }
}

/**
 * Why these failures may be a deploy's, or null: 'deploying' while a deploy runs (its marker younger than
 * DEPLOYING_STALE_MS, and not from the future), 'switch' when `current` moved within DEPLOY_NEAR_MS of a failed check.
 */
export function deployNear ({ marks, failedAt, now }) {
  const d = marks && marks.deployingAt, w = marks && marks.switchAt
  if (Number.isFinite(d) && now - d >= -60e3 && now - d < DEPLOYING_STALE_MS) return 'deploying'
  if (Number.isFinite(w) && failedAt.some((t) => Number.isFinite(t) && Math.abs(t - w) <= DEPLOY_NEAR_MS)) return 'switch'
  return null
}

/** The check groups (demo, terminal, ...) a result belongs to: a failed one is run again as a whole. */
export const groupsOf = (results) => [...new Set(results.filter((r) => !r.ok).map((r) => r.group))]

/**
 * One pass: every group, then the failed groups once more after retryMs; a check fails only if it failed both times.
 * @returns {{ at, site, ok, checks, failed: [{ name, url, detail }] }}
 */
export async function hostCanary ({ run = runBrowserCanary, site = SITE, names = CHECK_NAMES, expected = EXPECTED, retryMs = RETRY_MS, wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), log = () => {}, deployMarks = () => readDeployMarks(), recheckMs = DEPLOY_RECHECK_MS, previous = null } = {}) {
  // A group's answer, with every check it owes (EXPECTED) that it did not give counted as failed (outside review of
  // #568): a group that answers with nothing, or with less, has not passed.
  const tag = async (group) => {
    const got = (await run({ names: [group], site, log })).map((r) => ({ ...r, group, at: now() }))
    const missing = (expected[group] || []).filter((n) => !got.some((r) => r.name === n))
    return [...got, ...missing.map((name) => ({ name, url: site, ok: false, detail: 'the check gave no answer', group, at: now() }))]
  }
  const results = []
  for (const g of names) results.push(...await tag(g))
  // A check fails only if it failed both times, each check on its own (outside review of #568): a group asked again is
  // not trusted as a whole. A check the second pass did not answer at all (the browser did not start, the group threw)
  // keeps its first failure: what could not be confirmed is never taken as cleared.
  const again = groupsOf(results)
  let final = results
  if (again.length) {
    await wait(retryMs)
    const second = []
    for (const g of again) second.push(...await tag(g))
    const passedAgain = new Set(second.filter((r) => r.ok).map((r) => r.group + '\u0000' + r.name))
    final = results.map((r) => (r.ok || !passedAgain.has(r.group + '\u0000' + r.name) ? r : { ...r, ok: true }))
  }
  // Near a deploy, what still fails is asked once more, later; what passes then is suppressed, said and counted.
  const key = (r) => r.group + '\u0000' + r.name
  let suppressed = [], near = null
  const still = final.filter((r) => !r.ok)
  if (still.length) near = deployNear({ marks: deployMarks(), failedAt: still.map((r) => r.at), now: now() })
  if (near) {
    log(`host canary: ${still.length} check(s) failed near a deploy (${near}); asked again in ${Math.round(recheckMs / 1000)} s`)
    await wait(recheckMs)
    const third = []
    for (const g of groupsOf(still)) third.push(...await tag(g))
    const passedLater = new Set(third.filter((r) => r.ok).map(key))
    suppressed = still.filter((r) => passedLater.has(key(r)))
    final = final.map((r) => (r.ok || !passedLater.has(key(r)) ? r : { ...r, ok: true }))
  }
  const prevRuns = previous && Number.isSafeInteger(previous.deploy_suppressed_runs) && previous.deploy_suppressed_runs > 0 ? previous.deploy_suppressed_runs : 0
  const prevTotal = previous && Number.isSafeInteger(previous.deploy_suppressed_total) && previous.deploy_suppressed_total > 0 ? previous.deploy_suppressed_total : 0
  let runs = suppressed.length ? prevRuns + 1 : 0
  const said = suppressed.map((r) => ({ name: plain(r.name, 120), url: plain(r.url, 120), detail: plain(r.detail, 200), near }))
  for (const r of said) log(`  SUPPRESSED (${near}) ${r.name} (${r.url}): passed when asked again ${Math.round(recheckMs / 1000)} s later`)
  const failed = final.filter((r) => !r.ok).map((r) => ({ name: plain(r.name, 120), url: plain(r.url, 120), detail: plain(r.detail, 200) }))
  // A second run in a row whose failures a deploy explains is no longer explained by one: told, and the count starts over.
  if (runs >= 2) {
    failed.push(...said.map((r) => ({ name: r.name, url: r.url, detail: plain('near a deploy for the second run in a row, passed only when asked again: ' + r.detail, 200) })))
    runs = 0
  }
  return { at: new Date(now()).toISOString(), site, ok: failed.length === 0, checks: final.length, failed, suppressed: said, deploy_suppressed_runs: runs, deploy_suppressed_total: prevTotal + said.length }
}

/** Write the state atomically; true when it landed. */
export function writeState (file, state) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify(state) + '\n', { mode: 0o644 })
    fs.renameSync(file + '.tmp', file)
    return true
  } catch (_) { return false }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const file = process.env.STP_HOST_CANARY_STATE || HOST_CANARY_STATE
  // The last state, for the run-in-a-row count and the total of suppressed failures; none or unreadable is a first run.
  let previous = null
  try { const t = fs.readFileSync(file, 'utf8'); if (t.length <= 64 * 1024) { const j = JSON.parse(t); if (j && typeof j === 'object' && !Array.isArray(j)) previous = j } } catch (_) {}
  const state = await hostCanary({ site: process.env.CANARY_SITE || SITE, log: console.log, previous })
  console.log(`host canary: ${state.checks - state.failed.length} passed, ${state.failed.length} failed${state.suppressed.length ? `, ${state.suppressed.length} suppressed near a deploy (${state.deploy_suppressed_total} in all)` : ''}`)
  for (const f of state.failed) console.log(`  FAIL ${f.name} (${f.url})`)
  process.exit(writeState(file, state) ? 0 : 1)
}
