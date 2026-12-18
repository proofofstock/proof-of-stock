// apps/track-record.test.mjs: the track record hub (/record) and the record on the pages that exist (apps/stocks-record.mjs; owner and coordinator,
// 18.12): on /history each case's first-seen time and the first anchor that holds it, and the cases per week; on
// /status the freshness history from the recorder's run log, the site's own days and the accuracy lab; and
// /tokenlist-impostors.json. Every number is tied here to the file it is computed from. What is held besides: no
// deployer, buyer or other wallet leaves in any form; a close because an issuer later listed the token is counted as
// our error; accuracy is "measuring" until a valid result file exists and then shows its errors; the impostor list's
// versions follow the token-lists rules and survive a restart, and /tokenlist.json is left as it was. Synthetic data.
//
// Run: node apps/track-record.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  caseRecord, anchorOfEvent, listFreshnessOf, siteRecordOf, accuracyOf, nextVersion, createListVersions, buildImpostorList, impostorListProblems, weekOf,
  RECORD_GAP_S, ACCURACY_LAB, IMPOSTOR_TAG, IMPOSTOR_LIST_PATH, RECORD_PATH, recordBlocks, historyRecordPart,
} from './stocks-record.mjs'
import { THRESHOLDS } from '../scripts/stocks/health-check.mjs'
import { PUBLIC_WINDOW_DAYS } from './stocks-impostors-public.mjs'
import { FOOT_COLUMNS, siteBar } from './stocks-nav.mjs'
import { LIVE_PAGES } from './stocks-seo.mjs'
import { tokenListProblems, TOKEN_LIST_PATH } from './stocks-tokenlist.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const H = Date.parse('2026-12-18T12:00:00Z')
const iso = (ms) => new Date(ms).toISOString()
const DAY = 86400e3
const addr = (h) => '0x' + h.repeat(20)
const DEPLOYER = addr('de'), BUYER = addr('b0')

// ── the case archive, a pure read ─────────────────────────────────────────────────────────────────────────────────────
console.log('cases: from the case archive')
const G1 = addr('a1'), G2 = addr('a2')
const ev = (event, a, at, extra = {}) => ({ _schema_version: '1.0', chain_id: 8453, event, at: iso(at), source: 'observed', rule_version: 'impostor-strong-v4', address: a, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: G1, first_seen_at: iso(at - 3600e3), deployer: DEPLOYER, flagged_at: iso(at), ...extra })
const OPEN = addr('11'), OLD = addr('12'), WRONG = addr('13'), GONE = addr('14'), BACK = addr('15')
const events = [
  ev('opened', BACK, H - 40 * DAY, { source: 'backfilled', flagged_at: null }),
  ev('opened', OLD, H - 30 * DAY),
  ev('opened', OPEN, H - 2 * DAY),
  ev('opened', WRONG, H - 3 * DAY), ev('listed', WRONG, H - 1 * DAY),
  ev('opened', GONE, H - 4 * DAY), ev('gone', GONE, H - 4 * DAY + 3600e3, { gone_reason: 'no_longer_matches' }),
]
const rec = caseRecord({ events })
check('opened counts every case our run opened, never a backfilled one (counted apart)', rec.opened === 4 && rec.backfilled === 1, JSON.stringify(rec))
check('a close because an issuer listed it is counted as such (our error), and a gone one apart', rec.closed_listed === 1 && rec.closed_gone === 1)
check('the weekly counts add up to the totals', rec.weeks.reduce((s, w) => s + w.opened, 0) === rec.opened && rec.weeks.reduce((s, w) => s + w.closed_listed, 0) === rec.closed_listed && rec.weeks.reduce((s, w) => s + w.closed_gone, 0) === rec.closed_gone)
check('a week starts on Monday (UTC)', new Date(weekOf(H) + 'T00:00:00Z').getUTCDay() === 1 && weekOf(Date.parse('2026-12-14T00:00:00Z')) === '2026-12-14' && weekOf(Date.parse('2026-12-13T23:59:00Z')) === '2026-12-07')
check('no deployer in the record', !JSON.stringify(rec).includes(DEPLOYER.slice(2)))
const anchorDays = new Set([iso(H - 2 * DAY).slice(0, 10)])
const an = anchorOfEvent(events[2], anchorDays)
check('a case\'s first anchor is the manifest of the day its row was written', an.day === iso(H - 2 * DAY).slice(0, 10) && an.manifest === `anchors/manifest-${an.day}.json`)
check('a day with no manifest yet names none (said as pending)', anchorOfEvent(events[3], anchorDays).manifest === null)

