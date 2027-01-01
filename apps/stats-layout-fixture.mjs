// apps/stats-layout-fixture.mjs: a /stats page with every block filled from SYNTHETIC data, for the layout test
// (apps/stats-layout-browser.test.mjs), the placement test (apps/stats-redesign.test.mjs) and for looking at the page
// by hand. Long labels, big numbers, warnings and the
// empty states are all here on purpose: they are what breaks a layout. Nothing in it comes from a real counter.
//
// By hand: node apps/stats-layout-fixture.mjs [port]  → http://127.0.0.1:<port>/stats (full) and /stats-empty (no data)
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { statsPage } from './stocks-stats.mjs'
import { productBlock } from './stocks-product.mjs'
import { createServerTimings, serverPanel, serverToday, startsLine } from './stocks-server-timings.mjs'
import { SCAN_CHAINS_KEPT } from './wallet-scan-log.mjs'

export const FIXTURE_NOW = Date.parse('2026-12-10T12:00:00Z')
const DAY = 864e5
const dayOf = (t) => new Date(t).toISOString().slice(0, 10)
const LONG = 'a-very-long-mcp-client-name-that-goes-on-and-on-without-a-break-0123456789'

function summary (i) {
  const big = 1000 + i * 137
  return {
    people: big, engaged: Math.round(big / 3), median_visible_s: 40 + i,
    views: [['/', big], ['/docs/tutorials/connect-an-agent-to-the-pre-trade-layer-with-a-very-long-path.md', 400], ['/status', 300], ['/history', 200], ['/now', 150], ['/token/NVDA', 90], ['/api', 80], ['/lab', 10]],
    countries: [['United States of America', 900], ['Germany', 120], ['Brazil', 60], ['Japan', 40], ['Netherlands', 30], ['India', 20], ['France', 10], ['Spain', 5]],
    refs: [['news.example.com', 40], ['a-really-long-referring-host-name.subdomain.example.org', 12], ['x.example', 3]],
    load_refs: [['news.example.com', 90], ['bot.example.net', 70]],
    tokens: [['NVDA', 40], ['IONQ', 20], ['TSLA', 10], ['AAPL', 5]],
    actions: { section: [['hero', 120], ['faq', 80], ['pricing', 40]], chip: [['verify', 30]], search: [['nvda', 12], ['a very long search query someone typed into the box', 1]], copy: [['mcp-url', 9]], out: [['github', 4]] },
    browsers_without_beacon: 321, bots: 98765, tools: 4321,
    mcp_requests: 123456, mcp_use_requests: 23456, mcp_discovery_requests: 100000, mcp_clients: 987, mcp_use_agents: 123,
    mcp_calls: [['tools/call check_before_buy', 9000], ['tools/call verify', 7000], ['tools/list', 50000], ['initialize', 40000], ['tools/call simulate_buy', 1200], ['resources/list', 900], ['prompts/list', 800], ['tools/call history', 100]],
    mcp_client_names: [[LONG, 400], ['claude-code', 300], ['cursor', 120], ['registry-health-probe', 90], ['(no name)', 30], ['n8n', 10], ['codex', 9], ['other', 4]],
    mcp_agent_requests: 23456, mcp_agent_use_requests: 12000, mcp_agent_clients: 700, mcp_agent_use_agents: 99, mcp_checker_agents: 287, mcp_agent_tool_calls: 15000,
    mcp_agent_names: [['claude-code', 70], [LONG, 30], ['cursor', 20], ['(no name)', 5]],
    mcp_agent_nets: [['claude-code', [['AS64500 EXAMPLE-CLOUD-PROVIDER-WITH-A-LONG-NAME', 40], ['AS64501 EXAMPLE-HOSTING', 30]]], [LONG, [['AS64502 EXAMPLE-NET', 30]]]],
  }
}

const run = (minAgo, o = {}) => ({ started_at: new Date(FIXTURE_NOW - minAgo * 60e3).toISOString(), duration_s: 300, budget_s: 600, rows_written: 1234, tokens_considered: 1300, supplemented: 12, timing: { rpc: { n_429: 3 } }, onchain: { tokens_read: 1300 }, ...o })

function server () {
  const t = createServerTimings({ dir: null, now: () => FIXTURE_NOW, cgroup: () => null })
  for (let i = 0; i < 40; i++) { t.request('home', 5 + i, 200); t.request('mcp', 20 + i * 30, i % 13 ? 200 : 503); t.request('a-long-route-group-name', 2000, 200) }
  t.upstream('base-mainnet.example-rpc-provider.org', 120); t.upstream('robinhood.example', 900, 'http_429', 429)
  const cur = t.current()
  cur.starts = ['2026-12-10T07:00:00.000Z', '2026-12-10T09:15:00.000Z']; cur.n_starts = 2
  return { html: serverPanel(t.days(7), { now: FIXTURE_NOW, uptimeS: 3600, since: '2026-12-05' }), restarts: startsLine(cur), health: serverToday(t.days(7)) }
}

