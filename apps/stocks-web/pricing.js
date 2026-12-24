// @ts-check
// apps/stocks-web/pricing.js: /pricing's cost calculator (apps/stocks-pricing-page.mjs). What an agent mostly calls,
// how many calls a minute each address makes when busy, and for how many hours a day: about what a day and a month cost
// in USDC, free, as passes, or "talk to us". Every figure is read from the form's data- attributes, which the server
// writes from the rate limiter's constants and the x402 configuration: this file holds none of its own. Without it the
// form stays hidden and the rule in words above it says the same.
//
// estimate() is the whole of the arithmetic, and apps/pricing-calc.test.mjs runs this very file on the constants:
//   - token checks are counted one by one, a unit each, unless "in batches" is ticked (24.12, an outside test: batching
//     them silently made 61 a minute cheaper than 60). In batches (up to data-max-batch addresses, one unit per
//     data-addresses-per-unit) they cost ceil(n / that) units a minute;
//   - a wallet scan is metered like any call (limitGate, data-units of the minute): free while the scans fit in the
//     free minute, a pass past it. It also reads the chain, so the scans' node budget holds a caller to about
//     data-scan-cap a minute for both chains, or data-scan-cap-base / data-scan-cap-robinhood for one, paid or not:
//     what is asked past that is never priced as served, the demand is shown whole and the answer is "talk to us",
//     saying how many of the scans can run (the meter's marker stands in "talk to us" too);
//   - a pass covers up to data-pass-rate units a minute for data-pass-minutes, for the address that paid; past its
//     rate nothing is sold. A pass bought while one is live adds its minutes to it: it never raises the rate;
//   - from several addresses (or serverless) each one needs its own pass, and a wallet buys at most one pass every
//     data-pass-cooldown minutes, so it keeps passMinutes / cooldown addresses paid; the 30-day key (data-key-rate,
//     data-key-usd, only while it is on sale) is one shared limit for all of them, compared in the pass zone only;
//   - scans from several addresses share the scans' whole node budget too: all callers together get about data-scan-site
//     (or data-scan-site-base / -robinhood) scans a minute, so past that the addresses' scans together are talk to us
//     (review of #752, 24.12). Unpaid callers together get only data-scan-site-free (and its one-chain figures) while the
//     scans' paid reserve is enforced: free-zone addresses are held to that, paid ones to the whole figure;
//   - passes are bought for the busy hours only: hours × (60 / minutes) a day; the rest of the day stays free.
(function () {
  /**
   * The page's figures, as the form's data- attributes carry them. A figure the server did not write is null.
   * @typedef {{ free: number, passRate: number | null, passUsd: number | null, passMinutes: number | null,
   *   passCooldown?: number | null, maxBatch: number | null, perUnit: number | null, scanCap: number | null,
   *   scanCapBase?: number | null, scanCapRobinhood?: number | null,
   *   scanSite?: number | null, scanSiteBase?: number | null, scanSiteRobinhood?: number | null,
   *   scanSiteFree?: number | null, scanSiteFreeBase?: number | null, scanSiteFreeRobinhood?: number | null,
   *   keyUsd?: number | null, keyRate?: number | null, contact?: string | null }} Figures
   */
  /**
   * What the reader asked: calls a minute, busy hours a day, units a call, whether token checks go in batches, whether
   * it is a scan and of which chains, and from how many addresses.
   * @typedef {{ calls: number, hours: number, units: number, batch: boolean, scan: boolean, chain?: string,
   *   several?: boolean, addresses?: number }} Ask
   */
  /**
   * `units` is one address's demand, whole; `served` how many of the calls asked can run (fewer only past the scan
   * ceiling). `n` addresses; `day` and `month` are for all of them; `wallets` the fewest wallets that can pay for them.
   * `crowded`: the addresses' scans together past what the whole site serves (`site` a minute; `unpaid` when that is
   * what unpaid callers get, the paid reserve kept back).
   * @typedef {{ asked: number, served: number, capped: boolean, cap: number | null, crowded?: boolean, site?: number | null, unpaid?: boolean, units: number, batched: boolean,
   *   zone: 'free' | 'pass' | 'talk', passes: number, n: number, wallets: number | null, keeps: number | null,
   *   day: number | null, month: number | null }} Estimate
   */

  var CHAIN_NAMES = /** @type {Record<string, string>} */ ({ base: 'Base', robinhood: 'Robinhood Chain' })

  /**
   * The scan ceiling for the chains asked: both (data-scan-cap) or one.
   * @param {Figures} F
   * @param {string | undefined} chain
   * @returns {number | null}
   */
  function capOf (F, chain) {
    if (chain === 'base') return F.scanCapBase || null
    if (chain === 'robinhood') return F.scanCapRobinhood || null
    return F.scanCap || null
  }

  /**
   * What the whole site serves of the chains asked, all callers together (data-scan-site and its one-chain figures).
   * @param {Figures} F
   * @param {string | undefined} chain
   * @returns {number | null}
   */
  function siteOf (F, chain) {
    if (chain === 'base') return F.scanSiteBase || null
    if (chain === 'robinhood') return F.scanSiteRobinhood || null
    return F.scanSite || null
  }

  /**
   * What unpaid callers together get of the chains asked (data-scan-site-free and its one-chain figures): the whole figure
   * less the scans' paid reserve while it is enforced. Unset, it is the whole figure.
   * @param {Figures} F
   * @param {string | undefined} chain
   * @returns {number | null}
   */
  function unpaidSiteOf (F, chain) {
    if (chain === 'base') return F.scanSiteFreeBase || siteOf(F, chain)
    if (chain === 'robinhood') return F.scanSiteFreeRobinhood || siteOf(F, chain)
    return F.scanSiteFree || siteOf(F, chain)
  }

  /**
   * @param {Ask} input
   * @param {Figures} F
   * @returns {Estimate}
   */
  function estimate (input, F) {
    var asked = input.calls
    var cap = input.scan ? capOf(F, input.chain) : null
    var capped = Boolean(cap && asked > cap)
    var served = cap && capped ? cap : asked
    var units = asked * input.units
    var batched = false
    if (input.batch && F.perUnit) { units = Math.ceil(asked / F.perUnit); batched = true }
    var n = input.several ? Math.max(2, Math.floor(input.addresses || 2)) : 1
    // Scans from several addresses share the whole site's scan budget: past it together, no pass serves them. Unpaid
    // (free-zone) addresses share only what is left of it for unpaid callers.
    var unpaid = units <= F.free
    var site = input.scan && n > 1 ? (unpaid ? unpaidSiteOf(F, input.chain) : siteOf(F, input.chain)) : null
    unpaid = Boolean(unpaid && site && site !== siteOf(F, input.chain))
    var crowded = Boolean(!capped && site && n * asked > site)
    // Calls no one can serve are never priced as covered: past the scan ceiling it is talk to us, paid or not.
    /** @type {'free' | 'pass' | 'talk'} */
    var zone = capped || crowded ? 'talk' : units <= F.free ? 'free' : (F.passRate && units <= F.passRate ? 'pass' : 'talk')
    var passes = zone === 'pass' && F.passMinutes ? Math.ceil(input.hours * 60 / F.passMinutes) : 0
    // A wallet buys at most one pass every passCooldown minutes (and each address one at a time): it keeps
    // passMinutes / passCooldown addresses paid, never fewer than one.
    var keeps = F.passCooldown && F.passMinutes ? Math.max(1, Math.floor(F.passMinutes / F.passCooldown)) : null
    var wallets = zone === 'pass' && keeps ? Math.ceil(n / keeps) : null
    var day = zone === 'pass' ? Math.round(passes * n * (F.passUsd || 0) * 1e6) / 1e6 : (zone === 'free' ? 0 : null)
    return { asked: asked, served: served, capped: capped, cap: cap, crowded: crowded, site: site, unpaid: unpaid, units: units, batched: batched, zone: zone, passes: passes, n: n, wallets: wallets, keeps: keeps, day: day, month: day == null ? null : Math.round(day * 30 * 1e6) / 1e6 }
  }

  /**
   * The scans past the node's ceiling, in words: how many of those asked can run, and whether a pass is what serves
   * them (a ceiling over the free scans whose units a pass can carry) or node load holds them, paid or not.
   * @param {Estimate} e
   * @param {number} unitsPerScan
   * @param {string | undefined} chain
   * @param {Figures} F
   * @returns {{ verdict: string, note: string }}
   */
  function scanWords (e, unitsPerScan, chain, F) {
    var cap = e.cap || 0
    var free = Math.floor(F.free / unitsPerScan)
    var byPass = cap > free && Boolean(F.passRate) && cap * unitsPerScan <= (F.passRate || 0)
    var one = chain === 'base' || chain === 'robinhood'
    var where = one ? ' on ' + CHAIN_NAMES[/** @type {string} */ (chain)] : ' for both chains'
    // For both chains, what one chain alone gets, so the reader knows the choice is there.
    var alone = !one && F.scanCapBase && F.scanCapRobinhood ? ' (about ' + F.scanCapBase + ' on Base alone, ' + F.scanCapRobinhood + ' on Robinhood Chain alone)' : ''
    return {
      verdict: (byPass ? 'A pass serves about ' : 'Node load serves about ') + cap + ' of your ' + e.asked + ' scans a minute' + (one ? where : '') + '.',
      note: 'A scan is ' + unitsPerScan + ' units and reads the chain, so node load holds one address to about ' + cap + ' a minute' + where + alone + ', paid or not: for more, write to ' + F.contact + '.',
    }
  }

  // "≈ $0.24", "≈ $43.20": always in cents. Paid in USDC, 1 USDC ≈ $1 (said in the calculator's head).
  /** @param {number} v @returns {string} */
  function money (v) { return v === 0 ? '$0' : '≈ $' + v.toFixed(2) }

  // Where the marker stands on the meter, in percent: linear in the free part, logarithmic across the pass part, and
  // logarithmic again past it, never past the end.
  /** @param {number} units @param {Figures} F @returns {number} */
  function markerAt (units, F) {
    var freeW = F.passRate ? 30 : 60, passW = F.passRate ? 50 : 0
    if (units <= F.free) return Math.max(1, units / F.free * freeW)
    if (F.passRate && units <= F.passRate) return freeW + Math.log(units / F.free) / Math.log(F.passRate / F.free) * passW
    return Math.min(99, freeW + passW + Math.log10(units / (F.passRate || F.free)) * 40)
  }

  // The marker for an estimate: where its units stand, except that scans past their ceiling are "talk to us" whatever
  // their units, so the marker stands in that segment with the verdict (24.12, an outside test).
  /** @param {Estimate} e @param {Figures} F @returns {number} */
  function markerOf (e, F) {
    var at = markerAt(e.units, F)
    var talkFrom = F.passRate ? 80 : 60
    return e.zone === 'talk' && at < talkFrom + 4 ? talkFrom + 4 : at
  }

  /**
   * The verdict and the one-sentence note for an estimate.
   * @param {Estimate} e
   * @param {Ask} input
   * @param {Figures} F
   * @returns {{ verdict: string, note: string }}
   */
  function wordsOf (e, input, F) {
    if (e.capped) return scanWords(e, input.units, input.chain, F)
    if (e.crowded) {
      var on = input.chain === 'base' || input.chain === 'robinhood' ? ' on ' + CHAIN_NAMES[/** @type {string} */ (input.chain)] : ''
      return { verdict: (e.unpaid ? 'Unpaid callers together get about ' + e.site + ' scans a minute' + on + '.' : 'The whole site serves about ' + e.site + ' scans a minute' + on + ', for every caller together.'),
        note: e.n + ' addresses × ' + e.asked + ' is ' + (e.n * e.asked) + ' a minute: more than that, so no pass covers it. Write to ' + F.contact + '.' }
    }
    if (e.zone === 'free' && e.batched) {
      return { verdict: 'Free, in batches.', note: e.asked + ' tokens a minute in batches of up to ' + F.maxBatch + ' is ' + e.units + ' units (1 per ' + F.perUnit + ' addresses).' }
    }
    if (e.zone === 'free') {
      var freeScans = Math.floor(F.free / input.units)
      return { verdict: 'Free. Fits in ' + F.free + ' units a minute.', note: input.scan ? 'A scan is ' + input.units + ' units, so ' + (freeScans === 1 ? 'one a minute is' : freeScans + ' a minute are') + ' free.' : 'No key, no wallet, no payment.' }
    }
    if (e.zone === 'pass') {
      var restFree = input.hours >= 24 ? '' : ', the rest of the day free'
      var head = e.units + ' units a minute' + (e.batched ? ', in batches' : '')
      // A pass is one address's (clientKey), and the server paces purchases per address and per paying wallet: from
      // several addresses each needs its own pass, and one wallet keeps `keeps` of them paid. Where the 30-day key is
      // sold, it is one shared limit for all of them: compared with the passes it replaces.
      // The pacing itself (a wallet buys one pass every cooldown minutes) is said in the FAQ (review of #752: simpler).
      if (e.n > 1) {
        var wallets = e.wallets == null ? '' : ' · needs ' + e.wallets + (e.wallets === 1 ? ' wallet' : ' wallets') + ' (one wallet covers ' + e.keeps + (e.keeps === 1 ? ' address' : ' addresses') + ')'
        var key = ''
        if (F.keyUsd && F.keyRate) {
          var all = e.units * e.n, month = e.month || 0
          key = all > F.keyRate ? ' A 30-day key (' + F.keyRate + ' u a minute shared) is too small for ' + all + ' u.'
            : ' A 30-day key (' + F.keyUsd + ' USDC, ' + F.keyRate + ' u a minute shared) costs ' + (month > F.keyUsd ? 'less' : month < F.keyUsd ? 'more' : 'the same') + '.'
        }
        return { verdict: 'A ' + F.passUsd + ' USDC pass for every ' + F.passMinutes + ' busy minutes, on each of ' + e.n + ' addresses.',
          note: e.units + ' u a minute each' + (e.batched ? ', in batches' : '') + ' · ' + (e.passes * e.n) + ' passes a day' + wallets + '.' + key }
      }
      return { verdict: 'A ' + F.passUsd + ' USDC pass for every ' + F.passMinutes + ' busy minutes.', note: head + ': ' + e.passes + ' passes a day' + restFree + '.' }
    }
    return { verdict: F.passRate ? 'More than a pass covers (' + F.passRate + ' units a minute).' : 'More than the free ' + F.free + ' units a minute.',
      note: 'Over ' + (F.passRate || F.free) + ' units a minute is not sold today: write to ' + F.contact + '.' }
  }

  // Under node (the test runs this file in a sandbox that hands it `module`), only the arithmetic is handed back.
  /** @type {{ exports: unknown } | undefined} */
  var host = /** @type {any} */ (globalThis).module
  if (typeof host === 'object' && host) { host.exports = { estimate: estimate, money: money, markerAt: markerAt, markerOf: markerOf, scanWords: scanWords, wordsOf: wordsOf }; return }

  var found = /** @type {HTMLFormElement | null} */ (document.querySelector('form[data-calc]'))
  if (!found) return
  var form = found
  /** @param {string} k @returns {number | null} */
  var num = function (k) { var v = form.getAttribute(k); return v == null ? null : Number(v) }
  /** @type {Figures} */
  var F = { free: num('data-free') || 0, passRate: num('data-pass-rate'), passUsd: num('data-pass-usd'), passMinutes: num('data-pass-minutes'), passCooldown: num('data-pass-cooldown'), maxBatch: num('data-max-batch'), perUnit: num('data-addresses-per-unit'), scanCap: num('data-scan-cap'), scanCapBase: num('data-scan-cap-base'), scanCapRobinhood: num('data-scan-cap-robinhood'), scanSite: num('data-scan-site'), scanSiteBase: num('data-scan-site-base'), scanSiteRobinhood: num('data-scan-site-robinhood'), scanSiteFree: num('data-scan-site-free'), scanSiteFreeBase: num('data-scan-site-free-base'), scanSiteFreeRobinhood: num('data-scan-site-free-robinhood'), keyUsd: num('data-key-usd'), keyRate: num('data-key-rate'), contact: form.getAttribute('data-contact') }
  /** @param {string} s @returns {HTMLElement} */
  var $ = function (s) { return /** @type {HTMLElement} */ (form.querySelector(s)) }
  var calls = /** @type {HTMLInputElement} */ ($('#calc-calls')), hours = /** @type {HTMLInputElement} */ ($('#calc-hours'))
  var result = $('[data-calc-result]'), marker = $('[data-calc-marker]')
  var wallet = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name=wallet]'))
  var batch = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name=batch]'))
  var chain = /** @type {HTMLSelectElement | null} */ (form.querySelector('select[name=chain]'))
  var several = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name=several]'))
  var addresses = /** @type {HTMLSelectElement | null} */ (form.querySelector('select[name=addresses]'))

  function show () {
    var k = form.querySelector('input[name=kind]:checked')
    if (!k) return
    var kind = k.getAttribute('value') || ''
    // Each choice's own toggle is always shown beside it (nothing moves), and live only with it: the wallet with the
    // simulated buy, batches with token checks, the chains with wallet scans; the count with several addresses.
    var withWallet = k.hasAttribute('data-units-wallet')
    if (wallet) wallet.disabled = !withWallet
    if (batch) batch.disabled = !k.hasAttribute('data-batch')
    if (chain) chain.disabled = !k.hasAttribute('data-scan')
    if (addresses) addresses.disabled = !(several && several.checked)
    var units = Number(withWallet && wallet && wallet.checked ? k.getAttribute('data-units-wallet') : k.getAttribute('data-units'))
    /** @type {Ask} */
    var input = { calls: Number(calls.value), hours: Number(hours.value), units: units, batch: k.hasAttribute('data-batch') && Boolean(batch && batch.checked), scan: k.hasAttribute('data-scan'), chain: chain ? chain.value : 'both', several: Boolean(several && several.checked), addresses: addresses ? Number(addresses.value) : 2 }
    var e = estimate(input, F)
    var w = wordsOf(e, input, F)
    $('[data-calc-calls]').textContent = String(input.calls)
    // In batches slider 2 counts tokens, not calls (both labels are the page's).
    var callsK = $('[data-calc-calls-k]')
    callsK.textContent = (input.batch ? callsK.getAttribute('data-k-batch') : callsK.getAttribute('data-k')) || callsK.textContent
    $('[data-calc-hours]').textContent = input.hours + ' h'
    $('[data-calc-units]').textContent = String(e.units)
    var all = e.n > 1 && e.zone === 'pass'
    $('[data-calc-day-k]').textContent = all ? 'About a day, ' + e.n + ' addresses' : 'About a day'
    $('[data-calc-month-k]').textContent = all ? 'About a month, ' + e.n + ' addresses' : 'About a month (30 days)'
    $('[data-calc-day]').textContent = e.day == null ? 'Let’s talk' : money(e.day)
    $('[data-calc-month]').textContent = e.month == null ? '\u2014' : money(e.month)
    $('[data-calc-fit]').textContent = w.verdict
    $('[data-calc-note]').textContent = w.note
    result.setAttribute('data-zone', e.zone)
    var segs = form.querySelectorAll('[data-seg]')
    for (var i = 0; i < segs.length; i++) segs[i].classList.toggle('on', segs[i].getAttribute('data-seg') === e.zone)
    // A line of the server's own words for some choices (the scans' daily cap, the node's share of simulated buys).
    var asides = form.querySelectorAll('[data-aside]')
    for (var j = 0; j < asides.length; j++) /** @type {HTMLElement} */ (asides[j]).hidden = asides[j].getAttribute('data-aside') !== kind
    // Positioned through the CSSOM: the CSP allows no inline style attribute, and this is not one.
    marker.style.left = markerOf(e, F).toFixed(1) + '%'
  }
  form.addEventListener('input', show)
  form.addEventListener('change', show)
  form.addEventListener('submit', function (ev) { ev.preventDefault() })
  form.hidden = false
  var rule = /** @type {HTMLElement | null} */ (document.querySelector('[data-calc-rule]'))
  if (rule) rule.hidden = true
  show()
})()
