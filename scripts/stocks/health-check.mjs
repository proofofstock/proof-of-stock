// scripts/stocks/health-check.mjs: every 15 minutes (deployment/systemd/stp-health.timer), look at what the site and the
// recorder say about themselves and tell the owner, in Telegram (scripts/lib/alert.mjs), when something is off, and
// once more when it clears.
//
// It reads, all local and read-only:
//   - the site's own numbers, GET http://127.0.0.1:3005/stocks/api/status (registry and reading ages, errors);
//   - each chain's last recorder run row, <root>/stock-peg/stock-peg-runs-<day>.jsonl (errors, refusals, format changes);
//   - how far behind each pool contract the pool sweep is, <root>/stock-peg/pool-tokens.json (poolSweepChecks below);
//   - the age of the newest token-static day file in each chain's token dataset, the input the look-alike list is built
//     from, which another project produces (tokenStreamChecks below; scripts/stocks/data-roots.mjs);
//   - the status file the backup of /var/lib/pos writes, when POS_BACKUP_STATUS names it (backupChecks below);
//   - once a day, the day before's peg readings of each chain, through the peg audit (peg-audit.mjs), counters only;
//   - the faults simulate_buy and check_before_buy served (/api/status/faults, apps/route-faults.mjs), and their answers
//     to a live probe of three calls (scripts/stocks/simulate-probe.mjs), asked with the partner key STP_PROBE_KEY on
//     every other pass, about every 30 minutes (probeDue, scripts/stocks/probe-cadence.mjs);
//   - the B20 transfer-rule changes in the site's outbox (/api/status/b20/events, docs/b20-transfers-tz.md §5), read
//     with a cursor kept beside the alert state and told in batches (sendB20Events below); and whether the B20 reader is
//     blind (evaluate). The site holds no bot token; this job does.
//   - how the chains served for verify alone stand, from a file the site writes on the host while one of them is on
//     (scripts/stocks/verify-only-alerts.mjs); no file, no check;
//   - every MCP tool over the public endpoint, and once an hour the real callers' tool calls in the visit counter's rows
//     (scripts/stocks/mcp-watch.mjs, owner 22.12): a tool that fails twice in a row, a server error a real caller got,
//     a tool refused on most of its calls, a spike of unknown tool names, a day with no real call.
//   - every stp-*/pos-* timer's last firing against its own schedule (scripts/stocks/timer-checks.mjs).
//   - how many ticker pages the last sitemap build left without a lastmod (/api/status/sitemap, sitemapChecks below).
// At the end of every pass it writes the time into a small heartbeat file (writeHeartbeat below), which the site serves
// at /api/status/heartbeat for the watchdog on the other host (scripts/watchdog/watchdog.mjs).
// And, over the network, what lives outside the repository (outsideChecks below): the guard's latest version on npm, the
// server's on the official MCP registry, and whether a release was cut, against this release's own files.
// The thresholds are THRESHOLDS and the constants beside each check; the rules are pure, so the tests hold every one.
//
// Usage: node scripts/stocks/health-check.mjs [--site=http://127.0.0.1:3005/stocks] (roots from STOCKS_ROOT_BASE and
// STOCKS_ROOT_ROBINHOOD, the token datasets from POS_TOKEN_DATASET_BASE and POS_TOKEN_DATASET_ROBINHOOD, defaults in
// scripts/stocks/data-roots.mjs)
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { isEntryPoint } from '../lib/invoked-directly.mjs'
import { installRpcUsage } from '../lib/rpc-usage.mjs'
import { alert, sendTelegram } from '../lib/alert.mjs'
import { LEVELS } from '../lib/severity.mjs'
import { dataRoot, tokenDataset } from './data-roots.mjs'
import { readStatus } from '../ops/pos-backup.mjs'
import { changeText } from '../../evm/core/stocks/b20.mjs'
import { SCAN_COST_ALERT_SHARE } from '../../apps/stocks-wallet-scan.mjs'
import { isMajor, eventLine } from '../../evm/core/stocks/pool-life.mjs'
import { runDigest, digestFile } from './alert-digest.mjs'
import { runToolProbe, probeKeyed, toolProbeChecks, toolProbeLine, readUsageRows, usageChecks, usageDue, slowDue, toolStateFile, readToolState, writeToolState, TOOL_PROBE_SITE } from './mcp-watch.mjs'
import { runProbe, probeChecks, probeLine, probeStateFile, readProbeState, writeProbeState, faultChecks, faultCounts, probeDue } from './simulate-probe.mjs'
import { auditDue, auditAll } from './peg-audit.mjs'
import { redactUrls } from './rpc-operators.mjs'
import { limitChecks, limitDigestLines, readLimits } from './limit-alerts.mjs'
import { readVerifyOnlyChecks } from './verify-only-alerts.mjs'
import { readTimers, timerChecks } from './timer-checks.mjs'
import { readPoolState, POOL_SWEEP_ON } from './pool-sweep.mjs'
import { poolSweepHealth, textReadsHealth } from './pool-ranges.mjs'
import { guardHealthChecks } from '../../evm/guard/ops/beat-health.mjs'
import { EXAM_RAW_URL, EXAM_MAX_AGE_MS, EXAM_MAX_BYTES } from '../../apps/stocks-exam.mjs'

export const THRESHOLDS = Object.freeze({
  registry_age_s: 900, // the site answers 503 for the chain past this (evm/core/stocks/verify.mjs REGISTRY_FRESH_S)
  reading_age_s: 1800, // the readings are marked stale past this
  impostors_age_s: 3 * 3600, // the list is rebuilt every hour and a run takes under one: two runs missed
  impostor_buyers_ledger_bytes: 1024 ** 3, // the private purchase ledger past 1 GiB: look at the disk and the backup (scripts/stocks/impostor-buyers.mjs LEDGER_ALERT_BYTES)
  // The look-alikes' decimals filler (scripts/stocks/impostor-decimals.mjs) runs with the hourly list: no run reached the
  // chain for three hours while look-alikes wait for decimals, and /tokenlist-impostors.json stops growing or stays 404.
  impostor_decimals_age_s: 3 * 3600,
  impostor_buyers_age_s: 6 * 3600, // who bought the fake: no cursor moved on for six hourly runs (impostor-buyers.mjs STALE_ALARM_MS)
  run_age_s: 1800, // the recorder runs every 15 minutes
  pair_error_share: 0.2, // DexScreener answered with an error (429 included) for more than this share of a run's tokens
  onchain_error_share: 0.2, // the chain could not be read for more than this share
  disagree_share: 0.1, // the chain and an aggregator priced more than this share of the deepest pools more than 2% apart
  // The code reader's calls to the host's keyed node in one UTC day, per chain (apps/code-reader.mjs, /api/status
  // code_reader.host_calls). It reads through the free nodes first and the host's node only when they all fail, so a day
  // past this is free nodes down for hours, or a reader reading every slot again: either way the host's bill grows.
  code_reader_host_calls_day: 100_000,
  // A token whose balanceOf has not answered the wallet scan for this long makes every scan of its chain incomplete
  // (apps/stocks-wallet-scan.mjs): someone looks at the contract. One failed read is a node's bad minute, not this.
  scan_unread_token_s: 3600,
})
// How long after the site starts a co-issuer list it has never read is not told (the co-list check in evaluate): longer
// than one read cycle, the read itself (about two minutes for Dinari) and one retry after a failed first read
// (apps/stocks-co-issuers.mjs tries a failed read again after CO_LIST_RETRY_MS, 15 minutes, Dinari's full read and
// change check included), so only a list still unread after that is. The alert itself follows the site's `fresh`, which
// is each issuer's own rule (evm/core/stocks/issuers.mjs coListIsFresh): no threshold of its own here.
export const CO_LIST_START_GRACE_S = 20 * 60
const CHAIN_NAME = { base: 'Base', robinhood: 'Robinhood Chain' }

/**
 * @param {object} p
 * @param {object|null} p.status   the site's /api/status answer, or null when the site did not answer
 * @param {string|null} p.siteError why the site did not answer
 * @param {object} p.runs           chain -> the last recorder run row, or null
 * @param {number} p.now
 * @returns {{ key: string, bad: boolean, text: string }[]} one entry per check; bad ones are alerts, good ones clear them
 */
