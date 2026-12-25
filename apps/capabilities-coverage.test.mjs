// apps/capabilities-coverage.test.mjs: every public capability is said where people and agents look (owner, 27.11).
// The B20 transfer rules shipped and the landing did not say so; nothing in the tests looked. Here each capability must
// be one step from the landing page, and in the MCP registry's description (server.json) or in llms.txt. One step
// (the home cut, owner 24.12: the tool list and the builders' links left the landing for the docs): on the landing
// itself, or on a page the landing links, the docs' front page (docs/README.md, "More in Docs"), the tool reference
// (docs/reference/tools.md) or the footer columns every docs page carries (apps/stocks-nav.mjs):
//   - every MCP tool, by its name, as the server lists it (a new tool fails here until it is mentioned);
//   - every top-level route the kill switch guards (deployment/cloudflare/killswitch/logic.mjs BLOCKED): those are the
//     routes that answer a verdict, so a new one there fails here until it is mentioned;
//   - /tokenlist.json, /denylist.json, the agent test and the B20 transfer rules, by name.
// The routes under /api/ are held by apps/api-page.test.mjs (every documented route has a card on /api), and the tool
// descriptions by apps/mcp-site-tools.test.mjs; this test does not repeat them.
//
// Run: node apps/capabilities-coverage.test.mjs
import fs from 'node:fs'
import { toolsFor } from './stocks-mcp-http.mjs'
import { llmsTxt, loadDocs } from './stocks-web.mjs'
import { TOKEN_LIST_PATH } from './stocks-tokenlist.mjs'
import { FOOT_COLUMNS } from './stocks-nav.mjs'
import { LANDING_FOOT_IDS } from './stocks-landing-foot.mjs'
import { DENYLIST_PATH } from './stocks-denylist.mjs'
import { BLOCKED } from '../deployment/cloudflare/killswitch/logic.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html')
const description = JSON.parse(read('../server.json')).description
const llms = llmsTxt(loadDocs(), 'https://proofofstock.com', '0.0.0')
// The landing's links are relative to the site's root ("tokenlist.json"); llms.txt names full URLs.
// The landing's footer row is written in by the server from the columns (apps/stocks-landing-foot.mjs), so its links
// count; the rest of the columns are not on the landing since 23.12 and do not.
const footLinks = FOOT_COLUMNS.flatMap((c) => c.links).filter((l) => LANDING_FOOT_IDS.includes(l.id))
const footHrefs = footLinks.map((l) => l.href)
const footTitles = footLinks.map((l) => l.title || '').join(' ')
const linked = (route) => html.includes(`href="${route.slice(1)}"`) || html.includes(`href="${route}"`) || footHrefs.includes(route.slice(1)) || footTitles.includes(route + ':')
const outside = (s) => description.includes(s) || llms.includes(s)
// One step from the landing: the pages it links. Each must really be linked from it, or it is not one step.
const docsHome = read('../docs/README.md'), toolsRef = read('../docs/reference/tools.md')
const allFoot = FOOT_COLUMNS.flatMap((c) => c.links)
const oneStep = (route) => linked(route) || docsHome.includes(route) || docsHome.includes(route.slice(1)) || allFoot.some((l) => l.href === route.slice(1) || (l.title || '').startsWith(route + ':'))
const landingLinks = (href) => html.includes(`href="${href}"`)
check('the landing links the docs\' front page and the tool reference, the pages one step away', landingLinks('docs/') && landingLinks('docs/reference/tools.md'))

console.log('every MCP tool, by its name')
{
  const tools = toolsFor(24).map((t) => t.name)
  check('the server lists its tools (the parse found them)', tools.length >= 11, tools.join(' '))
  const offLanding = tools.filter((n) => !html.includes(n) && !toolsRef.includes('`' + n + '`'))
  check('each tool is named on the landing page or in the tool reference it links', offLanding.length === 0, offLanding.join(', '))
  const offOutside = tools.filter((n) => !outside(n))
  check('...and in server.json\'s description or llms.txt', offOutside.length === 0, offOutside.join(', '))
}

