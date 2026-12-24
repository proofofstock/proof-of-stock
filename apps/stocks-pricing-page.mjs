// @ts-check
// apps/stocks-pricing-page.mjs: /pricing, what costs what (18.12: x402 catalogues check for a pricing page, and the
// site had none). 22.12, the layout the owner approved (v4 with its calculator fixes and the glass look): a hero, three
// tier cards (Free first, the pass, the 30-day key; 23.12 the row half as tall, the key's two ways to pay and its terms
// in a fold under it), a day/month cost calculator with the
// units table folded under it, the three x402 steps and four questions. The calls /openapi.json sells are linked from
// the foot, no longer listed here (owner, v4: "What we sell" goes; the machine-readable facts stay in /openapi.json).
//
// ⚠ NO PRICE OR LIMIT IS WRITTEN HERE. The pass's price, minutes and rate are the x402 configuration's, the same the 402
//   answers and /openapi.json's x-payment-info carry (apps/stocks-web.mjs: x402.priceUsd, passMinutes, passRate). The
//   free limits and units come from the rate limiter's own constants, handed in by the server; the wallet-scan ceiling
//   from the scans' node budget and today's lists (scanCapOf). The calculator reads them from the page's data-
//   attributes, never from figures of its own (apps/stocks-web/pricing.js). The key's terms are keyTermsOf(keySale):
//   the sentence the impostor lists and the history answer already use, as the sale stands. apps/pricing-page.test.mjs
//   ties each figure on this page to its source, and every answer in the questions to the code that makes it true.
// Pure: handed the figures, it returns HTML. No inline style: the site's CSP has style-src 'self' (docs.css, .pr-*).

import { siteBar, siteFoot } from './stocks-nav.mjs'
import { keyTermsOf, KEY_PRICE_USDC, KEY_CONTACT, KEY_WINDOW_DAYS, PUBLIC_WINDOW_DAYS } from './stocks-impostors-public.mjs'
import { SERIES_CREDITS_PER_PASS, SERIES_COST_PER_DAY } from './stocks-series.mjs'
import { SOLD_UNITS_PER_MINUTE, SOLD_KEY_DAYS } from './partner-keys.mjs'
import { FREEZE_AFTER } from './stocks-key-session.mjs'
import { PAID_VERIFY_BATCH, KEY_SERIES_WINDOW_MIN } from './key-opens.mjs'
import { NODE_CLIENT_SHARE } from './stocks-simulate.mjs'

/**
 * The free rate in a hero's words, from the figure: a whole number of token checks a second when it divides by 60, else
 * the token checks a minute. One unit is one token check; a passport or a simulated buy costs more (24.12, an outside
 * test: "one check a second" read as any call).
 * @param {number} perMinute
 */
export const perSecondOf = (perMinute) => perMinute % 60 !== 0 ? `${perMinute} token checks a minute` : perMinute / 60 === 1 ? 'One token check a second' : `${perMinute / 60} token checks a second`

/**
 * A span of days in words: a month from 28 days, a week from 7, else the days.
 * @param {number} days
 * @returns {string}
 */
export const spanOf = (days) => days >= 28 ? 'a month' : days === 7 ? 'a week' : `${days} days`

/** @param {unknown} s @returns {string} */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
const METHODS = ['get', 'post', 'put', 'patch', 'delete']
/**
 * A USDC figure as people write it: 1.44, never 1.4400000000000002.
 * @param {number | string} x
 * @returns {string}
 */
export const usdc = (x) => String(Math.round(Number(x) * 1e6) / 1e6)

/**
 * Every paid operation of an OpenAPI document, in its order: { method, path, summary, amount, currency }, from each
 * operation's x-payment-info. [] for no document (passes off on this server).
 * @param {any} openApi an OpenAPI document, or null
 * @returns {{ method: string, path: string, summary: string, amount: string, currency: string }[]}
 */
export function paidRoutesOf (openApi) {
  const out = []
  for (const [p, ops] of Object.entries(openApi?.paths || {})) {
    for (const m of METHODS) {
      const op = ops?.[m]
      const price = op?.['x-payment-info']?.price
      if (!price) continue
      out.push({ method: m.toUpperCase(), path: p, summary: String(op.summary || ''), amount: String(price.amount), currency: String(price.currency || 'USD') })
    }
  }
  return out
}

/**
 * The calls the units table lists, each with its units from the limiter's figures. Under the calculator, in a closed
 * <details> (owner, 22.12, v4): the calculator answers the question, the table is for whoever wants the detail.
 * @param {PricingLimits} L
 * @returns {{ what: string, call: string[], units: number, shown: string }[]}
 */
