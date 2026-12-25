// apps/stocks-agent-count.test.mjs: the 30-day count of AI agents (apps/stocks-agent-count.mjs): what counts, that
// we never count ourselves, what is kept, and what the front page and /api/status/agents say. Synthetic callers only,
// with documentation addresses; no number here is a real one.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { trustStripOf, trustStripHtml } from './stocks-trust-strip.mjs'
import { createAgentCount, addressKey, estimate, BUCKETS, AGENT_DEFINITION, CALLED_CHECK_DEFINITION, WINDOW_DAYS, KEYS_PER_DAY, UAS_PER_IP, COUNT_CACHE_MS, NOT_READY_CACHE_MS, SALT_RETRY_MS } from './stocks-agent-count.mjs'
import { createAnalytics, IGNORE_UA } from './stocks-analytics.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stp-agents-'))
const DAY = 86400e3
const T0 = Date.parse('2026-11-10T12:00:00Z')
const filesText = (dir) => fs.readdirSync(dir).filter((f) => /^agents-/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n')
const MCP = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })

console.log('what counts')
{
  let t = T0
  const dir = path.join(tmp, 'count')
  const logs = []
  const ac = createAgentCount({ dir, now: () => t, log: (m) => logs.push(m) })
  ac.add('203.0.113.1', 'agent-a/1'); ac.add('203.0.113.1', 'agent-a/1'); ac.add('203.0.113.2', 'agent-a/1'); ac.add('203.0.113.1', 'agent-b/1')
  let s = ac.status()
  check('distinct agents by address and user agent, each once a day', s.count === 3 && s.days_counted === 1 && s.since === '2026-11-10' && s.window_days === WINDOW_DAYS && s.at_least === false && s.as_of === new Date(T0).toISOString() && s.definition === AGENT_DEFINITION, JSON.stringify(s))
  t += DAY
  ac.add('203.0.113.1', 'agent-a/1'); ac.add('203.0.113.9', 'agent-c/1')
  t += COUNT_CACHE_MS
  s = ac.status()
  check('...the same agent on another day is still one; a new one adds one', s.count === 4 && s.days_counted === 2, JSON.stringify(s))
  const text = filesText(dir)
  const salt = fs.readFileSync(path.join(dir, 'agents.salt'), 'utf8').trim()
  check('what is kept is a 5-hex bucket per line, no address, no user agent and no longer hash', text.split('\n').filter(Boolean).every((l) => /^[0-9a-f]{5}$/.test(l)) && !/203\.0\.113|agent-/.test(text), text.slice(0, 120))
  check('...the key is made on the host and said nowhere: not in the count, the page, the files or the log', /^[0-9a-f]{64}$/.test(salt) && !JSON.stringify(s).includes(salt) && !trustStripHtml(trustStripOf({ agents: s, today: s.last_day })).includes(salt.slice(0, 16)) && !text.includes(salt.slice(0, 16)) && !logs.join('\n').includes(salt.slice(0, 16)))
  if (process.platform !== 'win32') check('...and only its owner can read it', (fs.statSync(path.join(dir, 'agents.salt')).mode & 0o077) === 0)
  const again = createAgentCount({ dir, now: () => t, log: () => {} })
  again.add('203.0.113.9', 'agent-c/1')
  check('a restart the same day neither counts an agent twice nor forgets one', again.status().count === 4)
  t += (WINDOW_DAYS - 1) * DAY
  const later = createAgentCount({ dir, now: () => t, log: () => {} })
  later.add('198.51.100.1', 'agent-z/1')
  const sl = later.status()
  check('a day falls out of the window after 30 days and its file is deleted', sl.count === 3 && sl.since === '2026-11-11' && !fs.existsSync(path.join(dir, 'agents-2026-11-10.txt')), JSON.stringify(sl))
  // A file older than the window that was left behind (a clock moved back, a copy put back by hand) is not counted.
  fs.writeFileSync(path.join(dir, 'agents-2026-10-01.txt'), 'abcde' + String.fromCharCode(10))
  const was = later.status().count
  t += COUNT_CACHE_MS // the same day: no new prune, only the window's own filter stands between the file and the count
  check('...a file older than the window that was left behind is not counted', was === 3 && later.status().count === 3, String(later.status().count))
}