function product () {
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const first = dayOf(FIXTURE_NOW - (7 * (8 - i)) * DAY), last = dayOf(FIXTURE_NOW - (7 * (8 - i) - 6) * DAY)
    return { first, last, days_with_data: 7, apps: 10 + i * 3, calls: 10000 + i * 999, answers: 5000 + i, warnings: 400 + i, warning_share: 0.08 + i / 100, by_class: [['impostor', 300], ['premium', 50], ['a-class-with-a-long-name', 7]], hosts: 3 + i, payers: 2 + i, payments: 10 + i, usdc: 12.5 + i, top_apps: [[LONG, 4000], ['claude-code', 3000], ['cursor', 999]], top_hosts: [['a-long-embedding-host.example.org', 7], ['b.example', 3]], top_payers: [{ wallet: '0x' + 'ab'.repeat(20), payments: 9, usdc: 9.99 }], fp_payers: 2, fp_payments: 5, fp_usdc: 0.05, fp_top: [{ wallet: '0x' + 'fe'.repeat(20), label: 'Bazaar autopay', payments: 4, usdc: 0.04 }, { wallet: '0x' + '37'.repeat(20), label: 'Checked Buyer', payments: 1, usdc: 0.01 }],
      days_with_labels: i < 2 ? 0 : 7, ai_visits: i < 2 ? null : 40 + i, ai_bot_loads: i < 2 ? null : 1000 + i * 77, bot_loads: i < 2 ? null : 98765, top_referrals: [['chatgpt', 30], ['google', 20], ['perplexity', 9], ['other', 5]], top_bots: [['gptbot', 800], ['googlebot', 600], ['claudebot', 120], ['a-crawler-with-a-very-long-user-agent-token', 3]] }
  })
  return productBlock({ weeks, payers: { configured: true, read_at: 1, payments: [], ours_left_out: 5, own_wallets: 3 } })
}

// Wallet scans as apps/wallet-scan-log.mjs read() gives them: 14 days, the latest 30 rows (four hex characters each).
function scans () {
  const days = Array.from({ length: 14 }, (_, i) => ({ day: dayOf(FIXTURE_NOW - (13 - i) * DAY), scans: i === 2 ? 0 : 1200 + i * 31, wallets: 300 + i, by_source: { site: 900, api: 250, mcp: 50 + i }, by_chain: { base: 1000, robinhood: 200 + i }, by_outcome: { lookalike: 12, clean: 1100, unknown: 88 + i }, own: 3, distinct_restarted: i === 13, distinct_capped: i === 12 }))
  const rows = Array.from({ length: 30 }, (_, i) => ({ tail: (0xa000 + i * 7).toString(16), day: dayOf(FIXTURE_NOW - (i % 5) * DAY), source: ['site', 'api', 'mcp'][i % 3], chains: i % 4 ? SCAN_CHAINS_KEPT.slice(0, 1) : SCAN_CHAINS_KEPT, own: i === 4 }))
  return { days, rows, kept_days: 14, oldest: days[0].day, keep_days: 360 }
}

const ASSETS = { css: 'style.css', docsCss: 'docs.css' }
// All and returning agents by day as apps/stats-agent-trend.mjs gives them: 30 days, the first 7 with no lookback yet,
// a dip, a spike and today not over. Synthetic.
function agentTrend () {
  const days = Array.from({ length: 30 }, (_, i) => {
    const all = i === 20 ? 4321 : 120 + i * 9 + (i % 7) * 13
    return { day: dayOf(FIXTURE_NOW - (29 - i) * DAY), all: i === 29 ? 60 : all, back: i < 7 ? null : Math.round((i === 29 ? 60 : all) * (0.2 + i / 100)), partial: i === 29, at_least: false }
  })
  return { ready: true, since: days[0].day, today: dayOf(FIXTURE_NOW), lookback: 7, days }
}


