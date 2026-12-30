// scan.js: /scan, the wallet scan (apps/stocks-scan-page.mjs). Sends the wallet to POST api/scan in a JSON body and
// draws the answer as it streams in (apps/stocks-wallet-scan.mjs): the contracts read in batches, each holding found,
// compared with the issuer's list, then its verdict, then the whole wallet's.
//
// The drawing follows the stream: a strip of cells per chain, each cell a share of the contracts read (a fixed number of
// cells whatever the count, owner 18.12: a cell per contract made the page screens long), fills as the server reads, a row appears when its
// balance came back, its verdict when the server sent it. Each step is held on screen for a moment so an eye can follow
// it (STEP_MS), never longer than the work and never by a timer of its own. Under prefers-reduced-motion every step is
// drawn at once.
//
// The wallet goes in one request body and nowhere else: not the page's address, not the history, not the visit counter
// (which is told only that a scan ended, and how, as a kind: clean, lookalike, mixed, empty, error).
(() => {
  const $ = (id) => document.getElementById(id)
  const root = $('sc'), form = $('sc-form'), input = $('sc-wallet'), go = $('sc-go'), err = $('sc-err')
  if (!root || !form || !window.fetch) return
  const stage = $('sc-stage'), phase = $('sc-phase'), count = $('sc-count'), scope = $('sc-scope'), verdict = $('sc-verdict'), rows = $('sc-rows'), foot = $('sc-foot'), again = $('sc-again')
  const still = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches
  const ADDRESS = /^0x[0-9a-fA-F]{40}$/
  const CHAIN = { base: 'Base', robinhood: 'Robinhood Chain' }
  const ISSUER_OF = { base: 'Coinbase', robinhood: 'Robinhood' }
  const STEP_MS = { batch: 260, found: 320, compare: 420, verdict: 260 }
  const sleep = (ms) => (still() ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)))
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
  const act = (v) => document.dispatchEvent(new CustomEvent('pos:act', { detail: { x: 'scan', v } }))
  const short = (a) => a.slice(0, 6) + '…' + a.slice(-4)
  // The page moves only to show results, and only when they are off screen (owner, 18.12: an error scrolled it down).
  // Measured by layout, not by the box on screen: the verdict rises in with a transform, and its first frame sits lower.
  const docTop = (e) => { let y = 0; for (let n = e; n; n = n.offsetParent) y += n.offsetTop; return y }
  const bringIn = (e) => { const top = docTop(e) - window.scrollY, bottom = top + e.offsetHeight; if (top < 0 || bottom > window.innerHeight) e.scrollIntoView({ block: 'nearest', behavior: still() ? 'auto' : 'smooth' }) }
  // Why a scan was refused, in words: a route of ours that answers 403, 404 or 405 is not served right now (18.12: the
  // live nginx was behind the release and refused POST /api/scan), not a connection that failed.
  // A 429 with a reset time is the day's cap of wallets from one address: its own words, which say when it resets.
  const refusedWords = (status, error, daily) => status === 429 && daily && error ? error
    : status === 429 ? 'A few scans a minute are free, and this one is past them: wait a minute and scan again.'
    : status === 400 && error ? error.replace(/^./, (c) => c.toUpperCase()) + '.'
      : status === 403 || status === 404 || status === 405 ? 'The scan is not available right now; try again later.'
        : status === 0 ? 'The scan could not reach the server. Check the connection and try again.'
          : 'The scan did not work just now; try again in a minute.'
  // A token's symbol as the issuer writes it (NVDAc on Coinbase's list) and the share's ticker it names.
  const tickerOf = (s) => String(s || '').replace(/c$/, '')

  // ---- the form ----------------------------------------------------------------------------------------------------
  const showErr = (m) => { err.textContent = m; err.hidden = !m; input.setAttribute('aria-invalid', m ? 'true' : 'false') }
  input.addEventListener('input', () => { if (!err.hidden) showErr('') })
  let running = false
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (running) return
    const w = input.value.trim()
    if (!w) return showErr('Paste a wallet address first: 0x followed by 40 characters.')
    if (/\.eth$/i.test(w)) return showErr('Paste the 0x address itself: names like .eth are not looked up here.')
    if (!ADDRESS.test(w)) return showErr('That is not a wallet address: it should be 0x followed by 40 characters (0-9, a-f).')
    showErr('')
    const chain = (form.querySelector('input[name="chain"]:checked') || {}).value || 'both'
    run(w, chain)
  })
  $('sc-again-btn').addEventListener('click', () => { stage.hidden = true; again.hidden = true; root.classList.remove('is-scanning', 'is-done'); input.value = ''; input.focus() })

  // ---- the scene: one strip per chain, a fixed number of cells ----------------------------------------------------------
  // Base reads about 2,000 contracts and Robinhood Chain about 4,200: a cell each made the strip screens tall and pushed
  // the verdict far down (owner, 18.12). Now a chain has CELLS cells at most, each standing for an equal share of its
  // contracts, so the strip keeps its height whatever the count; the counter keeps the exact numbers. The holdings found
  // are the rows below, with their names and links: a lit cell only says where in the read one was found.
  const CELLS = 96
  const scenes = new Map() // chain → { box, cells, of, done, n, cellsN }
  function sceneFor (chain, of) {
    const box = el('div', 'sc-chain-scope')
    box.dataset.chain = chain
    const head = el('div', 'sc-scope-head')
    head.append(el('span', 'sc-scope-chain', CHAIN[chain]), el('span', 'sc-scope-n', `0 / ${of}`))
    box.append(head)
    const cellsN = Math.min(Math.max(0, of | 0), CELLS)
    const s = { chain, box, of, done: 0, n: head.lastChild, cells: [], cellsN }
    if (cellsN) {
      const grid = el('div', 'sc-grid')
      const frag = document.createDocumentFragment()
      for (let i = 0; i < cellsN; i++) frag.append(el('i', 'sc-cell'))
      grid.append(frag)
      s.cells = grid.children
      box.append(grid)
    }
    scope.append(box)
    scenes.set(chain, s)
    return s
  }
  // The cell a contract's index falls in, and the index one past a cell's last contract.
  const cellOf = (s, i) => Math.min(s.cellsN - 1, Math.floor(i * s.cellsN / s.of))
  const cellEnd = (s, c) => Math.ceil((c + 1) * s.of / s.cellsN)
  async function drawBatch (s, from, to, hits, miss = []) {
    s.done = to
    s.n.textContent = `${to} / ${s.of}`
    phase.textContent = `Reading ${CHAIN[s.chain]}: ${to} of ${s.of} contracts`
    if (s.cellsN) {
      // A cell lights once every contract it stands for has been read.
      const first = cellOf(s, from), last = cellOf(s, Math.max(from, to - 1))
      for (let c = first; c <= last; c++) { const e = s.cells[c]; if (e && cellEnd(s, c) <= to) { e.classList.add('read'); e.style.setProperty('--d', String((c - first) / Math.max(1, last - first))) } }
      for (const h of hits) { const e = s.cells[cellOf(s, h)]; if (e) e.classList.add('hit') }
      for (const m of miss) { const e = s.cells[cellOf(s, m)]; if (e) e.classList.add('miss') }
    }
    await sleep(STEP_MS.batch)
  }

  // ---- the rows ------------------------------------------------------------------------------------------------------
  const CHECK = '<svg viewBox="0 0 40 40" class="sc-mark" aria-hidden="true"><circle class="sc-mark-ring" cx="20" cy="20" r="17"/><path class="sc-mark-tick" d="M12.5 20.5l5 5 10-11"/></svg>'
  const CROSS = '<svg viewBox="0 0 40 40" class="sc-mark" aria-hidden="true"><path class="sc-mark-ring" d="M13 4h14l9 9v14l-9 9H13l-9-9V13z"/><path class="sc-mark-tick" d="M14.5 14.5l11 11M25.5 14.5l-11 11"/></svg>'
  const QUERY = '<svg viewBox="0 0 40 40" class="sc-mark" aria-hidden="true"><circle class="sc-mark-ring" cx="20" cy="20" r="17"/><path class="sc-mark-tick" d="M15.5 16a4.5 4.5 0 1 1 6.3 4.1c-1.2.6-1.8 1.4-1.8 2.7v1M20 28.6v.2"/></svg>'
  const DOT = '<svg viewBox="0 0 40 40" class="sc-mark" aria-hidden="true"><circle class="sc-mark-ring" cx="20" cy="20" r="17"/><path class="sc-mark-tick" d="M13 20h14"/></svg>'
  function placeholder (chain) {
    const li = el('li', 'sc-row is-reading')
    li.dataset.chain = chain
    li.innerHTML = '<span class="sc-row-mark"><span class="sc-spin" aria-hidden="true"></span></span><span class="sc-row-main"><span class="sc-sk sc-sk-t"></span><span class="sc-sk sc-sk-n"></span></span><span class="sc-row-state"></span>'
    // Pending, never a verdict: the server says each holding only after its last check of the lists.
    li.querySelector('.sc-row-state').textContent = 'Balance found · verdict once every list is checked'
    rows.append(li)
    return li
  }
  const link = (href, text, cls = 'sc-link') => { const a = el('a', cls, text); a.href = href; return a }
  // The company's logo, on an ORIGINAL card only (apps/stocks-logos.mjs): a real mark on a look-alike would lend it the
  // credibility the card denies. It comes inside the scan's own line as a PNG data: URI, so the page asks no host for it,
  // not even this one. No logo (none known, or the public copy, which carries none): the card keeps its plain look.
  const LOGO_URI = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/
  function logoOf (h) {
    if (!h || h.state !== 'original' || typeof h.logo !== 'string' || h.logo.length > 40000 || !LOGO_URI.test(h.logo)) return null
    const img = el('img', 'sc-logo')
    img.width = 32; img.height = 32; img.loading = 'lazy'; img.decoding = 'async'
    img.alt = h.name || tickerOf(h.symbol) || ''
    img.src = h.logo
    return img
  }
  function fill (li, h) {
    const mark = li.querySelector('.sc-row-mark'), main = li.querySelector('.sc-row-main'), state = li.querySelector('.sc-row-state')
    li.className = 'sc-row is-' + h.state
    main.textContent = ''
    const chainTag = el('span', 'sc-tag sc-tag-chain', CHAIN[h.chain])
    if (h.state === 'original') {
      mark.innerHTML = CHECK
      const t = el('span', 'sc-row-t'); t.append(el('b', 'sc-tick', tickerOf(h.symbol) || '?'), el('span', 'sc-sym', h.symbol || ''))
      const n = el('span', 'sc-row-n', h.name || '');
      main.append(t, n)
      state.textContent = ''
      state.append(el('span', 'sc-state-word', 'Original'), el('span', 'sc-state-sub', `on ${h.issuer || ISSUER_OF[h.chain]}'s list`))
      // One row (owner, 22.12): the amount, its dollar value and the Passport; a line under it only when something is wrong.
      const val = h.health ? valueOf(h.health) : null
      if (val && val.dataset.usd) li.dataset.usd = val.dataset.usd
      if (val && val.classList.contains('is-last')) li.dataset.last = '1'
      li.append(meta(h, chainTag, [link(h.passport, 'Passport')], val))
      const warn = h.health ? warnOf(h.health) : null
      if (warn) li.append(warn)
    } else if (h.state === 'lookalike') {
      mark.innerHTML = CROSS
      const t = el('span', 'sc-row-t'); t.append(el('b', 'sc-tick', h.imitates ? 'Imitates ' + h.imitates : 'Copies an issuer\'s naming'))
      main.append(t, el('span', 'sc-row-n', `Not ${ISSUER_OF[h.chain]}'s token: contract ${short(h.address)}`))
      state.textContent = ''
      state.append(el('span', 'sc-state-word', 'Look-alike'), el('span', 'sc-state-sub', 'not on the issuer\'s list'))
      const links = [link(h.report, 'In the Impostor Report')]
      if (h.original_passport) links.unshift(link(h.original_passport, 'The real ' + (h.imitates || 'token')))
      li.append(meta(h, chainTag, links))
    } else if (h.state === 'unlisted') {
      mark.innerHTML = DOT
      main.append(el('b', 'sc-tick', 'Not on an issuer\'s list'), el('span', 'sc-row-n', `Contract ${short(h.address)}: not called a fake, and not a stock token we can vouch for`))
      state.textContent = ''
      state.append(el('span', 'sc-state-word', 'Unlisted'), el('span', 'sc-state-sub', h.other_chain ? `listed on ${CHAIN[h.other_chain]}, not here` : 'neither original nor flagged'))
      li.append(meta(h, chainTag, [link(h.passport, 'Passport')]))
    } else {
      mark.innerHTML = QUERY
      main.append(el('b', 'sc-tick', 'Cannot be confirmed yet'), el('span', 'sc-row-n', `Contract ${short(h.address)}: ${h.reason === 'inventory_changed' ? 'the issuer\'s list changed during the scan; ask again' : /^newly_listed|listing_burst|chain_unconfirmed|awaiting/.test(h.reason || '') ? 'a new listing, still being checked' : 'the issuer\'s list could not be read just now'}`))
      state.textContent = ''
      state.append(el('span', 'sc-state-word', 'Unknown'), el('span', 'sc-state-sub', 'ask again later'))
      li.append(meta(h, chainTag, [link(h.passport, 'Passport')]))
    }
    // A verdict on a list past its last successful read: the card says it is not current.
    if (h.list_stale === true && h.state !== 'unknown') state.append(el('span', 'sc-state-sub sc-stale', 'list not current, ask again later'))
    // Asked of every card, so the one rule that decides is logoOf's: original only.
    const logo = logoOf(h), head = main.querySelector('.sc-row-t')
    if (logo && head) head.prepend(logo)
  }
  // ---- an original's value and its one warning (apps/scan-health.mjs) -------------------------------------------------
  // One dollar figure per original (owner, 22.12: "where is the price in dollars"): the issuer's price while the market is
  // open; its last price, said so, while the market is closed; a dash when there is none. The sources, times and every
  // reason a figure is missing stay in the Passport and the API (/api/scan_wallet), which keep the full facts.
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const pad = (n) => String(n).padStart(2, '0')
  // The year only when it is not this one, so an old date never reads as this year's.
  const yearOf = (d) => (d.getUTCFullYear() === new Date().getUTCFullYear() ? '' : ' ' + d.getUTCFullYear())
  const when = (s) => { const d = typeof s === 'string' ? new Date(s) : NaN; return isNaN(d) ? 'at a time not known' : `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC, ${d.getUTCDate()} ${MON[d.getUTCMonth()]}${yearOf(d)}` }
  const day = (s) => { const d = typeof s === 'string' ? new Date(s) : NaN; return isNaN(d) ? '' : `${d.getUTCDate()} ${MON[d.getUTCMonth()]}` }
  const usd = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  // About this much; a dust holding is "< $0.01", never $0.00.
  const approx = (n) => (n > 0 && n < 0.01 ? '< $0.01' : '≈ ' + usd(n))
  // The session by name: pre-market and after hours are not "market closed".
  const SESSION_WORD = { pre: 'pre-market', post: 'after hours', closed: 'market closed' }
  function valueOf (x) {
    const v = x.value || {}, last = v.last && typeof v.last === 'object' ? v.last : null
    const s = el('span', 'sc-val')
    if (Number.isFinite(v.usd)) {
      s.textContent = approx(v.usd)
      s.dataset.usd = String(v.usd)
    } else if (last && last.price_source === 'issuer_last' && Number.isFinite(last.value_usd)) {
      s.textContent = approx(last.value_usd)
      s.dataset.usd = String(last.value_usd)
      s.classList.add('is-last')
      s.append(el('span', 'sc-val-note', 'last price, ' + (Object.hasOwn(SESSION_WORD, v.market_session) ? SESSION_WORD[v.market_session] : 'market closed')))
      // The truth about a closed market (coordinator review, 22.12): its price cannot say the stock is not halted.
      const halt = x.status && x.status.halted === true ? '' : '. A halt is not confirmed while the market is closed'
      s.title = `The issuer's last price${Number.isFinite(last.price_usd) ? ', ' + usd(last.price_usd) + ' a token,' : ''} set ${when(last.as_of)}${halt}`
    } else {
      s.textContent = '\u2014'
      s.classList.add('is-none')
      s.title = 'No price to value it at just now; the Passport says why'
    }
    return s
  }
  // How far the pool may stray from the issuer's price before the card says so: the signal feed's own line
  // (evm/core/stocks/signals.mjs PREMIUM_SIGNAL_AT), held equal by apps/scan-health.test.mjs.
  const DEVIATION_AT = 0.03
  // Issuer pause features that stop only minting or burning, never a holder's transfer or trade.
  const MINT_BURN = /^(mint|burn|redeem|redemption|minting|burning)$/i
  // At most one line, and only for something found: a halt, a pause, a refusal, a split, a pool far off. Nothing "not
  // checked" is said here: the Passport says what was and was not read.
  function warnOf (x) {
    const s = x.status || {}, p = x.pool_vs_issuer || {}, red = [], amber = []
    if (s.halted === true) red.push('Trading halted by the issuer')
    // Red stops a holder moving the token; amber is worth knowing but does not (a mint or burn pause leaves transfers and
    // pool trades open).
    if (s.transfers_paused === true) red.push('Transfers paused on chain')
    if (s.paused_on_chain === true) amber.push('Minting or burning paused on chain')
    if (Array.isArray(s.paused) && s.paused.length) (s.paused.every((f) => MINT_BURN.test(f)) ? amber : red).push('Paused by the issuer: ' + s.paused.join(', ').toLowerCase())
    if (s.transfers_restricted === true) red.push('Transfers restricted on chain')
    const e = s.chain_earlier
    if (e && s.transfers_paused !== true && s.transfers_restricted !== true) {
      // Everything the earlier read saw, said together: a pause and a restriction both, never one hiding the other.
      const saw = [e.transfers_paused === true || e.paused_on_chain === true ? 'a pause' : null, e.transfers_restricted === true ? 'transfers restricted' : null].filter(Boolean)
      if (saw.length) amber.push(`An earlier read saw ${saw.join(' and ')} on chain (${day(e.at) || 'date not known'})`)
    }
    if (p.frozen === true) amber.push('The deepest pool has stopped trading')
    if (Number.isFinite(s.multiplier_pending)) amber.push(`Split pending: 1 token = ${s.multiplier_pending} shares${day(s.multiplier_pending_at) ? ' from ' + day(s.multiplier_pending_at) : ''}`)
    if (Number.isFinite(p.ratio) && Math.abs(p.ratio) >= DEVIATION_AT) amber.push(`Pool ${(Math.abs(p.ratio) * 100).toFixed(1)}% ${p.ratio > 0 ? 'above' : 'below'} the issuer's price`)
    if (!red.length && !amber.length) return null
    return el('p', 'sc-warn ' + (red.length ? 'is-red' : 'is-amber'), [...red, ...amber].join(' · '))
  }
  function meta (h, chainTag, links, value = null) {
    const m = el('span', 'sc-row-meta')
    m.append(chainTag)
    if (h.amount) m.append(el('span', 'sc-amt', h.amount))
    if (value) m.append(value)
    for (const a of links) m.append(a)
    return m
  }

  // ---- the verdict ---------------------------------------------------------------------------------------------------
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
  // A chain read in full: a copy of chainReadInFull (apps/stocks-wallet-scan.mjs), the rule /api/scan and the MCP tool
  // use. No error, counts that are numbers, something read, and read and unread adding up to what its chain line said
  // it would read (outside reviews of #647 and #654).
  const fin = Number.isFinite
  const readInFull = (c, t) => !!c && !c.error && fin(c.read) && fin(c.unread) && c.read > 0 && fin(t) && c.read + c.unread === t
  function finish (sum, errors, fakesSeen = 0) {
    const chains = sum.chains || {}
    const targets = {}
    for (const [c, s] of scenes) if (fin(s.of)) targets[c] = s.of
    const asked = [...new Set([...Object.keys(chains), ...Object.keys(targets)])]
    const scanned = asked.filter((c) => readInFull(chains[c], fin(targets[c]) ? targets[c] : chains[c] && chains[c].targets)).map((c) => CHAIN[c])
    const whole = ['original', 'lookalike', 'unlisted', 'unknown', 'read', 'unread'].every((k) => fin(sum[k])) && sum.read > 0
    const unread = fin(sum.unread) ? sum.unread : 0
    // Not everything asked for was read, by the summary or by a chain's own count: never clean or empty about it.
    // A verdict on an issuer list past its last successful read (list_stale) is not current: never clean or empty on it.
    const stale = fin(sum.list_stale) ? sum.list_stale : 0
    // ...nor on an inventory (the tokens looked for) taken from such a list: a token added since was not looked for.
    const staleInv = asked.filter((c) => chains[c] && chains[c].list_stale === true)
    const changedInv = asked.filter((c) => chains[c] && chains[c].inventory_changed === true)
    const partial = scanned.length < asked.length || unread > 0 || Object.values(chains).some((c) => c && c.unread > 0) || stale > 0 || staleInv.length > 0 || changedInv.length > 0
    // A look-alike found is said first, whatever else could not be read: a hit is never hidden behind "could not scan".
    const fakes = Math.max(fin(sum.lookalike) ? sum.lookalike : 0, fakesSeen)
    const n = sum.original + sum.lookalike + sum.unlisted + sum.unknown
    let kind, title, sub
    if (fakes) { kind = 'lookalike'; title = fakes === 1 ? 'A look-alike is in this wallet.' : `${fakes} look-alikes are in this wallet.`; sub = `${plural(fakes, 'token copies', 'tokens copy')} a real stock and ${fakes === 1 ? 'is' : 'are'} not the issuer's. ${sum.original > 0 ? plural(sum.original, 'other is', 'others are') + ' original.' : ''}` }
    else if (!(fin(sum.read) && sum.read > 0)) { kind = 'error'; title = 'We could not scan right now.'; sub = 'Nothing was read, so nothing is called clean. Try again in a minute.' }
    else if (!scanned.length || !whole) { kind = 'error'; title = 'We could not scan right now.'; sub = 'The answer came back incomplete, so nothing is called clean. Try again in a minute.' }
    else if (partial) { kind = 'incomplete'; title = 'Not the whole answer.'; sub = `We could not read everything we know on this wallet, so it is not called clean. ${sum.original ? 'Of what was read, ' + plural(sum.original, 'token is', 'tokens are') + ' on the issuer\'s own list' + (sum.unlisted + sum.unknown ? ', and ' + plural(sum.unlisted + sum.unknown, 'is', 'are') + ' on neither list' : '') + '.' : sum.unlisted + sum.unknown ? 'Of what was read, ' + plural(sum.unlisted + sum.unknown, 'token is', 'tokens are') + ' on neither list.' : 'Nothing was found in what was read.'} Scan again in a minute.` }
    else if (!n) { kind = 'empty'; title = 'No tokenized stocks here.'; sub = `This wallet holds none of the ${sum.read} stock tokens and look-alikes we know on ${scanned.join(' and ')}. A token we have never seen, or a look-alike flagged later, is not read.` }
    else if (sum.unlisted || sum.unknown) { kind = 'mixed'; title = sum.original ? 'Original, with a token we cannot vouch for.' : 'Nothing we can vouch for.'; sub = `${sum.original ? plural(sum.original, 'token is', 'tokens are') + ' on the issuer\'s own list; ' : ''}${plural(sum.unlisted + sum.unknown, 'is', 'are')} not, and ${sum.unlisted + sum.unknown === 1 ? 'is' : 'are'} not on our look-alike list either.` }
    else { kind = 'clean'; title = 'Everything here is original.'; sub = `${plural(sum.original, 'tokenized stock', 'tokenized stocks')}, each on its issuer's own list. No look-alike among the tokens we know.` }
    verdict.className = 'sc-verdict is-' + kind
    verdict.textContent = ''
    const seal = el('span', 'sc-seal'); seal.setAttribute('aria-hidden', 'true')
    seal.innerHTML = kind === 'clean' ? CHECK : kind === 'lookalike' ? CROSS : kind === 'empty' ? DOT : QUERY
    const words = el('div', 'sc-verdict-words'); words.append(el('p', 'sc-verdict-t', title), el('p', 'sc-verdict-s', sub))
    // The originals' dollar value, added up from their own rows (owner, 22.12); the rows not priced are counted, never 0.
    const orig = [...rows.querySelectorAll('.sc-row.is-original')]
    const priced = orig.filter((r) => r.dataset.usd && Number.isFinite(Number(r.dataset.usd)))
    if (priced.length) {
      // Unrounded into approx, so a dust wallet reads "< $0.01", never "$0.00"; a sum with last prices in it says so.
      const total = priced.reduce((a, r) => a + Number(r.dataset.usd), 0)
      const atLast = priced.filter((r) => r.dataset.last === '1').length
      const unpriced = orig.length - priced.length
      words.append(el('p', 'sc-verdict-total', `${approx(total)} in originals${atLast ? `, ${atLast} at last price` : ''}${unpriced ? `, ${plural(unpriced, 'more', 'more')} not priced` : ''}`))
    }
    verdict.append(seal, words)
    verdict.hidden = false
    const notes = []
    for (const [c, e] of errors) notes.push(`${CHAIN[c]} was not scanned: ${e === 'busy' ? 'the chain reader is busy' : e === 'list_unavailable' ? 'the issuer\'s list or the look-alike list could not be read just now' : 'the chain did not answer'}; try again in a minute.`)
    if (unread) notes.push(`${plural(unread, 'token', 'tokens')} did not answer the chain read (${unread === 1 ? 'its' : 'their'} own contract gave no balance, or the scan ran out of time or node calls), so ${unread === 1 ? 'it was' : 'they were'} not read.${sum.unread_lookalikes ? ' ' + (sum.unread_lookalikes === 1 ? 'One of them is a look-alike we flagged: it may be in this wallet.' : sum.unread_lookalikes + ' of them are look-alikes we flagged: they may be in this wallet.') : ''}`)
    if (changedInv.length) notes.push(`The issuer list on ${changedInv.map((c) => CHAIN[c]).join(' and ')} changed during the scan; ask again.`)
    if (staleInv.length) notes.push(`The tokens looked for on ${staleInv.map((c) => CHAIN[c]).join(' and ')} come from an issuer list past its last successful read, so a token added since was not looked for; scan again later.`)
    if (stale) notes.push(`${plural(stale, 'holding was', 'holdings were')} judged on an issuer list past its last successful read, so ${stale === 1 ? 'its verdict is' : 'their verdicts are'} not current; scan again later.`)
    // "Every token we know" only of a whole scan (outside review of #696, round 14): a list that changed or went stale
    // during it, or a token left unread, means not every token we know was looked for and read.
    // A summary missing a count (no `read`) says neither (round 15): no "Read undefined", no "every token".
    if (whole && scanned.length && !partial) notes.push(`Read ${sum.read} contracts on ${scanned.join(' and ')} at one block: every issuer's stock token and every look-alike we have flagged. A token we have never seen is not read.`)
    else if (whole && scanned.length) notes.push(`Read ${sum.read} contracts on ${scanned.join(' and ')}, not every token we know: see above.`)
    foot.textContent = notes.join(' ')
    phase.textContent = kind === 'error' ? 'Scan stopped.' : 'Scan finished.'
    // The strips fold away (scan.css .is-done): what each chain read stays as one line, the verdict comes up under the form.
    count.textContent = [...scenes.values()].map((s) => CHAIN[s.chain] + ' ' + (s.box.classList.contains('is-failed') ? 'not read' : s.done + ' / ' + s.of)).join(' · ')
    root.classList.remove('is-scanning'); root.classList.add('is-done', 'v-' + kind)
    again.hidden = false
    verdict.focus({ preventScroll: true })
    if (kind !== 'error') bringIn(verdict)
    act(kind)
  }

  // ---- the run: read the stream into a queue, draw the queue ---------------------------------------------------------
  // The longest a scan may take before the page gives up on it: the server's budget and some time to answer.
  const SCAN_TIMEOUT_MS = 45000
  async function run (wallet, chain) {
    running = true
    try { await scan(wallet, chain) } catch (_) {
      stage.hidden = true; root.classList.remove('is-scanning')
      showErr('The scan stopped. Try again.')
    } finally { running = false; go.disabled = false }
  }
  async function scan (wallet, chain) {
    go.disabled = true
    root.classList.remove('is-done', 'v-clean', 'v-lookalike', 'v-mixed', 'v-empty', 'v-incomplete', 'v-error')
    root.classList.add('is-scanning')
    scenes.clear(); scope.textContent = ''; rows.textContent = ''; verdict.hidden = true; foot.textContent = ''; again.hidden = true
    stage.hidden = false
    phase.textContent = 'Reaching the chain…'
    count.textContent = ''
    const queue = [], errors = []
    let wake = null, ended = false
    let started = false // a line has come: a stream cut after it ends without its verdict, and is said so below
    const push = (o) => { if (o.t !== 'refused') started = true; queue.push(o); if (wake) { wake(); wake = null } }
    const next = async () => { while (!queue.length && !ended) await new Promise((r) => { wake = r }); return queue.shift() }
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), SCAN_TIMEOUT_MS)
    const reader = (async () => {
      try {
        const r = await fetch('api/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet, chain }), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl.signal })
        if (!r.ok) {
          let j = {}; try { j = await r.json() } catch (_) {}
          push({ t: 'refused', status: r.status, error: typeof j.error === 'string' ? j.error : '', daily: typeof j.reset_at === 'string' })
          return
        }
        const rd = r.body.getReader(), dec = new TextDecoder()
        let buf = ''
        for (;;) {
          const { done, value } = await rd.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let i
          while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) { try { push(JSON.parse(line)) } catch (_) {} } }
        }
      } catch (_) { if (!started) push({ t: 'refused', status: 0, error: '' }) } finally { clearTimeout(timer); ended = true; if (wake) { wake(); wake = null } }
    })()
    let sum = null, refused = false
    let fakesSeen = 0 // look-alikes drawn as rows: said in the verdict even if the summary never comes
    const waiting = new Map() // chain → placeholders in the order their holdings will come
    for (;;) {
      const o = await next()
      if (!o) break
      if (o.t === 'refused') {
        stage.hidden = true; root.classList.remove('is-scanning')
        showErr(refusedWords(o.status, o.error, o.daily))
        act('error')
        refused = true
        break
      }
      if (o.t === 'chain') {
        const s = sceneFor(o.chain, o.targets)
        // The strip just drawn, not the whole stage: the rows below it grow, and chasing them would carry the form off screen.
        bringIn(s.box)
        phase.textContent = `Reading ${CHAIN[o.chain]}: the issuers' stock tokens and the look-alikes we know`
        count.textContent = `${o.targets} contracts`
        await sleep(STEP_MS.batch)
        void s
      } else if (o.t === 'read') {
        const s = scenes.get(o.chain)
        if (!s) continue
        const from = s.done
        await drawBatch(s, from, o.done, o.hits || [], o.unread || [])
        const list = waiting.get(o.chain) || []
        for (const _ of o.hits || []) { list.push(placeholder(o.chain)); await sleep(STEP_MS.found) }
        waiting.set(o.chain, list)
        count.textContent = rows.children.length ? plural(rows.children.length, 'holding', 'holdings') + ' found' : ''
      } else if (o.t === 'holding') {
        if (o.state === 'lookalike') fakesSeen++
        const list = waiting.get(o.chain) || []
        const li = list.shift() || placeholder(o.chain)
        phase.textContent = `Comparing with ${ISSUER_OF[o.chain]}'s own list and the look-alike list`
        li.classList.add('is-comparing')
        li.querySelector('.sc-row-state').textContent = 'Comparing with the issuer\'s list'
        await sleep(STEP_MS.compare)
        fill(li, o)
        await sleep(STEP_MS.verdict)
      } else if (o.t === 'chain_error') {
        errors.push([o.chain, o.error])
        const s = scenes.get(o.chain) || sceneFor(o.chain, 0)
        s.box.classList.add('is-failed')
      } else if (o.t === 'done') {
        sum = o
      }
    }
    await reader
    if (refused) return
    // No end line (the connection cut, the time ran out): nothing is called clean, the scan is said to have stopped.
    if (!sum || sum.error) finish({ original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 0, unread: 0, chains: {} }, errors, fakesSeen)
    else finish(sum, errors, fakesSeen)
  }
})()
