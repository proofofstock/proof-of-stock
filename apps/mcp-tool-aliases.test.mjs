// apps/mcp-tool-aliases.test.mjs: the tool names before 08.12.2026 (scripts/lib/mcp-tool-aliases.mjs). What is held here:
// tools/list shows only the verb-first names; every old name still runs its new tool through tools/call, with the same
// answer and the same rate cost, and says in _meta which name to use; a name that only looks like an alias (an
// Object.prototype key) is an unknown tool; the stdio server keeps its one old name the same way; and every call by an
// old name is counted by name and day only, for the removal rule (apps/stocks-old-tool-names.mjs).
//
// Run: node apps/mcp-tool-aliases.test.mjs
import { createMcpHttp, freshnessOf } from './stocks-mcp-http.mjs'
import { batchUnits, PASSPORT_UNITS } from './stocks-web.mjs'
import { handle as stdioHandle } from '../scripts/stocks/passport-mcp.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TOOL_ALIASES, EARLIEST_REMOVAL, RENAMED_ON, OLD_NAME_MIN_DAYS, OLD_NAME_QUIET_DAYS, DEPRECATION_META_KEY, canonicalTool, withDeprecation } from '../scripts/lib/mcp-tool-aliases.mjs'
import { createOldNameCounter, oldNamesReport, OLD_NAMES_FILE } from './stocks-old-tool-names.mjs'
import { oldNamesCard, statsPage } from './stocks-stats.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-08T12:00:00Z')
const A = '0x' + 'a'.repeat(40)
// Answers that need no dataset: each tool gets something deterministic to say, so an old and a new call can be compared.
const data = {
  chains: ['base', 'robinhood'],
  passport: async () => ({ status: 404, body: { error: 'not tracked here' } }),
  freshness: () => freshnessOf({ base: { registry_age_s: 60, registry_records: 3, newest_reading_age_s: 120, impostors_age_s: 600 } }, NOW),
  gaps: () => ({ chains: { base: { issuer: 'coinbase', listed: 3, priced: 0, minted: 3, rows: [], stale: 0, unpriced: 0 } }, missing: [], stale_after_s: 1800 }),
  signals: () => ({ status: 200, body: { signals: [], count: 0, delayed_s: 3600, window_from: '2026-12-07T12:00:00.000Z' } }),
  recent: () => ({ items: [], count: 0, window_days: 7, listed_total: 4 }),
  archiveAt: () => ({ status: 400, error: 'that day is in the future' }),
}
const ARGS = {
  get_stock_passport: { chain: 'base', address: A },
  get_data_freshness: {},
  list_largest_gaps: { chain: 'base' },
  list_recent_signals: { chain: 'base' },
  list_recent_impostors: { chain: 'base' },
  get_address_on_date: { chain: 'base', address: A, date: '2026-12-01' },
}
// Written out here, not read from the module: a test that took the map from the code would agree with any mistake in it.
const RENAMED = { stock_passport: 'get_stock_passport', data_freshness: 'get_data_freshness', largest_gaps: 'list_largest_gaps', recent_signals: 'list_recent_signals', recent_impostors: 'list_recent_impostors', address_on_date: 'get_address_on_date' }
const counted = []
const mcp = createMcpHttp({ ...data, oldName: (n) => counted.push(n) })
const rpc = async (msg) => (await mcp.handle(JSON.stringify({ jsonrpc: '2.0', id: 1, ...msg }))).json
const call = (name, args) => rpc({ method: 'tools/call', params: { name, arguments: args } })

