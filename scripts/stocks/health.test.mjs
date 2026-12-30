// scripts/stocks/health.test.mjs: alerts reach the owner once, clear once, never leak the token and never throw; every
// health rule fires on its condition and clears without it; a change in a third party's format is seen.
//
// Run: node scripts/stocks/health.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { alert, REMIND_MS } from '../lib/alert.mjs'
import { evaluate, lastRun, THRESHOLDS, CO_LIST_START_GRACE_S, sitemapChecks, SITEMAP_UNDATED_MAX, nginxChecks, fileSha256, NGINX_RELEASE_FILE } from './health-check.mjs'
import { CO_LIST_RETRY_MS } from '../../evm/core/stocks/issuers.mjs'
import { digestKind } from './alert-digest.mjs'
import { shapeOf, mergeShapes, shapeChanges, OPTIONAL_PATHS } from '../../evm/core/stocks/shape.mjs'
import { recordShapes } from './stock-peg.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-health-'))

console.log('alerts')
{
  const sentTo = [], logs = []
  const env = { STP_ALERT_TELEGRAM_TOKEN: 'TOKEN-123', STP_ALERT_TELEGRAM_CHAT: '42', STP_ALERT_STATE: path.join(tmp, 'state.json') }
  const fetchImpl = async (url, init) => { sentTo.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: sentTo.length } }) } }
  let t = 1_000_000
  const o = { env, fetchImpl, now: () => t, log: (m) => logs.push(m) }
  check('an alert goes to the owner\'s chat through the bot', (await alert({ key: 'a', text: 'x broke' }, o)) === 'sent' && sentTo[0].body.chat_id === '42' && /^🟡 Proof of Stock: ALERT x broke$/.test(sentTo[0].body.text) && sentTo[0].url.includes('/botTOKEN-123/sendMessage'))
  t += 60e3
  check('...the same key within 6 hours is not sent again', (await alert({ key: 'a', text: 'x broke' }, o)) === 'suppressed' && sentTo.length === 1)
  t += REMIND_MS - 60e3
  check('...but after 6 hours it reminds, as STILL', (await alert({ key: 'a', text: 'x broke' }, o)) === 'sent' && sentTo.length === 2 && /^🟡 Proof of Stock: STILL \(since [^)]+ UTC\) x broke$/.test(sentTo[1].body.text))
  check('a cleared condition is said once', (await alert({ key: 'a', text: 'x works', ok: true }, o)) === 'sent' && /RESOLVED x works/.test(sentTo[2].body.text) && (await alert({ key: 'a', text: 'x works', ok: true }, o)) === 'none')
  check('...and a check that was never bad says nothing', (await alert({ key: 'b', text: 'fine', ok: true }, o)) === 'none' && sentTo.length === 3)
  // A problem made of parts (27.12): a part not told before under the open alert is told at once.
  {
    const said = [], g = { ...o, fetchImpl: async (_u, init) => { said.push(JSON.parse(init.body).text); return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) } } }
    const tell = (parts, ok = false) => { t += 60e3; return alert({ key: 'g', text: parts.join('+') || 'none', ok, parts }, g) }
    const kept = () => JSON.parse(fs.readFileSync(env.STP_ALERT_STATE, 'utf8')).g
    await tell(['p'])
    const start = kept().since
    check('a problem that grows is said again at once, once for each part', (await tell(['q', 'p'])) === 'sent' && (await tell(['q', 'p'])) === 'suppressed' && said.length === 2 && /ALERT q\+p$/.test(said[1]), said.join(' | '))
    check('...a part that is gone says nothing, nor one that is back', (await tell(['q'])) === 'suppressed' && (await tell(['q', 'p'])) === 'suppressed' && said.length === 2)
    const lost = await alert({ key: 'g', text: 'r', parts: ['r'] }, { ...g, fetchImpl: async () => { throw new Error('down') } })
    check('...a part whose message did not go out is told in the next run', lost === 'failed' && (await tell(['r'])) === 'sent' && said.length === 3)
    t += REMIND_MS
    check('...the reminder still says since when the first of them lasts', (await tell(['r'])) === 'sent' && /STILL/.test(said[3]) && kept().since === start && kept().parts.join() === 'p,q,r', JSON.stringify(kept()))
    check('...and no list of parts, whatever was handed over, is none', (await alert({ key: 'g0', text: 'x', parts: null }, g).catch(() => 'threw')) === 'sent' && (await alert({ key: 'g0', text: 'x', parts: 7 }, g)) === 'suppressed' && said.splice(4).length === 1)
    check('...and one RESOLVED ends it, after which a part is new again', (await tell([], true)) === 'sent' && (await tell([], true)) === 'none' && (await tell(['p'])) === 'sent' && said.length === 6 && /RESOLVED/.test(said[4]) && /ALERT p$/.test(said[5]), said.join(' | '))
  }
  const down = await alert({ key: 'c', text: 'y broke' }, { ...o, fetchImpl: async () => { throw new Error('ECONNRESET TOKEN-123') } })
  check('Telegram unreachable: no throw, written to the log, and the token never is', down === 'failed' && logs.some((l) => /y broke/.test(l)) && !logs.some((l) => l.includes('TOKEN-123')))
  check('no token or chat configured: the alert goes to the log only', (await alert({ key: 'd', text: 'z broke' }, { ...o, env: { STP_ALERT_STATE: env.STP_ALERT_STATE } })) === 'logged')
}

