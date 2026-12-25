// apps/stocks-web/demo.js: the Demo Agent on /demo (apps/stocks-demo-page.mjs). It runs the guard package's own example,
// searchFlow from examples/agent-search.mjs (which ends in agent-buy.mjs's buyFlow), in the browser against this site:
// a market search for the stock, Proof of Stock's verdict on every token found, the original picked, then its passport,
// Proof of Stock's simulate_buy (/api/simulate: a live quote for that amount and a dry run of the swap) and a swap
// nobody signs. Each step is drawn three ways: plain words, a trader's numbers, and the calls a developer would make
// with what they answered.
//
// ⚠ NOTHING HERE SIGNS, SENDS OR ASKS A WALLET. There is no key and no call to a wallet provider. The last card is a link
// and, if the reader typed a public address, an unsigned transaction to copy.
// ⚠ THE DRY RUN IS FOR AN EXAMPLE ADDRESS, AND SAYS SO. The page has no wallet. simulate_buy dry-runs a swap only for a
// wallet, so the page asks it for EXAMPLE_WALLET: the address /api/simulate's own docs use (docs/reference/http-api.md),
// nobody's wallet, which the simulation supplies with the USDC, the approval and the gas. Every view names it as that.
// A reader's own address, typed in the Developer view, takes its place.
// ⚠ EVERYTHING FROM THE NETWORK IS TEXT. Answers are drawn with textContent only, never as HTML.
const EXAMPLE_WALLET = '0x1111111111111111111111111111111111111111'
// The guard's files, from the versioned folder the page names (stocks-web.mjs guardVersion): a change to any of them is
// a new address, so no browser keeps running an old one from its cache (owner, 25.11). Anything else falls back to the
// unversioned folder, which the server never lets a browser keep.
const GUARD = new URL(/^guard\/[0-9a-f]{12}\/$/.test(document.body.dataset.guard || '') ? document.body.dataset.guard : 'guard/', location.href)
// They load while the page wires itself up, not before: a stock clicked the moment the page appears waits for them in
// go() instead of being lost (owner, 25.11: the first click on a chip did nothing on a slow load).
let searchFlow, parseIntent, KYBER_ROUTER, USDC_BASE
const ready = Promise.all([
  import(new URL('examples/agent-search.mjs', GUARD).href).then((m) => { ({ searchFlow, parseIntent } = m) }),
  import(new URL('examples/agent-buy.mjs', GUARD).href).then((m) => { ({ KYBER_ROUTER, USDC_BASE } = m) }),
])
ready.catch(() => {})

const $ = (id) => document.getElementById(id)
const log = $('dm-log'), form = $('dm-ask'), run = $('dm-run'), live = $('dm-live')
const ENDPOINT = new URL('./', location.href).href.replace(/\/+$/, '')
const PACE = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 750
const VIEWS = ['plain', 'trader', 'dev']

const short = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : String(a || ''))
const usd = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(2)}%`
const age = (s) => (s == null ? 'unknown' : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** A DOM node: h('div', { class: 'x' }, 'text', child). Strings become text nodes, never HTML. */
function h (tag, attrs = {}, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue
    if (k === 'class') el.className = v; else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k))
  return el
}

// ── the view switch ─────────────────────────────────────────────────────────────────────────────────────────────────
function setView (v) {
  if (!VIEWS.includes(v)) v = 'plain'
  document.body.dataset.view = v
  for (const b of document.querySelectorAll('.dm-view')) b.setAttribute('aria-pressed', String(b.dataset.view === v))
  history.replaceState(null, '', v === 'plain' ? location.pathname + location.search : '#' + v)
}
for (const b of document.querySelectorAll('.dm-view')) b.addEventListener('click', () => setView(b.dataset.view))
setView(location.hash.slice(1))

// ── what went over the wire, for the developer view ─────────────────────────────────────────────────────────────────
let wire = []
async function recordingFetch (url, init = {}) {
  const r = await fetch(url, init)
  const text = await r.text()
  let json = null; try { json = JSON.parse(text) } catch (_) {}
  let body = null; try { body = init.body ? JSON.parse(init.body) : null } catch (_) {}
  // The market search's answer is full of names chosen by token creators, some offensive (outside review, 25.11): the
  // Developer view gets its shape, not its names.
  if (/^https:\/\/api\.geckoterminal\.com\//.test(String(url)) && json) json = { pools: (json.data || []).length, tokens: (json.included || []).length, names: 'set by the tokens\' creators, not shown' }
  wire.push({ method: init.method || 'GET', url: String(url), body, status: r.status, json })
  return new Response(text, { status: r.status, headers: r.headers })
}
const takeWire = () => { const w = wire; wire = []; return w }

/** A JSON answer cut to what a reader can take in: long arrays and strings shortened, the 24 hours of series left out. */
function trim (v, depth = 0) {
  if (Array.isArray(v)) { const head = v.slice(0, 3).map((x) => trim(x, depth + 1)); return v.length > 3 ? [...head, `… ${v.length - 3} more`] : head }
  if (v && typeof v === 'object') {
    if (depth > 3) return '{…}'
    const o = {}
    // A token off the issuer's list: its name and symbol are its creator's words, not ours to print.
    const stranger = v.listed === false
    for (const [k, x] of Object.entries(v)) o[k] = stranger && /^(name|symbol|token_name)$/.test(k) && x != null ? '(set by its creator, not shown)' : k === 'series' || k === 'route' && depth > 0 ? (Array.isArray(x) ? `[… ${x.length}]` : '…') : trim(x, depth + 1)
    return o
  }
  if (typeof v === 'string' && v.length > 90) return v.slice(0, 66) + '…' + v.slice(-12)
  return v
}
const pretty = (v, lines = 28) => { const t = JSON.stringify(trim(v), null, 2).split('\n'); return t.length > lines ? [...t.slice(0, lines), '  …'].join('\n') : t.join('\n') }
const path = (u) => { try { const x = new URL(u); return x.origin === location.origin ? x.pathname.replace(/^\/stocks(?=\/)/, '') + x.search : x.host + x.pathname + x.search } catch (_) { return u } }

function devBlock ({ code, calls = [], mcp }) {
  const box = h('div', { class: 'dm-dev' })
  if (code) box.append(h('pre', { class: 'dm-code' }, code))
  for (const c of calls) {
    box.append(h('div', { class: 'dm-call' }, h('span', { class: 'dm-m' }, c.method), h('code', {}, path(c.url)), h('span', { class: 'dm-st' + (c.status === 200 ? ' ok' : ' bad') }, String(c.status))))
    if (c.body) box.append(h('pre', { class: 'dm-json dm-req' }, pretty(c.body, 10)))
    if (c.json) box.append(h('pre', { class: 'dm-json' }, pretty(c.json)))
  }
  if (mcp) box.append(h('p', { class: 'dm-mcp' }, 'Same over MCP: ', h('code', {}, mcp)))
  return box
}

/** One card: who says it, its tone, and the three tellings. Only the current view's telling is shown (demo.css). */
function card ({ who, tone = '', plain, trader, dev, extra }) {
  const li = h('li', { class: `dm-card ${tone}`.trim() },
    h('span', { class: 'dm-who' }, who),
    h('div', { class: 'dm-body' },
      h('div', { class: 'v-plain' }, plain),
      h('div', { class: 'v-trader' }, trader ?? plain),
      h('div', { class: 'v-dev' }, dev ?? trader ?? plain),
      extra))
  return li
}
// The main terminal's own blocks (owner, 25.11: "as in the main terminal"), with its classes from style.css: fields with a
// dotted leader, a card head with the chain mark and the state, link buttons.
const kv = (rows) => h('div', { class: 'fields' }, rows.filter(Boolean).map(([k, v, cls]) => h('div', { class: 'field' }, h('span', { class: 'k' }, String(k).toLowerCase()), h('span', { class: 'dots-fill' }), h('span', { class: 'v' + (cls ? ' ' + cls : '') }, v))))
const cardHead = (title, address, state, tone) => h('div', { class: 'cardhead' },
  h('div', null, h('h2', null, title), h('div', { class: 'sub' }, h('span', { class: 'chainmark base' }, 'Base'), h('span', { class: 'dm-addr' }, address))),
  state ? h('span', { class: `state ${tone}` }, state) : null)
const ext = (href, text) => h('a', { class: 'btn link', href, target: '_blank', rel: 'noopener noreferrer nofollow' }, text, h('span', { class: 'i i-ext', 'aria-hidden': 'true' }))

// ── the steps ───────────────────────────────────────────────────────────────────────────────────────────────────────
let ctx = {}
const VERDICT = {
  listed: { tone: 'ok', badge: () => 'Original · Coinbase\'s list' },
  impostor: { tone: 'bad', badge: (v) => `Look-alike · copies ${v.imitates || ctx.ticker}` },
  not_listed: { tone: 'grey', badge: () => 'Not on the issuer\'s list' },
  wrong_stock: { tone: 'grey', badge: (v) => `Another stock (${v.listed_symbol || 'listed'})` },
}
const verdictOf = (v) => VERDICT[v.decision] || { tone: 'warn', badge: () => 'Could not check' }
const liq = (n) => (n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? '$' + Math.round(n / 1e3) + 'K' : '$' + Math.round(n))
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`

