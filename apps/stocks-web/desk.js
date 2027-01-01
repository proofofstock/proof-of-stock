// @ts-check
// /desk's table, filters, "caught" tiles and token panel: the old premium desk's app.js and plain.js, drawn from the
// data the page carries (apps/stocks-desk-page.mjs). No request is made. Every value is written as text, never markup.
;(() => {
  /** @typedef {{ pool: string, dex: string, other_symbol: string, price_usd: number | null, liquidity_usd: number | null, premium_pct: number | null, tx_h1: number | null, tx_h24: number | null }} Pool */
  /** @typedef {{ mint: string, symbol: string, name: string, multiplier: number | null, reference: { price: number, age_s: number, held: boolean } | null, headline: Pool | null, pools: Pool[], all_venue_usd: number | null, issuer_state: { period: string, open_now: boolean | null } | null, flags: string[] }} Row */

  const dataEl = document.getElementById('dk-data')
  if (!dataEl) return
  /** @type {{ asked: number, rows: Row[], flags: Record<string, [string, string, string]> }} */
  const { asked, rows, flags: FLAGS } = JSON.parse(dataEl.textContent || '{}')

  /** @param {string} id @returns {any} */
  const $ = (id) => document.getElementById(id)
  /** @param {string} tag @param {string | null} [cls] @param {string | null} [text] @returns {any} */
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
  /** @param {number | null | undefined} x @returns {string} */
  const usd = (x) => (x == null ? 'n/a' : '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  /** @param {number | null | undefined} x */
  const depth = (x) => (x == null ? 'n/a' : x >= 999_500 ? '$' + (x / 1e6).toFixed(2) + 'M' : x >= 999.5 ? '$' + Math.round(x / 1e3) + 'k' : '$' + Math.round(x))
  /** @param {number | null | undefined} x */
  const pct = (x) => (x == null ? 'n/a' : (x > 0 ? '+' : '') + (Math.abs(x) >= 1000 ? Math.round(x).toLocaleString('en-US') : x.toFixed(2)) + '%')
  /** @param {number} s */
  const old = (s) => (s < 5400 ? `${Math.max(1, Math.round(s / 60))} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`)

  /** @param {Row} r @param {string} code */
  const has = (r, code) => r.flags.includes(code)
  /** @param {Row} r */
  const premium = (r) => r.headline?.premium_pct ?? null
  const NOISY = ['share_price_old', 'thin_pool', 'no_trades_24h', 'idle_1h', 'pools_disagree']
  /** @param {Row} r */
  const red = (r) => r.flags.some((f) => FLAGS[f][1] === 'red')
  /** @param {Row} r */
  const noisy = (r) => red(r) || r.flags.some((f) => NOISY.includes(f))
  /** "Reliable first": no doubt about the price, then only a held share price (every row while the market is shut), then
   *  the rest. @param {Row} r */
  const doubt = (r) => (noisy(r) ? 2 : r.reference?.held ? 1 : 0)
  /** @param {string} code */
  const chip = (code) => { const [label, level, text] = FLAGS[code]; const c = el('span', 'dk-chip ' + level, label); c.title = text; return c }

  const SORTS = { reliable: 'reliable first', absolute: '|absolute|', high: 'high to low', low: 'low to high' }
  /** @type {keyof typeof SORTS} */
  let sort = 'reliable'

  function drawBoard () {
    const tbody = $('dk-table').tBodies[0]
    tbody.replaceChildren()
    const hideRed = $('dk-hide-red').checked
    const onlyDeep = $('dk-only-deep').checked
    let shallow = 0
    let hiddenRed = 0
    const ordered = [...rows].sort((a, b) => {
      const av = premium(a)
      const bv = premium(b)
      if (av == null || bv == null) return Number(av == null) - Number(bv == null)
      if (sort === 'reliable' && doubt(a) !== doubt(b)) return doubt(a) - doubt(b)
      return sort === 'high' ? bv - av : sort === 'low' ? av - bv : Math.abs(bv) - Math.abs(av)
    })
    for (const r of ordered) {
      // Each filter counts what it hides, so a click that hides nothing says so instead of looking broken.
      // A token not read has no pool to judge: it is shown, not counted among the shallow ones.
      if (onlyDeep && !r.headline && !has(r, 'pool_not_read')) { shallow++; continue }
      if (hideRed && red(r)) { hiddenRed++; continue }
      const tr = el('tr')
      tr.tabIndex = 0
      tr.setAttribute('aria-label', `${r.symbol}: open the token's details`)
      /** @param {string} label @param {string} [cls] @param {string} [text] */
      const td = (label, cls, text) => { const c = el('td', cls, text); c.dataset.label = label; tr.append(c); return c }
      td('Token', 'dk-tok').append(el('b', null, r.symbol), el('span', 'dk-sub', r.name))
      td('Pool price', 'n', usd(r.headline?.price_usd))
      const share = td('Share x multiplier', 'n', r.reference && r.multiplier != null ? usd(r.reference.price * r.multiplier) : 'n/a')
      if (r.multiplier != null) share.append(el('span', 'dk-sub', 'x' + r.multiplier.toFixed(4)))
      // The table's freshness is said once, above it: a row speaks only when its share price is an exception.
      if (r.reference && (r.reference.held || r.reference.age_s > 900)) share.append(el('span', 'dk-sub dk-note', `${r.reference.held ? 'held, ' : ''}${old(r.reference.age_s)} old when collected`))
      const p = premium(r)
      const prem = td('Premium', 'n dk-prem')
      // The bar's width is set from script: a style attribute in the page is what the content policy refuses.
      if (p != null) { const bar = el('span', 'dk-bar'); bar.style.width = Math.min(100, Math.abs(p) * 5) + '%'; prem.append(bar) }
      prem.append(el('span', 'dk-num' + (p != null && red(r) ? ' distrust' : ''), pct(p)))
      td('Pool depth', 'n', depth(r.headline?.liquidity_usd))
      const cell = td('Flags', 'dk-flags')
      const shown = r.flags.filter((f) => FLAGS[f][1] !== 'info')
      if (!shown.length) { const ok = el('span', 'dk-chip ok', 'no flags'); ok.title = 'None of the warnings was found.'; cell.append(ok) }
      for (const f of shown.slice(0, 4)) cell.append(chip(f))
      if (shown.length > 4) cell.append(el('span', 'dk-chip info', `+${shown.length - 4}`))
      tr.addEventListener('click', () => openDetail(r))
      tr.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r) } })
      tbody.append(tr)
    }
    const hidden = []
    if (onlyDeep) hidden.push(`${shallow} without a $10k pool hidden`)
    if (hideRed) hidden.push(hiddenRed ? `${hiddenRed} with a red flag hidden` : 'no shown row has a red flag')
    const missing = asked - rows.filter((r) => !has(r, 'pool_not_read')).length
    const unread = missing > 0 ? `; ${missing} not read in this run` : ''
    $('dk-meta').textContent = `${tbody.rows.length} of ${rows.length} tokens${hidden.length ? ' (' + hidden.join(', ') + ')' : ''}${unread}`
  }

  function drawLegend () {
    const legend = $('dk-legend')
    const codes = [...new Set(rows.flatMap((r) => r.flags))]
    const item = (/** @type {any} */ tag, /** @type {string} */ text) => { const d = el('span', 'dk-legend-item'); d.append(tag, el('span', null, text)); legend.append(d) }
    item(el('span', 'dk-chip ok', 'no flags'), 'None of the warnings was found. It does not say the premium is right.')
    for (const c of codes) item(chip(c), FLAGS[c][2])
  }

  // ---- "Caught on this board": where the obvious reading of the same data would mislead, each on its worst token. ----
  /** @template T @param {T[]} xs @param {(x: T) => number} f @returns {T} */
  const worst = (xs, f) => xs.reduce((a, b) => (f(b) > f(a) ? b : a))
  /** The desk's own formula, for another price or another multiplier. @param {number} price @param {Row} r @param {number} m */
  const premOf = (price, r, m) => (price / (/** @type {number} */ (r.reference?.price) * m) - 1) * 100
  /** @param {Row} r */
  const priced = (r) => premium(r) != null && r.reference != null && r.multiplier != null
  const DUST_USD = 1000

  function traps () {
    /** @type {{ count: number, row: Row, one: string, many: string, detail: string }[]} */
    const out = []
    /** @param {Row[]} list @param {string} one @param {string} many @param {string} detail @param {Row} [row] */
    const add = (list, one, many, detail, row) => { if (list.length) out.push({ count: list.length, row: row || list[0], one, many, detail }) }

    const mult = rows.filter((r) => r.multiplier != null && Math.abs(r.multiplier - 1) > 0.0005)
    const multPriced = mult.filter(priced)
    if (multPriced.length) {
      const w = worst(multPriced, (r) => Math.abs(premOf(/** @type {number} */ (r.headline?.price_usd), r, 1) - /** @type {number} */ (premium(r))))
      add(mult, 'token holds more than one share', 'tokens hold more than one share', `Skip the multiplier and ${w.symbol} reads ${pct(premOf(/** @type {number} */ (w.headline?.price_usd), w, 1))}, not ${pct(premium(w))}.`, w)
    }
    const dead = rows.flatMap((r) => r.pools.filter((p) => (p.liquidity_usd ?? 0) >= 10_000 && p.tx_h24 === 0 && p.premium_pct != null && p.pool !== r.headline?.pool).map((p) => ({ r, p })))
    if (dead.length) {
      const w = worst(dead, (x) => Math.abs(/** @type {number} */ (x.p.premium_pct)))
      out.push({ count: dead.length, row: w.r, one: 'pool lists $10,000+ but had no trade in 24 h', many: 'pools list $10,000+ but had no trade in 24 h', detail: `One ${w.r.symbol} pool, listed with ${depth(w.p.liquidity_usd)}, reads ${pct(w.p.premium_pct)}. Nobody trades it.` })
    }
    add(rows.filter((r) => has(r, 'no_deep_pool')), 'token has no pool holding $10,000', 'tokens have no pool holding $10,000', 'A pool that small moves with one trade, so it sets no premium here.')
    const apart = rows.filter((r) => priced(r) && r.all_venue_usd != null).map((r) => ({ r, all: premOf(/** @type {number} */ (r.all_venue_usd), r, /** @type {number} */ (r.multiplier)) }))
      .filter((x) => Math.abs(x.all - /** @type {number} */ (premium(x.r))) > 0.5)
    if (apart.length) {
      const w = worst(apart, (x) => Math.abs(x.all - /** @type {number} */ (premium(x.r))))
      out.push({ count: apart.length, row: w.r, one: 'token trades apart from its all-venue price', many: 'tokens trade apart from their all-venue price', detail: `The all-venue price puts ${w.r.symbol} at ${pct(w.all)}; its Solana pool trades at ${pct(premium(w.r))}.` })
    }
    add(rows.filter((r) => has(r, 'pools_disagree')), 'token\'s deep pools disagree', 'tokens\' deep pools disagree', 'Which pool you read changes the answer.')
    add(rows.filter((r) => has(r, 'idle_1h') || has(r, 'no_trades_24h')), 'deep pool has not traded in the last hour', 'deep pools have not traded in the last hour', 'Its price is its last trade\'s, not one you can get now. Shown, and marked.')
    const ISSUER = ['multiplier_mismatch', 'multiplier_change_pending', 'mint_paused', 'issuer_halted']
    const warned = rows.filter((r) => ISSUER.some((c) => has(r, c)))
    if (warned.length) add(warned, 'token the issuer or the chain warns about', 'tokens the issuer or the chain warns about', `${warned[0].symbol}: ${FLAGS[/** @type {string} */ (ISSUER.find((c) => has(warned[0], c)))][2]}`)
    return out
  }

  function drawTraps () {
    const box = $('dk-traps')
    const grid = box.querySelector('.dk-traps-grid')
    // Four tiles keep the table in view on a desktop; on a phone two do. The rest are one click away.
    const first = window.matchMedia('(max-width: 720px)').matches ? 2 : 4
    const list = traps()
    for (const t of list) {
      const tile = el('button', 'dk-trap')
      tile.type = 'button'
      tile.append(el('b', null, String(t.count)), el('strong', null, t.count === 1 ? t.one : t.many), el('span', null, t.detail))
      tile.addEventListener('click', () => openDetail(t.row))
      tile.hidden = grid.children.length >= first
      grid.append(tile)
    }
    const more = box.querySelector('.dk-more')
    more.hidden = list.length <= first
    more.textContent = `Show ${list.length - first} more`
    more.addEventListener('click', () => { for (const t of grid.children) t.hidden = false; more.hidden = true })
    box.hidden = !list.length
  }

  // ---- the token panel ----
  /** @type {Element | null} */
  let opener = null

  /** @param {string[]} heads @param {(string | Node)[][]} body */
  function mini (heads, body) {
    const t = el('table', 'dk-mini')
    const tr = (/** @type {string} */ tag, /** @type {(string | Node)[]} */ cells) => { const row = el('tr'); for (const c of cells) { const d = el(tag); d.append(c); row.append(d) } return row }
    const head = el('thead'); head.append(tr('th', heads))
    const tb = el('tbody'); for (const cells of body) tb.append(tr('td', cells))
    t.append(head, tb)
    const wrap = el('div', 'dk-scroll'); wrap.append(t)
    return wrap
  }

  /** The same premium read the obvious ways: real data, the wrong thing to compare. Shown only where it differs. @param {Row} r */
  function obvious (r) {
    if (!priced(r)) return []
    const desk = /** @type {number} */ (premium(r))
    const price = /** @type {number} */ (r.headline?.price_usd)
    const m = /** @type {number} */ (r.multiplier)
    const far = (/** @type {number} */ x) => Math.abs(x - desk) >= 0.05
    /** @type {string[][]} */
    const out = []
    if (Math.abs(m - 1) > 0.0005 && far(premOf(price, r, 1))) out.push(['Pool price against one share', pct(premOf(price, r, 1)), `One ${r.symbol} holds ${Number(m.toFixed(4))} shares, read on chain.`])
    if (r.all_venue_usd != null && far(premOf(r.all_venue_usd, r, m))) out.push(['All-venue price', pct(premOf(r.all_venue_usd, r, m)), 'A blend of every market the token trades on, not the Solana pool you would trade in.'])
    const others = r.pools.filter((p) => p.premium_pct != null && p.pool !== r.headline?.pool && (p.liquidity_usd ?? 0) >= DUST_USD)
    if (others.length) {
      const p = worst(others, (x) => Math.abs(/** @type {number} */ (x.premium_pct) - desk))
      if (far(/** @type {number} */ (p.premium_pct))) {
        const why = [`${depth(p.liquidity_usd)} in it`]
        if ((p.liquidity_usd ?? 0) < 10_000) why.push('too thin to set a premium')
        if (p.tx_h24 === 0) why.push('no trade in 24 h')
        else if (p.tx_h1 === 0) why.push('no trade in the last hour')
        out.push(['The pool furthest from the share', pct(p.premium_pct), why.join(', ') + '.'])
      }
    }
    return out.length ? [['This desk: active deep pool vs share x multiplier', pct(desk), 'The pool\'s own last price against what the token is worth.'], ...out] : []
  }

  /** @param {Row} r */
  function openDetail (r) {
    const panel = $('dk-detail')
    if (!panel.contains(document.activeElement)) opener = document.activeElement
    const body = $('dk-detail-body')
    body.replaceChildren()
    body.append(el('h2', null, `${r.symbol}${r.name ? ' (' + r.name + ')' : ''}`), el('div', 'dk-sub dk-mint', r.mint))
    body.append(el('h3', null, 'Flags'))
    if (!r.flags.length) body.append(el('div', 'dk-flag ok', 'No flag on this token in this collection.'))
    for (const f of r.flags) body.append(el('div', 'dk-flag ' + FLAGS[f][1], FLAGS[f][2]))

    body.append(el('h3', null, 'Numbers'))
    const kv = el('dl', 'dk-kv')
    const add = (/** @type {string} */ k, /** @type {string} */ v) => kv.append(el('dt', null, k), el('dd', null, v))
    add('Premium (active pool)', pct(premium(r)))
    add('Share price (issuer)', r.reference ? `${usd(r.reference.price)}${r.reference.held ? ' (held from an earlier quote)' : ''}, ${old(r.reference.age_s)} old when collected` : 'none')
    add('Multiplier', r.multiplier != null ? String(Number(r.multiplier.toFixed(6))) : 'none')
    add('CoinGecko price (all venues)', usd(r.all_venue_usd))
    add('Issuer trading period', r.issuer_state ? r.issuer_state.period + (r.issuer_state.open_now == null ? '' : r.issuer_state.open_now ? ', open' : ', closed') : 'n/a')
    body.append(kv)

    const read = obvious(r)
    if (read.length) body.append(el('h3', null, 'The obvious reading, and why it is off'), mini(['Reading', 'Premium', 'What it is'], read))

    body.append(el('h3', null, 'Pools'))
    if (!r.pools.length) body.append(el('div', 'dk-sub', 'No pool against a dollar stable or SOL.'))
    else {
      body.append(mini(['Pool', 'Against', 'Price', 'Premium', 'Depth', 'Trades 24h'], r.pools.map((p) => {
        const a = el('a', null, p.dex || 'pool'); a.href = `https://www.geckoterminal.com/solana/pools/${encodeURIComponent(p.pool)}`; a.target = '_blank'; a.rel = 'noopener noreferrer'
        return [a, p.other_symbol, usd(p.price_usd), pct(p.premium_pct), depth(p.liquidity_usd), p.tx_h24 == null ? 'n/a' : String(p.tx_h24)]
      })))
    }
    body.append(el('p', 'dk-sub', 'On-chain data provided by GeckoTerminal. Only pools with $10,000 or more count toward the premium.'))
    panel.hidden = false
    panel.scrollTop = 0
    panel.querySelector('.dk-close').focus()
  }

  function closeDetail () {
    const panel = $('dk-detail')
    if (panel.hidden) return
    panel.hidden = true
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    opener = null
  }
  $('dk-detail').querySelector('.dk-close').addEventListener('click', closeDetail)
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail() })
  // A click outside the panel closes it, except on what opens one: that click opens the next token instead.
  document.addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.isConnected && !e.target.closest('#dk-detail, #dk-table tbody tr, .dk-trap')) closeDetail()
  })
  for (const id of ['dk-hide-red', 'dk-only-deep']) $(id).addEventListener('change', drawBoard)
  $('dk-sort').addEventListener('click', () => {
    const order = /** @type {(keyof typeof SORTS)[]} */ (Object.keys(SORTS))
    sort = order[(order.indexOf(sort) + 1) % order.length]
    $('dk-sort-mark').textContent = SORTS[sort]
    drawBoard()
  })
  const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('.dk-tabs button')])
  for (const b of tabs) {
    b.addEventListener('click', () => {
      for (const x of tabs) x.setAttribute('aria-selected', String(x === b))
      $('dk-board-tab').hidden = b.dataset.tab !== 'board'
      $('dk-method-tab').hidden = b.dataset.tab !== 'method'
      closeDetail()
    })
  }
  drawTraps()
  drawLegend()
  drawBoard()
})()
