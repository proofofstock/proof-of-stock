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
const plain = (s, n) => String(s ?? '').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)

/** The check groups (demo, terminal, ...) a result belongs to: a failed one is run again as a whole. */
export const groupsOf = (results) => [...new Set(results.filter((r) => !r.ok).map((r) => r.group))]

/**
 * One pass: every group, then the failed groups once more after retryMs; a check fails only if it failed both times.
 * @returns {{ at, site, ok, checks, failed: [{ name, url, detail }] }}
 */
export async function hostCanary ({ run = runBrowserCanary, site = SITE, names = CHECK_NAMES, expected = EXPECTED, retryMs = RETRY_MS, wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), log = () => {} } = {}) {
  // A group's answer, with every check it owes (EXPECTED) that it did not give counted as failed (outside review of
  // #568): a group that answers with nothing, or with less, has not passed.
  const tag = async (group) => {
    const got = (await run({ names: [group], site, log })).map((r) => ({ ...r, group }))
    const missing = (expected[group] || []).filter((n) => !got.some((r) => r.name === n))
    return [...got, ...missing.map((name) => ({ name, url: site, ok: false, detail: 'the check gave no answer', group }))]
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
  const failed = final.filter((r) => !r.ok).map((r) => ({ name: plain(r.name, 120), url: plain(r.url, 120), detail: plain(r.detail, 200) }))
  return { at: new Date(now()).toISOString(), site, ok: failed.length === 0, checks: final.length, failed }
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
  const state = await hostCanary({ site: process.env.CANARY_SITE || SITE, log: console.log })
  console.log(`host canary: ${state.checks - state.failed.length} passed, ${state.failed.length} failed`)
  for (const f of state.failed) console.log(`  FAIL ${f.name} (${f.url})`)
  process.exit(writeState(file, state) ? 0 : 1)
}