// ── the list of tokens found, short (owner, 17.12: 18 rows of the same fake filled a phone's screen) ──────────────
// At most SHORT_MAX rows show: the original first, then up to three fakes (distinct symbols before repeats of one), then
// one token that is neither. A button under them counts the rest by kind and shows the whole list in place. The card's
// own count stays the whole list's. Display only: the agent, the guard and the buy see every token as before.
// Self-contained on purpose: apps/demo-page.test.mjs runs this very function from this file's text.
// `rows`: the addresses of the rows the list holds, as drawn. A row is kept, hidden and counted by its own address: one
// with no verdict (or two verdicts for one row) cannot leave a row hidden and uncounted (outside review of #615).
function shortList (rows, given, max = 5) {
  const verdicts = rows.map((a) => given.find((v) => v && v.address === a) || { address: a })
  const kind = (v) => (v.allow || v.decision === 'listed' ? 'original' : v.decision === 'impostor' ? 'fake' : v.decision === 'not_listed' || v.decision === 'wrong_stock' ? 'unlisted' : 'unchecked')
  const of = (k) => verdicts.filter((v) => kind(v) === k)
  const seen = new Set(), distinct = [], repeats = []
  for (const v of of('fake')) { const sym = String(v.symbol || '').toUpperCase(); (seen.has(sym) ? repeats : distinct).push(v); seen.add(sym) }
  const shown = of('original').slice(0, max)
  shown.push(...[...distinct, ...repeats].slice(0, Math.max(0, Math.min(3, max - shown.length))))
  shown.push(...[...of('unlisted'), ...of('unchecked')].slice(0, Math.max(0, Math.min(1, max - shown.length))))
  const hidden = { original: 0, fake: 0, unlisted: 0, unchecked: 0 }
  for (const v of verdicts) if (!shown.includes(v)) hidden[kind(v)]++
  const total = verdicts.length - shown.length
  const words = [['original', 'original'], ['fake', 'look-alike', 'look-alikes'], ['unlisted', 'unlisted'], ['unchecked', 'not checked']].filter(([k]) => hidden[k]).map(([k, w, many]) => `${hidden[k]} ${hidden[k] > 1 && many ? many : w}`)
  return { shown: shown.map((v) => v.address), hidden, total, label: total > 0 ? `+${total} more: ${words.join(', ')}` : '' }
}
let listSeq = 0
// The button that shows the rest of a list and hides it again: a real button, aria-expanded, aria-controls the list.
function moreButton (list) {
  const btn = h('button', { type: 'button', class: 'dm-more', 'aria-expanded': 'false', 'aria-controls': list.id })
  let open = false, keep = new Set(), label = ''
  const paint = () => {
    for (const row of list.children) row.hidden = !open && !keep.has(row.dataset.address)
    btn.setAttribute('aria-expanded', String(open))
    btn.textContent = open ? 'Show fewer' : label
    btn.hidden = !label
  }
  btn.addEventListener('click', () => { open = !open; paint() })
  return { btn, set (shown, text) { keep = new Set(shown); label = text; paint() } }
}
/** A stranger's symbol, shown only when it reads like the ticker itself (CRCLc, TSLA.D, TSLAX); anything else is its
 * creator's word and stays hidden (outside review, 25.11: an offensive symbol came up for Tesla). */
