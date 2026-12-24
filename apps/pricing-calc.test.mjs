// @ts-check
// apps/pricing-calc.test.mjs: the cost calculator on /pricing (apps/stocks-web/pricing.js, owner's v4 with its fixes,
// 22.12). The script reads every figure from the page; this runs the very file twice:
//   - its estimate() alone, on the server's constants and on odd figures no constant has (so a figure copied into the
//     script could not pass): the free / pass / talk thresholds, token checks one by one unless their batch toggle is
//     ticked (then ceil(n / ADDRESSES_PER_UNIT) units, batches of up to MAX_VERIFY_BATCH), wallet scans metered at
//     SCAN_UNITS like any call (the server's limitGate charges them so) and held to the per-caller node ceiling of the
//     chains asked, passes bought for the busy hours only, several addresses with the wallets they need and the 30-day
//     key compared, and "≈ $" money;
//   - on the form the server renders, as the page runs it: hidden until the script shows it, the words it writes for
//     each case, the zone it colours, and with passes off on the server no pass is ever offered.
// The ceiling itself, scanCapOf, is held to the scans' node budget (createScanBudget's clientCap) and chainCalls.
// The script is typed (tsc --checkJs --strict, as motion.js is); the check needs the devDependency typescript and says
// SKIP without it, unless POS_TYPES_TEST=required (CI). This file and the page's other new tests carry // @ts-check.
//
// Run: node apps/pricing-calc.test.mjs
import fs from 'node:fs'
import vm from 'node:vm'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { pricingPage, kindsOf, scanCapOf } from './stocks-pricing-page.mjs'
import { FREE_PER_MINUTE, PASSPORT_UNITS, SIMULATE_UNITS, SIMULATE_WALLET_UNITS } from './stocks-web.mjs'
import { MAX_VERIFY_BATCH, ADDRESSES_PER_UNIT } from './stocks-mcp-http.mjs'
import { SOLD_UNITS_PER_MINUTE } from './partner-keys.mjs'
import { SCAN_UNITS, SCAN_NODE_CALLS_PER_MIN, SCAN_CLIENT_SHARE, createScanBudget, chainCalls } from './stocks-wallet-scan.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const JS = fs.readFileSync(new URL('./stocks-web/pricing.js', import.meta.url), 'utf8')
/**
 * The script's arithmetic, as it hands it to a sandbox that gives it `module`.
 * @typedef {{ estimate: (input: object, F: object) => any, money: (v: number) => string, markerAt: (u: number, F: object) => number, markerOf: (e: object, F: object) => number, scanWords: (e: object, unitsPerScan: number, chain: string | undefined, F: object) => { verdict: string, note: string } }} Lib
 */
const lib = /** @type {Lib} */ ((() => { const module = /** @type {{ exports: any }} */ ({ exports: null }); vm.runInContext(JS, vm.createContext({ module, Math, Number, String, Boolean })); return module.exports })())

console.log('the wallet-scan ceiling')
{
  const clientCap = createScanBudget().clientCap
  check('the node budget a caller may hold is SCAN_CLIENT_SHARE of SCAN_NODE_CALLS_PER_MIN', clientCap === Math.floor(SCAN_NODE_CALLS_PER_MIN * SCAN_CLIENT_SHARE), String(clientCap))
  // Lists the size the scan module's own notes give (about five hundred tokens on Base, two hundred on Robinhood Chain).
  const perChain = [chainCalls(500), chainCalls(200)]
  check('scanCapOf: that budget over the calls of a scan of both chains, rounded down', scanCapOf(clientCap, perChain) === Math.floor(clientCap / (perChain[0] + perChain[1])), String(scanCapOf(clientCap, perChain)))
  check('...never below one (a caller holding nothing always gets one scan), and null with a list not read',
    scanCapOf(clientCap, [clientCap * 3]) === 1 && scanCapOf(clientCap, [chainCalls(500), null]) === null && scanCapOf(clientCap, []) === null)
}

console.log('estimate(), on the constants')
const pass = { priceUsd: 0.01, passMinutes: 10, passRate: 600, cooldownMinutes: 5 }
// Lists of these sizes are read, so the ceiling is a number here.
const cap = /** @type {number} */ (scanCapOf(createScanBudget().clientCap, [chainCalls(500), chainCalls(200)]))
const F = { free: FREE_PER_MINUTE, passRate: pass.passRate, passUsd: pass.priceUsd, passMinutes: pass.passMinutes, passCooldown: pass.cooldownMinutes, maxBatch: MAX_VERIFY_BATCH, perUnit: ADDRESSES_PER_UNIT, scanCap: cap }
/** @type {Record<string, { key: string, label: string, units: number, batch?: boolean, scan?: boolean, walletUnits?: number }>} */
const kinds = Object.fromEntries(kindsOf({ passportUnits: PASSPORT_UNITS, simulateUnits: SIMULATE_UNITS, simulateWalletUnits: SIMULATE_WALLET_UNITS, scanUnits: SCAN_UNITS }).map((k) => [k.key, k]))
/**
 * @param {string} key @param {number} calls @param {number} [hours] @param {object} [f] @param {boolean} [wallet]
 * @param {{ batch?: boolean, chain?: string, several?: boolean, addresses?: number }} [o]
 */