export function unitRowsOf (L) {
  return [
    { what: 'An issuer check of one token, a search, a list', call: ['/verify', 'verify_stock_tokens'], units: 1, shown: '1 unit' },
    { what: `A batch check of up to ${L.maxBatch} addresses (${L.paidBatch} with a pass)`, call: ['/api/verify?addresses='], units: Math.ceil(L.maxBatch / L.addressesPerUnit), shown: `1 unit per ${L.addressesPerUnit} addresses` },
    { what: 'A passport', call: ['/api/passport', 'get_stock_passport'], units: L.passportUnits, shown: `${L.passportUnits} units` },
    { what: 'A simulated buy, or a check before buying', call: ['/api/simulate', 'simulate_buy', '/api/check_before_buy', 'check_before_buy'], units: L.simulateUnits, shown: `${L.simulateUnits} units` },
    { what: 'The same, with a wallet', call: ['either, with wallet='], units: L.simulateWalletUnits, shown: `${L.simulateWalletUnits} units` },
    { what: 'A wallet scan', call: ['/api/scan_wallet', 'scan_wallet'], units: L.scanUnits, shown: `${L.scanUnits} units` },
  ]
}

/**
 * The calculator's choices, by what an agent mostly calls (owner, 22.12: no "batch of 50" choice; token checks batch
 * by themselves past the free minute; 23.12: four choices, the simulated buy with a wallet a toggle of the simulated
 * buy). `tone`: the chip's colour, by what a call costs. `batch`: single checks that can be sent as batches; `scan`:
 * held to the per-caller scan ceiling; `walletUnits`: the units with the "with a wallet" toggle on. 24.12 (an outside
 * test): token checks are counted one by one unless their "in batches" toggle is ticked, and scans name their chains.
 * @param {Pick<PricingLimits, 'passportUnits' | 'simulateUnits' | 'simulateWalletUnits' | 'scanUnits'>} L
 * @returns {{ key: string, label: string, units: number, tone: string, batch?: boolean, first?: boolean, node?: boolean, scan?: boolean, walletUnits?: number }[]}
 */
export function kindsOf (L) {
  return [
    { key: 'check', label: 'Token checks', units: 1, tone: 'ok', batch: true, first: true },
    { key: 'passport', label: 'Passports', units: L.passportUnits, tone: 'teal' },
    { key: 'simulate', label: 'Simulated buys', units: L.simulateUnits, tone: 'accent', node: true, walletUnits: L.simulateWalletUnits },
    { key: 'scan', label: 'Wallet scans', units: L.scanUnits, tone: 'warn', scan: true },
  ]
}

/**
 * The rate limiter's figures the page prints (see pricingPage).
 * @typedef {{ freePerMinute: number, passportUnits: number, simulateUnits: number, simulateWalletUnits: number, scanUnits: number,
 *   maxBatch: number, paidBatch: number, addressesPerUnit: number }} PricingLimits
 */

/**
 * About how many wallet scans one caller gets a minute, paid or not: the scans' node budget gives each client at most
 * `clientCap` node calls a minute (apps/stocks-wallet-scan.mjs createScanBudget, SCAN_CLIENT_SHARE of
 * SCAN_NODE_CALLS_PER_MIN), and a scan of both chains costs the sum of each chain's calls on today's lists
 * (chainCalls). A client holding none may always take one, so never below 1. null when a list is not read: no figure
 * is better than a guessed one. "About": the whole site's budget is shared, so a busy minute can give fewer.
 * @param {number | null | undefined} clientCap node calls a minute one client may take
 * @param {(number | null | undefined)[]} callsPerChain node calls a scan costs on each chain it covers
 * @returns {number | null}
 */
export function scanCapOf (clientCap, callsPerChain) {
  if (typeof clientCap !== 'number' || !Number.isInteger(clientCap) || clientCap < 1 || !Array.isArray(callsPerChain) || !callsPerChain.length) return null
  /** @type {number[]} */
  const calls = []
  for (const c of callsPerChain) { if (typeof c !== 'number' || !Number.isInteger(c) || c < 1) return null; calls.push(c) }
  return Math.max(1, Math.floor(clientCap / calls.reduce((a, b) => a + b, 0)))
}

/**
 * The daily cap on wallet scans as /pricing says it: the cap the server runs, a wallet scanned again the same day not
 * counted, the reset, and that a pass or a key is never held to it. In shadow it is being phased in and a scan past it is
 * still served; '' while the rule is off.
 * @param {{ wallets: number, mode: 'shadow' | 'enforce' } | null | undefined} d
 * @returns {string}
 */