const shownSymbol = (s, ticker) => (new RegExp(`^${String(ticker).replace(/[^A-Z0-9]/gi, '')}[A-Za-z.]{0,3}$`, 'i').test(String(s || '')) ? String(s) : '•••')
const draw = {
  search: (e) => {
    ctx.ticker = e.ticker
    return card({ who: 'Agent',
      plain: h('p', {}, `Got it: ${usd(e.usd)} of ${ctx.query} on Base. Searching every token named ${e.ticker}, as anyone would.`),
      trader: kv([['Looking for', `${ctx.query} · ${e.ticker}`], ['Amount', `${usd(e.usd)} USDC`], ['Chain', 'Base'], ['Search', 'GeckoTerminal, every pool'], ['Match', e.terms.join(' or ')]]),
      dev: devBlock({ code: `await searchFlow({ query: ${JSON.stringify(ctx.query)}, ticker: ${JSON.stringify(e.ticker)} })\n// 1. searchCandidates: GeckoTerminal pools on Base, tokens carrying ${e.terms.join(' or ')}` }) })
  },
  candidates: (e) => {
    const list = h('ul', { class: 'dm-cands', 'aria-label': 'Tokens found' }, e.candidates.map((c) => h('li', { class: 'dm-cand', 'data-address': c.address },
      h('span', { class: 'dm-c-sym' }, shownSymbol(c.symbol, e.ticker)), h('span', { class: 'dm-c-name' }, 'name set by its creator, not shown'), h('code', { class: 'dm-c-addr' }, short(c.address)),
      h('span', { class: 'dm-c-liq' }, liq(c.liquidityUsd)), h('span', { class: 'dm-c-badge' }, 'unchecked'))))
    ctx.list = list
    // Before the check, the most liquid five show; the verdicts pick the five to keep (see verdicts below).
    list.id = 'dm-cands-' + (++listSeq)
    ctx.more = moreButton(list)
    const more = e.candidates.length - 5
    ctx.more.set(e.candidates.slice(0, 5).map((c) => c.address), more > 0 ? `+${more} more, not checked yet` : '')
    // GeckoTerminal limits how often one address may ask, and a limited answer reaches this page as no answer at all.
    // That is said, and the agent goes on with the issuer-listed search (data-fallback: the browser canary reads it).
    if (e.unavailable) {
      const node = card({ who: 'Found', tone: 'warn',
        plain: h('p', {}, 'The market search (GeckoTerminal) did not answer this browser: it limits how often one address may ask. I go to Proof of Stock\'s issuer-listed search instead.'),
        trader: kv([['Search', 'GeckoTerminal did not answer', 'warn'], ['Likely', 'its limit per address'], ['Instead', 'the issuer-listed search']]),
        dev: devBlock({ calls: e.wire, code: '// searchCandidates() → null: the market search could not be read (not an empty market)\n// the pick is left to buyFlow, which asks /api/find' }) })
      node.dataset.fallback = 'market_search'
      return node
    }
    return card({ who: 'Found', tone: e.candidates.length ? '' : 'warn',
      plain: h('p', {}, e.candidates.length ? `${count(e.candidates.length, 'token', 'tokens')} on Base call themselves ${e.ticker}. Which one is real?` : `The search turned up no token called ${e.ticker} on Base.`),
      trader: h('p', {}, `${count(e.candidates.length, 'token', 'tokens')} carrying ${e.ticker}, most liquid first. Liquidity is no proof: look-alikes have pools too.`),
      dev: devBlock({ calls: e.wire }),
      extra: e.candidates.length ? [list, ctx.more.btn] : null })
  },
  verdicts: (e) => {
    const n = { listed: 0, impostor: 0, other: 0 }
    for (const v of e.verdicts) { if (v.decision === 'listed') n.listed++; else if (v.decision === 'impostor') n.impostor++; else n.other++ }
    const summary = h('p', { class: 'dm-sum', hidden: true }, h('span', { class: 'dm-pos' }, 'Checked by Proof of Stock'),
      `${count(n.impostor, 'look-alike', 'look-alikes')}, ${n.other} not on the issuer's list, ${count(n.listed, 'original', 'originals')}.`)
    const note = n.other ? h('p', { class: 'dm-note', hidden: true }, 'Not listed is not the same as a look-alike: another issuer\'s token (Dinari\'s, say) is not on Coinbase\'s list either. I just can\'t vouch for it, so I skip it.') : null
    const node = card({ who: 'Proof', tone: 'pos',
      plain: h('p', {}, `One call to Proof of Stock for all ${e.verdicts.length}: which one did the issuer put on Base?`),
      trader: kv([['Checked', `${e.verdicts.length} contracts, one call`], ['Against', 'Coinbase\'s own list of its tokenized stocks'], ['Look-alikes', String(n.impostor), n.impostor ? 'bad' : null], ['Not listed', String(n.other)], ['Original', String(n.listed), n.listed ? 'ok' : 'warn']]),
      dev: devBlock({ code: `// 2. one batch for every candidate\nawait guard.beforeBuyMany('base', candidates.map((c) => ({ tokenAddress: c.address, claimedSymbol: '${ctx.ticker}' })))\n// → ${JSON.stringify(e.verdicts.slice(0, 3).map((v) => ({ allow: v.allow, decision: v.decision })))}${e.verdicts.length > 3 ? ' …' : ''}`, calls: e.wire, mcp: `verify_stock_tokens({ chain: "base", addresses: [${e.verdicts.length} addresses] })` }),
      extra: [summary, note] })
    // The rows of the list above turn one by one, then the count shows.
    node.after = async () => {
      for (const v of e.verdicts) {
        const row = ctx.list && ctx.list.querySelector(`[data-address="${v.address}"]`)
        if (!row) continue
        const d = verdictOf(v)
        row.classList.add(d.tone); row.querySelector('.dm-c-badge').textContent = d.badge(v)
        if (v.allow) row.querySelector('.dm-c-name').textContent = v.name || ''
        // The row being judged is on screen: the list sits above this card and may have scrolled away. A row the short
        // list hides turns at once, unseen.
        if (row.hidden) continue
        row.scrollIntoView({ block: 'nearest', behavior: PACE ? 'smooth' : 'auto' })
        await sleep(PACE ? 320 : 0)
      }
      // Then the five to keep, in their order (the original first), and the rest counted by kind under them.
      if (ctx.list) {
        const rows = [...ctx.list.children], at = (a) => rows.find((r) => r.dataset.address === a)
        const pick = shortList(rows.map((r) => r.dataset.address), e.verdicts)
        for (const a of [...pick.shown].reverse()) { const r = at(a); if (r) ctx.list.prepend(r) }
        if (ctx.more) ctx.more.set(pick.shown, pick.label)
      }
      summary.hidden = false; if (note) note.hidden = false
      summary.scrollIntoView({ block: 'nearest', behavior: PACE ? 'smooth' : 'auto' })
    }
    return node
  },
  pick: (e) => card({ who: 'Original', tone: e.address ? 'ok' : 'warn',
    plain: e.address ? h('p', {}, e.how === 'pointer' ? 'The look-alikes all point to the original: ' : 'The original: ', h('code', {}, short(e.address)), `, the issuer's own ${e.ticker}, found by Proof of Stock. I buy only this one.`) : h('p', {}, e.how === 'market_search_unavailable' ? `With the market search out, I ask Proof of Stock's issuer-listed search for the issuer's own ${e.ticker}.` : `The search missed the issuer's own ${e.ticker}, so I ask Proof of Stock's issuer-listed search.`),
    trader: kv([['Buy', e.address || 'from the issuer-listed search', 'mono'], ['Why', e.how === 'search' ? 'the only one on the issuer\'s list' : e.how === 'pointer' ? 'named as the original in the look-alikes\' answers' : e.how === 'market_search_unavailable' ? 'the market search did not answer' : 'not among the search results']]),
    dev: devBlock({ code: `// 3. the pick: the listed one, else a look-alike's use_instead\n// 4. buyFlow({ request: 'buy $${ctx.usd} of ${e.ticker} on Base', handed: '${e.address ? short(e.address) : 'null'}' })` }) }),
  // agent-buy.mjs's own first steps: the pick is checked once more there; only a refusal is worth a card.
  request: (e) => { ctx.ask = e.ask; return null },
  handed: () => null,
  guard_handed: (e) => (e.decision.allow ? null : verdict(e, true)),
  guard_real: (e) => (e.decision.allow ? null : verdict(e, false)),
  find: (e) => card({ who: 'Agent',
    plain: h('p', {}, 'Proof of Stock\'s issuer-listed search names the original: ', h('code', {}, short(e.address)), '.'),
    trader: kv([['Issuer-listed', e.address, 'mono']]),
    dev: devBlock({ calls: e.wire, mcp: `find_stock_token({ chain: "base", query: "${ctx.ticker}" })` }) }),
  passport: (e) => {
    const p = e.passport, r = p.reference || {}, closed = e.session && e.session !== 'regular'
    ctx.symbol = e.symbol; ctx.name = p.issuer && p.issuer.token_name
    // One node per telling: a node has one parent, and the same head in two views would leave one of them without it.
    const head = () => cardHead(`${e.symbol}${ctx.name ? ' · ' + ctx.name : ''}`, e.address, 'Issuer-listed', 'ok')
    const listed = () => h('div', { class: 'plain ok' }, `This exact contract is on Coinbase's list${p.registry_age_s != null ? ` (read ${age(p.registry_age_s)} ago)` : ''}.`)
    return card({ who: 'Passport', tone: 'ok', boxed: true,
      plain: h('div', {}, head(), listed(), h('div', { class: 'plain' }, `Minted, nothing frozen. Issuer's price: ${usd(e.ref)}.`, closed ? ` US market closed (${e.session}): that is the last close.` : '')),
      trader: h('div', {}, head(), kv([['issuer', 'Coinbase'], ['issuer price', usd(e.ref)], ['price age', age(r.age_s), r.age_s > 3600 ? 'warn' : null], ['market', e.session || 'unknown', closed ? 'warn' : null], ['minted', p.issuer.minted ? 'yes' : 'no', 'ok'], ['paused', (p.issuer.paused || []).length ? p.issuer.paused.join(', ') : 'nothing', 'ok'], p.issuer.isin ? ['isin', p.issuer.isin] : null]), listed()),
      dev: devBlock({ calls: e.wire, mcp: `get_stock_passport({ chain: "base", address: "${short(e.address)}" })` }) })
  },
  // simulate_buy's answer (/api/simulate): the quote for this amount, from the source fit for the size, held to the
  // issuer's price. The page shows what Proof of Stock answered, and computes nothing of its own.
  quote: (e) => {
    const s = e.simulate || {}, q = s.quote || {}, pc = s.premium_check || {}, sb = s.sell_back || {}, mk = (s.context && s.context.market) || {}
    const ok = e.within === true, held = pc.within == null && e.premium != null
    ctx.quote = e
    const gap = e.premium == null ? 'no premium could be computed' : `${Math.abs(e.premium * 100).toFixed(2)}% ${e.premium >= 0 ? 'above' : 'below'} the issuer's price`
    return card({ who: 'Quote', tone: ok ? 'ok' : 'bad',
      plain: h('p', {}, `Proof of Stock's simulated buy, quoted from ${sourceName(e.source)}: ${e.tokens.toFixed(4)} ${e.symbol} for ${usd(e.usd)}, ${usd(e.price)} each, ${gap}. `,
        ok ? `Inside my ${(e.maxPremium * 100).toFixed(0)}% limit.` : 'Too far from the real price.',
        held ? ` Proof of Stock skips the limit now (${HELD[pc.within_refused] || pc.within_refused || 'no reason given'}), so I checked it myself.` : '', rulesLine(e.transfers)),
      trader: h('div', {}, e.premium != null ? gauge(e.premium, e.maxPremium) : null, kv([['Asked', 'Proof of Stock · simulate_buy'], ['Outcome', e.outcome, 'ok'], ['Quote source', sourceName(e.source)], e.fit != null ? ['Fit for the size', e.fit ? 'yes' : `no (${(q.unfit || []).join(', ') || 'not said'})`, e.fit ? 'ok' : 'warn'] : null,
        ['You get', `${e.tokens.toFixed(6)} ${e.symbol}`], ['Effective price', usd(e.price)], ['Issuer price', usd(e.ref)], ['Gap', e.premium == null ? 'none' : pct(e.premium), ok ? 'ok' : 'bad'],
        ['Limit', `±${(e.maxPremium * 100).toFixed(2)}%${pc.limit_source ? ` (${pc.limit_source === 'caller' ? 'the agent\'s' : 'the default'})` : ''}${held ? `; ${pc.within_refused || 'held'}: checked by the agent` : ''}`],
        q.min_received != null ? ['Minimum received', `${Number(q.min_received).toFixed(6)} ${e.symbol} (${(e.slippageBps / 100).toFixed(2)}% slippage)`] : null,
        sb.result === 'ok' && sb.usd_back != null ? ['Sell-back now', usd(sb.usd_back)] : sb.result ? ['Sell-back now', `${sb.result}${sb.reason ? ` (${sb.reason})` : ''}`, 'warn'] : null,
        q.gas && q.gas.usd != null ? ['Gas', `${q.gas.usd > 0 && q.gas.usd < 0.005 ? 'under $0.01' : usd(q.gas.usd)}${q.gas.basis === 'pool_swap_only' ? ' (the pool\'s swap only)' : ''}`] : null,
        q.age_s != null ? ['Quoted', `${age(q.age_s)} ago${q.cached ? ' (cached)' : ''}`] : null,
        mk.session ? ['Market', mk.session, mk.session === 'regular' ? null : 'warn'] : null,
        rulesRow(e.transfers)])),
      dev: devBlock({ calls: e.wire, mcp: `simulate_buy({ chain: "base", token: "${short(e.address)}", usd: ${e.usd}, max_premium: ${e.maxPremium}${ctx.dryWallet ? `, wallet: "${short(ctx.dryWallet)}"` : ''} })`,
        code: `// 5. simulate_buy: the answer must be for the checked contract, quoted, and within maxPremium of the reference\nverdict.address === '${short(e.address)}'  // the contract checked above\noutcome: '${e.outcome}', quote.source: '${e.source}', quote.fit: ${e.fit}\npremium_check.within: ${pc.within ?? 'null'}${pc.within == null ? ` (${pc.within_refused || 'none'}) → |${e.premium == null ? 'null' : e.premium.toFixed(5)}| ${ok ? '<=' : '>'} ${e.maxPremium}` : ''}` }) })
  },
  // simulate_buy answered, but no quote: a reason, never a made-up number.
  no_quote: (e) => card({ who: 'Quote', tone: 'warn',
    plain: h('p', {}, `Proof of Stock checked ${e.symbol} but could not quote ${usd(e.usd)} of it right now: ${why(e.reason || e.result)}. No price, no buy.`, rulesLine(e.transfers)),
    trader: kv([['Asked', 'Proof of Stock · simulate_buy'], ['Outcome', e.outcome || 'unknown', 'warn'], ['Quote', e.result || 'unknown', 'warn'], ['Reason', e.reason || 'not given', 'warn'], rulesRow(e.transfers)]),
    dev: devBlock({ calls: e.wire, mcp: `simulate_buy({ chain: "base", token: "${short(e.address)}", usd: ${e.usd} })` }) }),
  // The dry run: simulate_buy ran this very swap from a wallet in a simulated block (eth_simulateV1, nothing signed).
  // would_succeed, would_revert or unknown with a reason, each said as it is.
  dry_run: (e) => {
    ctx.dry = e
    const sim = e.simulation || {}, tone = e.result === 'would_succeed' ? 'ok' : e.result === 'would_revert' ? 'bad' : 'warn'
    const who = e.example ? `an example address (${short(e.wallet)}, from Proof of Stock's docs; nobody's wallet)` : `your wallet ${short(e.wallet)}`
    // What the wallet lacked and the simulation put in place (simulate.schema.json: simulated_with), in words.
    const lacked = (sim.simulated_with || []).map((k) => SUPPLIED[k] || k)
    const supplied = lacked.length ? `The simulation added ${list(lacked)}, which the address lacks.` : ''
    const said = e.result === 'would_succeed' ? 'it goes through: the USDC leaves, at least the minimum arrives.'
      : e.result === 'would_revert' ? `it reverts (${(sim.revert && sim.revert.kind) || e.reason || 'reason not given'}). I stop here.`
        : `unknown: ${why(e.reason)}. Not a pass.`
    const blk = sim.simulated_block && sim.simulated_block.number != null ? sim.simulated_block.number : sim.head_block
    const pol = sim.issuer_policy
    return card({ who: 'Dry run', tone,
      plain: h('p', {}, `Proof of Stock runs this exact swap in a simulated block, from ${who}. Result: ${said} `, supplied, ' Nothing signed.'),
      trader: kv([['Result', e.result, tone], e.reason ? ['Reason', e.reason, 'warn'] : null, ['Wallet', e.example ? `${short(e.wallet)}: example from the docs` : `${short(e.wallet)}: yours`],
        !Array.isArray(sim.simulated_with) ? null : ['Supplied by the simulation', lacked.length ? lacked.join(', ') : 'nothing: as the address stands'],
        pol ? ['Issuer rules for this wallet', `receive ${pol.receive == null ? 'unknown' : pol.receive ? 'allowed' : 'refused'}, send ${pol.send == null ? 'unknown' : pol.send ? 'allowed' : 'refused'}`, pol.receive === false || pol.send === false ? 'bad' : null] : null,
        rulesRow(e.transfers), blk != null ? ['Block', String(blk)] : null, ['Signed', 'no: eth_call and eth_simulateV1 only']]),
      dev: devBlock({ code: `// the same answer, its simulation part (POST /api/simulate with a wallet; a wallet never goes in a URL)\n${pretty(sim, 22)}` }) })
  },
  // The last step (owner, 25.11: "the agent buys by itself, the button goes to the main terminal"). A live agent signs the
  // swap with its own wallet; this one has none, so the swap is SIMULATED and says so in every view. It never claims a
  // trade that did not happen. The way to buy for real is the swap button in the main terminal's passport.
  link: (e) => {
    const q = ctx.quote || {}, sq = (q.simulate && q.simulate.quote) || {}
    const recv = q.tokens ? `${q.tokens.toFixed(6)} ${e.symbol}` : e.symbol
    const dry = e.dryRun === 'would_succeed' ? 'Proof of Stock\'s dry run says it would go through.' : e.dryRun ? `Proof of Stock's dry run could not tell (${(ctx.dry && ctx.dry.reason) || 'unknown'}).` : ''
    return card({ who: 'Swap', tone: 'sim',
      plain: h('p', {}, `Swap simulated: ${usd(q.usd || ctx.usd)} USDC → ${recv}. A live agent signs it with its own wallet, within your limits: at most ${usd(e.maxPrice)} per ${e.symbol}.`),
      trader: kv([['Status', 'simulated: nothing sent', 'warn'], ['Would pay', `${usd(q.usd || ctx.usd)} USDC`], ['Would receive', recv], sq.min_received != null ? ['Minimum received', `${Number(sq.min_received).toFixed(6)} ${e.symbol} (${(q.slippageBps / 100).toFixed(2)}% slippage)`] : null, ['Quote source', sourceName(q.source)], e.dryRun ? ['Dry run', e.dryRun, e.dryRun === 'would_succeed' ? 'ok' : 'warn'] : null, ['Button', 'Aerodrome · Base'], ['Price cap', `${usd(e.maxPrice)} per ${e.symbol}: the issuer's ${usd(e.ref)} + ${(e.maxPremium * 100).toFixed(0)}%`], ['Signed by', 'a live agent\'s own wallet; nobody here']]),
      dev: devBlock({ code: `// A live agent (Coinbase AgentKit, say) runs the same checks, then swaps with its own wallet:\n//   import { guardAction } from '@proofofstock/guard/agentkit'\n//   1. check_stock_token_before_buy({ chain: 'base', tokenAddress: '${short(e.address)}' }) → ALLOW\n//   2. simulate_buy({ chain: 'base', token: '${short(e.address)}', usd: ${q.usd || ctx.usd}, wallet }) → ${q.outcome || 'quoted'}${e.dryRun ? `, ${e.dryRun}` : ''}\n//   3. its own swap of ${usd(q.usd || ctx.usd)} USDC → ${e.symbol}, capped at ${usd(e.maxPrice)}\n// This page has no wallet: the swap is simulated, nothing is signed or sent.` }),
      extra: [h('p', { class: 'dm-sim' }, h('b', {}, 'Simulation. '), 'No wallet, no key, no money moved. To buy yourself, use the swap button in its passport.'),
        h('div', { class: 'actions' }, h('a', { class: 'btn link dm-buy', href: `./?base=${encodeURIComponent(e.symbol)}` }, `${e.symbol} in the terminal`, h('span', { class: 'i i-arrow', 'aria-hidden': 'true' })),
          ext(`https://www.geckoterminal.com/base/tokens/${e.address}`, 'chart & pools on GeckoTerminal'), ext(`https://basescan.org/token/${e.address}`, 'contract on basescan.org'))] })
  },
  built: (e) => card({ who: 'Unsigned', tone: 'done',
    plain: h('p', {}, `For developers: the unsigned transaction for your wallet ${short(e.from)}, via KyberSwap's router. Nothing moves until you approve ${usd(ctx.ask.usd)} USDC and sign the swap yourself.`),
    trader: kv([['Network', `Base, chain id ${e.tx.chainId}: your wallet must be on Base`, 'warn'], ['1 · Approve', `exactly ${usd(ctx.ask.usd)} USDC to the KyberSwap router, not unlimited`], ['2 · Swap', `to router ${short(KYBER_ROUTER)}, value 0`], ['Slippage', "at most 0.50%, on KyberSwap's own route"], ['Signed', 'no']]),
    dev: devBlock({ calls: e.wire, code: `// 1. approve (USDC ${short(USDC_BASE)})\n${JSON.stringify(e.approve, null, 2)}\n// 2. swap\n${JSON.stringify({ ...e.tx, data: e.tx.data.slice(0, 74) + '…' }, null, 2)}` }),
    extra: copyButton(JSON.stringify({ approve: e.approve, swap: e.tx }, null, 2)) }),
  stop: (e) => card({ who: e.code === 0 ? 'Agent' : e.code === 4 ? 'Unverified' : 'Stopped', tone: e.code === 0 ? 'done' : e.code === 1 ? 'bad' : 'warn',
    plain: h('p', {}, e.why),
    trader: kv([['Outcome', e.outcome], ['Why', e.why]]),
    dev: devBlock({ calls: e.wire, code: `// buyFlow → { code: ${e.code}, outcome: '${e.outcome}' }` }) }),
}