console.log('never ourselves, everyone else')
{
  // The counter decides what is ours before the agent count is asked (apps/stocks-analytics.mjs ignored()).
  const dir = path.join(tmp, 'ours')
  const ac = createAgentCount({ dir: path.join(dir, 'agents'), now: () => T0, log: () => {} })
  const an = createAnalytics({ dir, now: () => T0, log: () => {}, ignore: '192.0.2.50', interfaces: () => ({ eth0: [{ address: '198.51.100.200' }] }), onAgent: (ip, ua) => ac.add(ip, ua) })
  const ours = ['proofofstock-canary/1', 'proofofstock-exam', 'proofofstock-health', 'proofofstock-invariants', 'proofofstock-tg-bot/1', 'proofofstock-agent-test-check']
  for (const ua of ours) { an.mcp('203.0.113.70', { 'user-agent': ua }, MCP, []); an.api('203.0.113.70', { 'user-agent': ua }, 'verify') }
  an.mcp('127.0.0.1', { 'user-agent': 'x/1' }, MCP, []); an.api('::1', { 'user-agent': 'x/1' }, 'find')
  an.mcp('198.51.100.200', { 'user-agent': 'x/1' }, MCP, []) // the host's own address
  an.mcp('192.0.2.50', { 'user-agent': 'x/1' }, MCP, []); an.api('192.0.2.50', { 'user-agent': 'x/1' }, 'verify') // the owner's, configured
  an.api('203.0.113.71', { 'user-agent': 'Mozilla/5.0 (X11) Chrome/131' }, 'verify') // a browser: our demo and agent-test pages
  check('our own programs, loopback, the host, the configured addresses and browsers are never counted', ac.status().count == null && !(fs.existsSync(path.join(dir, 'agents')) && fs.readdirSync(path.join(dir, 'agents')).some((f) => /^agents-/.test(f))), JSON.stringify(ac.status()))
  an.mcp('203.0.113.80', { 'user-agent': 'mcpbeat-health-probe/1' }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'registry-census' } } }), [])
  an.mcp('203.0.113.81', { 'user-agent': 'claude-code/2' }, MCP, [])
  an.api('203.0.113.82', { 'user-agent': 'proofofstock-guard/0.4' }, 'verify')
  an.api('203.0.113.83', { 'user-agent': 'python-httpx/0.27' }, 'find')
  const s = createAgentCount({ dir: path.join(dir, 'agents'), now: () => T0, log: () => {} }).status()
  check('...and everyone else is: a token-checking tool, an agent, our guard in someone\'s agent, a script on the API', s.count === 4, JSON.stringify(s))
}

