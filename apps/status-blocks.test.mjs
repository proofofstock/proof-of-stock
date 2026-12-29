// apps/status-blocks.test.mjs: the blocks /status gained on 09.12 (owner: "complete the status page"): the co-issuer
// lists, the B20 transfer rules, the node operators, the lists, feeds and the daily seal, the health heartbeat, and the
// one agent count. Each
// block shows a dash and why when its source cannot be read, never a stale number as fresh; an operator is shown by
// name only, never a URL or an address. Synthetic fixtures only.
//
// Run: node apps/status-blocks.test.mjs
import { statusPage, statusOf, judge, LIMITS, SCHEDULE_S, HEALTH_SILENT_S, coListLimits } from './stocks-status.mjs'
import { PUBLIC_WINDOW_DAYS } from './stocks-impostors-public.mjs'
import { SILENT_AFTER_S } from '../scripts/watchdog/watchdog.mjs'
import { trustStripOf } from './stocks-trust-strip.mjs'
import { createCoLists, publicReadError } from './stocks-co-issuers.mjs'
import { operatorName } from '../scripts/stocks/rpc-operators.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const NOW = Date.parse('2026-12-09T12:00:00Z')
const TX = '0x' + 'ab'.repeat(32)
const assets = { css: 'a', docsCss: 'b' }
const base = (o = {}) => ({
  registry_records: 10, registry_age_s: 30, readings_tokens: 5, newest_reading_age_s: 400, impostors_listed: 3, impostors_age_s: 1800,
  lookalike_feed: { published: true, items: 3, in_window: 2, generated_at: '2026-12-09T11:30:00.000Z', age_s: 1800, reason: null },
  co_lists: [{ issuer: 'dinari', registry_age_s: 300, fresh: true, last_read_failed: false, from_disk: false, uptime_s: 900, count: 7, read_at: '2026-12-09T11:55:00.000Z', confirmed_by: 'publicnode.com', last_error: null, last_error_at: null }],
  factory_check: { state: 'ok', last_ok_at: '2026-12-09T11:58:00.000Z', last_error: null, rpc_sources: 2, operators: ['drpc.org', 'publicnode.com'] },
  b20: { reader: 'on', last_ok_at: '2026-12-09T11:58:00.000Z', last_ok_age_s: 120, last_error: null, heads: { at: '2026-12-09T11:58:00.000Z', age_s: 120, operators: [{ operator: 'drpc.org', role: 'pair', ok: true }, { operator: 'publicnode.com', role: 'pair', ok: true }, { operator: 'base.org', role: 'third', ok: true }] }, transfers: { open: 4, restricted: 1, paused: 0, unknown: 0 } },
  ...o,
})
const rh = (o = {}) => ({
  registry_records: 20, registry_age_s: 30, readings_tokens: 20, newest_reading_age_s: 400, impostors_listed: 2, impostors_age_s: 1800,
  lookalike_feed: { published: true, items: 2, in_window: 1, generated_at: '2026-12-09T11:30:00.000Z', age_s: 1800, reason: null },
  co_lists: [{ issuer: 'ondo', registry_age_s: 300, fresh: true, last_read_failed: false, from_disk: false, uptime_s: 900, count: 5, read_at: '2026-12-09T11:55:00.000Z', confirmed_by: null, last_error: null, last_error_at: null }],
  factory_check: { state: 'ok', last_ok_at: '2026-12-09T11:58:00.000Z', last_error: null, rpc_sources: 1, operators: ['robinhood.com'] },
  ...o,
})
const lists = [{ chain: 'base', issuer: 'coinbase', records: 10, error: null }, { chain: 'robinhood', issuer: 'robinhood', records: 20, error: null }, { chain: 'base', issuer: 'dinari', records: 7, error: null }, { chain: 'robinhood', issuer: 'ondo', records: 5, error: null }]
const anchor = { day: '2026-12-08', newest_day: '2026-12-09', base_tx: TX, base_status: 'confirmed', bitcoin: 'pending', bitcoin_block: null }
const agents = { count: 42, days_counted: 12, window_days: 30, last_day: '2026-12-09', since: '2026-11-28', at_least: false, definition: 'An agent is a program.' }
const page = (o = {}) => statusPage({ chains: { base: base(o.base), robinhood: rh(o.robinhood) }, lists: o.lists ?? lists, anchor: o.anchor === undefined ? anchor : o.anchor, agents: o.agents === undefined ? agents : o.agents, now: NOW, version: '0', assets, usage: o.usage ?? null, heartbeat: o.heartbeat === undefined ? { health_at: '2026-12-09T11:56:00Z', age_s: 240 } : o.heartbeat })
const rowOf = (html, part) => (html.split('<div class="st-row ').find((r) => r.includes(`<div class="st-part">${part}`)) || '')