function verdict (e, handed) {
  const d = e.decision, v = d.verify || {}, imp = v.impostor || {}
  const tone = d.allow ? 'ok' : d.decision === 'unknown' ? 'warn' : 'bad'
  const plain = d.allow
    ? `That is the real one: the issuer's own ${v.symbol || (ctx.ask ? ctx.ask.ticker : ctx.ticker)} contract, on ${(v.registries_checked || [])[0]?.startsWith('coinbase') ? 'Coinbase\'s' : 'the issuer\'s'} official list.`
    : d.decision === 'impostor'
      ? `Stop. That is a look-alike. It copies the name ${imp.imitates_symbol || (ctx.ask ? ctx.ask.ticker : ctx.ticker)}, but the issuer never made it. I won't buy it.`
      : d.decision === 'unknown' ? 'I could not check it, so I will not buy it.' : `It is not on the issuer's list, so I can't vouch for it. I won't buy it.`
  const next = handed && !d.allow && d.use_instead ? ` The issuer's real one is ${short(d.use_instead)}. Checking that instead.` : ''
  return card({ who: 'Guard', tone,
    plain: h('p', {}, plain + next),
    trader: kv([['Verdict', `${d.allow ? 'ALLOW' : 'REFUSE'} · ${d.decision}`, tone], ['Contract', e.address, 'mono'], !d.allow && /^[a-z][a-z0-9_]{1,40}$/.test(String(d.reason_code || '')) ? ['Reason', d.reason_code] : null, imp.imitates_symbol ? ['Imitates', imp.imitates_symbol] : null, d.use_instead ? ['Issuer-listed', d.use_instead, 'mono'] : null, (v.registries_checked || []).length ? ['Registry', v.registries_checked.join(', ')] : null, v.registry_age_s != null ? ['List read', `${age(v.registry_age_s)} ago`] : null]),
    dev: devBlock({ code: `await guard.beforeBuy({ chain: 'base', tokenAddress: '${short(e.address)}', claimedSymbol: '${(ctx.ask ? ctx.ask.ticker : ctx.ticker)}' })\n// → ${JSON.stringify({ allow: d.allow, decision: d.decision, ...(d.use_instead ? { use_instead: d.use_instead } : {}) })}`, calls: e.wire, mcp: `verify_stock_tokens({ chain: "base", addresses: ["${short(e.address)}"] })` }) })
}