export function evaluate ({ status, siteError = null, runs = {}, prevRuns = {}, mirrors = {}, now }) {
  const out = []
  const put = (key, bad, text, extra = {}) => out.push({ key, bad: Boolean(bad), text, ...extra })
  put('site:down', !status, status ? 'the site answers again.' : `the site does not answer on the host (${siteError || 'no answer'}). Every verdict is unavailable until it does.`)
  // The B20 reader (docs/b20-transfers-tz.md): blind when its last successful cycle is older than B20_BLIND_S, or it has
  // never had one. It clears when a cycle succeeds.
  // No cycle yet on a site up for less than B20_BLIND_S (strictly, as the co-list grace) is its first cycle under way after a restart (23.12: a deploy
  // restart, then this check eight seconds later, told a false ALERT): no entry at all, neither an alert nor a "read
  // again" that would clear one still due, as the co-list grace does. An old last_ok_at is blind whatever the uptime; a
  // site without uptime_s (an older release) is told as before.
  const b20 = status?.base?.b20
  if (b20 && b20.reader === 'on') {
    const okAt = b20.last_ok_at ? Date.parse(b20.last_ok_at) : NaN
    const starting = !Number.isFinite(okAt) && Number.isFinite(b20.uptime_s) && b20.uptime_s >= 0 && b20.uptime_s < B20_BLIND_S
    const blind = !Number.isFinite(okAt) || now - okAt > B20_BLIND_S * 1000
    // One of the pair has given no usable head for an hour of cycles and the third stands in: it reads on, but one more
    // failure leaves it blind. Told in the daily message (alert-digest), not at once. A site without the field: no check.
    if (Number.isInteger(b20.third_streak)) {
      const degraded = b20.third_streak >= B20_PAIR_DEGRADED_CYCLES
      put('b20:base:pair', degraded, degraded ? `Base: one of the B20 reader's two RPCs has given no usable head for ${b20.third_streak} cycles in a row; the third RPC stands in. One more failure leaves the reader blind.` : 'Base: both RPCs of the B20 pair give a usable head again.')
    }
    // Base's B20 precompile against Coinbase's list (evm/core/stocks/b20-derivation.mjs): a listed record the precompile,
    // read on two RPCs at one block, does not give for Coinbase's factory and its salt is held (sources_disagree). Told at
    // once, like a list conflict: either the salt table is wrong or the chain contradicts the list. A listed record with no
    // salt pinned is told in the daily message: the table wants a rebuild (scripts/stocks/b20-salts.mjs --write).
    const dv = b20.derivation
    if (dv && Number.isInteger(dv.sources_disagree)) {
      put('b20:base:derivation', dv.sources_disagree > 0, dv.sources_disagree > 0
        ? `Base: ${dv.sources_disagree} record(s) on Coinbase's list are not given by Base's B20 precompile for Coinbase's factory and their pinned salt (first ${dv.first_disagree || 'unknown'}, block ${dv.block ?? '?'}). They are held as sources_disagree, never green. Check the salt table, then the issuer's list.`
        : 'Base: no record on Coinbase\'s list is contradicted by the B20 precompile any more.')
      // Dark: the precompile checked nothing for some listed token for DERIVE_DARK_CYCLES cycles in a row (one RPC, two
      // that disagree, calls that revert). A standing hold stays, but a new contradiction would not be seen.
      if (Number.isInteger(dv.dark_cycles)) put('b20:base:derivation-dark', dv.dark_cycles >= DERIVE_DARK_CYCLES, dv.dark_cycles >= DERIVE_DARK_CYCLES ? `Base: the B20 precompile has not been read for every listed token for ${dv.dark_cycles} cycles in a row (state ${String(dv.state).slice(0, 20)}, ${dv.unavailable ?? '?'} record(s) unchecked). Holds already made stay; a new contradiction is not seen until it reads again.` : 'Base: the B20 precompile is read for every listed token again.')
      if (Number.isInteger(dv.salt_unknown)) put('b20:base:salts', dv.salt_unknown > 0, dv.salt_unknown > 0 ? `Base: ${dv.salt_unknown} record(s) on Coinbase's list: salt not found, so creation by Coinbase's factory can't be proven on the B20 precompile yet (salt_unknown: this says nothing against them and holds nothing; the factory mirror still checks each creation). Usually a new listing the mirror has not read yet; if it stays, rebuild the table: node scripts/stocks/b20-salts.mjs --write, in a PR.` : 'Base: every listed record has a salt again.')
    }
    if (!starting) put('b20:base:blind', blind, blind ? `Base: the B20 transfer rules have not been read from both RPCs ${Number.isFinite(okAt) ? 'for ' + Math.round((now - okAt) / 60000) + ' min' : 'since the site started'}${b20.last_error ? ' (' + String(b20.last_error).slice(0, 40) + ')' : ''}. Passports say unknown and no change is seen until a read succeeds.` : 'Base: the B20 transfer rules are read again.')
  }
  for (const c of Object.keys(CHAIN_NAME)) {
    const n = CHAIN_NAME[c], s = status?.[c], run = runs[c]
    if (s) {
      const regOld = s.registry_age_s == null || s.registry_age_s > THRESHOLDS.registry_age_s
      put(`registry:${c}`, regOld || s.registry_error, regOld || s.registry_error
        ? `${n}: the issuer list has not been read for ${s.registry_age_s == null ? 'ever' : Math.round(s.registry_age_s / 60) + ' min'}${s.registry_error ? ` (${s.registry_error})` : ''}. Past 15 minutes the site answers "registry unavailable" for ${n}, never "not listed".`
        : `${n}: the issuer list is read again.`)
      const rdOld = s.newest_reading_age_s == null || s.newest_reading_age_s > THRESHOLDS.reading_age_s
      put(`readings:${c}`, rdOld, rdOld ? `${n}: the newest price reading is ${s.newest_reading_age_s == null ? 'missing' : Math.round(s.newest_reading_age_s / 60) + ' min old'}. Passports show it as stale.` : `${n}: price readings are fresh again.`)
      // The list locks (docs/list-locks-tz.md): a record the chain contradicts, or no factory check to lean on.
      if (s.factory_check) {
        const fc = s.factory_check
        put(`factory-check:${c}`, fc.state === 'unavailable', fc.state === 'unavailable' ? `${n}: the factory check is unavailable (no mirror this code trusts, or none that reached a finalized block), so every ${n} record is held: no verdict.${fc.last_error ? ' Last error: ' + String(fc.last_error).slice(0, 120) + '.' : ''}` : `${n}: the factory check is available again.`)
        const first = (s.held || []).find((h) => h.reason !== 'awaiting_factory_confirmation')
        const aw = s.held_awaiting_since ? Math.round((now - Date.parse(s.held_awaiting_since)) / 60e3) : null
        put(`list-awaiting:${c}`, aw != null && aw > 120, aw != null && aw > 120 ? `${n}: a record has been on the issuer list for ${aw} min without the factory check confirming it (normally under an hour). The mirror, or its second RPC, may be stuck; it stays without a verdict until then.` : `${n}: no record has waited long for the factory check.`)
        put(`list-conflict:${c}`, (s.held_conflicts || 0) > 0, s.held_conflicts > 0 ? `${n}: ${s.held_conflicts} record(s) on the issuer list are held because the chain contradicts them (first ${first ? first.address + ': ' + first.reason : 'unknown'}). Verdicts for them are withheld; look at the issuer's list.` : `${n}: no record on the issuer list is contradicted by the chain.`)
        // The new-listing hold (evm/core/stocks/listing-hold.mjs). A burst waits its longer hold, then the chain check,
        // with no hand in it (owner, 11.12): its alert is information only. A listing past its window that two operators' nodes have not confirmed is the chain not backing it (or
        // the check's nodes down). A listing inside its window alone never alerts.
        if (s.held_bursts != null) put(`list-burst:${c}`, s.held_bursts > 0, s.held_bursts > 0 ? `${n}: ${s.held_bursts} new address(es) came in one read, more than the issuer's growth cap (${s.listing_hold?.growth_max ?? '?'}), and wait ${s.listing_hold?.burst_hold_h ?? '?'} h without a verdict, then the chain check. Nothing to do: information only.` : `${n}: no burst of new listings is held.`)
        if (s.held_unconfirmed != null) put(`list-unconfirmed:${c}`, s.held_unconfirmed > 0, s.held_unconfirmed > 0 ? `${n}: ${s.held_unconfirmed} listed address(es) are past their new-listing window and the chain has not confirmed them on two operators' nodes (${s.listing_hold?.chain_check?.mismatch ? s.listing_hold.chain_check.mismatch + ' contradicted' : 'none contradicted'}). They stay without a verdict; look at the issuer's list and the check's nodes.` : `${n}: every listed address past its window is confirmed on chain.`)
      }
      // Another issuer's list on the chain (Ondo on Robinhood, Dinari on Base), read by the site: not fresh, /denylist.json is 503 for both
      // chains, the chain gives no look-alike list, and no address off the primary list is called a look-alike
      // (post-deploy audit, 08.12). A site without the field: no check.
      // A list never read since a start that is younger than CO_LIST_START_GRACE_S is its first read under way (Dinari's
      // takes about two minutes): no entry at all, neither an alert nor a "read again" that would clear one still due.
      for (const co of Array.isArray(s.co_lists) ? s.co_lists : []) {
        if (co.registry_age_s == null && co.fresh === false && Number.isFinite(co.uptime_s) && co.uptime_s >= 0 && co.uptime_s < CO_LIST_START_GRACE_S) continue
        const who = String(co.issuer || 'another issuer'), stale = co.fresh === false
        put(`co-list:${c}:${who}`, stale, stale ? `${n}: the ${who} issuer list has not been read ${co.registry_age_s == null ? 'since the site started' : 'for ' + Math.round(co.registry_age_s / 60) + ' min'}${co.last_read_failed ? ' (its last read failed)' : ''}. Until it is, /denylist.json is 503, ${n} gives no look-alike list, and no address off the primary list is called a look-alike.` : `${n}: the ${who} issuer list is read again.`)
      }
      // Coinbase's announced dividends and splits (evm/core/stocks/corporate-actions.mjs): not fresh, passports say not
      // read. No verdict rests on it. Never read on a site just started is its first read under way, as a co-issuer list's.
      const ca = s.corporate_actions
      if (ca && !(ca.read_age_s == null && Number.isFinite(ca.uptime_s) && ca.uptime_s >= 0 && ca.uptime_s < CO_LIST_START_GRACE_S)) {
        const stale = ca.fresh !== true
        put(`corporate-actions:${c}`, stale, stale ? `${n}: we have had no good copy of Coinbase's list of announced dividends and splits ${ca.read_age_s == null ? 'since the site started' : 'for ' + Math.round(ca.read_age_s / 60) + ' min'}: it could not be read, or most of its entries were suddenly gone and that is not believed at once. Passports say not read, never "none announced"; no verdict changes.` : `${n}: Coinbase's list of announced dividends and splits is read again, and the copy is good.`)
      }
      const impOld = s.impostors_age_s == null || s.impostors_age_s > THRESHOLDS.impostors_age_s
      // Who bought the fake (scripts/stocks/impostor-buyers.mjs): runs that reach the nodes but read no window are not
      // progress, and the counts on /impostors freeze while "as of" would say now (overnight audit, 09.12). A site of a
      // release before the field says nothing.
      if (s.impostor_buyers_age_s !== undefined) {
        const bOld = s.impostor_buyers_age_s == null || s.impostor_buyers_age_s > THRESHOLDS.impostor_buyers_age_s
        // Its ledger is kept whole, never cut (owner, 09.12): past a size someone looks at the disk and the backup.
        const big = Number.isFinite(s.impostor_buyers_ledger_bytes) && s.impostor_buyers_ledger_bytes > THRESHOLDS.impostor_buyers_ledger_bytes
        if (s.impostor_buyers_ledger_bytes !== undefined) put(`impostor-buyers-ledger:${c}`, big, big ? `${n}: the private ledger of look-alike purchases is ${(s.impostor_buyers_ledger_bytes / 1024 ** 3).toFixed(1)} GiB. It is kept whole: check the host's disk and that the backup still takes it.` : `${n}: the private ledger of look-alike purchases is under its size again.`)
        put(`impostor-buyers:${c}`, bOld, bOld ? `${n}: who bought the look-alikes has not moved on ${s.impostor_buyers_age_s == null ? 'since it started' : 'for ' + Math.round(s.impostor_buyers_age_s / 3600) + ' h'} (it reads every hour). The counts on /impostors are frozen; see the stp-impostors journal.` : `${n}: who bought the look-alikes is read again.`)
      }
      // The wallet scan (delta audit of #595): a chain whose one scan costs past half a client's share of the scans'
      // node budget, because its lists grew, leaves each caller few scans a minute and goes busy for good once it passes
      // the whole budget; and a token whose balanceOf keeps failing makes scans of the chain incomplete. Both are told
      // before anyone sees only busy or incomplete.
      const ws = s.wallet_scan
      if (ws && Number.isFinite(ws.calls_per_scan) && Number.isFinite(ws.budget_per_min)) {
        const heavy = ws.calls_per_scan > ws.budget_per_min * SCAN_COST_ALERT_SHARE
        put(`scan-cost:${c}`, heavy, heavy ? `${n}: one wallet scan of this chain now costs ${ws.calls_per_scan} node calls (${ws.targets} tokens on its lists), past an eighth of the scans' ${ws.budget_per_min} a minute. Each caller gets few scans a minute, and past the whole budget every scan of this chain answers busy: raise STP_SCAN_NODE_CALLS_PER_MIN.` : `${n}: a wallet scan of this chain is within its share of the node budget again.`)
      }
      if (ws && Array.isArray(ws.unread_tokens)) {
        // The server decides it on its own hour snapshot (failing_an_hour): an hour of misses, or a miss an hour back with
        // no answer since, so a token goes on alerting through a night with no scan, and a short failure that answered
        // does not. A server without the field: `since`, the start of the clock hour of the first miss, plus that hour.
        const stuck = ws.unread_tokens.filter((u) => typeof u.failing_an_hour === 'boolean' ? u.failing_an_hour : now - Date.parse(u.since) >= THRESHOLDS.scan_unread_token_s * 1000 + 3600_000)
        put(`scan-unread:${c}`, stuck.length > 0, stuck.length ? `${n}: ${stuck.length === 1 ? 'a token' : stuck.length + ' tokens'} on the scan's lists ${stuck.length === 1 ? 'has' : 'have'} failed balanceOf, now and then or always, for over an hour (${stuck.slice(0, 5).map((u) => String(u.address).slice(0, 42) + (Number.isFinite(u.misses_last_full_hour) ? ` ${u.misses_last_full_hour} misses in the last whole hour` : '') + ` since ${String(u.since).slice(11, 16)} UTC`).join(', ')}), so wallet scans of this chain say incomplete. See the stp-web journal for [scan] lines and look at the contract.` : `${n}: every token on the scan's lists has answered balanceOf for an hour again.`)
      }
      // The code reader's day on the host's node (node budget, 14.12). A site without the field, or with the reader off: no check.
      const cr = s.code_reader
      if (cr && Number.isFinite(cr.host_calls)) {
        const over = cr.host_calls > THRESHOLDS.code_reader_host_calls_day
        const top = over ? Object.entries(cr.host_calls_by_method || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m, k]) => `${String(m).slice(0, 32)} ${k}`).join(', ') : ''
        put(`code-reader-budget:${c}`, over, over ? `${n}: the code reader made ${cr.host_calls} calls to the host's node today (${cr.day}), over its budget of ${THRESHOLDS.code_reader_host_calls_day}${top ? ' (' + top + ')' : ''}. The free nodes may be down, or slots are read every cycle again; see the stp-web journal for [code] lines.` : `${n}: the code reader is within its budget on the host's node.`)
      }
      // A site of a release before the field says nothing. waiting and given_up are the site's own predicate for what the
      // impostor list lacks (decimalsGap), the one its pages say "filling" or "stalled" by: a look-alike given up on is an
      // alert at once (no wait fills it); one waiting is, once no run reached the chain for the limit. Nothing lacking is
      // never an alert.
      const dec = s.impostor_decimals
      if (dec && typeof dec === 'object') {
        const gaveUp = Number.isInteger(dec.given_up) && dec.given_up > 0
        const stuck = Number.isInteger(dec.waiting) && dec.waiting > 0 && (dec.ok_age_s == null || dec.ok_age_s > THRESHOLDS.impostor_decimals_age_s)
        const why = [gaveUp ? `the decimals of ${dec.given_up} look-alike(s) could not be read after every try` : null, stuck ? `the decimals of ${dec.waiting} look-alike(s) have not been read ${dec.ok_age_s == null ? 'since the filler started' : 'for ' + Math.round(dec.ok_age_s / 3600) + ' h'}${dec.error ? ` (${String(dec.error).slice(0, 120)})` : ''}` : null].filter(Boolean).join('; ')
        put(`impostor-decimals:${c}`, gaveUp || stuck, why ? `${n}: ${why}. /tokenlist-impostors.json leaves them out; see the stp-impostors journal.` : `${n}: the look-alikes' decimals are read again.`)
      }
      put(`impostors:${c}`, impOld, impOld ? `${n}: the look-alike list is ${s.impostors_age_s == null ? 'missing' : Math.round(s.impostors_age_s / 3600) + ' h old'} (it is rebuilt every hour).` : `${n}: the look-alike list is fresh again.`)
    }
    if (run === undefined) continue
    const runAge = run ? Math.round((now - Date.parse(run.finished_at || run.started_at)) / 1000) : null
    put(`run:${c}`, !run || runAge > THRESHOLDS.run_age_s || run.registry?.error || run.aborted,
      !run ? `${n}: the recorder has written no run today.`
        : runAge > THRESHOLDS.run_age_s ? `${n}: the recorder's last run finished ${Math.round(runAge / 60)} min ago (it runs every 15).`
          : run.registry?.error ? `${n}: the recorder could not read the issuer list (${String(run.registry.error).slice(0, 120)}).`
            : run.aborted ? `${n}: the recorder's last run stopped early (${String(run.aborted).slice(0, 120)}).`
              : `${n}: the recorder runs normally again.`)
    if (!run) continue
    const tokens = run.tokens_considered || 0
    if (tokens > 0) {
      const pe = (run.pair_read_errors || 0) / tokens
      put(`dexscreener:${c}`, pe > THRESHOLDS.pair_error_share, pe > THRESHOLDS.pair_error_share ? `${n}: DexScreener failed for ${run.pair_read_errors} of ${tokens} tokens in the last run (rate limit or outage). Prices then rest on the chain alone where it can read them.` : `${n}: DexScreener answers again.`)
      const oc = run.onchain
      const oe = oc ? (oc.error ? 1 : (oc.read_errors || 0) / tokens) : 0
      put(`rpc:${c}`, oe > THRESHOLDS.onchain_error_share, oe > THRESHOLDS.onchain_error_share ? `${n}: the chain could not be read${oc?.error ? ` (${String(oc.error).slice(0, 100)})` : ` for ${oc?.read_errors} of ${tokens} tokens`}. Prices then rest on the aggregators, with evidence: none.` : `${n}: the chain is read again.`)
      const dis = (run.refused?.sources_disagree || 0) / tokens
      put(`disagree:${c}`, dis > THRESHOLDS.disagree_share, dis > THRESHOLDS.disagree_share ? `${n}: for ${run.refused.sources_disagree} of ${tokens} tokens the chain and an aggregator disagree by more than 2% on the deepest pool. One of the sources may be wrong.` : `${n}: the price sources agree again.`)
    }
    // A deepest pool apart from its token's other pools (evm/core/stocks/peg.mjs pools_disagree): the premium is withheld,
    // and someone should look at that pool, because it is either a kind the chain reader cannot read or an aggregator
    // mispricing it (04.12: one such pool gave a token false premiums for days and nobody was told). Told in the daily
    // message (alert-digest.mjs), not at once: it is a task, not an outage, and it comes and goes with the pools' depth.
    const lone = run.refused?.pools_disagree || 0
    const names = (Array.isArray(run.lone_pools) ? run.lone_pools : []).map((p) => `${p.symbol ?? '?'} (${p.dex_id ?? 'pool'} ${p.pool ?? '?'})`)
    put(`lone-pool:${c}`, lone > 0, lone > 0
      ? `${n}: for ${lone} token${lone === 1 ? '' : 's'} the deepest pool stands apart from the token's other pools, so no premium is shown: ${names.slice(0, 10).join(', ') || 'see the last run row'}${names.length > 10 ? ` and ${names.length - 10} more` : ''}. Check whether the chain reader can read that pool, or the aggregator misprices it.`
      : `${n}: every deepest pool agrees with its token's other pools again.`)
    // The life of each pool: a run row of a release before it has no pool_life, and says nothing.
    if (run.pool_life) put(`pool-life:${c}`, Boolean(run.pool_life.error || run.pool_life.invalid), run.pool_life.error ? `${n}: the pool life was not written in the last run (${String(run.pool_life.error).slice(0, 120)}). Pool events and their alerts are missing until it is.` : run.pool_life.invalid ? `${n}: ${run.pool_life.invalid} pool event(s) failed their schema, or token record(s) could not be folded, in the last run; they were not written.` : `${n}: the pool life is written again.`)
    slowRuns(put, n, 'slow:' + c, run, prevRuns[c])
    mirrorChecks(put, n, c, mirrors[c], now)
    const sc = run.shape_changes || {}
    for (const [src, changes] of Object.entries(sc)) put(`shape:${c}:${src}:${run.finished_at}`, true, `${n}: the format of ${src} changed: ${changes.slice(0, 5).join('; ')}${changes.length > 5 ? `; and ${changes.length - 5} more` : ''}. Check the reader before it matters.`)
  }
  return out
}

