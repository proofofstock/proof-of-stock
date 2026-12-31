// apps/stocks-analytics.mjs: our own visit counter (docs/legal.md "What we count"). No cookies, no third party, no
// stored address. Three kinds of row, appended per UTC day to <dir>/hits-YYYY-MM-DD.jsonl:
//   load  the server sent a page (/, a docs page, /history, /status and the rest), with the requester's class: browser, bot or tool,
//         and `ref_host`, the host of the page that linked here from its Referer (host only: no path, no query, no
//         port; null for none, an address or our own site). Since 10.12, so a day's spike can be traced to where it
//         came from even when the visitors ran no script (the beacon's own ref_host counts people only).
//         Since 18.12 (owner: tell AI-assistant traffic apart), two labels, each from a closed list and the same for
//         everyone who sends it: `src`, the page URL's utm_source as a label from SOURCE_NAMES ("chatgpt",
//         "perplexity"...; "other" for any value off the list, null for none), never the rest of the query; and for a
//         bot, `bot`, its crawler's name from BOTS ("gptbot", "claudebot"...; "other" otherwise), never the user agent.
//         A Referer host of an AI assistant's own site is already in ref_host; aiRefLabel() names it with the same
//         labels when the counts are read. No new per-visitor field
//   view / hide   apps/stocks-web/beacon.js: a page was shown, or hidden after N visible seconds. Its page label is the
//         load row's (pageLabel), so the two compare
//   act   an action on the page, as a KIND from ACTIONS (which button, which kind of search and whether it found
//         anything, which question opened, how far down the page): never the text typed, never a position on screen
//   mcp   an MCP call: the JSON-RPC method and, for tools/call, the tool name, and the network it came from as its
//         owner's number and name ("AS64500 EXAMPLE-CLOUD", apps/stocks-asn.mjs), never the address
//   api   a data route answered a program (not a browser): the route, how many addresses, the app (below)
//   embed a page on another site loaded one of our images (the badge): which image and the host of that page, once
//         per host and day, never the page's path
//
// The product numbers on /stats (owner, 08.12: count apps, warnings, embeds and payers, not visits) read two fields
// that mcp and api rows carry since then:
//   app       which program called: the name an MCP client sent in `initialize` (held in memory for that pseudonym for
//             the day, so its later calls carry it too), else the first word of its user agent ("python-requests",
//             "node"). A label of a kind of program, the same for everyone who runs it and the same every day, so a
//             week can count distinct apps; never an address. null for a browser or a known crawler.
//             ⚠ A label is the same every day, so a label only one caller uses would tie that caller's daily
//             pseudonyms together, which the daily salt exists to prevent (audit, 08.12). A label is written only when
//             it is a known client (KNOWN_APPS) or already came from two pseudonyms that day; until then it is "other".
//   arg_rule, arg_field, near_tool, forgiven, chain_inferred, other_chain  (owner, 22.12: why calls are refused) for a
//             tools/call: a refusal's rule from ARG_RULES and the tool's own field it names; for an unknown tool, the
//             nearest of OUR tools; the aliases taken, as "alias>field" from ALIAS_NAMES; whether the chain was inferred;
//             for verify, how many addresses were on the other chain's list. Our names only, never a value sent.
//   verdicts  for an answer that decides about a token (verify, passport, check_before_buy, simulate): how many
//             answers fell in each class of VERDICT_CLASSES. The class only, never the token or the answer.
//
// ⚠ A VISITOR IS A DAILY PSEUDONYM, NOT A PERSON ID. It is sha256(salt + address + user agent), where the salt is random
//   and replaced at each UTC midnight. The same person is a new visitor the next day, and nobody, us included, can turn a
//   pseudonym back into an address. That is the price of keeping no address.
// ⚠ THE DAY'S SALT IS ON DISK FOR THAT DAY ONLY (owner, 09.12: a restart split one caller of the day into two, so every
//   deploy inflated the day's counts). It is in <dir>/visitors/visitors.salt (SALT_FILE), 0600 in a 0700 folder, as
//   "YYYY-MM-DD <64 hex>", written whole (temp file, then rename), so a restart the same day reads it back and the
//   same address and user agent is the same visitor before and after. A salt of another day is never used: the first
//   use of a new day, or the midnight timer, writes a new one over it, so yesterday's pseudonyms cannot be recomputed
//   once the day is over. The salt is never logged or served, and the counter's folder is outside the backup
//   (deployment/systemd/pos-backup.service, pinned by apps/stocks-agent-count.test.mjs). While the day lasts, whoever
//   reads this file and the day's rows can test whether a given address and user agent called that day: keep it as
//   secret as the files. A folder that cannot be written keeps the salt in memory only, as before, and says so once.
//
// ⚠ ONE EXCEPTION, IN MEMORY ONLY (owner, 08.12: "the panel is only for me"). For an MCP caller, the address is held in
//   this process's memory for the current UTC day, so the owner's /stats can show it beside the caller's name
//   (callersToday). It is never passed to write(), never logged, and is gone at UTC midnight and at every restart. The
//   files keep only the network's owner (`net`), never the address.
//
// Off unless a directory is given (STP_ANALYTICS_DIR, set in deployment/systemd/stp-web.service), so a test run or the
// deploy gate never writes into the real counter.
// Writing is best-effort: a directory that cannot be written disables the counter and logs once; the site is unaffected.
//
// Some requesters leave no row at all (deployment/STATS.md "Not counting ourselves"): our own checks, the server itself,
// and the addresses the host is configured to skip. That decision is taken before anything is computed or written, so
// an ignored visit is in no number the dashboard shows.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { isAnswerCode } from '../evm/core/stocks/answer-codes.mjs'
import { chainsFor } from '../evm/core/stocks/chains.mjs'
import { ARG_RULES } from '../scripts/lib/mcp-args.mjs'
import { ALIAS_NAMES, FORGIVEN_META_KEY } from './mcp-forgiving.mjs'

export const BOT_UA = /bot|crawl|spider|slurp|preview|curl|wget|python|go-http|headless|httpx|axios|node-fetch|undici|scan|monitor|uptime|facebookexternalhit|whatsapp|telegram|discord|slack|embedly|okhttp|java\/|libwww|zgrab|masscan|nuclei|lighthouse|pingdom/i
// The pages that load beacon.js, as a closed list: a beacon naming anything else is dropped. A page added to the site
// with the beacon is added here (apps/stocks-analytics.test.mjs asks the site for each).
export const BEACON_PAGES = Object.freeze([
  '/', '/now', '/scan', '/impostors', '/impostors/digest', '/history', '/status', '/record', '/api', '/demo', '/widget',
  '/pricing', '/integrators', '/about', '/terms', '/privacy', '/security', '/guides/', '/articles/', '/desk',
])
const BEACON_PAGE_SET = new Set(BEACON_PAGES)
const DOC_PAGE = /^\/docs\/(?:[A-Za-z0-9_.-]+\/){0,3}[A-Za-z0-9_.-]{1,80}\.md$/
// A guide's or an article's slug, in the articles module's charset (apps/stocks-articles.mjs SLUG). The length cap,
// SLUG_MAX, is the counter's own: that module sets none.
const SLUG_PAGE = /^\/(?:guides|articles)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/
export const SLUG_MAX = 80
const DIGEST_PAGE = /^\/impostors\/digest\/\d{4}-\d{2}-\d{2}$/
const TOKEN_PAGE = /^\/token\/[A-Z0-9][A-Z0-9.-]{0,11}$/ // apps/stocks-token-page.mjs TICKER_RE
/**
 * The label of the page a beacon's path names, the same one the page's load row carries; null when no page with the
 * beacon has that path. /docs/ is its README.md, and every ticker page is /token (no ticker is written).
 * @param {string} p  the beacon's path under the site's root
 * @returns {string|null}
 */
