// apps/stocks-web/app.js: Proof of Stock as a terminal. Every value goes into the page as TEXT (textContent),
// never as HTML: names of tokens outside the registry come from third parties and may contain markup.
//
//   run()       parses a command: help, how, now, matrix, fakes, exam, scan, widget, guides, clear, both/base/robinhood, a number
//               from the last list;
//               anything else is a search
//   block()     adds a "command → answer" block to the feed; reveal() scrolls to it
//   lookup()    searches (api/find); one match opens the passport, several give a numbered list
//   passport()  fetches a passport; render() draws it: state, fields, plain-language line, notes, folded tables
//   bottomLine() the "In short:" sentence
//   boot()      the greeting, typed out unless the page was opened from a link or the reader asked for less motion
'use strict'
;(function () {
  const $ = (s) => document.querySelector(s)
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag)
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue
      if (k === 'class') el.className = v
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else el.setAttribute(k, v)
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid))
    return el
  }
  const ADDRESS = /^0x[0-9a-fA-F]{40}$/
  const CHAINS = ['base', 'robinhood']
  const CHAIN_LABEL = { all: 'both', base: 'Base', robinhood: 'Robinhood Chain' }
  const ISSUER_LABEL = { coinbase: 'Coinbase', robinhood: 'Robinhood', ondo: 'Ondo', dinari: 'Dinari' }
  const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches
  // The filter. Base is the default: the product is built on Base and Coinbase's registry; 'all' adds Robinhood Chain.
  let chain = 'base'
  let lastList = []         // the numbered matches the reader can pick from
  const past = []           // command history: this tab only, never stored
  let hpos = 0

  // ---------- formatting ----------
  // An empty value in a table reads n/a; in a passport field it is left blank, with the reason beside it.
  const NA = 'n/a'
  const blank = (v) => (v === NA ? '' : v)
  const usd = (x) => (x == null ? NA : '$' + Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: x >= 100 ? 2 : 4 }))
  const big = (x) => (x == null ? NA : '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(x))
  const pct = (x) => { if (x == null) return NA; const s = (x * 100).toFixed(2); return Number(s) === 0 ? '0.00%' : (x > 0 ? '+' : '') + s + '%' }
  // The on-chain price against the issuer's: above it green, below it red, as a market reader expects; under 0.5% it is
  // noise and stays neutral, and beyond 2% it is bold. (Until 10.11 the colour was the gap's size whatever its sign, amber
  // then red, which read as "a rise is red".)
  const sign = (x) => (x == null || Math.abs(x) < 0.005 ? '' : (x > 0 ? 'up' : 'down') + (Math.abs(x) >= 0.02 ? ' wide' : ''))
  const mult = (m) => (m == null ? NA : '×' + String(+Number(m).toFixed(6)))
  const age = (s) => {
    if (s == null) return 'time unknown'
    if (s < 90) return s + ' s ago'
    if (s < 5400) return Math.round(s / 60) + ' min ago'
    if (s < 172800) return Math.round(s / 3600) + ' h ago'
    return Math.round(s / 86400) + ' days ago'
  }
  const SESSION = { regular: 'US market open', pre: 'pre-market', post: 'after hours', closed: 'US market closed', unknown: 'market calendar unknown' }
  // Spec C: a gap measured against a reference frozen since the close carries its session's badge, the words of
  // apps/stocks-gap-badge.mjs; the row's own `market` block decides, never this browser's clock.
  const GAP_BADGE = { post: 'after-hours', pre: 'pre-market', closed: 'closed' }
  const gapBadge = (m) => (m && m.reference_frozen_since && GAP_BADGE[m.session] ? h('span', { class: 'mk-badge', 'data-session': m.session, title: m.note || '' }, GAP_BADGE[m.session]) : null)
  const REF_KIND = { nav_total_return: 'Coinbase NAV', token_bid_ask_mid: 'Robinhood bid/ask' }
  // Codes from the API → [text, kind]. kind: info | warn | bad. New codes go here.
  const NOTES = {
    not_in_registry: ['This address is not in the issuer\'s registry.', 'bad'],
    no_readings: ['No price readings recorded for this token yet.', 'info'],
    no_reference: ['The issuer publishes no reference price for this token.', 'warn'],
    reference_held_market_closed: ['The issuer price does not move outside regular US trading hours. On-chain prices can drift from it until the next session.', 'info'],
    reference_held_market_open: ['The issuer price has not updated even though the US market is open.', 'warn'],
    trading_halted: ['The issuer reports a trading halt.', 'warn'],
    paused: ['The issuer has paused some token features.', 'warn'],
    pause_not_reported: ['The issuer\'s list publishes no pause state for this token: whether it is paused is unknown here, not "not paused".', 'warn'],
    no_dex_price: ['No on-chain pool is deep enough (≥ $10k) to price this token.', 'info'],
    pools_capped: ['It trades in more pools than our sources list, so the pool count is a minimum.', 'info'],
    multiplier_change_pending: ['A multiplier change (corporate action) is pending.', 'warn'],
    calendar_unknown: ['The market calendar does not cover this date.', 'info'],
    reference_spread_wide: ['The issuer\'s bid and ask are too far apart right now to use as one price, so there is no difference to show.', 'warn'],
    not_minted: ['Listed by the issuer, but not minted on this chain yet.', 'info'],
    reading_stale: ['Our latest reading is more than 30 minutes old. It shows the last one we have and may be out of date.', 'warn'],
    transfers_restricted: ['The issuer\'s on-chain transfer rules (B20) refuse an ordinary wallet, or a router or pool we name. This is the issuer\'s own rule, read from Base; it does not change whether the token is the issuer\'s.', 'warn'],
    transfers_paused: ['The issuer has paused transfers of this token on chain (B20). Read from Base; it does not change whether the token is the issuer\'s.', 'warn'],
  }
  // What the line says `elapsedMs` after the answer arrived: the server's own age of the reading (age_s, from the
  // block's time) plus the time elapsed here by performance.now(), never the visitor's wall clock. An `open`,
  // `restricted` or `paused` older than 15 minutes is no longer said; it is `unknown`, stale, as the server would say
  // it. Self-contained: a test lifts it out of this file (apps/b20-web.test.mjs).
  function transfersView (t, elapsedMs) {
    if (!t) return null
    const WHY = { not_read: 'not read yet', read_failed: 'the read failed', stale: 'the last reading is too old', undecodable: 'an answer did not decode', policy_missing: 'a bound policy does not exist', ordinary_wallet_refused: 'an ordinary wallet is refused', venue_refused: 'a router or pool we name is refused' }
    const base = Number.isFinite(t.age_ms) ? t.age_ms : Number.isFinite(t.age_s) ? t.age_s * 1000 : null
    const ageMs = base == null ? null : base + Math.max(0, elapsedMs || 0)
    const ageS = ageMs == null ? null : Math.round(ageMs / 1000)
    const known = ['open', 'restricted', 'paused'].includes(t.state)
    const expired = known && (ageMs == null || ageMs > 900e3)
    const state = known && !expired ? t.state : 'unknown'
    const reason = expired ? 'stale' : known ? t.reason : t.reason || 'not_read'
    const ago = ageS == null ? null : ageS < 90 ? ageS + ' s ago' : ageS < 5400 ? Math.round(ageS / 60) + ' min ago' : ageS < 172800 ? Math.round(ageS / 3600) + ' h ago' : Math.round(ageS / 86400) + ' days ago'
    const parts = [reason ? WHY[reason] || reason : null, ago == null ? null : (state === 'unknown' ? 'last read ' : 'read from Base ') + ago,
      !expired && known && t.pause && t.pause.agree === false ? 'the issuer\'s list says ' + (t.pause.issuer_list ? 'paused' : 'not paused') : null]
    return { state, small: parts.filter(Boolean).join(' \u00b7 ') }
  }
  // The block's exact age when the server answered, in ms: its generated_at less the reading's checked_at, two times of
  // the server's own (no visitor clock is read). Falls back to age_s.
  const transfersOfPassport = (p) => {
    if (!p || !p.transfers) return null
    const ms = Date.parse(p.generated_at) - Date.parse(p.transfers.checked_at)
    return Number.isFinite(ms) && ms >= 0 ? { ...p.transfers, age_ms: ms } : p.transfers
  }
  // The B20 transfer rules line under the price (docs/b20-transfers-tz.md §9), repainted every 5 s from its timestamp,
  // so a line left open on screen expires instead of keeping its first age.
  function transfersField (t, receivedAt = performance.now()) {
    if (!t) return null
    const v = h('span'), sm = h('small')
    const paint = () => { const x = transfersView(t, performance.now() - receivedAt); v.className = 'tr-' + x.state; v.textContent = x.state; sm.textContent = x.small }
    paint()
    const el = h('div', { class: 'field' }, h('span', { class: 'k' }, 'transfers'), h('span', { class: 'dots-fill' }), h('span', { class: 'v' }, v, sm))
    const tm = setInterval(() => { if (!el.isConnected) { clearInterval(tm); return } paint() }, 5e3)
    return el
  }

  // ---------- the feed ----------
  const log = () => $('#log')
  // Scroll the feed itself, never the page: scrollIntoView would also move the window off the top on a phone.
  function reveal (el) { requestAnimationFrame(() => { const lg = log(); lg.scrollTo({ top: Math.max(0, el.offsetTop - 8), behavior: REDUCED ? 'auto' : 'smooth' }) }) }
  /** A "command → answer" block. Returns the answer container. */
  function block (command) {
    const out = h('div', { class: 'out' })
    const b = h('div', { class: 'block' }, command != null ? h('div', { class: 'echo' }, h('b', null, h('span', { class: 'i i-chev', 'aria-hidden': 'true' }), ' '), h('span', null, command)) : null, out)
    log().append(b)
    reveal(b)
    return out
  }
  const line = (text, cls) => h('div', { class: 'line' + (cls ? ' ' + cls : '') }, text)
  const mark = (c) => h('span', { class: 'chainmark ' + c }, CHAIN_LABEL[c] || c)
  // The share's own page (/token/NVDA): every issuer's version of it, readable without a script. The ticker is the
  // issuer's symbol without its own suffix (Coinbase NVDAc, Ondo TSLAon), as apps/stocks-token-page.mjs tickerOf.
  const TICKER = /^[A-Z0-9][A-Z0-9.-]{0,11}$/
  function tickerOf (symbol, issuer) {
    const sym = String(symbol || '')
    const s = (issuer === 'coinbase' ? sym.replace(/c$/, '') : issuer === 'ondo' ? sym.replace(/on$/i, '') : sym).toUpperCase()
    return TICKER.test(s) ? s : null
  }
  function tokenPageLink (t) {
    return t ? h('div', { class: 'line faint' }, h('a', { href: 'token/' + encodeURIComponent(t) }, 'Every issuer version of ' + t + ', on one page'), ' · /token/' + t) : null
  }

  // The mark, small, where a check happens (owner, 07.12): a beam passes over it while we ask, and the answer draws a
  // tick or a cross on its disc, in the answer's colour, before the band comes back. It is drawn from the hero's own
  // shapes and colours (the hs- definitions in index.html), so the page holds one drawing; a page with no hero gets no
  // small mark. The motion is style.css's (pos-loop, pos-yes, pos-no, pos-warn): with reduced motion it is the still
  // mark. A failure of ours (the request did not go through) is a line of text and never carries the mark: the cross
  // belongs to an answer.
  const POS_BAND = 'M1 8h5V6h4v2h5A7 7 0 0 1 14.928 9H9V7H7v2H1.072A7 7 0 0 1 1 8z'
  const POS_GLYPH = { yes: 'M4.7 8.2 7.1 10.6 11.4 5.7', no: 'M5.5 5.5 10.5 10.5M10.5 5.5 5.5 10.5' }
  function posMark (kind) {
    if (!document.getElementById('hs-shape')) return null
    const shape = (attrs) => s('use', { href: '#hs-shape', ...attrs })
    const emblem = s('g', { transform: 'translate(40 43) scale(2.55) translate(-8 -8)' })
    emblem.append(s('circle', { cx: 8, cy: 8, r: 7, fill: 'url(#hs-disc)' }), s('path', { class: 'pos-band', d: POS_BAND, fill: '#0B1020', 'fill-opacity': 0.92 }))
    if (kind !== 'loop') emblem.append(s('path', { class: 'pos-check', pathLength: 1, d: POS_GLYPH[kind] || POS_GLYPH.no, fill: 'none', stroke: '#FFFFFF', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': 1, 'stroke-opacity': 0 }))
    const inside = s('g', { 'clip-path': 'url(#hs-clip)' })
    inside.append(emblem, s('rect', { class: 'pos-scan', x: 0, y: -24, width: 80, height: 24, fill: 'url(#hs-scan)', 'fill-opacity': 0 }))
    const svg = s('svg', { viewBox: '0 0 80 92', width: 22, height: 25, class: 'pos-mark pos-' + kind, 'aria-hidden': 'true', focusable: 'false' })
    svg.append(shape({ fill: 'url(#hs-plate)' }), inside, shape({ fill: 'none', stroke: 'url(#hs-rim)', 'stroke-width': 3, 'stroke-linejoin': 'round' }), shape({ class: 'pos-ok', fill: 'none', 'stroke-width': 3, 'stroke-linejoin': 'round', 'stroke-opacity': 0 }))
    return svg
  }
  const checking = (text) => h('div', { class: 'line faint typing' }, posMark('loop'), text)
  // The answer's chip with the mark beside it. The words and the colour say the answer; the mark underlines it.
  const verdict = (cls, text) => h('span', { class: 'verdict' }, posMark(cls === 'ok' ? 'yes' : cls === 'bad' ? 'no' : 'warn'), h('span', { class: 'state ' + cls }, text))

  // Lookups (find, passport, verify) are kept for a minute, in flight too: switching chains back and forth, or clicking
  // a tab twice, repeats the same question, and the answer cannot change faster than the data does (lists every 5 min,
  // prices every 15). It spares the server and the visitor's rate limit (owner, 12.11). Status, the tape and the board
  // are not kept: they are the live view.
  const LOOKUP = /^api\/(find|passport|verify)\?/
  const kept = new Map()
  const KEEP_MS = 60e3, KEEP_MAX = 40
  function api (path) {
    if (!LOOKUP.test(path)) return fetchJson(path)
    const k = kept.get(path)
    if (k && Date.now() - k.at < KEEP_MS) return k.p.then((b) => structuredClone(b)) // a copy: no two renders share one object
    // When the answer arrived, by performance.now(): the B20 line ages from there (transfersView), not by the wall clock.
    const p = fetchJson(path).then((b) => { if (b && typeof b === 'object') b._at = performance.now(); return b })
    kept.set(path, { at: Date.now(), p })
    p.catch(() => kept.delete(path)) // a failure is never kept: the next try asks again
    while (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value)
    return p.then((b) => structuredClone(b))
  }
  async function fetchJson (path) {
    let r
    try { r = await fetch(path, { headers: { accept: 'application/json' } }) } catch (_) { throw new Error('Could not reach the server. Check your connection and try again.') }
    const body = await r.json().catch(() => ({}))
    if (r.status === 429) throw new Error('Too many checks in a minute. Wait a minute and try again.')
    if (!r.ok) { const e = new Error(body.error || `The server could not answer (${r.status}). Try again in a minute.`); e.body = body; throw e }
    return body
  }

  // ---------- chain and URL ----------
  // The last text search, repeated when the chain is switched from the tabs; an address is answered on every chain.
  let lastQuery = null
  function setChain (c, push) {
    chain = c
    for (const t of document.querySelectorAll('.tab')) t.setAttribute('aria-pressed', String(t.dataset.chain === c))
    $('.chain-ps1').textContent = c === 'all' ? 'both' : c
    if (push) syncUrl({})
  }
  function syncUrl (o) {
    const u = new URL(location.href)
    u.search = ''
    // An issuer-listed token has a short, readable link: ?base=NVDAc. Anything else is named by its address.
    if (o.listedOn && o.symbol) { u.searchParams.set(o.listedOn, o.symbol); return window.history.replaceState(null, '', u) }
    const c = o.chain || (chain !== 'all' ? chain : null)
    if (c) u.searchParams.set('chain', c)
    if (o.q) u.searchParams.set('q', o.q)
    if (o.address) u.searchParams.set('address', o.address)
    window.history.replaceState(null, '', u)
  }

  // ---------- commands ----------
  // What the visitor did, as a kind, for our own counter (beacon.js; the server keeps only known kinds). Never the text.
  const act = (x, v) => { try { document.dispatchEvent(new CustomEvent('pos:act', { detail: { x, v } })) } catch (_) {} }
  const COUNTED = { help: 'help', '?': 'help', how: 'how', clear: 'clear', cls: 'clear', now: 'now', matrix: 'matrix', fakes: 'impostors', impostors: 'impostors', exam: 'exam', both: 'chain', all: 'chain', base: 'chain', robinhood: 'chain', widget: 'widget', guides: 'guides' }
  // scan takes a wallet after it: counted as the kind "scan" alone, never with what follows (owner, 18.12).
  const SCAN_CMD = /^scan(\s|$)/

  function run (raw, typed = false) { // typed: written in the prompt; a button or a tab is counted as that control
    const input = String(raw || '').trim()
    if (!input) return
    openTerminal() // the first command opens the short terminal, wherever it came from
    if (past[past.length - 1] !== input) past.push(input)
    hpos = past.length
    const cmd = input.toLowerCase()
    if (typed && COUNTED[cmd]) act('command', COUNTED[cmd])
    else if (typed && SCAN_CMD.test(cmd)) act('command', 'scan')
    else if (typed && /^\d{1,2}$/.test(cmd) && lastList.length) act('command', 'pick')
    if (cmd === 'help' || cmd === '?') return help(input)
    if (cmd === 'how') return how(input)
    if (cmd === 'clear' || cmd === 'cls') { log().replaceChildren(); return }
    if (cmd === 'now') return board(input)
    if (cmd === 'matrix') return matrixView(input)
    if (cmd === 'fakes' || cmd === 'impostors') return fakes(input)
    if (cmd === 'exam') return examView(input)
    if (SCAN_CMD.test(cmd)) return scanWallet(input)
    if (cmd === 'widget') return widgetView(input)
    if (cmd === 'guides') return guidesView(input)
    if (cmd === 'both' || cmd === 'all' || CHAINS.includes(cmd)) {
      const c = cmd === 'both' ? 'all' : cmd
      setChain(c, true)
      block(input).append(line(c === 'all' ? 'Searching both chains.' : 'Searching ' + CHAIN_LABEL[c] + ' only (' + (c === 'base' ? 'Coinbase' : 'Robinhood') + ' tokens).', 'muted'))
      return
    }
    if (/^\d{1,2}$/.test(cmd) && lastList.length) {
      const m = lastList[Number(cmd) - 1]
      if (m) return passport(m.chain, m.address, input)
      block(input).append(line('No item ' + cmd + ' in the last list.', 'err'))
      return
    }
    // The hidden commands are answered inside lookup(), from the branch where the issuers match nothing: see egg().
    lookup(input, typed)
  }

  // ---------- the hidden commands ----------
  // What a developer types out of habit, answered in our own voice. Most say something true about this service while
  // they are at it. Not listed in help, which only admits they exist.
  //
  // ⚠ THEY ANSWER ONLY WHERE THE ISSUERS MATCHED NOTHING. egg() is called from one place, the empty branch of
  // lookup(), never from run(). Anything else would eventually eat a real question: the search matches a ticker by
  // its first two characters and a company name by the first three of a word, so "sl" is the start of SLB and SLG,
  // "wen" is WEN and Wendy's, "fortune" is Fortune Brands. None of those is listed by Coinbase or Robinhood today,
  // and the day one is, the search must win. (Found in review, 13.11, after a first version ran these before the
  // lookup and a test that only tried exact tickers said it was fine.)
  // The counter records the kind "egg" and nothing more: never which one, never the text.
  const FORTUNES = [
    'Listed says whose contract it is, not that its price is fair.',
    'A name is not a ticker, and a ticker is not a contract. Only the address is.',
    'A price with no time beside it is a rumour.',
    'We never say scam. We say: not on the issuer\'s list, and here is the evidence.',
    'The pool trades all weekend. The exchange does not. The gap is arithmetic, not a scandal.',
    'When a source is down the answer is "cannot verify", never "not listed".',
    'An agent that trusts a symbol will buy a copy of a stock sooner or later.',
    'The only number we promise is the one whose source we can hand you.',
  ]
  // The cow draws a box around what it says, so it gets its own lines: short enough to fit a phone whole, and never
  // cut off mid-word. The owner asked for that on 13.11. COW_MAX is the widest one allowed; a test holds it.
  const COW_MAX = 46
  const COW_SAYS = [
    'A price with no time is a rumour.',
    'The address decides. The name never does.',
    'Not on the list is not the same as fake.',
    'We read. We sign nothing but our own record.',
    'The archive only grows.',
    'Listed is not the same as fairly priced.',
    'Weekend prices drift. That is arithmetic.',
    'No key to ask for, no account, no trade.',
  ]
  const TRAIN = [
    '     ____',
    ' ___|[]|_____    ______     ______',
    '|_____________|=|NVDAc |==|TSLAc |',
    '  O-O---O-O       O--O       O--O',
  ]
  const pick = (a) => a[Math.floor(Math.random() * a.length)]
  const art = (text) => h('div', { class: 'line art' }, text)
  const cow = (said) => {
    const t = String(said).slice(0, 56)
    return [' ' + '_'.repeat(t.length + 2), '< ' + t + ' >', ' ' + '-'.repeat(t.length + 2),
      '        \\   ^__^', '         \\  (oo)\\_______', '            (__)\\       )\\/\\', '                ||----w |', '                ||     ||']
  }
  const mcpUrl = () => ($('#mcp-url') && $('#mcp-url').textContent.trim()) || 'https://proofofstock.com/mcp'

  /**
   * One of the hidden commands, drawn into `out`, or false. Called only where the issuers matched nothing.
   * Rows: [text, class] is a line, a bare string is kept exactly as drawn.
   */
  function egg (raw, out) {
    const input = String(raw || '').trim()
    const t = input.toLowerCase()
    const say = (...rows) => {
      out.append(...rows.map((r) => (Array.isArray(r) ? line(r[0], r[1]) : art(r))))
      return true
    }
    if (/^sudo\b/.test(t)) return say(['There is nothing to escalate to: no accounts, no roles, nothing here to sign with.', ''], ['Reading is not a privilege here. It is the whole job.', 'faint'])
    if (/^rm\s+-[rf]+\b/.test(t)) return say(['Nothing to delete. The archive only grows: every reading, every case, every registry snapshot, appended and never rewritten.', ''], ['Not even we can take a day back. That is rather the point of it.', 'faint'])
    if (t === 'whoami') return say(['reader', ''], ['No wallet, no key, no signature in this page. Nothing you type here can move anything, anywhere.', 'faint'])
    if (/^chmod\b/.test(t)) return say(['Permissions are not what stops you. The history is append-only by construction.', ''], ['A hash of each day goes into Bitcoin, so you need not take our word for that either.', 'faint'])
    // Also on ls, because sl is taken: SLDPc, SLSc and SLS are listed, so the search answers it and should.
    if (t === 'sl' || t === 'ls') return say(['You typed sl. You meant ls. We all do.', 'muted'], ...TRAIN)
    // No vi and no nano: VICR and NNEc are listed, so those two belong to the search.
    if (/^(vim|emacs|:q!?|:wq|:x|exit|quit|logout)$/.test(t)) return say(['You are already out. This is the one terminal you can leave by closing the tab.', ''], ['Nothing was saved, because nothing was changed. We only read.', 'faint'])
    if (/^cowsay\b/.test(t)) return say(...cow(input.trim().slice(6).trim() || pick(COW_SAYS)))
    if (t === 'fortune') return say([pick(FORTUNES), ''])
    // No bare wen: WENc is Wendy's, and it is listed.
    if (/^(hodl|wen moon|wen lambo|number go up)$/.test(t)) return say(['No price targets. Only the price, its source and its age.', ''], ['Try now for the biggest gaps from the issuer price at this minute.', 'faint'])
    if (t === '42' || t === 'towel') return say(['42. Unverifiable, like most round numbers.', ''], ['The only answer we can prove is a contract address. Paste one.', 'faint'])
    if (t === 'xyzzy') return say(['Nothing happens.', ''], ['(try NVDA)', 'faint'])
    if (/^(npm|yarn|pnpm)(\s+(i|install|add)\b.*)?$/.test(t)) return say(['Already installed: this page is the client.', ''], ['For an agent: claude mcp add --transport http proofofstock ' + mcpUrl(), 'faint'])
    // Somebody is talking to us rather than searching. Nothing on this page sends mail, and a box that silently
    // swallowed a message would be worse than none, so it says where a person actually reads. Last, so every joke
    // above wins, and reachable only where the issuers matched nothing, so it can never answer instead of a stock.
    // (The owner, 13.11: people may be trying to reach us and we were letting them walk away.)
    const greeting = /^(hello|hey|hallo|salut|yo|good (morning|evening|afternoon))\b/
    const reaching = /\b(contact|support|feedback|get in touch|reach you|write to you|talk to)\b/
    const email = /[^\s@]+@[^\s@]+\.[a-z]{2,}/
    if (greeting.test(t) || reaching.test(t) || email.test(t) || (t.includes('?') && /\s/.test(t))) {
      return say(['Nobody is reading this box, but we do read mail.', ''],
        ['Write to hello@proofofstock.com and a person answers.', ''],
        ['If you came for a token, paste its contract address instead: that part is answered right here, in a second.', 'faint'])
    }
    return false
  }

  function help (input) {
    const out = block(input)
    const rows = [
      ['NVDA, Tesla, US67066G1040', 'find a stock token by ticker, company or ISIN'],
      ['0x address', 'check any contract: listed by its issuer or not'],
      ['1, 2, 3', 'open an item from the last list'],
      ['both · base · robinhood', 'choose the chains to search'],
      ['now', 'on-chain prices against the issuer price right now'],
      ['matrix', 'the same share on both chains: each premium and the gap'],
      ['impostors', 'tokens using a listed stock\'s name, not in the registry'],
      ['how', 'what this checks'],
      ['exam', 'the daily public exam: how the last one went'],
      ['scan 0x…', 'scan a wallet: original stock tokens or look-alikes'],
      ['widget', 'the embed snippet for your own token page'],
      ['guides', 'the guides: one question each, answered with sources'],
      ['clear', 'clear the screen'],
    ]
    out.append(...rows.map(([k, v]) => h('div', { class: 'field' }, h('span', { class: 'k' }, k), h('span', { class: 'dots-fill' }), h('span', { class: 'v muted' }, v))))
    out.append(line('A few commands are not on this list. You already know most of them.', 'faint'))
  }
  function how (input) {
    const out = block(input)
    out.append(
      line('Stock tokens trade on-chain all day and all week. The exchange does not.', ''),
      line('1. Identity. A token is the issuer\'s stock token only if its contract address is in the issuer\'s own list (Coinbase\'s and Dinari\'s on Base, Robinhood\'s and Ondo\'s on Robinhood Chain). The name does not count.', 'muted'),
      line('2. Reference. The issuer\'s price for one token and how old it is. It stops moving while the US market is closed.', 'muted'),
      line('3. Premium. How far the deepest on-chain pool is from that price, checked every 15 minutes.', 'muted'),
      line('Data with its time and source. Not advice.', 'faint'))
  }

  // ---------- scan, widget, guides (owner, 18.12) ----------
  // What the server writes into the page for them (index.html #term-data, from apps/stocks-web.mjs): the widget's
  // snippet as /widget shows it, worked out from the script this server serves, and the guides from GUIDES. Never a copy.
  const termData = () => { try { return JSON.parse((document.getElementById('term-data') || {}).textContent || '{}') || {} } catch (_) { return {} } }
  // A link the server named: a path on this site, or https. Anything else is drawn as text.
  const safeHref = (u) => (typeof u === 'string' && u && (/^https:\/\//.test(u) || !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u)) ? u : null)
  const go = (href, text) => h('a', { class: 'btn link', href }, text, h('span', { class: 'i i-arrow', 'aria-hidden': 'true' }))
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many)
  const SCAN_CHAIN = { base: 'Base', robinhood: 'Robinhood Chain' }
  const SCAN_ISSUER = { base: 'Coinbase', robinhood: 'Robinhood' }
  const SCAN_TIMEOUT_MS = 45000
  /**
   * scan 0x… [base|robinhood|both]: the wallet scan behind /scan, through the same route (POST api/scan, the wallet in
   * the JSON body), so the same budget and the same privacy: the wallet goes in no URL, no history entry of the page and
   * no counter (the counter gets the kind "scan" alone). The answer is drawn as lines; /scan has the full view.
   */
  async function scanWallet (input) {
    const out = block(input)
    const parts = input.trim().split(/\s+/)
    const w = parts[1] || '', want = (parts[2] || '').toLowerCase()
    const usage = () => out.append(line('Scan takes a wallet: scan 0x followed by 40 characters (0-9, a-f), then base, robinhood or both if you like.', 'faint'), h('div', { class: 'actions' }, go('scan', 'scan on the full page')))
    if (!w) { out.append(line('Give the wallet to scan.', 'err')); return usage() }
    if (/\.eth$/i.test(w)) { out.append(line('Paste the 0x address itself: names like .eth are not looked up here.', 'err')); return usage() }
    if (!ADDRESS.test(w) || parts.length > 3 || (want && !['base', 'robinhood', 'both'].includes(want))) { out.append(line('That is not a wallet address.', 'err')); return usage() }
    const asked = want || 'both'
    const wait = line('reading ' + (asked === 'both' ? 'Base and Robinhood Chain' : SCAN_CHAIN[asked]) + ' at one block: every issuer\'s stock token and every look-alike we know', 'faint typing')
    out.append(wait)
    const lines = []
    let refused = null
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), SCAN_TIMEOUT_MS)
    try {
      const r = await fetch('api/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: w, chain: asked }), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl.signal })
      if (!r.ok) {
        let j = {}; try { j = await r.json() } catch (_) {}
        refused = { status: r.status, error: typeof j.error === 'string' ? j.error : '' }
      } else {
        const rd = r.body.getReader(), dec = new TextDecoder()
        let buf = ''
        for (;;) {
          const { done, value } = await rd.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let i
          while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) { try { lines.push(JSON.parse(l)) } catch (_) {} } }
        }
      }
    } catch (_) { if (!lines.length) refused = { status: 0, error: '' } } finally { clearTimeout(timer) }
    wait.remove()
    if (refused) {
      out.append(line(refused.status === 429 ? 'A few scans a minute are free, and this one is past them: wait a minute and scan again.'
        : refused.status === 400 && refused.error ? refused.error.replace(/^./, (c) => c.toUpperCase()) + '.'
          // A route of ours that refuses is not a connection that failed (18.12: an nginx config older than the release
          // answered POST /api/scan with its 403 until the release's config was installed).
          : refused.status === 403 || refused.status === 404 || refused.status === 405 ? 'The scan is not available right now; try again later.'
            : refused.status === 0 ? 'The scan could not reach the server. Check the connection and try again.'
              : 'The scan did not work just now; try again in a minute.', 'err'))
      return
    }
    const sum = lines.find((o) => o.t === 'done') || null
    const errors = lines.filter((o) => o.t === 'chain_error')
    const held = lines.filter((o) => o.t === 'holding')
    const s = sum && !sum.error ? sum : { original: 0, lookalike: 0, unlisted: 0, unknown: 0, read: 0, unread: 0, chains: {} }
    // The verdict as /scan words it (scan.js finish): nothing not read is ever called clean or empty.
    // A chain counts as scanned only when it read every contract it set out to read: no error, and its read and unread
    // add up to the targets its own chain line named (outside review of #647: a chain with read 0 and no error was named
    // in the clean answer). Read in part, it makes the answer partial; read in none, the scan could not answer.
    // readInFull is a copy of chainReadInFull (apps/stocks-wallet-scan.mjs), the rule /api/scan and the MCP tool use.
    const fin = Number.isFinite
    const targets = {}
    for (const o of lines) if (o.t === 'chain' && fin(o.targets)) targets[o.chain] = o.targets
    const readInFull = (c, t) => !!c && !c.error && fin(c.read) && fin(c.unread) && c.read > 0 && fin(t) && c.read + c.unread === t
    const chains = s.chains || {}
    // The chains named: every one the summary names and every one a chain line named (a chain left out is not read).
    const named = [...new Set([...Object.keys(chains), ...Object.keys(targets)])]
    const scanned = named.filter((c) => readInFull(chains[c], fin(targets[c]) ? targets[c] : chains[c] && chains[c].targets)).map((c) => SCAN_CHAIN[c] || c)
    // A summary missing a count, unread included, or one that read nothing, is not an answer: never called clean (a
    // missing count would read as none).
    const whole = [s.original, s.lookalike, s.unlisted, s.unknown, s.read, s.unread].every(fin) && s.read > 0
    // Not the whole answer: a chain named not read in full, or a token that did not answer, by the total or by a chain.
    // ...or an answer the lists behind it do not hold up as current (outside review of #696, round 18), as /scan and
    // /api/scan_wallet say: a list past its last successful read (list_stale), or one that changed during the scan.
    const staleOn = named.filter((c) => chains[c] && chains[c].list_stale === true), changedOn = named.filter((c) => chains[c] && chains[c].inventory_changed === true)
    const staleRows = fin(s.list_stale) && s.list_stale > 0 ? s.list_stale : held.filter((o) => o.list_stale === true).length
    const partial = scanned.length < named.length || s.unread > 0 || Object.values(chains).some((c) => c && c.unread > 0) || staleOn.length > 0 || changedOn.length > 0 || staleRows > 0
    // A look-alike found is said first, whatever else could not be read: a hit is never hidden behind "could not scan".
    const fakes = Math.max(fin(s.lookalike) ? s.lookalike : 0, held.filter((o) => o.state === 'lookalike').length)
    const n = s.original + s.lookalike + s.unlisted + s.unknown
    const verdict = fakes ? [fakes === 1 ? 'A look-alike is in this wallet.' : fakes + ' look-alikes are in this wallet.', 'err']
      : !(fin(s.read) && s.read > 0) ? ['We could not scan right now. Nothing was read, so nothing is called clean.', 'err']
      : !scanned.length || !whole ? ['We could not scan right now: the answer came back incomplete, so nothing is called clean.', 'err']
        : partial ? ['Not the whole answer: we could not read everything we know on this wallet, so it is not called clean.', 'muted']
          : !n ? ['No tokenized stocks here: none of the ' + s.read + ' stock tokens and look-alikes we know on ' + scanned.join(' and ') + '.', '']
            : s.unlisted || s.unknown ? [s.original ? 'Original, with a token we cannot vouch for.' : 'Nothing we can vouch for.', 'muted']
              : ['Everything here is original: ' + plural(s.original, 'tokenized stock', 'tokenized stocks') + ', each on its issuer\'s own list.', '']
    out.append(line(verdict[0], verdict[1]))
    const short = (a) => String(a || '').slice(0, 6) + '…' + String(a || '').slice(-4)
    for (const o of held) {
      const where = SCAN_CHAIN[o.chain] || o.chain
      const links = []
      const add = (u, t) => { const href = safeHref(u); if (href) links.push(h('a', { href }, t)) }
      let k, v
      if (o.state === 'original') { k = String(o.symbol || '?'); v = 'original, on ' + (o.issuer || SCAN_ISSUER[o.chain]) + '\'s list'; add(o.passport, 'passport') }
      else if (o.state === 'lookalike') { k = 'look-alike'; v = (o.imitates ? 'imitates ' + o.imitates + ', ' : '') + 'not ' + SCAN_ISSUER[o.chain] + '\'s token: contract ' + short(o.address); add(o.original_passport, 'the real ' + (o.imitates || 'token')); add(o.report, 'report') }
      else if (o.state === 'unlisted') { k = 'unlisted'; v = 'contract ' + short(o.address) + ': on neither list, not called a fake'; add(o.passport, 'passport') }
      else { k = 'unknown'; v = 'contract ' + short(o.address) + (o.reason === 'inventory_changed' ? ': the issuer\'s list changed during the scan, scan again' : ': cannot be confirmed yet, ask again later'); add(o.passport, 'passport') }
      if (o.list_stale === true && o.state !== 'unknown') v += ' (list not current)'
      const val = h('span', { class: 'v' + (o.state === 'lookalike' ? ' err' : o.state === 'original' ? '' : ' muted') }, v + ' · ' + where + (o.amount ? ' · ' + o.amount : ''))
      for (const a of links) val.append(' · ', a)
      out.append(h('div', { class: 'field' }, h('span', { class: 'k' }, k), h('span', { class: 'dots-fill' }), val))
    }
    for (const e of errors) out.append(line((SCAN_CHAIN[e.chain] || e.chain) + ' was not scanned: ' + (e.error === 'busy' ? 'the chain reader is busy' : e.error === 'list_unavailable' ? 'the issuer\'s list or the look-alike list could not be read just now' : 'the chain did not answer') + '; try again in a minute.', 'err'))
    if (changedOn.length) out.append(line('The issuer list on ' + changedOn.map((c) => SCAN_CHAIN[c] || c).join(' and ') + ' changed during the scan, so its holdings are not judged: scan again.', 'muted'))
    if (staleOn.length || staleRows) out.append(line((staleOn.length ? 'The issuer list on ' + staleOn.map((c) => SCAN_CHAIN[c] || c).join(' and ') : 'An issuer list') + ' is past its last successful read, not current: a verdict on it is not a current confirmation, and a token added since was not looked for. Scan again later.', 'muted'))
    if (s.unread) out.append(line(plural(s.unread, 'token', 'tokens') + ' did not answer the chain read, so ' + (s.unread === 1 ? 'it was' : 'they were') + ' not read.' + (s.unread_lookalikes ? ' A look-alike we flagged is among them: it may be in this wallet.' : ''), 'muted'))
    if (scanned.length) out.append(line('Read ' + s.read + ' contracts on ' + scanned.join(' and ') + ' at one block. A token we have never seen is not read.', 'faint'))
    out.append(h('div', { class: 'actions' }, go('scan', 'the full view on /scan')), line('The wallet went in the request body only: the full address is not stored, not logged and not in this page\'s address.', 'faint'))
  }
  /** widget: the snippet /widget shows first, exactly, with its pinned version and SRI hash, and the page itself. */
  function widgetView (input) {
    const out = block(input)
    const code = termData().widget
    if (typeof code !== 'string' || !code) { out.append(line('The snippet is on the widget page.', 'muted'), h('div', { class: 'actions' }, go('widget', 'the widget page'))); return }
    out.append(line('The issuer\'s verdict on your own token page: one script tag and one div, pinned to version 1 with its SRI hash.', ''))
    const text = h('code', null, code)
    const btn = h('button', { type: 'button', class: 'embed-copy' }, 'copy')
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(code); btn.textContent = 'copied'; softClick() } catch (_) {
        const r = document.createRange(); r.selectNodeContents(text); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); btn.textContent = 'press Ctrl+C'
      }
    })
    out.append(h('div', { class: 'embed-code' }, h('span', { class: 'embed-k' }, 'html'), text, btn))
    out.append(line('Change data-ticker, or use data-address, for another token. No cookies and no reader profile.', 'faint'), h('div', { class: 'actions' }, go('widget', 'the widget page: live cards, the CSP to allow')))
  }
  /** guides: every guide by its question, with its link, as GUIDES holds them. */
  function guidesView (input) {
    const out = block(input)
    const list = (termData().guides || []).filter((g) => g && typeof g.slug === 'string' && /^[a-z0-9-]+$/.test(g.slug) && typeof g.h1 === 'string')
    if (!list.length) { out.append(h('div', { class: 'actions' }, go('guides/', 'the guides'))); return }
    out.append(line('One question each, answered in the first paragraph, with the issuers\' own sources.', 'muted'))
    list.forEach((g, i) => out.append(h('div', { class: 'field' }, h('span', { class: 'k' }, String(i + 1)), h('span', { class: 'dots-fill' }), h('span', { class: 'v' }, h('a', { href: 'guides/' + g.slug }, g.h1)))))
    out.append(h('div', { class: 'actions' }, go('guides/', 'all guides')))
  }

  // ---------- search ----------
  async function lookup (q, typed = false) {
    const out = block(q)
    lastQuery = ADDRESS.test(q) ? null : q
    if (ADDRESS.test(q)) return passportAnywhere(q.toLowerCase(), out)
    out.append(line('searching ' + (chain === 'all' ? 'both chains' : CHAIN_LABEL[chain]) + '', 'faint typing'))
    syncUrl({ q })
    try {
      const r = await api(`api/find?q=${encodeURIComponent(q)}${chain !== 'all' ? '&chain=' + encodeURIComponent(chain) : ''}`)
      out.replaceChildren()
      // The issuers matched nothing: only here may a hidden command answer, so none of them can ever eat a real
      // question. It is counted as a command rather than a search, because that is what it turned out to be.
      if (!r.matches.length && egg(q, out)) { if (typed) act('command', 'egg'); return }
      act('search', (/^[A-Za-z]{2}[A-Za-z0-9]{9}\d$/.test(q) ? 'isin' : r.match === 'fuzzy' || (!r.matches.length && /\s|^.{7,}$/.test(q)) ? 'name' : 'ticker') + ':' + (!r.matches.length ? 'none' : r.matches.length === 1 ? 'one' : 'many'))
      if (!r.matches.length) {
        out.append(line(`No issuer stock token matches “${q}”${chain !== 'all' ? ' on ' + CHAIN_LABEL[chain] : ''}.`, 'muted'))
        const acts = h('div', { class: 'actions' })
        // The nearest issuer-listed tokens by spelling, from the issuers' lists only: a button searches that ticker again.
        const near = [...new Set((r.did_you_mean || []).map((m) => m && m.symbol).filter((s) => typeof s === 'string' && /^[A-Za-z0-9.\-]{1,16}$/.test(s)))].slice(0, 3)
        if (near.length) {
          out.append(line('Did you mean ' + near.join(' or ') + '?', ''))
          for (const s of near) acts.append(h('button', { type: 'button', class: 'btn', onclick: () => run(s) }, s))
        }
        if (chain !== 'all') acts.append(h('button', { type: 'button', class: 'btn', onclick: () => { setChain('all', true); run(q) } }, 'search both chains'))
        acts.append(h('button', { type: 'button', class: 'btn', onclick: () => run('fakes') }, 'see the week\'s look-alikes'))
        out.append(acts, line('If you have a contract address, paste it to check it.', 'faint'))
        return
      }
      if (r.matches.length === 1) return renderInto(out, r.matches[0].chain, r.matches[0].address)
      lastList = r.matches
      out.append(line(`${r.matches.length}${r.more ? '+' : ''} matches. Type a number or click:`, 'muted'),
        // "two" when the matches come from both chains: only then does the chain badge need a slot wide enough for the
        // longer label, so a one-chain list keeps the room for the names.
        h('ol', { class: 'pick' + (new Set(r.matches.map((m) => m.chain)).size > 1 ? ' two' : '') }, r.matches.map((m, i) => h('li', null, h('button', { type: 'button', onclick: () => passport(m.chain, m.address, String(i + 1)) },
          h('span', { class: 'n' }, String(i + 1)), h('span', { class: 'sym' }, m.symbol || '?'),
          h('span', { class: 'nm' }, mark(m.chain), h('span', { class: 'nm-t' }, (m.name || '').replace(/\s+Robinhood Token$/i, ''), m.minted === false ? h('span', { class: 'faint' }, ' · not minted yet') : m.has_reference_price ? '' : h('span', { class: 'faint' }, ' · no issuer price'))),
          h('span', { class: 'addr' }, m.address))))))
      if (r.more) out.append(line(`${r.more} more. Narrow the search.`, 'faint'))
      // An exact ticker that names one share on several lists: its page gathers them.
      const shares = new Set(r.matches.map((m) => tickerOf(m.symbol, m.issuer)))
      if (r.match === 'exact' && shares.size === 1) { const l = tokenPageLink([...shares][0]); if (l) out.append(l) }
    } catch (e) { act('search', (/^[A-Za-z]{2}[A-Za-z0-9]{9}\d$/.test(q) ? 'isin' : /\s|^.{7,}$/.test(q) ? 'name' : 'ticker') + ':error'); out.replaceChildren(line(e.message, 'err')) }
  }

  // An address's archived case (GET /api/history/cases): when we first saw it imitating, and whether the issuer later
  // listed it. A case archived from the collector's earlier history says so, and carries no flag time.
  function caseLine (c) {
    if (!c) return null
    const seen = String(c.first_seen_at || c.archived_at || '').slice(0, 10)
    const from = c.source === 'backfilled' ? 'first seen by our collector ' : 'flagged '
    const text = c.status === 'listed_by_issuer' ? 'Before the issuer listed it, this contract was on our impostor list (' + from + seen + ', listed ' + String(c.closed_at).slice(0, 10) + ').'
      : c.status === 'closed' ? 'Was on our impostor list (' + from + seen + '), left it ' + String(c.closed_at).slice(0, 10) + '.'
        : c.status === 'listed_now' || c.status === 'unchecked' ? String(c.withheld_note || '') + ' (' + from + seen + ')'
        : 'In our dated archive since ' + seen + (c.source === 'backfilled' ? ' (from collector history)' : '') + '.'
    return h('div', { class: 'line faint' }, text + ' ', h('a', { href: 'history' }, 'history'))
  }

  async function passport (c, address, command) {
    const out = block(command != null ? command : address)
    return renderInto(out, c, address)
  }
  async function renderInto (out, c, address) {
    syncUrl({ chain: c, address })
    out.replaceChildren(checking('checking ' + address + ' on ' + (CHAIN_LABEL[c] || c) + ''))
    try {
      const p = await api(`api/passport?chain=${encodeURIComponent(c)}&address=${encodeURIComponent(address)}&series=1`)
      out.replaceChildren(render(p))
      if (p.in_registry && p.issuer && p.issuer.symbol) syncUrl({ listedOn: c, symbol: p.issuer.symbol })
    } catch (e) { out.replaceChildren(line(e.message, 'err')) }
    reveal(out.parentElement)
  }
  // An address with no chain: ask the chains the tab allows; show the one whose registry lists it, else the one where it
  // imitates a listed token, else the first.
  async function passportAnywhere (address, out) {
    // Always ask every chain, the selected one first: an address pasted on the wrong tab still finds its passport.
    const chains = chain === 'all' ? CHAINS : [chain, ...CHAINS.filter((c) => c !== chain)]
    out.replaceChildren(checking('checking ' + address + ''))
    // A chain that holds the address (on the issuer's list, the chain not backing it) answers 503 with a reason: that is
    // said, ahead of another chain's "not on the list" (outside review, 25.11).
    const got = await Promise.all(chains.map((c) => api(`api/passport?chain=${c}&address=${address}&series=1`).catch((e) => (e && e.body && e.body.reason ? { held: true, chain: c, reason: e.body.reason } : null))))
    const hold = !got.some((p) => p && p.in_registry) && got.find((p) => p && p.held)
    if (hold) {
      act('search', 'address:held')
      return out.replaceChildren(line(`No verdict on ${CHAIN_LABEL[hold.chain]}: this address is on the issuer's list, but the chain does not back it ${hold.reason === 'awaiting_factory_confirmation' ? 'yet (a new listing, waiting for its creation to be confirmed on chain)' : '(' + hold.reason.replace(/_/g, ' ') + ')'}. Do not buy it until it has a verdict.`, 'err'))
    }
    const pick = got.find((p) => p && p.in_registry) || got.find((p) => p && p.resembles) || got.find(Boolean)
    act('search', 'address:' + (!pick ? 'error' : pick.in_registry ? 'listed' : pick.impostor_listing || pick.resembles ? 'impostor' : 'unlisted'))
    if (!pick) return out.replaceChildren(line('Could not check this address right now.', 'err'))
    syncUrl(pick.in_registry && pick.issuer ? { listedOn: pick.chain, symbol: pick.issuer.symbol } : { chain: pick.chain, address })
    out.replaceChildren(render(pick))
  }

  // ---------- copying an address ----------
  // A soft click, synthesised: no sound file to load, nothing for the page's CSP to allow. It plays only on the click
  // itself (browsers allow audio from a user gesture), very quietly, and not at all for readers who asked for less motion.
  let audio = null
  function softClick () {
    if (REDUCED) return
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)()
      const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain()
      o.type = 'sine'
      o.frequency.setValueAtTime(1650, t)
      o.frequency.exponentialRampToValueAtTime(900, t + 0.05)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.045, t + 0.004)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07)
      o.connect(g).connect(audio.destination)
      o.start(t); o.stop(t + 0.08)
    } catch (_) { /* no audio is fine */ }
  }
  // The address as a button: one click copies it whole. An official address says "copied"; one outside the registry says
  // what it is, so a copied impostor contract is never mistaken for the stock.
  function copyAddress (address, official) {
    const label = h('span', { class: 'addr-text' }, address)
    const tip = h('span', { class: 'addr-tip', 'aria-hidden': 'true' }, 'copy')
    const b = h('button', { type: 'button', class: 'addr-copy' + (official ? '' : ' unlisted'), title: 'Copy the contract address', 'aria-label': 'Copy contract address ' + address },
      label, h('span', { class: 'i i-copy', 'aria-hidden': 'true' }), tip)
    let timer = null
    b.addEventListener('click', async (e) => {
      e.stopPropagation()
      let ok = false
      try { await navigator.clipboard.writeText(address); ok = true } catch (_) {
        // Older or locked-down browsers: select the text so the reader can copy it themselves.
        const r = document.createRange(); r.selectNodeContents(label); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r)
      }
      if (ok) softClick()
      tip.textContent = ok ? (official ? 'copied' : 'copied · not the issuer\'s token') : 'press Ctrl+C'
      b.classList.add('done')
      clearTimeout(timer)
      timer = setTimeout(() => { b.classList.remove('done'); tip.textContent = 'copy' }, 1600)
    })
    return b
  }

  // ---------- the passport ----------
  const field = (k, v, small) => h('div', { class: 'field' }, h('span', { class: 'k' }, k), h('span', { class: 'dots-fill' }), h('span', { class: 'v' }, v, small ? h('small', null, small) : null))

  /** The plain-words line under the fields. Under 0.5% apart is "about the issuer price" and not coloured; under 2% "a bit"; more "noticeably". */
  // Each reason a difference could not be computed gets its own sentence, so the line never contradicts the fields above it.
  function bottomLine (p) {
    const l = p.latest, ref = p.reference
    if (p.issuer && p.issuer.minted === false) {
      return { text: `This is the issuer's token. ${ISSUER_LABEL[p.issuer.name] || p.issuer.name} lists it, but none has been minted on ${CHAIN_LABEL[p.chain] || p.chain} yet, so it does not trade on-chain and there is no price to compare.`, cls: '' }
    }
    const stale = p.notes.includes('reading_stale') ? ` (as of our last reading, ${age(l && l.age_s)})` : ''
    if (!l) return { text: 'This is the issuer\'s token. We have not recorded a price for it yet.', cls: '' }
    if (l.premium == null) {
      if (l.premium_refused === 'no_reference' || !ref || ref.price_usd == null) {
        return { text: `This is the issuer's token, but the issuer publishes no price for it, so there is nothing to compare the on-chain price with${stale}.`, cls: '' }
      }
      if (l.premium_refused === 'reference_spread_wide') {
        const inside = l.dex_inside_quote === true ? ' The on-chain price is inside the issuer\'s quote.' : l.dex_inside_quote === false ? ' The on-chain price is outside the issuer\'s quote.' : ''
        return { text: `This is the issuer's token. Its bid and ask are ${ref.spread != null ? pct(ref.spread).replace('+', '') + ' ' : ''}apart right now, too wide to use as one price${stale}.${inside}`, cls: '' }
      }
      if (l.premium_refused === 'implausible_vs_reference' && l.dex_price_usd != null) {
        // The pool is not this token's: a coin with the same symbol, a wrong quote asset, decimals. Both numbers are
        // shown, because the reader can see the mismatch faster than any wording of ours (16.11).
        return { text: `This is the issuer's token, but the deepest pool we found prices it at ${usd(l.dex_price_usd)} against the issuer's ${usd(ref.price_usd)}. Those cannot be the same thing, so we do not call it a difference in price${stale}.`, cls: 'warn' }
      }
      if ((l.premium_refused === 'pools_disagree' || l.premium_refused === 'sources_disagree') && l.dex_price_usd != null) {
        // A price we found and do not trust: the deepest pool stands apart from the token's other pools (04.12), or the
        // chain and an aggregator read that pool differently. "No pool deep enough" would be false here.
        const why = l.premium_refused === 'pools_disagree' ? 'only an aggregator priced it, and the token\'s other pools, which agree with each other, say otherwise' : 'two sources read that pool differently'
        return { text: `This is the issuer's token. The deepest pool we found says ${usd(l.dex_price_usd)}, but ${why}, so we do not compare it with the issuer price${stale}.`, cls: '' }
      }
      return { text: `This is the issuer's token, but no on-chain pool is deep enough to compare with the issuer price${stale || ' right now'}.`, cls: '' }
    }
    const d = l.premium, a = Math.abs(d)
    if (a < 0.005) return { text: `On-chain it trades at about the issuer price (${pct(d)})${stale}.`, cls: '' }
    const how = a < 0.02 ? 'a bit' : 'noticeably'
    const side = d < 0 ? 'cheaper' : 'more expensive'
    return { text: `On-chain it trades ${how} ${side} than the issuer price (${pct(d)})${stale}.`, cls: a < 0.02 ? 'warn' : 'bad' }
  }

  function notesOf (p) {
    // pools_capped is already said by the pools block ("of 30+"); repeating it here is noise.
    // not_minted is the whole "In short" line; repeating it, or the missing price that follows from it, is noise.
    const unminted = p.notes.includes('not_minted')
    // The B20 notes say what the transfers line says, and expire with it: by the block time of the reading, never
    // shown once that reading is older than 15 minutes, and taken off a page left open when it gets there.
    const B20_NOTE = { transfers_restricted: 'restricted', transfers_paused: 'paused' }
    const receivedAt = Number.isFinite(p._at) ? p._at : performance.now()
    const current = (n) => !B20_NOTE[n] || (transfersView(transfersOfPassport(p), performance.now() - receivedAt) || {}).state === B20_NOTE[n]
    const items = p.notes.filter((n) => n !== 'pools_capped' && !(unminted && (n === 'not_minted' || n === 'no_reference')) && current(n)).map((n) => {
      if (!NOTES[n]) return null
      const li = h('li', { class: NOTES[n][1] === 'info' ? '' : NOTES[n][1] }, NOTES[n][0])
      if (B20_NOTE[n]) { const tm = setInterval(() => { if (!li.isConnected) { clearInterval(tm); return } if (!current(n)) { li.remove(); clearInterval(tm) } }, 5e3) }
      return li
    }).filter(Boolean)
    return items.length ? h('ul', { class: 'notes' }, items) : null
  }
  // What an impostor imitates, in words: a listed token, or, when it copies the issuer's naming for an asset the issuer
  // does not list at all, the naming itself.
  const imitates = (x) => x.registry_symbol || x.ticker || (x.kind === 'issuer_name_suffix' ? "copies Robinhood's naming" : NA)
  // Links out. An official token's links open directly. An impostor's first ask: the reader sees what they are about to
  // open, and the button that opens it says so again.
  const ext = (href, text) => h('a', { class: 'btn link', href, target: '_blank', rel: 'noopener noreferrer nofollow' }, text, h('span', { class: 'i i-ext', 'aria-hidden': 'true' }))
  const host = (u) => { try { return new URL(u).host } catch (_) { return 'explorer' } }
  function officialLinks (p) {
    if (!p.links) return null
    // A token not minted yet has no pool: only its contract is worth opening.
    return h('div', { class: 'actions' }, p.issuer && p.issuer.minted === false ? null : ext(p.links.dex, 'chart & pools on GeckoTerminal'), p.links.explorer ? ext(p.links.explorer, 'contract on ' + host(p.links.explorer)) : null)
  }
  // The swap for a person (owner, 25.11: the buy button lives in the terminal, not in the Demo Agent, which only
  // simulates). Only on the issuer's own token, on Base, minted: Aerodrome trades on Base only, and both sides of the link
  // are pinned to Base's chain id, so a wallet left on another network cannot carry it there. The link is built from the
  // passport's checked address alone. It says the price there is Aerodrome's, and where 3% over the issuer's price is.
  // Owner, 07.12: Uniswap too, by the link Uniswap documents (inputCurrency, outputCurrency, chain), built the same way
  // and from the same address; the server's twin is apps/stocks-wallet-links.mjs, and apps/wallet-links.test.mjs pins
  // that both build the same two links and say the same two notes. Robinhood Chain gets no link until an exchange
  // documents one for it: the card says so, and its address above has the copy button.
  const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
  const COINBASE_NOTE = 'Coinbase tokenized stocks are available only outside the US; you buy in your own wallet.'
  const ROBINHOOD_NO_LINK = 'No swap link on Robinhood Chain: no exchange documents one for it yet, so none is built here. Copy the issuer\'s address into your own wallet instead.'
  function swapBox (p) {
    const i = p.issuer, ref = p.reference
    if (p.chain === 'robinhood' && i && /^0x[0-9a-fA-F]{40}$/.test(String(p.address))) return h('div', { class: 'swapbox' }, h('div', { class: 'line faint swap-note' }, ROBINHOOD_NO_LINK))
    if (p.chain !== 'base' || !i || i.minted === false || !/^0x[0-9a-fA-F]{40}$/.test(String(p.address))) return null
    const a = String(p.address).toLowerCase()
    const href = 'https://aerodrome.finance/swap?from=' + USDC_BASE + '&to=' + a + '&chain0=8453&chain1=8453'
    const uniswap = 'https://app.uniswap.org/swap?chain=base&inputCurrency=' + USDC_BASE + '&outputCurrency=' + a
    const price = ref && ref.price_usd > 0
      ? 'Aerodrome and Uniswap show their own prices; the issuer\'s is ' + usd(ref.price_usd) + ', so over ' + usd(ref.price_usd * 1.03) + ' is more than 3% above it. '
      : 'Aerodrome and Uniswap show their own prices; compare them with the issuer price above. '
    return h('div', { class: 'swapbox' },
      h('a', { class: 'btn swap', href, target: '_blank', rel: 'noopener noreferrer' }, 'Swap USDC → ' + i.symbol + ' on Aerodrome', h('span', { class: 'i i-ext', 'aria-hidden': 'true' })),
      h('a', { class: 'btn link', href: uniswap, target: '_blank', rel: 'noopener noreferrer' }, 'Open in Uniswap', h('span', { class: 'i i-ext', 'aria-hidden': 'true' })),
      h('div', { class: 'line faint swap-note' }, 'Base only: keep your wallet on Base, and stop if any screen shows another network. ' + price + 'You sign in your own wallet; this site never does. ' + COINBASE_NOTE))
  }
  // `strong`: the token copies a listed symbol or the issuer's naming, an impostor. Otherwise it only borrows a ticker,
  // and is called what it is: a token outside the registry. A token that resembles nothing (USDC, WETH) gets plain links.
  function impostorLinks (p, imitated, strong) {
    if (!p.links) return null
    if (!imitated) return h('div', { class: 'actions' }, ext(p.links.dex, 'token on GeckoTerminal'), p.links.explorer ? ext(p.links.explorer, 'contract on ' + host(p.links.explorer)) : null)
    const what = strong ? 'impostor' : 'token'
    const box = h('div', { class: 'actions' })
    const ask = (href, label) => h('button', { type: 'button', class: 'btn danger', onclick: () => {
      box.replaceChildren(h('div', { class: 'warnbox' },
        h('div', null, h('b', null, strong ? '⚠ This opens an impostor token. ' : '⚠ This opens a token outside the issuer\'s registry. '), `It is not the issuer's ${imitated}. Don't buy it thinking it is the stock.`),
        h('div', { class: 'actions' }, h('a', { class: 'btn danger', href, target: '_blank', rel: 'noopener noreferrer nofollow' }, `I understand, open the ${what}`, h('span', { class: 'i i-ext', 'aria-hidden': 'true' })),
          h('button', { type: 'button', class: 'btn', onclick: () => box.replaceChildren(...buttons()) }, 'cancel'))))
    } }, label)
    const buttons = () => [ask(p.links.dex, what + ' on GeckoTerminal'), p.links.explorer ? ask(p.links.explorer, what + ' contract on ' + host(p.links.explorer)) : null].filter(Boolean)
    box.append(...buttons())
    return box
  }
  // A pool row's dex name opens that very pool on GeckoTerminal, where its live price and trades are. A pool address is
  // 20 bytes on v2/v3 pools and 32 bytes on v4 pool ids; anything else stays plain text rather than a guessed link.
  const DEX_LABEL = { uniswap: 'Uniswap', aerodrome: 'Aerodrome', aero: 'Aerodrome', 'aero-slipstream-base': 'Aerodrome Slipstream', 'uniswap-v4-base': 'Uniswap v4', 'uniswap-v3-base': 'Uniswap v3', pancakeswap: 'PancakeSwap' }
  function poolLink (chain, x) {
    const name = DEX_LABEL[x.dex_id] || x.dex_id || '?'
    const id = String(x.pair_address || '')
    if (!/^0x([0-9a-f]{40}|[0-9a-f]{64})$/i.test(id) || !CHAINS.includes(chain)) return name
    return h('a', { class: 'pool-link', href: `https://www.geckoterminal.com/${chain}/pools/${id.toLowerCase()}`, target: '_blank', rel: 'noopener noreferrer nofollow', title: 'Open this pool on GeckoTerminal' }, name, h('span', { class: 'i i-ext', 'aria-hidden': 'true' }))
  }
  const fold = (title, ...body) => h('details', { class: 'more' }, h('summary', null, title), h('div', { class: 'inner' }, ...body))

  // Embed this badge (owner, 23.11: "how would someone who wants to embed it ever see it?"). The badge for this very
  // token, as it renders, and the code to put it on a page or a README. Built from the chain and the checked address
  // only, never from the token's own symbol or name, which are its creator's words. Text nodes throughout.
  function embedFold (p) {
    const q = `?chain=${encodeURIComponent(p.chain)}&address=${encodeURIComponent(p.address)}`
    const src = new URL('badge.svg' + q, location.href).href
    const page = new URL(q, location.href).href
    const snippet = (label, code) => {
      const text = h('code', null, code)
      const btn = h('button', { type: 'button', class: 'embed-copy' }, 'copy')
      btn.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(code); btn.textContent = 'copied'; softClick() } catch (_) {
          const r = document.createRange(); r.selectNodeContents(text); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); btn.textContent = 'press Ctrl+C'
        }
      })
      return h('div', { class: 'embed-code' }, h('span', { class: 'embed-k' }, label), text, btn)
    }
    return fold('embed this badge',
      h('div', { class: 'embed' },
        h('img', { class: 'embed-preview', src, alt: 'The Proof of Stock badge for this token', loading: 'lazy' }),
        snippet('HTML', `<a href="${page}"><img src="${src}" alt="Proof of Stock verdict"></a>`),
        snippet('Markdown', `[![Proof of Stock verdict](${src})](${page})`),
        h('p', { class: 'faint' }, 'Put this on your page or README: it shows this token\'s verdict and when it was checked, never a price, and changes by itself if the issuer\'s list does. Free, outside the rate limit. ',
          h('a', { class: 'inline-link', href: 'docs/how-to/embed-a-badge.md' }, 'How to embed a badge'))))
  }
  const table = (head, rows) => h('table', { class: 'tbl' }, h('thead', null, h('tr', null, head.map((x) => h('th', null, x)))), h('tbody', null, rows))
  // One output, several blocks (a chain each): one table, not one per block. A table sizes its columns from its own
  // rows, so two tables put the same column in two places and the list visibly steps sideways between the blocks
  // (owner, 14.11). Here every block shares one set of columns, whatever its own longest name is, and a block with no
  // rows is its caption alone. Each block's caption spans the row and is allowed to wrap, so its sentence cannot
  // widen a column either.
  const sections = (head, blocks) => h('table', { class: 'tbl' }, blocks.map(({ caption, rows }) => h('tbody', { class: 'sec' },
    h('tr', { class: 'cap' }, h('td', { colspan: String(head.length) }, h('div', { class: 'cap-w' }, caption))),
    rows && rows.length ? h('tr', null, head.map((x) => h('th', { scope: 'col' }, x))) : null,
    rows || [])))

  // The issuer's token factory on chain (a second source, scripts/stocks/issuer-mirror.mjs): what it says, in words. Only
  // when the mirror has caught up; never more than "created" or "not created", and never "listed".
  const FACTORY_OF = { base: "Coinbase's", robinhood: "Robinhood's" }
  function factoryNote (p) {
    const f = p.issuer_factory
    if (!f) return null
    // Another issuer's token: the factory read here makes only the chain's own issuer's tokens, so it says nothing.
    if (f.applies === false) return null
    const who = (FACTORY_OF[p.chain] || "the issuer's") + ' token factory'
    if (f.created) return field('made by', who, 'on chain, block ' + Number(f.block).toLocaleString('en-US'))
    return field('made by', h('span', { class: 'warn' }, 'not ' + who), 'checked on chain to block ' + Number(f.checked_to_block).toLocaleString('en-US'))
  }

  function render (p) {
    const where = mark(p.chain)
    if (!p.in_registry && p.co_registries_unavailable && p.co_registries_unavailable.length) {
      // Another issuer's list on this chain was not read lately and may name this contract: can't tell, not "not the issuer's".
      const who = p.co_registries_unavailable.map((x) => ISSUER_LABEL[String(x).split(':')[0]] || String(x).split(':')[0]).join(' and ')
      return h('div', { class: 'card is-warn' },
        h('div', { class: 'cardhead' },
          h('div', null, h('h2', null, (p.identity.symbol || 'Unknown token') + (p.identity.name ? ' · ' + p.identity.name : '')), h('div', { class: 'sub' }, where, copyAddress(p.address, false))),
          verdict('warn', "Can't tell yet")),
        h('div', { class: 'plain' }, "This contract is not on the primary issuer's list for this chain, but " + who + "'s list here has not been read lately and may name it. Ask again in a few minutes."),
        embedFold(p))
    }
    if (!p.in_registry) {
      // Another issuer's list on this chain was not read lately and may name this address: no verdict either way.
      const unread = Array.isArray(p.co_registries_unavailable) && p.co_registries_unavailable.length ? p.co_registries_unavailable.map((x) => String(x).split(':')[0]) : null
      if (unread) {
        return h('div', { class: 'card is-warn' },
          h('div', { class: 'cardhead' },
            h('div', null, h('h2', null, 'Cannot tell'), h('div', { class: 'sub' }, where, copyAddress(p.address, false))),
            verdict('warn', 'Not checked')),
          h('div', { class: 'plain' }, "This contract is not on the main issuer's list for this chain, but the " + unread.join(' and ') + ' list here has not been read lately and may name it. No verdict either way; ask again later.'),
          caseLine(p.case))
      }
      const r = p.resembles
      const strong = r && (r.kind === 'registry_symbol' || r.kind === 'issuer_name_suffix' || r.kind === 'registry_name' || r.kind === 'name_and_symbol')
      const card = h('div', { class: 'card ' + (strong ? 'is-bad' : 'is-warn') },
        h('div', { class: 'cardhead' },
          h('div', null, h('h2', null, (p.identity.symbol || 'Unknown token') + (p.identity.name ? ' · ' + p.identity.name : '')), h('div', { class: 'sub' }, where, copyAddress(p.address, false))),
          verdict(strong ? 'bad' : 'warn', "Not on the issuer's list")),
        h('div', { class: 'plain bad' }, strong
          ? (r.registry_symbol || r.ticker
            ? `This is not the issuer's token. Its ${r.kind === 'registry_symbol' ? 'symbol is the same as' : 'name copies'} ${r.registry_symbol || r.ticker}, but the contract is not in the issuer's registry.`
            : "This is not the issuer's token. Its name copies the way Robinhood names its stock tokens, but Robinhood lists no such asset and the contract is not in its registry.")
          : r ? `Not the issuer's token. Its ticker matches ${r.ticker}. Many tokens reuse tickers, and this one is not the issuer's ${r.registry_symbol}.`
            : 'This contract is not in the issuer\'s registry for this chain, so it is not that issuer\'s stock token.'),
        p.issuer_like_address && p.issuer_like_address.note ? line(p.issuer_like_address.note) : null,
        p.issuer_factory && p.issuer_factory.created === false ? line('A second source agrees: ' + (FACTORY_OF[p.chain] || "the issuer's") + ' token factory never created this contract (checked on chain to block ' + Number(p.issuer_factory.checked_to_block).toLocaleString('en-US') + ').', 'faint') : null,
        p.impostor_listing ? line('On our look-alike list since ' + String(p.impostor_listing.first_seen_at).slice(0, 10) + '.', 'faint') : null,
        caseLine(p.case),
        r && r.registry_address ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => passport(p.chain, r.registry_address, 'the issuer\'s ' + (r.registry_symbol || r.ticker)) }, 'open the issuer\'s ' + (r.registry_symbol || r.ticker), h('span', { class: 'i i-arrow', 'aria-hidden': 'true' }))) : null,
        impostorLinks(p, r ? (r.registry_symbol || r.ticker || 'stock token') : null, strong),
        embedFold(p))
      return card
    }
    const i = p.issuer, ref = p.reference, l = p.latest
    const bl = bottomLine(p)
    const m = p.market_now
    const listedCase = p.case && p.case.status === 'listed_by_issuer' ? caseLine(p.case) : null
    const fields = h('div', { class: 'fields' },
      field('issuer', ISSUER_LABEL[i.name] || i.name),
      factoryNote(p),
      field('issuer price', blank(usd(ref && ref.price_usd)), ref && ref.price_usd > 0 ? (REF_KIND[ref.kind] || ref.kind) + ' · ' + (ref.kind === 'token_bid_ask_mid' ? 'last moved ' : 'updated ') + age(ref.age_s) + (ref.spread != null ? ' · bid/ask ' + pct(ref.spread).replace('+', '') + ' apart' : '') : 'the issuer publishes none'),
      field('on-chain price', h('span', { class: sign(l && l.premium) }, blank(usd(l && l.dex_price_usd))), i.minted === false ? 'not minted yet' : l ? (p.notes.includes('reading_stale') ? 'read ' + age(l.age_s) : l.dex_price_usd == null ? 'no pool deep enough' : 'deepest pool') : 'not recorded yet'),
      // Independent of the price row: a token listed today has no reading yet and may already be paused on chain.
      p.chain === 'base' ? transfersField(transfersOfPassport(p), Number.isFinite(p._at) ? p._at : performance.now()) : null,
      // Pool depth (owner, 26.11): the deepest pool's size, and "thin" below the threshold the answer names.
      ...(l && l.liquidity && i.minted !== false ? [field('pool depth', h('span', { class: l.liquidity.thin ? 'warn' : '' }, l.liquidity.deepest_pool_usd == null ? 'under ' + big(10000) : big(l.liquidity.deepest_pool_usd)), l.liquidity.thin ? 'thin liquidity: a trade of a few thousand dollars can move the price' : 'deepest pool, both sides')] : []),
      field('on-chain vs issuer', h('span', null, h('span', { class: sign(l && l.premium) }, blank(pct(l && l.premium))), l && l.premium != null ? gapBadge(p.market) : null), l && l.premium != null ? '+ means on-chain costs more' + (l.age_s != null ? ' · read ' + age(l.age_s) : '') + (p.market && p.market.reference_frozen_since ? ' · ' + p.market.note : '') : 'nothing to compare'),
      field('market', (SESSION[m.session] || m.session) + (m.holiday ? ' · ' + m.holiday : m.reason === 'weekend' ? ' · weekend' : '')),
      // A multiplier of exactly 1 with nothing pending says nothing; it is shown only when it matters.
      i.multiplier != null && (Number(i.multiplier) !== 1 || i.multiplier_pending != null) ? field('multiplier', String(+Number(i.multiplier).toFixed(6)), i.multiplier_pending != null ? 'pending ' + i.multiplier_pending : null) : null,
      i.isin ? field('isin', i.isin) : null)

    const folds = []
    const other = p.same_stock_elsewhere || []
    if (other.length) {
      folds.push(fold('same share on the other chain',
        table(['token', 'multiplier', 'reference', 'age', 'on-chain', 'difference'], [
          h('tr', null, h('td', null, mark(p.chain), i.symbol), h('td', null, mult(i.multiplier)), h('td', null, usd(ref && ref.price_usd)), h('td', null, ref ? age(ref.age_s) : NA), h('td', null, usd(l && l.dex_price_usd)), h('td', { class: sign(l && l.premium) }, pct(l && l.premium))),
          ...other.map((o) => h('tr', { class: 'click', onclick: () => passport(o.chain, o.address, o.symbol + ' on ' + CHAIN_LABEL[o.chain]) },
            h('td', null, mark(o.chain), o.symbol), h('td', null, mult(o.multiplier)), h('td', null, usd(o.latest && o.latest.reference_price_usd)), h('td', null, o.latest ? age(o.latest.reference_age_s) : NA),
            h('td', null, usd(o.latest && o.latest.dex_price_usd)), h('td', { class: sign(o.latest && o.latest.premium) }, pct(o.latest && o.latest.premium)))),
        ]), line('Same ISIN from a different issuer. These are two separate tokens. Each is worth its multiplier times one share, so their prices differ by the multipliers.', 'faint')))
    }
    const c = chart(p.series_points)
    if (c) {
      const key = (cls, text) => h('span', { class: 'key' }, h('i', { class: cls, 'aria-hidden': 'true' }), text)
      const legend = h('div', { class: 'legend' }, key('sw-line', 'on-chain vs issuer price'), key('sw-open', 'US market open'), key('sw-ext', 'pre/after hours'), key('sw-closed', 'market closed'), key('sw-gap', 'no price at those readings'))
      folds.push(fold(`difference over the last ${p.series.window_h} h`, c, legend))
    }
    const bs = p.series && p.series.premium_by_session
    if (bs) {
      const rows = [['regular', 'market open'], ['extended', 'extended hours'], ['closed', 'market closed'], ['unknown', 'calendar unknown']].filter(([k]) => bs[k] && bs[k].n)
        .map(([k, label]) => h('tr', null, h('td', null, label), h('td', null, String(bs[k].n)), h('td', { class: sign(bs[k].median) }, pct(bs[k].median)),
          h('td', null, bs[k].n >= 10 ? pct(bs[k].p10) + ' to ' + pct(bs[k].p90) : pct(bs[k].min) + ' to ' + pct(bs[k].max))))
      if (rows.length) folds.push(fold('by market session', table(['session', 'readings', 'median', 'range'], rows), line('range: the middle 80% of readings when there are 10 or more, otherwise lowest to highest.', 'faint')))
    }
    if (l && l.pools && l.pools.top && l.pools.top.length) {
      folds.push(fold(`pools · ${l.pools.eligible} deep enough of ${l.pools.seen}${l.pools.capped ? '+' : ''}`,
        table(['dex', 'paired with', 'price', 'liquidity', '24h volume'], l.pools.top.map((x) => h('tr', null, h('td', null, poolLink(p.chain, x)), h('td', null, x.quote_symbol || '?'), h('td', null, usd(x.price_usd)), h('td', null, big(x.liquidity_usd)), h('td', null, big(x.volume_h24_usd)))))))
    }
    return h('div', { class: 'card is-ok' },
      h('div', { class: 'cardhead' },
        h('div', null, h('h2', null, i.symbol + (i.token_name ? ' · ' + i.token_name.replace(/\s+Robinhood Token$/i, '') : '')), h('div', { class: 'sub' }, where, copyAddress(p.address, true))),
        verdict('ok', 'Issuer-listed')),
      fields,
      h('div', { class: 'plain ok' }, `Issuer-listed: this exact contract is on ${ISSUER_LABEL[i.name] || i.name}'s list of its stock tokens${p.registry_age_s != null ? ` (list read ${age(p.registry_age_s)})` : ''}.`),
      h('div', { class: 'plain' + (bl.cls ? ' ' + bl.cls : '') }, bl.text.replace(/^This is the issuer's token\. /, '').replace(/^This is the issuer's token, but /, 'But ')),
      notesOf(p),
      listedCase,
      officialLinks(p),
      swapBox(p),
      ...folds,
      embedFold(p),
      tokenPageLink(tickerOf(i.symbol, i.name)),
      line('Listed says which contract is the issuer\'s, not that its price is fair or that it is safe to buy. Holder rights are set by the issuer\'s prospectus. This is not advice.', 'faint'))
  }

  // The difference over time: SVG from DOM nodes, never an HTML string.
  const SVGNS = 'http://www.w3.org/2000/svg'
  const s = (tag, attrs) => { const el = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v)); return el }
  function chart (points) {
    const pts = (points || []).filter((x) => Number.isFinite(x[0]))
    const priced = pts.filter((x) => typeof x[1] === 'number')
    if (priced.length < 2) return null
    const W = 760, H = 170, L = 52, R = 8, T = 8, B = 22
    const t0 = pts[0][0], t1 = pts[pts.length - 1][0]
    let lo = Math.min(0, ...priced.map((x) => x[1])), hi = Math.max(0, ...priced.map((x) => x[1]))
    if (hi - lo < 0.002) { const mid = (hi + lo) / 2; lo = mid - 0.001; hi = mid + 0.001 }
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad
    const x = (t) => L + (W - L - R) * (t1 === t0 ? 0 : (t - t0) / (t1 - t0))
    const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo))
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Difference to the issuer reference over time' })
    // Market phases as background bands, merged into runs: closed is the darker band, pre/after-hours the lighter one,
    // the open session has none. The legend under the chart says so.
    for (let k = 0; k < pts.length;) {
      const g = pts[k][2]
      let j = k
      while (j + 1 < pts.length && pts[j + 1][2] === g) j++
      if (g === 'c' || g === 'e') {
        const a = x(pts[k][0]), b = x(j + 1 < pts.length ? pts[j + 1][0] : pts[j][0])
        svg.append(s('rect', { x: a, y: T, width: Math.max(1, b - a), height: H - T - B, class: g === 'c' ? 'band-c' : 'band-e' }))
      }
      k = j + 1
    }
    svg.append(s('line', { x1: L, x2: W - R, y1: y(0), y2: y(0), class: 'zero' }))
    // The line. A reading with no price (no deep pool, a quote too wide) leaves a hole; a hole of up to two hours is
    // bridged with a dotted segment, so the eye follows the series without taking the bridge for data. Longer holes stay open.
    let d = '', gaps = '', prev = null, pen = false
    for (const [t, v] of pts) {
      if (typeof v !== 'number') { pen = false; continue }
      const px = x(t).toFixed(1), py = y(v).toFixed(1)
      if (!pen && prev && t - prev[0] <= 2 * 3600e3) gaps += 'M' + x(prev[0]).toFixed(1) + ' ' + y(prev[1]).toFixed(1) + ' L' + px + ' ' + py + ' '
      d += (pen ? 'L' : 'M') + px + ' ' + py + ' '
      pen = true; prev = [t, v]
    }
    if (gaps) svg.append(s('path', { d: gaps, class: 'gap' }))
    svg.append(s('path', { d, class: 'ln' }))
    const label = (txt, attrs) => { const el = s('text', attrs); el.textContent = txt; return el }
    const when = (t) => new Date(t).toISOString().slice(5, 16).replace('T', ' ') + 'Z'
    svg.append(label(pct(hi), { x: L - 6, y: T + 10, 'text-anchor': 'end' }), label(pct(lo), { x: L - 6, y: H - B, 'text-anchor': 'end' }),
      label('0%', { x: L - 6, y: y(0) + 3.5, 'text-anchor': 'end', class: 'zero-l' }),
      label(when(t0), { x: L, y: H - 5 }), label(when(t1), { x: W - R, y: H - 5, 'text-anchor': 'end' }))
    return svg
  }

  // ---------- boards ----------
  // What the board counts out of (outside review, 21.11: "90 tradable of 415 wherever counts appear"): the issuer's
  // list and, where the issuer reports supply, the minted ones. Only minted tokens have a price to read.
  const boardOutOf = (b) => (b.listed == null ? '' : b.minted != null && b.minted < b.listed ? `${b.minted} minted of ${b.listed} listed · ` : `${b.listed} listed · `)
  async function board (input) {
    const out = block(input)
    try {
      const o = await api('api/overview')
      const m = o.market_now
      out.append(line((SESSION[m.session] || m.session) + (m.reason === 'weekend' ? ' (weekend)' : m.holiday ? ' (' + m.holiday + ')' : '') + '. Furthest from the issuer price:', 'muted'))
      out.append(sections(['token', 'difference', 'reference age', 'pool'], Object.entries(o.chains).filter(([c]) => chain === 'all' || c === chain).map(([c, b]) => ({
        caption: [mark(c), h('span', { class: 'faint' }, boardOutOf(b) + `${b.priced} priced · ${b.unpriced} without a deep pool or a price` + (b.stale ? ` · ${b.stale} not read in the last 30 min (newest ${String(b.newest_reading_at || '').slice(0, 16).replace('T', ' ')}Z)` : ''))],
        rows: b.rows.slice(0, 8).map((r) => h('tr', { class: 'click', onclick: () => passport(c, r.address, r.symbol) },
          h('td', null, r.symbol), h('td', { class: sign(r.premium) }, pct(r.premium), r.premium != null ? gapBadge(r.market) : null), h('td', null, age(r.reference_age_s)), h('td', null, big(r.liquidity_usd)))),
      }))))
    } catch (e) { out.append(line(e.message, 'err')) }
  }
  // The same share (same ISIN) on both chains: each premium over its own issuer's reference, and the gap between them.
  async function matrixView (input) {
    const out = block(input)
    try {
      const o = await api('api/matrix')
      const pp = (x) => (x == null ? NA : (x > 0 ? '+' : '') + (x * 100).toFixed(2) + ' pp')
      const cell = (v) => (v.premium == null ? NA + ' (' + v.premium_refused + ')' : pct(v.premium) + (v.stale ? ' (old reading)' : ''))
      out.append(line(`${o.pairs} shares are listed on both Base and Robinhood Chain, matched by ISIN. ${o.with_gap} have a current premium on both.` + (o.stale ? ` ${o.stale} have a reading older than 30 min and get no gap.` : ''), 'muted'),
        line('Each premium is over its own issuer\'s price: Coinbase NAV on Base, Robinhood bid/ask on Robinhood Chain. The references differ, so the gap is a difference of two premiums, not of two prices.', 'faint'),
        table(['token', 'Base premium', 'Robinhood premium', 'gap', 'liquidity Base / Robinhood'], o.rows.map((r) => h('tr', { class: 'click', onclick: () => passport('base', r.base.address, r.base.symbol) },
          h('td', null, r.base.symbol + ' / ' + r.robinhood.symbol), h('td', { class: sign(r.base.premium) }, cell(r.base)), h('td', { class: sign(r.robinhood.premium) }, cell(r.robinhood)),
          h('td', { class: sign(r.gap) }, r.gap == null ? NA : pp(r.gap)), h('td', null, big(r.base.liquidity_usd) + ' / ' + big(r.robinhood.liquidity_usd))))))
    } catch (e) { out.append(line(e.message, 'err')) }
  }
  async function fakes (input) {
    const out = block(input)
    try {
      const o = await api('api/impostors?limit=10')
      out.append(line('Tokens that copy the symbol or naming of an issuer\'s stock token while their contract is not in that issuer\'s registry. Each row shows what it copies, so you can check.', 'muted'))
      out.append(sections(['token', 'pretends to be', 'first seen'], Object.entries(o.chains).filter(([c]) => chain === 'all' || c === chain).map(([c, b]) => ({
        caption: [mark(c), h('span', { class: 'faint' }, b.items ? `${b.listed} listed · ${b.counts.ticker} more only borrow a ticker` : 'list not generated yet')],
        rows: (b.items || []).map((i) => h('tr', { class: 'click', onclick: () => passport(c, i.address, i.symbol || i.address) },
          h('td', null, (i.symbol || '?') + ' ', h('span', { class: 'faint' }, (i.name || '').slice(0, 32))), h('td', null, imitates(i)), h('td', null, String(i.first_seen_at || '').slice(0, 10)))),
      }))))
    } catch (e) { out.append(line(e.message, 'err')) }
  }

  // ---------- the public exam ----------
  // Once a day the public repository asks this site about every token whose right answer comes from the issuers, and
  // commits the report to its exam branch. The server reads it in the background and answers api/exam with numbers and
  // checked strings only; here every value still goes in as text. No report from the last 36 hours: nothing is shown.
  const EXAM_MAX_AGE_S = 36 * 3600
  const shortDay = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const fresh = (e) => e && typeof e.age_s === 'number' && e.age_s <= EXAM_MAX_AGE_S
  async function examChip () {
    const el = $('#exam-chip')
    if (!el) return
    let e = null
    try { e = await api('api/exam') } catch (_) { /* hidden below */ }
    if (!fresh(e)) { el.hidden = true; return }
    // Green when nothing failed and every token got an answer; refusals of new listings the site holds until checked on
    // chain are the site answering as designed, so they are named ("· 11 held") and do not turn the chip amber.
    const ok = e.clean === true || (e.failures_total === 0 && e.passed === e.total)
    el.querySelector('.exam-s').textContent = e.passed + '/' + e.total + (e.held > 0 ? ' \u00b7 ' + e.held + ' held' : '')
    el.classList.toggle('miss', !ok)
    const said = `Daily public exam, ${shortDay(e.day)} (${e.day}): ${e.total} tokens with answers known from the issuers, ${e.failures_total} failure${e.failures_total === 1 ? '' : 's'}${e.metrics.refused ? `, ${e.metrics.refused} refused` : ''}. Opens the reports on GitHub.`
    // Its name is what it shows (Exam 12/12); the sentence is its description, so the name holds the words on it.
    el.title = said
    el.removeAttribute('aria-label')
    el.hidden = false
  }
  async function examView (input) {
    const out = block(input)
    let e
    try { e = await api('api/exam') } catch (err) { out.append(line(err.message, 'err')); return }
    if (!fresh(e)) { out.append(line('No exam report from the last 36 hours.', 'err')); return }
    const m = e.metrics, c = e.set.counts, pe = m.price_evidence
    const yes = (b) => (b ? 'yes' : 'no')
    // The server builds these from its own constants; only a GitHub address of the public repository is linked.
    const gh = (href, text) => (/^https:\/\/github\.com\/proofofstock\/proof-of-stock(\/|$)/.test(String(href)) ? h('a', { class: 'inline-link', href, target: '_blank', rel: 'noopener noreferrer' }, text) : text)
    const row = (k, v, target, bad) => h('div', { class: 'field' }, h('span', { class: 'k' }, k), h('span', { class: 'dots-fill' }), h('span', { class: 'v' + (bad ? ' warn' : '') }, v), h('span', { class: 'faint exam-t' }, ' target ' + target))
    out.append(
      line(`The daily public exam, ${e.day} (finished ${age(e.age_s)}). ${e.total} tokens whose right answer comes from the issuers, not from us:`, ''),
      line(`${c.A} on the issuers' lists · ${c.B} look-alikes we flagged this week · ${c.C} strangers (the chains' dollar and ETH tokens, never-deployed addresses) · ${c.D} Base tokens asked on Robinhood Chain`, 'muted'),
      row('false "listed"', String(m.false_listed), '0', m.false_listed > 0),
      row('false "not listed"', String(m.false_not_listed), '0', m.false_not_listed > 0),
      row('a real token called a fake', String(m.real_called_fake), '0', m.real_called_fake > 0),
      row('look-alikes flagged', m.lookalikes_caught + ' of ' + m.lookalikes, 'all', m.lookalikes_caught < m.lookalikes),
      row('minted agrees with Coinbase', m.minted_wrong ? m.minted_wrong + ' wrong' : 'all', 'all', m.minted_wrong > 0),
      row('refused (registry unavailable)', String(m.refused), 'honest, when needed', false),
      row('list_proof = issuer list, Base', yes(m.list_proof.base), 'yes', !m.list_proof.base),
      row('list_proof = issuer list, Robinhood', yes(m.list_proof.robinhood), 'yes', !m.list_proof.robinhood),
      row('price evidence replayed',pe.same_bytes + ' of ' + pe.onchain + ' same bytes' + (pe.none ? ` (${pe.none} aggregator-only)` : ''), 'all on-chain', pe.same_bytes < pe.onchain),
      row('/verify latency p50 / p95', (m.verify_ms.p50 ?? NA) + ' / ' + (m.verify_ms.p95 ?? NA) + ' ms', 'reported as is', false),
      row('failures', String(e.failures_total), '0', e.failures_total > 0),
      h('div', { class: 'line faint exam-sha' }, 'set SHA-256 ', h('code', null, e.set.sha256)),
      h('div', { class: 'line muted' }, 'rerun it yourself: ', h('code', null, e.rerun), ' in ', gh(e.repo, 'the public repository'), ' · ', gh(e.report_day_url, 'this report'), ' · ', gh(e.report_url, 'every report')),
      line('Listed agrees with the issuer by definition; the weight is in the look-alikes, the honest refusals and the evidence.', 'faint'))
  }

  // ---------- the landing around the terminal ----------
  // The live tape: every priced issuer token on both chains, furthest from its reference first, coloured by the size of
  // the gap. The list is doubled so the CSS loop is seamless; a click opens that passport in the terminal.
  // The tape: two identical groups moved left by exactly one group's width, so the loop has no seam; the speed is a
  // constant number of pixels per second whatever the content; values are refreshed every minute IN PLACE, so the motion
  // never restarts. Measured before: a -50% shift of a run with a leading pad jumped a few pixels on every loop, and the
  // data never changed after the page loaded.
  const TAPE_PX_PER_S = 42
  let tapeKeys = ''
  const tapeKey = ({ c, r }) => c + ':' + r.address
  function tapeItem ({ c, r }) {
    return h('button', { type: 'button', class: 'tape-item', 'data-key': tapeKey({ c, r }), title: `${r.symbol} on ${c === 'base' ? 'Base' : 'Robinhood Chain'}: on-chain price vs the issuer's. Opens its passport.`, onclick: () => { toTerminal(); passport(c, r.address, r.symbol) } },
      h('b', null, r.symbol), h('span', { class: 'v ' + sign(r.premium) }, pct(r.premium)), h('span', { class: 'faint' }, ' ' + (c === 'base' ? 'base' : 'rh')))
  }
  async function tape () {
    const el = $('#tape')
    if (!el) return
    let items
    try {
      const o = await api('api/overview')
      items = []
      for (const [c, b] of Object.entries(o.chains)) for (const r of b.rows) items.push({ c, r })
      // Base first, then Robinhood; within each, furthest from the reference first.
      items.sort((x, y) => (x.c === 'base' ? 0 : 1) - (y.c === 'base' ? 0 : 1) || Math.abs(y.r.premium) - Math.abs(x.r.premium))
      items = items.slice(0, 24)
    } catch (_) { if (!tapeKeys) el.replaceChildren(h('span', { class: 'faint' }, 'live tape unavailable')); return }
    if (!items.length) { if (!tapeKeys) el.replaceChildren(h('span', { class: 'faint' }, 'no priced readings yet')); return }
    const keys = items.map(tapeKey).sort().join('|')
    if (keys === tapeKeys) {
      // Same tokens: change only the numbers, and flash the ones that moved.
      for (const it of items) {
        for (const node of el.querySelectorAll(`[data-key="${tapeKey(it)}"] .v`)) {
          const text = pct(it.r.premium)
          if (node.textContent !== text) { node.textContent = text; node.className = 'v ' + sign(it.r.premium) + ' tick'; setTimeout(() => node.classList.remove('tick'), 900) }
        }
      }
      return
    }
    // A new set: rebuild, keeping where the motion was so the tape does not jump back to the start.
    const anim = el.getAnimations ? el.getAnimations()[0] : null
    const at = anim && anim.currentTime != null ? anim.currentTime / (anim.effect.getTiming().duration || 1) : 0
    // A group at least as wide as the visible track, repeating the items if there are few, so no gap ever shows.
    let reps = 1
    const group = () => h('div', { class: 'tape-group' }, Array.from({ length: reps }, () => items.map(tapeItem)).flat())
    el.replaceChildren(group(), group())
    const track = el.parentElement.getBoundingClientRect().width
    const one = el.firstElementChild.getBoundingClientRect().width
    if (one > 0 && one < track) { reps = Math.ceil(track / one); el.replaceChildren(group(), group()) }
    tapeKeys = keys
    const w = el.firstElementChild.getBoundingClientRect().width
    const dur = Math.max(8, w / TAPE_PX_PER_S)
    el.style.animationDuration = dur.toFixed(1) + 's'
    const a2 = el.getAnimations ? el.getAnimations()[0] : null
    if (a2 && at) a2.currentTime = (at % 1) * dur * 1000
  }
  // Until it is used the terminal is short: its title bar, one line and the prompt (owner, 08.12). A focus, a press, a
  // command or a chip opens it to its full height, once; it never closes again. Opening adds several hundred pixels
  // under the prompt's old place, so with hold the page is scrolled by what the window grows, frame by frame, for as
  // long as the window's top stays clear of the site bar: the prompt, or the chip under the window, stays under the
  // pointer that opened it. The growth is drawn by the browser's own animation of the height; a reader who asked for
  // less motion gets the open window at once.
  const OPEN_MS = 260
  let loading = false // true only while the page puts its own first focus on the prompt
  function openTerminal (hold = false) {
    const t = $('#terminal')
    if (!t.classList.contains('idle')) return false
    const from = t.getBoundingClientRect()
    t.classList.remove('idle')
    const grown = t.getBoundingClientRect().height - from.height
    if (!(grown > 0)) return true
    const clear = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + 8
    const room = hold ? Math.max(0, Math.min(grown, from.top - clear)) : 0
    const still = REDUCED || typeof t.animate !== 'function'
    if (!still) t.animate([{ height: from.height + 'px', minHeight: '0px' }, { height: from.height + grown + 'px', minHeight: '0px' }], { duration: OPEN_MS, easing: 'ease' })
    if (!room) return true
    if (still) { window.scrollBy({ top: room, behavior: 'instant' }); return true }
    const until = performance.now() + OPEN_MS + 80
    let moved = 0
    const follow = () => {
      const late = performance.now() >= until
      const want = late ? room : Math.min(room, t.getBoundingClientRect().height - from.height)
      if (want > moved) { window.scrollBy({ top: want - moved, behavior: 'instant' }); moved = want }
      if (!late) requestAnimationFrame(follow)
    }
    requestAnimationFrame(follow)
    return true
  }

  // The terminal stands below "How it works" (owner, 08.12), so whatever runs a command from elsewhere on the page (the
  // ticker, the board) first opens the terminal, brings it into view and puts the focus on it: a click must never look
  // like nothing happened. Smooth, unless the reader asked for less motion; `jump` is for a page opened by a link to
  // a passport, which starts at the terminal. `near` is for a control that stands at the terminal itself (the chips
  // under it, its own keys): the window that just opened holds its place under the pointer, and an open one moves only
  // as far as it takes to be seen whole. The focus goes to the window, not the prompt: on a phone a focused prompt
  // opens the keyboard over the answer.
  function toTerminal (jump = false, near = false) {
    const t = $('#terminal')
    const opened = openTerminal(near)
    if (!(near && opened)) t.scrollIntoView({ block: near ? 'nearest' : 'start', behavior: REDUCED || jump ? 'auto' : 'smooth' })
    t.focus({ preventScroll: true })
  }

  // ---------- greeting ----------
  function typewrite (el, text, speed = 14) {
    if (REDUCED) { el.textContent = text; return Promise.resolve() }
    el.classList.add('typing')
    const log = $('#log'); if (log) log.setAttribute('aria-busy', 'true') // announced once, when typed out, not per character
    return new Promise((resolve) => {
      let k = 0
      const tick = () => { el.textContent = text.slice(0, ++k); if (k < text.length) setTimeout(tick, speed); else { el.classList.remove('typing'); if (log) log.removeAttribute('aria-busy'); resolve() } }
      tick()
    })
  }
  async function boot (animate) {
    const out = block(null)
    const first = line('', 'muted')
    out.append(first)
    let st = null
    try { st = await api('api/status') } catch (_) { /* the greeting still works */ }
    // The footer's Status dot: green when every part is on schedule, amber when one is late, red when one stopped.
    try {
      const ages = st ? chainsOf(st).map(([, c]) => c) : []
      const late = ages.some((c) => c.newest_reading_age_s == null || c.newest_reading_age_s > 1800 || c.registry_age_s == null || c.registry_age_s > 600)
      const down = ages.some((c) => c.newest_reading_age_s == null || c.newest_reading_age_s > 3600 || c.registry_records == null)
      const dot = document.querySelector('#foot-status .foot-dot')
      if (dot && st) dot.classList.add(down ? 'down' : late ? 'late' : 'ok')
    } catch (_) { /* the dot is decoration */ }
    // Every issuer list, each with its own count, so the greeting adds up to the front card's issuer tokens; it used to
    // name Coinbase's and Robinhood's alone (outside review, 23.12). The helpers are the issuer-lists block below.
    const counted = listsCounted
    // On a phone the full greeting is five wrapped lines before the reader has typed anything, so the counts lose
    // their sentence and the invitation loses its examples. The window is read once, at boot (owner, 15.11).
    const narrow = (window.innerWidth || 1024) < 560
    const counts = st
      ? (narrow
        ? `${counted(st.base)} on Base · ${counted(st.robinhood)} on Robinhood Chain`
        : `issuer lists: ${listsGreeting(st, 'base')} · ${listsGreeting(st, 'robinhood')}`)
      : 'issuer registries'
    const hello = narrow ? `proof-of-stock · ${counts}` : `proof-of-stock · ${counts} · prices every 15 min`
    const lines = narrow ? [
      'Is this token the stock it claims to be, and what does it trade at?',
      'Type a ticker, or paste a 0x address. Try: now · help',
    ] : [
      'Is this token the stock it claims to be, and what does it trade at right now?',
      'Type a ticker (NVDA), a company (Tesla) or paste a 0x address. Try: now · impostors · help',
      'A ticker search lists Coinbase\'s and Robinhood\'s tokens; a pasted address is checked against every issuer list above.',
    ]
    if (animate) {
      await typewrite(first, hello)
      for (const t of lines) { const el = line('', ''); out.append(el); await typewrite(el, t, 8) }
    } else {
      first.textContent = hello
      out.append(...lines.map((t) => line(t, '')))
    }
    status(st)
  }
  // The wall of findings (spec 4): the newest cases of the last 7 days from /api/history/cases, both chains, our misses
  // included. A token's own symbol is its creator's text: it goes into a table cell as text (h() never parses HTML),
  // never into a sentence, a title or a label. No links out, no deployer: the board must not advertise a fake.
  const BOARD_STATUS = { opened: 'open', listed: 'later listed by the issuer: we were early or wrong', gone: 'closed', kind_changed: 'kind changed' }
  const WITHHELD_STATUS = { listed_now: 'an issuer lists it now: we were early or wrong', lists_not_read: 'not checked now: an issuer list was not read' }
  const GONE_WHY = { imitated_left_list: 'closed: the stock it copied left the issuer\'s list', no_longer_matches: 'closed: no longer copies a listed stock', rule_narrowed: 'closed: our name rule was narrowed; the token did not change' }
  async function findingsBoard () {
    const rows = $('#board-rows'), counts = $('#board-counts'), empty = $('#board-empty')
    if (!rows) return
    let r
    try { r = await api('api/history/cases?limit=24') } catch (_) { counts.textContent = 'The case archive could not be read right now.'; return }
    // A page that hides Robinhood Chain (index.html <body class="no-rh">) shows the board for Base alone; the terminal
    // still answers for both.
    const hideRh = document.body.classList.contains('no-rh')
    const per = Object.entries(r.chains || {}).filter(([c, v]) => v && !v.error && !(hideRh && c === 'robinhood'))
    if (!per.length) { counts.textContent = 'The case archive could not be read right now.'; return }
    const ev = per.flatMap(([c, v]) => (v.events || []).map((e) => ({ ...e, chain: c }))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 24)
    const open = per.map(([c, v]) => `${v.counts?.open === null ? 'not checked now' : v.counts?.open ?? 0} on ${CHAIN_LABEL[c] || c}`).join(', ')
    const week = per.reduce((n, [, v]) => n + (v.count || 0), 0)
    const missed = ev.filter((e) => e.event === 'listed').length
    counts.textContent = `Open cases: ${open}. This week: ${week} new event${week === 1 ? '' : 's'}${missed ? `, ${missed} later listed by the issuer` : ''}.`
    // The empty-state sentence is written here, never in the page: a reader that does not run scripts (a search engine,
    // an agent, a judge's crawler) read a hidden "No new look-alikes" as a claim while the board was full (21.11).
    empty.textContent = ev.length ? '' : 'No new look-alikes flagged in the last 7 days.'
    empty.hidden = ev.length > 0
    rows.closest('.board-wrap').hidden = ev.length === 0 // no empty table head over the empty-state line
    // The freshest three, as the server writes them (apps/stocks-board.mjs BOARD_SHOWN); every case is on Impostors.
    rows.replaceChildren(...ev.slice(0, 3).map((e) => {
      // The time of this event (the board is sorted by it); a close or a listing also says when the token was flagged.
      const since = e.event === 'opened' || !e.flagged_at ? null : h('span', { class: 'board-why' }, 'flagged ' + age(Math.round((Date.now() - Date.parse(e.flagged_at)) / 1000)))
      const tr = h('tr', { class: e.event === 'gone' ? 'click closed' : 'click', tabindex: '0' },
        h('td', null, CHAIN_LABEL[e.chain] || e.chain),
        // Two contracts with the same symbol and name read as one row twice (09.12, two $GILD rows): each row also
        // names its contract, shortened as the server's board does (apps/stocks-board.mjs shortAddress).
        h('td', null, h('code', null, e.symbol || '?'), e.name ? h('span', { class: 'board-name' }, String(e.name).replace(/\s+/g, ' ').slice(0, 28)) : null,
          /^0x[0-9a-fA-F]{40}$/.test(String(e.address)) ? h('span', { class: 'board-addr' }, e.address.slice(0, 6) + '…' + e.address.slice(-4)) : null),
        h('td', null, e.imitates_symbol || (e.kind === 'issuer_name_suffix' ? "the issuer's naming" : '?'),
          h('span', { class: 'board-why' }, e.kind === 'registry_name' ? 'by name' : e.kind === 'ticker' ? 'by ticker' : e.kind === 'registry_symbol' ? 'by symbol' : e.kind === 'name_and_symbol' ? 'by name and symbol' : e.kind === 'issuer_name_suffix' ? 'by naming' : '')),
        h('td', null, age(Math.round((Date.now() - Date.parse(e.at)) / 1000)), since),
        h('td', { class: e.event === 'listed' || e.withheld === 'listed_now' ? 'warn' : '' }, WITHHELD_STATUS[e.withheld] || (e.event === 'gone' && GONE_WHY[e.gone_reason]) || BOARD_STATUS[e.event] || e.event))
      const open = () => { act('board', 'open'); toTerminal(); passport(e.chain, e.address, e.address) }
      tr.addEventListener('click', open)
      tr.addEventListener('keydown', (k) => { if (k.key === 'Enter') open() })
      return tr
    }))
  }

  // The terminal's status bar: one short, unbreakable part per chain ("base 338 listed · price 15m ago"), so the bar keeps
  // to one line where it fits and a narrow screen stacks whole parts. The full sentence stays for screen readers and as
  // the hover title.
  // A chain's entry in /api/status is the object that carries registry_records; anything else is not a chain (20.11).
  const chainsOf = (st) => Object.entries(st || {}).filter(([, v]) => v && typeof v === 'object' && 'registry_records' in v)
  // ── issuer lists: begin (apps/landing-terminal-lists.test.mjs runs this block as it stands) ──
  // A chain's issuer lists as /api/status gives them: its own issuer's (registry_records) and each co-issuer's
  // (co_lists, counted only while fresh), so the terminal names every list the front card sums (outside review, 23.12).
  const OWN_ISSUER = { base: 'Coinbase', robinhood: 'Robinhood' }
  const listsOn = (c, v) => [{ who: (c && OWN_ISSUER[c]) || String(c), n: Number.isInteger(v?.registry_records) ? v.registry_records : null }]
    .concat((v && Array.isArray(v.co_lists) ? v.co_lists : []).filter(Boolean).map((l) => ({ who: ISSUER_LABEL[l.issuer] || String(l.issuer), n: l.fresh && Number.isInteger(l.count) ? l.count : null })))
  // Their sum, or '?' while any of them is not read: never a partial sum that looks like a total.
  const listsSum = (ls) => (ls.every((l) => l.n != null) ? ls.reduce((a, l) => a + l.n, 0).toLocaleString('en-US') : '?')
  // The greeting's part for one chain: "Coinbase 569 and Dinari 494 on Base (247 with prices)". The tokens with prices
  // are the chain's price readings, said after the chain, not taken for one list's.
  const listsGreeting = (st, c) => listsOn(c, st[c]).map((l) => `${l.who} ${l.n ?? '?'}`).join(' and ') + ' on ' + CHAIN_LABEL[c] +
    (st[c]?.readings_tokens != null ? ` (${st[c].readings_tokens} with prices)` : '')
  // A chain's lists summed, for the short greeting: every list on it, or '?' while one is not read.
  const listsCounted = (v) => listsSum(listsOn(null, v))
  // The status bar's sentence for one chain, for screen readers and as its title.
  const listsStatus = (c, v, lastRead) => `${c}: ${listsSum(listsOn(c, v))} listed, last price read ${lastRead}; lists: ${listsOn(c, v).map((l) => `${l.who} ${l.n ?? '?'}`).join(', ')}`
  // ── issuer lists: end ──
  const ago = (s) => (s < 90 ? s + 's' : s < 5400 ? Math.round(s / 60) + 'm' : s < 172800 ? Math.round(s / 3600) + 'h' : Math.round(s / 86400) + 'd') + ' ago'
  function status (st) {
    const el = $('#status')
    el.removeAttribute('title')
    if (!st) { el.textContent = 'offline'; return }
    const parts = chainsOf(st).map(([c, v]) => {
      const n = listsSum(listsOn(c, v))
      const none = v.readings_age_s == null ? 'loading' : 'none yet'
      return {
        // "listed, last price read": the sentence, whole, is listsStatus's
        full: listsStatus(c, v, v.newest_reading_age_s == null ? none : age(v.newest_reading_age_s)),
        short: h('span', { class: 'seg' }, h('span', { class: 'ch ch-' + c }, c), ` ${n} listed · ` + (v.newest_reading_age_s == null ? (v.readings_age_s == null ? 'price loading' : 'no price yet') : 'price ' + ago(v.newest_reading_age_s))),
      }
    })
    const full = parts.map((p) => p.full).join(' · ')
    el.title = full
    el.replaceChildren(h('span', { class: 'live', 'aria-hidden': 'true' }, '●'), h('span', { class: 'segs', 'aria-hidden': 'true' }, ...parts.map((p) => p.short)), h('span', { class: 'sr' }, full))
  }

  // ---------- wiring ----------
  document.addEventListener('DOMContentLoaded', () => {
    const input = $('#cmd')
    $('#prompt').addEventListener('submit', (e) => { e.preventDefault(); const v = input.value; input.value = ''; run(v, true) })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' && past.length) { hpos = Math.max(0, hpos - 1); input.value = past[hpos]; e.preventDefault() }
      if (e.key === 'ArrowDown' && past.length) { hpos = Math.min(past.length, hpos + 1); input.value = past[hpos] || ''; e.preventDefault() }
    })
    for (const t of document.querySelectorAll('.tab')) t.addEventListener('click', () => {
      if (t.dataset.chain === chain) return input.focus()
      const again = lastQuery
      run(t.dataset.chain === 'all' ? 'both' : t.dataset.chain)
      if (again) lookup(again)
      input.focus()
    })
    // A plain click on the feed puts the cursor back in the prompt, but never after the reader selected text: that click
    // ends a selection, and moving focus would wipe it. A press that moved more than a few pixels is a drag, not a click.
    let down = null
    log().addEventListener('mousedown', (e) => { down = { x: e.clientX, y: e.clientY } })
    log().addEventListener('click', (e) => {
      if (e.target.closest('button, a, summary, tr.click, details')) return
      const dragged = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4
      const sel = window.getSelection && window.getSelection()
      if (dragged || e.detail > 1 || (sel && !sel.isCollapsed && String(sel).trim())) return
      input.focus({ preventScroll: true })
    })

    const u = new URL(location.href)
    const uc = u.searchParams.get('chain'), ua = u.searchParams.get('address'), uq = u.searchParams.get('q')
    const us = CHAINS.map((c) => [c, u.searchParams.get(c)]).find(([, v]) => v && /^[A-Za-z0-9.]{1,15}$/.test(v))
    if (CHAINS.includes(uc)) setChain(uc, false)
    else if (us) setChain(us[0], false)
    const fromLink = Boolean(ua || uq || us)
    if (fromLink) toTerminal(true)
    boot(!fromLink).then(async () => {
      if (us && !ua) {
        // ?base=NVDAc: the exact symbol on that chain's registry, else an ordinary search for it.
        const r = await api(`api/find?chain=${us[0]}&q=${encodeURIComponent(us[1])}`).catch(() => null)
        const m = r && r.matches && r.matches.find((x) => x.chain === us[0] && String(x.symbol).toLowerCase() === us[1].toLowerCase())
        return m ? passport(us[0], m.address, m.symbol) : run(us[1])
      }
      if (ua && CHAINS.includes(uc) && ADDRESS.test(ua)) passport(uc, ua.toLowerCase(), ua)
      else if (ua) run(ua)
      else if (uq) run(uq)
    })
    for (const b of document.querySelectorAll('[data-run]')) b.addEventListener('click', () => { toTerminal(false, Boolean(b.closest('.term-try, .term'))); run(b.dataset.run) })
    // The status bar's history key does what the up arrow does: the previous command, back in the prompt.
    for (const b of document.querySelectorAll('[data-hist]')) b.addEventListener('click', () => { if (past.length) { hpos = Math.max(0, hpos - 1); input.value = past[hpos] } input.focus() })
    // Window controls: red (and "clear screen") empties the feed, yellow is the normal size, green toggles the larger one.
    const term = $('#terminal'), grow = document.querySelector('[data-win="large"]')
    // A focus inside the short terminal opens it, and so does a press (a browser that gives a clicked button no focus
    // would otherwise resize or clear a window that is still short) and so does typing. The one focus that must not is
    // the page's own, put on the prompt at load: nobody asked for the window yet, and it would move the page.
    for (const ev of ['focusin', 'pointerdown', 'input']) term.addEventListener(ev, () => { if (!loading) openTerminal(true) })
    const sized = (large) => { term.classList.toggle('large', large); grow.setAttribute('aria-pressed', String(large)); if (large) toTerminal() }
    for (const b of document.querySelectorAll('[data-win]')) {
      b.addEventListener('click', () => {
        const w = b.dataset.win
        if (w === 'clear') { log().replaceChildren(); input.focus() }
        else if (w === 'normal') sized(false)
        else if (w === 'large') sized(!term.classList.contains('large'))
      })
    }
    for (const copy of document.querySelectorAll('[data-copy]')) {
      const label = copy.textContent
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText($('#' + copy.dataset.copy).textContent); copy.textContent = 'copied' } catch (_) { copy.textContent = 'select & copy' }
        setTimeout(() => { copy.textContent = label }, 1600)
      })
    }
    tape()
    setInterval(() => { if (!document.hidden) tape() }, 60e3)
    findingsBoard()
    setInterval(() => { if (!document.hidden) findingsBoard() }, 5 * 60e3)
    examChip()
    setInterval(() => { if (!document.hidden) examChip() }, 30 * 60e3)
    loading = true
    if (!('ontouchstart' in window)) input.focus({ preventScroll: true })
    loading = false
  })
})()