/** Below this the settlement wallet cannot pay a day's gas budget (DAILY_GAS_WEI in the x402 module): top it up. */
export const SETTLEMENT_GAS_MIN_WEI = 3n * 10n ** 14n
/** A late settlement is announced in the run after it is logged, once (alert() sends a key at most hourly). */
export const LATE_SETTLEMENT_WINDOW_S = 20 * 60
/** A payment on the module's reconcile record is reminded once a day while it stays there. */
export const RECONCILE_EVERY_MS = 24 * 3600e3
/** At most this many payments on the record get an alert each; the rest are one alert with their count. */
export const RECONCILE_EACH_MAX = 5
/** The module's reasons, in words. Anything else is shown as unreadable, never as its raw text. */
export const RECONCILE_WHY = Object.freeze({
  no_receipt: 'it was broadcast and the chain gave no answer by the end of the watch',
  receipt_not_the_payment: 'its receipt could not be read as the payment',
  restart_during_watch: 'the site restarted while it was watching the transaction',
  // Outside review, 08.12.
  facilitator_no_answer: 'Coinbase\'s facilitator was asked to settle it and gave no answer, so no transaction is known',
  facilitator_failed_on_chain: 'Coinbase\'s facilitator said the settlement failed on chain',
  reverted_authorization_used: 'our transaction reverted, but the chain says the payer\'s authorization was used by another one',
  revert_unconfirmed: 'our transaction reverted, and the chain could not say whether the payer\'s authorization was used',
  // Post-deploy audit, 08.12: two codes the module writes that had no words, so the alert said "could not be read".
  reverted_authorization_live: 'our transaction reverted while the payer\'s authorization was still valid: the USDC has not moved yet, but anyone holding that signature (it is public in our reverted calldata) may still use it until it expires',
  unknown_after_broadcast: 'the settlement failed after it may have reached the chain, with no transaction hash known, so whether the USDC moved is not known',
  // Outside review, 12.12.
  restart_during_settle: 'the site restarted while Coinbase\'s facilitator was settling it, so no transaction is known',
  preempted_lookup_failed: 'the chain says the payer\'s authorization was used, and the lookup of the transaction that used it failed',
  preempted_after_ledger_loss: 'the payer\'s authorization was used by a transaction that paid us, found just after the site started without its payment ledger, so whether that payment already bought a pass is not known here',
  preempted_by_our_wallet_unrecorded: 'the payer\'s authorization was used by a transaction our own wallet sent, which the payment ledger has no record of',
  preempted_not_found: 'the chain says the payer\'s authorization was used, and no transaction of it was found, so whether it paid us is not known yet',
  preempted_sender_unknown: 'the payer\'s authorization was used by a transaction that paid us, and the chain did not say who sent it, so it may be our own settlement with no record here',
  // Outside audit, 15.12, second pass.
  preempted_found_outside_window: 'the payer\'s authorization was used earlier than this payment, by a transaction that paid us, found by the wide search',
  facilitator_settle_failed: 'Coinbase\'s facilitator answered that it did not settle it, with no transaction, and may still hold the signature',
})
/** What to do, where it is not the usual refund-if-it-moved: a reason with words here and no entry gets RECONCILE_ACT_REFUND, a reason with no words RECONCILE_ACT_DEFAULT. */
export const RECONCILE_ACT = Object.freeze({
  // The USDC has NOT moved: a refund now would pay the payer twice if the authorization is used later.
  // The payment may already have bought a pass before the ledger was lost: a refund then pays twice (outside review, 12.12).
  preempted_after_ledger_loss: 'Do not refund yet: check the site\'s journal from before the ledger was lost for a pass sold with this transaction. If one was, nothing is owed; if none was, refund the payer by hand. Restore the ledger from its backup if there is one.',
  preempted_sender_unknown: 'Do not refund yet: look the transaction up on BaseScan. If our settlement wallet sent it, check the site\'s journal for a pass sold with it; if none was, or someone else sent it and no pass was given, refund the payer by hand.',
  preempted_by_our_wallet_unrecorded: 'Do not refund yet: our own wallet sent it, so it was settled by this site and the pass was most likely given; check the site\'s journal for a pass sold with this transaction. If none was, refund the payer by hand.',
  // Outside audit, 15.12, second pass: an earlier presentation of the same payment may have bought the pass.
  preempted_found_outside_window: 'Do not refund yet: check the site\'s journal for a pass sold with this transaction. If none was, refund the payer by hand; if one was, nothing is owed. Resolve it on the record once that is settled.',
  reverted_authorization_live: 'Do not refund yet: check whether the authorization was used after it expires (its validBefore). If it was used and no pass was given, refund the payer by hand; if it expired unused, nothing moved and nothing is owed. The payer\'s retry asks the chain again and clears the record if it paid.',
})
// A reason this release has no words for holds the refund, as x402-ref.mjs does (outside audit, 15.12, third pass): a
// new reason must never read as "refund it".
export const RECONCILE_ACT_DEFAULT = 'Do not refund yet: this reason is not one this release knows, so a pass may already have been given; check the site\'s journal for this payment first, and resolve it on the record once that is settled.'
export const RECONCILE_ACT_REFUND = 'If it succeeded on chain and no pass was given, refund the payer by hand (a refund does not cancel the pass: a payer who retries later still gets one).'

/**
 * Paid passes (apps/stocks-web.mjs paymentsStatus): selling paused after failed settlements, a broadcast still without
 * a receipt after the module's watch (refund by hand if the USDC moved), a payment on the module's reconcile record
 * (reminded daily while it is there), and gas on the settlement wallet. Nothing when
 * passes are off. A late settlement is never "resolved": it is a task for a person, sent once.
 */
// The public ref of a payment: 32 hex of an HMAC under the ledger's salt. Nothing else is sent on (A3, 12.12).
const REF_RE = /^[0-9a-f]{32}$/
export function paymentChecks ({ payments, balanceWei = null, balanceError = null, now }) {
  if (!payments || !payments.enabled) return []
  const out = []
  const paused = Boolean(payments.paused_until) && Date.parse(payments.paused_until) > now
  out.push({ key: 'x402:paused', bad: paused, text: paused
    ? 'paid passes are paused until ' + payments.paused_until + ': several settlements in a row failed on chain after they were sent. Look at the stp-web journal ([x402] settlement failed) before it resumes.'
    : 'paid passes are on sale again.' })
  // The reconcile record (outside audit, 06.12): a payment whose USDC may have reached the payee with no pass given. The
  // module keeps it on disk until the pass is granted after all, the chain shows nothing was taken, or a person marks it
  // resolved, never dropped by age (15.12); while it is there, a reminder a day.
  // Each payment by its ref alone, an HMAC of the payer and the authorization's nonce under the ledger's salt (outside
  // audit, 12.12 and 15.12): a transaction's calldata names the payer, so neither a transaction nor a raw nonce goes out
  // to Telegram. Only the ledger turns a ref back into the payment, with scripts/stocks/x402-ref.mjs on the host.
  const owed = new Set()
  const listed = Array.isArray(payments.to_reconcile) ? payments.to_reconcile : []
  let told = 0
  const restWhy = new Map() // the reasons of the entries past the ones told, for one summary (outside audit, 15.12)
  for (const e of listed) {
    const ref = REF_RE.test(String(e?.ref || '')) ? e.ref : null
    if (!ref || !Number.isFinite(Date.parse(e.at))) continue
    owed.add(ref)
    if (told >= RECONCILE_EACH_MAX) { const w = Object.hasOwn(RECONCILE_WHY, e.why) ? e.why : 'unknown'; restWhy.set(w, (restWhy.get(w) || 0) + 1); continue } // counted below in one alert, never a burst of them
    told++
    const why = Object.hasOwn(RECONCILE_WHY, e.why) ? RECONCILE_WHY[e.why] : 'its outcome could not be read'
    const where = 'On the host, node scripts/stocks/x402-ref.mjs ' + ref + ' reads its payer, nonce and transaction (' + (e.transaction_known === true ? 'a transaction is known' : 'no transaction is known: look on the USDC contract for the AuthorizationUsed event with the payer and nonce') + ') from the payment ledger.'
    const act = Object.hasOwn(RECONCILE_ACT, e.why) ? RECONCILE_ACT[e.why] : Object.hasOwn(RECONCILE_WHY, e.why) ? RECONCILE_ACT_REFUND : RECONCILE_ACT_DEFAULT
    out.push({ key: 'x402:reconcile:' + ref, bad: true, everyMs: RECONCILE_EVERY_MS, text: 'a pass payment needs a person since ' + new Date(Date.parse(e.at)).toISOString() + ': ' + why + '. ' + where + ' ' + act + ' The record stays until the pass is granted, the chain shows nothing was taken, or it is marked resolved (x402-ref.mjs --resolved ' + ref + '); until then this is repeated daily.' })
  }
  // What the alerts above do not cover: entries past the ones told, past the 50 the status shows, or malformed; and a
  // record the site could not read at all. Each is an alert, never silence (outside review, 06.12).
  const total = Number.isInteger(payments.to_reconcile_total) ? Math.max(payments.to_reconcile_total, listed.length) : listed.length
  const rest = total - told
  out.push({ key: 'x402:reconcile-more', bad: rest > 0, everyMs: RECONCILE_EVERY_MS, text: rest > 0
    ? rest + ' more pass payment(s) on the reconcile record than the alerts name' + (restWhy.size ? ' (by reason, of those listed: ' + [...restWhy].sort((a, b) => b[1] - a[1]).map(([w, c]) => w + ' ' + c).join(', ') + ')' : '') + ': see /stocks/api/status/payments, and node scripts/stocks/x402-ref.mjs <ref> on the host for each.'
    : 'every payment on the reconcile record has its own alert.' })
  // The record at its bound (outside audit, 15.12): no entry is dropped. Since the second pass sales go on, and only the
  // entries an outsider can mint (the chain shows the payment used and nothing of it was found) are no longer recorded.
  out.push({ key: 'x402:reconcile-full', bad: payments.to_reconcile_full === true, everyMs: RECONCILE_EVERY_MS, text: payments.to_reconcile_full === true
    ? 'the reconcile record of pass payments is full of payments the chain showed used with nothing of them found: new ones of that kind are not recorded (sales go on, and the journal names each by its ref) until a person resolves entries on it (node scripts/stocks/x402-ref.mjs <ref>, then --resolved once each is settled).'
    : 'the reconcile record has room again: every payment that needs a person is recorded.' })
  // Outside review, 12.12: a ledger that cannot be written refuses every new sale; said once an hour, not per buyer.
  out.push({ key: 'x402:ledger', bad: payments.ledger_unwritable === true, text: payments.ledger_unwritable === true
    ? 'the payment ledger (STP_X402_STATE) cannot be written: every new pass sale is refused with 429 until it can. Check the disk, the permissions of the ledger\'s directory, and the stp-web journal ([x402] ALERT the ledger could not be written).'
    : 'the payment ledger can be written again: pass sales are open.' })
  out.push({ key: 'x402:reconcile-unreadable', bad: payments.to_reconcile_unreadable === true, everyMs: RECONCILE_EVERY_MS, text: payments.to_reconcile_unreadable === true
    ? 'the reconcile record of pass payments could not be read, or the payment ledger did not read and was set aside (a file <ledger>.unreadable-* beside STP_X402_STATE): payments that may need a refund are not shown. Look at the stp-web journal ([x402] ALERT), check the set-aside file, and move it away once it is checked.'
    : 'the reconcile record of pass payments is readable again.' })
  // A late settlement by its ref, never its transaction (outside audit, 15.12). One no ref names is never listed: the
  // site counts them, and the count is one alert of its own, with no transaction or address in it.
  for (const e of Array.isArray(payments.late_settlements) ? payments.late_settlements : []) {
    const at = Date.parse(e?.at)
    if (!Number.isFinite(at) || !(now - at < LATE_SETTLEMENT_WINDOW_S * 1000)) continue
    const ref = REF_RE.test(String(e?.ref || '')) ? e.ref : null
    if (!ref) continue // malformed: the site lists only refs, and counts the rest below
    if (owed.has(ref)) continue // the reconcile line above says it, and better
    out.push({ key: 'x402:late:' + ref, bad: true, text: 'a pass payment was sent and has no receipt after 10 minutes (ref ' + ref + ': node scripts/stocks/x402-ref.mjs ' + ref + ' on the host names it). If the USDC moved and no pass was given, refund it by hand (the stp-web journal line [x402] settled is the record).' })
  }
  const unnamed = Number.isInteger(payments.late_settlements_unnamed) && payments.late_settlements_unnamed > 0 ? payments.late_settlements_unnamed : 0
  out.push({ key: 'x402:late-unnamed', bad: unnamed > 0, text: unnamed > 0
    ? unnamed + ' pass payment(s) in the last day were sent and had no receipt after 10 minutes, and no ref names them: see the stp-web journal ([x402] ALERT late settlement) for each transaction. If the USDC moved and no pass was given, refund it by hand.'
    : 'no late pass payment without a ref in the last day.' })
  out.push({ key: 'x402:confirm', bad: payments.confirm_degraded === true, text: payments.confirm_degraded === true
    ? 'no independent node confirms an expired payment (STP_X402_CONFIRM_RPC_BASE is unset, off, not a public https node, or the settlement node itself): no payment is written off as expired unused, each stays on the reconcile record. Set it to another operator\'s Base node in /etc/pos/web.env.'
    : 'an independent node confirms expired payments again.' })
  // A purchase the payment module threw on (outside audit, 08.12, B-1): the site could not tell the client the outcome,
  // so a person looks. Announced once, in the run after it happened, as a late settlement is.
  for (const e of Array.isArray(payments.purchase_unknown) ? payments.purchase_unknown : []) {
    const at = Date.parse(e?.at)
    if (!Number.isFinite(at) || !(now - at < LATE_SETTLEMENT_WINDOW_S * 1000) || !['limit', 'pass'].includes(e?.route)) continue
    // The running number keeps two failures in the same minute two alerts (pre-merge audit, 08.12).
    out.push({ key: 'x402:unknown:' + new Date(at).toISOString() + (Number.isInteger(e?.n) && e.n > 0 ? ':' + e.n : ''), bad: true, text: 'a pass purchase failed inside the payment module at ' + new Date(at).toISOString() + ' (' + e.route + ' route) and its outcome is not known: the client was told not to sign a new payment, that the same request again gives the pass if the payment is found, and to write to hello@proofofstock.com with the transaction if it is refused. Look at the stp-web journal ([x402] ALERT purchase outcome unknown) and at the settlement wallet on Basescan; if USDC moved and no pass was given, refund it by hand.' })
  }
  // The node may be the owner's keyed URL (/etc/pos/rpc.env): its failure is told without any URL (audit, 09.12).
  if (balanceError) out.push({ key: 'x402:gas', bad: true, text: 'the gas balance of the settlement wallet ' + payments.settlement_wallet + ' could not be read (' + redactUrls(balanceError).slice(0, 80) + ').' })
  else if (balanceWei != null) {
    const low = BigInt(balanceWei) < SETTLEMENT_GAS_MIN_WEI
    out.push({ key: 'x402:gas', bad: low, text: low
      ? 'the settlement wallet ' + payments.settlement_wallet + ' holds ' + (Number(BigInt(balanceWei)) / 1e18).toFixed(6) + ' ETH on Base, less than a day of gas: top it up or passes will be refused.'
      : 'the settlement wallet has gas again.' })
  }
  return out
}

/** The ETH balance of an address on Base, through STP_RPC_BASE or the public node. */
export async function baseBalance (address, { env = process.env, fetchImpl = fetch } = {}) {
  const r = await fetchImpl(env.STP_RPC_BASE || 'https://mainnet.base.org', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [address, 'latest'] }) })
  const j = await r.json()
  if (!j || typeof j.result !== 'string') throw new Error((j && j.error && j.error.message) || 'no balance in the answer')
  return BigInt(j.result)
}

/**
 * The issuer's list against its factory on chain (scripts/stocks/issuer-mirror.mjs). A token on the list that the
 * factory never created is the one that matters: the list, or the mirror, is wrong, and a person should look. A mirror
 * that has not caught up says nothing; one not updated for 2 hours says so. Tokens the factory made that the list
 * leaves out are normal (tests, delisted, not yet listed) and never alert.
 */