export function pageLabel (p) {
  if (BEACON_PAGE_SET.has(p)) return p
  if (p === '/docs/') return '/docs/README.md'
  if (DOC_PAGE.test(p) || DIGEST_PAGE.test(p)) return p
  const m = SLUG_PAGE.exec(p)
  if (m) return m[1].length <= SLUG_MAX ? p : null
  return TOKEN_PAGE.test(p) ? '/token' : null
}
const ADDRESS = /^0x[0-9a-f]{40}$/
const SYMBOL = /^[A-Za-z0-9.]{1,12}$/
const HOST = /^[a-z0-9.-]{1,80}$/
const MCP_METHODS = new Set(['initialize', 'ping', 'tools/list', 'tools/call', 'notifications/initialized', 'prompts/list', 'prompts/get'])
const CLIENT = /^[A-Za-z][A-Za-z0-9 ._-]{0,39}$/
// A network label as apps/stocks-asn.mjs makes it; anything else the lookup returns is not written.
const NET = /^AS\d{1,10}( [\x20-\x7e]{1,48})?$/
export const DAY_CAP_BYTES = 20 * 1024 * 1024 // one day's file stops growing here; a normal day is far below
export const KEEP_DAYS = 180 // day files older than this are deleted when a new day starts
// One visitor's page rows per day. A person reading the site stays far below; one client re-requesting / in a loop stops
// here instead of filling the day's file by morning. Loads and beacons (view, hide) count separately; MCP rows are not
// capped here (the app's rate limit bounds them).
export const LOADS_PER_VISITOR_DAY = 200
export const BEACONS_PER_VISITOR_DAY = 400
// Visitors tracked for that cap in one day. Past it, a visitor not yet seen today gets no page rows: the memory stays
// bounded and a client rotating its user agent cannot reopen the cap.
export const VISITORS_MAX = 50000
// MCP callers whose address is held in memory for the day (callersToday). Past it, a new caller of the day is held no
// more, only counted: the memory stays bounded whatever a client rotating its address does.
export const CALLERS_MAX = 2000
// Where the day's salt is kept for that day (see the header): a folder of its own inside the counter's.
export const SALT_DIR = 'visitors'
export const SALT_FILE = 'visitors.salt'
// A restart reads the day's file back (rehydrate) up to this size; past it, the day's labels start again and it says so.
export const REHYDRATE_MAX_BYTES = 8 * 1024 * 1024
const CALLER_NAMES_MAX = 4

/**
 * The actions a beacon may report, and the values each may carry. A value outside its list drops the row: nothing the
 * visitor typed can reach the file. Search is a kind and an outcome ("ticker:one"), not the query.
 */
export const ACTIONS = Object.freeze({
  chip: /^(NVDA|TSLA|AAPL|MSTR|CRCL|now|impostors|help)$/, // the buttons under the headline (data-run)
  command: /^(help|how|clear|now|matrix|impostors|exam|chain|pick|egg|scan|widget|guides)$/, // typed into the terminal; egg: one of the hidden ones, never which; scan: never the wallet
  search: /^(ticker|name|isin):(none|one|many|error)$|^address:(listed|impostor|unlisted|error)$/,
// verify: the stats tabs are per issuer list, so one per chain that has one.
  tab: new RegExp(`^(${chainsFor('verify').join('|')}|all)$`),
  copy: /^(mcp-url|mcp-cc|mcp-gpt-url|mcp-json|address)$/,
  faq: /^q[1-9]$/, // which question was opened, by its place
  section: /^(checks|findings|why|agents|faq|foot)$/, // scrolled into view, once per page view
  out: /^(gecko|explorer|github|registry|other)$/, // a link to another site
  board: /^open$/, // a row of the wall of findings opened its passport
  // How a wallet scan ended (/scan, scan.js): the outcome's kind only, never the wallet or a token.
  scan: /^(clean|lookalike|mixed|empty|incomplete|error)$/,
})

export const uaClass = (ua) => !ua ? 'tool' : BOT_UA.test(ua) ? 'bot' : /mozilla\//i.test(ua) ? 'browser' : 'tool'

// ---- where a visit came from: AI assistants and crawlers (owner, 18.12) ---------------------------------------------
// Every value below comes from a closed list, as ACTIONS and KNOWN_APPS do: a label the same for everyone who sends it,
// never the text that was sent. Nothing here is per visitor.
//
// `src` on a load row: the page's utm_source query parameter, as a label. ChatGPT and other assistants mark their links
// with ?utm_source=chatgpt.com and send no Referer, so without it their visits look like typed-in ones. Only the label
// is written: "other" when a utm_source was there but is not on the list, null when there was none. The rest of the
// query (every other parameter, and an unlisted utm_source's own text) is never written.
const SOURCE_NAMES = Object.freeze({
  chatgpt: ['chatgpt', 'chatgpt.com', 'chat.openai.com', 'openai', 'openai.com', 'chatgpt-search', 'searchgpt'],
  perplexity: ['perplexity', 'perplexity.ai'],
  claude: ['claude', 'claude.ai', 'anthropic', 'anthropic.com'],
  gemini: ['gemini', 'gemini.google.com', 'bard', 'bard.google.com'],
  copilot: ['copilot', 'copilot.com', 'copilot.microsoft.com', 'copilot.cloud.microsoft', 'm365copilot'],
  grok: ['grok', 'grok.com', 'x.ai', 'xai'],
  deepseek: ['deepseek', 'deepseek.com', 'chat.deepseek.com'],
  mistral: ['mistral', 'mistral.ai', 'chat.mistral.ai', 'lechat', 'le chat', 'le-chat'],
  'meta-ai': ['meta.ai', 'metaai', 'meta-ai'],
  aistudio: ['aistudio', 'aistudio.google.com'],
  you: ['you', 'you.com'],
  phind: ['phind', 'phind.com'],
  kagi: ['kagi', 'kagi.com'],
  poe: ['poe', 'poe.com'],
  qwen: ['qwen', 'chat.qwen.ai'],
  kimi: ['kimi', 'kimi.com', 'kimi.ai'],
  // Search engines: on the list so they read as themselves, but not AI assistants (SEARCH_SOURCES).
  google: ['google', 'google.com'],
  bing: ['bing', 'bing.com'],
  duckduckgo: ['duckduckgo', 'duckduckgo.com', 'ddg', 'duck.ai'],
})
const SOURCE_BY_NAME = new Map(Object.entries(SOURCE_NAMES).flatMap(([label, names]) => names.map((n) => [n, label])))
/** The longest utm_source read; a longer one is "other" (no name on the list is near it). */
export const SOURCE_MAX = 64
/** Every label `src` can hold, "other" included. */
export const SOURCE_LABELS = Object.freeze([...Object.keys(SOURCE_NAMES), 'other'])
/** Labels on the list that are search engines, not AI assistants: shown by name, left out of the AI count. */
export const SEARCH_SOURCES = Object.freeze(new Set(['google', 'bing', 'duckduckgo']))
/**
 * The utm_source of a request's URL (a path with its query, a full URL, or URLSearchParams), as a label from
 * SOURCE_NAMES; "other" when there is one off the list; null when there is none. Never the value itself.
 */