console.log('when there is nothing honest to show')
{
  const off = createAgentCount({ dir: null }).status()
  const empty = createAgentCount({ dir: path.join(tmp, 'empty'), now: () => T0, log: () => {} }).status()
  const badDir = path.join(tmp, 'bad'); fs.mkdirSync(badDir); fs.writeFileSync(path.join(badDir, 'agents.salt'), 'not a key')
  const logs = []
  const bad = createAgentCount({ dir: badDir, now: () => T0, log: (m) => logs.push(m) })
  bad.add('203.0.113.1', 'a/1')
  const sb = bad.status()
  check('no counter, no day yet, or a store it cannot open: null with the reason, never a number', off.count === null && /off/.test(off.reason) && empty.count === null && /no day/.test(empty.reason) && sb.count === null && /could not be opened/.test(sb.reason) && logs.length === 1 && !logs[0].includes('not a key'), JSON.stringify([off, empty, sb]))
  // Since the home cut (owner, 24.12) the front card draws no agents cell; the tile it is read through, /status's, is a
  // dash with that reason, and /status shows it (apps/status-blocks.test.mjs).
  const agentsTile = (st) => trustStripOf({ agents: st, today: '2026-11-10' }).find((t) => t.key === 'agents')
  check('...and the tile /status reads shows no number, with that reason', agentsTile(empty).n === null && agentsTile(empty).reason === 'no day has been counted yet' && !trustStripHtml(trustStripOf({ agents: empty, today: '2026-11-10' })).includes('ts-agents'))
  check('...as does a status that is not a whole number', [{ count: 3.5 }, null, { count: '12' }].every((st) => agentsTile(st).n === null))
  // A new key makes the old keys unlinkable: they go with it instead of being counted again under the new one.
  const re = path.join(tmp, 'rekey')
  const r1 = createAgentCount({ dir: re, now: () => T0, log: () => {} }); r1.add('203.0.113.1', 'a/1')
  fs.rmSync(path.join(re, 'agents.salt'))
  const r2 = createAgentCount({ dir: re, now: () => T0, log: () => {} }); r2.add('203.0.113.1', 'a/1')
  check('a new key on the host deletes the keys made with the old one', r2.status().count === 1, JSON.stringify(r2.status()))
}

// From 09.12 the count was the second cell of the card in the hero, and from 23.12 that cell showed how many of them ran
// a check. The home cut (owner, 24.12) took the cell off the front page: the count and the programs that ran a check are /status's, read
// through the card's own function (trustStripOf), so the two can never differ.
console.log('the count on /status, off the front page')
{
  const st = { count: 1234, as_of: '2026-12-08T14:05:00.000Z', window_days: 30, days_counted: 30, since: '2026-11-09', last_day: '2026-12-08', at_least: false, definition: AGENT_DEFINITION, count_called_check: 77, called_check_days: 30, called_check_since: '2026-11-09', called_check_at_least: false }
  const tiles = trustStripOf({ agents: st, today: '2026-12-08' })
  const t = tiles.find((x) => x.key === 'agents')
  const full = trustStripHtml(tiles)
  check('the tile holds every program and, beside it, those that ran a check; the front card draws neither', t.n === 1234 && t.checked && t.checked.n === 77 && !/data-n="77"|data-n="1234"|ts-agents|AI &amp; bots/.test(full), full)
  let clock = T0
  const status = createAgentCount({ dir: path.join(tmp, 'status-shape'), now: () => clock, log: () => {} })
  status.add('203.0.113.1', 'a/1')
  clock = T0 + 3 * 86400e3
  const later = status.status()
  check('the status says its newest day with an agent, not today, so the card can tell a stale count', later.count === 1 && later.last_day === new Date(T0).toISOString().slice(0, 10) && later.days_counted === 4, JSON.stringify(later))
  const index = fs.readFileSync(new URL('./stocks-web/index.html', import.meta.url), 'utf8')
  check('the page has no agents line and no agents cell any more: /status is where the count is', !/agents-30d|ts-agents|AI &amp; bots/.test(index))
  const cap = path.join(tmp, 'cap')
  const c = createAgentCount({ dir: cap, now: () => T0, log: () => {} })
  for (let i = 0; i < 2 * KEYS_PER_DAY; i++) c.add(`10.0.${i >> 8 & 255}.${i & 255}`, `u${i >> 16}`)
  const sc = c.status()
  check('a day keeps at most KEYS_PER_DAY buckets, and the count then says "at least"', sc.count === estimate(KEYS_PER_DAY) && sc.at_least === true, JSON.stringify(sc))
}