// ── freshness, a pure read ────────────────────────────────────────────────────────────────────────────────────────────
console.log('uptime and freshness: from the run log')
check('the gap limit is the alarm\'s own limit for a recorder run', RECORD_GAP_S === THRESHOLDS.run_age_s)
const q = 15 * 60e3
const day0 = Date.parse('2026-12-10T00:00:00Z')
const runs = []
for (let i = 0; i < 20; i++) runs.push([day0 + i * q, true])
// three failed reads in a row, then one more missed run: 75 minutes between complete reads
runs.push([day0 + 20 * q, false], [day0 + 21 * q, false], [day0 + 22 * q, false])
for (let i = 24; i < 30; i++) runs.push([day0 + i * q, true])
const fr = listFreshnessOf({ runs, now: day0 + 30 * q })
check('one stretch over the limit, its length the time past the limit', fr.stale_stretches === 1 && fr.latest[0].minutes === 75 - RECORD_GAP_S / 60 && fr.stale_minutes === fr.latest[0].minutes && fr.longest_stale_minutes === fr.latest[0].minutes, JSON.stringify(fr.latest))
check('runs and complete reads counted from the rows', fr.runs === runs.length && fr.complete_reads === runs.filter(([, ok]) => ok).length && fr.days_recorded === 1 && fr.days_list_read === 1 && fr.since === '2026-12-10')
const fr2 = listFreshnessOf({ runs, now: day0 + 29 * q + 2 * 3600e3 })
check('a list still older than the limit now is a stretch that lasts, said as such', fr2.stale_now === true && fr2.latest[0].to === null && fr2.stale_stretches === 2)
check('no run log: nothing, never zeros', listFreshnessOf({ runs: [], now: H }) === null)
const site = siteRecordOf({ since: '2026-12-16', days: [{ day: '2026-12-15', data: { requests: { a: { n: 9, s5xx: 9 } } } }, { day: '2026-12-16', data: { requests: { a: { n: 5, s5xx: 1 }, b: { n: 2, s5xx: 0 } } } }, { day: '2026-12-17', data: null }, { day: '2026-12-18', data: { requests: {} } }] })
check('the site\'s days: from its own day files, from the first one kept', site.days_shown === 3 && site.days_recorded === 2 && site.days_answered === 1 && site.requests === 7 && site.server_errors === 1, JSON.stringify(site))

// ── accuracy ──────────────────────────────────────────────────────────────────────────────────────────────────────────
console.log('accuracy: measuring, then the lab\'s result as counted')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'record-'))
check('no result file: measuring since the lab began, result after it is opened', JSON.stringify(accuracyOf(null)) === JSON.stringify({ state: 'measuring', since: ACCURACY_LAB.started, window_end: ACCURACY_LAB.window_end, result_after: ACCURACY_LAB.result_after }) && ACCURACY_LAB.started < ACCURACY_LAB.window_end && ACCURACY_LAB.window_end < ACCURACY_LAB.result_after)
const accFile = path.join(tmp, 'accuracy.json')
const res = { method: 'Synthetic method sentence.', window_from: '2026-12-15T00:00:00Z', window_to: '2026-12-22T23:59:00Z', opened_at: '2026-12-24T06:00:00Z', sample: 40, false_alarms: 3, misses: 2, unknown: 5 }
fs.writeFileSync(accFile, JSON.stringify(res))
const a = accuracyOf(accFile)
check('a valid file: its counts, errors included, exactly as written', a.state === 'measured' && a.sample === 40 && a.false_alarms === 3 && a.misses === 2 && a.unknown === 5 && a.method === res.method)
fs.writeFileSync(accFile, JSON.stringify({ ...res, false_alarms: 30, misses: 10, unknown: 5 }))
check('errors that exceed the sample: not a result, still measuring', accuracyOf(accFile).state === 'measuring')
fs.writeFileSync(accFile, JSON.stringify({ ...res, sample: 40.5 }))
check('a count that is not a whole number: still measuring', accuracyOf(accFile).state === 'measuring')