// ── simulate_buy's words ────────────────────────────────────────────────────────────────────────────────────────────
const SOURCES = { aerodrome: 'Aerodrome, its own pools', kyberswap: 'KyberSwap, across venues' }
const sourceName = (s) => SOURCES[s] || 'a source not named'
/** Why simulate_buy left premium_check.within null (simulate.schema.json: within_refused), in words. */
const HELD = { reference_held: 'the issuer\'s price is held, not live', reference_age_unknown: 'the issuer\'s price is of unknown age', no_premium: 'there is no premium' }
const SUPPLIED = { stable_balance: 'the USDC', stable_allowance: 'the USDC approval to the router', native_balance: 'the gas money' }
/** A reason code in words, for the plain view; the code itself shows in the trader's. Unknown codes are shown as codes. */
const WHY = {
  build_unverified: 'the aggregator built its swap through an entry point Proof of Stock does not decode, so it was not run',
  build_mismatch: 'the swap the aggregator built did not match what was asked, so it was not run',
  build_failed: 'the aggregator could not build the swap',
  rpc_unavailable: 'the node did not answer', block_unavailable: 'the node gave no block to run it at',
  timed_out: 'it ran out of time', aggregator_busy: 'the quote source is busy', no_quote: 'there was no quote to run',
  no_fit_quote: 'no quote was fit for this size', no_route: 'no route trades it', debit_unverified: 'the simulated block could not confirm what left and arrived',
  transfer_mismatch: 'what left and arrived differs from what was asked', deadline_passed: "the swap's deadline had passed",
  revert_unattributed: 'it reverted, but the cause could not be named', estimate_disagrees: 'the gas estimate disagreed with the call',
  venue_not_allowed_by_issuer: "the issuer's rules refuse the venue", wallet_not_allowed_by_issuer: "the issuer's rules refuse the wallet",
  not_returned: 'no dry run came back', wallet_mismatch: 'the dry run that came back was for another wallet',
  revert_with_success: 'it said both that the swap goes through and that it reverts', unexpected_result: 'it gave a result the agent does not know',
}
const why = (code) => (code ? WHY[code] || `reason ${code}` : 'no reason given')
const list = (xs) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`
/** The token's own transfer rules (B20, on Base), as simulate_buy read them: a row for the trader, a line when they bite. */
const rulesRow = (t) => (t && t.state ? ['Transfer rules', `${t.state}${t.reason ? ` (${t.reason})` : ''}`, t.state === 'open' ? 'ok' : 'warn'] : null)
const rulesLine = (t) => (t && t.state && t.state !== 'open' ? ` The token's own transfer rules are ${t.state}${t.reason ? ` (${t.reason})` : ''}.` : '')