console.log('one caller is one agent, whatever it rotates')
{
  let t = T0
  const ac = createAgentCount({ dir: path.join(tmp, 'rotate'), now: () => t, log: () => {} })
  for (let i = 0; i < 50; i++) ac.add('203.0.113.40', `rotating-ua/${i}`)
  let s = ac.status()
  check('one address brings at most UAS_PER_IP user agents a day, the rest fold into one key', s.count === UAS_PER_IP + 1, JSON.stringify(s))
  t += NOT_READY_CACHE_MS + COUNT_CACHE_MS
  for (let i = 0; i < 20; i++) ac.add(`2001:db8:1:2:${i.toString(16)}::1`, 'v6-agent/1')
  ac.add('2001:0db8:0001:0002:ffff:0:0:9', 'v6-agent/1'); ac.add('2001:db8:1:3::1', 'v6-agent/1'); ac.add('2001:db8:2::1', 'v6-agent/1')
  s = ac.status()
  check('...an IPv6 address counts by its /48', s.count === UAS_PER_IP + 1 + 2 && addressKey('::ffff:192.0.2.7') === '192.0.2.7' && addressKey('2001:db8::1') === '2001:db8:0::/48', JSON.stringify(s))
  // Pre-merge re-audit, 08.12: other spellings of one address are not a new agent each.
  check('...a zone id and a dotted IPv4 tail do not escape the /48', addressKey('2001:db8:1:2::1%eth0') === '2001:db8:1::/48' && addressKey('2001:db8:1:2::192.0.2.1') === '2001:db8:1::/48' && addressKey('2001:DB8:1:0:0:0:0:1') === '2001:db8:1::/48')
  check('...a mapped or NAT64 address is the IPv4 address it carries, in either spelling', addressKey('::ffff:c000:221') === '192.0.2.33' && addressKey('64:ff9b::192.0.2.33') === '192.0.2.33' && addressKey('64:ff9b::c000:221') === '192.0.2.33' && addressKey('0:0:0:0:0:ffff:192.0.2.33') === '192.0.2.33')
  check('...and two NAT64 callers stay two', addressKey('64:ff9b::198.51.100.1') !== addressKey('64:ff9b::198.51.100.2') && addressKey('2001:db8::999.1.1.1') === '2001:db8::999.1.1.1')
}

console.log('a store that breaks')
{
  let t = T0
  // A salt file left empty by a crash is made again, not taken as a broken store for good.
  const emptySalt = path.join(tmp, 'empty-salt'); fs.mkdirSync(emptySalt); fs.writeFileSync(path.join(emptySalt, 'agents.salt'), '')
  const e = createAgentCount({ dir: emptySalt, now: () => t, log: () => {} }); e.add('203.0.113.1', 'a/1')
  check('an empty salt file is made again', e.status().count === 1 && /^[0-9a-f]{64}$/.test(fs.readFileSync(path.join(emptySalt, 'agents.salt'), 'utf8').trim()))
  // A bad salt is tried again after SALT_RETRY_MS, and a not-ready answer is asked again after NOT_READY_CACHE_MS.
  const bad = path.join(tmp, 'retry'); fs.mkdirSync(bad); fs.writeFileSync(path.join(bad, 'agents.salt'), 'not a key')
  const r = createAgentCount({ dir: bad, now: () => t, log: () => {} })
  r.add('203.0.113.1', 'a/1')
  const first = r.status()
  fs.rmSync(path.join(bad, 'agents.salt'))
  t += NOT_READY_CACHE_MS
  const tooSoon = r.status()
  t += SALT_RETRY_MS
  r.add('203.0.113.1', 'a/1')
  const later = r.status()
  check('a store that could not be opened is tried again after a while, and its "not ready" is not held for long', first.count === null && tooSoon.count === null && later.count === 1, JSON.stringify([first, tooSoon, later]))
  // A day file that cannot be written stops the day's writes instead of being tried on every request.
  const wdir = path.join(tmp, 'nowrite')
  const logs = []
  const w = createAgentCount({ dir: wdir, now: () => T0, log: (m) => logs.push(m) })
  w.add('203.0.113.1', 'a/1')
  fs.rmSync(path.join(wdir, 'agents-2026-11-10.txt')); fs.mkdirSync(path.join(wdir, 'agents-2026-11-10.txt'))
  for (let i = 0; i < 5; i++) w.add(`203.0.113.${10 + i}`, 'a/1')
  // Once the path is writable again the same day, nothing more is tried: the stop held.
  fs.rmdirSync(path.join(wdir, 'agents-2026-11-10.txt'))
  w.add('203.0.113.30', 'a/1')
  check('a day file that cannot be written is said once and not tried again that day', logs.filter((m) => /cannot write/.test(m)).length === 1 && !fs.existsSync(path.join(wdir, 'agents-2026-11-10.txt')), logs.join(' | '))
  // A restart reads the day back: no key is written twice.
  const rd = path.join(tmp, 'restart')
  createAgentCount({ dir: rd, now: () => T0, log: () => {} }).add('203.0.113.1', 'a/1')
  createAgentCount({ dir: rd, now: () => T0, log: () => {} }).add('203.0.113.1', 'a/1')
  const lines = fs.readFileSync(path.join(rd, 'agents-2026-11-10.txt'), 'utf8').split('\n').filter(Boolean)
  check('...and a restart writes no key twice', lines.length === 1 && new Set(lines).size === 1, String(lines.length))
  // The store's age is the day it was made, not the first day an agent came: quiet days count as days.
  let q = T0
  const qd = path.join(tmp, 'quiet')
  createAgentCount({ dir: qd, now: () => q, log: () => {} }).status()
  q += 3 * DAY
  const qa = createAgentCount({ dir: qd, now: () => q, log: () => {} }); qa.add('203.0.113.1', 'a/1')
  const qs = qa.status()
  check('the window counted starts the day the store was made', qs.days_counted === 4 && qs.since === '2026-11-10', JSON.stringify(qs))
}