// ── list versions ─────────────────────────────────────────────────────────────────────────────────────────────────────
console.log('open lists: versions by the token-lists rules')
const tk = (h, sym = 'X') => ({ chainId: 8453, address: addr(h), symbol: sym, name: sym, decimals: 18 })
const v1 = nextVersion(null, [tk('01'), tk('02')], H)
check('the first version is 2.0.0, above every 1.x the list carried before', v1.version.major === 2 && v1.version.minor === 0 && v1.version.patch === 0 && v1.added === 2)
check('nothing changed: the same version, not a new one', nextVersion(v1, [tk('02'), tk('01')], H + 1) === v1)
const v2 = nextVersion(v1, [tk('01'), tk('02'), tk('03')], H + 2)
check('a token added: the minor', v2.version.major === 2 && v2.version.minor === 1 && v2.added === 1 && v2.timestamp === iso(H + 2))
const v3 = nextVersion(v2, [tk('01'), tk('02', 'Y'), tk('03')], H + 3)
check('a token changed: the patch', v3.version.minor === 1 && v3.version.patch === 1 && v3.changed === 1)
const v4 = nextVersion(v3, [tk('01')], H + 4)
check('a token removed: the major', v4.version.major === 3 && v4.version.minor === 0 && v4.removed === 2)
let clock = H
const lv = createListVersions({ dir: tmp, now: () => clock })
lv.observe('tokenlist', [tk('01')]); clock += 1000; lv.observe('tokenlist', [tk('01')]); clock += 1000; lv.observe('tokenlist', [tk('01'), tk('02')])
const lv2 = createListVersions({ dir: tmp, now: () => clock })
const hist = lv2.history('tokenlist')
check('versions are recorded only on change, newest first, and survive a restart', hist.length === 2 && hist[0].version.minor === 1 && hist[1].timestamp === iso(H), JSON.stringify(hist))
check('...and a restarted store goes on from the last one', lv2.observe('tokenlist', [tk('02')]).version.major === 3)

console.log('the impostor list: the same schema, every entry tagged')
const { list: il, omitted } = buildImpostorList({ chains: [{ chainId: 8453, items: [{ address: OPEN, symbol: 'NVDAc', name: 'NVIDIA, fake', registry_symbol: 'NVDAc', registry_address: G1, first_seen_at: iso(H - DAY), deployer: DEPLOYER }, { address: G2, symbol: 'AAPLc', name: 'x' }], decimals: new Map([[OPEN, 18]]) }], version: { major: 2, minor: 0, patch: 0 }, timestamp: iso(H) })
check('an entry with no known decimals is left out and counted', il.tokens.length === 1 && omitted === 1)
check('every entry carries the impostor tag, defined in the list\'s own tags', il.tokens.every((x) => Array.isArray(x.tags) && x.tags.length === 1 && x.tags[0] === IMPOSTOR_TAG) && il.tags[IMPOSTOR_TAG].name === 'Impostor')
check('it passes the token list rules and the tag rules', impostorListProblems(il).length === 0 && tokenListProblems(il).length === 0, JSON.stringify(impostorListProblems(il)))
check('...which catch an undefined tag', impostorListProblems({ ...il, tokens: [{ ...il.tokens[0], tags: ['scam'] }] }).length === 1)
check('the genuine token it imitates rides along as extensions.impostorOf (tokenlists.org\'s convention), checksummed; no deployer', String(il.tokens[0].extensions.impostorOf || '').toLowerCase() === G1 && il.tokens[0].extensions.impostorOf !== G1 && !JSON.stringify(il).includes(DEPLOYER.slice(2)))