export function mirrorChecks (put, name, chain, mirror, now) {
  if (mirror === undefined) return
  // Freshness is the age of the newest finalized block the mirror has reached (last_ok.target_block_time), never the
  // last attempt (updated_at: a failing RPC looked fresh) nor the last success (last_ok.at: a finalized block stuck for
  // days was reached again every run and looked fresh; outside reviews, 25.11). Normal is about half an hour: the
  // finality lag plus one run. A first backfill that is moving, without an error, is reported but does not page.
  const okAge = mirror?.last_ok?.target_block_time ? Math.round((now - Date.parse(mirror.last_ok.target_block_time)) / 1000) : null
  const tryAge = mirror?.updated_at ? Math.round((now - Date.parse(mirror.updated_at)) / 1000) : null
  const backfilling = mirror && okAge == null && !mirror.last_error && tryAge != null && tryAge <= 7200
  const bad = mirror === null || (okAge == null ? !backfilling : okAge > 7200)
  const err = mirror?.last_error ? ` Last error: ${String(mirror.last_error).slice(0, 120)}.` : ''
  // Until the slow reconcile has walked the whole range once, issuers-own.mjs takes the record as incomplete and no token
  // is called a look-alike for its naming alone: that must not last unseen (review 29.12).
  const unwalked = okAge != null && !Number.isFinite(Date.parse(String(mirror?.reconcile?.finished_at ?? '')))
  put('mirror-unwalked:' + chain, unwalked, unwalked
    ? name + ': the chain mirror has not finished its first full second pass, so no token is called a look-alike for its naming alone until it does.'
    : name + ': the chain mirror has finished its full second pass.')
  put('mirror-stale:' + chain, bad,
    mirror === null ? name + ': the chain mirror of the issuer list has not been built yet, or its file is not one this code trusts (it is rebuilt from the start).'
      : backfilling ? name + ': the chain mirror is backfilling to the finalized block (scanned to ' + mirror.scanned_to + ').'
        : okAge == null ? name + ': the chain mirror has never reached a finalized block.' + err
          : okAge > 7200 ? name + ': the newest finalized block the chain mirror has reached is ' + Math.round(okAge / 60) + ' min old (normally about 30): the mirror, or the chain\'s finality, is stuck.' + err
            : name + ': the chain mirror of the issuer list is caught up again.')
  // A creation the chain no longer holds (scripts/stocks/issuer-mirror.mjs revalidateMirror): a person looks. It stays
  // bad for 7 days after the last revocation, so it is seen, then rests; the record stays in the mirror for good.
  const recent = (mirror?.revoked || []).filter((r) => now - Date.parse(r.revoked_at) <= 7 * 864e5)
  put('mirror-revoked:' + chain, recent.length > 0, recent.length ? name + ': ' + recent.length + ' token creation(s) the issuer\'s factory was recorded making are no longer on the chain (first ' + recent[0].address + ': ' + recent[0].why + '). Look before trusting it.' : name + ': no token creation has been taken back in the last 7 days.')
  const c = mirror?.comparison
  if (!c) return
  // A listing newer than LISTING_GRACE_MS is not a finding (19.12: Coinbase listed ten tokens before the block that
  // created them was finalized, and the red alert said "never created" for one run). Its verdict is withheld meanwhile,
  // as before. Past the grace, or when the lookup found code the factory did not create, a person looks.
  const odd = c.on_list_not_created || []
  const waiting = mirror.awaiting && typeof mirror.awaiting === 'object' ? mirror.awaiting : {}
  const since = (a) => { const t = Date.parse(waiting[a]?.since); return Number.isFinite(t) ? t : -Infinity }
  const elsewhere = odd.filter((a) => waiting[a]?.result === 'created_elsewhere')
  const late = odd.filter((a) => !elsewhere.includes(a) && now - since(a) >= LISTING_GRACE_MS)
  const fresh = odd.length - elsewhere.length - late.length
  const lookedOf = (a) => (waiting[a]?.result ? 'lookup: ' + String(waiting[a].result).slice(0, 24) : 'not looked up yet')
  put('mirror-list:' + chain, elsewhere.length + late.length > 0,
    elsewhere.length ? name + ': ' + elsewhere.length + ' token(s) on the issuer list have code on chain that its factory did not create (first ' + elsewhere[0] + ')' + (late.length ? ', and ' + late.length + ' more not seen created at all for over ' + Math.round(LISTING_GRACE_MS / 60e3) + ' min' : '') + '. The list or the mirror is wrong; verdicts for those tokens are withheld.'
      : late.length ? name + ': ' + late.length + ' token(s) on the issuer list have not been seen created by its factory for over ' + Math.round(LISTING_GRACE_MS / 60e3) + ' min (first ' + late[0] + ', ' + lookedOf(late[0]) + '). The list, the mirror or its RPC is wrong; verdicts for those tokens are withheld until the mirror sees each creation.'
        : fresh > 0 ? name + ': no token on the issuer list is overdue for its factory creation (' + fresh + ' new listing(s) wait for a finalized block).'
          : name + ': every token on the issuer list was seen created by its factory on chain again.')
}
/** How long a new listing may wait for the mirror to see its creation before it alerts: finality, then two runs. */
export const LISTING_GRACE_MS = 60 * 60e3

/**
 * Warn before the deadline is hit (12.11: a Robinhood run stopped at its deadline with no warning before). Bad when
 * the last two runs both used 80% or more of their time budget; resolved when both are back under 70%; between the
 * two, nothing is said, so a run near the line neither pages nor resolves.
 */
export function slowRuns (put, name, key, run, prev) {
  const share = (r) => (r && r.duration_s != null && r.budget_s > 0 ? r.duration_s / r.budget_s : null)
  const a = share(run), b = share(prev)
  if (a == null || b == null) return
  if (a >= 0.8 && b >= 0.8) put(key, true, `${name}: the recorder used ${Math.round(a * 100)}% of its time budget (${Math.round(run.duration_s)} of ${run.budget_s} s) two runs in a row. Nothing is missing yet; one more slow source and a run stops early.`)
  else if (a < 0.7 && b < 0.7) put(key, false, `${name}: the recorder is back under 70% of its time budget.`)
}

/** The last n run rows of a chain's recorder, newest first (today's file, then yesterday's). */
export function lastRuns (root, now, n = 2) {
  const out = []
  for (const d of [0, 1]) {
    const f = path.join(root, 'stock-peg', `stock-peg-runs-${new Date(now - d * 864e5).toISOString().slice(0, 10)}.jsonl`)
    let text
    try { text = fs.readFileSync(f, 'utf8') } catch (_) { continue }
    const lines = text.trim().split('\n').filter(Boolean)
    for (let i = lines.length - 1; i >= 0 && out.length < n; i--) { try { out.push(JSON.parse(lines[i])) } catch (_) { /* a torn line */ } }
    if (out.length >= n) break
  }
  return out
}