console.log('our own programs, by the names they really send')
{
  // The user agents our programs set in the repository itself, read from their source, so a rename cannot slip past.
  const root = new URL('../', import.meta.url)
  const src = (f) => fs.readFileSync(new URL(f, root), 'utf8')
  const sent = [
    /'user-agent': '([^']+)'/.exec(src('scripts/exam.mjs'))?.[1],
    /CANARY_UA = '([^']+)'/.exec(src('scripts/canary.mjs'))?.[1],
    /'user-agent': '([^']+)'/.exec(src('scripts/stocks/health-check.mjs'))?.[1],
    /'user-agent': '([^']+)'/.exec(src('scripts/stocks/live-invariants.mjs'))?.[1],
    /'user-agent': '([^']+)'/.exec(src('scripts/stocks/tg-bot.mjs'))?.[1],
    /'user-agent': '([^']+)'/.exec(src('scripts/agent-test-check.mjs'))?.[1],
    /'user-agent': '([^']+)'/.exec(src('apps/stocks-exam.mjs'))?.[1],
  ]
  check('every user agent our programs send is one the counter leaves out', sent.every((ua) => ua && IGNORE_UA.test(ua)) && !IGNORE_UA.test('proofofstock-guard/0.4'), JSON.stringify(sent))
  // Pre-merge re-audit, 08.12: the public text says what the salt allows, and promises nothing the code does not keep.
  const legal = src('docs/legal.md').replace(/\s+/g, ' ')
  check('docs/legal.md says the key-holder can test one address, and makes no promise that nobody can', /we could check whether one given address and user agent falls in a filled bucket/i.test(legal) && /Without that key nobody can tell/.test(legal) && !/us included, can tell from these files/.test(legal))
  // The 30-day store sits in the counter's folder, which no backup takes: the salt never leaves the host that way.
  const unit = src('deployment/systemd/pos-backup.service')
  const source = /POS_BACKUP_SOURCE=(\S+)/.exec(unit)?.[1] || ''
  check('the backup never takes the counter\'s folder, where the salt lives', source.length > 0 && !source.split(':').some((d) => '/var/lib/stp-analytics/agents'.startsWith(d.replace(/\/$/, '') + '/') || d.startsWith('/var/lib/stp-analytics')), source)
  // A browser on the MCP endpoint is a page, not an agent.
  const dir = path.join(tmp, 'mcp-browser')
  const ac = createAgentCount({ dir: path.join(dir, 'agents'), now: () => T0, log: () => {} })
  const an = createAnalytics({ dir, now: () => T0, log: () => {}, interfaces: () => ({}), onAgent: (ip, ua) => ac.add(ip, ua) })
  an.mcp('203.0.113.90', { 'user-agent': 'Mozilla/5.0 (X11) Chrome/131' }, MCP, [])
  check('a browser calling the MCP endpoint is not an agent', ac.status().count == null, JSON.stringify(ac.status()))
}