/** Where the quote sits between −limit and +limit. */
function gauge (premium, limit) {
  const span = limit * 2, x = Math.max(0, Math.min(1, (premium + limit) / span))
  const g = h('div', { class: 'dm-gauge' + (Math.abs(premium) <= limit ? '' : ' out'), role: 'img', 'aria-label': `gap ${pct(premium)}, limit ±${(limit * 100).toFixed(1)}%` },
    h('span', { class: 'dm-g-zero' }), h('span', { class: 'dm-g-mark' }), h('span', { class: 'dm-g-l' }, `−${(limit * 100).toFixed(0)}%`), h('span', { class: 'dm-g-r' }, `+${(limit * 100).toFixed(0)}%`))
  g.style.setProperty('--x', String(x))
  return g
}

function copyButton (text) {
  const b = h('button', { type: 'button', class: 'dm-copy' }, 'Copy the unsigned transactions')
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied' } catch (_) { b.textContent = 'Select it in the Developer view' }
    setTimeout(() => { b.textContent = 'Copy the unsigned transactions' }, 1800)
  })
  return b
}

// ── the run ─────────────────────────────────────────────────────────────────────────────────────────────────────────
async function show (node) {
  log.append(node)
  node.scrollIntoView({ block: 'nearest', behavior: PACE ? 'smooth' : 'auto' })
}
async function typing () {
  if (!PACE) return
  const t = h('li', { class: 'dm-card dm-typing','aria-hidden': 'true' }, h('span', { class: 'dm-who' }, 'Agent'), h('div', { class: 'dm-body' }, h('span', { class: 'dm-dots' }, h('i'), h('i'), h('i'))))
  log.append(t); await sleep(PACE); t.remove()
}

