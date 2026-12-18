// apps/api-routes.test.mjs: the closed list of /api/ routes (apps/api-routes.mjs) is the router's own. Every path the
// router answers (apps/stocks-web.mjs, and the route modules it hands a path to) has its own group in /stats, and the
// list names no route that nothing answers. A made-up path stays "api/other", an id never becomes a key.
//
// Run: node apps/api-routes.test.mjs
import fs from 'node:fs'
import { API_EXACT, API_PREFIXES, API_GROUPS, apiGroupOf } from './api-routes.mjs'
import { routeGroup } from './stocks-server-timings.mjs'
import { CHECK_PATH } from './stocks-check-before-buy.mjs'
import { DECISIONS_PATH } from './stocks-denylist.mjs'
import { WIDGET_JSON_PATH } from './stocks-widget.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + JSON.stringify(detail) : '')) } }
const src = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')

// The paths the router compares a request with: `sub === '/api/…'`, `url.pathname === BASE_PATH + '/api/…'`, their
// startsWith forms, and the useRoute table's keys; then the route constants it imports.
const RE = /(?:sub|url\.pathname)\s*(?:===\s*|\.startsWith\()\s*(?:BASE_PATH \+ )?'(\/api\/[^']*)'/g
const fromRouter = new Set()
for (const f of ['./stocks-web.mjs', './stocks-signals.mjs']) for (const m of src(f).matchAll(RE)) fromRouter.add(m[1])
for (const m of src('./stocks-web.mjs').matchAll(/'(\/api\/[a-z_/.-]+)': '/g)) fromRouter.add(m[1])
for (const c of [CHECK_PATH, DECISIONS_PATH, WIDGET_JSON_PATH]) fromRouter.add(c)
// The signal webhooks are matched by one pattern in apps/stocks-signals.mjs: the list and an id under it.
if (/\\\/api\\\/signals\\\/webhooks\(\?:\\\/\(wh_/.test(src('./stocks-signals.mjs'))) { fromRouter.add('/api/signals/webhooks'); fromRouter.add('/api/signals/webhooks/') }
// Not routes, only the router's own gates: "is it under /api/ at all", and the analytics' "a history route" (each
// history route is matched exactly further down; anything else under it is a 404).
const GATES = new Set(['/api/', '/api/history/'])
const routes = [...fromRouter].filter((p) => !GATES.has(p))

const prefixes = API_PREFIXES.map(([p]) => p)
const covered = (p) => (p.endsWith('/') ? prefixes.includes(p) : API_EXACT.includes(p) || prefixes.some((x) => p.startsWith(x)))
check('the router was read: it compares requests with at least 30 /api/ paths', routes.length >= 30, routes.length)
check('every /api/ path the router answers has its own group (none falls into api/other)', routes.every(covered), routes.filter((p) => !covered(p)))
// "/api/agent-test" is matched by a startsWith that also takes its sub-paths: the exact path and the prefix both stand.
const answered = (p) => routes.includes(p) || routes.some((r) => !r.endsWith('/') && p.startsWith(r + '/')) || (p === '/api/agent-test/' && routes.includes('/api/agent-test'))
check('the list names no route the router does not answer', [...API_EXACT, ...prefixes].every(answered), [...API_EXACT, ...prefixes].filter((p) => !answered(p)))

check('each route is its own group', apiGroupOf('/api/check_before_buy') === 'api/check_before_buy' && apiGroupOf('/api/scan_wallet') === 'api/scan_wallet' && apiGroupOf('/api/history/series') === 'api/history/series' && apiGroupOf('/api/widget') === 'api/widget')
check('an id after a prefix is never a key: a list by hash, a webhook, an agent test', apiGroupOf('/api/list/' + 'f'.repeat(64)) === 'api/list' && apiGroupOf('/api/signals/webhooks/wh_' + '0'.repeat(16) + '/test') === 'api/signals/webhooks' && apiGroupOf('/api/agent-test/at_' + '1'.repeat(32) + '/answers') === 'api/agent-test')
check('anything else under /api/ is the catch-all', apiGroupOf('/api/0x' + 'ab'.repeat(20)) === 'api/other' && apiGroupOf('/api/status/nope') === 'api/other' && apiGroupOf('/api/simulate/x') === 'api/other')
check('the counter uses this list, and a refusal is still one group', routeGroup('/api/check_before_buy', 200) === 'api/check_before_buy' && routeGroup('/api/check_before_buy', 429) === '4xx')
check('the groups fit in the counter\'s table with room to spare', API_GROUPS.length < 60, API_GROUPS.length)

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