console.log('buckets, not keys')
{
  // Linear counting: exact for a few, a close estimate for many, never below what is filled.
  check('the estimate is the count of filled buckets when few are, and corrects for shared ones when many are', estimate(0) === 0 && estimate(3) === 3 && estimate(100) === 100 && estimate(50000) > 50000 && Math.abs(estimate(50000) - 51231) < 5 && estimate(BUCKETS) === BUCKETS)
}

// Owner, 11.12: of the agents, how many ran a check, not only connected or listed the tools.
console.log('ran a check: a second set of the same buckets')
{
  let t = T0
  const dir = path.join(tmp, 'checked')
  const ac = createAgentCount({ dir: path.join(dir, 'agents'), now: () => t, log: () => {} })
  const an = createAnalytics({ dir, now: () => t, log: () => {}, interfaces: () => ({}), onAgent: (ip, ua, checked) => ac.add(ip, ua, checked) })
  const call = (name) => JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: {} } })
  const tools = ['verify_stock_tokens', 'get_stock_passport', 'check_before_buy', 'simulate_buy', 'list_recent_impostors']
  an.mcp('203.0.113.101', { 'user-agent': 'scanner/1' }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'census' } } }), tools)
  an.mcp('203.0.113.101', { 'user-agent': 'scanner/1' }, MCP, tools) // tools/list only: connected, no check
  an.mcp('203.0.113.102', { 'user-agent': 'agent/1' }, MCP, tools); an.mcp('203.0.113.102', { 'user-agent': 'agent/1' }, call('check_before_buy'), tools)
  an.mcp('203.0.113.103', { 'user-agent': 'agent/1' }, call('list_recent_impostors'), tools) // a tool, not a check
  an.mcp('203.0.113.104', { 'user-agent': 'agent/1' }, call('verify_stock_tokens'), tools)
  an.api('203.0.113.105', { 'user-agent': 'python-httpx/0.27' }, 'find') // a data route, not a check
  an.api('203.0.113.106', { 'user-agent': 'python-httpx/0.27' }, 'simulate')
  an.api('203.0.113.107', { 'user-agent': 'proofofstock-exam' }, 'verify') // ours: in neither set
  an.api('203.0.113.108', { 'user-agent': 'Mozilla/5.0 (X11) Chrome/131' }, 'passport') // a browser: in neither set
  const agentsDir = path.join(dir, 'agents')
  const lines = (f) => { try { return fs.readFileSync(path.join(agentsDir, f), 'utf8').split('\n').filter(Boolean) } catch { return [] } }
  const all = lines('agents-2026-11-10.txt'), checked = lines('checked-2026-11-10.txt')
  check('the split: every caller in the agents file, only a check tool or a check route in the checked file', all.length === 6 && checked.length === 3 && checked.every((k) => all.includes(k)), `${all.length} ${checked.length}`)
  check('...a caller that only connected and listed the tools is in the first set and not the second', (() => {
    const solo = createAgentCount({ dir: path.join(tmp, 'checked-solo'), now: () => t, log: () => {} })
    const a2 = createAnalytics({ dir: path.join(tmp, 'checked-solo-an'), now: () => t, log: () => {}, interfaces: () => ({}), onAgent: (ip, ua, c) => solo.add(ip, ua, c) })
    a2.mcp('203.0.113.120', { 'user-agent': 'scanner/1' }, MCP, tools)
    return fs.readdirSync(path.join(tmp, 'checked-solo')).some((f) => /^agents-/.test(f)) && !fs.readdirSync(path.join(tmp, 'checked-solo')).some((f) => /^checked-\d/.test(f))
  })())
  check('...what is kept is the same 5-hex bucket, nothing else', checked.every((l) => /^[0-9a-f]{5}$/.test(l)) && !/203\.0\.113|agent|httpx/.test(lines('checked-2026-11-10.txt').join('')))
  let s = ac.status()
  check('on its first day the check count is null with "counting since <date>", never a number', s.count === 6 && s.count_called_check === null && s.called_check_reason === 'counting since 2026-11-10' && s.called_check_since === '2026-11-10' && s.called_check_definition === CALLED_CHECK_DEFINITION, JSON.stringify(s))
  t += DAY
  an.mcp('203.0.113.104', { 'user-agent': 'agent/1' }, call('simulate_buy'), tools) // the same agent again: still one
  an.mcp('203.0.113.109', { 'user-agent': 'agent/2' }, MCP, tools)
  t += COUNT_CACHE_MS
  s = ac.status()
  check('...after its first day: how many of the agents ran a check, over the days since it began', s.count === 7 && s.count_called_check === 3 && s.called_check_days === 2 && s.called_check_since === '2026-11-10' && s.called_check_at_least === false, JSON.stringify(s))
  // A bucket in the checked file that the day's agents do not hold is not counted: the part is never more than the whole.
  fs.appendFileSync(path.join(agentsDir, 'checked-2026-11-11.txt'), 'fffff\n')
  t += COUNT_CACHE_MS
  check('...a checked bucket the same day\'s agents do not hold is not counted', ac.status().count_called_check === 3, JSON.stringify(ac.status()))
  // A store from before the set: the set starts the day it is first opened, never back-dated to agents.since.
  const old = path.join(tmp, 'checked-old')
  createAgentCount({ dir: old, now: () => T0, log: () => {} }).add('203.0.113.1', 'a/1')
  fs.rmSync(path.join(old, 'checked.since'))
  const later = createAgentCount({ dir: old, now: () => T0 + 5 * DAY, log: () => {} })
  later.add('203.0.113.1', 'a/1', true)
  const so = later.status()
  check('a store from before the set counts checks from the day it began, and says so', so.count === 1 && so.since === '2026-11-10' && so.count_called_check === null && so.called_check_reason === 'counting since 2026-11-15' && fs.readFileSync(path.join(old, 'checked.since'), 'utf8').trim() === '2026-11-15', JSON.stringify(so))
  // Not ready as a whole: the check count is null too, with the same reason.
  const off = createAgentCount({ dir: null }).status()
  check('...a count with nothing to show gives no check count either', off.count_called_check === null && off.called_check_reason === off.reason)
  // The same window and the same deletions as the agents' files.
  const win = path.join(tmp, 'checked-window')
  let w = T0
  createAgentCount({ dir: win, now: () => w, log: () => {} }).add('203.0.113.1', 'a/1', true)
  w += WINDOW_DAYS * DAY
  createAgentCount({ dir: win, now: () => w, log: () => {} }).add('203.0.113.2', 'a/1', true)
  check('a checked day file is deleted with its agents file after the window', !fs.existsSync(path.join(win, 'checked-2026-11-10.txt')) && !fs.existsSync(path.join(win, 'agents-2026-11-10.txt')))
  fs.rmSync(path.join(win, 'agents.salt'))
  createAgentCount({ dir: win, now: () => w, log: () => {} }).add('203.0.113.3', 'a/1')
  check('...and a new key deletes the checked files made with the old one', !fs.readdirSync(win).some((f) => /^checked-\d/.test(f)))
  // The same cap and the same rotation fold: a check under a folded key is the folded key.
  const rot = createAgentCount({ dir: path.join(tmp, 'checked-rot'), now: () => T0, log: () => {} })
  for (let i = 0; i < 20; i++) rot.add('203.0.113.40', `rot/${i}`, true)
  const legal = fs.readFileSync(new URL('../docs/legal.md', import.meta.url), 'utf8').replace(/\s+/g, ' ')
  check('docs/legal.md says a second file a day holds the same buckets for the programs that ran a check', /a second file a day holds the same buckets for the programs that ran a check/.test(legal))
  check('...one address rotating its user agent is at most UAS_PER_IP + 1 programs that ran a check, as it is agents', fs.readFileSync(path.join(tmp, 'checked-rot', 'checked-2026-11-10.txt'), 'utf8').split('\n').filter(Boolean).length === UAS_PER_IP + 1)
}