/** The page with every block filled. */
export function fullStatsHtml () {
  const days = Array.from({ length: 14 }, (_, i) => ({ day: dayOf(FIXTURE_NOW - (13 - i) * DAY), summary: i === 3 ? null : summary(i) }))
  const today = dayOf(FIXTURE_NOW)
  const s = server()
  const bdays = days.map((d, i) => ({ day: d.day, checks: 100 + i * 50, distinct_chats: 10 + i, address: 5, ticker: 7, check: 9, start: 2, help: 1, other: 1, paced: 0 }))
  return statsPage({
    days, now: FIXTURE_NOW, version: '9.99.0', assets: ASSETS,
    runs: {
      base: [run(5), run(20, { aborted: 'the run was stopped because its budget of six hundred seconds ran out before the last token' }), run(35, { duration_s: 590 }), run(50), run(65), run(80), run(95), run(110)],
      robinhood: [run(7, { timing: { rpc: { n_429: 49 } } }), run(22), run(37), run(52, { onchain: { breaker: true } })],
    },
    exam: { day: today, passed: 1234, total: 1300, failures_total: 7, finished_at: today + 'T11:00:00Z', set: { sha256: 'f'.repeat(64), counts: { listed: 600, lookalike: 400, not_listed: 300 } }, metrics: { asked: 1300, false_listed: 1, false_not_listed: 2, real_called_fake: 0, lookalikes_caught: 399, lookalikes: 400, minted_wrong: 4, refused: 59, list_proof: { base: true, robinhood: false }, price_evidence: { onchain: 100, same_bytes: 99, tried: 100, none: 1 }, verify_ms: { p50: 120, p95: 980 } } },
    ignoring: { configured: 3, self: 2, since: '2026-11-01', malformed: 1 },
    callers: { day: today, since: today + 'T09:15:00.000Z', restart: true, dropped: 4, callers: [{ name: 'claude-code', ip: '203.0.113.5', net: 'AS64500 EXAMPLE-CLOUD-PROVIDER-WITH-A-LONG-NAME', calls: 12 }, { name: 'claude-code', ip: '2001:db8:ffff:ffff:ffff:ffff:ffff:fff1', net: 'AS64501 EXAMPLE-HOSTING', calls: 1 }] },
    bot: { since: dayOf(FIXTURE_NOW - 10 * DAY), today, distinct_chats_30d: 4567, updated_at: today + 'T11:59:00Z', days: bdays },
    server: s.html, restarts: s.restarts, health: s.health, product: product(), scans: scans(), agentTrend: agentTrend(),
    lookalikes: { base: { buyers: 123456, buyers_distinct: true, likely_real_buyers: 7890, likely_real_distinct: false, likely_real_usd: 1234567.89, likely_real_pending: 12, left_out: { creator: 1234, bot: 5678, round_trip: 98765 } }, robinhood: { buyers: 42, buyers_distinct: true, likely_real_buyers: null, likely_real_pending: 3, left_out: null } },
    oldNames: { since: '2026-12-08', renamed_on: '2026-12-08', days_since_rename: 2, min_days: 30, quiet_days_needed: 14, names: [{ name: 'verify_token_passport_old_name', use: 'verify', today: 3, total: 120, last_call: today, quiet_days: 0, rule_met: false }, { name: 'check', use: 'check_before_buy', today: 0, total: 0, last_call: null, quiet_days: 2, rule_met: false }] },
  })
}

/** The page with nothing to show: no day, no run, no exam, no bot, no server. Every block says so in words. */
export function emptyStatsHtml () {
  return statsPage({ days: Array.from({ length: 14 }, (_, i) => ({ day: dayOf(FIXTURE_NOW - (13 - i) * DAY), summary: null })), runs: { base: [], robinhood: [] }, exam: null, now: FIXTURE_NOW, version: '9.99.0', assets: ASSETS })
}

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stocks-web')
const TYPES = { '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.js': 'text/javascript' }
// The CSP of the real server (apps/stocks-web.mjs): an inline style on the page would be dropped here as there.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'"

/** A loopback server: /stats and /stats-empty from the fixture, the site's own CSS and fonts from disk. */
export function serveStatsFixture (port = 0) {
  const pages = { '/stats': fullStatsHtml(), '/stats-empty': emptyStatsHtml() }
  const srv = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname
    if (p === '/favicon.ico') { res.writeHead(204); return res.end() }
    if (pages[p]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP }); return res.end(pages[p].replace('</head>', '<script src="theme.js"></script>\n</head>')) } // as the server sends every page (stocks-web.mjs withTheme)
    const f = path.join(WEB, path.normalize(p).replace(/^([/\\])+/, ''))
    if (!f.startsWith(WEB) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' })
    res.end(fs.readFileSync(f))
  })
  return new Promise((resolve) => srv.listen(port, '127.0.0.1', () => resolve({ port: srv.address().port, close: () => new Promise((r) => srv.close(r)) })))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { port } = await serveStatsFixture(Number(process.argv[2]) || 0)
  console.log(`http://127.0.0.1:${port}/stats  ·  http://127.0.0.1:${port}/stats-empty`)
}