console.log('the health rules')
{
  const NOW = Date.parse('2026-11-12T12:00:00Z')
  const fresh = { registry_age_s: 60, registry_error: null, newest_reading_age_s: 300, impostors_age_s: 3600 }
  const run = { started_at: '2026-11-12T11:50:00Z', finished_at: '2026-11-12T11:55:00Z', tokens_considered: 100, pair_read_errors: 0, refused: {}, onchain: { error: null, read_errors: 0 }, registry: { error: null } }
  const bad = (checks) => checks.filter((c) => c.bad).map((c) => c.key).sort()
  const healthy = evaluate({ status: { base: fresh, robinhood: fresh }, runs: { base: run, robinhood: run }, now: NOW })
  check('a healthy site and recorder raise nothing', bad(healthy).length === 0, bad(healthy).join(','))
  // The list locks (docs/list-locks-tz.md).
  const locked = (fc, held, conflicts) => evaluate({ status: { base: { ...fresh, factory_check: fc, held, held_conflicts: conflicts }, robinhood: fresh }, runs: {}, now: NOW })
  check('the factory check working and nothing held: quiet', bad(locked({ state: 'ok' }, [], 0)).length === 0)
  check('a record the chain contradicts: list-conflict, naming it', (() => { const c = locked({ state: 'ok' }, [{ address: '0x' + 'ab'.repeat(20), reason: 'factory_conflict' }], 1); return bad(c).join() === 'list-conflict:base' && c.find((x) => x.key === 'list-conflict:base').text.includes('0x' + 'ab'.repeat(20)) })())
  check('a listing only awaiting its creation: quiet', bad(locked({ state: 'ok' }, [{ address: '0x' + 'ab'.repeat(20), reason: 'awaiting_factory_confirmation' }], 0)).length === 0)
  check('a record awaiting its creation for over two hours: list-awaiting (a stuck mirror or second RPC)', (() => { const c = evaluate({ status: { base: { ...fresh, factory_check: { state: 'ok' }, held: [], held_conflicts: 0, held_awaiting_since: new Date(NOW - 3 * 3600e3).toISOString() }, robinhood: fresh }, runs: {}, now: NOW }); return bad(c).join() === 'list-awaiting:base' })())
  check('...under two hours: quiet', bad(evaluate({ status: { base: { ...fresh, factory_check: { state: 'ok' }, held: [], held_conflicts: 0, held_awaiting_since: new Date(NOW - 3600e3).toISOString() }, robinhood: fresh }, runs: {}, now: NOW })).length === 0)
  check('no factory check to lean on: factory-check, since every record is then held', bad(locked({ state: 'unavailable', last_error: 'rpc down' }, [], 0)).join() === 'factory-check:base')
  // The code reader's day on the host's node (node budget, 14.12): /api/status code_reader.host_calls, per chain.
  const coded = (base) => evaluate({ status: { base: { ...fresh, code_reader: base }, robinhood: fresh }, runs: {}, now: NOW })
  const day = { day: '2026-11-12', host_calls_by_method: { eth_getStorageAt: 3, eth_blockNumber: 1 }, free_calls: 9, free_calls_by_method: {} }
  check('the code reader within its budget on the host\'s node: quiet, and the check clears', (() => { const c = coded({ ...day, host_calls: THRESHOLDS.code_reader_host_calls_day }); return bad(c).length === 0 && c.some((x) => x.key === 'code-reader-budget:base' && !x.bad) })())
  check('...over its budget: code-reader-budget, naming the day and the methods', (() => { const c = coded({ ...day, host_calls: THRESHOLDS.code_reader_host_calls_day + 1 }); const a = c.find((x) => x.key === 'code-reader-budget:base'); return bad(c).join() === 'code-reader-budget:base' && /2026-11-12/.test(a.text) && /eth_getStorageAt 3/.test(a.text) })())
  check('...a site without the field, or the reader off: no check at all', !evaluate({ status: { base: { ...fresh, code_reader: null }, robinhood: fresh }, runs: {}, now: NOW }).some((x) => x.key.startsWith('code-reader')) && !evaluate({ status: { base: { ...fresh }, robinhood: fresh }, runs: {}, now: NOW }).some((x) => x.key.startsWith('code-reader')) && !('code_reader' in fresh))
  // The wallet scan (delta audit of #595): a scan's cost against the scans' budget, and tokens that do not answer.
  const scanned = (ws) => evaluate({ status: { base: { ...fresh, wallet_scan: ws }, robinhood: fresh }, runs: {}, now: NOW })
  const ws0 = { targets: 700, calls_per_scan: 10, budget_per_min: 600, client_share: 150, unread_tokens: [] }
  check('a wallet scan within its share of the node budget, every token answering: quiet, and both checks clear', (() => { const c = scanned(ws0); return bad(c).length === 0 && c.some((x) => x.key === 'scan-cost:base' && !x.bad) && c.some((x) => x.key === 'scan-unread:base' && !x.bad) })())
  check('...one scan past a quarter of the budget: scan-cost, naming the cost and the knob', (() => { const c = scanned({ ...ws0, targets: 15000, calls_per_scan: 153 }); const a = c.find((x) => x.key === 'scan-cost:base'); return bad(c).join() === 'scan-cost:base' && /153 node calls/.test(a.text) && /STP_SCAN_NODE_CALLS_PER_MIN/.test(a.text) })())
  check('...past an eighth, below a client\'s quarter: scan-cost already, before any caller sees busy', bad(scanned({ ...ws0, targets: 7800, calls_per_scan: 80 })).join() === 'scan-cost:base')
  const tok = '0x' + 'ab'.repeat(20)
  check('...a token not answering balanceOf for over an hour: scan-unread, naming the contract', (() => { const c = scanned({ ...ws0, unread_tokens: [{ address: tok, since: new Date(NOW - 2 * 3600e3).toISOString(), misses_last_full_hour: 9 }] }); const a = c.find((x) => x.key === 'scan-unread:base'); return bad(c).join() === 'scan-unread:base' && a.text.includes(tok + ' 9 misses in the last whole hour since 10:00 UTC') })())
  // What the server sends for a first miss at 11:50, read at 12:00: since 11:00, a whole hour back, one miss.
  check('...for under an hour: quiet (a node\'s bad minute), though since, the hour of the miss, is an hour back', bad(scanned({ ...ws0, unread_tokens: [{ address: tok, since: new Date(NOW - 3600e3).toISOString(), misses_last_full_hour: 1 }] })).length === 0)
  check('...the server\'s own failing_an_hour decides: true alerts with since only an hour back, false is quiet with since long back', bad(scanned({ ...ws0, unread_tokens: [{ address: tok, since: new Date(NOW - 3600e3).toISOString(), misses_last_full_hour: 0, failing_an_hour: true }] })).join() === 'scan-unread:base' && bad(scanned({ ...ws0, unread_tokens: [{ address: tok, since: new Date(NOW - 5 * 3600e3).toISOString(), misses_last_full_hour: 0, failing_an_hour: false }] })).length === 0)
  check('...a site without the field: no scan check at all', !evaluate({ status: { base: fresh, robinhood: fresh }, runs: {}, now: NOW }).some((x) => x.key.startsWith('scan-')))
  check('the site not answering is an alert', bad(evaluate({ status: null, siteError: 'ECONNREFUSED', runs: {}, now: NOW })).includes('site:down'))
  const old = evaluate({ status: { base: { ...fresh, registry_age_s: THRESHOLDS.registry_age_s + 1 }, robinhood: fresh }, runs: {}, now: NOW })
  check('an issuer list older than 15 minutes is an alert that says the site answers "unavailable", never "not listed"', bad(old).join() === 'registry:base' && /never "not listed"/.test(old.find((c) => c.key === 'registry:base').text))
  check('a list read error is an alert too', bad(evaluate({ status: { base: { ...fresh, registry_error: 'the issuer registry could not be read' }, robinhood: fresh }, runs: {}, now: NOW })).join() === 'registry:base')
  // Another issuer's list on the chain (post-deploy audit, 08.12): while it is not fresh the denylist is 503 for both chains.
  const co = (l) => evaluate({ status: { base: fresh, robinhood: { ...fresh, co_lists: l } }, runs: {}, now: NOW })
  const coStale = co([{ issuer: 'ondo', registry_age_s: 4000, fresh: false, last_read_failed: true }])
  check('an Ondo list not read lately is an alert that says the denylist is 503', bad(coStale).join() === 'co-list:robinhood:ondo' && /denylist\.json is 503/.test(coStale.find((c) => c.key === 'co-list:robinhood:ondo').text) && /its last read failed/.test(coStale.find((c) => c.key === 'co-list:robinhood:ondo').text))
  check('...never read since the site started: an alert too', bad(co([{ issuer: 'ondo', registry_age_s: null, fresh: false, last_read_failed: false }])).join() === 'co-list:robinhood:ondo')
  // The grace after a start (09.12: every deploy left Dinari unread for its first two-minute read, and the alert fired).
  {
    const g = (l) => co([{ issuer: 'ondo', fresh: false, last_read_failed: false, ...l }])
    check('a list never read, the site up for less than the grace: no entry at all, neither alert nor clear', g({ registry_age_s: null, uptime_s: 120 }).every((c) => !c.key.startsWith('co-list:')))
    check('...the site up past the grace, still never read: the alert', bad(g({ registry_age_s: null, uptime_s: CO_LIST_START_GRACE_S })).join() === 'co-list:robinhood:ondo')
    check('...the grace is longer than one read cycle (a read, then a retry 15 min later)', CO_LIST_START_GRACE_S * 1000 > CO_LIST_RETRY_MS)
    check('...a list read once and gone stale is told inside the grace too: only a list never read waits', bad(g({ registry_age_s: 4000, uptime_s: 60 })).join() === 'co-list:robinhood:ondo')
    check('...a site with no uptime_s (an older release): the alert as before', bad(g({ registry_age_s: null })).join() === 'co-list:robinhood:ondo')
    check('...an uptime_s that is not a number does not open the grace', bad(g({ registry_age_s: null, uptime_s: '60' })).join() === 'co-list:robinhood:ondo' && bad(g({ registry_age_s: null, uptime_s: -5 })).join() === 'co-list:robinhood:ondo')
  }
  check('...fresh: the check is there and clears', (() => { const c = co([{ issuer: 'ondo', registry_age_s: 60, fresh: true, last_read_failed: false }]); return bad(c).length === 0 && c.some((x) => x.key === 'co-list:robinhood:ondo') })())
  // The look-alike list is rebuilt every hour (06.12): two missed runs are an alert, a list from the run before is not.
  const imp = (s) => bad(evaluate({ status: { base: fresh, robinhood: { ...fresh, impostors_age_s: s } }, runs: {}, now: NOW })).join()
  check('a look-alike list from the run before the last (about 2 h) is quiet; one over 3 h old is an alert', imp(2 * 3600 + 15 * 60) === '' && imp(3 * 3600 + 60) === 'impostors:robinhood', imp(3 * 3600 + 60))
  // Who bought the fake (overnight audit, 09.12): runs that reach the nodes but move no cursor on are an alert past six
  // hours; a site of a release before the field says nothing.
  const buy = (s) => evaluate({ status: { base: fresh, robinhood: { ...fresh, impostor_buyers_age_s: s } }, runs: {}, now: NOW })
  check('who bought the fake moved on within six hours: quiet; past them, or never: an alert', bad(buy(5 * 3600)).join() === '' && bad(buy(THRESHOLDS.impostor_buyers_age_s + 60)).join() === 'impostor-buyers:robinhood' && bad(buy(null)).join() === 'impostor-buyers:robinhood', bad(buy(7 * 3600)).join())
  check('...the alert says the counts are frozen and where to look', /Robinhood[^:]*: who bought the look-alikes has not moved on for 7 h \(it reads every hour\)\. The counts on \/impostors are frozen; see the stp-impostors journal\./.test(buy(7 * 3600).find((c) => c.key === 'impostor-buyers:robinhood')?.text || ''))
  const led = (b) => evaluate({ status: { base: fresh, robinhood: { ...fresh, impostor_buyers_age_s: 60, impostor_buyers_ledger_bytes: b } }, runs: {}, now: NOW })
  check('the private purchase ledger past 1 GiB: an alert to look at the disk and the backup; under it, or unknown, quiet', bad(led(THRESHOLDS.impostor_buyers_ledger_bytes + 1)).join() === 'impostor-buyers-ledger:robinhood' && bad(led(5e8)).join() === '' && bad(led(null)).join() === '' && /kept whole: check the host's disk and that the backup still takes it/.test(led(2 * 1024 ** 3).find((c) => c.key === 'impostor-buyers-ledger:robinhood').text))
  check('...a site without the field: no such check at all', !evaluate({ status: { base: fresh, robinhood: fresh }, runs: {}, now: NOW }).some((c) => c.key.startsWith('impostor-buyers:')))
  check('stale readings and an old look-alike list are alerts', bad(evaluate({ status: { base: { ...fresh, newest_reading_age_s: 4000 }, robinhood: { ...fresh, impostors_age_s: 9 * 3600 } }, runs: {}, now: NOW })).join() === 'impostors:robinhood,readings:base')
  const rk = (r) => bad(evaluate({ status: { base: fresh, robinhood: fresh }, runs: { base: { ...run, ...r } }, now: NOW }))
  check('DexScreener failing for over 20% of a run (a 429 week) is an alert', rk({ pair_read_errors: 21 }).join() === 'dexscreener:base' && rk({ pair_read_errors: 20 }).length === 0)
  check('the chain unreadable is an alert', rk({ onchain: { error: 'rpc: no block', read_errors: 0 } }).join() === 'rpc:base' && rk({ onchain: { error: null, read_errors: 30 } }).join() === 'rpc:base')
  check('sources disagreeing on over 10% of tokens is an alert', rk({ refused: { sources_disagree: 11 } }).join() === 'disagree:base')
  {
    const lone = evaluate({ status: { base: fresh, robinhood: fresh }, runs: { robinhood: { ...run, refused: { pools_disagree: 1 }, lone_pools: [{ symbol: 'GOOGL', pool: '0x' + '2e'.repeat(20), dex_id: 'metric' }] } }, now: NOW })
    const c = lone.find((x) => x.key === 'lone-pool:robinhood')
    check("one deepest pool apart from its token's other pools is an alert that names the token, the dex and the pool", bad(lone).join() === 'lone-pool:robinhood' && /GOOGL \(metric 0x2e2e/.test(c.text), c && c.text)
    check('...told in the daily message, not at once: a task, not an outage', digestKind(c.key) === 'state')
    check('no lone pool is quiet, and a run row without the field (an older release) says nothing', rk({ refused: { pools_disagree: 0 } }).length === 0 && rk({ refused: {} }).length === 0)
    check('a count without names still alerts', rk({ refused: { pools_disagree: 2 } }).join() === 'lone-pool:base')
  }
  check('a recorder that has not run for 30 minutes, or could not read its list, is an alert', rk({ finished_at: '2026-11-12T11:20:00Z' }).join() === 'run:base' && rk({ registry: { error: 'coinbase answered 503' } }).join() === 'run:base')
  const shaped = evaluate({ status: { base: fresh, robinhood: fresh }, runs: { base: { ...run, shape_changes: { 'coinbase:tokenized-stocks': ['new field tokens[].nav_source (string)'] } } }, now: NOW })
  check('a change in a source\'s format is an alert that names the change', bad(shaped).length === 1 && /new field tokens\[\]\.nav_source/.test(shaped.find((c) => c.bad).text))
  // lastRun reads the newest row of today's file, skipping a torn last line.
  const root = path.join(tmp, 'root'), d = path.join(root, 'stock-peg'); fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, 'stock-peg-runs-2026-11-12.jsonl'), JSON.stringify({ n: 1 }) + '\n' + JSON.stringify({ n: 2 }) + '\n{"torn')
  check('the last run row is today\'s newest whole line', lastRun(root, NOW)?.n === 2 && lastRun(path.join(tmp, 'none'), NOW) === null)
}