// ── the routes ────────────────────────────────────────────────────────────────────────────────────────────────────────
console.log('links only to lists that answer')
{
  const none = recordBlocks({ cases: {}, freshness: {}, accuracy: { state: 'measuring', since: '2026-12-15', result_after: '2026-12-24' }, lists: { tokenlist: null, impostors: null, denylist: false }, anchors: { days: 0, newest: null } }).find((b) => b.id === 'lists')
  check('no list answers: the hub links none, its heading goes to /history\'s record', none.href === 'history#track-record' && !/href=/.test(none.text) && none.text.includes('Impostor token list: filling'), JSON.stringify(none))
  const part = historyRecordPart({ record: { weeks: [], opened: 0, closed_listed: 0, backfilled: 0 }, chain: 'base', lists: {} }).block
  check('...nor /history\'s block, when nothing is said served', !part.includes('href="tokenlist.json"') && !part.includes(`href="${IMPOSTOR_LIST_PATH.slice(1)}"`) && !part.includes('href="denylist.json"'))
}

console.log('the routes, on synthetic files')
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const r of Object.values(roots)) fs.mkdirSync(path.join(r, 'stock-peg', 'history'), { recursive: true })
const anchorDir = path.join(tmp, 'anchors')
fs.mkdirSync(anchorDir)
const A = addr('ab'), R = addr('cc')
let now = H
const caseDay = iso(H - 2 * DAY).slice(0, 10)
fs.writeFileSync(path.join(anchorDir, `manifest-${caseDay}.json`), '{}')
const SITE_IMP = addr('99'), SITE_WRONG = addr('98'), SITE_OLD = addr('97')
const siteEvents = [ev('opened', SITE_IMP, H - 2 * DAY, { registry_address: A }), ev('opened', SITE_WRONG, H - 3 * DAY, { registry_address: A }), ev('listed', SITE_WRONG, H - DAY, { registry_address: A })]
for (const e of siteEvents) fs.appendFileSync(path.join(roots.base, 'stock-peg', 'history', `cases-${e.at.slice(0, 10)}.jsonl`), JSON.stringify({ ...e, buyer: BUYER }) + '\n')
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: iso(H - 600e3), items: [{ address: SITE_IMP, symbol: 'NVDAc', name: 'NVIDIA', kind: 'registry_symbol', registry_symbol: 'NVDAc', registry_address: A, first_seen_at: iso(H - 2 * DAY), deployer: DEPLOYER }, { address: SITE_OLD, symbol: 'NVDAc', name: 'NVIDIA old', kind: 'registry_symbol', registry_symbol: 'NVDAc', registry_address: A, first_seen_at: iso(H - 20 * DAY) }] }))
fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: iso(H - 600e3), items: [] }))
// The look-alikes have no pool, so no decimals in the pool book: the list fills from the chain (impostor-decimals.json,
// and a new case's text_evidence), below.
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: { [A]: 8 } }))
fs.writeFileSync(path.join(roots.robinhood, 'stock-peg', 'pool-book.json'), JSON.stringify({ pools: {}, decimals: { [R]: 18 } }))
// The run log: day one every run complete, day two one stretch of four failed reads; a torn line at the end of day one.
const runRow = (at, complete) => JSON.stringify({ _schema_version: '1.0', run_id: 'r', chain_id: 8453, issuer: 'coinbase', started_at: iso(at), finished_at: iso(at + 60e3), registry: { records: complete ? 1 : null, complete, error: complete ? null : 'x' } }) + '\n'
const d1 = Date.parse('2026-12-16T00:00:00Z'), d2 = Date.parse('2026-12-17T00:00:00Z')
let lines1 = '', lines2 = ''
for (let i = 0; i < 96; i++) lines1 += runRow(d1 + i * q, true)
for (let i = 0; i < 96; i++) lines2 += runRow(d2 + i * q, !(i >= 10 && i < 14))
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'stock-peg-runs-2026-12-16.jsonl'), lines1 + '{torn')
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'stock-peg-runs-2026-12-17.jsonl'), lines2)
const ok = (body) => ({ ok: true, status: 200, json: async () => body })
const fetchImpl = async (url) => {
  const u = String(url)
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: A, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: iso(H - 600e3), total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}) }
}
process.env.STP_ANCHOR_DIR = anchorDir
delete process.env.STP_ACCURACY_FILE
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots, fetchImpl, now: () => now, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false } })
const { port } = await app.start(0, '127.0.0.1')
const get = (p, o) => fetch(`http://127.0.0.1:${port}/stocks${p}`, o)
// Every same-site link inside <main> of a page, each fetched: what does not answer 200.
const hrefsOf = (html, from) => { const m = html.slice(html.indexOf('<main'), html.indexOf('</main>') > 0 ? html.indexOf('</main>') : undefined); return [...new Set([...m.matchAll(/href="([^"]+)"/g)].map((x) => x[1]).filter((h) => !/^(https?:|mailto:|#|\/\/)/.test(h)))].map((h) => ({ h, url: new URL(h.replace(/&amp;/g, '&'), `http://x/stocks${from}`) })) }
const deadLinks = async (html, from) => { const bad = []; for (const { h, url } of hrefsOf(html, from)) { const r = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`); if (r.status !== 200) bad.push(`${h} ${r.status}`) } return bad }
const SITE_EV = addr('96')
try {
  // While no look-alike's decimals are read, the list has nothing to serve (404), and nothing links it.
  const ilEmpty = await get(IMPOSTOR_LIST_PATH)
  check('/tokenlist-impostors.json: 404 while no look-alike\'s decimals are known (none in the pool book)', ilEmpty.status === 404, String(ilEmpty.status))
  const deny = await get('/denylist.json')
  const r0 = await (await get(RECORD_PATH)).text()
  check('/record never links to a path that does not answer 200, the impostor list while it fills included', (await deadLinks(r0, RECORD_PATH)).length === 0 && hrefsOf(r0, RECORD_PATH).length >= 5, JSON.stringify(await deadLinks(r0, RECORD_PATH)))
  check('...it says the list is filling, no link to it, and links /denylist.json instead', deny.status === 200 && r0.includes('Impostor token list: filling') && !r0.includes(`href="${IMPOSTOR_LIST_PATH.slice(1)}"`) && r0.includes('href="denylist.json"'), String(deny.status))
  const h0 = await (await get('/history?chain=base')).text()
  check('/history: the same, its track record block links no list that does not answer', (await deadLinks(h0, '/history')).length === 0 && h0.includes('Impostor token list: filling') && !h0.includes(`href="${IMPOSTOR_LIST_PATH.slice(1)}"`) && h0.includes('href="denylist.json"'), JSON.stringify(await deadLinks(h0, '/history')))
  // The chain answers: the hourly filler's file for the older case, and a new case's own text_evidence for a new one.
  fs.writeFileSync(path.join(roots.base, 'stock-peg', 'impostor-decimals.json'), JSON.stringify({ generated_at: iso(H), chain: 'base', decimals: { [SITE_IMP]: 18, [SITE_OLD]: 18, nope: 3, [addr('95')]: 'x' }, failed: {} }))
  const evE = ev('opened', SITE_EV, H - DAY, { registry_address: A, text_evidence: { block_number: 7, symbol_return: '0x', name_return: '0x', decimals: 6 } })
  fs.appendFileSync(path.join(roots.base, 'stock-peg', 'history', `cases-${evE.at.slice(0, 10)}.jsonl`), JSON.stringify(evE) + '\n')
  const impF = path.join(roots.base, 'stock-peg', 'impostors.json')
  const impJ = JSON.parse(fs.readFileSync(impF, 'utf8'))
  impJ.items.push({ address: SITE_EV, symbol: 'NVDAc', name: 'NVIDIA new', kind: 'registry_symbol', registry_symbol: 'NVDAc', registry_address: A, first_seen_at: iso(H - DAY) })
  fs.writeFileSync(impF, JSON.stringify(impJ))
  now += 60e3
  await app.refreshAll()
  now += 10 * 60e3
  const hi = await (await get('/api/history')).json()
  const b = hi.chains.base.cases.record
  check('/api/history: the base case counts are the case files\' rows: three opened, one later listed by the issuer', b.opened === 3 && b.closed_listed === 1 && b.closed_gone === 0 && b.weeks.reduce((s, w) => s + w.opened, 0) === 3, JSON.stringify(b))
  check('...with where the rest of the record is, and accuracy measuring', hi.track_record.impostor_token_list.path === IMPOSTOR_LIST_PATH.slice(1) && hi.track_record.accuracy.state === 'measuring')
  check('no wallet, deployer or buyer, in /api/history', !JSON.stringify(hi).includes(DEPLOYER.slice(2)) && !JSON.stringify(hi).includes(BUYER.slice(2)))
  const h = await (await get('/history?chain=base')).text()
  check('/history: the case links the anchor manifest that first holds it, with its first-seen time', h.includes(`href="anchors/manifest-${caseDay}.json"`) && h.includes(`first seen ${iso(H - 2 * DAY - 3600e3).slice(0, 16).replace('T', ' ')} UTC`))
  check('...a case written on a day with no manifest yet says pending', h.includes(`anchor ${iso(H - 3 * DAY).slice(0, 10)} pending`))
  check('...the cases per week, and one Track record block that links the parts together', h.includes('Look-alike cases per week') && (h.match(/id="track-record"/g) || []).length === 1 && h.includes('href="status#freshness"') && h.includes(`href="${IMPOSTOR_LIST_PATH.slice(1)}"`) && h.includes('href="tokenlist.json"'))
  check('no wallet on /history', !h.includes(DEPLOYER.slice(2)) && !h.includes(BUYER.slice(2)))
  const st = await (await get('/api/status')).json()
  const f = st.base.freshness_history
  check('/api/status: freshness is the run files\' rows, a torn line skipped', f && f.runs === 192 && f.complete_reads === 188 && f.days_recorded === 2 && f.since === '2026-12-16', JSON.stringify(f))
  check('...with the one stretch of failed reads: five quarter-hours between reads, less the limit', f.latest.some((g) => g.minutes === 5 * 15 - RECORD_GAP_S / 60 && g.to === iso(d2 + 14 * q)), JSON.stringify(f.latest))
  check('...and a chain with no run log says so, never zeros', st.robinhood.freshness_history === null && typeof st.robinhood.freshness_history_error === 'string', JSON.stringify([st.robinhood.freshness_history, st.robinhood.freshness_history_error]))
  const s = await (await get('/status')).text()
  check('/status: the freshness history and the accuracy section', s.includes('id="freshness"') && s.includes('id="accuracy"') && s.includes('Robinhood Chain: no run log yet.') && s.includes('Measuring since 15 December 2026') && s.includes('24 December 2026'))
  check('no "checker" and no script from elsewhere on either page', ![h, s].some((x) => /checker/i.test(x) || [...x.matchAll(/<script[^>]*src="([^"]+)"/g)].some((m) => /^(https?:)?\/\//.test(m[1]))))
  check('no "flagged elsewhere" claim: no source we read records one', ![h, s].some((x) => /elsewhere|others missed|nobody else/i.test(x)))
  const tl = await (await get(TOKEN_LIST_PATH)).json()
  check('/tokenlist.json is left as it was: its version is still the read time (major 1)', tl.version.major === 1 && tokenListProblems(tl).length === 0, JSON.stringify(tl.version))
  const il2 = await get(IMPOSTOR_LIST_PATH)
  const ilj = await il2.json()
  check(`/tokenlist-impostors.json: the look-alike of the last ${PUBLIC_WINDOW_DAYS} days only, tagged, passing the schema, to any origin`, il2.status === 200 && il2.headers.get('access-control-allow-origin') === '*' && ilj.tokens.length === 2 && ilj.tokens.every((t) => t.tags[0] === IMPOSTOR_TAG) && ilj.tokens.find((t) => t.address.toLowerCase() === SITE_IMP)?.decimals === 18 && impostorListProblems(ilj).length === 0, il2.status + ' ' + JSON.stringify(ilj).slice(0, 200))
  check('...its decimals from the chain: the hourly filler\'s file for one, the new case\'s own text_evidence for the other', ilj.tokens.find((t) => t.address.toLowerCase() === SITE_EV)?.decimals === 6, JSON.stringify(ilj.tokens.map((t) => [t.address.slice(0, 6), t.decimals])))
  check('...version 2.0.0 on its first content, never the deployer', ilj.version.major === 2 && ilj.version.minor === 0 && !JSON.stringify(ilj).includes(DEPLOYER.slice(2)))
  now += 5 * 60e3
  await app.refreshAll()
  const ilj2 = await (await get(IMPOSTOR_LIST_PATH)).json()
  check('...the same content later keeps the same version and timestamp, and /api/history shows that one version', JSON.stringify(ilj2.version) === JSON.stringify(ilj.version) && ilj2.timestamp === ilj.timestamp && (await (await get('/api/history')).json()).track_record.impostor_token_list.versions.length === 1)
  const llms = await (await get('/llms.txt')).text()
  check('llms.txt names the hub, the impostor list and where each part of the record is', llms.includes('/record)') && llms.includes(IMPOSTOR_LIST_PATH) && llms.includes('/history#track-record') && llms.includes('/status#freshness'))
  // The hub: no data of its own; each block's figure is its source's, read here from that source's own answer.
  const hub = await get(RECORD_PATH)
  const hh = await hub.text()
  const hist = await (await get('/api/history')).json()
  const stat = await (await get('/api/status')).json()
  const tl3 = await (await get(TOKEN_LIST_PATH)).json()
  const il3 = await (await get(IMPOSTOR_LIST_PATH)).json()
  const opened = Object.values(hist.chains).reduce((t, c) => t + c.cases.record.opened, 0)
  const errors = Object.values(hist.chains).reduce((t, c) => t + c.cases.record.closed_listed, 0)
  check('/record: a page with the five blocks, each linking its source', hub.status === 200 && ['history#track-record', 'status#freshness', 'status#accuracy', 'tokenlist.json', IMPOSTOR_LIST_PATH.slice(1), 'anchors/'].every((h) => hh.includes(`href="${h}"`)))
  check('...and once the list answers, it links it, and still nothing that does not answer 200', hh.includes(`href="${IMPOSTOR_LIST_PATH.slice(1)}"`) && !hh.includes('filling') && (await deadLinks(hh, RECORD_PATH)).length === 0, JSON.stringify(await deadLinks(hh, RECORD_PATH)))
  check('...its look-alike line is /api/history\'s counts', hh.includes(`${opened} look-alike cases opened by our hourly run`) && hh.includes(`${errors} of them later named by an issuer`), String(opened) + '/' + String(errors))
  const fb = stat.base.freshness_history
  check('...its freshness line is /api/status\'s freshness_history', hh.includes(`the recorder ran on ${fb.days_recorded} of ${fb.days_in_span} days since ${fb.since}`) && hh.includes(`${fb.stale_stretches} time`))
  check('...its lists line is the lists\' own count and version', hh.includes(`${tl3.tokens.length} issuer tokens`) && hh.includes(`version ${tl3.version.major}.${tl3.version.minor}.${tl3.version.patch}`) && hh.includes(`${il3.tokens.length} look-alikes of the last 14 days`) && hh.includes(`version ${il3.version.major}.${il3.version.minor}.${il3.version.patch}`))
  check('...its anchors line is the anchor directory\'s manifests', hh.includes(`1 daily manifests anchored`) && hh.includes(`the newest for ${caseDay}`))
  check('...accuracy: measuring, with the date of the first result', hh.includes('Measuring since 15 December 2026') && hh.includes('after 24 December 2026'))
  check('...no wallet, no "checker", no script from elsewhere', !hh.includes(DEPLOYER.slice(2)) && !hh.includes(BUYER.slice(2)) && !/checker/i.test(hh) && [...hh.matchAll(/<script[^>]*src="([^"]+)"/g)].every((m) => !/^(https?:)?\/\//.test(m[1])))
  const smi = await (await get('/sitemap.xml')).text()
  const sm = smi.includes('<sitemapindex') ? (await Promise.all([...smi.matchAll(/<loc>[^<]*?(\/sitemap-\d+\.xml)<\/loc>/g)].map(async (m) => (await get(m[1])).text()))).join('') : smi
  check('the sitemap lists /record, with the build day', LIVE_PAGES.includes(RECORD_PATH) && sm.includes('/record</loc>'))
} finally {
  await app.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}
check('the footer links the hub under Trust', FOOT_COLUMNS.find((c) => c.label === 'Trust').links.some((l) => l.href === 'record' && l.label === 'Track record'))
check('no top-nav item for it', !/href="[^"]*record"/.test(siteBar({ current: null })))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