console.log('the names')
const listed = (await rpc({ method: 'tools/list' })).result.tools.map((t) => t.name)
check('tools/list never shows an old name', Object.keys(TOOL_ALIASES).every((o) => !listed.includes(o)), listed.join(', '))
check('...and shows every new one', Object.values(TOOL_ALIASES).every((n) => listed.includes(n)))
check('every listed name opens with a verb', listed.every((n) => /^(get|list|find|verify|simulate|check|compare|scan)_/.test(n)), listed.join(', '))
check('the owner rule: at least 60 days since 2026-12-08 and 30 quiet days in a row', RENAMED_ON === '2026-12-08' && OLD_NAME_MIN_DAYS === 60 && OLD_NAME_QUIET_DAYS === 30)
check('the earliest removal day is the rename plus the minimum days', (Date.parse(EARLIEST_REMOVAL) - Date.parse(RENAMED_ON)) / 864e5 === OLD_NAME_MIN_DAYS)
check('every alias points at a tool that exists, and none at another alias', Object.values(TOOL_ALIASES).every((n) => listed.includes(n) && !Object.hasOwn(TOOL_ALIASES, n)))

console.log('an old name answers as its new tool')
check('the module holds exactly the six renames', JSON.stringify(Object.entries(TOOL_ALIASES).sort()) === JSON.stringify(Object.entries(RENAMED).sort()))
for (const [old, now] of Object.entries(RENAMED)) {
  check(`ARGS covers ${now}`, Object.hasOwn(ARGS, now))
  const a = await call(old, ARGS[now]), b = await call(now, ARGS[now])
  const { _meta: meta, ...rest } = a.result || {}
  check(`${old} gives ${now}'s answer`, a.result && JSON.stringify(rest) === JSON.stringify(b.result), JSON.stringify(a).slice(0, 200))
  const dep = meta && meta[DEPRECATION_META_KEY]
  check(`...and its _meta names ${now} and the date`, dep && dep.called === old && dep.use === now && dep.not_before === EARLIEST_REMOVAL && dep.note.includes(now) && /30 days in a row with no call/.test(dep.note))
  check(`...while ${now} itself carries no deprecation`, !(b.result._meta && b.result._meta[DEPRECATION_META_KEY]))
  check(`...and an old name is held to the new tool's schema`, (await call(old, { ...ARGS[now], nope: 1 })).error?.code === -32602)
}

console.log('names that only look like aliases')
for (const n of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
  check(`${n} is an unknown tool, not a lookup on Object.prototype`, canonicalTool(n) === n && (await call(n, {})).error?.code === -32602)
}
check('a non-string name passes through as itself', canonicalTool(7) === 7 && canonicalTool(undefined) === undefined)
check('withDeprecation leaves a new name\'s result as it is', withDeprecation({ content: [] }, 'get_stock_passport')._meta === undefined)
check('...and keeps any _meta already there', withDeprecation({ content: [], _meta: { x: 1 } }, 'stock_passport')._meta.x === 1)

console.log('an alias costs what its tool costs')
const body = (name, args) => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
check('stock_passport costs a passport, like get_stock_passport', batchUnits(body('stock_passport', ARGS.get_stock_passport)) === PASSPORT_UNITS && batchUnits(body('get_stock_passport', ARGS.get_stock_passport)) === PASSPORT_UNITS)
check('the others cost 1 by either name', Object.entries(TOOL_ALIASES).filter(([o]) => o !== 'stock_passport').every(([o, n]) => batchUnits(body(o, ARGS[n])) === 1 && batchUnits(body(n, ARGS[n])) === 1))
check('the usage counts know the old names, so who still calls them shows', Object.keys(TOOL_ALIASES).every((o) => mcp.toolNames.includes(o)))