// The token streams (scripts/stocks/data-roots.mjs): the collector writes a chain's token-static day file each time it
// sees a new token. Measured on the host on 12.11 over 30 days of observed_at: quiet stretches of up to 5.1 h on an
// ordinary day, and one real outage of about 30 h on both chains (1 to 2 Nov). 8 h is past every ordinary quiet stretch
// and catches an outage within a third of a day. STP_TOKEN_STREAM_MAX_AGE_H overrides it.
/** Where health-check keeps its B20 cursor: STP_B20_SENT, else beside the alert state, in the unit's state directory. */
export const b20SentFile = (env = process.env) => env.STP_B20_SENT || path.join(path.dirname(env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json'), 'b20-sent.json')
/** At most this many events in one Telegram message, and this many characters (Telegram takes 4,096). */
export const B20_BATCH_EVENTS = 25
export const B20_MESSAGE_CHARS = 3_800
/** A Telegram retry_after up to this long is waited for in the run; a longer one leaves the rest for the next run. */
export const B20_RETRY_WAIT_MAX_S = 30
/** The run's own budget for B20 messages, inside the unit's two minutes. */
export const B20_RUN_BUDGET_MS = 60_000
/** A reader whose last successful cycle is older than this is blind: four refresh cycles. */
export const B20_BLIND_S = 20 * 60
/** Cycles in a row in which Base's B20 precompile checked nothing for some listed token before stp-health tells it (15 min). */
export const DERIVE_DARK_CYCLES = 3
/** Cycles in a row (5 minutes each) in which the third RPC stood in for one of the B20 pair before the pair is told as degraded. */
export const B20_PAIR_DEGRADED_CYCLES = 12

/** Runs a batch may fail to reach Telegram before it is moved past, and said as undelivered. */
export const B20_SKIP_AFTER_RUNS = 3

/**
 * The cursor file: { ok, state, legacy }. A missing file is { ok: true, state: null }. The file the deployed release
 * before this one kept here, `{ tokens, told }` (a baseline and the ids it told), is { ok: true, state: null, legacy:
 * true }: its outbox did not exist, so everything the new outbox holds is still to be told. Anything else without a valid
 * cursor, or a file that cannot be read or parsed, is { ok: false }, and stops the run with a health alert.
 */
export function readB20State (file) {
  let raw
  try { raw = fs.readFileSync(file, 'utf8') } catch (e) { return e && e.code === 'ENOENT' ? { ok: true, state: null } : { ok: false } }
  let j
  try { j = JSON.parse(raw) } catch (_) { return { ok: false } }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false }
  if (Number.isInteger(j.cursor) && j.cursor >= 0) return { ok: true, state: j }
  const legacy = !('cursor' in j) && Object.keys(j).length > 0 && Object.keys(j).every((k) => k === 'tokens' || k === 'told') && (j.tokens == null || (typeof j.tokens === 'object' && !Array.isArray(j.tokens))) && (j.told == null || Array.isArray(j.told))
  return legacy ? { ok: true, state: null, legacy: true } : { ok: false }
}
/** Write the cursor file, atomically: true when it landed. */
export function writeB20State (file, state) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 }); fs.renameSync(tmp, file); return true } catch (_) { return false }
}
/** One event as a line of the message: its stable id first, then what changed. */
export const b20EventLine = (e) => `[${e.id}] ` + changeText({ symbol: typeof e.symbol === 'string' ? e.symbol.slice(0, 16) : null, token: e.token, block: e.block }, [e]).replace(/ The issuer's own rule, not a verdict change\.$/, '')

/**
 * The B20 changes the site's outbox holds (docs/b20-transfers-tz.md §5), told to the owner exactly as promised: read with
 * a resumable cursor (`fetchEvents(after)` gives { events, oldest, last }, `last` the outbox's high-water mark), a burst
 * batched into few messages, each line with its event's stable id. An event counts as told only when Telegram took the
 * message (HTTP 200, ok and a message id); a short 429 retry_after is waited for. The cursor is saved after each
 * message, and a save that fails stops the run. A batch Telegram keeps refusing is tried again for B20_SKIP_AFTER_RUNS
 * runs, then moved past and said as undelivered, so it never blocks the ones after it. A missing cursor file is a first
 * run, which tells every event the site still holds; the release before this one's file (no cursor) starts the cursor at
 * the outbox's high-water mark, telling nothing twice; a file that cannot be read stops and is a health alert. Events
 * the site no longer holds, gaps inside the outbox, and an outbox that was reset are said, never skipped in silence.
 * Every fetch and send is held to the run's budget. At-least-once: a message Telegram took whose answer was lost is
 * sent again, with the same ids.
 * @returns {Promise<{ sent: string[], checks: object[] }>}
 */
export async function sendB20Events ({ fetchEvents, file, send = (text) => sendTelegram(text, { env: process.env }), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clock = () => Date.now(), budgetMs = B20_RUN_BUDGET_MS, write = writeB20State }) {
  const st = readB20State(file)
  const stateCheck = (bad, text) => ({ key: 'b20:state', bad, text })
  if (!st.ok) return { sent: [], checks: [stateCheck(true, 'The B20 alert cursor file cannot be read, so B20 changes are not being told. Fix or remove it (removing it tells again every change the site still holds).')] }
  const start = clock()
  const left = () => budgetMs - (clock() - start)
  const within = (p) => { let tm; return Promise.race([p, new Promise((r) => { tm = setTimeout(() => r(TIMEOUT), Math.max(0, left())) })]).finally(() => clearTimeout(tm)) }
  const TIMEOUT = Symbol('timeout')
  const sent = [], checks = []
  // The deployed release before this one kept a baseline here, and had no outbox: the outbox is new, so everything it
  // holds is still to be told. The cursor starts at 0, like a first run.
  let cursor = st.state ? st.state.cursor : 0
  let epoch = st.state && typeof st.state.epoch === 'string' ? st.state.epoch : null
  let fail = st.state && st.state.fail && Number.isInteger(st.state.fail.first) ? st.state.fail : null
  const save = (extra = {}) => write(file, { cursor, ...(epoch ? { epoch } : {}), ...(fail ? { fail } : {}), ...extra })
  let first = true
  for (;;) {
    if (left() <= 0) break
    let page
    try { page = await within(fetchEvents(cursor)) } catch (_) { break }
    if (page === TIMEOUT || !page || !Array.isArray(page.events)) break
    const lines = []
    // The outbox was reset: another epoch than the one our cursor counts in, or a high-water mark below our cursor.
    // Said, and read from its new start.
    const otherEpoch = first && typeof page.epoch === 'string' && epoch && page.epoch !== epoch
    if (first && typeof page.epoch === 'string' && !epoch) epoch = page.epoch
    if (otherEpoch || (first && Number.isInteger(page.last) && page.last < cursor)) {
      lines.push(`B20: the site's outbox was reset (a new outbox${Number.isInteger(page.last) ? ', its last change ' + page.last : ''}, ours was ${cursor}); its changes are told from the start.`)
      epoch = typeof page.epoch === 'string' ? page.epoch : epoch
      cursor = 0
      try { page = await within(fetchEvents(0)) } catch (_) { break }
      if (page === TIMEOUT || !page || !Array.isArray(page.events)) break
    }
    first = false
    const batch = []
    let prev = cursor
    for (const e of page.events) {
      if (!e || !Number.isInteger(e.seq) || e.seq <= prev || typeof e.id !== 'string') continue
      const line = b20EventLine(e)
      const gap = e.seq > prev + 1 ? `B20: changes ${prev + 1} to ${e.seq - 1} are not in the site's outbox; they were dropped before they were told (its journal, [b20] lines, holds them).` : null
      if (batch.length >= B20_BATCH_EVENTS || lines.join('\n').length + line.length + (gap ? gap.length : 0) > B20_MESSAGE_CHARS) break
      if (gap) lines.push(gap)
      batch.push(e); lines.push(line); prev = e.seq
    }
    // Everything after our cursor is gone from the outbox (only its high-water mark is left): said, and moved past.
    let skipTo = batch.length ? batch[batch.length - 1].seq : cursor
    if (!batch.length && Number.isInteger(page.last) && page.last > cursor && !page.events.some((e) => e && e.seq > cursor)) {
      lines.push(`B20: changes ${cursor + 1} to ${page.last} are not in the site's outbox; they were dropped before they were told.`)
      skipTo = page.last
    }
    if (!lines.length) break
    const text = `${LEVELS.low} Proof of Stock: B20 transfer rules changed on Base (the issuer's own rules, not a verdict change):\n` + lines.join('\n')
    let r = await within(send(text))
    if (r !== TIMEOUT && !r.ok && Number.isFinite(r.retryAfterS) && r.retryAfterS <= B20_RETRY_WAIT_MAX_S && left() > r.retryAfterS * 1000) { await sleep(r.retryAfterS * 1000); r = await within(send(text)) }
    if (r === TIMEOUT || !r.ok) {
      // Not taken. Counted per batch across runs. Past B20_SKIP_AFTER_RUNS it is moved past only when Telegram is shown
      // to work: a short loss notice naming its ids is sent, and only if that one is taken is the batch moved past. In
      // an outage (the notice fails too) everything stays pending.
      const head = batch.length ? batch[0].seq : skipTo
      fail = fail && fail.first === head ? { first: head, runs: fail.runs + 1 } : { first: head, runs: 1 }
      if (fail.runs < B20_SKIP_AFTER_RUNS) { save(); break }
      const notice = `B20: ${batch.length} change(s) could not be delivered after ${fail.runs} runs and were moved past so the ones after them are told: ${batch.map((e) => e.id).join(', ').slice(0, 900)}. The site's journal ([b20] lines) holds them.`
      const n = await within(send(LEVELS.medium + ' Proof of Stock: ' + notice))
      if (n === TIMEOUT || !n.ok) { save(); break }
      checks.push({ key: `b20:undelivered:${head}`, bad: true, text: notice })
      fail = null
    }
    if (!save({ cursor: skipTo, fail: undefined })) { checks.push(stateCheck(true, 'The B20 alert cursor file cannot be written; the last message was sent and may be sent again. B20 alerts are stopped until it is fixed.')); return { sent: [...sent, ...(r !== TIMEOUT && r.ok ? batch.map((e) => e.id) : [])], checks } }
    if (r !== TIMEOUT && r.ok) sent.push(...batch.map((e) => e.id))
    cursor = skipTo
    fail = null
  }
  checks.push(stateCheck(false, 'The B20 alert cursor file is readable and written again.'))
  return { sent, checks }
}

// ---------------------------------------------------------------------------------------------------------------- pools
// The life of each pool (evm/core/stocks/pool-life.mjs): the recorder appends events to each chain's
// <root>/stock-peg/history/pools-<day>.jsonl; the big ones (isMajor: the token's deepest pool, or one that once held
// MAJOR_PEAK_USD) are told to the owner here, read with a cursor per chain { day, line } kept beside the alert state.
// A chain with no cursor yet starts at the end of what is written: the first run of the archive is the pools already
// live, and nothing in it is news.
/** Where health-check keeps its pool cursor: STP_POOLS_SENT, else beside the alert state. */
export const poolsSentFile = (env = process.env) => env.STP_POOLS_SENT || path.join(path.dirname(env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json'), 'pools-sent.json')
/** At most this many event lines in one message; the rest are counted, with where to read them. */
export const POOL_BATCH_LINES = 15
const POOL_FILE = /^pools-(\d{4}-\d{2}-\d{2})\.jsonl$/

/**
 * Known limit: a row appended to a day file older than the cursor's day (the host clock stepping back across midnight)
 * is not read. The recorder names its files by its own clock and never writes an older day on purpose.
 * The events after a cursor, and the new end. Lines are counted as written (a torn line is a line, skipped when parsed),
 * so a position stays the same however often it is read. A last line with no newline yet is left for the next run. An
 * unreadable directory throws; a missing one is no events.
 */
export function poolEventsAfter (root, cursor = null) {
  const dir = path.join(root, 'stock-peg', 'history')
  let names
  try { names = fs.readdirSync(dir) } catch (e) { if (e && e.code === 'ENOENT') return { events: [], end: cursor }; throw e }
  const days = names.map((f) => f.match(POOL_FILE)).filter(Boolean).map((m) => m[1]).sort()
  const events = []
  let end = cursor
  for (const d of days) {
    if (cursor && d < cursor.day) continue
    const raw = fs.readFileSync(path.join(dir, `pools-${d}.jsonl`), 'utf8')
    const lines = raw.split('\n')
    lines.pop() // after the last newline: '' when the file ends with one, else a line still being written
    const from = cursor && d === cursor.day ? cursor.line : 0
    for (let i = from; i < lines.length; i++) { try { events.push(JSON.parse(lines[i])) } catch (_) { /* torn */ } }
    end = { day: d, line: Math.max(from, lines.length) }
  }
  return { events, end }
}

/** The message for one run's major events, all chains together; null when there are none. */
export function poolMessage (byChain) {
  const lines = [], more = []
  for (const [c, evs] of Object.entries(byChain)) {
    for (const e of evs.filter(isMajor)) { if (lines.length < POOL_BATCH_LINES) lines.push(eventLine(e, CHAIN_NAME[c] || c)); else more.push(c) }
  }
  if (!lines.length) return null
  const tail = more.length ? `\n...and ${more.length} more (${[...new Set(more)].map((c) => '/api/history/pools?chain=' + c).join(', ')}).` : ''
  return 'Proof of Stock: pools changed (a depth fact, not a verdict):\n' + lines.join('\n') + tail
}

/**
 * Read each chain's new pool events, move the cursors, then tell the major ones in one message. The cursors are written
 * before the message goes: written after, a cursor file that could not be written sent the same message every run
 * (outside review, 01.12). A message Telegram does not take puts the cursors back, so it is tried again next run. A
 * cursor file that cannot be read or written stops this and is a health alert.
 * @returns {Promise<{ told: number, checks: object[] }>}
 */
export async function sendPoolEvents ({ roots, file = poolsSentFile(), send = (text) => sendTelegram(text, { env: process.env }), write = writeB20State }) {
  const check = (key, bad, text) => ({ key, bad, text })
  let state = {}
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) {
    if (!(e && e.code === 'ENOENT')) return { told: 0, checks: [check('pools:state', true, 'The pool alert cursor file cannot be read, so pool changes are not being told. Fix or remove it (removing it starts again from the end, telling nothing old).')] }
  }
  if (!state || typeof state !== 'object' || Array.isArray(state)) return { told: 0, checks: [check('pools:state', true, 'The pool alert cursor file holds no cursor, so pool changes are not being told. Fix or remove it.')] }
  const checks = [], byChain = {}, next = { ...state }
  for (const [c, root] of Object.entries(roots)) {
    const cur = state[c] && typeof state[c].day === 'string' && Number.isInteger(state[c].line) && state[c].line >= 0 ? state[c] : null
    let r
    try { r = poolEventsAfter(root, cur) } catch (e) { checks.push(check(`pools:${c}:read`, true, `${CHAIN_NAME[c] || c}: the pool events cannot be read (${(e && e.code) || e}).`)); continue }
    checks.push(check(`pools:${c}:read`, false, `${CHAIN_NAME[c] || c}: the pool events are read again.`))
    if (cur) byChain[c] = r.events
    if (r.end) next[c] = r.end
  }
  const text = poolMessage(byChain)
  if (JSON.stringify(next) !== JSON.stringify(state)) {
    const ok = write(file, next)
    checks.push(check('pools:state', !ok, ok ? 'The pool alert cursor file is written again.' : 'The pool alert cursor file cannot be written, so pool changes are not being told (none is sent until it can be: the same message would go every run).'))
    if (!ok) return { told: 0, checks }
  }
  if (!text) return { told: 0, checks }
  let res = null
  try { res = await send(text) } catch (_) { res = null } // a send that throws is a refused one: the cursors go back too
  if (!res || !res.ok) {
    // The cursors go back, so the next run tries again. If they cannot, these events are not told: said, not repeated.
    // A run killed while the message is on its way leaves them moved: at most once, never every run.
    if (!write(file, state)) checks.push(check('pools:restore', true, 'Telegram refused the pool message and the pool alert cursor could not be put back; those events will not be told.'))
    return { told: 0, checks }
  }
  return { told: Math.min(POOL_BATCH_LINES, Object.values(byChain).flat().filter(isMajor).length), checks } // the rest were counted, with a link
}

export const TOKEN_STREAM_MAX_AGE_S = 8 * 3600
const STATIC_DAY = /^token-static-(\d{4}-\d{2}-\d{2})\.jsonl(\.gz)?$/

/**
 * The newest token-static day file of a token dataset, by the day in its name (a day compressed later gets a new mtime,
 * so the newest mtime would lie), with its mtime. Null when there is none; an unreadable directory throws.
 */
export function newestTokenStatic (dataset) {
  const dir = path.join(dataset, 'static')
  let best = null
  for (const f of fs.readdirSync(dir)) {
    const m = STATIC_DAY.exec(f)
    if (!m) continue
    // The collector compresses an old day by writing the .gz and deleting the .jsonl: a file gone since readdir is skipped.
    let mtimeMs
    try { mtimeMs = fs.statSync(path.join(dir, f)).mtimeMs } catch (e) { if (e && e.code === 'ENOENT') continue; throw e }
    // No write to a day can come after that day ends: a day compressed later (a new mtime) is never fresher than its end,
    // so a collector that stopped is not made to look alive by the compression of its last day.
    mtimeMs = Math.min(mtimeMs, Date.parse(m[1] + 'T00:00:00Z') + 864e5)
    if (!best || m[1] > best.day || (m[1] === best.day && mtimeMs > best.mtimeMs)) best = { day: m[1], file: f, mtimeMs }
  }
  return best
}

/**
 * @param {object} p
 * @param {object} p.newest  chain -> { mtimeMs } (newestTokenStatic), null (no day file), or { error }
 * @returns {{ key: string, bad: boolean, text: string }[]}
 */
export function tokenStreamChecks ({ newest = {}, now, maxAgeS = TOKEN_STREAM_MAX_AGE_S }) {
  const out = []
  for (const [c, n] of Object.entries(CHAIN_NAME)) {
    if (!(c in newest)) continue
    const s = newest[c]
    const what = `${n}: the token streams that feed the look-alike list`
    if (!s || s.error) {
      out.push({ key: `token-streams:${c}`, bad: true, text: `${what} cannot be read (${s ? String(s.error).slice(0, 100) : 'no day file'}); the list may be stale.` })
      continue
    }
    const ageS = Math.round((now - s.mtimeMs) / 1000)
    const old = ageS > maxAgeS
    out.push({ key: `token-streams:${c}`, bad: old, text: old ? `${what} have not been updated for ${Math.floor(ageS / 3600)} h; the list may be stale.` : `${what} are updated again.` })
  }
  return out
}

// The backup (deployment/BACKUP.md, scripts/ops/pos-backup.mjs) runs every 6 hours over the data root and the anchors
// beside it, and writes its status file. A day without a success is four missed runs in a row.
export const BACKUP_MAX_AGE_S = 24 * 3600

/** The backup's status file, or null when it is missing or unreadable (the backup's own reader). */
export const readBackupStatus = readStatus

/**
 * @param {object} p
 * @param {object|null} p.status  the backup's status file (null: none yet)
 * @returns {{ key: string, bad: boolean, text: string }[]}
 */
export function backupChecks ({ status, now, maxAgeS = BACKUP_MAX_AGE_S }) {
  const okAt = Date.parse(status?.last_success_at)
  const lastError = status?.last_error ? String(status.last_error).slice(0, 100) : null
  if (!Number.isFinite(okAt)) {
    return [{ key: 'backup:pos', bad: true, text: `no successful backup of /var/lib/pos is recorded yet${lastError ? ` (last attempt: ${lastError})` : ''}. The price history and the case archive have no copy off this host (deployment/BACKUP.md).` }]
  }
  const ageS = Math.round((now - okAt) / 1000)
  const old = ageS > maxAgeS
  const out = [{ key: 'backup:pos', bad: old, text: old
    ? `the last successful backup of /var/lib/pos was ${Math.floor(ageS / 3600)} h ago (it runs every 6 h)${lastError ? `; last attempt: ${lastError}` : ''}.`
    : 'the backup of /var/lib/pos succeeds again.' }]
  // A backup that succeeded can still be short: a path POS_BACKUP_SOURCE names was not on the host, so nothing of it
  // is in the copy. The run does not fail for it (the data root matters more), so this is its own alert. The backup
  // writes this list only beside a success, so it describes the newest snapshot, never a run that wrote nothing.
  const missing = Array.isArray(status.missing_sources) ? status.missing_sources.filter((p) => typeof p === 'string') : []
  out.push({ key: 'backup:sources', bad: missing.length > 0, text: missing.length
    ? `the backup left out ${missing.join(', ')}: ${missing.length === 1 ? 'that path is' : 'those paths are'} not on the host, so nothing of ${missing.length === 1 ? 'it' : 'them'} is in the copy.`
    : 'the backup copies every path it is given again.' })
  return out
}

/** The last run row of a chain's recorder (today's file, else yesterday's), or null. */
export function lastRun (root, now) {
  for (const d of [0, 1]) {
    const f = path.join(root, 'stock-peg', `stock-peg-runs-${new Date(now - d * 864e5).toISOString().slice(0, 10)}.jsonl`)
    let text
    try { text = fs.readFileSync(f, 'utf8') } catch (_) { continue }
    const lines = text.trim().split('\n').filter(Boolean)
    for (let i = lines.length - 1; i >= 0; i--) { try { return JSON.parse(lines[i]) } catch (_) { /* a torn last line */ } }
  }
  return null
}

/**
 * How far behind the pool sweep is on each chain where it is on (28.12, pool-ranges.mjs poolSweepHealth). Red only when
 * new pools of a contract have been falling behind for hours of runs, or the list is built with no sweep. `lines`: how
 * far behind every contract is, for the journal and the daily message, while a chain still has old pools to read or is behind on new ones; none when all is read.
 * `pool-sweep-reads:<chain>`: whether the node takes the gas-limited read of the tokens' texts; a line says it after one run
 * that only fell back, and it is red after a second.
 */
export function poolSweepChecks ({ roots, env = process.env }) {
  const checks = [], lines = []
  for (const [c, root] of Object.entries(roots)) {
    if (!POOL_SWEEP_ON[c] || !POOL_SWEEP_ON[c](env)) continue
    const state = readPoolState(path.join(root, 'stock-peg'))
    // When the look-alike list was last built with the sweep on: the sweep runs in the same unit, just before it. A list
    // built while it was switched off says nothing, so after it is switched on the first sweep comes before any alert.
    let listAt = null
    try { const l = JSON.parse(fs.readFileSync(path.join(root, 'stock-peg', 'impostor-deferred.json'), 'utf8')); if (l.pool_sweep === true) listAt = Date.parse(l.generated_at) || null } catch (_) {}
    const h = poolSweepHealth({ chain: c, name: CHAIN_NAME[c], state, listAt })
    if (!h) continue
    checks.push({ key: `pool-sweep:${c}`, bad: h.bad, text: h.text })
    const t = textReadsHealth({ name: CHAIN_NAME[c], state })
    checks.push({ key: `pool-sweep-reads:${c}`, bad: Boolean(t?.bad), text: t?.text ?? `${CHAIN_NAME[c]}: the pool sweep reads token texts with a gas limit for each token.` })
    if (t) lines.push(t.text)
    if (Object.values(state?.progress?.sources ?? {}).some((x) => x.behind || x.old_left)) lines.push(`Pool sweep, ${CHAIN_NAME[c]}: ${h.words.join('. ')}.`)
  }
  return { checks, lines }
}

/** The checks that keep POS standing on its own (deployment/CUTOVER.md): its input from another project, its backup. */
export function standaloneChecks (now, { env = process.env } = {}) {
  const newest = {}
  for (const c of Object.keys(CHAIN_NAME)) {
    try { newest[c] = newestTokenStatic(tokenDataset(c, { env })) } catch (e) { newest[c] = { error: (e && e.code) || String(e) } }
  }
  const maxH = Number(env.STP_TOKEN_STREAM_MAX_AGE_H)
  const out = tokenStreamChecks({ newest, now, maxAgeS: maxH > 0 ? maxH * 3600 : TOKEN_STREAM_MAX_AGE_S })
  // Only where the unit names the status file: before the cutover there is no backup to check, and no alert for it.
  if (env.POS_BACKUP_STATUS) { const st = readBackupStatus(env.POS_BACKUP_STATUS); out.push(...backupChecks({ status: st, now }), ...backupErrorChecks({ status: st })) }
  return out
}

// What lives outside the repository (owner, 27.11): the guard on npm, the server on the official MCP registry, and a
// release cut at all. Each went stale silently, because every merge is deployed but publishing is the owner's own step
// (deployment/PUBLISHING.md) and no test looks outside the repository. These compare the deployed release's own files
// (this script's release, /opt/stp/current on the host) with what the registries say now.
export const STALE_PUBLISH_DAYS = 3
export const STALE_RELEASE_DAYS = 7
export const NPM_GUARD_URL = 'https://registry.npmjs.org/@proofofstock%2fguard/latest'
/** The official MCP registry's latest version of a server, by its name: `{ server: { name, version }, _meta }`. */
export const mcpRegistryUrl = (name) => `https://registry.modelcontextprotocol.io/v0/servers/${encodeURIComponent(name)}/versions/latest`
/** The public repository's latest GitHub release (drafts and pre-releases are not "latest"): `{ tag_name }`, 404 when none. */
export const GITHUB_RELEASE_URL = 'https://api.github.com/repos/proofofstock/proof-of-stock/releases/latest'
/** Where the first-seen times live: a key of their own in the alert state file (scripts/lib/alert.mjs). */
export const STALE_SINCE_KEY = 'stale-since'
const RELEASE_ROOT = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..')

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/
/** a < b for two plain x.y.z versions; null when either is not one (a pre-release is not compared). */
export function versionBelow (a, b) {
  const x = SEMVER.exec(String(a ?? '')), y = SEMVER.exec(String(b ?? ''))
  if (!x || !y) return null
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) < Number(y[i])
  return false
}

/**
 * The changelog's state: how many entries `[Unreleased]` holds (lines that start with "- " before the next "## "), and
 * the newest dated release, `## [x.y.z] - YYYY-MM-DD`. Null fields when the file does not say.
 */
export function changelogState (text) {
  const lines = String(text ?? '').split('\n')
  const at = lines.findIndex((l) => /^## \[Unreleased\]\s*$/.test(l))
  let entries = 0
  if (at >= 0) for (let i = at + 1; i < lines.length && !/^## /.test(lines[i]); i++) if (/^- /.test(lines[i])) entries++
  const dates = lines.map((l) => (/^## \[\d+\.\d+\.\d+\] - (\d{4}-\d{2}-\d{2})\s*$/.exec(l) || [])[1]).filter(Boolean).sort()
  return { unreleased: at >= 0 ? entries : null, newest: dates.length ? dates[dates.length - 1] : null }
}

/**
 * The entries waiting in changelog.d/, the fragments a PR writes instead of editing [Unreleased] (changelog.d/README.md):
 * lines that start with "- " in every .md there but its README.md. 0 without the directory; never throws.
 */
export function fragmentEntries (root = RELEASE_ROOT) {
  let n = 0, names = []
  try { names = fs.readdirSync(path.join(root, 'changelog.d')).filter((f) => f.endsWith('.md') && f !== 'README.md') } catch (_) { return 0 }
  for (const f of names) { try { n += fs.readFileSync(path.join(root, 'changelog.d', f), 'utf8').split('\n').filter((l) => /^- /.test(l)).length } catch (_) { /* a directory or an unreadable file holds nothing to count */ } }
  return n
}

/** The release's own versions and changelog, read from its files. A file that cannot be read gives null, never a throw. */
export function releaseState (root = RELEASE_ROOT) {
  const json = (p) => { try { return JSON.parse(fs.readFileSync(path.join(root, p), 'utf8')) } catch (_) { return null } }
  let changelog = null
  try { changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8') } catch (_) { /* said below */ }
  const server = json('server.json')
  let cl = changelog == null ? null : changelogState(changelog)
  // What waits for a release is [Unreleased] and the fragments together: since 09.12 most of it is fragments.
  if (cl && cl.unreleased != null) cl = { ...cl, unreleased: cl.unreleased + fragmentEntries(root) }
  return { guard: json('packages/proofofstock-guard/package.json')?.version ?? null, server: server?.version ?? null, serverName: server?.name ?? null, changelog: cl }
}

/**
 * The latest published versions, each `{ version }` or `{ error }`. A registry that does not answer, or answers in a
 * shape this code does not know, is an error here: unknown, never "behind".
 */
export async function readPublished ({ serverName, fetchImpl = fetch } = {}) {
  const get = async (url, pick) => {
    try {
      const r = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
      if (!r.ok) return { error: `HTTP ${r.status}` }
      const v = pick(await r.json())
      return SEMVER.test(String(v ?? '')) ? { version: v } : { error: 'no version in the answer' }
    } catch (e) { return { error: String((e && e.name) || e).slice(0, 60) } }
  }
  const npm = await get(NPM_GUARD_URL, (j) => j && j.name === '@proofofstock/guard' ? j.version : null)
  const mcp = serverName ? await get(mcpRegistryUrl(serverName), (j) => j && j.server && j.server.name === serverName ? j.server.version : null) : { error: 'server.json names no server' }
  // GitHub answers 404 for a repository with no release at all: that is "none", which is behind any version, not an
  // error. Any other failure is unknown, as above.
  let gh
  try {
    const r = await fetchImpl(GITHUB_RELEASE_URL, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10_000) })
    if (r.status === 404) gh = { version: '0.0.0', none: true }
    else if (!r.ok) gh = { error: `HTTP ${r.status}` }
    else { const m = /^v?(\d+\.\d+\.\d+)$/.exec(String((await r.json())?.tag_name ?? '')); gh = m ? { version: m[1] } : { error: 'no version tag in the answer' } }
  } catch (e) { gh = { error: String((e && e.name) || e).slice(0, 60) } }
  return { npm, mcp, gh }
}

/**
 * The four staleness checks. `since` is the first-seen time of each condition, as kept; the new one is returned.
 *   stale:npm-guard    npm's latest @proofofstock/guard below the release's packages/proofofstock-guard for > 3 days
 *   stale:mcp-registry the MCP registry's latest version below the release's server.json for > 3 days
 *   stale:github-release the public repository's latest GitHub release below the release's server.json for > 3 days
 *   stale:release      [Unreleased] or changelog.d/ has entries and the newest dated release is > 7 days old
 * A registry that could not be read gives no check (no alert, no clear) and keeps its first-seen time; `notes` says so,
 * for the journal. A condition that clears drops its first-seen time.
 * @returns {{ checks: { key: string, bad: boolean, text: string }[], since: object, notes: string[] }}
 */
export function staleChecks ({ release, published, since = {}, now, publishDays = STALE_PUBLISH_DAYS, releaseDays = STALE_RELEASE_DAYS }) {
  const checks = [], notes = [], next = {}
  const days = (ms) => Math.floor(ms / 864e5)
  const behind = (key, what, mine, got, where, how = "Publishing it is the owner's step (deployment/PUBLISHING.md).") => {
    if (!got || got.error) { notes.push(`${key}: ${where} could not be read (${got ? got.error : 'not asked'}); not compared this run`); if (Number.isFinite(since[key])) next[key] = since[key]; return }
    const below = versionBelow(got.version, mine)
    if (below == null) { notes.push(`${key}: cannot compare ${where}'s ${got.version} with the release's ${mine}`); if (Number.isFinite(since[key])) next[key] = since[key]; return }
    if (!below) { checks.push({ key, bad: false, text: `${what} on ${where} has caught up with the release (${got.version}).` }); return }
    const first = Number.isFinite(since[key]) ? since[key] : now
    next[key] = first
    // Within the grace the condition is neither an alert nor a clear: a lost first-seen time must never send RESOLVED
    // for something still behind.
    if (!(now - first > publishDays * 864e5)) { notes.push(`${key}: ${where} is behind the release, for less than ${publishDays} days`); return }
    checks.push({ key, bad: true, text: `${got.none ? `${where} has had no release at all` : `${what} on ${where} is ${got.version}, below the release's ${mine},`} for ${days(now - first)} days. ${how}` })
  }
  if (release.guard) behind('stale:npm-guard', '@proofofstock/guard', release.guard, published.npm, 'npm')
  else notes.push('stale:npm-guard: the release has no readable packages/proofofstock-guard/package.json')
  if (release.server) behind('stale:mcp-registry', 'The MCP server', release.server, published.mcp, 'the official MCP registry')
  else notes.push('stale:mcp-registry: the release has no readable server.json')
  if (release.server) behind('stale:github-release', 'The latest release', release.server, published.gh, 'GitHub', 'Make it at the public export (deployment/RELEASING.md, step 4).')
  const cl = release.changelog
  if (cl && cl.unreleased != null) {
    // By UTC days: a release dated the 20th is 7 days old on the 27th, all day, and stale from the 28th.
    const ageDays = cl.newest ? days(now - Date.parse(cl.newest + 'T00:00:00Z')) : Infinity
    const old = cl.unreleased > 0 && ageDays > releaseDays
    checks.push({ key: 'stale:release', bad: old, text: old
      ? `${cl.unreleased} unreleased entries wait in CHANGELOG.md's [Unreleased] and changelog.d/, and the newest release${cl.newest ? ` is from ${cl.newest}, ${ageDays} days ago` : ' has no date'}. Cut a release (CHANGELOG.md, package.json, server.json).`
      : 'a release is cut again: nothing waits in [Unreleased] or changelog.d/ past a week.' })
  } else notes.push('stale:release: the release has no readable CHANGELOG.md with an [Unreleased] section')
  return { checks, since: next, notes }
}

/** The first-seen times, kept under their own key in the alert state file; never throws. */
export function readStaleSince (file) {
  try { const s = JSON.parse(fs.readFileSync(file, 'utf8'))[STALE_SINCE_KEY]; return s && typeof s === 'object' ? s : {} } catch (_) { return {} }
}
export function writeStaleSince (file, since) {
  let s = {}
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')) || {} } catch (_) { /* a new file */ }
  s[STALE_SINCE_KEY] = since
  try { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(tmp, file) } catch (_) { /* tried again next run */ }
}

/** One run of the four: read the release, ask the two registries and GitHub, keep the first-seen times. Never throws. */
export async function outsideChecks ({ now, env = process.env, fetchImpl = fetch, root = RELEASE_ROOT, log = (m) => console.log(m) } = {}) {
  const file = env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json'
  const release = releaseState(root)
  const published = await readPublished({ serverName: release.serverName, fetchImpl })
  const { checks, since, notes } = staleChecks({ release, published, since: readStaleSince(file), now })
  writeStaleSince(file, since)
  for (const n of notes) log('[stp-health] ' + n)
  return checks
}

// ── What a month unattended would not have shown (outside review, 30.11) ─────────────────────────────────────────
// The host's free space (it is shared with other projects, and a full disk stops the recorder, the ledger and the
// backup at once), the daily anchoring, a backup whose check failed beside a fresh success, units that crash and are
// restarted by systemd without ever entering "failed", and a payments status the site stopped answering. And once a
// day, a message that says the checks ran at all: silence must mean something.

export const DISK_MIN_FREE_BYTES = 10 * 2 ** 30
export const DISK_MIN_FREE_SHARE = 0.08
/** Free space of each filesystem the service writes to: [{ path, free, total } | { path, error }]. */
export function diskChecks ({ disks = [] }) {
  return disks.map((d) => {
    const key = 'disk:' + d.path
    if (d.error || !(d.total > 0)) return { key, bad: true, text: `the free space under ${d.path} could not be read (${String(d.error || 'no size').slice(0, 80)}).` }
    const gib = (b) => (b / 2 ** 30).toFixed(1)
    const low = d.free < DISK_MIN_FREE_BYTES || d.free / d.total < DISK_MIN_FREE_SHARE
    return { key, bad: low, text: low
      ? `only ${gib(d.free)} GiB of ${gib(d.total)} GiB is free under ${d.path}. A full disk stops the price recorder, the pass ledger and the backup together; the disk is shared with other projects.`
      : `free space under ${d.path} is back above ${gib(DISK_MIN_FREE_BYTES)} GiB.` }
  })
}

/** The newest day an anchor manifest was written for (manifest-YYYY-MM-DD.json), or null. */
export function newestManifestDay (dir) {
  const days = fs.readdirSync(dir).map((f) => /^manifest-(\d{4}-\d{2}-\d{2})\.json$/.exec(f)).filter(Boolean).map((m) => m[1]).sort()
  return days.length ? days[days.length - 1] : null
}
export const ANCHOR_MAX_DAYS = 2
/** Day D is anchored at 00:20 UTC on D+1 (deployment/systemd/stp-anchor.timer); two days without one is a stop. */
export function anchorChecks ({ newestDay, error = null, now, maxDays = ANCHOR_MAX_DAYS }) {
  const key = 'anchor:daily'
  if (error) return [{ key, bad: true, text: `the anchors could not be read (${String(error).slice(0, 80)}).` }]
  const today = Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z')
  const days = newestDay ? Math.round((today - Date.parse(newestDay + 'T00:00:00Z')) / 864e5) : null
  const late = days == null || days > maxDays
  return [{ key, bad: late, text: late
    ? `no day has been anchored ${days == null ? 'yet' : `since ${newestDay} (${days} days)`}. A day that is not anchored then can never be proven later.`
    : 'the daily anchoring runs again.' }]
}

// The site file nginx loads on the host (deployment/nginx/proofofstock.xyz.conf says how it is installed), and the
// release's own copy. 18.12: the host's copy was two days behind, so POST /api/scan got nginx's 403 and /scan said it
// could not reach the server. Both are only read.
export const NGINX_SITE_FILE = '/etc/nginx/sites-enabled/proofofstock.xyz'
export const NGINX_RELEASE_FILE = 'deployment/nginx/proofofstock.xyz.conf'
/** A file's sha256, hex. Throws when it cannot be read. */
export const fileSha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
/**
 * The live nginx site file against the current release's: two sha256 values. One that could not be read is no check
 * (null: the caller names it among what was not checked), never an alert and never a pass.
 */
export function nginxChecks ({ live, release, liveFile = NGINX_SITE_FILE }) {
  if (!/^[0-9a-f]{64}$/.test(live || '') || !/^[0-9a-f]{64}$/.test(release || '')) return null
  const behind = live !== release
  return [{ key: 'nginx:config', bad: behind, text: behind
    ? `nginx config behind the release: the live site file (${liveFile}, sha256 ${live.slice(0, 12)}…) is not this release's ${NGINX_RELEASE_FILE} (${release.slice(0, 12)}…). A route the release added answers nginx's 403 until the file is installed: cp, nginx -t, reload (deployment/RELEASING.md).`
    : 'the live nginx config is the release\'s again.' }]
}

/** A backup run can succeed and then fail its check or prune: that error must not wait for the success to age. */
export function backupErrorChecks ({ status }) {
  const err = status && status.last_error ? String(status.last_error).slice(0, 120) : null
  const okAt = Date.parse(status && status.last_success_at), tried = Date.parse(status && status.last_attempt_at)
  // pos-backup.mjs stamps the attempt when a run starts and the success when its copy ends: a success at or after the
  // latest attempt's start is this run's, and an error beside it came after the copy (its check or prune).
  const bad = Boolean(err) && Number.isFinite(okAt) && Number.isFinite(tried) && okAt >= tried
  return [{ key: 'backup:check', bad, text: bad ? `the last backup run copied the data but then failed: ${err}. A repository that fails its check may not restore.` : 'the backup runs end without an error again.' }]
}

/** Units that systemd restarts on a crash never enter "failed": a count that grew since the last run is the sign. */
export function restartChecks ({ counts = {}, prev = {} }) {
  return Object.entries(counts).filter(([, n]) => Number.isInteger(n)).map(([unit, n]) => {
    const before = Number.isInteger(prev[unit]) ? prev[unit] : n
    const grew = n > before
    return { key: 'restarts:' + unit, bad: grew, text: grew ? `${unit} crashed and was restarted ${n - before} time(s) since the last check.` : `${unit} runs without crashing again.` }
  })
}

/** More ticker pages than this left undated by one sitemap build is a dating that throws, not one odd ticker. */
export const SITEMAP_UNDATED_MAX = 3
/**
 * The last sitemap build's dating (/api/status/sitemap, apps/stocks-web.mjs tokenDates): a ticker whose dating throws
 * gets no lastmod, and a throw for every ticker would drop them all without a word (outside review, 18.12). The site up
 * but the dating not answering, or answering in another shape, is a check gone blind and says so, as the faults and
 * payments checks do (outside review, 18.12); the site down is site:down's. No build yet: only that read check.
 */
export function sitemapChecks ({ dating, siteUp = true }) {
  if (!siteUp) return []
  const built = dating && dating.built === true && Number.isInteger(dating.undated) && Number.isInteger(dating.tickers)
  const readable = Boolean(built || (dating && dating.built === false))
  const out = [{ key: 'stale:sitemap-status', bad: !readable, text: readable
    ? 'the sitemap dating answers again.'
    : 'the site answers, but /api/status/sitemap does not, or not in the shape this check reads: undated ticker pages are not being watched.' }]
  if (!built) return out
  const bad = dating.undated > SITEMAP_UNDATED_MAX
  const why = String(dating.error || 'an error').replace(/[^\w .:-]/g, '').slice(0, 40)
  out.push({ key: 'stale:sitemap-dates', bad, text: bad
    ? `the last sitemap build left ${dating.undated} of ${dating.tickers} ticker pages without a lastmod: dating them threw (${why}). The web log has a [sitemap] line from the first build that did.`
    : 'the sitemap dates its ticker pages again.' })
  return out
}

/** The payments status: the site up but its payments status not answering is a check that went blind, not a pass. */
export function paymentsReadChecks ({ siteUp, answered, payments }) {
  const out = [{ key: 'payments:unreadable', bad: siteUp && !answered, text: siteUp && !answered ? 'the site answers, but its payments status does not: the pass checks are not running.' : 'the payments status answers again.' }]
  if (answered && payments && payments.enabled) {
    const ok = /^0x[0-9a-fA-F]{40}$/.test(String(payments.settlement_wallet || ''))
    out.push({ key: 'payments:wallet', bad: !ok, text: ok ? 'the settlement wallet is named again.' : 'passes are on, but the status names no settlement wallet: its gas is not being checked.' })
  }
  return out
}

/**
 * Once a day: what was checked and what is red, and the digest (alert-digest.mjs) of what is told only here. Silence then
 * means the checks themselves stopped. 06:00 UTC is 09:00 in Istanbul, the owner's morning (owner, 05.12.2026).
 */
export const HEARTBEAT_HOUR_UTC = 6
export function heartbeatDue ({ lastDay, now, hour = HEARTBEAT_HOUR_UTC }) {
  const d = new Date(now)
  return d.getUTCHours() >= hour && lastDay !== d.toISOString().slice(0, 10)
}
export function heartbeatText (checks, notChecked = [], extra = []) {
  const red = checks.filter((c) => c.bad).map((c) => c.key)
  const blind = notChecked.length ? ` Not checked this time: ${notChecked.join(', ')}.` : ''
  // Lines under the heartbeat, such as the day's rate-limit counts (limitDigestLines): counts only.
  const more = extra.length ? '\n' + extra.join('\n') : ''
  return (red.length ? `daily check: ${red.length} of ${checks.length} checks red: ${red.slice(0, 12).join(', ')}${red.length > 12 ? ', ...' : ''}.` : `daily check: all ${checks.length} checks green. This message comes once a day; a day without it means the checks did not run.`) + blind + more
}
const smallState = (file) => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' ? j : {} } catch (_) { return {} } }
const writeSmall = (file, v) => { try { fs.writeFileSync(file + '.tmp', JSON.stringify(v)); fs.renameSync(file + '.tmp', file); return true } catch (_) { return false } }
export const WATCHED_UNITS = Object.freeze(['stp-web.service', 'stp-tg-bot.service'])

/** A persistent unit recovers while running, never on its clean shutdown. Unread state clears nothing. */
export function unitRecoveryChecks ({ states = {}, siteUp = false } = {}) {
  return WATCHED_UNITS.filter((u) => states[u] === 'active' && (u !== 'stp-web.service' || siteUp))
    .map((u) => ({ key: `unit:${u}`, bad: false, text: `${u} is active again${u === 'stp-web.service' ? ' and its API answers' : ''}.` }))
}

// The heartbeat (owner, 09.12): the time this pass finished, in one small file beside the alert state, which the site
// serves at /api/status/heartbeat (apps/health-heartbeat.mjs) and the watchdog on the other host reads every 5 minutes
// (scripts/watchdog/watchdog.mjs). A time and nothing else: the file is public through the site.
export const heartbeatFile = (env = process.env) => env.STP_HEALTH_HEARTBEAT || path.join(path.dirname(env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json'), 'alive.json')
/** Write the heartbeat; true when it is on disk. Written beside and renamed over, so a reader never sees half a file. */
export function writeHeartbeat (file, now) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify({ at: new Date(now).toISOString() }), { mode: 0o644 })
    fs.renameSync(file + '.tmp', file)
    return true
  } catch (_) { return false }
}

// The outside canary (public repository, GitHub Actions) tells only of failures, so a canary GitHub stopped running looks
// like a healthy site. GitHub drops many scheduled runs on a quiet repository (gaps of half a day are normal); a whole
// day without one completed run means the schedule was disabled. GitHub's API not answering is not news.
// And its failures are told from here too (owner, 02.12.2026): the canary itself alerts only with a bot secret, which the
// public repository holds no more than it ever will (no secrets in a public repository), so on 01.12 it failed for hours
// and nobody was told. CANARY_FAILED_IN_A_ROW completed runs that all failed is an alert: one can be GitHub's network.
export const CANARY_RUNS_URL = 'https://api.github.com/repos/proofofstock/proof-of-stock/actions/workflows/canary.yml/runs?per_page=2&status=completed'
// 12 h since 16.12 (owner, through the coordinator): GitHub runs the schedule hours apart, so this says only that it has
// gone quiet for half a day; the host's own browser canary (hostCanaryChecks) is the one that answers within the hour.
export const CANARY_MAX_AGE_S = 12 * 3600
export const CANARY_FAILED_IN_A_ROW = 2
/** @param runs the newest completed runs, newest first: [{ conclusion, url }]; null when not read */
export function canaryChecks ({ newestAt = null, error = null, now, maxAgeS = CANARY_MAX_AGE_S, runs = null, inARow = CANARY_FAILED_IN_A_ROW, failedSteps = null }) {
  if (error) return []
  const t = Date.parse(newestAt)
  const old = !Number.isFinite(t) || (now - t) / 1000 > maxAgeS
  const out = [{ key: 'canary:runs', bad: old, text: old ? `the outside canary on GitHub has not completed a run ${Number.isFinite(t) ? 'since ' + new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'at all'} (over ${Math.round(maxAgeS / 3600)} h): GitHub may have disabled its schedule. The host's browser canary still watches the site.` : 'the outside canary runs again.' }]
  if (Array.isArray(runs) && runs.length >= inARow) {
    const last = runs.slice(0, inARow), failed = last.every((r) => r && r.conclusion !== 'success')
    out.push({ key: 'canary:failed', bad: failed, text: failed
      ? `the outside canary failed ${inARow} runs in a row (newest: ${last[0].conclusion || 'no conclusion'}${last[0].url ? ', ' + last[0].url : ''}).${Array.isArray(failedSteps) && failedSteps.length ? ` Failed: ${failedSteps.slice(0, 6).map((x) => alertText(x, 120)).join('; ')}${failedSteps.length > 6 ? `; and ${failedSteps.length - 6} more` : ''}.` : ''} It checks the site as a stranger would: read what it says.`
      : 'the outside canary passes again.' })
  }
  return out
}
/** The jobs of one run, from GitHub's public API (no token): their steps say which check failed (owner, 16.12). */
export const canaryJobsUrl = (id) => `https://api.github.com/repos/proofofstock/proof-of-stock/actions/runs/${Number(id)}/jobs?per_page=10`
/**
 * The names of a run's failed steps, from GitHub's jobs answer: each canary check is a step named by what it looks at
 * (.github/workflows/canary.yml), so the alert can say which one failed. Plain text only, short, at most five.
 */
// A step killed by its timeout or cancelled did not pass either: named too, with how it ended (outside review of #568).
const STEP_NOT_PASSED = new Set(['failure', 'timed_out', 'cancelled'])
export const canaryFailedSteps = (j) => {
  if (!j || !Array.isArray(j.jobs)) return null
  const names = j.jobs.flatMap((job) => (Array.isArray(job && job.steps) ? job.steps : [])).filter((st) => st && STEP_NOT_PASSED.has(st.conclusion) && typeof st.name === 'string')
    .map((st) => (st.name.replace(/[^\x20-\x7e]/g, '').replace(/^Run /, '').slice(0, 100).trim() + (st.conclusion === 'failure' ? '' : ` (${st.conclusion === 'timed_out' ? 'timed out' : 'cancelled'})`))).filter((n) => n && !/^ \(/.test(n))
  return [...new Set(names)].slice(0, 5)
}
/** The canary's newest completed runs from GitHub's public answer, newest first; a link outside the public repository is dropped. */
export const canaryRunsOf = (j) => (j && Array.isArray(j.workflow_runs) ? j.workflow_runs.map((w) => ({ conclusion: typeof w.conclusion === 'string' ? w.conclusion : null, id: Number.isSafeInteger(w.id) && w.id > 0 ? w.id : null, url: typeof w.html_url === 'string' && w.html_url.startsWith('https://github.com/proofofstock/proof-of-stock/') ? w.html_url : null })) : null)

// The browser canary on the host (owner, 16.12: told within the hour when something does not work). stp-canary.timer runs
// scripts/stocks/host-canary.mjs every 30 minutes; it writes what it found to one file, read here. Two checks: the file
// older than HOST_CANARY_MAX_AGE_MS (or missing, or unreadable) means the canary stopped, so the site is not watched; a
// fresh file with failed checks names each, with its URL and the reason. A stale file's failures are not told again:
// they are from before it stopped.
export const HOST_CANARY_STATE = '/var/lib/stp-canary/state.json'
export const HOST_CANARY_MAX_AGE_MS = 90 * 60e3
const plainText = (x, n) => String(x ?? '').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)
// Text a page or GitHub controls (a console line names the URL it refused; a step's name), on its way to Telegram
// (outside review of #568): no markup (tags, angle brackets, backticks), no live link to a host that is not ours or a
// service we name (its dots become "(.)", so Telegram does not make it a link), plain ASCII, and capped. Telegram gets
// it with no parse mode (scripts/lib/alert.mjs).
const OUR_HOSTS = /^(?:[a-z0-9-]+\.)*(?:proofofstock\.com|base\.org|coinbase\.com|cloudflareinsights\.com|github\.com|127\.0\.0\.1)$/i
// Every dotted name that is not ours loses its dots, whatever its ending (www.<anything>, any top-level domain), and an
// @name is broken, since Telegram links both (outside review of #577). Non-ASCII goes first, so a look-alike letter
// cannot hide a host from the rule and then fall out as a space; only all-digit names (amounts, versions) keep their dots.
export const alertText = (x, n) => plainText(String(x ?? '')
  .replace(/<[^>\n]{0,300}>/g, ' ').replace(/[<>`]/g, ' '), 64 * 1024)
  .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/)?((?:[a-z0-9-]+\.)+[a-z0-9-]+)/gi, (m, host) => (/[a-z]/i.test(host) && !OUR_HOSTS.test(host) ? m.replace(/:\/\//, '[:]//').replace(/\./g, '(.)') : m))
  .replace(/@(?=[a-z0-9_])/gi, '(at)')
  .slice(0, n).trim()
/** The host canary's file: { state } or { error }. Never throws. */
export function readHostCanary (file = process.env.STP_HOST_CANARY_STATE || HOST_CANARY_STATE) {
  try {
    const st = fs.statSync(file)
    if (st.size > 64 * 1024) return { error: 'too large' }
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    return j && typeof j === 'object' && !Array.isArray(j) ? { state: j } : { error: 'not an object' }
  } catch (e) { return { error: e && e.code === 'ENOENT' ? 'missing' : 'unreadable' } }
}
// A state the canary did not write whole is never read as passing (outside review of #568): it must be an object with a
// parseable `at`, a `checks` count above zero, and a `failed` array, or it counts as no run at all.
export const hostCanaryWhole = (st) => !!st && typeof st === 'object' && !Array.isArray(st) && typeof st.at === 'string' && Number.isFinite(Date.parse(st.at)) && Number.isSafeInteger(st.checks) && st.checks > 0 && Array.isArray(st.failed)
export function hostCanaryChecks ({ state = null, error = null, now, maxAgeMs = HOST_CANARY_MAX_AGE_MS }) {
  const whole = !error && hostCanaryWhole(state)
  const t = whole ? Date.parse(state.at) : NaN
  const old = !whole || now - t > maxAgeMs
  const out = [{ key: 'host-canary:stale', bad: old, text: old
    ? `the host's browser canary has not finished a run ${Number.isFinite(t) ? 'since ' + new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : error === 'missing' ? 'at all (no state file)' : 'that can be read'} (over ${Math.round(maxAgeMs / 60e3)} min): the site is not watched in a browser. Read journalctl -u stp-canary; stp-canary.timer may be stopped, or Chrome no longer starts.`
    : "the host's browser canary runs again." }]
  if (!old) {
    const failed = state.failed.map((x) => (x && typeof x === 'object' ? x : { name: 'a failure the file could not describe', url: '' }))
    out.push({ key: 'host-canary:failed', bad: failed.length > 0, text: failed.length
      ? `the browser canary failed on the live site, twice a minute apart: ${failed.slice(0, 4).map((x) => `${alertText(x.name, 120)} (${alertText(x.url, 120)})${x.detail ? ': ' + alertText(x.detail, 160) : ''}`).join('; ')}${failed.length > 4 ? `; and ${failed.length - 4} more` : ''}.`
      : 'the browser canary passes on the live site again.' })
  }
  return out
}

// The public exam (owner, 16.12): from 15.12 its daily run stopped at Coinbase's list and no report landed, the site hid
// its exam and nobody was told. Two checks, both read with no token: the newest report's finished_at, from the public
// exam branch (the site's own rule, EXAM_MAX_AGE_MS: past it the site answers 503 and hides the chip), and the exam
// workflow's newest completed run from GitHub's public API. The exam runs once a day, so one failed run is an alert: it
// could not run (an issuer list unreadable, the site down) or it found a wrong verdict, and the run says which.
// Neither source answering is not news: no check either way.
export const EXAM_REPORT_URL = EXAM_RAW_URL
export const EXAM_RUNS_URL = 'https://api.github.com/repos/proofofstock/proof-of-stock/actions/workflows/exam.yml/runs?per_page=1&status=completed'
const EXAM_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
/**
 * @param finishedAt the newest report's finished_at; null when the report holds none it can be dated by
 * @param reportError set when the report could not be read at all (GitHub not answering): no freshness check
 * @param runs the newest completed runs of exam.yml, newest first: [{ conclusion, url }]; null when not read
 */
export function examChecks ({ finishedAt = null, reportError = null, runs = null, now, maxAgeMs = EXAM_MAX_AGE_MS }) {
  const out = []
  if (!reportError) {
    const t = typeof finishedAt === 'string' && EXAM_ISO.test(finishedAt) ? Date.parse(finishedAt) : NaN
    const old = !Number.isFinite(t) || now - t > maxAgeMs
    const when = Number.isFinite(t) ? 'the newest finished ' + new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'the newest cannot be dated'
    out.push({ key: 'exam:stale', bad: old, text: old
      ? `the public exam has no report from the last ${Math.round(maxAgeMs / 3600e3)} hours (${when}): the site answers 503 on /api/exam and hides its exam until one lands. Read the exam workflow's runs.`
      : 'the public exam reports again.' })
  }
  if (Array.isArray(runs) && runs.length >= 1) {
    const last = runs[0], failed = !last || last.conclusion !== 'success'
    out.push({ key: 'exam:failed', bad: failed, text: failed
      ? `the public exam's last run did not pass (${(last && last.conclusion) || 'no conclusion'}${last && last.url ? ', ' + last.url : ''}): it could not run, or it found a wrong verdict. Read the run.`
      : 'the public exam passes again.' })
  }
  return out
}
/** The newest exam report's finished_at, read capped and without a redirect: { finishedAt } or { error }. Never throws. */
export async function readExamReport ({ fetchImpl = fetch, url = EXAM_REPORT_URL, maxBytes = EXAM_MAX_BYTES } = {}) {
  try {
    const r = await fetchImpl(url, { redirect: 'error', headers: { accept: 'application/json', 'user-agent': 'proofofstock-health' }, signal: AbortSignal.timeout(10_000) })
    // No report at all (the branch or the file gone) is a report that cannot be dated, not GitHub being down.
    if (r.status === 404) return { finishedAt: null }
    if (r.status !== 200) return { error: `HTTP ${r.status}` }
    const text = await r.text()
    if (text.length > maxBytes) return { finishedAt: null }
    let j = null
    try { j = JSON.parse(text) } catch (_) { return { finishedAt: null } }
    return { finishedAt: j && typeof j.finished_at === 'string' ? j.finished_at : null }
  } catch (e) { return { error: String(e && e.name || 'error') } }
}

if (isEntryPoint(import.meta.url)) {
  // Every JSON-RPC call this run makes, by method, paid node or free (scripts/lib/rpc-usage.mjs): one [rpc-usage] line when it exits.
  installRpcUsage({ service: 'stp-health', script: 'health-check' })
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const site = (arg('site') || 'http://127.0.0.1:3005/stocks').replace(/\/+$/, '')
  const roots = Object.fromEntries(Object.keys(CHAIN_NAME).map((c) => [c, dataRoot(c)]))
  const now = Date.now()
  let status = null, siteError = null
  try {
    const r = await fetch(site + '/api/status', { signal: AbortSignal.timeout(10_000) })
    if (r.ok) status = await r.json(); else siteError = `HTTP ${r.status}`
  } catch (e) { siteError = String(e && e.name || e) }
  const recent = Object.fromEntries(Object.entries(roots).map(([c, root]) => [c, lastRuns(root, now, 2)]))
  const runs = Object.fromEntries(Object.entries(recent).map(([c, r]) => [c, r[0] || null]))
  const prevRuns = Object.fromEntries(Object.entries(recent).map(([c, r]) => [c, r[1] || null]))
  const { readMirror } = await import('./issuer-mirror.mjs')
  const mirrors = Object.fromEntries(Object.entries(roots).map(([c, root]) => [c, readMirror(path.join(root, 'stock-peg'), c)]))
  const checks = evaluate({ status, siteError, runs, prevRuns, mirrors, now })
  checks.push(...standaloneChecks(now))
  const sweep = poolSweepChecks({ roots })
  checks.push(...sweep.checks)
  for (const l of sweep.lines) console.log('[stp-health] ' + l)
  checks.push(...await outsideChecks({ now }))
  let payments = null
  try { const r = await fetch(site + '/api/status/payments', { signal: AbortSignal.timeout(10_000) }); if (r.ok) payments = await r.json() } catch (_) { /* the site check above already says the site is down */ }
  checks.push(...paymentsReadChecks({ siteUp: Boolean(status), answered: Boolean(payments && typeof payments.enabled === 'boolean'), payments }))
  if (payments && payments.enabled) {
    let balanceWei = null, balanceError = null
    if (/^0x[0-9a-fA-F]{40}$/.test(payments.settlement_wallet || '')) { try { balanceWei = await baseBalance(payments.settlement_wallet) } catch (e) { balanceError = redactUrls(String(e && e.message || e)) } }
    checks.push(...paymentChecks({ payments, balanceWei, balanceError, now }))
  }
  // The host and what nobody else watches (outside review, 30.11).
  const stateDir = path.dirname(process.env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json')
  const disks = [], fsSeen = new Set()
  for (const p of (process.env.STP_DISK_PATHS || '/var/lib/pos,/var/log').split(',').filter(Boolean)) {
    try { const st = fs.statfsSync(p); const id = st.blocks + ':' + st.bsize; if (fsSeen.has(id)) continue; fsSeen.add(id); disks.push({ path: p, free: st.bavail * st.bsize, total: st.blocks * st.bsize }) } catch (e) { disks.push({ path: p, error: (e && e.code) || String(e) }) }
  }
  checks.push(...diskChecks({ disks }))
  let newestDay = null, anchorError = null
  try { newestDay = newestManifestDay(process.env.STP_ANCHOR_DIR || '/var/lib/stp-anchors') } catch (e) { anchorError = (e && e.code) || String(e) }
  checks.push(...anchorChecks({ newestDay, error: anchorError, now }))
  let nginxNotChecked = null
  {
    const liveFile = process.env.STP_NGINX_SITE_FILE || NGINX_SITE_FILE
    const sha = (f) => { try { return fileSha256(f) } catch (e) { return { error: (e && e.code) || 'unreadable' } } }
    const live = sha(liveFile), release = sha(path.join(RELEASE_ROOT, NGINX_RELEASE_FILE))
    const nc = nginxChecks({ live: typeof live === 'string' ? live : null, release: typeof release === 'string' ? release : null, liveFile })
    if (nc) checks.push(...nc)
    else nginxNotChecked = `the nginx config against the release (${typeof live === 'string' ? '' : liveFile + ': ' + live.error}${typeof live !== 'string' && typeof release !== 'string' ? ', ' : ''}${typeof release === 'string' ? '' : NGINX_RELEASE_FILE + ': ' + release.error})`
  }
  const { execFileSync } = await import('node:child_process')
  const counts = {}
  for (const u of WATCHED_UNITS) { try { const v = execFileSync('systemctl', ['show', '-p', 'NRestarts', '--value', u], { encoding: 'utf8', timeout: 5000 }).trim(); counts[u] = /^\d+$/.test(v) ? Number(v) : null } catch (_) { counts[u] = null } }
  const restartsFile = path.join(stateDir, 'restarts.json')
  const prevCounts = smallState(restartsFile)
  checks.push(...restartChecks({ counts, prev: prevCounts }))
  const activeStates = {}
  for (const u of WATCHED_UNITS) { try { activeStates[u] = execFileSync('systemctl', ['is-active', u], { encoding: 'utf8', timeout: 5000 }).trim() } catch (_) { activeStates[u] = null } }
  checks.push(...unitRecoveryChecks({ states: activeStates, siteUp: Boolean(status) }))
  // A timer that silently stopped firing (owner, 09.12): told at once (scripts/stocks/timer-checks.mjs).
  const notChecked = []
  if (nginxNotChecked) notChecked.push(nginxNotChecked)
  try {
    const tc = timerChecks({ timers: readTimers(), now })
    checks.push(...tc.checks)
    if (tc.unknown.length) notChecked.push('the schedule of ' + tc.unknown.join(', ') + ' (its interval could not be read)')
  } catch (e) { notChecked.push('the timers (systemctl show failed: ' + String(e && e.code || e && e.name || 'error') + ')') }
  let canaryAt = null, canaryError = null, canaryRuns = null
  try { const r = await fetch(CANARY_RUNS_URL, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'proofofstock-health' }, signal: AbortSignal.timeout(10_000) }); if (r.ok) { const j = await r.json(); canaryAt = j && j.workflow_runs && j.workflow_runs[0] ? j.workflow_runs[0].created_at : null; canaryRuns = canaryRunsOf(j) } else canaryError = 'HTTP ' + r.status } catch (e) { canaryError = String(e && e.name || e) }
  // Two failed in a row: which steps failed in the newest, one more call only then.
  let canarySteps = null
  if (canaryRuns && canaryRuns.length >= CANARY_FAILED_IN_A_ROW && canaryRuns.slice(0, CANARY_FAILED_IN_A_ROW).every((r) => r.conclusion !== 'success') && canaryRuns[0].id) {
    try { const r = await fetch(canaryJobsUrl(canaryRuns[0].id), { headers: { accept: 'application/vnd.github+json', 'user-agent': 'proofofstock-health' }, signal: AbortSignal.timeout(10_000) }); if (r.ok) canarySteps = canaryFailedSteps(await r.json()) } catch (_) { /* the alert goes out without the names */ }
  }
  checks.push(...canaryChecks({ newestAt: canaryAt, error: canaryError, now, runs: canaryRuns, failedSteps: canarySteps }))
  checks.push(...hostCanaryChecks({ ...readHostCanary(), now }))
  // The PosGuard testnet beat (evm/guard/ops/beat-health.mjs): read from the chain, only once a beater is named in the record.
  try { checks.push(...await guardHealthChecks({ now, notChecked })) } catch (e) { notChecked.push('the PosGuard testnet beat (' + String(e && e.name || 'error') + ')') }
  const examReport = await readExamReport()
  let examRuns = null, examRunsError = null
  try { const r = await fetch(EXAM_RUNS_URL, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'proofofstock-health' }, signal: AbortSignal.timeout(10_000) }); if (r.ok) examRuns = canaryRunsOf(await r.json()); else examRunsError = `HTTP ${r.status}` } catch (e) { examRunsError = String(e && e.name || e) }
  checks.push(...examChecks({ finishedAt: examReport.finishedAt ?? null, reportError: examReport.error || null, runs: examRuns, now }))
  // Who the rate limit refused (scripts/stocks/limit-alerts.mjs): a partner key refused or near its limit, the free
  // minute refusing at a steady rate. Read from the file the site flushes every minute: names, ids and counts only.
  const limits = readLimits()
  checks.push(...limitChecks({ ...limits, now, alertState: smallState(process.env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json') }))
  // The chains served for verify alone (scripts/stocks/verify-only-alerts.mjs): from the file the site writes while one is on.
  checks.push(...readVerifyOnlyChecks({ siteUp: Boolean(status), now: Date.now() }))
  if (canaryError) notChecked.push('the outside canary (GitHub: ' + canaryError + ')')
  if (examReport.error) notChecked.push('the public exam\'s report (GitHub: ' + examReport.error + ')')
  if (examRunsError) notChecked.push('the public exam\'s runs (GitHub: ' + examRunsError + ')')
  // simulate_buy and check_before_buy, live (scripts/stocks/simulate-probe.mjs): the probe's calls, only while the site
  // answers (a site that is down is its own alert, and every call would fail with it), then the faults the site counted,
  // read after the probe so a fault the probe met is told in the same run. Counts and reason codes only reach the journal.
  // The probe runs on every other pass (probeDue: 25 minutes or more since the run the state keeps); the faults are read
  // on every pass. A pass that skips it keeps the state as it was, its run time included.
  const probeFile = probeStateFile()
  const pst = readProbeState(probeFile)
  let probeState = pst
  // A bug of the probe's own never costs the checks after it: it is said in the heartbeat, by its error's name only.
  try {
    const probeAt = Date.now()
    if (status && probeDue({ lastRunAt: pst.last_run_at, now: probeAt })) {
      const results = await runProbe({ site, key: process.env.STP_PROBE_KEY || null })
      console.log(probeLine(results))
      const pc = probeChecks({ results, state: pst })
      checks.push(...pc.checks)
      probeState = { ...pc.state, faults: pst.faults, last_run_at: probeAt }
      if (!process.env.STP_PROBE_KEY) notChecked.push('the live probe with its own partner key (no STP_PROBE_KEY: it asked on the free minute)')
      if (results.some((r) => r.skipped)) notChecked.push('check_before_buy live (simulate_buy resolved no address for it)')
    }
  } catch (e) { notChecked.push('the live probe (it threw ' + String(e && e.name || 'an error') + ')') }
  // Every MCP tool, and the real callers' calls (scripts/stocks/mcp-watch.mjs). The probe asks the public site, so it runs
  // even while the local status read failed: an endpoint down for agents is what it is there to tell. A bug of its own
  // never costs the checks after it.
  try {
    const wFile = toolStateFile()
    const ws = readToolState(wFile)
    const t = Date.now()
    const slow = slowDue(ws, t)
    const wSite = process.env.STP_TOOL_PROBE_SITE || TOOL_PROBE_SITE
    const wKey = process.env.STP_PROBE_KEY || null
    const results = await runToolProbe({ site: wSite, key: wKey, slowDue: slow })
    console.log(toolProbeLine(results))
    const wc = toolProbeChecks({ results, state: ws, now: t, keyed: probeKeyed(wSite, wKey) })
    checks.push(...wc.checks)
    let next = { ...wc.state, ...(slow ? { slowAt: t } : {}) }
    if (usageDue(ws, t)) {
      try { checks.push(...usageChecks({ rows: readUsageRows({ now: t }), now: t })); next = { ...next, usageAt: t } } catch (e) { notChecked.push('the real MCP calls (' + String(e && e.name || 'error') + ')') }
    }
    const kept = writeToolState(wFile, next)
    checks.push({ key: 'mcp-tool:state', bad: !kept, text: kept ? 'The MCP tool watch keeps its state again.' : `The MCP tool watch cannot write its state (${wFile}): its "two runs in a row" alerts cannot fire until it can.` })
  } catch (e) { notChecked.push('the MCP tool watch (it threw ' + String(e && e.name || 'an error') + ')') }
  let faultsAnswer = null
  try { const r = await fetch(site + '/api/status/faults', { signal: AbortSignal.timeout(10_000) }); if (r.ok) faultsAnswer = await r.json() } catch (_) { /* the site check says it is down */ }
  const fc = faultChecks({ faults: faultsAnswer, prev: pst.faults, now: Date.now() })
  checks.push(...fc.checks)
  let dating = null
  try { const r = await fetch(site + '/api/status/sitemap', { signal: AbortSignal.timeout(10_000) }); if (r.ok) dating = await r.json() } catch (_) { /* not answering, or not JSON: sitemapChecks says so while the site is up */ }
  checks.push(...sitemapChecks({ siteUp: Boolean(status), dating }))
  if (status && !faultsAnswer) notChecked.push('the faults simulate_buy served (/api/status/faults did not answer)')
  else if (faultsAnswer && !faultCounts(faultsAnswer)) notChecked.push('the faults simulate_buy served (/api/status/faults answered in a shape this check does not read)')
  // The counts in a row live in this file: one that cannot be written would make "two in a row" never come, silently.
  const stateKept = writeProbeState(probeFile, { ...probeState, faults: fc.state })
  checks.push({ key: 'probe:state', bad: !stateKept, text: stateKept ? 'The live probe keeps its state again.' : `The live probe cannot write its state (${probeFile}): its "two runs in a row" alerts and the fault counter cannot fire until it can. Look at the disk and the unit's ReadWritePaths.` })
  // Once a day, the day before's readings through the peg audit (peg-audit.mjs), into the daily message. Its day is marked
  // before it runs: an audit that cannot be marked does not run every 15 minutes, and one that fails is not retried.
  // The day before's episode tokens ride in the same file (peg-audit.mjs EPISODE_KINDS): the next audit names the new ones.
  const auditFile = path.join(stateDir, 'audit.json')
  const auditState = smallState(auditFile)
  const auditDay = auditDue({ lastDay: auditState.day, now })
  const prevEpisodes = auditState.episodes && typeof auditState.episodes === 'object' ? auditState.episodes : null
  if (auditDay && writeSmall(auditFile, { day: auditDay, episodes: prevEpisodes })) {
    const episodes = {}
    checks.push(...await auditAll({ day: auditDay, chains: Object.entries(roots).map(([chain, root]) => ({ chain, name: CHAIN_NAME[chain], root })), prev: prevEpisodes, episodes }))
    writeSmall(auditFile, { day: auditDay, episodes })
  }
  const sent = []
  // The B20 outbox: its events after our cursor, read page by page from the site (docs/b20-transfers-tz.md §5).
  const b20 = await sendB20Events({ file: b20SentFile(), fetchEvents: async (after) => { const r = await fetch(site + '/api/status/b20/events?after=' + after, { signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error('b20 events'); return r.json() } })
  for (const id of b20.sent) sent.push(['b20:' + id, 'sent'])
  for (const ch of b20.checks) sent.push([ch.key, await alert({ key: ch.key, text: ch.text, ok: !ch.bad })])
  // The checks the daily message tells (alert-digest.mjs) and the pool events go into the digest; the rest are told at
  // once, as before. Once a day the heartbeat says the checks ran (outside review, 30.11: a day without it means they
  // did not), with the digest under it. Its day is marked before it goes out: a marker that cannot be written sends
  // nothing rather than one message every 15 minutes; the disk check says why.
  const hbFile = path.join(stateDir, 'heartbeat.json')
  const dg = await runDigest({
    file: digestFile(), checks, now,
    tell: (ch) => alert({ key: ch.key, text: ch.text, ok: !ch.bad, parts: ch.parts }, ch.everyMs ? { everyMs: ch.everyMs } : undefined),
    tellPools: (send) => sendPoolEvents({ roots, send }),
    due: () => heartbeatDue({ lastDay: smallState(hbFile).day, now }) && writeSmall(hbFile, { day: new Date(now).toISOString().slice(0, 10) }),
    heartbeat: (instant) => heartbeatText(instant, notChecked, [...limitDigestLines(limits.state, now), ...sweep.lines]),
    send: (text) => sendTelegram(text, { env: process.env }),
    alertState: smallState(process.env.STP_ALERT_STATE || '/var/lib/stp-alerts/state.json'),
    log: (m) => console.log(m),
  })
  sent.push(...dg.sent)
  // The restart counts are kept only once their alerts are out, and an unreadable count keeps the last known one.
  writeSmall(restartsFile, { ...prevCounts, ...Object.fromEntries(Object.entries(counts).filter(([, n]) => Number.isInteger(n))) })
  const bad = checks.filter((c) => c.bad).map((c) => c.key)
  console.log('[stp-health] ' + JSON.stringify({ bad, sent: sent.filter(([, s]) => s === 'sent').map(([k]) => k) }))
  // The pass is done: the watchdog on the other host sees it. A heartbeat that cannot be written goes old there, and
  // that is told from outside; here it is one journal line.
  if (!writeHeartbeat(heartbeatFile(), Date.now())) console.log('[stp-health] WARN the heartbeat ' + heartbeatFile() + ' could not be written')
}