const est = (key, calls, hours = 4, f = F, wallet = false, o = {}) => lib.estimate({ calls, hours, units: wallet ? /** @type {number} */ (kinds[key].walletUnits) : kinds[key].units, batch: Boolean(kinds[key].batch && o.batch), scan: Boolean(kinds[key].scan), chain: o.chain || 'both', several: Boolean(o.several), addresses: o.addresses || 2 }, f)
{
  check('four choices: token checks 1, passports, simulated buys with a "with a wallet" toggle, wallet scans, each at the limiter\'s units',
    Object.values(kinds).map((k) => `${k.label}:${k.units}${k.walletUnits ? '/' + k.walletUnits : ''}`).join() === `Token checks:1,Passports:${PASSPORT_UNITS},Simulated buys:${SIMULATE_UNITS}/${SIMULATE_WALLET_UNITS},Wallet scans:${SCAN_UNITS}`)
  const atFree = Math.floor(FREE_PER_MINUTE / SIMULATE_UNITS)
  check('simulated buys up to the free limit are free; one more a minute needs the pass', est('simulate', atFree).zone === 'free' && est('simulate', atFree + 1).zone === 'pass')
  const atPass = Math.floor(pass.passRate / SIMULATE_UNITS)
  check('up to the pass\'s rate is the pass; past it, talk to us', est('simulate', atPass).zone === 'pass' && est('simulate', atPass + 1).zone === 'talk' && est('simulate', atPass + 1).day === null)
  const atPassW = Math.floor(pass.passRate / SIMULATE_WALLET_UNITS)
  check('...with a wallet, at its own units', est('simulate', atPassW, 4, F, true).zone === 'pass' && est('simulate', atPassW + 1, 4, F, true).zone === 'talk' && est('simulate', atPassW + 1, 4, F, true).units === (atPassW + 1) * SIMULATE_WALLET_UNITS)
  const e = est('simulate', 20, 4)
  check('a pass for every busy stretch: 4 hours of 10-minute passes is 24 passes, a day\'s and a month\'s cost from them', e.passes === 4 * 60 / pass.passMinutes && e.day === Math.round(e.passes * pass.priceUsd * 1e6) / 1e6 && e.month === Math.round(e.day * 30 * 1e6) / 1e6, JSON.stringify(e))
  check('...and the money reads "≈ $0.24" a day, always in cents ("≈ $43.20", never "≈ $43"); free reads "$0"', lib.money(e.day) === '≈ $0.24' && lib.money(0) === '$0' && lib.money(14.4) === '≈ $14.40' && lib.money(43.2) === '≈ $43.20')
  // 24.12, an outside test: batching token checks silently made 61 a minute cheaper than 60, and no paid result reachable.
  const t60 = est('check', FREE_PER_MINUTE), t61 = est('check', FREE_PER_MINUTE + 1), t120 = est('check', 120)
  check('token checks are counted one by one by default: up to the free limit free, one more a pass, 120 a minute 120 units', t60.zone === 'free' && t60.units === FREE_PER_MINUTE && t61.zone === 'pass' && t61.units === FREE_PER_MINUTE + 1 && t120.zone === 'pass' && t120.units === 120 && t120.batched === false, JSON.stringify([t61, t120]))
  const b120 = est('check', 120, 4, F, false, { batch: true }), b20 = est('check', 20, 4, F, false, { batch: true })
  check('...in batches (the toggle): ceil(n / ADDRESSES_PER_UNIT) units a minute, whatever the count', b120.batched === true && b120.units === Math.ceil(120 / ADDRESSES_PER_UNIT) && b120.zone === 'free' && b20.batched === true && b20.units === Math.ceil(20 / ADDRESSES_PER_UNIT), JSON.stringify(b120))
  check('...a batch is at most MAX_VERIFY_BATCH addresses, ADDRESSES_PER_UNIT to a unit: 120 a minute fits in batches the limiter takes', MAX_VERIFY_BATCH % ADDRESSES_PER_UNIT === 0 && Math.ceil(120 / MAX_VERIFY_BATCH) * Math.ceil(MAX_VERIFY_BATCH / ADDRESSES_PER_UNIT) >= b120.units)
  check('...the batch toggle only ever counts for token checks', est('passport', 30, 4, F, false, { batch: true }).batched === false)
  // 23.12, an outside test of the live page: past the scan ceiling the demand was cut to the ceiling and priced as if a
  // pass served it all. Now the demand is shown whole, and what no one can serve is talk to us, never priced.
  const s = est('scan', 30)
  check(`wallet scans past the per-caller ceiling (${cap} a minute): the demand whole, how many can run, talk to us, no price`, s.capped === true && s.served === cap && s.units === 30 * SCAN_UNITS && s.zone === 'talk' && s.day === null && s.month === null && est('scan', cap).capped === false, JSON.stringify(s))
  // The server meters a scan like any call (POST /api/scan_wallet goes through limitGate with SCAN_UNITS), so the
  // calculator does too: only the node's ceiling is the scan's own.
  const freeScans = Math.floor(FREE_PER_MINUTE / SCAN_UNITS), noCap = { ...F, scanCap: null }
  check('a wallet scan is metered at SCAN_UNITS: as many as fit in the free minute are free, one more needs the pass', est('scan', freeScans, 4, noCap).zone === 'free' && est('scan', freeScans + 1, 4, noCap).zone === 'pass' && est('scan', freeScans + 1, 4, noCap).day !== 0)
  check('...a node ceiling under the free scans: within it free, past it talk to us with the one that can run, paid or not', est('scan', 1, 4, { ...F, scanCap: 1 }).zone === 'free' && [4, 30, 120].every((n) => est('scan', n, 4, { ...F, scanCap: 1 }).zone === 'talk' && est('scan', n, 4, { ...F, scanCap: 1 }).served === 1))
  // The outside test's case: a ceiling of six scans a minute for both chains, over the free scans, and one chain alone more.
  const six = { ...F, scanCap: 6, scanCapBase: 9, scanCapRobinhood: 18 }
  const s5 = est('scan', 5, 24, six), s7 = est('scan', 7, 24, six), s120 = est('scan', 120, 24, six)
  check('a ceiling of 6 (over the free scans): 5 scans a minute is a pass, priced for the busy hours', s5.zone === 'pass' && s5.units === 5 * SCAN_UNITS && s5.capped === false && s5.day === Math.round(Math.ceil(24 * 60 / pass.passMinutes) * pass.priceUsd * 1e6) / 1e6, JSON.stringify(s5))
  check('...7 scans a minute: the 7 × units shown, 6 can run, talk to us, never a pass price', s7.zone === 'talk' && s7.units === 7 * SCAN_UNITS && s7.served === 6 && s7.day === null, JSON.stringify(s7))
  check('...120 scans a minute: the same, 1800 units of demand never cut to the ceiling', s120.zone === 'talk' && s120.units === 120 * SCAN_UNITS && s120.served === 6 && s120.day === null, JSON.stringify(s120))
  // 24.12, an outside test: one chain alone has its own, higher ceiling, so the chain chosen decides.
  const r7 = est('scan', 7, 24, six, false, { chain: 'robinhood' }), b10 = est('scan', 10, 24, six, false, { chain: 'base' })
  check('...one chain alone, its own ceiling: 7 scans of Robinhood Chain (18) a pass, priced; 10 of Base (9) talk to us, 9 can run', r7.zone === 'pass' && r7.day === s5.day && r7.cap === 18 && b10.zone === 'talk' && b10.served === 9 && b10.cap === 9, JSON.stringify([r7, b10]))
  const server = fs.readFileSync(new URL('./stocks-web.mjs', import.meta.url), 'utf8')
  check('the server charges a scan its units of the minute: POST /api/scan_wallet goes through limitGate with SCAN_UNITS', /async function routeScanWallet[\s\S]*?await limitGate\(req, res, \{ units: SCAN_UNITS,/.test(server))
  check('with no ceiling known (a list not read), scans are counted as asked', est('scan', 30, 4, { ...F, scanCap: null }).capped === false && est('scan', 30, 4, { ...F, scanCap: null }).served === 30)
  const m = [1, 30, 59, 60, 61, 200, 599, 600, 601, 5000].map((u) => lib.markerAt(u, F))
  check('the meter\'s marker only moves right as units grow, and stays inside the bar', m.every((x, i) => x > 0 && x < 100 && (i === 0 || x >= m[i - 1])), JSON.stringify(m))
  check('...and scans past their ceiling put it in "talk to us" with the verdict, whatever their units (24.12)', lib.markerOf(s7, F) > 80 && lib.markerAt(s7.units, F) < 80 && lib.markerOf(s5, F) === lib.markerAt(s5.units, F), `${lib.markerOf(s7, F)} ${lib.markerAt(s7.units, F)}`)
  // From several addresses: each pays its own passes, and a wallet keeps passMinutes / cooldown of them paid.
  const p3 = est('simulate', 20, 4, F, false, { several: true, addresses: 3 }), p5 = est('simulate', 20, 4, F, false, { several: true, addresses: 5 })
  check('several addresses: the passes and the money are all of them, and a wallet keeps passMinutes / cooldown addresses paid', p3.n === 3 && p3.day === Math.round(24 * 3 * pass.priceUsd * 1e6) / 1e6 && p3.keeps === Math.floor(pass.passMinutes / pass.cooldownMinutes) && p3.wallets === Math.ceil(3 / p3.keeps) && p5.wallets === Math.ceil(5 / p5.keeps), JSON.stringify(p3))
}

console.log('estimate(), on figures no constant has')
{
  const odd = { free: 37, passRate: 411, passUsd: 0.037, passMinutes: 13, passCooldown: 4, maxBatch: 30, perUnit: 7, scanCap: 3 }
  check('the free limit is the page\'s, not 60', est('passport', 12, 4, odd).zone === 'free' && est('passport', 13, 4, odd).zone === 'pass')
  check('the pass\'s rate is the page\'s, not 600', est('simulate', 41, 4, odd).zone === 'pass' && est('simulate', 42, 4, odd).zone === 'talk')
  const e = est('simulate', 10, 5, odd)
  check('the pass\'s minutes and price are the page\'s', e.passes === Math.ceil(5 * 60 / 13) && e.day === Math.round(Math.ceil(5 * 60 / 13) * 0.037 * 1e6) / 1e6, JSON.stringify(e))
  check('the scan ceiling is the page\'s', est('scan', 10, 4, odd).served === 3 && est('scan', 3, 4, odd).capped === false)
  check('batched checks past a small free limit can still need the pass', est('check', 120, 4, odd, false, { batch: true }).batched === true && est('check', 120, 4, { ...odd, free: 5 }, false, { batch: true }).zone === 'pass')
  check('the addresses a unit are the page\'s, not 10', est('check', 120, 4, odd, false, { batch: true }).units === Math.ceil(120 / 7))
  check('the wallet pacing is the page\'s: 13-minute passes every 4 minutes keep 3 addresses a wallet', est('simulate', 10, 5, odd, false, { several: true, addresses: 5 }).keeps === 3 && est('simulate', 10, 5, odd, false, { several: true, addresses: 5 }).wallets === 2)
  check('with no pass sold, past free is talk to us', est('simulate', 4, 4, { ...odd, passRate: null }).zone === 'talk')
}

/**
 * The form as the page renders it, as elements the script can read and write.
 * @param {string} html
 * @returns {{ form: any, parts: Record<string, any>, radios: any[], segs: any[], asides: any[], wallet: any, batch: any, chain: any, addresses: any, set: (key: string, n: number, h?: number, several?: boolean, wallet?: boolean, o?: { batch?: boolean, chain?: string, addresses?: number }) => void, hiddenBefore: boolean, rule: { hidden: boolean } }}
 */
function load (html) {
  const tag = (html.match(/<form class="pr-calc-form"[^>]*>/) || [''])[0]
  const attrs = Object.fromEntries([...tag.matchAll(/(data-[a-z-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? '']))
  const radios = [...html.matchAll(/<input type="radio" name="kind" value="([a-z]+)" data-units="(\d+)"( data-batch)?( data-scan)?( data-node)?(?: data-units-wallet="(\d+)")?( checked)?>/g)]
    .map((m) => /** @type {any} */ ({ key: m[1], checked: Boolean(m[7]), getAttribute: (/** @type {string} */ n) => n === 'value' ? m[1] : n === 'data-units' ? m[2] : n === 'data-units-wallet' ? (m[6] ?? null) : null, hasAttribute: (/** @type {string} */ n) => (n === 'data-batch' && Boolean(m[3])) || (n === 'data-scan' && Boolean(m[4])) || (n === 'data-node' && Boolean(m[5])) || (n === 'data-units-wallet' && Boolean(m[6])) }))
  // Mocks of the DOM the script touches: typed as the loose objects they are.
  const el = () => /** @type {any} */ ({ textContent: '', attrs: {}, style: {}, setAttribute (/** @type {string} */ k, /** @type {unknown} */ v) { this.attrs[k] = String(v) } })
  const parts = Object.fromEntries(['calls', 'hours', 'units', 'day', 'month', 'dayK', 'monthK', 'fit', 'note', 'result', 'marker'].map((k) => [k, el()]))
  const segs = [...html.matchAll(/data-seg="([a-z]+)"/g)].map((m) => { const s = /** @type {any} */ ({ seg: m[1], on: false, getAttribute: () => m[1] }); s.classList = { toggle: (/** @type {string} */ c, /** @type {boolean} */ v) => { s.on = v } }; return s })
  const asides = [...html.matchAll(/<p class="pr-fit-aside" data-aside="([a-z]+)" hidden>([^<]*)<\/p>/g)].map((m) => /** @type {any} */ ({ kind: m[1], text: m[2], hidden: true, getAttribute: () => m[1] }))
  // Slider 2's label: its two wordings are the page's (data-k, data-k-batch).
  const kAttrs = Object.fromEntries([...(/<span data-calc-calls-k ([^>]*)>/.exec(html)?.[1] || '').matchAll(/(data-k(?:-batch)?)="([^"]*)"/g)].map((m) => [m[1], m[2]]))
  parts.callsK = /** @type {any} */ ({ textContent: '', getAttribute: (/** @type {string} */ n) => kAttrs[n] ?? null })
  const calls = { value: '20' }, hours = { value: '4' }
  const box = (/** @type {string} */ name) => html.includes(`name="${name}"`) ? { checked: false, value: '', disabled: new RegExp(`name="${name}" disabled`).test(html) } : null
  const wallet = box('wallet'), batch = box('batch'), several = box('several')
  const sel = (/** @type {string} */ name) => { const m = new RegExp(`<select name="${name}"( disabled)?>(<option value="([a-z0-9]+)">)`).exec(html); return m ? { value: m[3], disabled: Boolean(m[1]) } : null }
  const chain = sel('chain'), addresses = sel('addresses')
  /** @type {Record<string, any>} */
  const listeners = {}
  const rule = { hidden: false }
  const form = /** @type {any} */ ({
    hidden: / hidden>$/.test(tag),
    getAttribute: (/** @type {string} */ n) => n in attrs ? attrs[n] : null,
    addEventListener: (/** @type {string} */ t, /** @type {() => void} */ f) => { listeners[t] = f },
    querySelectorAll: (/** @type {string} */ q) => q === '[data-seg]' ? segs : q === '[data-aside]' ? asides : [],
    querySelector: (/** @type {string} */ q) => /** @type {Record<string, any>} */ ({ '#calc-calls': calls, '#calc-hours': hours, '[data-calc-result]': parts.result, '[data-calc-marker]': parts.marker, '[data-calc-calls]': parts.calls, '[data-calc-calls-k]': parts.callsK, '[data-calc-hours]': parts.hours, '[data-calc-units]': parts.units,
      '[data-calc-day]': parts.day, '[data-calc-month]': parts.month, '[data-calc-day-k]': parts.dayK, '[data-calc-month-k]': parts.monthK, '[data-calc-fit]': parts.fit, '[data-calc-note]': parts.note,
      'input[name=wallet]': wallet, 'input[name=batch]': batch, 'input[name=several]': several, 'select[name=chain]': chain, 'select[name=addresses]': addresses })[q] ?? (q === 'input[name=kind]:checked' ? radios.find((r) => r.checked) || null : null),
  })
  const hiddenBefore = form.hidden
  vm.runInContext(JS, vm.createContext({ document: /** @type {any} */ ({ querySelector: (/** @type {string} */ q) => (q === 'form[data-calc]' ? form : q === '[data-calc-rule]' ? rule : null) }), Math, Number, String, Boolean }))
  /** @param {string} key @param {number} n @param {number} [h] @param {boolean} [many] @param {boolean} [withWallet] @param {{ batch?: boolean, chain?: string, addresses?: number }} [o] */
  const set = (key, n, h = 4, many = false, withWallet = false, o = {}) => {
    radios.forEach((r) => { r.checked = r.key === key }); if (several) several.checked = many; if (wallet) wallet.checked = withWallet; if (batch) batch.checked = Boolean(o.batch)
    if (chain) chain.value = o.chain || 'both'; if (addresses) addresses.value = String(o.addresses || 2)
    calls.value = String(n); hours.value = String(h); listeners.input()
  }
  return { form, parts, radios, segs, asides, wallet, batch, chain, addresses, set, hiddenBefore, rule }
}
const L = { freePerMinute: FREE_PER_MINUTE, passportUnits: PASSPORT_UNITS, simulateUnits: SIMULATE_UNITS, simulateWalletUnits: SIMULATE_WALLET_UNITS, scanUnits: SCAN_UNITS, maxBatch: MAX_VERIFY_BATCH, paidBatch: 150, addressesPerUnit: ADDRESSES_PER_UNIT }
/**
 * @param {typeof L} limits @param {typeof pass | null} p @param {number | null} [both] @param {{ usd: number, path: string } | null} [keySale]
 * @param {number | null} [base] @param {number | null} [robinhood] @param {{ wallets: number, mode: 'shadow' | 'enforce' } | null} [scanDaily] @param {'off' | 'shadow' | 'enforce' | null} [nodeShare] @param {{ site?: number, siteBase?: number, siteRobinhood?: number, siteFree?: number, siteFreeBase?: number, siteFreeRobinhood?: number } | null} [site]
 */
const page = (limits, p, both = null, keySale = null, base = null, robinhood = null, scanDaily = null, nodeShare = null, site = null) => pricingPage({ version: '0', assets: { css: 'a', docsCss: 'b' }, limits, pass: p, keySale, scanCap: { both, base, robinhood, ...(site || {}) }, scanDaily, nodeShare })

console.log('on the page, with the server\'s figures')
{
  // Lists long enough that a scan of both chains costs more than half a caller's node budget (synthetic sizes): the
  // ceiling is one scan a minute, inside the free minute, so a pass does not raise it. Sized for the wider node batch
  // of #720 (a scan reads SCAN_BATCH tokens a call).
  const big = { base: chainCalls(20000), robinhood: chainCalls(40000) }, cc = createScanBudget().clientCap
  const capBoth = scanCapOf(cc, [big.base, big.robinhood])
  const opening = page(L, pass, capBoth)
  // Checked before the script runs: with no choice checked it has nothing to read and stops, so the page must open on one.
  check('it opens on token checks: the one choice checked as rendered', (opening.match(/name="kind"[^>]* checked>/g) || []).length === 1 && /name="kind" value="check"[^>]* checked>/.test(opening))
  check('four choices as rendered, each toggle grouped with its own choice (review of #744; 24.12): token checks "in batches", the simulated buy "with a wallet", the scans\' chains; "u = units" said once',
    (opening.match(/name="kind"/g) || []).length === 4 &&
    /<span class="pr-chip-group"><label class="pr-chip[^>]*><input type="radio" name="kind" value="check"[^]*?<\/label><label class="pr-toggle" data-batch-toggle><input type="checkbox" name="batch"><span>in batches<\/span><\/label><\/span>/.test(opening) &&
    /<span class="pr-chip-group"><label class="pr-chip[^>]*><input type="radio" name="kind" value="simulate"[^]*?<\/label><label class="pr-toggle" data-wallet-toggle><input type="checkbox" name="wallet" disabled>[^]*?<\/label><\/span>/.test(opening) &&
    /<span class="pr-chip-group"><label class="pr-chip[^>]*><input type="radio" name="kind" value="scan"[^]*?<\/label><label class="pr-toggle pr-select">[^]*?<select name="chain" disabled><option value="both">both chains<\/option><\/select><\/label><\/span>/.test(opening) &&
    (opening.match(/u = units/g) || []).length === 1 && /<input type="checkbox" name="several">/.test(opening) && /<select name="addresses" disabled>/.test(opening))
  check('the question says the calls are each address\'s', opening.includes('>2 · Calls a minute from each address, when busy</span>'))
  check('the meter\'s zones do not share a figure: free up to the free minute, the pass from one more', opening.includes(`Free · 0\u2013${FREE_PER_MINUTE}`) && opening.includes(`Pass · ${FREE_PER_MINUTE + 1}\u2013${pass.passRate}`))
  const c = load(opening)
  check('the form is hidden as rendered, and the script shows it and hides the rule in words', c.hiddenBefore === true && c.form.hidden === false && c.rule.hidden === true)
  check('it opens on token checks, 20 a minute: free, the batch toggle live, the wallet toggle and the chains not', c.radios.find((r) => r.checked).key === 'check' && c.parts.fit.textContent === `Free. Fits in ${FREE_PER_MINUTE} units a minute.` && c.parts.day.textContent === '$0' && c.parts.result.attrs['data-zone'] === 'free' && c.wallet.disabled === true && c.batch.disabled === false && c.chain.disabled === true)
  c.set('simulate', 20)
  check('20 simulated buys a minute for 4 hours: a pass every 10 busy minutes, ≈ $0.24 a day, ≈ $7.20 a month, one sentence under it; the wallet toggle live',
    c.parts.fit.textContent === 'A 0.01 USDC pass for every 10 busy minutes.' && c.parts.day.textContent === '≈ $0.24' && c.parts.month.textContent === '≈ $7.20' && c.parts.result.attrs['data-zone'] === 'pass' && c.parts.hours.textContent === '4 h' &&
    c.parts.note.textContent === `${20 * SIMULATE_UNITS} units a minute: 24 passes a day, the rest of the day free.` && c.parts.dayK.textContent === 'About a day' && c.segs.find((s) => s.seg === 'pass').on && typeof c.parts.marker.style.left === 'string' && c.wallet.disabled === false && c.batch.disabled === true, c.parts.note.textContent)
  c.set('simulate', 20, 4, false, true)
  check('...with a wallet: its units', c.parts.units.textContent === String(20 * SIMULATE_WALLET_UNITS) && c.parts.note.textContent.startsWith(`${20 * SIMULATE_WALLET_UNITS} units a minute`), c.parts.note.textContent)
  c.set('simulate', 20, 24)
  check('24 busy hours: the month in cents, ≈ $43.20, and no "rest of the day free" (24.12)', c.parts.day.textContent === '≈ $1.44' && c.parts.month.textContent === '≈ $43.20' && c.parts.note.textContent === `${20 * SIMULATE_UNITS} units a minute: 144 passes a day.`, c.parts.note.textContent)
  c.set('check', 120)
  check('120 token checks a minute one by one: 120 units, a pass (24.12: never batched unasked)', c.parts.result.attrs['data-zone'] === 'pass' && c.parts.units.textContent === '120' && c.parts.note.textContent === '120 units a minute: 24 passes a day, the rest of the day free.', c.parts.note.textContent)
  c.set('check', 120, 4, false, false, { batch: true })
  check('...in batches: free, the batch\'s size and units said', c.parts.fit.textContent === 'Free, in batches.' && c.parts.day.textContent === '$0' && c.parts.note.textContent === `120 tokens a minute in batches of up to ${MAX_VERIFY_BATCH} is ${Math.ceil(120 / ADDRESSES_PER_UNIT)} units (1 per ${ADDRESSES_PER_UNIT} addresses).`, c.parts.note.textContent)
  c.set('scan', 1)
  check('one wallet scan a minute, the node holding a caller to one: free, its units said', capBoth === 1 && c.parts.fit.textContent === `Free. Fits in ${FREE_PER_MINUTE} units a minute.` && c.parts.note.textContent === `A scan is ${SCAN_UNITS} units, so ${Math.floor(FREE_PER_MINUTE / SCAN_UNITS)} a minute are free.` && c.parts.day.textContent === '$0' && c.chain.disabled === false, c.parts.note.textContent)
  c.set('scan', 30)
  check('30 wallet scans a minute past a ceiling of one: the demand whole, node load serves one, paid or not, talk to us',
    c.parts.result.attrs['data-zone'] === 'talk' && c.parts.units.textContent === String(30 * SCAN_UNITS) && c.parts.day.textContent === 'Let’s talk' && c.parts.fit.textContent === 'Node load serves about 1 of your 30 scans a minute.' &&
    c.parts.note.textContent === `A scan is ${SCAN_UNITS} units and reads the chain, so node load holds one address to about 1 a minute for both chains, paid or not: for more, write to hello@proofofstock.com.`, c.parts.note.textContent)
  c.set('simulate', Math.floor(pass.passRate / SIMULATE_WALLET_UNITS) + 1, 4, false, true)
  check('past the pass: talk to us, no pass raises the rate, whom to write to', c.parts.result.attrs['data-zone'] === 'talk' && c.parts.day.textContent === 'Let’s talk' && c.parts.month.textContent === '\u2014' &&
    c.parts.fit.textContent === `More than a pass covers (${pass.passRate} units a minute).` && c.parts.note.textContent === `Over ${pass.passRate} units a minute is not sold today: write to hello@proofofstock.com.`, c.parts.note.textContent)
  c.set('passport', 3)
  check('a few passports: free, no key, no wallet', c.parts.fit.textContent === `Free. Fits in ${FREE_PER_MINUTE} units a minute.` && c.parts.note.textContent === 'No key, no wallet, no payment.' && c.segs.find((s) => s.seg === 'free').on)
}

console.log('the outside test\'s scans: a ceiling of six for both chains, nine on Base alone, eighteen on Robinhood Chain alone')
{
  const html = page(L, pass, 6, null, 9, 18)
  check('the chains offered: both, then each one with a ceiling of its own, and the form carries each ceiling', /<select name="chain" disabled><option value="both">both chains<\/option><option value="base">Base<\/option><option value="robinhood">Robinhood Chain<\/option><\/select>/.test(html) && html.includes(' data-scan-cap="6" data-scan-cap-base="9" data-scan-cap-robinhood="18"'))
  const c = load(html)
  c.set('scan', 5, 24)
  check('5 scans a minute, all day: a pass, priced', c.parts.result.attrs['data-zone'] === 'pass' && c.parts.units.textContent === String(5 * SCAN_UNITS) && c.parts.day.textContent === '≈ $1.44', `${c.parts.units.textContent} ${c.parts.day.textContent}`)
  for (const n of [7, 120]) {
    c.set('scan', n, 24)
    check(`${n} scans a minute: ${n * SCAN_UNITS} units shown, "a pass serves about 6 of your ${n}", talk to us in the words and the meter, never ≈ $1.44`, c.parts.result.attrs['data-zone'] === 'talk' && c.parts.units.textContent === String(n * SCAN_UNITS) && c.parts.day.textContent === 'Let’s talk' && c.segs.find((s) => s.seg === 'talk').on && parseFloat(c.parts.marker.style.left) > 80 &&
      c.parts.fit.textContent === `A pass serves about 6 of your ${n} scans a minute.` && c.parts.note.textContent.includes('about 6 a minute for both chains (about 9 on Base alone, 18 on Robinhood Chain alone), paid or not'), `${c.parts.fit.textContent} | ${c.parts.note.textContent} | ${c.parts.marker.style.left}`)
  }
  c.set('scan', 7, 24, false, false, { chain: 'robinhood' })
  check('7 scans a minute of Robinhood Chain alone: within its 18, a pass, priced', c.parts.result.attrs['data-zone'] === 'pass' && c.parts.day.textContent === '≈ $1.44', c.parts.fit.textContent)
  c.set('scan', 12, 24, false, false, { chain: 'base' })
  check('12 of Base alone: past its 9, talk to us, the chain named', c.parts.result.attrs['data-zone'] === 'talk' && c.parts.fit.textContent === 'A pass serves about 9 of your 12 scans a minute on Base.' && c.parts.note.textContent.includes('holds one address to about 9 a minute on Base, paid or not'), c.parts.fit.textContent)
}

console.log('beside the result: the server\'s own words for the scans\' daily cap and the node\'s share, by choice')
{
  const c = load(page(L, pass, 6, null, 9, 18, { wallets: 5, mode: 'shadow' }, 'enforce'))
  check('two lines, one for the scans and one for the simulated buys, both hidden as rendered', c.asides.map((a) => a.kind).join() === 'scan,simulate' && c.asides.every((a) => a.text.length > 40))
  c.set('scan', 3)
  check('wallet scans: the daily cap shows, the node share does not', c.asides.find((a) => a.kind === 'scan').hidden === false && c.asides.find((a) => a.kind === 'simulate').hidden === true)
  c.set('simulate', 3)
  check('simulated buys: the node share shows, the daily cap does not', c.asides.find((a) => a.kind === 'simulate').hidden === false && c.asides.find((a) => a.kind === 'scan').hidden === true)
  c.set('passport', 3)
  check('passports: neither', c.asides.every((a) => a.hidden))
  check('the node share in shadow refuses nothing, so it is not said at all', !page(L, pass, 6, null, 9, 18, null, 'shadow').includes('data-aside="simulate"'))
  check('with both rules off, no line is rendered', !page(L, pass, 6, null, 9, 18, null, 'off').includes('pr-fit-aside'))
}

console.log('on the page, with figures no constant has')
{
  const html = page({ ...L, freePerMinute: 37, passportUnits: 7, maxBatch: 30, addressesPerUnit: 7 }, { priceUsd: 0.037, passMinutes: 13, passRate: 411, cooldownMinutes: 4 }, 3, { usd: 77, path: '/api/key30' })
  check('the form carries the sold key\'s rate from its constant', html.includes(` data-key-rate="${SOLD_UNITS_PER_MINUTE}"`))
  // The script reads the rate from the form, never its own figure: a rate the constant never had must reach the words.
  const c = load(html.replace(` data-key-rate="${SOLD_UNITS_PER_MINUTE}"`, ' data-key-rate="433"'))
  c.set('passport', 6, 2)
  check('the page\'s free limit, pass price and minutes reach the words', c.parts.fit.textContent === 'A 0.037 USDC pass for every 13 busy minutes.' && c.parts.note.textContent === `42 units a minute: ${Math.ceil(2 * 60 / 13)} passes a day, the rest of the day free.`, c.parts.note.textContent)
  c.set('check', 120, 4, false, false, { batch: true })
  check('the page\'s batch size and addresses a unit reach the words', c.parts.note.textContent === `120 tokens a minute in batches of up to 30 is ${Math.ceil(120 / 7)} units (1 per 7 addresses).`, c.parts.note.textContent)
  c.set('scan', 3)
  check('the page\'s scan units reach the words: within its ceiling, past its free scans, a pass', c.parts.result.attrs['data-zone'] === 'pass' && c.parts.units.textContent === String(3 * SCAN_UNITS), c.parts.note.textContent)
  c.set('scan', 9)
  check('...past its ceiling of 3, over its free scans: a pass serves about 3 of the 9', c.parts.result.attrs['data-zone'] === 'talk' && c.parts.units.textContent === String(9 * SCAN_UNITS) && c.parts.fit.textContent === 'A pass serves about 3 of your 9 scans a minute.', c.parts.fit.textContent)
  const passesA = Math.ceil(2 * 60 / 13)
  c.set('passport', 6, 2, false)
  check('from one address: no word of several addresses, the money as it is', !c.parts.note.textContent.includes('addresses') && c.parts.dayK.textContent === 'About a day')
  c.set('passport', 6, 2, true, false, { addresses: 5 })
  // 24.12, an outside test: "each paid from its own wallet" was wrong. One wallet buys a pass every cooldown minutes and a
  // pass lasts passMinutes, so one wallet keeps floor(13 / 4) = 3 addresses paid: 5 addresses need 2 wallets.
  check('from 5 addresses, in the pass zone: all their passes, the fewest wallets at the page\'s pacing, the money for all 5, and the 30-day key compared where it is sold',
    c.parts.fit.textContent === 'A 0.037 USDC pass for every 13 busy minutes, on each of 5 addresses.' &&
    c.parts.note.textContent === `42 u a minute each · ${passesA * 5} passes a day · needs 2 wallets (one wallet covers 3 addresses). A 30-day key (77 USDC, 433 u a minute shared) costs more.` &&
    c.parts.dayK.textContent === 'About a day, 5 addresses' && c.parts.monthK.textContent === 'About a month, 5 addresses' && c.parts.day.textContent === lib.money(Math.round(passesA * 5 * 0.037 * 1e6) / 1e6), c.parts.note.textContent)
  c.set('passport', 6, 24, true, false, { addresses: 10 })
  check('...10 addresses all day: the key, if it covers them all, is cheaper', c.parts.note.textContent.endsWith(' A 30-day key (77 USDC, 433 u a minute shared) costs less.') && c.parts.note.textContent.includes('· needs 4 wallets ('), c.parts.note.textContent)
  c.set('passport', 50, 24, true, false, { addresses: 10 })
  check('...and too small when all of them together ask more than its rate', c.parts.note.textContent.endsWith(' A 30-day key (433 u a minute shared) is too small for 3500 u.'), c.parts.note.textContent)
  c.set('passport', 6, 2, true, false, { addresses: 2 })
  check('...two addresses one wallet can buy for', c.parts.note.textContent.includes(`${passesA * 2} passes a day · needs 1 wallet (one wallet covers 3 addresses).`), c.parts.note.textContent)
  c.set('passport', 2, 2, true)
  check('...but never in the free zone: the free minute is each address\'s own', !c.parts.note.textContent.includes('30-day key') && !c.parts.note.textContent.includes('addresses') && c.parts.result.attrs['data-zone'] === 'free' && c.parts.dayK.textContent === 'About a day', c.parts.note.textContent)
  c.set('passport', 100, 2, true)
  check('...nor past the pass: a key is not more than a pass\'s rate', !c.parts.note.textContent.includes('30-day key') && c.parts.result.attrs['data-zone'] === 'talk', c.parts.note.textContent)
}

console.log('on the page, with passes on and the key not on sale')
// Scans from several addresses share the scans' whole node budget (review of #752, 24.12): each address is held to its
// own ceiling, and all of them together to what the whole site serves (data-scan-site and its one-chain figures, the
// server's scanCapOf over the whole budget). Past that together it is talk to us, never a pass.
{
  const html = page(L, pass, 6, null, 9, 18, null, null, { site: 24, siteBase: 36, siteRobinhood: 72 })
  check('the form carries what the whole site serves, for both chains and each alone', html.includes(' data-scan-site="24" data-scan-site-base="36" data-scan-site-robinhood="72"'))
  check('...and not without the per-caller ceiling it goes with', !page(L, pass, null, null, null, null, null, null, { site: 24 }).includes('data-scan-site'))
  const c = load(html)
  c.set('scan', 5, 4, true, false, { addresses: 5 })
  check('5 addresses × 5 scans of both chains, past the 24 the site serves: talk to us, said as the whole site\'s', c.parts.result.attrs['data-zone'] === 'talk' && c.parts.fit.textContent === 'The whole site serves about 24 scans a minute, for every caller together.' &&
    c.parts.note.textContent.startsWith('5 addresses × 5 is 25 a minute: more than that, so no pass covers it.') && c.parts.day.textContent === 'Let’s talk' && Number.parseFloat(c.parts.marker.style.left) >= 84, c.parts.fit.textContent + ' | ' + c.parts.note.textContent)
  c.set('scan', 4, 4, true, false, { addresses: 5 })
  check('...5 × 4 = 20, within it: priced as usual', c.parts.result.attrs['data-zone'] !== 'talk', c.parts.fit.textContent)
  c.set('scan', 5, 4, true, false, { addresses: 5, chain: 'base' })
  check('...Base alone, 25 of the 36 it serves: priced as usual', c.parts.result.attrs['data-zone'] !== 'talk', c.parts.fit.textContent)
  c.set('scan', 4, 4, true, false, { addresses: 10, chain: 'base' })
  check('...Base alone, 10 × 4 = 40 past its 36: talk to us, on Base', c.parts.result.attrs['data-zone'] === 'talk' && c.parts.fit.textContent === 'The whole site serves about 36 scans a minute on Base, for every caller together.', c.parts.fit.textContent)
  c.set('scan', 4, 4, true, false, { addresses: 6 })
  check('...6 × 4 = 24, exactly what it serves: not talk to us', c.parts.result.attrs['data-zone'] !== 'talk', c.parts.fit.textContent)
  c.set('scan', 8, 4, true, false, { addresses: 10, chain: 'robinhood' })
  check('...Robinhood Chain alone, 10 × 8 = 80 past its 72: talk to us, on Robinhood Chain', c.parts.result.attrs['data-zone'] === 'talk' && c.parts.fit.textContent === 'The whole site serves about 72 scans a minute on Robinhood Chain, for every caller together.', c.parts.fit.textContent)
  c.set('scan', 7, 4, false, false, { chain: 'base' })
  check('...one address is held to its own ceiling only', c.parts.result.attrs['data-zone'] !== 'talk', c.parts.fit.textContent)
  c.set('check', 120, 4, true, false, { addresses: 10 })
  check('...and token checks from several addresses never meet it', c.parts.result.attrs['data-zone'] === 'pass', c.parts.fit.textContent)
  // Slider 2 counts tokens while batches are on (review of #752, nit).
  c.set('check', 20, 4, false, false, { batch: true })
  const kBatch = c.parts.callsK.textContent
  c.set('check', 20, 4)
  check('slider 2 reads "Tokens a minute" in batches and "Calls a minute" otherwise, both the page\'s', kBatch === '2 · Tokens a minute from each address, when busy' && c.parts.callsK.textContent === '2 · Calls a minute from each address, when busy', kBatch + ' | ' + c.parts.callsK.textContent)
}
// While the scans' paid reserve is enforced, unpaid callers together get only what is left of the site figure
// (data-scan-site-free and its one-chain figures, re-review of #752): free-zone addresses are held to that, paid ones to
// the whole figure.
{
  const html = page(L, pass, 6, null, 9, 18, null, null, { site: 24, siteBase: 36, siteRobinhood: 72, siteFree: 18, siteFreeBase: 27, siteFreeRobinhood: 54 })
  check('the form carries what unpaid callers get, for both chains and each alone', html.includes(' data-scan-site-free="18" data-scan-site-free-base="27" data-scan-site-free-robinhood="54"'))
  check('...and not without the per-caller ceiling it goes with', !page(L, pass, null, null, null, null, null, null, { siteFree: 18 }).includes('data-scan-site-free'))
  const c = load(html)
  const fs = Math.floor(FREE_PER_MINUTE / SCAN_UNITS) // the scans a minute one address gets free
  const over = Math.floor(18 / fs) + 1
  c.set('scan', fs, 4, true, false, { addresses: over })
  check(`free scans from ${over} addresses × ${fs}, past the 18 unpaid callers get: talk to us, said as unpaid callers'`, fs >= 1 && c.parts.result.attrs['data-zone'] === 'talk' && c.parts.fit.textContent === 'Unpaid callers together get about 18 scans a minute.' && c.parts.day.textContent === 'Let’s talk', c.parts.fit.textContent)
  c.set('scan', fs, 4, true, false, { addresses: over - 1 })
  check('...one address fewer, within it: free', c.parts.result.attrs['data-zone'] === 'free', c.parts.fit.textContent)
  const paid = Math.floor(24 / (fs + 1))
  c.set('scan', fs + 1, 4, true, false, { addresses: paid })
  check(`...paid scans, ${paid} × ${fs + 1}: held to the whole 24, not the unpaid 18`, paid * (fs + 1) > 18 && c.parts.result.attrs['data-zone'] === 'pass', paid + ' × ' + (fs + 1) + ' ' + c.parts.fit.textContent)
  c.set('scan', fs, 4, true, false, { addresses: Math.floor(27 / fs) + 1, chain: 'base' })
  check('...Base alone, free past its unpaid 27: talk to us, on Base', c.parts.result.attrs['data-zone'] === 'talk' && c.parts.fit.textContent === 'Unpaid callers together get about 27 scans a minute on Base.', c.parts.fit.textContent)
}
{
  const c = load(page(L, pass, 1))
  c.set('simulate', 20, 4, true, false, { addresses: 3 })
  check('from several addresses: the wallets they need, and no key is offered where none is sold', c.parts.note.textContent.endsWith(' · needs 2 wallets (one wallet covers 2 addresses).') && !c.parts.note.textContent.includes('30-day key'), c.parts.note.textContent)
}

console.log('on the page, with passes off on the server')
{
  const c = load(page(L, null))
  c.set('simulate', 5, 4, false, true)
  check('past free is talk to us: no pass is offered where none is sold', c.parts.result.attrs['data-zone'] === 'talk' && c.parts.fit.textContent === `More than the free ${FREE_PER_MINUTE} units a minute.` && !/pass/i.test(c.parts.note.textContent) && !c.segs.some((s) => s.seg === 'pass'))
  c.set('check', 120)
  check('...and 120 token checks one by one are past the free minute: talk to us, never a pass', c.parts.result.attrs['data-zone'] === 'talk' && !/pass/i.test(c.parts.note.textContent), c.parts.note.textContent)
}

console.log('one sentence')
{
  // Every note the script writes is one sentence (owner, 23.12): one full stop, at its end.
  const c = load(page(L, pass, 6, { usd: 50, path: '/api/key30' }, 9, 18))
  /** @type {string[]} */
  const notes = []
  for (const [k, n, many, w, o] of /** @type {[string, number, boolean, boolean, object][]} */ ([['check', 20, false, false, {}], ['check', 120, false, false, {}], ['check', 120, false, false, { batch: true }], ['passport', 30, false, false, {}], ['passport', 30, true, false, { addresses: 5 }], ['simulate', 50, false, true, {}], ['scan', 3, false, false, {}], ['scan', 5, false, false, {}], ['scan', 120, false, false, {}], ['scan', 12, false, false, { chain: 'base' }]])) { c.set(k, n, 4, many, w, o); notes.push(c.parts.note.textContent) }
  // The key, where it is sold, is a second sentence of its own (review of #752: simpler); every other note is one.
  check('every note is one sentence, with the key\'s comparison as a second of its own', notes.every((t) => /\.$/.test(t) && !/\.\s+[A-Z]/.test(t.replace(/ A 30-day key [^.]*\.$/, '').replace(/hello@proofofstock\.com/g, 'x').replace(/\d\.\d/g, '0'))), JSON.stringify(notes))
}

// A pass serves the ceiling only if the ceiling's units fit a pass (review, 23.12): latent with today's figures.
{
  const w = lib.scanWords({ asked: 7, cap: 6 }, 15, 'both', { ...F, free: 30, scanCap: 6, passRate: 60 })
  check('a ceiling whose scans a pass cannot carry is said as node load, not as a pass', w.verdict === 'Node load serves about 6 of your 7 scans a minute.', w.verdict)
}

console.log('typed')
{
  check('the script and the page\'s new tests open with // @ts-check', [JS, ...['./pricing-calc.test.mjs', './pricing-layout-browser.test.mjs', './pricing-wallet-route.test.mjs'].map((p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8'))].every((t) => t.startsWith('// @ts-check\n')))
  const tsc = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
  if (!fs.existsSync(tsc)) {
    if (process.env.POS_TYPES_TEST === 'required') check('typescript is installed for the type check (npm ci)', false)
    else console.log('  SKIP the type check: typescript is not installed (npm ci installs it; CI sets POS_TYPES_TEST=required)')
  } else {
    // tsc turns on Node's compile cache, which would leave a directory in the suite's temp dir: off for this run.
    const r = spawnSync(process.execPath, [tsc, '--noEmit', '--allowJs', '--checkJs', '--strict', '--target', 'es2022', '--lib', 'es2022,dom,dom.iterable', '--skipLibCheck', fileURLToPath(new URL('./stocks-web/pricing.js', import.meta.url))], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    check('the calculator script passes tsc --checkJs --strict', r.status === 0, (r.stdout + r.stderr).slice(0, 800))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