console.log('a change of format')
{
  const v1 = { tokens: [{ contract_address: '0x1', symbol: 'A', nav_price: '1.2' }, { contract_address: '0x2', symbol: 'B' }], next_page_token: '' }
  const s1 = shapeOf(v1)
  check('the shape lists every path with its types, and the size of the list', s1.paths['tokens[].contract_address'].join() === 'string' && s1.paths['tokens[].nav_price'].join() === 'string' && s1.sizes.tokens === 2)
  check('the same format again changes nothing', shapeChanges(s1, shapeOf(v1)).length === 0)
  const added = shapeChanges(s1, shapeOf({ ...v1, tokens: v1.tokens.map((t) => ({ ...t, venue: 'x' })) }))
  check('a new field is seen', added.length === 1 && /new field tokens\[\]\.venue \(string\)/.test(added[0]))
  check('a field that is gone is seen, and a type that changed', shapeChanges(s1, shapeOf({ tokens: [{ contract_address: '0x1', symbol: 1 }, { contract_address: '0x2', symbol: 'B' }], next_page_token: '' })).some((c) => /tokens\[\]\.nav_price is gone/.test(c)) && shapeChanges(s1, shapeOf({ tokens: [{ contract_address: '0x1', symbol: 1 }] })).some((c) => /tokens\[\]\.symbol is now number\|string, was string/.test(c) || /symbol is now/.test(c)))
  check('a list that shrank by more than 10% is seen', shapeChanges({ paths: {}, sizes: { tokens: 338 } }, { paths: {}, sizes: { tokens: 300 } }).some((c) => /shrank from 338 to 300/.test(c)))
  check('a run that read part of a source does not call missing fields gone', shapeChanges(s1, shapeOf({ tokens: [{ contract_address: '0x1' }] }), { complete: false }).every((c) => !/is gone/.test(c)))
  // A field a source puts on some records only (a paid boost on a DexScreener pair) is not a change when it comes or goes.
  const opt = OPTIONAL_PATHS['dexscreener:token-pairs']
  const plain = [{ priceUsd: '1', baseToken: { address: '0x1' } }], boosted = [{ priceUsd: '1', baseToken: { address: '0x1' }, boosts: { active: 30 } }]
  check('a boost that disappears from the answer is not a format change', shapeChanges(shapeOf(boosted), shapeOf(plain), { optional: opt }).length === 0)
  check('...nor is one that appears', shapeChanges(shapeOf(plain), shapeOf(boosted), { optional: opt }).length === 0)
  check('...but the same disappearance of a field that matters is still seen', shapeChanges(shapeOf(boosted), shapeOf([{ baseToken: { address: '0x1' } }]), { optional: opt }).some((c) => /field \$\[\]\.priceUsd is gone/.test(c)))
  check('...and without the allowance the alert of 16.11 is what comes back', shapeChanges(shapeOf(boosted), shapeOf(plain)).some((c) => /field \$\[\]\.boosts\.active is gone/.test(c)))
  check('a boost that changes type is still seen', shapeChanges(shapeOf(boosted), shapeOf([{ priceUsd: '1', baseToken: { address: '0x1' }, boosts: 'yes' }]), { optional: opt }).some((c) => /boosts is now string/.test(c)))
  // Coinbase drops the mint date from every token for one answer in the morning, then puts it back.
  const cbOpt = OPTIONAL_PATHS['coinbase:tokenized-stocks']
  const minted = { tokens: [{ contract_address: '0x1', symbol: 'A', first_mint_date: '2026-01-01T00:00:00Z' }], next_page_token: '' }
  const unminted = { tokens: [{ contract_address: '0x1', symbol: 'A' }], next_page_token: '' }
  check('Coinbase\'s mint date that disappears is not a format change', shapeChanges(shapeOf(minted), shapeOf(unminted), { optional: cbOpt }).length === 0)
  check('...nor is it when it comes back', shapeChanges(shapeOf(unminted), shapeOf(minted), { optional: cbOpt }).length === 0)
  check('...but a Coinbase field that matters is still seen gone', shapeChanges(shapeOf(minted), shapeOf({ tokens: [{ contract_address: '0x1', first_mint_date: '2026-01-01T00:00:00Z' }], next_page_token: '' }), { optional: cbOpt }).some((c) => /field tokens\[\]\.symbol is gone/.test(c)))
  check('...and a mint date that changes type is still seen', shapeChanges(shapeOf(minted), shapeOf({ tokens: [{ contract_address: '0x1', symbol: 'A', first_mint_date: 1 }], next_page_token: '' }), { optional: cbOpt }).some((c) => /first_mint_date is now number/.test(c)))
  // Robinhood carries the effective time of a pending multiplier only while one is pending.
  const rhOpt = OPTIONAL_PATHS['robinhood:assets']
  const pending = { assets: [{ symbol: 'A', pendingMultiplier: '2', pendingMultiplierEffectiveTime: '2026-12-10T13:30:00Z' }] }
  const settled = { assets: [{ symbol: 'A', pendingMultiplier: '1' }] }
  check("Robinhood's pending-multiplier time that comes and goes is not a format change", shapeChanges(shapeOf(settled), shapeOf(pending), { optional: rhOpt }).length === 0 && shapeChanges(shapeOf(pending), shapeOf(settled), { optional: rhOpt }).length === 0)
  check('...but it is still seen when it changes type', shapeChanges(shapeOf(pending), shapeOf({ assets: [{ symbol: 'A', pendingMultiplier: '2', pendingMultiplierEffectiveTime: 1765373400 }] }), { optional: rhOpt }).some((c) => /pendingMultiplierEffectiveTime is now number/.test(c)))
  check('shapes of pages merge into one', mergeShapes([shapeOf({ a: [1] }), shapeOf({ a: ['x'] })]).paths['a[]'].join() === 'number,string')
  // The recorder keeps the last shape and returns only what changed.
  const out = path.join(tmp, 'peg'); fs.mkdirSync(out)
  check('the first run keeps a baseline and reports nothing', JSON.stringify(recordShapes(out, { 'coinbase:tokenized-stocks': [s1] })) === '{}')
  const ch = recordShapes(out, { 'coinbase:tokenized-stocks': [shapeOf({ ...v1, tokens: v1.tokens.map((t) => ({ ...t, venue: 'x' })) })] })
  check('...the next run reports the change, and keeps the new shape', ch['coinbase:tokenized-stocks']?.length === 1 && JSON.stringify(recordShapes(out, { 'coinbase:tokenized-stocks': [shapeOf({ ...v1, tokens: v1.tokens.map((t) => ({ ...t, venue: 'x' })) })] })) === '{}')
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log('a recorder close to its deadline')
{
  const { slowRuns, lastRuns } = await import('./health-check.mjs')
  const said = []
  const put = (key, bad, text) => said.push({ key, bad, text })
  const r = (d) => ({ duration_s: d, budget_s: 460 })
  slowRuns(put, 'Robinhood Chain', 'slow:robinhood', r(400), r(380))
  check('two runs at 80% or more of their budget: a warning, before anything is missing', said.length === 1 && said[0].bad === true && /87% of its time budget \(400 of 460 s\) two runs in a row/.test(said[0].text), JSON.stringify(said))
  said.length = 0; slowRuns(put, 'Robinhood Chain', 'slow:robinhood', r(400), r(300))
  check('...one slow run alone says nothing', said.length === 0)
  said.length = 0; slowRuns(put, 'Robinhood Chain', 'slow:robinhood', r(340), r(330))
  check('...between 70% and 80% says nothing either, so it neither pages nor resolves early', said.length === 0)
  said.length = 0; slowRuns(put, 'Robinhood Chain', 'slow:robinhood', r(120), r(130))
  check('...both under 70%: resolved', said.length === 1 && said[0].bad === false)
  said.length = 0; slowRuns(put, 'x', 'k', { duration_s: 10 }, r(400)); slowRuns(put, 'x', 'k', r(400), null)
  check('...a run row without duration or budget (older rows), or no earlier run: nothing', said.length === 0)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-runs-'))
  fs.mkdirSync(path.join(dir, 'stock-peg'))
  fs.writeFileSync(path.join(dir, 'stock-peg', 'stock-peg-runs-2026-11-12.jsonl'), JSON.stringify({ n: 1 }) + '\n' + JSON.stringify({ n: 2 }) + '\n')
  fs.writeFileSync(path.join(dir, 'stock-peg', 'stock-peg-runs-2026-11-11.jsonl'), JSON.stringify({ n: 0 }) + '\n')
  const two = lastRuns(dir, Date.parse('2026-11-12T12:00:00Z'), 2), three = lastRuns(dir, Date.parse('2026-11-12T12:00:00Z'), 3)
  check('lastRuns: newest first, reaching into yesterday when today has too few', two.map((x) => x.n).join() === '2,1' && three.map((x) => x.n).join() === '2,1,0')
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the chain mirror of the issuer list')
{
  const { mirrorChecks } = await import('./health-check.mjs')
  const now = Date.parse('2026-11-12T22:00:00Z')
  const said = []
  const put = (key, bad, text) => said.push({ key, bad, text })
  mirrorChecks(put, 'Robinhood Chain', 'robinhood', { updated_at: '2026-11-12T21:50:00Z', comparison: { on_list_not_created: ['0xdd'], created_not_on_list: ['0xcc'] } }, now)
  check('a listed token the factory never created: an alert naming it; a fresh mirror is fine', said.find((x) => x.key === 'mirror-list:robinhood')?.bad === true && /0xdd/.test(said.find((x) => x.key === 'mirror-list:robinhood').text) && said.find((x) => x.key === 'mirror-stale:robinhood')?.bad === false)
  said.length = 0
  mirrorChecks(put, 'Base', 'base', { updated_at: '2026-11-12T21:50:00Z', comparison: { on_list_not_created: [], created_not_on_list: ['0xcc', '0xee'] } }, now)
  check('...tokens the factory made that the list leaves out never alert', said.every((x) => x.bad === false))
  said.length = 0
  mirrorChecks(put, 'Base', 'base', { updated_at: '2026-11-12T19:00:00Z' }, now)
  check('...a mirror not updated for 2 hours says so, and one still backfilling compares nothing', said.filter((x) => x.bad).map((x) => x.key).join() === 'mirror-stale:base' && !said.some((x) => x.key.startsWith('mirror-list')))
  said.length = 0
  mirrorChecks(put, 'Base', 'base', undefined, now)
  check('...and a chain without a mirror says nothing', said.length === 0)
  // 19.12: Coinbase listed ten tokens before the block that created them was finalized; one run said "never created".
  const { LISTING_GRACE_MS } = await import('./health-check.mjs')
  const at = (ms) => new Date(now - ms).toISOString()
  const ml = (awaiting, odd) => { said.length = 0; mirrorChecks(put, 'Base', 'base', { updated_at: '2026-11-12T21:50:00Z', awaiting, comparison: { on_list_not_created: odd, created_not_on_list: [] } }, now); return said.find((x) => x.key === 'mirror-list:base') }
  const fresh = ml({ '0xaa': { since: at(15 * 60e3), looked_at: null, result: null } }, ['0xaa'])
  check('a new listing the mirror has not seen yet, inside the grace: no alert, and it never says "never created"', fresh.bad === false && /1 new listing\(s\) wait for a finalized block/.test(fresh.text) && !/never created/.test(fresh.text), fresh.text)
  const late = ml({ '0xaa': { since: at(LISTING_GRACE_MS + 60e3), looked_at: at(60e3), result: 'no_code' } }, ['0xaa'])
  check('...past the grace: the alert, naming it and what the lookup found', late.bad === true && /0xaa/.test(late.text) && /lookup: no_code/.test(late.text) && /not been seen created by its factory for over 60 min/.test(late.text) && !/never created/.test(late.text), late.text)
  const els = ml({ '0xaa': { since: at(40 * 60e3), looked_at: at(60e3), result: 'created_elsewhere' }, '0xbb': { since: at(10 * 60e3) } }, ['0xaa', '0xbb'])
  check('...code its factory did not create: the alert at once, inside the grace too', els.bad === true && /have code on chain that its factory did not create \(first 0xaa\)/.test(els.text), els.text)
  const none = ml({}, [])
  check('...and all seen: resolved', none.bad === false && /every token on the issuer list was seen created/.test(none.text))
}

console.log('the sitemap dating')
{
  const at = (undated, extra = {}) => sitemapChecks({ dating: { built: true, at: '2026-12-18T00:00:00Z', tickers: 120, undated, error: undated ? 'TypeError' : null, age_s: 60, ...extra } }).find((c) => c.key === 'stale:sitemap-dates')
  const read = (dating, siteUp = true) => sitemapChecks({ dating, siteUp }).find((c) => c.key === 'stale:sitemap-status')
  check('no build yet: the dating reads, and there is nothing to count', read({ built: false })?.bad === false && sitemapChecks({ dating: { built: false } }).length === 1)
  check('the site up but the dating not answering (or not JSON, or not 2xx): an alert, not silence', read(null)?.bad === true && /does not/.test(read(null).text), JSON.stringify(read(null)))
  check('...and an answer in another shape is the same alert', read({ built: true, undated: '4', tickers: 120 })?.bad === true && read({ nope: 1 })?.bad === true && !sitemapChecks({ dating: { built: true, undated: '4' } }).some((c) => c.key === 'stale:sitemap-dates'))
  check('the site down: no sitemap check at all (site:down tells it)', sitemapChecks({ dating: null, siteUp: false }).length === 0)
  check('a build that reads clears the read alert', read({ built: true, tickers: 120, undated: 0 })?.bad === false)
  check('a few undated pages are an odd ticker, not an alert', at(SITEMAP_UNDATED_MAX).bad === false && at(0).bad === false)
  const bad = at(SITEMAP_UNDATED_MAX + 1)
  check('more than a few: an alert with the count of all and the error\'s class', bad.bad === true && bad.text.includes(`${SITEMAP_UNDATED_MAX + 1} of 120 ticker pages`) && bad.text.includes('TypeError'), bad.text)
  check('every ticker undated is an alert', at(120).bad === true)
  check('an error class from the site is cut to a plain word', !/[<>]/.test(at(50, { error: '<b>' + 'x'.repeat(90) }).text))
  check('told in the daily message, not at once', digestKind('stale:sitemap-dates') === 'state' && digestKind('stale:sitemap-status') === 'state')
  const hsrc = fs.readFileSync(new URL('./health-check.mjs', import.meta.url), 'utf8')
  check('health-check passes the site state to the sitemap checks', /checks\.push\(\.\.\.sitemapChecks\(\{ siteUp: Boolean\(status\), dating \}\)\)/.test(hsrc))
}

console.log('the live nginx config against the release')
{
  const a = 'a'.repeat(64), b = 'b'.repeat(64)
  const same = nginxChecks({ live: a, release: a }), behind = nginxChecks({ live: a, release: b })
  check('the same sha256: the check clears', same.length === 1 && same[0].key === 'nginx:config' && !same[0].bad)
  check('...another: "nginx config behind the release", naming both files and how to install', behind[0].bad && /^nginx config behind the release/.test(behind[0].text) && behind[0].text.includes('/etc/nginx/sites-enabled/proofofstock.xyz') && behind[0].text.includes(NGINX_RELEASE_FILE) && /nginx -t/.test(behind[0].text))
  check('...a file that could not be read is no check: neither an alert nor a pass', (() => { try { return nginxChecks({ live: null, release: b }) === null && nginxChecks({ live: a, release: 'x' }) === null } catch (_) { return false } })())
  const rel = fileSha256(new URL('../../' + NGINX_RELEASE_FILE, import.meta.url))
  check('the release\'s own file is read as its sha256', /^[0-9a-f]{64}$/.test(rel))
  const src = fs.readFileSync(new URL('./health-check.mjs', import.meta.url), 'utf8')
  check('the run reads both files and only reads them', /fileSha256\(f\)/.test(src) && /path\.join\(RELEASE_ROOT, NGINX_RELEASE_FILE\)/.test(src) && !/writeFileSync\([^)]*(NGINX|nginx)/.test(src))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
