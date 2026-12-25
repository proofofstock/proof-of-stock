// apps/landing-pay.test.mjs: the paid pass and the landing (until 16.12 the "AI agents can now pay for themselves" block,
// whose three steps are in docs/how-to/pay-per-call.md; until the home cut of 24.12 one line in the agents section).
// The line left with the home cut (owner): its #pay is a stub in the agents section that app.js sends to the how-to, so
// an old link lands on the pass, and no landing, passes on or off, promises a payment path. The how-to's figures are the
// server's, not a second copy that drifts.
//
// Run: node apps/landing-pay.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, PAID_VERIFY_BATCH } from './stocks-web.mjs'
import { MAX_VERIFY_BATCH } from './stocks-mcp-http.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), server = read('./stocks-web.mjs'), howto = read('../docs/how-to/pay-per-call.md'), app = read('./stocks-web/app.js')
const block = (html.match(/<span class="old-anchor" id="pay"[^>]*><\/span>/) || [''])[0]

// Owner, 16.12: the block left the landing for the how-to, one line staying; the home cut (owner, 24.12) took that line.
const steps = (howto.match(/## In three steps\n[\s\S]*?\n## /) || [''])[0]
console.log('the place on the page')
check('#pay is one empty stub in the agents section, and no pass line or pass block is on the page', block && html.split('id="pay"').length === 2 && /<section class="agents sec" id="mcp"[\s\S]*?<span class="old-anchor" id="pay" data-moved="docs\/how-to\/pay-per-call\.md"><\/span>[\s\S]*?<\/section>/.test(html) && !/class="agent-pay"|<section class="pay/.test(html) && !/can pay for itself/.test(html))
check('it needs nothing the CSP forbids: no inline style, script or handler', !/<script|<style|\sstyle=|\son[a-z]+=/.test(block))
check('an old link to #pay is sent to the how-to by the stub, and the how-to is the one app.js names for it', /data-moved="docs\/how-to\/pay-per-call\.md"/.test(block) && /pay: 'docs\/how-to\/pay-per-call\.md'/.test(app) && fs.existsSync(new URL('../docs/how-to/pay-per-call.md', import.meta.url)))
check('the price, the pass length and the pass rate are in the how-to', /0\.01 USDC/.test(howto) && /10-minute|10 minutes/.test(howto) && /600 units a minute/.test(howto))

console.log('the three steps, in the how-to')
check('the how-to carries the three steps the landing used to show', /1\. \*\*Ask\.\*\*[^\n]*402 Payment Required/.test(steps) && /2\. \*\*Pay\.\*\*[^\n]*0\.01 USDC/.test(steps) && /3\. \*\*Get\.\*\*[^\n]*10 minutes at ten times the free limit/.test(steps))
check('...and the settled transaction on BaseScan', /\(https:\/\/basescan\.org\/tx\/0x[0-9a-f]{64}\)/.test(steps))
check(`the paid batch it names is the server's (${PAID_VERIFY_BATCH})`, steps.includes(`batches of up to ${PAID_VERIFY_BATCH} addresses`))
// The limit is in units (60 a minute); a batch of n costs ceil(n/10) (docs/reference/http-api.md). "50 a call" and
// "60 calls a minute" are each true but not together (an outside test, 20.11: the 13th batch of 50 was a 402), so the
// page names what a minute really buys: whole batches of the largest free size.
const batchUnits = Math.ceil(MAX_VERIFY_BATCH / 10)
check('the free batch cost is the one the reference states', /Costs ⌈n\/10⌉ units of the rate limit/.test(read('../docs/reference/http-api.md')))
const perMinute = Number((server.match(/export const FREE_PER_MINUTE = (\d+)/) || [])[1])
const perMinuteAddresses = Math.floor(perMinute / batchUnits) * MAX_VERIFY_BATCH
check(`the free tier is what a minute really buys: up to ${perMinuteAddresses} addresses, ${MAX_VERIFY_BATCH} per call`, perMinute > 0 && steps.includes(`up to ${perMinuteAddresses} addresses a minute, ${MAX_VERIFY_BATCH} per call`))
check('it never promises calls a minute next to a batch size: the two are not reachable together', !/calls a minute/.test(steps))

console.log('no landing promises a payment path, passes on or off')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-pay-'))
const fake = () => ({ enabled: true, wallet: '0x' + '02'.repeat(20), priceUsd: 0.01, passMinutes: 10, passRate: 600, description: 'a pass',
  pausedUntil: () => 0, passActive: () => false, passRateOf: () => null, accepts: () => null, purchase: async () => ({ ok: false }) })
const page = async (x402Module) => {
  const app = createStocksWeb({ listLocks: false, roots: { base: path.join(root, 'b'), robinhood: path.join(root, 'r') }, fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module })
  const { port } = await app.start(0, '127.0.0.1')
  try { return await (await fetch(`http://127.0.0.1:${port}/stocks/`)).text() } finally { await app.stop() }
}
const on = await page(fake), off = await page(null)
check('with passes on, the landing keeps the stub and shows no pass line', on.includes('id="pay" data-moved=') && !on.includes('can pay for itself') && on.includes('id="faq"'))
check('with passes off, the same: the stub, no pass line, and the questions stay', off.includes('id="pay" data-moved=') && !off.includes('can pay for itself') && off.includes('id="faq"'))
check('the server cuts nothing by the pass switch any more: there is nothing to cut', !/PAY_SECTION_RE|agent-pay/.test(server))
fs.rmSync(root, { recursive: true, force: true })

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