console.log('counted by name, for the removal rule')
check('every call by an old name is counted once, by that name, and no call by a new name is', JSON.stringify([...new Set(counted)].sort()) === JSON.stringify(Object.keys(RENAMED).sort()) && counted.every((n) => Object.hasOwn(RENAMED, n)), counted.join(','))
{
  const before = counted.length
  await call('stock_passport', { chain: 'solana', address: A })
  check('...but not a call by an old name whose arguments are invalid: cheap bad calls cannot keep a name from going quiet', counted.length === before)
  await call('stock_passport', { chain: 'base', address: A })
  check('...the same name with valid arguments is', counted.length === before + 1)
  await call('constructor', {})
  check('...and never a name that is not one of the old ones', counted.length === before + 1)
}
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'old-names-'))
  let t = Date.parse('2026-12-08T10:00:00Z')
  const c = createOldNameCounter({ dir, now: () => t })
  c.count('stock_passport'); c.count('stock_passport'); c.count('get_stock_passport'); c.count('__proto__'); c.count(7)
  c.flush()
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, OLD_NAMES_FILE), 'utf8'))
  check('the file holds a day and an old name with its count, nothing else', JSON.stringify(onDisk) === JSON.stringify({ since: '2026-12-08', days: { '2026-12-08': { stock_passport: 2 } } }), JSON.stringify(onDisk))
  t = Date.parse('2026-12-20T10:00:00Z')
  const again = createOldNameCounter({ dir, now: () => t })
  const r = again.report(), sp = r.names.find((x) => x.name === 'stock_passport'), lg = r.names.find((x) => x.name === 'largest_gaps')
  check('a restart keeps the count', sp.total === 2 && sp.last_call === '2026-12-08')
  check('quiet days are whole days after the last call, today not counted', sp.quiet_days === 11 && lg.quiet_days === 12, `${sp.quiet_days} ${lg.quiet_days}`)
  check('the rule is not met before 60 days, however quiet', r.names.every((x) => x.rule_met === false) && r.days_since_rename === 12)
  fs.rmSync(dir, { recursive: true, force: true })
}
{
  const st = (days) => ({ since: '2026-12-08', days })
  const at = (d) => Date.parse(d + 'T12:00:00Z')
  const one = (rep, n) => rep.names.find((x) => x.name === n)
  check('60 days and 30 quiet: met', one(oldNamesReport(st({ '2026-12-10': { largest_gaps: 1 } }), at('2027-02-06')), 'largest_gaps').rule_met === true)
  check('60 days but a call 29 whole days ago: not met', one(oldNamesReport(st({ '2027-01-07': { largest_gaps: 1 } }), at('2027-02-06')), 'largest_gaps').rule_met === false && one(oldNamesReport(st({ '2027-01-06': { largest_gaps: 1 } }), at('2027-02-06')), 'largest_gaps').rule_met === true)
  check('30 quiet days but 59 days since the rename: not met', one(oldNamesReport(st({}), at('2027-02-05')), 'largest_gaps').rule_met === false)
  check('days before the counter started are not quiet days', one(oldNamesReport({ since: '2027-01-20', days: {} }, at('2027-02-10')), 'largest_gaps').quiet_days === 21 && one(oldNamesReport({ since: '2027-01-20', days: {} }, at('2027-02-10')), 'largest_gaps').rule_met === false)
  const html = oldNamesCard(oldNamesReport(st({ '2026-12-09': { recent_signals: 3 } }), at('2026-12-10')))
  check('/stats shows every old name with its count and the rule', Object.keys(RENAMED).every((n) => html.includes(n)) && /3 in all/.test(html) && /both hold/.test(html) && /keep/.test(html))
  check('...and unknown when there is no counter: no card, and the System section says so', oldNamesCard(null) === '' && /No data: Old MCP tool names \(unknown: the counter is not on this page\)/.test(statsPage({ days: [], runs: {}, exam: null, now: Date.parse('2026-12-10T12:00:00Z'), version: 't', assets: { css: 'a', docsCss: 'b' } })))
}

console.log('stdio')
{
  const list = (await stdioHandle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools.map((t) => t.name)
  check('the stdio server lists get_stock_passport, never stock_passport', list.includes('get_stock_passport') && !list.includes('stock_passport'), list.join(', '))
  // A chain it does not cover is refused by the schema before any read: no network, and the same for either name.
  const bad = await stdioHandle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'stock_passport', arguments: { chain: 'solana', address: A } } })
  check('stock_passport is held to get_stock_passport\'s schema there too', bad.error?.code === -32602 && !bad.result)
  const unknown = await stdioHandle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'largest_gaps', arguments: {} } })
  check('an HTTP-only old name is still unknown on stdio', unknown.error?.code === -32602)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