let busy = false
async function go () {
  if (busy) return
  // A click that came before the guard's files arrived runs once they have; if they never do, the agent says it stopped.
  busy = true
  try { await ready } catch (_) {
    busy = false
    log.replaceChildren(draw.stop({ code: 3, outcome: 'unavailable', why: 'The agent\'s own files did not load, so it does nothing. Reload the page.', wire: [] }))
    return
  }
  busy = false
  // The request in the reader's words, split the way the example splits it (owner, 25.11: "Tesla 7000$" is $7,000 of Tesla).
  const said = String($('dm-q').value || '').trim().slice(0, 80), intent = parseIntent(said)
  const query = cleanQuery(intent.query), chip = chosenChip(query)
  // The wallet is read in the Developer view only (owner, 25.11): elsewhere it is hidden, and a value typed earlier is ignored.
  if (intent.usd != null) $('dm-usd').value = String(intent.usd)
  // An empty Amount is the default $20; anything else must be an amount, or nothing runs (outside QA, 05.12: -10, 0
  // and "abc" each quietly became $20).
  if (!$('dm-usd').value.trim()) $('dm-usd').value = '20'
  const usdIn = amountOf($('dm-usd').value), from = document.body.dataset.view === 'dev' ? $('dm-from').value.trim() || null : null
  if (usdIn == null) { amountError(true); return }
  if (!said) { $('dm-q').focus(); return }
  busy = true; run.disabled = true; live.hidden = false
  log.replaceChildren(); wire = []; ctx = { query, usd: usdIn, dryWallet: from || EXAMPLE_WALLET }
  await show(h('li', { class: 'dm-card you' }, h('span', { class: 'dm-who' }, 'You'), h('div', { class: 'dm-body' }, h('p', {}, said))))
  const queue = []
  let wake = null
  // The calls a step made are the ones recorded since the step before it, taken as the flow reports it (drawing lags).
  const onStep = (e) => { queue.push({ e: { ...e, wire: takeWire() } }); if (wake) wake() }
  let done = false
  const flow = searchFlow({ query: said, ticker: chip ? chip.dataset.ticker : null, usd: ctx.usd, from, dryRunWallet: EXAMPLE_WALLET, endpoint: ENDPOINT, fetchImpl: recordingFetch, print: () => {}, onStep })
    .catch(() => onStep({ step: 'stop', code: 3, outcome: 'unavailable', why: 'Something could not be read, so I do not buy.' }))
    .finally(() => { done = true; if (wake) wake() })
  // Draw as the steps arrive, at a reading pace; a step with nothing to show costs no time.
  for (;;) {
    if (!queue.length) { if (done) break; await new Promise((r) => { wake = r }); wake = null; continue }
    const { e } = queue.shift()
    const node = draw[e.step] ? draw[e.step](e) : null
    if (!node) continue
    await typing()
    await show(node)
    if (node.after) await node.after()
  }
  await flow
  await show(h('li', { class: 'dm-card end' }, h('span', { class: 'dm-who' }, ''), h('div', { class: 'dm-body' }, h('p', {}, h('span', { class: 'i i-check', 'aria-hidden': 'true' }), 'Nothing signed, no key used. Live data, ' + new Date().toISOString().slice(11, 16) + ' UTC.'))))
  busy = false; run.disabled = false; live.hidden = true; run.firstChild.textContent = 'Search again'
}