// ---------- the hero's shield ----------
// Alive (owner, 24.11): the shield turns a few degrees toward the pointer and eases back when it leaves; with no pointer
// it sways very slowly. On a phone it follows the tilt of the device only where the browser gives that without asking
// (an iPhone would ask for a permission, so there it only sways). With reduced motion nothing here runs at all and the
// shield stays still. The script only writes --nx and --ny on the shield; style.css turns them into the tilt, the
// glare, the edge and the shadow; the shield turns as one piece. It runs only while the shield is on screen.
;(function () {
  function shieldMotion(el, win) {
    const mq = el && win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null
    if (!mq || mq.matches) return null
    const clamp = (v) => (v < -1 ? -1 : v > 1 ? 1 : v)
    const area = (el.closest && el.closest('.hero')) || el
    let x = 0, y = 0, aim = null, tilt = null, base = null, raf = 0, last = 0, onScreen = true, running = false
    // Every write of --nx/--ny restyles and repaints the shield's filtered shadow. Following a pointer or a tilt needs
    // every frame; the idle sway moves a fraction of a degree per frame, so it writes at most every SWAY_MS: a quarter
    // of the work, and the eye sees the same slow turn (measured 08.12, site speed: the sway alone kept the page busy).
    const SWAY_MS = 66
    const frame = (t) => {
      raf = 0
      if (!running) return
      if (!aim && !tilt && last && t - last < SWAY_MS) { if (onScreen && !win.document.hidden) raf = win.requestAnimationFrame(frame); return }
      const dt = last ? Math.min(t - last, 64) : 16
      last = t
      // The sway: about nine seconds side to side, a slower nod, three degrees at most. A pointer or the device wins.
      const sway = { x: Math.sin(t / 1450) * 0.38, y: Math.sin(t / 2300) * 0.16 }
      const goal = aim || (tilt ? { x: tilt.x + sway.x * 0.3, y: tilt.y + sway.y * 0.3 } : sway)
      const k = 1 - Math.exp(-dt / (aim ? 140 : 420))
      x += (goal.x - x) * k
      y += (goal.y - y) * k
      el.style.setProperty('--nx', x.toFixed(4))
      el.style.setProperty('--ny', y.toFixed(4))
      if (onScreen && !win.document.hidden) raf = win.requestAnimationFrame(frame)
    }
    const wake = () => { if (running && !raf && onScreen && !win.document.hidden) { last = 0; raf = win.requestAnimationFrame(frame) } }
    const move = (e) => {
      if (e.pointerType === 'touch') return
      const r = el.getBoundingClientRect()
      aim = { x: clamp((e.clientX - (r.left + r.width / 2)) / 380), y: clamp((e.clientY - (r.top + r.height / 2)) / 260) }
      wake()
    }
    const leave = () => { aim = null }
    // Device tilt, measured from how the phone is held: the rest angle follows it slowly, so a new grip recentres.
    const orient = (e) => {
      if (e.beta == null || e.gamma == null) return
      if (!base) base = { b: e.beta, g: e.gamma }
      base.b += (e.beta - base.b) * 0.01
      base.g += (e.gamma - base.g) * 0.01
      tilt = { x: clamp((e.gamma - base.g) / 18), y: clamp((e.beta - base.b) / 18) }
    }
    const DO = win.DeviceOrientationEvent
    const sensor = !!DO && typeof DO.requestPermission !== 'function' && win.matchMedia('(pointer: coarse)').matches
    const io = win.IntersectionObserver ? new win.IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; wake() }) : null
    const start = () => {
      if (running) return
      running = true
      area.addEventListener('pointermove', move)
      area.addEventListener('pointerleave', leave)
      if (sensor) win.addEventListener('deviceorientation', orient)
      if (io) io.observe(el)
      win.document.addEventListener('visibilitychange', wake)
      wake()
    }
    const stop = () => {
      running = false
      area.removeEventListener('pointermove', move)
      area.removeEventListener('pointerleave', leave)
      win.removeEventListener('deviceorientation', orient)
      if (io) io.disconnect()
      win.document.removeEventListener('visibilitychange', wake)
      if (raf) win.cancelAnimationFrame(raf)
      raf = 0; aim = tilt = base = null; x = y = 0
      el.style.removeProperty('--nx')
      el.style.removeProperty('--ny')
    }
    // The setting can change while the page is open: turning reduced motion on stops the shield at once.
    if (mq.addEventListener) mq.addEventListener('change', (e) => (e.matches ? stop() : start()))
    start()
    return { stop }
  }
  // The intro (owner, 07.12): the shield runs its check, a beam, a tick, the band again. Once in a visit (the tab's
  // session), on this page only, and never with reduced motion. style.css does the drawing under the class pos-intro;
  // this only names the moment. The mark is in the markup and stays on screen throughout: the intro adds motion over
  // it and never hides it, so whenever this script arrives the reader has had the whole mark since the first paint
  // (owner, 08.12).
  function shieldIntro(el, win) {
    const svg = el && el.querySelector ? el.querySelector('.shield-3d') : null
    const mq = svg && win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null
    if (!mq || mq.matches) return false
    let store = null
    try { store = win.sessionStorage; if (store.getItem('pos-intro')) return false } catch (e) { return false }
    const play = () => {
      try { store.setItem('pos-intro', '1') } catch (e) { return }
      svg.classList.add('pos-intro')
      win.setTimeout(() => svg.classList.remove('pos-intro'), 2000)
    }
    const doc = win.document
    if (!doc.hidden) play()
    else {
      const seen = () => { if (!doc.hidden) { doc.removeEventListener('visibilitychange', seen); play() } }
      doc.addEventListener('visibilitychange', seen)
    }
    return true
  }
  shieldMotion(document.querySelector('.hero-shield'), window)
  shieldIntro(document.querySelector('.hero-shield'), window)
})()