console.log('in the site')
{
  const dir = path.join(tmp, 'site')
  const roots = { base: path.join(tmp, 'rb'), robinhood: path.join(tmp, 'rr') }
  const app = createStocksWeb({ listLocks: false, roots, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), now: () => T0, log: () => {}, analytics: { dir, interfaces: () => ({}) } })
  const { port } = await app.start(0, '127.0.0.1')
  const get = (p, h = {}) => fetch(`http://127.0.0.1:${port}${p}`, { headers: { 'x-real-ip': '198.51.100.1', ...h } })
  const before = await (await get('/stocks/api/status/agents')).json()
  const landing0 = await (await get('/stocks/', { 'user-agent': 'Mozilla/5.0 Chrome/131' })).text()
  const status0 = await (await get('/stocks/status', { 'user-agent': 'Mozilla/5.0 Chrome/131', accept: 'text/html' })).text()
  await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '203.0.113.5', 'user-agent': 'claude-code/2' }, body: MCP })
  await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-real-ip': '203.0.113.6', 'user-agent': 'proofofstock-health' }, body: MCP })
  const status = await get('/stocks/api/status')
  const chains = await status.json()
  await app.stop()
  check('before any agent: the route says null and why, /status shows a dash with it, and the front page no agents cell', before.count === null && /no day/.test(before.reason) && status0.includes('<div class="st-lead"><b>\u2014</b><span>AI, bots: not counted (no day has been counted yet)</span></div>') && !/ts-agents/.test(landing0) && (landing0.match(/class="ts-cell /g) || []).length === 3, JSON.stringify(before))
  const app2 = createStocksWeb({ listLocks: false, roots, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }), now: () => T0, log: () => {}, analytics: { dir, interfaces: () => ({}) } })
  const p2 = (await app2.start(0, '127.0.0.1')).port
  const r = await fetch(`http://127.0.0.1:${p2}/stocks/api/status/agents`, { headers: { 'x-real-ip': '198.51.100.1' } })
  const after = await r.json()
  const landing = await (await fetch(`http://127.0.0.1:${p2}/stocks/`, { headers: { 'x-real-ip': '198.51.100.1', 'user-agent': 'Mozilla/5.0 Chrome/131' } })).text()
  const statusPage = await (await fetch(`http://127.0.0.1:${p2}/stocks/status`, { headers: { 'x-real-ip': '198.51.100.1', 'user-agent': 'Mozilla/5.0 Chrome/131', accept: 'text/html' } })).text()
  await app2.stop()
  check('an MCP agent is counted, our health check is not, and /api/status/agents says so with its time', after.count === 1 && after.as_of === new Date(T0).toISOString() && r.headers.get('cache-control') === 'no-store', JSON.stringify(after))
  check('...and beside it the check count: a tools/list-only caller ran none, and on its first day it is counting, not a number', after.count_called_check === null && after.called_check_reason === 'counting since 2026-11-10' && typeof after.called_check_definition === 'string', JSON.stringify(after))
  const lead = (statusPage.match(/<div class="st-lead"[^]*?<\/div>/) || [''])[0]
  check('...and /status, which says the ones that ran a check, says that count is counting, beside the one program; the front page says neither', / title="[^"]*Which of them ran a check: counting since 2026-11-10\."><b>1<\/b>/.test(lead) && !/ts-agents|ran a check/.test(landing), lead)
  check('...and /api/status stays per chain, nothing beside them', status.status === 200 && Object.keys(chains).every((k) => ['base', 'robinhood'].includes(k)), Object.keys(chains).join())
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