export function sourceLabel (url) {
  let sp = null
  if (url instanceof URLSearchParams) sp = url
  else {
    const s = String(url ?? '')
    const q = s.indexOf('?')
    if (q < 0) return null
    try { sp = new URLSearchParams(s.slice(q + 1).replace(/#.*$/, '')) } catch { return null }
  }
  const v = sp.get('utm_source')
  if (v == null) return null
  // The value is the caller's: past SOURCE_MAX it is "other" before any pattern reads it, and the trailing slashes are
  // cut by a loop, not a pattern that backtracks (outside review, 18.12: /\/+$/ on a long value was quadratic).
  if (v.length > SOURCE_MAX) return 'other'
  let n = v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '')
  while (n.endsWith('/')) n = n.slice(0, -1)
  if (!n) return null
  return SOURCE_BY_NAME.get(n) || 'other'
}

// The AI assistants' own sites, as a Referer's host shows them (load rows keep ref_host since 10.12): read with the
// same labels as `src`, so a visit counts the same way whether the assistant sent a Referer or a utm_source.
// Nothing new is written for this: the host is already in ref_host; this only names it.
const AI_HOSTS = Object.freeze({
  'chatgpt.com': 'chatgpt', 'chat.openai.com': 'chatgpt',
  'perplexity.ai': 'perplexity',
  'claude.ai': 'claude',
  'gemini.google.com': 'gemini', 'bard.google.com': 'gemini',
  'copilot.microsoft.com': 'copilot', 'copilot.cloud.microsoft': 'copilot', 'm365.cloud.microsoft': 'copilot',
  'grok.com': 'grok',
  'chat.deepseek.com': 'deepseek',
  'chat.mistral.ai': 'mistral',
  'meta.ai': 'meta-ai',
  'aistudio.google.com': 'aistudio',
  'you.com': 'you',
  'phind.com': 'phind',
  'poe.com': 'poe',
  'chat.qwen.ai': 'qwen',
  'kimi.com': 'kimi', 'kimi.moonshot.cn': 'kimi',
  'duck.ai': 'duckduckgo',
})
/** An AI assistant's label for a Referer host (with or without www.), null for any other host. */
export function aiRefLabel (host) {
  const h = String(host ?? '').toLowerCase().replace(/^www\./, '')
  return Object.hasOwn(AI_HOSTS, h) ? AI_HOSTS[h] : null
}

// `bot` on a load row whose ua_class is "bot": the crawler's name, from the token its vendor documents for its user
// agent, as a label from this list; "other" for any other bot. The user agent itself is never written.
// The earliest token in the user agent wins (botLabel); at the same place, the list's order, so a longer token sits
// before one it begins with. group: ai (AI training, search or a user's
// assistant fetching a page), search (a search engine), preview (a link preview), seo (an SEO index).
// Google-Extended and Applebot-Extended are robots.txt tokens only (their crawlers fetch as Googlebot and Applebot):
// listed so a fetch that does carry them is named, never relied on.
export const BOTS = Object.freeze([
  ['ChatGPT-User', 'chatgpt-user', 'ai'], ['OAI-SearchBot', 'oai-searchbot', 'ai'], ['GPTBot', 'gptbot', 'ai'],
  ['Claude-User', 'claude-user', 'ai'], ['Claude-SearchBot', 'claude-searchbot', 'ai'], ['ClaudeBot', 'claudebot', 'ai'], ['anthropic-ai', 'anthropic-ai', 'ai'], ['Claude-Web', 'claude-web', 'ai'],
  ['Perplexity-User', 'perplexity-user', 'ai'], ['PerplexityBot', 'perplexitybot', 'ai'],
  ['Google-Extended', 'google-extended', 'ai'], ['Google-CloudVertexBot', 'google-cloudvertexbot', 'ai'], ['Gemini-Deep-Research', 'gemini-deep-research', 'ai'],
  ['Applebot-Extended', 'applebot-extended', 'ai'],
  ['meta-externalagent', 'meta-externalagent', 'ai'], ['meta-externalfetcher', 'meta-externalfetcher', 'ai'],
  ['DuckAssistBot', 'duckassistbot', 'ai'], ['MistralAI-User', 'mistralai-user', 'ai'],
  ['Bytespider', 'bytespider', 'ai'], ['CCBot', 'ccbot', 'ai'], ['Amazonbot', 'amazonbot', 'ai'],
  ['cohere-training-data-crawler', 'cohere', 'ai'], ['cohere-ai', 'cohere', 'ai'], ['YouBot', 'youbot', 'ai'],
  ['Diffbot', 'diffbot', 'ai'], ['AI2Bot', 'ai2bot', 'ai'], ['Timpibot', 'timpibot', 'ai'], ['ImagesiftBot', 'imagesiftbot', 'ai'],
  ['PetalBot', 'petalbot', 'search'],
  ['Googlebot', 'googlebot', 'search'], ['GoogleOther', 'googleother', 'search'], ['Google-InspectionTool', 'google-inspectiontool', 'search'],
  ['Storebot-Google', 'googlebot', 'search'], ['AdsBot-Google', 'googlebot', 'search'],
  ['bingbot', 'bingbot', 'search'], ['AdIdxBot', 'bingbot', 'search'], ['BingPreview', 'bingbot', 'search'],
  ['Applebot', 'applebot', 'search'], ['DuckDuckBot', 'duckduckbot', 'search'], ['YandexBot', 'yandexbot', 'search'], ['YandexAdditional', 'yandexbot', 'search'],
  ['Baiduspider', 'baiduspider', 'search'], ['SeznamBot', 'seznambot', 'search'], ['Qwantbot', 'qwantbot', 'search'], ['Sogou', 'sogou', 'search'], ['Yeti', 'naver', 'search'],
  ['Twitterbot', 'twitterbot', 'preview'], ['LinkedInBot', 'linkedinbot', 'preview'], ['facebookexternalhit', 'facebook-preview', 'preview'], ['FacebookBot', 'facebookbot', 'preview'],
  ['Slackbot', 'slackbot', 'preview'], ['Discordbot', 'discordbot', 'preview'], ['TelegramBot', 'telegrambot', 'preview'], ['WhatsApp', 'whatsapp', 'preview'],
  ['AhrefsBot', 'ahrefsbot', 'seo'], ['SemrushBot', 'semrushbot', 'seo'], ['MJ12bot', 'mj12bot', 'seo'], ['DotBot', 'dotbot', 'seo'],
].map(([token, label, group]) => Object.freeze({ token, label, group })))
const BOT_MATCH = BOTS.map((b) => [new RegExp('(?<![a-z0-9])' + b.token.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&'), 'i'), b.label])
/** Every label `bot` can hold, "other" included, and the group of each. */
export const BOT_GROUP = Object.freeze(Object.fromEntries([...BOTS.map((b) => [b.label, b.group]), ['other', 'other']]))
/**
 * A crawler's label from its user agent; "other" when none on the list matches. Never the user agent. The token that
 * comes first in the user agent wins, a tie going to the list's order: a crawler names itself first and may name
 * another after it (outside review, 18.12: "TelegramBot (like TwitterBot)" was read as twitterbot).
 */
export function botLabel (ua) {
  const u = String(ua ?? '').slice(0, 300)
  let best = null, at = Infinity
  for (const [re, label] of BOT_MATCH) { const m = re.exec(u); if (m && m.index < at) { best = label; at = m.index } }
  return best || 'other'
}

// ---- what we never count -------------------------------------------------------------------------------------------
// The server's own traffic, with nothing to configure: loopback (nginx talks to the app over it, so a request that
// reaches the app from loopback without X-Real-IP came from the host itself) and every address the host's own
// interfaces hold. Anything else is configuration, never code: STP_ANALYTICS_IGNORE, read on the host from
// /etc/pos/analytics.env (deployment/STATS.md). The owner's own address is personal data and this repository is
// exported publicly, so it must not be in it.
export const DEFAULT_IGNORE = Object.freeze(['127.0.0.0/8', '::1/128'])
// Our own checks, which do not come from a fixed address: the CI canary (scripts/canary.mjs) names itself in every
// request. The health check talks to 127.0.0.1, so loopback covers it.
// Our own programs: the outside canary and the daily public exam (scripts/exam.mjs asks about some 340 tokens a day).
// Counted, they would be most of the API use the site reports, all of it ours.
// Since 08.12 (the 30-day agent count, apps/stocks-agent-count.mjs, which must never count us): every program of ours
// that calls the site by name, the health check, the live invariants, the Telegram bot and the agent-test receipt check too.
// The live probe of simulate_buy and check_before_buy (scripts/stocks/simulate-probe.mjs) is one of them.
// Not the guard (proofofstock-guard/) or its examples: those run in other people's agents and count.
export const IGNORE_UA = /proofofstock-(canary|exam|health|invariants|probe|tg-bot|agent-test-check|site|asn-db)\b/i
// The clients we ship, named so the use they bring can be told apart: the npm guard and the Bankr skill.
export const API_CLIENT = (ua) => /^proofofstock-guard\//i.test(ua) ? 'guard' : /^bankr-skill-proof-of-stock\//i.test(ua) ? 'bankr-skill' : null
// The API routes whose answer is a check of a token (the "ran a check" count, apps/stocks-agent-count.mjs, owner 11.12):
// /verify, /api/passport, /api/check_before_buy, /api/simulate. The rest (find, lists, history...) read data, not a check.
export const CHECK_ROUTES = Object.freeze(new Set(['verify', 'passport', 'check', 'simulate']))
const API_ROUTES = new Set(['verify', 'find', 'passport', 'overview', 'impostors', 'matrix', 'history', 'list', 'badge', 'archive', 'check', 'simulate', 'scan_wallet'])

// ---- which app called, and what it was told (the product numbers, owner 08.12) ---------------------------------------
// Crawlers and link previews: no app of anybody's. Narrower than BOT_UA on purpose: curl, python, node-fetch and axios
// are how programs call an API, so they are apps here, while BOT_UA calls them bots for the page counts.
export const CRAWLER_UA = /bot\b|bot\/|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|slack|embedly|zgrab|masscan|nuclei|lighthouse|pingdom|uptime|headless/i
const APP_WORD = /^[a-z][a-z0-9._-]{0,39}$/
/**
 * The app behind a request, as a label: the MCP client's own name when it sent one, else the first word of its user
 * agent (the product token before "/"), lowercased. null for a browser and a crawler: a person on the site and a crawler
 * are not apps. A word that is not a plain one is "other", so nothing the caller wrote beyond a short word is kept.
 */
export function appLabel ({ name = null, ua = '' } = {}) {
  const u = String(ua || '')
  if (CRAWLER_UA.test(u)) return null
  if (typeof name === 'string' && name.trim()) { const n = name.trim().toLowerCase(); return CLIENT.test(name.trim()) ? n : 'other' }
  if (/mozilla\//i.test(u)) return null
  const shipped = API_CLIENT(u)
  if (shipped) return shipped
  if (!u.trim()) return '(no user agent)'
  const w = u.trim().split(/[\/\s;(]/)[0].toLowerCase()
  return APP_WORD.test(w) ? w : 'other'
}

/**
 * Clients many people run: their label ties nobody's days together, so it is written from the first call. Lowercased,
 * as appLabel returns them.
 */
export const KNOWN_APPS = Object.freeze(new Set([
  'claude-code', 'claude-ai', 'claude', 'cursor', 'cursor-vscode', 'visual studio code', 'vscode', 'windsurf', 'cline',
  'continue', 'zed', 'lm-studio', 'lmstudio', 'chatgpt', 'openai-mcp', 'mcp-remote', 'mcp-inspector', 'goose', 'n8n',
  'langchain', 'python-requests', 'python-httpx', 'httpx', 'aiohttp', 'python-urllib', 'node', 'node-fetch', 'undici',
  'axios', 'curl', 'wget', 'go-http-client', 'okhttp', 'guard', 'bankr-skill', '(no user agent)', 'other',
]))
/** How many pseudonyms must send a label in one day before it is written as itself. */
export const APP_SHARED_BY = 2

/** The classes an answer about a token falls in. Every one but ok is a warning. */
export const VERDICT_CLASSES = Object.freeze(['ok', 'deny', 'unknown', 'impostor', 'held', 'stale', 'premium'])
// The tools whose answers decide about a token. Their verdicts are counted; every other tool's are not.
// Old and new names alike: the tools got verb-first names on 08.12 (get_stock_passport) and the old names still answer.
export const VERDICT_TOOLS = Object.freeze(['verify_stock_tokens', 'stock_passport', 'get_stock_passport', 'check_before_buy', 'simulate_buy'])
// check_before_buy: a failed rule, as a class. A DENY whose failed rules are none of these stays "deny".
const RULE_CLASS = { not_lookalike: 'impostor', trading_not_halted: 'held', transfers_allow_buyer: 'held', multiplier_not_pending: 'held', max_reference_age: 'stale', max_premium: 'premium' }
// simulate_buy refused: its reason, as a class. Any other refusal is "deny".
const REASON_CLASS = { impostor: 'impostor', issuer_like_address: 'impostor', halted: 'held', paused: 'held', paused_unknown: 'held', listing_contradicted: 'held' }
// When several apply, the most specific warning wins.
const CLASS_ORDER = ['impostor', 'held', 'stale', 'premium', 'deny']
/**
 * One answer's class. Read from the fields the answer itself carries:
 *   check_before_buy  ALLOW is ok, UNKNOWN unknown, DENY by its failed rules (impostor, held, stale, premium) or deny
 *   simulate_buy      refused: by its reason (impostor, held) or deny; a premium over the limit is premium
 *   verify, passport  impostor; a held listing or a pause is held; not on the issuer's list is deny; a list past its
 *                     freshness is stale; no verdict at all (an error) is unknown
 */
export function verdictClassOf (b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'unknown'
  if (typeof b.decision === 'string') {
    const d = b.decision.toLowerCase()
    if (d === 'allow') return 'ok'
    if (d !== 'deny') return 'unknown'
    const failed = new Set((Array.isArray(b.rules) ? b.rules : []).filter((r) => r && r.ok === false).map((r) => RULE_CLASS[r.rule]).filter(Boolean))
    return CLASS_ORDER.find((c) => failed.has(c)) || 'deny'
  }
  if (b.impostor || (b.in_registry === false && b.resembles)) return 'impostor'
  if (b.outcome === 'refused') return REASON_CLASS[b.verdict?.reason] || 'deny'
  if (b.held_since !== undefined || b.reference?.halted === true || b.issuer?.paused?.paused === true) return 'held'
  if (b.error) return 'unknown'
  if (b.listed === false || b.in_registry === false) return 'deny'
  if (b.list_proof?.stale) return 'stale'
  if (b.premium_check?.within === false) return 'premium'
  return 'ok'
}
/** An answer's classes as { class: count }: a batch counts each of its results (at most 500), anything else is one. */
export function verdictsOf (body) {
  const out = {}
  const add = (c) => { out[c] = (out[c] || 0) + 1 }
  if (body && Array.isArray(body.results)) for (const r of body.results.slice(0, 500)) add(verdictClassOf(r))
  else add(verdictClassOf(body))
  return out
}
/**
 * The answer code of an MCP tool's reply (evm/core/stocks/answer-codes.mjs): the tool's own, or a protocol error's
 * data.code. Only a code on the closed list is kept; anything else is null. Never an argument, an address or an amount
 * (owner, 15.12: which answers agents get, as counts).
 */
export function mcpCodeOf (json) {
  const j = json && typeof json === 'object' ? json : null
  const c = j?.result?.structuredContent?.code ?? j?.error?.data?.code ?? null
  return isAnswerCode(c) ? c : null
}
/**
 * Why a tools/call went as it did, from our own reply (owner, 22.12): closed names only. A refusal's rule (ARG_RULES) and
 * the field it names (a schema field's form), the nearest real tool to an unknown one (one of toolNames), the aliases
 * taken ("alias>field", alias from ALIAS_NAMES), whether the chain was inferred, and for verify the addresses that are
 * on the other chain's list. {} when there is nothing to say.
 */
export function mcpWhyOf (json, toolNames = []) {
  const j = json && typeof json === 'object' ? json : null
  const out = {}
  const d = j?.error?.data
  if (d && typeof d === 'object') {
    if (ARG_RULES.includes(d.rule)) out.arg_rule = d.rule
    if (typeof d.field === 'string' && /^[a-z_]{1,24}$/.test(d.field)) out.arg_field = d.field
    if (typeof d.did_you_mean === 'string' && toolNames.includes(d.did_you_mean)) out.near_tool = d.did_you_mean
  }
  const m = j?.result?._meta?.[FORGIVEN_META_KEY]
  if (m && typeof m === 'object') {
    const f = (Array.isArray(m.renamed) ? m.renamed : []).filter((r) => r && ALIAS_NAMES.includes(r.from) && typeof r.to === 'string' && /^[a-z_]{1,24}$/.test(r.to)).slice(0, 6).map((r) => `${r.from}>${r.to}`)
    if (f.length) out.forgiven = f
    if (chainsFor('verify').includes(m.chain_inferred)) out.chain_inferred = true
  }
  const rs = j?.result?.structuredContent?.results
  // Only another chain than the one asked: a listed_on_other_chain naming the asked chain is not counted (review of #714).
  const asked = j?.result?.structuredContent?.chain
  if (Array.isArray(rs)) { const n = rs.slice(0, 500).filter((r) => r && r.listed === false && r.listed_on_other_chain && typeof r.listed_on_other_chain === 'object' && chainsFor('verify').includes(r.listed_on_other_chain.chain) && r.listed_on_other_chain.chain !== asked).length; if (n) out.other_chain = n }
  return out
}
/** The classes of an MCP tool's reply: its structured answer, unknown for a tool error, null for a protocol error. */
export function mcpVerdicts (json) {
  const res = json && typeof json === 'object' ? json.result : null
  if (!res || typeof res !== 'object') return null
  if (res.isError) return { unknown: 1 }
  return verdictsOf(res.structuredContent)
}
/** A verdicts object as written: known classes only, whole counts, at most 500 each. null when there is none. */
const cleanVerdicts = (v) => {
  if (!v || typeof v !== 'object') return null
  const out = {}
  for (const c of VERDICT_CLASSES) { const n = Math.floor(Number(v[c])); if (n > 0) out[c] = Math.min(500, n) }
  return Object.keys(out).length ? out : null
}

// Our own site and the host itself: a page of ours showing our badge is no embed.
export const OWN_HOST = /(^|\.)proofofstock\.(com|xyz)$|^localhost$|^127\.|^\[?::1\]?$/
// ---- embeds -------------------------------------------------------------------------------------------------------
export const EMBEDS = Object.freeze(['badge', 'agent-test-badge'])
// Distinct (image, host) pairs written in one day; past it, a new host that day is not written.
export const EMBED_HOSTS_PER_DAY = 5000
/** The host of a Referer, lowercased, and nothing else of it: no path, no query, no port. null when there is none. */
export function refererHost (ref) {
  const s = String(ref || '')
  if (!/^https?:\/\//i.test(s)) return null
  let h = null
  try { h = new URL(s).hostname.toLowerCase() } catch { return null }
  // A page served from a bare address names no site, and its address is not ours to write (docs/legal.md).
  if (ipBytes(h.replace(/^\[|\]$/g, ''))) return null
  return HOST.test(h) ? h : null
}
/** The Referer's host for a load row: refererHost() unless it is our own site. Never the path or the query. */
export function loadRefHost (headers = {}) {
  const h = refererHost(headers.referer || headers.referrer)
  return h && !OWN_HOST.test(h) ? h : null
}
// The day the counter started leaving our own visits out, shown on /stats so the days before it are read for what
// they are: they still hold ours. A date, not a guess from the files, which cannot tell whose a row was.
export const IGNORING_SINCE = '2026-11-13'

/** Four dotted decimal numbers as bytes; null when the text is not that. */
function ipv4Bytes (s) {
  const parts = s.split('.')
  if (parts.length !== 4) return null
  const out = new Uint8Array(4)
  for (let i = 0; i < 4; i++) {
    if (!/^\d{1,3}$/.test(parts[i])) return null
    const n = Number(parts[i])
    if (n > 255) return null
    out[i] = n
  }
  return out
}

/**
 * An address as bytes: 4 for IPv4, 16 for IPv6. Brackets and a zone (`%eth0`) are dropped; an IPv4-mapped address
 * (`::ffff:1.2.3.4`) comes back as its four IPv4 bytes, so one IPv4 entry covers both forms of the same address.
 * null when the text is not an address, which is how a malformed entry is refused instead of crashing.
 */
export function ipBytes (text) {
  let s = String(text ?? '').trim()
  if (s.startsWith('[')) { const end = s.indexOf(']'); if (end < 0) return null; s = s.slice(1, end) }
  const zone = s.indexOf('%')
  if (zone >= 0) s = s.slice(0, zone)
  if (!s) return null
  if (!s.includes(':')) return ipv4Bytes(s)
  const halves = s.split('::')
  if (halves.length > 2) return null
  const groups = halves.map((h) => (h ? h.split(':') : []))
  // An IPv6 address may end in four dotted decimals, which stand for its last two groups.
  const last = groups[groups.length - 1]
  let tail4 = null
  if (last.length && last[last.length - 1].includes('.')) {
    tail4 = ipv4Bytes(last.pop())
    if (!tail4) return null
  }
  if (groups.flat().some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return null
  const bytesOf = (gs) => gs.flatMap((g) => { const n = parseInt(g, 16); return [n >> 8, n & 0xff] })
  const head = bytesOf(groups[0])
  const rest = [...bytesOf(halves.length === 2 ? groups[1] : []), ...(tail4 || [])]
  const out = new Uint8Array(16)
  if (halves.length === 1) {
    // No "::": every group must be written out.
    if (head.length + rest.length !== 16) return null
    out.set([...head, ...rest])
  } else {
    // "::" stands for at least one group of zeroes, so the written groups cannot fill all sixteen bytes.
    if (head.length + rest.length > 14) return null
    out.set(head, 0)
    out.set(rest, 16 - rest.length)
  }
  // ::ffff:a.b.c.d is that IPv4 address.
  if (out.slice(0, 10).every((b) => b === 0) && out[10] === 0xff && out[11] === 0xff) return out.slice(12)
  return out
}

/** One entry of the list: a plain address, or a CIDR range as `address/bits`. null when it is neither. */
export function parseIgnoreEntry (text) {
  const s = String(text ?? '').trim()
  if (!s) return null
  const slash = s.indexOf('/')
  const addr = slash < 0 ? s : s.slice(0, slash)
  const bytes = ipBytes(addr)
  if (!bytes) return null
  if (slash < 0) return { bytes, bits: bytes.length * 8 }
  const width = s.slice(slash + 1)
  if (!/^\d{1,3}$/.test(width)) return null
  let bits = Number(width)
  if (addr.includes(':') && bytes.length === 4) {
    // An IPv4-mapped range is written over 128 bits: ::ffff:1.2.3.0/120 is the IPv4 /24.
    if (bits < 96 || bits > 128) return null
    bits -= 96
  } else if (bits > bytes.length * 8) return null
  return { bytes, bits }
}

/** Do these two addresses of the same length agree on their first `bits` bits? */
function samePrefix (a, b, bits) {
  const whole = bits >> 3
  for (let i = 0; i < whole; i++) if (a[i] !== b[i]) return false
  const spare = bits & 7
  if (!spare) return true
  const mask = (0xff << (8 - spare)) & 0xff
  return (a[whole] & mask) === (b[whole] & mask)
}

/**
 * Reads the configured list: addresses and CIDR ranges, one per line or several on a line separated by commas,
 * semicolons or spaces, with `#` comments and blank lines. Returns the entries it understood and how many words it
 * did not (never the words themselves: a mistyped entry is still somebody's address, and a log is not the place).
 */
export function parseIgnore (text) {
  const entries = []
  let bad = 0
  for (const line of String(text ?? '').split(/[\r\n]+/)) {
    const cut = line.replace(/#.*$/, '').trim()
    if (!cut) continue
    for (const word of cut.split(/[\s,;]+/).filter(Boolean)) {
      const entry = parseIgnoreEntry(word)
      if (entry) entries.push(entry); else bad++
    }
  }
  return { entries, bad }
}

/**
 * The addresses this host itself holds, as entries, and why there are none when there are none.
 *
 * Reading them needs a netlink socket (getifaddrs), which a sandboxed unit does not have unless its
 * RestrictAddressFamilies= names AF_NETLINK: stp-web.service does, for this. Observed 13.11 on the live host, where it
 * did not yet: the call threw, this returned nothing, and the server's own visits were counted while the code looked
 * right. So the reason is returned and said out loud rather than swallowed.
 */
export function selfEntries (interfaces = os.networkInterfaces) {
  const out = []
  let list = null
  try { list = interfaces() } catch (e) { return { entries: out, unreadable: String(e && (e.code || e.message) || e).slice(0, 80) } }
  for (const addresses of Object.values(list || {})) {
    for (const a of addresses || []) {
      const entry = parseIgnoreEntry(a && a.address)
      if (entry) out.push(entry)
    }
  }
  return { entries: out, unreadable: null }
}

/** Is this address covered by one of the entries? An address we cannot parse is not ignored. */
export function ignoredAddress (entries, ip) {
  const bytes = ipBytes(ip)
  if (!bytes) return false
  return entries.some((e) => e.bytes.length === bytes.length && samePrefix(e.bytes, bytes, e.bits))
}

/** Parses and checks a beacon query; null when it is not one we take. isPage is asked with the page's label. */
export function parseHit (sp, chains, isPage = () => true) {
  const event = sp.get('k')
  if (event !== 'view' && event !== 'hide' && event !== 'act') return null
  const page = pageLabel(String(sp.get('p') || ''))
  if (!page || !isPage(page)) return null
  if (event === 'act') {
    const x = String(sp.get('x') || ''), v = String(sp.get('v') || '')
    if (!Object.hasOwn(ACTIONS, x) || !ACTIONS[x].test(v)) return null
    return { event, page, action: x, value: v }
  }
  const t = Math.floor(Number(sp.get('t')))
  const chain = page === '/' && chains.includes(sp.get('c')) ? sp.get('c') : null
  // Which passport was open: the terminal's own, so read from the landing's beacon alone.
  const a = page === '/' ? String(sp.get('a') || '').toLowerCase() : ''
  const s = page === '/' ? String(sp.get('s') || '') : ''
  const r = String(sp.get('r') || '').toLowerCase()
  return {
    event, page,
    visible_s: event === 'hide' && Number.isFinite(t) ? Math.min(3600, Math.max(0, t)) : null,
    chain, token: chain && ADDRESS.test(a) ? a : null, symbol: chain && SYMBOL.test(s) ? s : null,
    ref_host: HOST.test(r) ? r : null,
  }
}

export function createAnalytics ({ dir = process.env.STP_ANALYTICS_DIR || null, now = () => Date.now(), log = (m) => console.log(m), enabled = true, ignore = process.env.STP_ANALYTICS_IGNORE || '', interfaces = os.networkInterfaces, network = () => null, timers = true, onAgent = () => {} } = {}) {
  let off = !enabled || !dir
  // Decided once, at startup: our own traffic, plus whatever the host was told to skip. An empty or missing setting
  // ignores nothing beyond ourselves, which is what the counter did before this existed.
  const configured = parseIgnore(ignore)
  const self = selfEntries(interfaces)
  const ignoreList = [...DEFAULT_IGNORE.map(parseIgnoreEntry), ...self.entries, ...configured.entries]
  // Never silent: a host whose own addresses cannot be read still counts its own visits, and only this line says so.
  if (self.unreadable) log(`[analytics] cannot read this host's own addresses (${self.unreadable}); only loopback and the configured list are ignored. The unit needs AF_NETLINK in RestrictAddressFamilies=`)
  if (configured.entries.length || configured.bad) {
    const n = configured.entries.length, bad = configured.bad
    // The count only: a mistyped entry is still somebody's address, and the journal is not the place for it.
    log(`[analytics] not counting ${n} configured ${n === 1 ? 'address or range' : 'addresses or ranges'}` +
      (bad ? `; ${bad} ${bad === 1 ? 'entry was not an address and was' : 'entries were not addresses and were'} skipped` : ''))
  }
  /** A requester that leaves no row at all: us, or an address the host skips. Asked before anything is computed. */
  const ignored = (ip, ua) => IGNORE_UA.test(String(ua || '')) || ignoredAddress(ignoreList, ip)
  let salt = null, saltDay = null, saltWarned = false, saltFailed = null, saltFromDisk = false
  /**
   * The salt of day d: the one on disk when it is d's, else a new one, written whole before it is used. Never logged;
   * a failure logs its code only and falls back to a salt in memory (a restart then splits the day, as before 09.12).
   */
  function daySalt (d) {
    if (!dir) return crypto.randomBytes(32)
    const folder = path.join(dir, SALT_DIR), file = path.join(folder, SALT_FILE)
    try {
      const m = /^(\d{4}-\d{2}-\d{2}) ([0-9a-f]{64})$/.exec(fs.readFileSync(file, 'utf8').trim())
      if (m && m[1] === d) { saltFromDisk = true; return Buffer.from(m[2], 'hex') }
    } catch { /* none yet, or unreadable: a new one below */ }
    saltFromDisk = false
    const fresh = crypto.randomBytes(32)
    const tmp = path.join(folder, `${SALT_FILE}.${process.pid}.tmp`)
    try {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
      fs.writeFileSync(tmp, d + ' ' + fresh.toString('hex') + '\n', { mode: 0o600 })
      fs.renameSync(tmp, file)
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }) } catch { /* nothing to clean */ }
      // Said after the next row is written (write() below): a folder that takes no row at all says only that.
      saltFailed = String(e && e.code || 'error').slice(0, 40)
    }
    return fresh
  }
  const seen = new Map() // today's visitor -> [loads, beacons]; cleared with the salt
  // Today's MCP callers, in memory only: visitor -> { ip, net, names, requests, calls }; cleared with the salt. The one
  // place an address is held (see the header), and nothing here reaches write() or the log.
  const callers = new Map()
  let callersDropped = 0, callersSince = now()
  const startedAt = now()
  /**
   * Drops yesterday's addresses. Called on every use of the map and by a timer at each UTC midnight (unref'd, so it
   * never keeps the process alive), so a quiet night does not keep them past the day (outside review, 08.12).
   */
  function expire () {
    const d = day()
    if (callersDay !== d) { callers.clear(); callersDropped = 0; callersDay = d; callersSince = Date.parse(d + 'T00:00:00Z') }
  }
  let callersDay = null
  function arm () {
    const next = Date.parse(day() + 'T00:00:00Z') + 86400e3
    const tm = setTimeout(() => { expire(); if (!off) visitor('', ''); arm() }, Math.min(86400e3, Math.max(1000, next - now() + 1000)))
    if (tm.unref) tm.unref()
  }
  function hold (visitorId, ip, net, client, isCall) {
    if (!ipBytes(ip)) return
    expire()
    let c = callers.get(visitorId)
    if (!c) {
      if (callers.size >= CALLERS_MAX) { callersDropped++; return }
      callers.set(visitorId, c = { ip: String(ip), net, names: [], requests: 0, calls: 0 })
    }
    if (!c.net && net) c.net = net
    if (client && !c.names.includes(client) && c.names.length < CALLER_NAMES_MAX) c.names.push(client)
    c.requests++
    if (isCall) c.calls++
  }
  let seenFull = false
  // Today's MCP pseudonym -> the client name it sent in initialize, so its tool calls name their app too. Cleared with
  // the salt, bounded like `seen`; a restart the same day reads it back from the day's file (rehydrate below).
  const names = new Map()
  // Today's (image, host) pairs already written: an embed is one row per host and day, however many loads.
  const embedded = new Set()
  // Today's app label -> the pseudonyms that sent it (at most APP_SHARED_BY kept), for sharedApp below.
  const appSeen = new Map()
  /** The label as written: itself when known or sent by APP_SHARED_BY pseudonyms today, else "other". */
  function sharedApp (label, v) {
    if (label == null || KNOWN_APPS.has(label)) return label
    let s = appSeen.get(label)
    if (!s) { if (appSeen.size >= VISITORS_MAX) return 'other'; appSeen.set(label, s = new Set()) }
    if (s.size < APP_SHARED_BY) s.add(v)
    return s.size >= APP_SHARED_BY ? label : 'other'
  }
  /** Whether this visitor may add one more row of this kind (0 load, 1 beacon) today. */
  function underCap (v, kind) {
    let n = seen.get(v)
    if (!n) {
      if (seen.size >= VISITORS_MAX) { if (!seenFull) { seenFull = true; log(`[analytics] ${saltDay}: ${VISITORS_MAX} visitors today; new ones get no page rows`) } return false }
      seen.set(v, n = [0, 0])
    }
    if (n[kind] >= (kind === 0 ? LOADS_PER_VISITOR_DAY : BEACONS_PER_VISITOR_DAY)) return false
    n[kind]++
    return true
  }
  const day = () => new Date(now()).toISOString().slice(0, 10)
  function visitor (ip, ua) {
    const d = day()
    if (d !== saltDay) { salt = daySalt(d); saltDay = d; seen.clear(); seenFull = false; names.clear(); embedded.clear(); appSeen.clear(); expire(); rehydrate(d) }
    return crypto.createHash('sha256').update(salt).update(String(ip)).update('\n').update(String(ua || '')).digest('hex').slice(0, 16)
  }
  /**
   * After a restart the same day (the salt read back from disk, so the pseudonyms are the same), the day's memory is
   * rebuilt from the day's own file (outside review, 10.12: every deploy reset it): which client name each pseudonym
   * sent (so its later calls keep their app label), which labels came from how many pseudonyms (sharedApp), which
   * embeds were written, and each visitor's rows against its cap. Only what the rows already hold; never an address,
   * which no row has. A new salt (a new day, or one that could not be read) starts empty, as it must.
   */
  function rehydrate (d) {
    if (!dir || !saltFromDisk) return
    const file = path.join(dir, `hits-${d}.jsonl`)
    let text = ''
    try {
      const st = fs.statSync(file)
      if (st.size > REHYDRATE_MAX_BYTES) { log(`[analytics] ${d}: the day's file is over ${REHYDRATE_MAX_BYTES} bytes; its labels start again after this restart`); return }
      text = fs.readFileSync(file, 'utf8')
    } catch { return }
    for (const l of text.split('\n')) {
      if (!l) continue
      let r = null
      try { r = JSON.parse(l) } catch { continue }
      if (!r || typeof r !== 'object') continue
      if (r.kind === 'embed') { if (typeof r.what === 'string' && typeof r.host === 'string' && embedded.size < EMBED_HOSTS_PER_DAY) embedded.add(r.what + ' ' + r.host); continue }
      if (typeof r.visitor !== 'string') continue
      if (r.kind === 'mcp' && typeof r.client === 'string' && r.client && (names.has(r.visitor) || names.size < VISITORS_MAX)) names.set(r.visitor, r.client)
      if ((r.kind === 'mcp' || r.kind === 'api') && typeof r.app === 'string' && r.app && r.app !== 'other' && !KNOWN_APPS.has(r.app)) {
        let s = appSeen.get(r.app)
        if (!s && appSeen.size < VISITORS_MAX) appSeen.set(r.app, s = new Set())
        if (s && s.size < APP_SHARED_BY) s.add(r.visitor)
      }
      const kind = r.kind === 'load' ? 0 : r.kind === 'view' || r.kind === 'hide' || r.kind === 'act' ? 1 : -1
      if (kind >= 0) { let n = seen.get(r.visitor); if (!n && seen.size < VISITORS_MAX) seen.set(r.visitor, n = [0, 0]); if (n) n[kind]++ }
    }
  }
  // Bytes written today, read from disk once per day so a restart continues the count.
  let sizeDay = null, size = 0, capped = false
  function write (row) {
    if (off) return
    try {
      const d = day()
      const file = path.join(dir, `hits-${d}.jsonl`)
      if (d !== sizeDay) {
        fs.mkdirSync(dir, { recursive: true })
        sizeDay = d; capped = false
        try { size = fs.statSync(file).size } catch { size = 0 }
        prune(d)
      }
      const line = JSON.stringify(row) + '\n'
      if (size + line.length > DAY_CAP_BYTES) { if (!capped) { capped = true; log(`[analytics] ${d} reached ${DAY_CAP_BYTES} bytes; not counting more today`) } return }
      fs.appendFileSync(file, line)
      size += line.length
      if (saltFailed && !saltWarned) { saltWarned = true; log(`[analytics] the day's salt cannot be kept on disk (${saltFailed}); a restart today starts new pseudonyms`) }
    } catch (e) { off = true; log(`[analytics] disabled: ${String(e && e.message || e).slice(0, 160)}`) }
  }
  function prune (today) {
    const cutoff = new Date(Date.parse(today + 'T00:00:00Z') - KEEP_DAYS * 86400e3).toISOString().slice(0, 10)
    for (const f of fs.readdirSync(dir)) {
      const m = /^hits-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f)
      if (m && m[1] < cutoff) fs.rmSync(path.join(dir, f), { force: true })
    }
  }
  /**
   * An agent for the 30-day count (apps/stocks-agent-count.mjs): asked only after the counter decided this is not us.
   * `checked`: the request ran a check (a check tool over MCP, a CHECK_ROUTES route), not only connected or listed.
   */
  const agent = (ip, headers, checked = false) => { try { onAgent(ip, String(headers['user-agent'] || ''), checked === true) } catch { /* the count never breaks a row */ } }
  if (timers) arm() // after day() exists
  const base = (ip, headers) => {
    const ua = String(headers['user-agent'] || '').slice(0, 300)
    const cc = String(headers['cf-ipcountry'] || '').toUpperCase()
    return { at: new Date(now()).toISOString(), visitor: visitor(ip, ua), ua_class: uaClass(ua), country: /^[A-Z]{2}$/.test(cc) && cc !== 'XX' ? cc : null }
  }
  return {
    /**
     * The server sent a page. `url`: the request's path with its query (req.url), read for its utm_source label only
     * (sourceLabel); the query itself is never written. A bot gets its crawler label (botLabel), never its user agent.
     */
    load (ip, headers, page, url = '') {
      if (off || ignored(ip, headers['user-agent'])) return
      const b = base(ip, headers)
      if (!underCap(b.visitor, 0)) return
      write({ kind: 'load', ...b, page, ref_host: loadRefHost(headers), src: sourceLabel(url), ...(b.ua_class === 'bot' ? { bot: botLabel(String(headers['user-agent'] || '').slice(0, 300)) } : {}) })
    },
    /** A beacon from the page; hit is parseHit()'s result. */
    hit (ip, headers, hit) { if (off || ignored(ip, headers['user-agent'])) return; const b = base(ip, headers); if (underCap(b.visitor, 1)) write({ kind: hit.event, ...b, ...hit }) },
    /**
     * An MCP request the server accepted: one row, after the answer. Only names the server itself defines are stored
     * (the method, the tool); anything else is "other". The client's own name is kept only as a short plain word.
     * Never the arguments. The network is the owner of the address's range, looked up in memory from a local table
     * (`network`, apps/stocks-asn.mjs createAsn().lookup): the label is written, the address is not.
     */
    mcp (ip, headers, raw, toolNames = [], reply = null) {
      if (off || ignored(ip, headers['user-agent'])) return
      let x = null
      // The message the route parsed, or a body to parse (one parse a request: outside review, 15.12).
      try { x = typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return }
      if (!x || Array.isArray(x) || typeof x.method !== 'string') return
      const method = MCP_METHODS.has(x.method) ? x.method : 'other'
      const tool = method === 'tools/call' ? (toolNames.includes(x.params?.name) ? x.params.name : 'other') : null
      const raw_client = method === 'initialize' && typeof x.params?.clientInfo?.name === 'string' ? x.params.clientInfo.name : null
      const client = raw_client && CLIENT.test(raw_client) ? raw_client : raw_client ? 'other' : null
      const b = base(ip, headers)
      if (client && (names.has(b.visitor) || names.size < VISITORS_MAX)) names.set(b.visitor, client)
      const app = sharedApp(appLabel({ name: client || names.get(b.visitor) || null, ua: headers['user-agent'] }), b.visitor)
      const verdicts = tool && VERDICT_TOOLS.includes(tool) ? cleanVerdicts(mcpVerdicts(reply)) : null
      let net = null
      try { const n = network(ip); net = typeof n === 'string' && NET.test(n) ? n : null } catch { net = null }
      const code = method === 'tools/call' ? mcpCodeOf(reply) : null
      const why = method === 'tools/call' ? mcpWhyOf(reply, toolNames) : {}
      const row = { kind: 'mcp', ...b, method, tool, client, app, net, ...(verdicts ? { verdicts } : {}), ...(code ? { code } : {}), ...why }
      hold(row.visitor, ip, net, client, method === 'tools/call')
      write(row)
      // A browser on the MCP endpoint is a page (our demo, the agent-test page), not an agent.
      // It ran a check only by calling a check tool: initialize, tools/list and the other tools are not one.
      if (uaClass(String(headers['user-agent'] || '')) !== 'browser') agent(ip, headers, method === 'tools/call' && VERDICT_TOOLS.includes(tool))
    },
    /**
     * A data route answered a program (/verify, /api/find, ...). A browser is the site itself or a person on it, already
     * counted as people, so it leaves no row here. Only the route name and how many addresses were checked are kept,
     * never the addresses or the query.
     */
    api (ip, headers, route, n = 1, verdicts = null) {
      if (off || !API_ROUTES.has(route)) return
      const ua = String(headers['user-agent'] || '')
      if (ignored(ip, ua) || uaClass(ua) === 'browser') return
      const v = cleanVerdicts(verdicts)
      const b = base(ip, headers)
      write({ kind: 'api', ...b, route, n: Math.max(1, Math.min(50, Number(n) || 1)), client: API_CLIENT(ua), app: sharedApp(appLabel({ ua }), b.visitor), ...(v ? { verdicts: v } : {}) })
      agent(ip, headers, CHECK_ROUTES.has(route))
    },
    /**
     * A page on another site loaded one of our images (EMBEDS). Only the host of the page that asked, from its Referer,
     * once per image, host and day: a count of sites, not of views (the CDN in front answers repeat loads itself). No
     * Referer, or our own site, writes nothing. No pseudonym, no country, no user agent.
     */
    embed (ip, headers, what) {
      if (off || !EMBEDS.includes(what) || ignored(ip, headers['user-agent'])) return
      const host = refererHost(headers.referer || headers.referrer)
      if (!host || OWN_HOST.test(host)) return
      visitor(ip, '') // turns the day over (and clears `embedded`) exactly as the other rows do
      const k = what + ' ' + host
      if (embedded.has(k) || embedded.size >= EMBED_HOSTS_PER_DAY) return
      embedded.add(k)
      write({ kind: 'embed', at: new Date(now()).toISOString(), what, host })
    },
    get disabled () { return off },
    /**
     * Today's MCP callers with their address, for the owner's /stats only (owner, 08.12): from memory, never from a
     * file, so it holds the UTC day so far or since the last restart, whichever is shorter. Only callers that called a
     * tool, as { name, ip, net, calls } with name the first one the caller sent ("(no name)" when none); `checker(name)`
     * leaves out the agents the Agents tab hides. Nothing here is written anywhere.
     */
    callersToday ({ checker = () => false } = {}) {
      expire()
      const d = day()
      const rows = []
      {
        for (const c of callers.values()) {
          if (!c.calls || c.names.some((n) => checker(n))) continue
          rows.push({ name: c.names[0] || '(no name)', ip: c.ip, net: c.net, calls: c.calls })
        }
      }
      rows.sort((a, b) => b.calls - a.calls)
      // restart: this process started during the day, so the list covers it from then only (the addresses are never
      // written anywhere, so a restart cannot read them back); the card says "(restart)" beside the time.
      return { day: d, since: new Date(Math.max(callersSince, startedAt)).toISOString(), restart: startedAt > Date.parse(d + 'T00:00:00Z'), callers: rows, dropped: callersDropped }
    },
    /** How many of today's client names, embedded hosts and callers' addresses are held in memory: for the tests, never the values themselves. */
    get held () { return { names: names.size, embeds: embedded.size, apps: appSeen.size, callers: callers.size } },
    /** Whether this requester leaves no row. Exported for the tests and for a check on the host. */
    ignored,
    /**
     * What the counter leaves out, for the dashboard: counts and a date, never an address. /stats is behind a
     * password, but an address written there would end up in a screenshot sooner or later, and the point of this
     * counter is that it holds none.
     */
    get ignoring () {
      return { configured: configured.entries.length, malformed: configured.bad, self: self.entries.length, unreadable: self.unreadable, since: IGNORING_SINCE }
    },
  }
}