export function scanDailyText (d) {
  if (!d || !(d.wallets > 0)) return ''
  const cap = `at most ${esc(d.wallets)} new wallets a day per address (resets 00:00 UTC).`
  return d.mode === 'enforce'
    ? ` ${cap[0].toUpperCase()}${cap.slice(1)} Passes and keys are exempt.`
    : ` Coming: ${cap} Not enforced yet; passes and keys are exempt.`
}

/**
 * The node's share of simulated buys as /pricing says it beside the calculator, in the docs' words
 * (docs/reference/http-api.md, the node_busy 503): on a busy minute no caller takes more than a quarter of the answers
 * open to it, said only once its switch (apps/rule-modes.mjs, STP_MODE_NODE_SHARE) is enforce: in shadow nothing is
 * refused, so nothing is said (review of #752: simpler). A refused call's Retry-After runs until its oldest answer of the
 * minute expires, so up to a minute (it can be exactly 60 s). NODE_CLIENT_SHARE is apps/stocks-simulate.mjs's.
 * @param {'off' | 'shadow' | 'enforce' | null | undefined} mode
 * @returns {string}
 */
export function nodeShareText (mode) {
  if (mode !== 'enforce') return ''
  return `On a busy minute one caller gets at most ${shareOf(NODE_CLIENT_SHARE)} of the node; past that, a 503 for up to a minute.`
}
const shareOf = (/** @type {number} */ x) => x === 0.25 ? 'a quarter' : x === 0.5 ? 'half' : `${Math.round(x * 100)}%`

/**
 * The page. `pass`: { priceUsd, passMinutes, passRate, cooldownMinutes, lifts } from the x402 configuration, or null when
 * passes are off here. lifts false: a raise of the free minute reaches the pass's rate, so no pass is sold for its rate
 * (GET /api/pass and the limit answer 429), while History and batches over maxBatch still come with one.
 * `limits`: the rate limiter's figures, { freePerMinute, passportUnits, simulateUnits, simulateWalletUnits, scanUnits,
 * maxBatch, paidBatch, addressesPerUnit }: freePerMinute is the limiter's rate as it stands (RATE.perMinute), and a batch
 * check costs one unit per addressesPerUnit addresses (apps/stocks-mcp-http.mjs ADDRESSES_PER_UNIT). `keySale`: { usd, path, testnet } while the 30-day key is sold here, else null. `scanCap`:
 * scanCapOf's figures, { both, base, robinhood } (each a number or null), or null. `scanDaily`: the daily cap on wallet
 * scans (apps/scan-daily-cap.mjs), { wallets, mode } with wallets the cap the server runs (SCAN_DAILY_WALLETS) and mode
 * its switch (apps/rule-modes.mjs): shadow is said as being phased in; null while the rule is off. `nodeShare`: the node
 * share's switch (nodeShareText).
 * @param {{ version: string, assets: { css: string, docsCss: string, pricingJs?: string, beacon?: string },
 *   pass?: { priceUsd: number, passMinutes: number, passRate: number, cooldownMinutes: number, lifts?: boolean } | null, limits: PricingLimits,
 *   keySale?: { usd: number, path: string, testnet?: boolean } | null,
 *   scanCap?: { both?: number | null, base?: number | null, robinhood?: number | null, site?: number | null, siteBase?: number | null, siteRobinhood?: number | null, siteFree?: number | null, siteFreeBase?: number | null, siteFreeRobinhood?: number | null } | null,
 *   scanDaily?: { wallets: number, mode: 'shadow' | 'enforce' } | null, nodeShare?: 'off' | 'shadow' | 'enforce' | null }} o
 * @returns {string}
 */