console.log('an honest "up to date": late past one and a half times the schedule')
check('the impostor list, rebuilt every hour, is late at 95 min', judge(95 * 60, LIMITS.impostors) === 'late' && judge(75 * 60, LIMITS.impostors) === 'ok' && LIMITS.impostors[0] === SCHEDULE_S.impostors * 1.5)
check('...every part is on time up to 1.5 times its own schedule, and no longer', ['registry', 'readings', 'impostors', 'co_list', 'b20'].every((k) => LIMITS[k][0] === Math.round(SCHEDULE_S[k] * 1.5) && judge(LIMITS[k][0] + 1, LIMITS[k]) !== 'ok'))

console.log('co-issuer lists')
{
  const html = page()
  const d = rowOf(html, 'Dinari list (co-issuer)'), o = rowOf(html, 'Ondo list (co-issuer)')
  check('Dinari on Base: its count, its confirmer and when it was read', d.startsWith('ok') && d.includes('7 tokens listed, confirmed by publicnode.com') && d.includes('updated 5 min ago'))
  check("Ondo on Robinhood Chain: its count and the issuer's own file", o.startsWith('ok') && o.includes("5 tokens listed, the issuer&#39;s own file"))
  const stale = page({ base: { co_lists: [{ ...base().co_lists[0], fresh: false, last_read_failed: true, registry_age_s: 5000, last_error: 'dinari: no RPC gave a confirmed list (<node>: timeout)', last_error_at: '2026-12-09T11:50:00.000Z' }] } })
  const s = rowOf(stale, 'Dinari list (co-issuer)')
  check('a list past its freshness shows a dash and why, never its old count', s.startsWith('down') && s.includes('\u2014 last read too old to use') && !s.includes('7 tokens'))
  check('...and the last read failure is in its title, with the time', /title="Last read failed at 2026-12-09 11:50 UTC: dinari: no RPC gave a confirmed list/.test(s))
  const failedFresh = rowOf(page({ base: { co_lists: [{ ...base().co_lists[0], last_read_failed: true, last_error: 'x' }] } }), 'Dinari list (co-issuer)')
  check('a fresh list whose last read failed is late, not up to date', failedFresh.startsWith('late') && failedFresh.includes('last read failed'))
  // Each list on its own issuer's clock (10.12): Dinari renewed by a length check every 15 min, read in full on a change
  // or every 23 h; Ondo read every 15 min, fresh for an hour.
  check("Dinari's title says its check and its full read, Ondo's its own cadence", d.includes('Its length is checked every 15 min; it is read in full when the length changes, or every 23 h. Used only while checked within the last 1 h and read within the last 24 h.') && o.includes('re-read every 15 min; used only while read within the last 1 h'))
  const dAt = (o) => rowOf(page({ base: { co_lists: [{ ...base().co_lists[0], ...o }] } }), 'Dinari list (co-issuer)')
  check('Dinari read 20 hours ago, length-checked 10 min ago: up to date, judged by its check', coListLimits('dinari')[0] === 1350 && coListLimits('dinari')[1] === 3600 && dAt({ registry_age_s: 20 * 3600, length_checked_age_s: 600 }).startsWith('ok'))
  check('...its check 40 min old: running late', dAt({ registry_age_s: 3 * 3600, length_checked_age_s: 2400 }).startsWith('late'))
  const lcRow = dAt({ length_checked_at: '2026-12-09T11:58:00.000Z', length_checked_block: 4242, length_checked_age_s: 120 })
  check('...the row says when and at which block its length was last checked, apart from the read', lcRow.includes('length-checked at 2026-12-09 11:58 UTC, block 4242'))
  check('...a changed length not read yet says so, and is not updating', dAt({ fresh: false, length_changed: true }).startsWith('down') && dAt({ fresh: false, length_changed: true }).includes('its length changed, waiting for a full read'))
  check('...while Ondo keeps its own: up to date to 22.5 min, late to the hour', coListLimits('ondo')[0] === LIMITS.co_list[0] && coListLimits('ondo')[1] === LIMITS.co_list[1])
}

console.log('one sum: the issuer tokens of the front card')
{
  const card = trustStripOf({ lists, today: '2026-12-09' })[2]
  const r = rowOf(page(), 'Issuer tokens')
  check('/status shows the same number as the card, from the card\'s own function', card.n === 42 && r.includes(`${card.n} tokens`))
  check('...with each list in its title', /Coinbase on Base: 10 · Robinhood on Robinhood Chain: 20 · Dinari on Base: 7 · Ondo on Robinhood Chain: 5/.test(r))
  const off = rowOf(page({ lists: [...lists.slice(0, 3), { chain: 'robinhood', issuer: 'ondo', records: null, error: null }] }), 'Issuer tokens')
  check('one list not fresh: a dash and why, never a partial sum', off.startsWith('down') && off.includes('\u2014 list not read right now') && !/\d+ tokens</.test(off))
}

console.log('B20 transfer rules (Base)')
{
  const r = rowOf(page(), 'B20 transfer rules')
  check('tokens read and the split open / restricted / paused, with both operators', r.startsWith('ok') && r.includes('5 read: 4 open · 1 restricted · 0 paused; both RPC operators answer'))
  const one = rowOf(page({ base: { b20: { ...base().b20, heads: { ...base().b20.heads, operators: [{ operator: 'drpc.org', role: 'pair', ok: true }, { operator: 'publicnode.com', role: 'pair', ok: false }, { operator: 'base.org', role: 'third', ok: true }] } } } }), 'B20 transfer rules')
  check('one of the pair down: late, and says the third stands in', one.startsWith('late') && one.includes('one of the pair answers, a third stands in'))
  const off = rowOf(page({ base: { b20: { ...base().b20, reader: 'off', transfers: null } } }), 'B20 transfer rules')
  check('the reader off: a dash and why', off.startsWith('down') && off.includes('\u2014 the reader is off'))
  const old = rowOf(page({ base: { b20: { ...base().b20, last_ok_age_s: 4000 } } }), 'B20 transfer rules')
  check('a last good read over half an hour old is down, whatever its split', old.startsWith('down'))
}

console.log('Coinbase\'s announced dividends and splits: a row of its own, never the headline')
{
  const ca = (o = {}) => ({ fresh: true, read_age_s: 60, last_read_failed: false, announced: 3, terms_unread: 1, other_status: 2, uptime_s: 7200, ...o })
  const good = page({ base: { corporate_actions: ca() } }), row = (html) => rowOf(html.split('<h2>Base</h2>')[1], 'Dividends and splits')
  check('read: the count, the terms still unread and the ones in a status we do not know', row(good).startsWith('ok') && row(good).includes('3 announced') && row(good).includes('1 with terms not read yet') && row(good).includes('2 in a state we do not know'), row(good))
  check('...and everything is up to date', good.includes('<h1>All systems up to date</h1>'))
  const failed = page({ base: { corporate_actions: ca({ last_read_failed: true }) } })
  check('a failed read: the row is late, the page stays green and speaks of what a check reads', row(failed).startsWith('late') && row(failed).includes('last read failed') && failed.includes('class="st-hero ok"') && failed.includes('<h1>Everything a check reads is up to date</h1>'), row(failed))
  const fresh = page({ base: { corporate_actions: ca({ fresh: false, read_age_s: null, announced: null, terms_unread: null, other_status: null }) } })
  check('a site just started: not read yet, no number, the page still green', row(fresh).startsWith('down') && row(fresh).includes('not read yet') && fresh.includes('class="st-hero ok"'), row(fresh))
}

console.log('node operators, by name only')
{
  const html = page()
  const b = rowOf(html.split('<h2>Base</h2>')[1], 'Node operators'), r = rowOf(html.split('<h2>Robinhood Chain</h2>')[1], 'Node operators')
  check('Base: every operator that answered, once each', b.startsWith('ok') && b.includes('3 independent: drpc.org, publicnode.com, base.org') && b.includes('3 operators'))
  check('Robinhood Chain: one operator is said as one, in yellow', r.startsWith('late') && r.includes('1 independent: robinhood.com') && r.includes('1 operator<') && r.includes('updated 2 min ago'))
  check('...and one operator alone does not turn the headline late', statusOf({ base: base(), robinhood: rh() }).overall === 'ok')
  check('a URL, an IP or a key is never an operator name', operatorName('drpc.org') === 'drpc.org' && operatorName('10.0.0.7') === null && operatorName('https://lb.drpc.live/base/KEY') === null && operatorName('a/b.com') === null && operatorName(null) === null)
  check('no URL to a node is on the page', !/https?:\/\/[^"]*(drpc|publicnode|mainnet\.base\.org|robinhood\.com)/.test(html))
}

console.log('feeds')
{
  const d = rowOf(page(), '/denylist.json')
  check('/denylist.json given: the addresses the file holds, of every open flag, and the oldest list it carries', d.startsWith('ok') && d.includes(`3 addresses first seen in the last ${PUBLIC_WINDOW_DAYS} days, of 5 open flags, oldest list built 30 min ago`), d)
  check('...and its title says the free file is the window, not every flag', d.includes(`The free file names the look-alikes first seen in the last ${PUBLIC_WINDOW_DAYS} days. /verify answers any one address, at any age.`) && !d.includes('Every look-alike flagged now'), d)
  // Site audit, 24.12: /status named every open flag as the file's size. Synthetic counts.
  const split = rowOf(page({ base: { lookalike_feed: { published: true, items: 4000, in_window: 300, generated_at: '2026-12-09T11:30:00.000Z', age_s: 1800, reason: null } }, robinhood: { lookalike_feed: { published: true, items: 321, in_window: 21, generated_at: '2026-12-09T11:30:00.000Z', age_s: 1800, reason: null } } }), '/denylist.json')
  check('items 4321, in_window 321: both numbers, the file\'s first', split.includes(`321 addresses first seen in the last ${PUBLIC_WINDOW_DAYS} days, of 4321 open flags`), split)
  const noWindow = rowOf(page({ base: { lookalike_feed: { published: true, items: 4000, generated_at: '2026-12-09T11:30:00.000Z', age_s: 1800, reason: null } }, robinhood: { lookalike_feed: { published: true, items: 321, in_window: 21, generated_at: '2026-12-09T11:30:00.000Z', age_s: 1800, reason: null } } }), '/denylist.json')
  check('...without in_window on a chain, the total is never given as the file\'s size', !/\d+ addresses/.test(noWindow) && noWindow.includes(`the last ${PUBLIC_WINDOW_DAYS} days of 4321 open flags`), noWindow)
  // Open flags are the published kinds the file counts as listed (lookalike_feed.listed), not every item sent.
  const kinds = rowOf(page({ base: { lookalike_feed: { published: true, items: 40, listed: 30, in_window: 3, generated_at: '2026-12-09T11:30:00.000Z', age_s: 1800, reason: null } }, robinhood: { lookalike_feed: { published: true, items: 9, listed: 7, in_window: 2, generated_at: '2026-12-09T11:30:00.000Z', age_s: 1800, reason: null } } }), '/denylist.json')
  check('...the open flags are lookalike_feed.listed when sent, the file\'s own count of published kinds', kinds.includes(`5 addresses first seen in the last ${PUBLIC_WINDOW_DAYS} days, of 37 open flags`), kinds)
  const priced = rowOf(page({ base: { readings_priced: 3 } }).split('<h2>Base</h2>')[1], 'Price readings')
  check('Price readings: the usable gaps after the tracked count, from readings_priced', priced.includes('5 tokens tracked, every 15 min; 3 with a usable gap now'), priced)
  const unpriced = rowOf(page().split('<h2>Base</h2>')[1], 'Price readings')
  check('...and without readings_priced, the tracked count alone', unpriced.includes('5 tokens tracked, every 15 min') && !unpriced.includes('usable gap'), unpriced)
  const off = rowOf(page({ robinhood: { lookalike_feed: { published: false, items: null, generated_at: null, age_s: null, reason: 'the ondo list on robinhood has not been read lately, so no look-alike list is given' } } }), '/denylist.json')
  check('a chain not published: the denylist is said as 503, with why', off.startsWith('down') && off.includes('\u2014 503 now: Robinhood Chain: the ondo list'))
  const imp = rowOf(page({ robinhood: { lookalike_feed: { published: false, items: null, generated_at: null, age_s: null, reason: 'not checked' } } }).split('<h2>Robinhood Chain</h2>')[1], 'Impostor list')
  check('...and that chain\'s impostor list says it is not published, never its count', imp.startsWith('down') && imp.includes('\u2014 not published now: not checked') && !imp.includes('2 flagged'))
}

console.log('the daily seal')
{
  const r = rowOf(page(), 'Daily seal, 2026-12-08')
  check('the Base transaction linked and Bitcoin pending', r.includes(`href="https://basescan.org/tx/${TX}"`) && r.includes('Bitcoin: pending') && r.includes('Pending'))
  const ok = rowOf(page({ anchor: { ...anchor, bitcoin: 'confirmed', bitcoin_block: 927000 } }), 'Daily seal, 2026-12-08')
  check('Bitcoin confirmed, with its block', ok.startsWith('ok') && ok.includes('Bitcoin: confirmed in block 927000') && ok.includes('Confirmed'))
  const none = rowOf(page({ anchor: { error: 'no anchor directory on this server' } }), 'Daily seal')
  check('no anchor: a dash and why', none.startsWith('down') && none.includes('\u2014 no anchor directory on this server'))
  const old = rowOf(page({ anchor: { ...anchor, day: '2026-12-01' } }), 'Daily seal, 2026-12-01')
  check('a seal days old is not shown as current', old.startsWith('down'))
  check('a transaction that is not a hash is never linked', !page({ anchor: { ...anchor, base_tx: 'javascript:alert(1)' } }).includes('javascript:'))
}

console.log('the health heartbeat')
{
  const r = rowOf(page(), 'Health checks')
  check('the last health pass and the outside watch, no host named', r.startsWith('ok') && r.includes('last health pass 4 min ago · watched from another host every 5 min') && !/vps|\d+\.\d+\.\d+\.\d+/.test(r))
  const late = rowOf(page({ heartbeat: { health_at: 'x', age_s: 25 * 60 } }), 'Health checks')
  check('late past one and a half health passes', late.startsWith('late') && late.includes('Running late'))
  const old = rowOf(page({ heartbeat: { health_at: 'x', age_s: 36 * 60 } }), 'Health checks')
  check('past the watchdog\'s alert age: not updating', old.startsWith('down'))
  const none = rowOf(page({ heartbeat: { health_at: null, age_s: null } }), 'Health checks')
  check('no heartbeat: a dash and why', none.startsWith('down') && none.includes('\u2014 no finished health pass on record'))
  check('the page turns red at the same age the watchdog alerts', HEALTH_SILENT_S === SILENT_AFTER_S && LIMITS.health[1] === SILENT_AFTER_S && LIMITS.health[0] === Math.round(SCHEDULE_S.health * 1.5))
}

console.log('one agent definition')
{
  const u = { apps: 8, apps_returning: 3, apps_known: ['Cursor'], days: 7, days_with_data: 7, agent_days: 110, tool_calls: 500, api_requests: 900, api_checks: 50, api_client_days: 348, people_days: 20 }
  const html = page({ usage: u })
  const lead = html.indexOf('class="st-lead"'), more = html.indexOf('<details class="st-more"')
  // The home cut (owner, 24.12) took the front card's cell of those that ran a check: this block no longer points there.
  check('the block leads with the count of every program: AI, bots, N d, and points to its title for those that ran a check, not to the front page', lead > 0 && /<b>42<\/b><span>AI, bots, 12 d: programs that called our API or MCP, as <a href="api\/status\/agents">\/api\/status\/agents<\/a> gives it; the title says how many of them ran a check<\/span>/.test(html) && !/front page shows/.test(html))
  check('...with what it counts in its title: AI agents, catalogs and scanners, our own monitors left out', html.includes('title="Programs that called our API or MCP in the last 12 days: AI agents, catalogs and scanners, counted once per address and user agent; our own monitors left out."'))
  check('...and the other counts are a labelled breakdown under it, folded', more > lead && /<summary>Breakdown, last 7 days: what each count is<\/summary>/.test(html) && html.indexOf('agents that called an MCP tool (once a day)') > more && html.indexOf('programs that called the API (once a day)') > more)
  check('...which says why its numbers differ from the count above', /not the count above/.test(html))
  const none = page({ usage: u, agents: { count: null, reason: 'the agent store is not ready' } })
  check('no agent count: a dash and why, the breakdown still there', /<b>\u2014<\/b><span>AI, bots: not counted \(the agent store is not ready\)/.test(none) && none.includes('<details class="st-more"'))
}

console.log('the co-issuer status says who confirmed and why the last read failed, URLs removed')
{
  const box = { next: Object.assign([{ address: '0x' + '81'.repeat(20), symbol: 'A', name: 'A' }], {}) }
  Object.defineProperty(box.next, 'confirmed_by', { value: 'publicnode.com', enumerable: false })
  const clock = { t: NOW }
  const c = createCoLists({ chainIds: { base: 8453 }, fetchImpl: null, now: () => clock.t, readers: { dinari: async () => { const v = box.next; if (v instanceof Error) throw v; return v } } })
  await c.refresh()
  let s = c.status()[0]
  check('a confirmed read names its confirmer and its read time', s.confirmed_by === 'publicnode.com' && s.read_at === new Date(NOW).toISOString() && s.last_error === null)
  box.next = new Error('dinari: fetch failed for https://lb.drpc.live/base/SECRETKEY')
  clock.t += 16 * 60e3
  await c.refresh()
  s = c.status()[0]
  check('a failed read is said with its time, in public words: never its URL, key or path', s.last_read_failed && s.last_error === 'the read failed' && s.last_error_at === new Date(clock.t).toISOString())
  {
    // A failed change check is said in the same public words (outside audit, 10.12): its raw text may carry a path or
    // a system code, and a URL a redaction missed.
    const ck = { t: NOW }, ok = { next: true }
    const d = createCoLists({ chainIds: { base: 8453 }, fetchImpl: null, now: () => ck.t,
      readers: { dinari: async () => { const v = [{ address: '0x' + '82'.repeat(20), symbol: 'B', name: 'B' }]; v.block = 10; v.lengths = { dShares: 1, wrapped: 1 }; return v } },
      checkers: { dinari: async (f, o) => { if (ok.next) return { dShares: 1, wrapped: 1, block: 20, time: o.now() }; throw new Error('EACCES: open /var/lib/pos/secret-dir/check.json') } } })
    await d.refresh()
    ok.next = false; ck.t += 16 * 60e3
    await d.refresh()
    const e = d.status()[0]
    check('a failed change check is said in public words too: never its path or system code', e.last_read_failed === true && e.last_error === 'the read failed' && !/secret-dir|EACCES/.test(JSON.stringify(e)), JSON.stringify(e))
  }
  check('...a kind it knows is named', publicReadError('dinari: no RPC gave a confirmed list (x: HTTP 429)') === 'no node of another operator confirmed the list' && publicReadError('ondo: HTTP 503 from https://x/y') === 'the source answered HTTP 503' && publicReadError('ENOENT: open /secret/registry.json') === 'the read failed')
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