console.log('every route the kill switch guards')
{
  // BLOCKED is one regex; its top-level names are the alternatives of its first group, plus /mcp and /agent-test.
  const src = BLOCKED.source
  const first = ((src.match(/\^\\\/\(\?:([^)]*)\)/) || [])[1] || '').split('|').map((s) => '/' + s.replace(/\\\./g, '.'))
  const others = [...src.matchAll(/\^\\\/([a-z-]+)\(\?:\\\/\|\$\)|\^\\\/([a-z-]+)\\\//g)].map((m) => '/' + (m[1] || m[2])).filter((r) => r !== '/api')
  const routes = [...new Set([...first, ...others])]
  check('the parse found the guarded routes', routes.length >= 6 && routes.includes(TOKEN_LIST_PATH) && routes.includes(DENYLIST_PATH) && routes.includes('/mcp') && routes.includes('/agent-test'), routes.join(' '))
  const offLanding = routes.filter((r) => !oneStep(r) && !html.includes(r) && !(r === '/mcp' && html.includes('__MCP_URL__')))
  check('each is named or linked on the landing page, or one step from it', offLanding.length === 0, offLanding.join(', '))
  const offOutside = routes.filter((r) => !llms.includes('https://proofofstock.com' + r) && !outside(r))
  check('...and in llms.txt', offOutside.length === 0, offOutside.join(', '))
}

console.log('the capabilities the owner named, 27.11')
{
  check('/tokenlist.json: one step from the landing and named in llms.txt', oneStep(TOKEN_LIST_PATH) && llms.includes('https://proofofstock.com' + TOKEN_LIST_PATH))
  // Every other page carries the full footer columns (apps/stocks-nav.mjs), not the landing's short row: there the
  // token list is a link and the badge link names its route.
  const allLinks = FOOT_COLUMNS.flatMap((c) => c.links)
  check('the other pages\' footer links the token list and names /badge.svg on its badge link', allLinks.some((l) => l.href === TOKEN_LIST_PATH.slice(1)) && allLinks.some((l) => (l.title || '').startsWith('/badge.svg:')))
  check('/denylist.json: one step from the landing and named in llms.txt', oneStep(DENYLIST_PATH) && llms.includes('https://proofofstock.com' + DENYLIST_PATH))
  check('the agent test: one step from the landing and named in llms.txt', oneStep('/agent-test') && /\[Agent test\]\(https:\/\/proofofstock\.com\/agent-test\)/.test(llms))
  // The landing says it among what we check, in plain words; outside, the registry's description says "transfer rules"
  // and llms.txt names B20.
  // Since 23.12 the checks are on the methodology page; the landing says it in its first question's answer.
  const checks = (html.match(/<details class="qa">\s*<summary>Is it safe to buy what you verify\?<\/summary>\s*<p>[^\n]*<\/p>/) || [''])[0]
  check('the B20 transfer rules: in what the landing checks, with what the chain can say (open, restricted or paused)', /transfer rules \(B20\)/.test(checks) && /open, restricted or paused/.test(checks))
  check('...and in server.json\'s description or llms.txt', /transfer rules/.test(description) || /B20/.test(llms))
}

console.log('the first screen says the check and the simulated buy, not only "real or fake"')
{
  // Hero C (23.12): the line under the headline says the check and the dry run; the evidence card beside it reads the
  // issuer list.
  const lede = (html.match(/<p class="hero-run">([\s\S]*?)<\/p>/) || [])[1] || ''
  check('the lede names the check against the issuer\'s list and the simulated buy', /^Verify the token, /.test(lede) && /dry-run the swap before anything is signed/.test(lede) && /<!--hero-ev-->/.test(html), lede)
  check('server.json says the pre-trade layer, names check_before_buy (owner, 15.12), the issuer proof, the quote and the dry run within the registry\'s 100 characters (owner, 09.12)', description.length <= 100 && /^Pre-trade layer for agents/.test(description) && /\bcheck_before_buy\b/.test(description) && /issuer proof/.test(description) && /quote/.test(description) && /dry-run/.test(description) && /Base/.test(description) && /Robinhood Chain/.test(description), description.length + ' ' + description)
}

{
  // Owner, 20.12 (option B): an agent sees where a wallet it passes goes, where it types it, before the call.
  const all = toolsFor(24)
  const w = (n) => all.find((t) => t.name === n)?.inputSchema?.properties?.wallet?.description || ''
  const sim = all.find((t) => t.name === 'simulate_buy')?.description || ''
  const says = (d) => /sent to KyberSwap's swap builder and the chain's node for this one answer and kept nowhere/.test(d) && /leave it out and no address leaves this server/.test(d)
  check('the wallet input of simulate_buy and check_before_buy says it goes to KyberSwap and the node, is kept nowhere, and that leaving it out sends no address',
    says(w('simulate_buy')) && says(w('check_before_buy')) && /KyberSwap's swap builder \(the aggregator\) and the node for this one answer and is kept nowhere; without a wallet no address leaves this server/.test(sim), JSON.stringify([w('simulate_buy'), w('check_before_buy')]))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