export function pricingPage ({ version, assets, pass = null, limits, keySale = null, scanCap = null, scanDaily = null, nodeShare = null }) {
  const L = limits
  // The pass as sold for its rate: null while passes are off, and while a raise of the free minute reaches its rate.
  const rated = pass && pass.lifts !== false ? pass : null
  // The words for that raise: no pass for its rate, but History and big batches still sell one (passGate).
  const raiseText = `No pass is sold for its rate right now: the free minute is ${L.freePerMinute} units, as much as a pass gives, so past it a call answers 429 and GET /api/pass sells none. History and batch checks of more than ${L.maxBatch} addresses still come with a pass: the call for them answers 402 with its price.`
  const units = unitRowsOf(L)
  const price = pass ? usdc(pass.priceUsd) : null
  const passesPerHour = pass ? 60 / pass.passMinutes : 0
  // A pass bought outside History lasts passMinutes, and one wallet or address buys at most one every cooldownMinutes:
  // the tighter of the two is how often an address can pay.
  const buyEvery = pass ? Math.max(pass.passMinutes, pass.cooldownMinutes || 0) : 0
  const unitRows = units.map((r) => `<tr data-units="${esc(r.units)}"><td>${esc(r.what)}</td><td>${r.call.map((c) => `<code>${esc(c)}</code>`).join(' · ')}</td><td class="n">${esc(r.shown)}</td></tr>`).join('')

  // The tiers. Free is the card the eye lands on first: first in the row, green, the biggest figure on the page.
  const freeCard = `<section class="pr-tier pr-free" id="free" aria-labelledby="free-title">
        <div class="pr-tier-head"><h2 id="free-title">Start here</h2><span class="pr-tag">no sign-up</span></div>
        <div class="pr-figure"><p class="pr-big">FREE</p><p class="pr-sub">0 USDC · no key · no wallet</p></div>
        <ul class="pr-list">
          <li><b data-free-limit>${esc(L.freePerMinute)} units</b> in any 60 seconds, per caller</li>
          <li>API and MCP server alike</li>
          <li>Web pages and the badge don't count</li>
        </ul>
        <a class="pr-go pr-go-ok" href="#calc">Will my agent fit?</a>
      </section>`
  const passCard = rated ? `<section class="pr-tier pr-pass" id="pass" aria-labelledby="pass-title">
        <div class="pr-tier-head"><h2 id="pass-title">${esc(rated.passMinutes)}-minute pass</h2><span class="pr-tag">busy agents</span></div>
        <div class="pr-figure"><p class="pr-price"><b>${esc(price)}</b> <span>USDC</span></p><p class="pr-sub">no gas from you</p></div>
        <ul class="pr-list">
          <li>${esc(rated.passRate)} units a minute for ${esc(rated.passMinutes)} minutes, for the address that paid</li>
          <li>Batch check of up to ${esc(L.paidBatch)} addresses</li>
          <li>History: one token's premium and depth, ${esc(spanOf(Math.floor(SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.day)))} by the day or ${esc(spanOf(Math.floor(SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.hour)))} by the hour</li>
        </ul>
        <a class="pr-go pr-go-fill" href="#pay">How an agent pays</a>
      </section>` : pass ? `<section class="pr-tier pr-pass" id="pass" aria-labelledby="pass-title">
        <div class="pr-tier-head"><h2 id="pass-title">Pass</h2><span class="pr-tag">History &amp; batches</span></div>
        <div class="pr-figure"><p class="pr-price"><b>${esc(price)}</b> <span>USDC</span></p><p class="pr-sub">no gas from you</p></div>
        <ul class="pr-list">
          <li>Not sold for its rate right now: the free minute is ${esc(L.freePerMinute)} units, as much as a pass gives</li>
          <li>Batch check of up to ${esc(L.paidBatch)} addresses</li>
          <li>History: one token's premium and depth, ${esc(spanOf(Math.floor(SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.day)))} by the day or ${esc(spanOf(Math.floor(SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.hour)))} by the hour</li>
        </ul>
        <a class="pr-go pr-go-fill" href="#pay">How an agent pays</a>
      </section>` : `<section class="pr-tier pr-pass pr-off" id="pass" aria-labelledby="pass-title">
        <div class="pr-tier-head"><h2 id="pass-title">Pass</h2><span class="pr-tag">off here</span></div>
        <p class="pr-text">Passes are not sold on this server: every call here is free under the rate limit.</p>
      </section>`
  const net = keySale?.testnet ? ' (Base Sepolia, test USDC)' : ''
  const keyCard = `<section class="pr-tier pr-key" id="key" aria-labelledby="key-title">
        <div class="pr-tier-head"><h2 id="key-title">30-day key</h2><span class="pr-tag">${keySale ? 'one payment' : 'not on sale yet'}</span></div>
        <p class="pr-what">${esc(SOLD_UNITS_PER_MINUTE)} units a minute, from any address</p>
        ${keySale
    ? `<p class="pr-price"><b>${esc(usdc(keySale.usd))}</b> <span>USDC, once · ${esc(SOLD_KEY_DAYS)} days</span></p>`
    : `<p class="pr-price"><b>${esc(KEY_PRICE_USDC)}</b> <span>USDC once, when it goes on sale · ${esc(SOLD_KEY_DAYS)} days</span></p>`}
        <ul class="pr-list">
          <li>One shared limit, wherever your agent runs</li>
          <li>Look-alike cases ${esc(PUBLIC_WINDOW_DAYS + 1)} to ${esc(KEY_WINDOW_DAYS)} days old, live signals, webhooks</li>
          <li>The paying wallet signs a session every hour. Plain wallets only</li>
        </ul>
        ${keySale ? `<div class="pr-key-go">
          <a class="pr-go pr-go-warn" href="docs/reference/http-api.md#route-key30">For an agent</a>
          <a class="pr-go" href="impostors#key30">In a browser</a>
        </div>` : '<p class="pr-text">Not sold today.</p>'}
      </section>`

  // Under the row, folded (owner, 23.12: the row half as tall): what else the key opens, the two ways to buy it and its
  // terms, so the key card is as short as the others.
  const keyFold = `<details class="pr-fold pr-keyfold" id="key-how">
      <summary>${keySale ? 'How to buy the 30-day key' : 'The 30-day key\'s terms'}</summary>
      <div class="pr-keyfold-in">
        <p class="pr-key-note">It also opens what a pass opens, with no pass bought: batches of up to ${esc(PAID_VERIFY_BATCH)} addresses, and History, ${esc(SERIES_CREDITS_PER_PASS)} token-days every ${esc(KEY_SERIES_WINDOW_MIN)} minutes. No renewal: a new key after ${esc(SOLD_KEY_DAYS)} days.</p>
        ${keySale ? `<div class="pr-ways">
          <p class="pr-ways-k">Two ways to buy it, either one:</p>
          <p><b>For an agent:</b> let its own wallet buy at <code>GET ${esc(keySale.path)}</code>${esc(net)}. It signs a new session every hour by itself.</p>
          <p><b>In a browser:</b> buy on the <a href="impostors#key30">Impostor Report</a>. Your wallet signs each one-hour session by hand.</p>
        </div>` : ''}
        <div class="pr-terms"><p class="pr-terms-k">The key's terms</p><p>${esc(keyTermsOf(keySale))}${keySale ? ` Send it in the <code>X-POS-Key</code> header: it opens a one-hour session signed by the wallet that paid (<code>POST ${esc(keySale.path)}/session</code>).` : ''}</p></div>
      </div>
    </details>`

  // The calculator: a form the script brings to life (hidden until it does: no dead control without it). Its figures
  // are the limiter's and the configuration's, in data- attributes; the rule above it says the same in words for a
  // reader with no script, and the script hides it once the form works.
  const kinds = kindsOf(L)
  // Each choice's own toggle sits beside it, in one group that never breaks (review of #744), always shown and live
  // only with its choice: batches with token checks, the wallet with the simulated buy, the chains with wallet scans.
  const chainOpts = [['both', 'both chains', scanCap?.both], ['base', 'Base', scanCap?.base], ['robinhood', 'Robinhood Chain', scanCap?.robinhood]].filter((o, i) => i === 0 || o[2])
  /** @param {ReturnType<typeof kindsOf>[number]} k */
  const toggleOf = (k) => k.batch ? `<label class="pr-toggle" data-batch-toggle><input type="checkbox" name="batch"${k.first ? '' : ' disabled'}><span>in batches</span></label>`
    : k.walletUnits ? `<label class="pr-toggle" data-wallet-toggle><input type="checkbox" name="wallet"${k.first ? '' : ' disabled'}><span>with a wallet <i>${esc(k.walletUnits)}u</i></span></label>`
    : k.scan && scanCap?.both ? `<label class="pr-toggle pr-select"><span class="sr-only">Which chains</span><select name="chain"${k.first ? '' : ' disabled'}>${chainOpts.map((o) => `<option value="${o[0]}">${esc(o[1])}</option>`).join('')}</select></label>`
    : ''
  const chips = kinds.map((k) => `${toggleOf(k) ? '<span class="pr-chip-group">' : ''}<label class="pr-chip pr-t-${k.tone}"><input type="radio" name="kind" value="${esc(k.key)}" data-units="${esc(k.units)}"${k.batch ? ' data-batch' : ''}${k.scan ? ' data-scan' : ''}${k.node ? ' data-node' : ''}${k.walletUnits ? ` data-units-wallet="${esc(k.walletUnits)}"` : ''}${k.first ? ' checked' : ''}><span>${esc(k.label)} <i>${esc(k.units)}u</i></span></label>${toggleOf(k) ? `${toggleOf(k)}</span>` : ''}`).join('')
  const seg = (/** @type {string} */ zone, /** @type {string} */ label) => `<span class="pr-seg pr-seg-${zone}" data-seg="${zone}">${label}</span>`
  const calc = `<section class="pr-calc" id="calc" aria-labelledby="calc-title">
      <div class="pr-calc-head"><h2 id="calc-title">What will my agent pay?</h2><p class="pr-calc-k">an estimate · paid in USDC, 1 USDC ≈ $1</p></div>
      <p class="pr-rule" data-calc-rule>Calls a minute × units a call. Up to ${esc(L.freePerMinute)} units a minute is free.${rated ? ` Past that, a pass: ${esc(price)} USDC for ${esc(rated.passMinutes)} minutes at up to ${esc(rated.passRate)} units a minute, so about ${esc(usdc(passesPerHour * rated.priceUsd))} USDC for each busy hour.` : ''} Over ${esc(rated ? rated.passRate : L.freePerMinute)} units a minute: not sold today.${scanCap?.both ? ` A wallet scan is ${esc(L.scanUnits)} units, and node load holds it to about ${esc(scanCap.both)} a minute for both chains, paid or not.` : ''}${scanDailyText(scanDaily)} Write to <a href="mailto:${esc(KEY_CONTACT)}">${esc(KEY_CONTACT)}</a>.</p>
      <form class="pr-calc-form" data-calc data-free="${esc(L.freePerMinute)}"${rated ? ` data-pass-rate="${esc(rated.passRate)}" data-pass-usd="${esc(price)}" data-pass-minutes="${esc(rated.passMinutes)}" data-pass-cooldown="${esc(rated.cooldownMinutes)}"` : ''} data-max-batch="${esc(L.maxBatch)}" data-addresses-per-unit="${esc(L.addressesPerUnit)}"${keySale ? ` data-key-usd="${esc(usdc(keySale.usd))}" data-key-rate="${esc(SOLD_UNITS_PER_MINUTE)}"` : ''}${scanCap?.both ? ` data-scan-cap="${esc(scanCap.both)}"` : ''}${scanCap?.both && scanCap?.base ? ` data-scan-cap-base="${esc(scanCap.base)}"` : ''}${scanCap?.both && scanCap?.robinhood ? ` data-scan-cap-robinhood="${esc(scanCap.robinhood)}"` : ''}${scanCap?.both && scanCap?.site ? ` data-scan-site="${esc(scanCap.site)}"` : ''}${scanCap?.both && scanCap?.siteBase ? ` data-scan-site-base="${esc(scanCap.siteBase)}"` : ''}${scanCap?.both && scanCap?.siteRobinhood ? ` data-scan-site-robinhood="${esc(scanCap.siteRobinhood)}"` : ''}${scanCap?.both && scanCap?.siteFree ? ` data-scan-site-free="${esc(scanCap.siteFree)}"` : ''}${scanCap?.both && scanCap?.siteFreeBase ? ` data-scan-site-free-base="${esc(scanCap.siteFreeBase)}"` : ''}${scanCap?.both && scanCap?.siteFreeRobinhood ? ` data-scan-site-free-robinhood="${esc(scanCap.siteFreeRobinhood)}"` : ''} data-contact="${esc(KEY_CONTACT)}" hidden>
        <div class="pr-calc-in">
          <fieldset class="pr-chips"><legend>1 · What does it mostly call? <i class="pr-legend-k">u = units</i></legend>${chips}</fieldset>
          <label class="pr-range" for="calc-calls"><span data-calc-calls-k data-k="2 · Calls a minute from each address, when busy" data-k-batch="2 · Tokens a minute from each address, when busy">2 · Calls a minute from each address, when busy</span><output data-calc-calls for="calc-calls">20</output></label>
          <input id="calc-calls" name="calls" type="range" min="1" max="120" value="20">
          <label class="pr-range" for="calc-hours"><span>3 · Hours a day that busy</span><output data-calc-hours for="calc-hours">4 h</output></label>
          <input id="calc-hours" name="hours" type="range" min="1" max="24" value="4">
          <div class="pr-several-row"><label class="pr-toggle pr-several"><input type="checkbox" name="several"><span>4 · It runs from several addresses, or serverless:</span></label><label class="pr-toggle pr-select"><span class="sr-only">How many addresses</span><select name="addresses" disabled>${[2, 3, 5, 10].map((n) => `<option value="${n}">${n} addresses</option>`).join('')}</select></label></div>
        </div>
        <div class="pr-result" data-calc-result>
          <div class="pr-money">
            <p><span data-calc-day-k>About a day</span><b data-calc-day></b></p>
            <p><span data-calc-month-k>About a month (30 days)</span><b data-calc-month></b></p>
          </div>
          <p class="pr-fit" data-calc-fit role="status" aria-live="polite"></p>
          <p class="pr-fit-note" data-calc-note></p>
${scanDailyText(scanDaily) ? `          <p class="pr-fit-aside" data-aside="scan" hidden>${scanDailyText(scanDaily).trim()}</p>\n` : ''}${nodeShareText(nodeShare) ? `          <p class="pr-fit-aside" data-aside="simulate" hidden>${esc(nodeShareText(nodeShare))}</p>\n` : ''}        </div>
        <div class="pr-meter">
          <p class="pr-meter-head"><span>units a minute</span><output data-calc-units></output></p>
          <div class="pr-meter-bar">${seg('free', `Free · 0\u2013${esc(L.freePerMinute)}`)}${rated ? seg('pass', `Pass · ${esc(L.freePerMinute + 1)}\u2013${esc(rated.passRate)}`) : ''}${seg('talk', 'Talk to us')}<i class="pr-marker" data-calc-marker aria-hidden="true"></i></div>
        </div>
      </form>
      <p class="pr-calc-foot">Mixed calls? Add up the units (free is ${esc(L.freePerMinute)} in any 60 seconds${rated ? `, a pass ${esc(rated.passRate)}` : ''} for one IP address, one /56 on IPv6) and leave room for bursts.${rated ? ` Assumes busy minutes come in runs; scattered busy minutes may each need a pass (${esc(price)} USDC). History is priced apart: one pass = one token's history, ${esc(spanOf(Math.floor(SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.day)))} daily or ${esc(spanOf(Math.floor(SERIES_CREDITS_PER_PASS / SERIES_COST_PER_DAY.hour)))} hourly.` : ''}</p>
    </section>
    <details class="pr-fold" id="units">
      <summary>What a call costs, in units</summary>
      <div class="pr-table-box"><table class="pr-units-table"><thead><tr><th>Call</th><th>REST / MCP</th><th class="n">Units</th></tr></thead><tbody>${unitRows}</tbody></table></div>
    </details>`

  // The questions, each answered as the code does it (apps/pricing-page.test.mjs holds the words): x402, the gas
  // (the payer signs a transfer; whoever settles it, our wallet or the facilitator, sends it and pays the gas), a
  // failed payment (a pass or key is granted from a confirmed on-chain receipt only), the limit (limitGate: a 402 with
  // the pass offer, or 429 with passes off), many addresses (clientKey: an IP, an IPv6 /56; a pass is that key's), and no
  // wallet (the module's own settlement refuses a payer with code; the key's session is a personal_sign).
  const faq = [
    ['What is x402?', 'An open standard for paying for an API call over plain HTTP: the server answers 402 with a price, the client pays in USDC and sends the call again.'],
    ['Who pays the gas?', `Not you. You sign a USDC transfer; whoever settles it, our own wallet or the x402 facilitator, sends it to the chain and pays the gas.${pass ? ` ${price} USDC is ${price} USDC.` : ''}`],
    ['What if a payment fails?', 'Nothing moves and nothing is unlocked: a pass or a key is issued only once its payment is confirmed on chain. If that is slow, the answer says so, and the same request with the same payment is never charged twice.'],
    ['What happens at the limit?', rated
      ? `Past ${L.freePerMinute} units in 60 seconds, a call answers 402 with the pass offer: an x402 client pays it and goes on. Without one, wait: the minute slides, and units free up within 60 seconds. Nothing is charged unless your client signs.`
      : pass ? `${raiseText} Past the free minute, wait: it slides, and units free up within 60 seconds.`
      : `Past ${L.freePerMinute} units in 60 seconds, a call answers 429: wait, the minute slides, and units free up within 60 seconds.`],
    ...(pass ? [
      ['Can my agent overspend?', `Except on History, no call charges again while a pass is live: one address buys at most one pass per ${buyEvery} minutes, ${usdc(pass.priceUsd * 24 * 60 / buyEvery)} USDC a day, running flat out. On History, once a pass's credits are spent, a new pass adds ${pass.passMinutes} minutes to the live one, at most one pass every ${pass.cooldownMinutes} minutes from one address or one wallet. History and the 30-day key are bought only by a call for them, and only what your client signs is paid.`],
      ['My agent runs from many IP addresses?', `Each address (on IPv6, each /56 network) has its own free ${L.freePerMinute} units, and a pass covers only the address that paid it. One wallet buys at most one pass every ${pass.cooldownMinutes} minutes and a pass lasts ${pass.passMinutes}, so one wallet keeps ${Math.max(1, Math.floor(pass.passMinutes / (pass.cooldownMinutes || pass.passMinutes)))} ${Math.max(1, Math.floor(pass.passMinutes / (pass.cooldownMinutes || pass.passMinutes))) === 1 ? 'address' : 'addresses'} paid; more need more wallets.${keySale ? ` A 30-day key is one shared ${SOLD_UNITS_PER_MINUTE} units a minute for all of them.` : ''}`],
      ['Does paying help when the node is busy?', 'Yes. Room is kept for live quotes when the node is busy: a share of the node\'s answers each minute goes only to callers with a live pass or a key.'],
      ...(rated ? [['My agent uses MCP and can\'t pay.', 'Buy a pass from the same address with any x402 client at /api/pass. It covers the MCP server too.']] : []),
    ] : []),
    ['Several workers on one key?', `Start one session and share its token. A new session ends the old one, and more than ${FREEZE_AFTER} takeovers in an hour freeze the key.`],
    ['I have no crypto wallet.', 'You don’t need one for the free tier, the website or the MCP server. To pay, use a plain wallet (an EOA) holding USDC on Base: a contract (smart) wallet can be refused, and can’t use the 30-day key.'],
  ]

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pricing · Proof of Stock</title>
  <meta name="description" content="${esc(rated ? `Free at ${L.freePerMinute} units a minute. Over it, a ${rated.passMinutes}-minute pass for ${price} USDC on Base, paid per call over x402. No account, no subscription.` : `Free at ${L.freePerMinute} units a minute. No account, no subscription.`)}">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  ${assets.pricingJs ? `<script src="${esc(assets.pricingJs)}" defer></script>` : ''}
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx ap pr">
  <div class="pr-glows" aria-hidden="true"><span class="pr-glow pr-glow-ok"></span><span class="pr-glow pr-glow-accent"></span><span class="pr-glow pr-glow-warn"></span></div>
  ${siteBar({ current: 'pricing' })}
  <main class="ap-main pr-main">
    <section class="ap-hero pr-hero">
      <p class="pr-pill"><span class="pr-dot"></span>Pricing · USDC on Base</p>
      <h1>${esc(perSecondOf(L.freePerMinute))}, free.<br><em>${rated ? `Pay ${esc(price)} USDC only for a busier ${esc(rated.passMinutes)} minutes.` : 'Past the minute, wait for it to slide.'}</em></h1>
      <p class="ap-lede">No sign-up. No key to start. ${esc(L.freePerMinute * L.addressesPerUnit)} token addresses a minute fit in the free tier when sent in batches.</p>
    </section>
    <div class="pr-tiers">
      ${freeCard}
      ${passCard}
      ${keyCard}
    </div>
    ${rated ? `<p class="pr-who">A pass is speed for one address, by the ${esc(rated.passMinutes)} minutes. A key is one shared limit for many addresses, plus older look-alike cases and live signals.</p>` : ''}
    ${keyFold}

    ${calc}

    <section class="pr-pay" id="pay" aria-labelledby="pay-title">
      <h2 id="pay-title">How an agent pays</h2>
      ${rated ? `<ol class="pr-steps">
        <li><span class="pr-step-k">402</span><b>Past free, the call answers 402</b><span>with a price: ${esc(price)} USDC.</span></li>
        <li><span class="pr-step-k">sign</span><b>The client signs that amount</b><span>in USDC on Base. No gas from you.</span></li>
        <li><span class="pr-step-k pr-step-ok">200</span><b>It sends the call again and gets the answer</b><span>Paid in full, or not at all.</span></li>
      </ol>
      <p class="pr-pay-note">Any x402 client does all three by itself. Buy a pass up front with <code>GET /api/pass</code>, or let the first refused call buy it.</p>` : pass ? `<p class="pr-pay-note">${esc(raiseText)} Any x402 client pays it by itself.</p>` : '<p class="pr-pay-note">Passes are not sold on this server: every call here is free under the rate limit.</p>'}
    </section>

    <section class="pr-faq" id="faq" aria-labelledby="faq-title">
      <h2 id="faq-title">Questions</h2>
      ${faq.map(([q, a]) => `<details class="pr-q"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n      ')}
    </section>

    <p class="st-note pr-foot">Prices in USDC on Base. Not investment advice. · <a href="openapi.json">openapi.json</a> · <a href="docs/how-to/pay-per-call.md">Pay per call guide</a> · v${esc(version)} · <a href="terms">Terms</a> · <a href="privacy">Privacy</a></p>
  </main>
  ${siteFoot()}
</body>
</html>`
}