// ── the stocks to pick ──────────────────────────────────────────────────────────────────────────────────────────────
const chips = [...document.querySelectorAll('.dm-chip')]
const cleanQuery = (s) => String(s || '').replace(/[^\p{L}\p{N} .&-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40)
const chosenChip = (q) => chips.find((c) => c.dataset.query.toLowerCase() === q.toLowerCase()) || null
const mark = () => { const c = chosenChip(cleanQuery(amountless($('dm-q').value))); for (const x of chips) x.setAttribute('aria-pressed', String(x === c)) }
for (const c of chips) c.addEventListener('click', () => { $('dm-q').value = c.dataset.query; mark(); go() })
$('dm-q').addEventListener('input', mark)
// Quick amounts (owner, 26.11): "<stock> <amount>$" in the field, the way a reader types it; parseIntent reads it back.
// An amount already there is replaced; with no stock in the field, a random one of the buttons.
const amountless = (s) => String(s || '').split(/\s+/).filter((w) => w && !/^\$?[\d.,]+k?\$?$/i.test(w) && !/^usdc?$/i.test(w)).join(' ')
for (const a of document.querySelectorAll('.dm-amt[data-usd]')) {
  a.addEventListener('click', () => {
    let q = amountless($('dm-q').value)
    if (!cleanQuery(q)) q = chips[Math.floor(Math.random() * chips.length)].dataset.query
    $('dm-q').value = `${q} ${a.dataset.usd}$`
    $('dm-usd').value = a.dataset.usd
    mark()
    run.focus()
  })
}
$('dm-clear').addEventListener('click', () => { $('dm-q').value = ''; $('dm-usd').value = '20'; amountError(false); mark(); $('dm-q').focus() })

// The Amount field and the amount in the request are one value (outside QA, 05.12): a quick amount wrote "Tesla 100$"
// into the request, and a later 2000 typed in Amount was overruled by it at Search. So a change in Amount rewrites the
// amount in the request (or takes it out, while Amount holds no amount), and the two never disagree.
/** The amount as typed: dollars from 1 to 1,000,000, at most 2 decimals, commas and a $ allowed; null otherwise. */
function amountOf (s) {
  const t = String(s ?? '').replace(/[\s,$]/g, '')
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null
  const n = Number(t)
  return n >= 1 && n <= 1_000_000 ? n : null
}
function amountError (on) {
  const err = $('dm-usd-err')
  err.hidden = !on
  $('dm-usd').setAttribute('aria-invalid', String(on))
  if (on) { $('dm-usd').closest('details').open = true; $('dm-usd').focus() }
}
$('dm-usd').addEventListener('input', () => {
  amountError(false)
  const stock = amountless($('dm-q').value), n = amountOf($('dm-usd').value)
  if (cleanQuery(stock)) $('dm-q').value = n == null ? stock : `${stock} ${n}$`
  mark()
})

$('dm-noscript').hidden = true
form.addEventListener('submit', (ev) => { ev.preventDefault(); go() })
