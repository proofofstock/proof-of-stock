// apps/landing-pay.test.mjs: the landing's paid-pass line (until 16.12 the "AI agents can now pay for themselves" block,
// whose three steps are now in docs/how-to/pay-per-call.md). It is shown only where paid passes are on (a page must not
// promise a payment path the server lacks), it sits in the agents section, it needs nothing the CSP forbids, and its
// figures, here and in the how-to, are the server's, not a second copy that drifts.
//
// Run: node apps/landing-pay.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, PAY_SECTION_RE, PAID_VERIFY_BATCH } from './stocks-web.mjs'
import { MAX_VERIFY_BATCH } from './stocks-mcp-http.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), css = read('./stocks-web/style.css'), server = read('./stocks-web.mjs'), howto = read('../docs/how-to/pay-per-call.md')
const block = (html.match(PAY_SECTION_RE) || [''])[0]

// Owner, 16.12: the block left the landing for the how-to; the landing keeps one line in the agents section, with the
// link. The three steps, the paid batch, the free tier and the settled payment are the how-to's now.
const steps = (howto.match(/## In three steps\n[\s\S]*?\n## /) || [''])[0]
console.log('the line on the page')
check('there is one paid-pass line, in the agents section, reachable as #pay', block && html.split(block).length === 2 && /<section class="agents sec" id="mcp"[\s\S]*?<p class="agent-pay" id="pay">[\s\S]*?<\/section>/.test(html) && html.split('id="pay"').length === 2 && !/<section class="pay/.test(html))
check('it needs nothing the CSP forbids: no inline style, script or handler', !/<script|<style|\sstyle=|\son[a-z]+=/.test(block))
check('every class it uses is styled', [...new Set([...block.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)))].every((c) => css.includes('.' + c)))
check('it links to the how-to', block.includes('href="docs/how-to/pay-per-call.md"'))
check('the price, the pass length and the pass rate are the how-to\'s', /0\.01 USDC/.test(block) && /0\.01 USDC/.test(howto) && /10-minute pass/.test(block) && /10-minute|10 minutes/.test(howto) && /ten times the rate/.test(block) && /600 units a minute/.test(howto))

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
check('it never promises calls a minute next to a batch size: the two are not reachable together', !/calls a minute/.test(steps + block))

console.log('shown only where passes are on')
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
check('with passes on, the landing shows the line', on.includes('id="pay"') && on.includes('can pay for itself'))
check('with passes off, the line is gone and the questions stay', !off.includes('id="pay"') && !off.includes('can pay for itself') && off.includes('id="faq"'))
check('the server cuts it by the block itself, not by a guess', server.includes('.replace(PAY_SECTION_RE, (block) => (x402.enabled ? block : \'\\n\')))'))
fs.rmSync(root, { recursive: true, force: true })

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