// ---------- jumps to a section ----------
// A link to /#mcp, #faq or any other id on the landing lands with the section right under the site bar (owner, 30.11:
// "#mcp does not take you where it should"). The browser's own jump happens before the script has drawn the blocks
// above (the tape, the board of findings), and they then grow by a screen or more; a smooth scroll aims at
// where the section was when it started. So: every jump is measured against the bar, and while the page is still being
// drawn the target is put back under it each time the page changes height, until the reader scrolls, taps or types
// themselves, or a few seconds pass. A link on the page to a section here is handled the same way, from the first click.
;(function () {
  function landingAnchors(win, opts) {
    // Old links to sections that are now pages of their own (home cuts, 16.12; hero C, 23.12). A stub on the page may keep
    // the old id and name the page in data-moved (none does now); an id the page no longer has is sent on from here:
    // #how to how it works, #checks to what we check (the methodology), #pay to how to pay.
    const MOVED = { how: 'docs/explanation/how-it-works.md', checks: 'docs/explanation/methodology.md', pay: 'docs/how-to/pay-per-call.md' }
    const o = Object.assign({ settleMs: 10000, gap: 12 }, opts)
    const doc = win.document, root = doc.documentElement
    const reduce = Boolean(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches)
    // The bar is sticky on a desktop (one row or two) and scrolls away on a phone: only a sticky bar covers a section.
    const offset = () => {
      const bar = doc.querySelector('.site-bar')
      const pos = bar ? win.getComputedStyle(bar).position : ''
      return (pos === 'sticky' || pos === 'fixed' ? Math.round(bar.getBoundingClientRect().height) : 0) + o.gap
    }
    const pad = () => { root.style.scrollPaddingTop = offset() + 'px' }
    // The element a hash names; a hidden one (#agent-apps before the apps arrive) stands for the section around it.
    const target = (hash) => {
      let id = ''
      try { id = decodeURIComponent(String(hash || '').replace(/^#/, '')) } catch { return null }
      const el = id ? doc.getElementById(id) : null
      if (!el) return null
      return el.closest('[hidden]') ? (el.parentElement && el.parentElement.closest('section[id]:not([hidden])')) || null : el
    }
    const yOf = (el) => Math.max(0, Math.round(win.scrollY + el.getBoundingClientRect().top - offset()))
    // Instant whatever html's scroll-behavior says: a correction must not start an animation of its own.
    const jump = (y) => {
      const was = root.style.scrollBehavior
      root.style.scrollBehavior = 'auto'
      win.scrollTo(0, y)
      root.style.scrollBehavior = was
    }
    let hold = null, tick = 0 // hold: { hash, until, smooth }
    const release = () => { hold = null; if (tick) { win.clearInterval(tick); tick = 0 } }
    const keep = () => {
      if (!hold || hold.smooth) return
      if (Date.now() > hold.until || win.location.hash !== hold.hash) return release()
      const el = target(hold.hash)
      if (el && Math.abs(el.getBoundingClientRect().top - offset()) > 2) jump(yOf(el))
    }
    // Besides every change of height, a look a few times a second: until the page has loaded the browser keeps
    // re-applying its own jump (for a section still hidden, to the top of the page) over ours.
    const holdOn = (hash) => {
      hold = { hash, until: Date.now() + o.settleMs, smooth: false }
      if (!tick) tick = win.setInterval(keep, 250)
    }
    const go = (hash, smooth) => {
      const el = target(hash)
      holdOn(hash)
      if (!el) return false // a section not shown yet: keep() lands it once it is there
      pad()
      if (smooth && !reduce) {
        // The animation aims where the section is now; when it ends, keep() puts it where the section has got to.
        hold.smooth = true
        win.scrollTo({ top: yOf(el), behavior: 'smooth' })
        const done = () => { if (hold && hold.smooth) { hold.smooth = false; keep() } }
        if ('onscrollend' in win) win.addEventListener('scrollend', done, { once: true })
        win.setTimeout(done, 900)
      } else jump(yOf(el))
      return true
    }
    // The reader takes over: no more corrections.
    for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown']) win.addEventListener(ev, release, { passive: true, capture: true })
    // The page changes height while it is drawn: put the target back each time (keep() waits out an animation).
    const changed = () => keep()
    if (win.ResizeObserver && doc.body) new win.ResizeObserver(changed).observe(doc.body)
    win.addEventListener('load', changed)
    win.addEventListener('resize', () => { pad(); changed() })
    win.addEventListener('hashchange', () => go(win.location.hash, false))
    // A link to a section of this very page: the same jump, recorded in the address so it can be shared.
    doc.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = e.target && e.target.closest ? e.target.closest('a[href*="#"]') : null
      if (!a || (a.target && a.target !== '_self')) return
      let u
      try { u = new URL(a.getAttribute('href'), win.location.href) } catch { return }
      const here = win.location
      if (u.origin !== here.origin || u.pathname !== here.pathname || u.search !== here.search || !u.hash || !target(u.hash)) return
      e.preventDefault()
      if (u.hash !== here.hash) win.history.pushState(null, '', u.hash)
      go(u.hash, true)
    })
    pad()
    // A section that left the landing for a page of its own: its old link opens that page.
    const named = target(win.location.hash)
    // Only the list's own keys: #constructor, #toString or #__proto__ must never reach an inherited value (review of #570).
    const key = String(win.location.hash || '').replace(/^#/, '')
    const moved = (named && named.getAttribute && named.getAttribute('data-moved')) || (!named && Object.prototype.hasOwnProperty.call(MOVED, key) && MOVED[key])
    if (moved) { win.location.replace(new URL(moved, doc.baseURI).href); return { go, offset, target } }
    if (win.location.hash) {
      // History restored a position of the reader's own: leave it.
      const nav = win.performance && win.performance.getEntriesByType ? win.performance.getEntriesByType('navigation')[0] : null
      if (!(nav && nav.type === 'back_forward')) go(win.location.hash, false)
    }
    return { go, offset, target }
  }
  landingAnchors(window)
})()

// ---------- the trust strip's count-up ----------
// The numbers under the hero are in the markup as the server wrote them (apps/stocks-trust-strip.mjs): this only rolls
// each up to its own number once, quickly (owner, 24.12: a roll from zero showed 2,959 for 23,268 for seconds, so a quick
// look or a screenshot read a wrong number). It starts at 88% of the number and lands on it within 650 ms. A count not on
// screen when the page loads is never rolled: the number simply stands, as it does under prefers-reduced-motion, without
// IntersectionObserver and without script. Only the digits change; the width is held at the final number's, so nothing
// around it moves.
;(function () {
  function trustCountUp(win, opts) {
    const o = Object.assign({ ms: 650, from: 0.88 }, opts)
    const doc = win.document
    const els = Array.prototype.slice.call(doc.querySelectorAll('.trust .ts-n[data-n]'))
    if (!els.length || !win.IntersectionObserver || !win.requestAnimationFrame) return false
    if (win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
    const fmt = (n) => n.toLocaleString('en-US')
    // Each number rolls at most once: a second entry for it can never take a partial figure for its final text.
    const done = new WeakSet()
    const run = (el) => {
      if (done.has(el)) return
      done.add(el)
      const to = Number(el.getAttribute('data-n'))
      if (!Number.isSafeInteger(to) || to < 10) return
      const final = el.textContent
      const from = Math.round(to * o.from)
      el.style.minWidth = final.length + 'ch'
      el.textContent = fmt(from)
      // Timed from the first figure shown, not the first frame, so a slow first frame cannot stretch the roll.
      const t0 = win.performance.now()
      const step = (t) => {
        const p = Math.max(0, Math.min(1, (t - t0) / o.ms))
        el.textContent = p < 1 ? fmt(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)))) : final
        if (p < 1) win.requestAnimationFrame(step)
      }
      win.requestAnimationFrame(step)
    }
    // The observer's first word on each number is where it stands at load: on screen, it rolls; off screen, it stands.
    const io = new win.IntersectionObserver((es) => {
      for (const e of es) { io.unobserve(e.target); if (e.isIntersecting) run(e.target) }
    }, { threshold: 0.5 })
    els.forEach((el) => io.observe(el))
    return true
  }
  trustCountUp(window)

  // The side-by-side's proof chips (apps/stocks-dry-run.mjs chip): a hash is shown cut in the middle; a click, Enter or
  // Space opens it whole, closes it again, and on opening copies it. The whole value is in the button's name either way.
  document.addEventListener('click', (ev) => {
    const b = ev.target instanceof Element ? ev.target.closest('.cmp-hash') : null
    if (!b) return
    const open = b.getAttribute('aria-expanded') !== 'true'
    b.setAttribute('aria-expanded', String(open))
    if (!open || !navigator.clipboard) return
    const v = b.querySelector('.cmp-hash-v')
    navigator.clipboard.writeText(v ? v.textContent : '').then(() => {
      b.setAttribute('data-copied', '')
      setTimeout(() => b.removeAttribute('data-copied'), 1200)
    }, () => {})
  })
})()
