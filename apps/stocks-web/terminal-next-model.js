// @ts-check
// apps/stocks-web/terminal-next-model.js: what the new terminal says about one answer of check_before_buy. Pure: the
// answer in, words and figures out; terminal-next.js draws them, always as text. The words for the rules come with the
// page from the server's own tables (evm/core/stocks/unchecked-detail.mjs RULE_WORDS, FACT_REASONS): never a second copy here.
//
// ⚠ NOTHING THE ANSWER DID NOT SAY. Every figure is a field of the answer; one that is missing is said to be missing, and
//   no verdict, price or link is worked out from anything else.
// ⚠ "NOT REAL" ONLY FOR A LOOK-ALIKE THE ANSWER NAMES (rule not_lookalike false, reason impostor, with the address of the
//   token it copies). A token on another issuer's list, on no list, or not read is each called what it is, never a fake.
// ⚠ A LISTING THE CHAIN CONTRADICTS IS NOT "ON NO LIST", and an address that starts like the issuer's is said to: both are
//   denials of the answer, and are told as such.
// ⚠ THE RIGHT VERDICT IS THE ANSWER'S decision. The reason under it is read from the failed rules' own reasons and from
//   unchecked_detail, by what each needs, never from how many there are. No test buy runs here, so none is spoken of.

/** @typedef {{ rule: string, ok: boolean|null, value?: any, limit?: any, reason?: string, evidence?: any, enforced?: boolean }} Rule */
/** @typedef {{ rule: string, reason: string, clears: string }} Unchecked */
/** @typedef {{ source: string, quoted_at: string, valid_for_s: number, tokens_out: number, effective_price_usd: number, min_received: number|null }} Quote */
/** @typedef {{ session?: string, reference_frozen_since?: string|null, note?: string }} Market */
/**
 * @typedef {object} Answer  the fields of a check_before_buy answer read here
 * @property {'allow'|'deny'|'unknown'} decision
 * @property {string} code
 * @property {string} action
 * @property {string} chain
 * @property {string} token
 * @property {number} usd
 * @property {string|null} symbol
 * @property {string|null} issuer
 * @property {Rule[]} rules
 * @property {string[]} failed
 * @property {Unchecked[]} [unchecked_detail]
 * @property {string|null} [human_question]
 * @property {Quote|null} quote
 * @property {Market|null} market
 * @property {string} generated_at
 * @property {string|null} [valid_until]
 * @property {any[]} [next]
 */
/** @typedef {{ ruleWords: Record<string, string>, factWords: Record<string, string>, chains: Record<string, { label: string, issuer: string, token: string, explorer: string, explorerName: string }>, usdMin: number, usdMax: number }} Words */
/** @typedef {'good'|'wait'|'bad'|'plain'} Tone */
/** @typedef {{ kind: 'real'|'imitates'|'other_issuer'|'contradicted'|'not_listed'|'unread', tone: Tone, title: string, text: string, symbol: string|null, copies?: string, realAddress?: string }} Identity  copies: the listed token's symbol, "" when only the issuer's naming is copied */
/** @typedef {{ tone: Tone, title: string, text: string, said?: string[] }} Verdict  said: the unread rules its text already names */

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
/** @param {Answer} a @param {string} name */
export const ruleOf = (a, name) => a.rules.find((r) => r.rule === name) ?? null
/** @param {unknown} x @returns {x is number} */
const num = (x) => typeof x === 'number' && Number.isFinite(x)
/**
 * A table's own row, or undefined: a key that came from an address bar or an answer never finds what every object has
 * ("constructor"). @template T @param {Readonly<Record<string, T>>} table @param {unknown} key @returns {T|undefined}
 */
export const own = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined)

/** @param {number} x */
export const usd = (x) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: x >= 100 ? 2 : 4 })
/** The amount as a person writes it: $100, $1,000, $12.50. @param {number} x */
export const amount = (x) => '$' + x.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(x) ? 0 : 2, maximumFractionDigits: 2 })
/** @param {number} x */
export const big = (x) => '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(x)
/** A gap as a signed percent; one that rounds to nothing carries no sign. @param {number} x */
export const pct = (x) => { const p = Math.abs(x * 100).toFixed(2); return p === '0.00' ? '0.00%' : (x > 0 ? '+' : '\u2212') + p + '%' }
/** @param {number} x */
export const tokens = (x) => x.toLocaleString('en-US', { maximumFractionDigits: x >= 1000 ? 2 : x >= 1 ? 4 : 6 })
/** @param {string} a */
export const short = (a) => a.slice(0, 6) + '\u2026' + a.slice(-4)
/** "14:31:05 UTC" of a moment; "24 Dec, 21:00 UTC" when it is not today's. @param {number} ms @param {number} nowMs */
export function clock (ms, nowMs) {
  const d = new Date(ms).toISOString(), same = d.slice(0, 10) === new Date(nowMs).toISOString().slice(0, 10)
  return same ? d.slice(11, 19) + ' UTC' : new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) + ', ' + d.slice(11, 16) + ' UTC'
}
/**
 * A row of the largest gaps: whether the issuer's price it is measured against is too old (the server's own
 * `reference_held`), and that price's time in words.
 * @param {{ reference_held?: unknown, reference_updated_at?: unknown }} r @param {string} issuer @param {number} nowMs
 */
export function gapWhen (r, issuer, nowMs) {
  const at = Date.parse(String(r.reference_updated_at)), old = r.reference_held === true
  const price = Number.isFinite(at) ? `${issuer}'s price of ${clock(at, nowMs)}` : `${issuer}'s price, time not given`
  return { old, when: price + (old ? ', too old to rely on' : '') }
}
/** "26 Dec 2026" of an ISO time, in UTC. @param {string} iso */
export const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
/** @param {readonly string[]} xs @param {string} [word] */
export const listed = (xs, word = 'and') => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${word} ${xs[xs.length - 1]}`)
/** @param {string} s */
const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1)

const SESSION = Object.freeze({ regular: 'open', pre: 'pre-market', post: 'after hours', closed: 'closed' })
/** The US market in one or two words, or null when the answer does not know it. @param {Market|null} m */
export const sessionWord = (m) => own(SESSION, m?.session) ?? null
const SESSION_LEAD = Object.freeze({ closed: 'The US market is closed', pre: 'The US market is not open yet', post: 'The US market has closed for the day', regular: 'The US market is open' })
/** The same as the start of a sentence. @param {Market|null} m */
const sessionLead = (m) => own(SESSION_LEAD, m?.session) ?? null
/** The chain's name and its own issuer's, for the sentences. @param {string} chain @param {Words} w */
const namesOf = (chain, w) => ({ on: own(w.chains, chain)?.label ?? chain, issuer: own(w.chains, chain)?.issuer ?? 'the issuer' })

/** "Coinbase's or Dinari's" of the lists the answer says it read. @param {unknown} xs */
function listsRead (xs) {
  const names = (Array.isArray(xs) ? xs : []).filter((x) => typeof x === 'string' && /^[a-z]{2,20}$/.test(x)).map((x) => upper(x) + "'s")
  return names.length ? listed(names, 'or') : null
}

/** What the chain says against a listing, by the held listing's own reason. @type {Readonly<Record<string, string>>} */
const CONTRADICTED = Object.freeze({
  factory_conflict: "An issuer's list names this address, but the blockchain does not show that issuer creating it",
  issuer_prefix_mismatch: "{issuer}'s list names this address, but it does not start the way {issuer}'s tokens on {chain} do",
  sources_disagree: "{issuer}'s list names this address, but the blockchain does not show {issuer} creating it",
})
/** @param {string} s @param {{ on: string, issuer: string }} n */
const named = (s, n) => s.replaceAll('{issuer}', n.issuer).replaceAll('{chain}', n.on)

/**
 * What both answers that name a token (check_before_buy and verify) say of whose it is, in one shape.
 * @typedef {object} Facts
 * @property {string} chain
 * @property {boolean|null} listed        on the chain's own issuer's list: null while that is not settled
 * @property {string|null} symbol
 * @property {any} impostor               the look-alike's evidence, only where the answer calls it one
 * @property {boolean} likeIssuer         the address starts like the issuer's own, and is not on its list
 * @property {string|null|undefined} otherIssuer  whose list it is on instead; null when that is not known
 * @property {string|null} contradicted   why the chain contradicts the listing
 * @property {string|null} waits          why a listing is not confirmed yet
 * @property {unknown} lists              the issuers whose lists were read
 * @property {boolean} denied             the answer says not to buy
 */
/** @param {Facts} f @param {Words} w @param {string|null|undefined} company the company's name as the issuer's list gives it @returns {Identity} */
function identity (f, w, company) {
  const n = namesOf(f.chain, w), { on, issuer } = n, imp = f.impostor
  if (imp) {
    const copies = typeof imp.imitates_symbol === 'string' ? imp.imitates_symbol : ''
    const real = copies && typeof imp.listed_address === 'string' && ADDRESS.test(imp.listed_address) ? imp.listed_address : undefined
    return { kind: 'imitates', tone: 'bad', symbol: null, copies, ...(real ? { realAddress: real } : {}), title: copies ? `This is not the real ${copies}` : 'This token is a look-alike', text: ['Look-alike', copies ? null : `it copies ${issuer}'s naming`, on, f.denied ? "don't buy it" : null].filter(Boolean).join(' \u00b7 ') }
  }
  if (f.listed === true) return { kind: 'real', tone: 'good', symbol: f.symbol, title: `This is the real ${f.symbol ?? 'token'}`, text: [`On ${issuer}'s official list`, company, on].filter(Boolean).join(' \u00b7 ') }
  if (f.otherIssuer !== undefined) {
    const by = f.otherIssuer
    return { kind: 'other_issuer', tone: 'plain', symbol: f.symbol, title: by ? `This is ${by}'s ${f.symbol ?? 'token'}, not ${issuer}'s` : `Another issuer's token, not ${issuer}'s`, text: [by ? `On ${by}'s official list` : 'On an issuer\'s list', company, on].filter(Boolean).join(' \u00b7 ') }
  }
  if (f.contradicted) return { kind: 'contradicted', tone: 'bad', symbol: null, title: 'The blockchain contradicts this listing', text: named(own(CONTRADICTED, f.contradicted) ?? "An issuer's list names this address, but the blockchain does not back it", n) + '.' }
  if (f.listed === false && f.likeIssuer) return { kind: 'not_listed', tone: 'bad', symbol: null, title: `This is not ${issuer}'s token`, text: `Its address starts like ${issuer}'s, but the contract is not on ${issuer}'s list for ${on}. The start of an address proves nothing.` }
  if (f.listed === false) {
    const lists = listsRead(f.lists)
    return { kind: 'not_listed', tone: 'wait', symbol: null, title: 'This token is on no issuer list we read', text: `${lists ? `Not on ${lists} list for ${on}.` : `Not on an issuer list for ${on}.`} That alone does not make it a fake.` }
  }
  if (f.waits) return { kind: 'unread', tone: 'wait', symbol: null, title: "This listing isn't confirmed yet", text: f.waits === 'newly_listed' || f.waits === 'listing_burst' ? 'An issuer listed this address only recently, and a new listing waits before it is called real.' : "An issuer's list names this address, but we could not confirm it on the blockchain yet." }
  return { kind: 'unread', tone: 'wait', symbol: f.symbol, title: 'We can\'t tell whose token this is right now', text: `The issuer lists for ${on} could not be read reliably. Ask again in a minute.` }
}

/**
 * Whose token it is, by an answer of check_before_buy.
 * @param {Answer} a @param {Words} w @param {{ name?: string|null }} [known]
 * @returns {Identity}
 */
export function identityOf (a, w, known = {}) {
  const l = ruleOf(a, 'issuer_listed'), n = ruleOf(a, 'not_lookalike'), other = l?.reason === 'other_issuer', held = l?.evidence?.held_reason
  return identity({
    chain: a.chain, symbol: a.symbol, lists: l?.evidence?.checked_issuers, denied: a.decision === 'deny',
    listed: l?.ok === true && n?.ok === true ? true : l?.ok === false && l.reason === 'not_listed' ? false : null,
    impostor: l?.ok === false && n?.ok === false && n.reason === 'impostor' ? n.evidence?.impostor ?? null : null,
    likeIssuer: n?.ok === false && n.reason === 'issuer_like_address',
    otherIssuer: other ? (a.issuer && a.issuer !== 'another issuer' ? a.issuer : null) : undefined,
    contradicted: l?.ok === false && l.reason === 'listing_contradicted' ? String(held) : null,
    waits: l?.reason === 'listing_not_backed_yet' ? String(held) : null,
  }, w, known.name)
}

/**
 * The same by an answer of /verify, for when the check for an amount was refused: the first verdict and nothing about a
 * price. Its own code says how far a listed answer goes; anything it does not settle is "can't tell".
 * @param {{ status: number, body: any }} r @param {{ chain: string }} at @param {Words} w
 * @returns {Identity|null}  null: no answer
 */
export function identityOfVerify (r, at, w) {
  const v = r.body
  if (!v || typeof v !== 'object') return null
  const issuer = own(w.chains, at.chain)?.issuer ?? '', mine = typeof v.issuer === 'string' && v.issuer.toLowerCase() === issuer.toLowerCase()
  if (r.status !== 200) {
    if (typeof v.reason !== 'string') return null
    const against = Object.hasOwn(CONTRADICTED, v.reason)
    return identity({ chain: at.chain, listed: null, symbol: null, impostor: null, likeIssuer: false, otherIssuer: undefined, contradicted: against ? v.reason : null, waits: !against && v.reason !== 'registry_unavailable' ? v.reason : null, lists: null, denied: false }, w, null)
  }
  const settled = v.coverage_verdict === 'definite'
  return identity({
    chain: at.chain, symbol: v.symbol ?? null, lists: v.checked_issuers, denied: false,
    listed: v.listed === true && mine && (v.code === 'issuer_listed' || v.code === 'issuer_listed_off_hours') ? true : v.listed === false && settled ? false : null,
    impostor: v.listed === false && settled ? v.impostor ?? null : null, likeIssuer: Boolean(v.issuer_like_address),
    otherIssuer: v.listed === true && !mine && settled ? (typeof v.issuer === 'string' && /^[a-z]{2,20}$/.test(v.issuer) ? upper(v.issuer) : null) : undefined, contradicted: null, waits: null,
  }, w, v.name)
}

/** The failures that are about the amount asked, not the token as it stands. */
const BY_AMOUNT = Object.freeze(['max_price_impact over_limit', 'simulated_buy no_route', 'simulated_buy no_fit_quote', 'simulated_buy sell_back_low'])
/**
 * A failed rule in a person's words, by its own reason first, then by the rule. `{issuer}` is the chain's own issuer.
 * @type {Readonly<Record<string, string>>}
 */
const FAILED = Object.freeze({
  'simulated_buy no_route': 'No exchange we ask has a way to buy this amount',
  'simulated_buy no_fit_quote': 'No exchange gave a fit quote for this amount',
  'simulated_buy sell_back_low': 'Selling it back at once would return too little',
  'simulated_buy venue_not_allowed_by_issuer': "{issuer}'s rules for the token refuse the exchange this buy goes through",
  'simulated_buy wallet_not_allowed_by_issuer': "{issuer}'s rules for the token refuse this wallet",
  'simulated_buy not_minted': '{issuer} lists this token, but none have been made yet',
  'simulated_buy paused': 'The token is paused',
  'simulated_buy issuer_paused': '{issuer} has paused the token',
  'max_premium over_limit': "The price is too far from {issuer}'s",
  'max_premium reference_frozen_gap_too_large': "The price is too far from {issuer}'s, even for a price that stands still",
  'max_price_impact over_limit': 'This amount would move the price too far',
  'min_liquidity no_pool': 'The token has no pool',
  'min_liquidity under_limit': 'The pool is too shallow',
  'transfers_allow_buyer transfers_paused': 'Transfers of the token are paused',
  'transfers_allow_buyer wallet_not_allowed_by_issuer': "{issuer}'s rules for the token refuse this wallet",
  'issuer_listed listing_contradicted': 'The blockchain contradicts the listing',
  'issuer_listed not_listed': 'It is on no issuer list we read',
  'not_lookalike impostor': 'It copies a listed token',
  'not_lookalike issuer_like_address': "Its address starts like {issuer}'s, and it is not on {issuer}'s list",
  max_reference_age: "{issuer}'s price is too old",
  trading_not_halted: 'Trading in the share is halted',
  multiplier_not_pending: 'A change of the share multiplier is coming',
  pool_not_drained_24h: 'A pool of this token was drained in the last 24 hours',
})
/** @param {Rule} r @param {{ on: string, issuer: string }} n @param {Words} w */
function failedWords (r, n, w) {
  // A reason with no words here is told by the rule and by the reason as the answer names it: never as something else.
  const said = own(FAILED, `${r.rule} ${r.reason}`) ?? own(FAILED, r.rule)
  if (!said) return `${upper(ruleText(r.rule, w, n.issuer))}: no (${String(r.reason ?? 'failed').replaceAll('_', ' ')})`
  const base = named(said, n)
  if ((r.rule === 'max_premium' || r.rule === 'max_price_impact') && num(r.value) && num(r.limit)) return `${base}: ${pct(r.value)}, the limit is ${(r.limit * 100).toFixed(r.limit * 100 % 1 ? 1 : 0)}%`
  if (r.rule === 'min_liquidity' && num(r.value) && num(r.limit)) return `${base}: ${big(r.value)}, the limit is ${big(r.limit)}`
  return base
}

/** The rules that hold the price against the issuer's: with one of them open the price is not confirmed. */
const PRICE_RULES = Object.freeze(['max_premium', 'max_reference_age'])
/** Whether an open rule leaves the price itself open: one of those, or a buy with no quote, which has no price at all. @param {Unchecked} x @param {Answer} a */
const priceOpen = (x, a) => PRICE_RULES.includes(x.rule) || (x.rule === 'simulated_buy' && !a.quote)
/** Reasons another try may not clear, though the answer leaves them to time: a pool nobody follows, a route with no middle price. */
const MAY_STAY = Object.freeze(['pool_not_tracked', 'no_mid_at_quote'])
/** Facts about the pool itself: drained or gone, or a fall not confirmed yet. They are said before everything else. */
const POOL_FACTS = Object.freeze(['pool_down', 'pool_fall_pending'])
/** Whether the issuer's price is its last one, by the answer's own rules: held, standing still, or too old. @param {Answer} a */
const heldPrice = (a) => PRICE_RULES.some((x) => /^reference_(held|frozen)/.test(String(ruleOf(a, x)?.reason))) || ruleOf(a, 'max_reference_age')?.ok === false
/** When the issuer's price was last updated, or null where the answer does not say. @param {Answer} a @param {number} nowMs */
function priceTime (a, nowMs) { const t = Date.parse(String(ruleOf(a, 'max_reference_age')?.evidence?.updated_at)); return Number.isFinite(t) ? clock(t, nowMs) : null }
/**
 * Outside the open session: that it is, and from when the issuer's price is, the same on every chain. "" while the market
 * is open or not known. A held price is told by the sentence that says so, not here.
 * @param {Answer} a @param {string} issuer @param {number} nowMs
 */
function closedWords (a, issuer, nowMs) {
  const lead = a.market?.session === 'regular' ? null : sessionLead(a.market), at = priceTime(a, nowMs)
  if (!lead) return ''
  if (heldPrice(a) || !num(ruleOf(a, 'max_premium')?.evidence?.reference_usd)) return lead
  return `${lead}; ${issuer}'s price is ${at ? `from ${at}` : 'given without its time'}`
}
/** A rule left unread, in the server's words. @param {string} rule @param {Words} w @param {string} issuer */
export const ruleText = (rule, w, issuer) => (own(w.ruleWords, rule) ?? 'one of its rules').replaceAll('{issuer}', issuer)
/** A reason that is a fact already read, in the server's words, or null. @param {Unchecked} x @param {Answer} a @param {Words} w */
function factText (x, a, w) {
  const said = own(w.factWords, x.reason), t = Date.parse(String(ruleOf(a, 'max_reference_age')?.evidence?.updated_at))
  return said ? upper(named(said, namesOf(a.chain, w)).replace('{last}', Number.isFinite(t) ? ` (${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC)` : '')) : null
}

/**
 * Whether to buy for this amount: the answer's decision, with its reason. Null for a look-alike, whose first verdict is the
 * whole answer. An allow, and a price that fits, hold only while the answer does: `over` once its time has run out.
 * @param {Answer} a @param {Words} w @param {Identity} id @param {number} nowMs @param {boolean} [over]
 * @returns {Verdict|null}
 */
export function priceOf (a, w, id, nowMs, over = false) {
  const v = judged(a, w, id, nowMs, over), closed = closedWords(a, namesOf(a.chain, w).issuer, nowMs)
  // A deny has its reason, another issuer's token no price here, and a verdict that has named the market's hours says them once.
  return !v || !closed || a.decision === 'deny' || id.kind === 'other_issuer' || v.text.includes(closed) ? v : { ...v, text: `${v.text.replace(/\.$/, '')}. ${closed}` }
}
/** @param {Answer} a @param {Words} w @param {Identity} id @param {number} nowMs @param {boolean} over @returns {Verdict|null} */
function judged (a, w, id, nowMs, over) {
  const n = namesOf(a.chain, w), { on, issuer } = n
  if (id.kind === 'imitates') return null
  if (a.decision === 'allow' && over) return { tone: 'wait', title: 'The checks passed, a moment ago', text: `For ${amount(a.usd)}. The quote has run out: check again before you buy` }
  if (a.decision === 'allow') return { tone: 'good', title: 'The checks passed', text: `For ${amount(a.usd)}, under our default limits` }
  if (a.decision === 'deny') {
    const bad = a.rules.filter((r) => a.failed.includes(r.rule))
    return { tone: 'bad', title: bad.some((r) => BY_AMOUNT.includes(`${r.rule} ${r.reason}`)) ? `Don't buy for ${amount(a.usd)}` : "Don't buy it now", text: bad.map((r) => failedWords(r, n, w)).join('. ') }
  }
  if (id.kind === 'other_issuer') return { tone: 'wait', title: "Its price can't be checked here", text: `Here we read only ${issuer}'s list, price and rules on ${on}` }
  const d = a.unchecked_detail ?? []
  // The words' own explanation in brackets is left to the full question (the agent's view): the card is read at a glance.
  /** @param {readonly Unchecked[]} xs @param {string} [word] */
  const rules = (xs, word = 'and') => listed(xs.map((x) => ruleText(x.rule, w, issuer).replace(/ \([^)]*\)/g, '')), word)
  /** @param {readonly Unchecked[]} xs */
  const said = (xs) => xs.map((x) => x.rule)
  const at = priceTime(a, nowMs), PRICE = "Price can't be confirmed now"
  /** @param {readonly Unchecked[]} xs @param {string} title @returns {Verdict} */
  const told = (xs, title) => ({ tone: 'wait', said: said(xs), title, text: [...new Set(xs.map((x) => factText(x, a, w)))].join('. ') })
  /** @param {readonly Unchecked[]} xs @param {string} title @returns {Verdict} */
  const open = (xs, title) => ({ tone: 'wait', said: said(xs), title, text: `Not confirmed${xs.some((x) => MAY_STAY.includes(x.reason)) ? '' : ' this time'}: ${rules(xs)}` })
  // A pool drained, gone or falling comes first, under a heading no milder than it, and the price's sentence after it.
  // Else the price comes first. What is open besides stays in the rows below. A fact already read is told as one, in the
  // server's words, before anything of its kind that could not be read.
  const BUY = "The buy can't be confirmed now", pool = d.filter((x) => POOL_FACTS.includes(x.reason) && factText(x, a, w))
  if (pool.length) {
    const first = told(pool, BUY), rest = d.filter((x) => !pool.includes(x))
    const next = rest.some((x) => priceOpen(x, a)) ? judged({ ...a, unchecked_detail: rest }, w, id, nowMs, over) : null
    return next ? { ...first, said: [...said(pool), ...(next.said ?? [])], text: `${first.text}. ${next.text}` } : first
  }
  const held = d.filter((x) => x.reason === 'reference_held'), facts = d.filter((x) => x.reason !== 'reference_held' && factText(x, a, w))
  const pricedFacts = facts.filter((x) => priceOpen(x, a))
  if (pricedFacts.length) return told(pricedFacts, PRICE)
  if (held.length) {
    const lead = a.market?.session === 'regular' ? null : sessionLead(a.market)
    return { tone: 'wait', said: said(held), title: PRICE, text: (lead ? `${lead}, ${issuer}'s price is its last quote${at ? ` (${at})` : ''}` : `${issuer}'s last price${at ? ` (${at})` : ''} is too old to rely on`) + (at ? '' : '. Its time is not given') }
  }
  const time = d.filter((x) => x.clears === 'retry' || x.clears === 'market_open' || x.clears === 'other_rule'), pricedTime = time.filter((x) => priceOpen(x, a))
  if (pricedTime.length) return open(pricedTime, PRICE)
  if (facts.length) return told(facts, BUY)
  if (time.length) return open(time, 'Not everything could be checked')
  const human = d.filter((x) => x.clears === 'human_only'), wallet = d.filter((x) => x.clears === 'wallet_address')
  if (human.length) return { tone: 'wait', said: said(human), title: !over && ruleOf(a, 'max_premium')?.ok === true ? 'The price fits, the rest is your call' : 'The rest is your call', text: `${issuer}'s list does not say ${rules(human, 'or')}` }
  if (wallet.length) return { tone: 'wait', said: said(wallet), title: 'The rest depends on your wallet', text: `Not checked without its address: ${rules(wallet)}` }
  return { tone: 'wait', title: "This can't be confirmed now", text: 'The answer does not say why. Ask again in a minute.' }
}

/** What clears a rule left unread, for a person. @type {Readonly<Record<string, string>>} */
export const CLEARS_WORDS = Object.freeze({
  human_only: 'Waiting does not change this: only you can decide',
  market_open: 'Can be read again when the US market opens, at the latest',
  retry: 'Ask again in a minute',
  wallet_address: 'Needs the buying wallet\'s public address: an agent can send it',
  other_issuer: 'Not read here: another issuer\'s token',
  other_rule: 'Not reached: the check stopped at another rule first',
})
/** The unread rules the verdict's text did not name, as rows: what, and what clears it. @param {Answer} a @param {Words} w @param {Verdict|null} [v] */
export function unreadRows (a, w, v = null) {
  const { issuer } = namesOf(a.chain, w)
  return (a.unchecked_detail ?? []).filter((x) => !v?.said?.includes(x.rule)).map((x) => ({ what: factText(x, a, w) ?? upper(ruleText(x.rule, w, issuer)), clears: MAY_STAY.includes(x.reason) ? 'Asking again may not change this' : own(CLEARS_WORDS, x.clears) ?? 'Ask again in a minute' }))
}

/**
 * What the amount gets, and where its price stands on the scale. The gap is the answer's own (max_premium's value), never
 * worked out here; the scale ends at that rule's limit.
 * @param {Answer} a @param {Words} w
 */
export function quoteOf (a, w) {
  const q = a.quote, r = ruleOf(a, 'max_premium'), ref = r?.evidence?.reference_usd, { issuer } = namesOf(a.chain, w)
  // Held against a price that is only the issuer's last one, the gap says so.
  const held = heldPrice(a), theirs = `${issuer}'s ${held ? 'last ' : ''}price`
  const gap = q && num(r?.value) ? r.value : null, limit = num(r?.limit) && r.limit > 0 ? r.limit : null
  return {
    out: q && num(q.tokens_out) ? q.tokens_out : null,
    price: q && num(q.effective_price_usd) ? q.effective_price_usd : null,
    least: q && num(q.min_received) ? q.min_received : null,
    source: q ? q.source : null,
    reference: num(ref) ? ref : null,
    held,
    gap,
    limit,
    /** 0 to 100 along the scale, the issuer's price at 50; held inside the ends. */
    at: gap != null && limit != null ? Math.max(2, Math.min(98, 50 + (gap / limit) * 50)) : null,
    words: !q ? 'No quote for this amount now' : gap == null ? `${issuer}'s price was not read, so there is nothing to compare with` : pct(gap) === '0.00%' ? `The same as ${theirs}, pool fee included` : `${pct(gap)}, you pay ${gap < 0 ? 'less' : 'more'} than ${theirs}, pool fee included`,
  }
}

const TRANSFERS = Object.freeze({ open: ['open', 'good'], not_paused: ['not paused', 'good'], restricted: ['restricted', 'bad'], paused: ['paused', 'bad'] })
export const MULTIPLIER_UNKNOWN = 'Multiplier unknown: the issuer gave no figure for this token.'
/**
 * Coinbase's and Robinhood's lists carry a multiplier for each token: a null from them is said, so that unknown never
 * looks like "nothing special". Read from the answer's own multiplier rule.
 * @param {Answer} a
 */
export function multiplierUnknown (a) {
  const e = /** @type {any} */ (ruleOf(a, 'multiplier_not_pending'))?.evidence
  return Boolean(e) && 'multiplier' in e && e.multiplier == null && ['coinbase', 'robinhood'].includes(String(a.issuer).toLowerCase())
}
/** The share's ticker behind a token's symbol, as the server's /token pages name it: Coinbase adds c. @param {string|null|undefined} symbol @param {string} issuer */
export function tickerOf (symbol, issuer) {
  const sym = String(symbol || ''), s = (issuer === 'Coinbase' ? sym.replace(/c$/, '') : sym).toUpperCase()
  return /^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(s) ? s : null
}
/** The suffix each issuer puts after the share's ticker (apps/stocks-token-page.mjs SUFFIX, and xStocks' x). */
const SUFFIX = /** @type {Record<string, RegExp>} */ ({ coinbase: /c$/i, ondo: /on$/i, dinari: /\.dw$/i, xstocks: /x$/i })
/**
 * Which row Enter opens for the words typed, or -1: the one listed issuer's token with exactly that symbol, unless the
 * words are a ticker two issuers' tokens share (TSLA lists both, though one issuer's symbol is TSLA itself). A
 * look-alike never opens this way and is not an issuer.
 * @param {string} text @param {{ symbol: string|null, by: string, tone: string }[]} rows
 */
export function opensOn (text, rows) {
  const t = text.toLowerCase(), listed = rows.filter((x) => x.tone !== 'bad' && x.symbol)
  const exact = listed.filter((x) => String(x.symbol).toLowerCase() === t)
  const share = (/** @type {{ symbol: string|null, by: string }} */ x) => { const s = String(x.symbol).toLowerCase(), end = SUFFIX[x.by.toLowerCase()]; return end ? s.replace(end, '') : s }
  if (exact.length !== 1 || new Set(listed.filter((x) => share(x) === t).map((x) => x.by)).size > 1) return -1
  return rows.indexOf(exact[0])
}
/** The short facts beside the amount; a value the answer does not have is said as "not read". @param {Answer} a @returns {{ k: string, v: string, tone: Tone }[]} */
export function factsOf (a) {
  const s = sessionWord(a.market), l = ruleOf(a, 'min_liquidity')?.value, t = ruleOf(a, 'transfers_allow_buyer'), q = a.quote
  const tr = own(/** @type {Record<string, [string, Tone]>} */ (/** @type {unknown} */ (TRANSFERS)), t?.value)
  return [
    { k: 'US market', v: s ?? 'not known', tone: s === 'open' ? 'good' : 'wait' },
    { k: 'Liquidity', v: num(l) ? big(l) : 'not read', tone: num(l) ? 'plain' : 'wait' },
    { k: 'Transfers', v: tr ? tr[0] : 'not read', tone: tr ? tr[1] : 'wait' },
    { k: 'Least you get', v: q && num(q.min_received) ? tokens(q.min_received) : 'no quote', tone: q ? 'plain' : 'wait' },
  ]
}

/** What an agent does with the answer, by its `action`. @param {Answer} a @param {boolean} [over] the answer's time has run out */
export function agentLine (a, over = false) {
  if (over && a.action === 'buy_ok') return `This answer for ${amount(a.usd)} has run out. The agent asks again before it buys`
  const wait = (a.next ?? []).find((x) => x && x.action === 'ask_again_later' && num(x.after_s))?.after_s
  if (a.action === 'buy_ok') return `The agent may buy for ${amount(a.usd)}, until the time in valid_until`
  if (a.action === 'ask_human') return 'The agent does not buy. It asks its human'
  if (a.action === 'ask_again_later') return `The agent does not buy now. It asks again${wait ? ` in ${wait < 5400 ? `${Math.max(1, Math.round(wait / 60))} min` : `${Math.round(wait / 3600)} h`}` : ' later'}`
  return a.decision === 'deny' ? 'The agent does not buy: a rule failed' : 'The agent does not buy'
}
/** The answer's fields an agent acts on, in its own names and values: nothing renamed. The whole answer is behind Copy JSON. @param {Answer} a */
export function keyFields (a) {
  const q = a.quote
  return Object.fromEntries(Object.entries({
    decision: a.decision, code: a.code, action: a.action, symbol: a.symbol, usd: a.usd, failed: a.failed, unchecked_detail: a.unchecked_detail, human_question: a.human_question,
    use_instead: /** @type {any} */ (a).use_instead,
    quote: q ? { source: q.source, tokens_out: q.tokens_out, effective_price_usd: q.effective_price_usd, min_received: q.min_received, valid_for_s: q.valid_for_s } : null,
    valid_until: a.valid_until,
  }).filter(([, v]) => v !== undefined && v !== null))
}
/** The same call for an agent: MCP, no key. @param {{ chain: string, token: string, usd: number }} x */
export const requestOf = (x) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_before_buy', arguments: { chain: x.chain, token: x.token, usd: x.usd } } })
/** @param {{ chain: string, token: string, usd: number }} x @param {string} origin */
export const curlOf = (x, origin) => `curl -s ${origin}/mcp \\\n  -H 'content-type: application/json' \\\n  -H 'accept: application/json, text/event-stream' \\\n  -d '${JSON.stringify(requestOf(x))}'`

/**
 * The amount typed: dollars, at most two decimals, inside the API's own bounds. A comma or a space groups thousands.
 * One anywhere else may be meant for cents, or be left over from an amount half deleted, and is never guessed at
 * ("12,50" is not $1,250, "1,6" is not $16).
 * @param {string} text @param {Words} w
 * @returns {{ usd: number } | { error: string }}
 */
export function parseAmount (text, w) {
  const s = text.trim().replace(/^\$\s*/, '')
  if (/[\s,]/.test(s) && !/^\d{1,3}([\s,]\d{3})+(\.\d*)?$/.test(s)) return { error: 'A comma goes only between thousands, like 1,600. Cents take a dot, like 12.50' }
  const t = s.replace(/[\s,]/g, '')
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return { error: 'Type an amount in dollars, like 250 or 12.50' }
  const n = Number(t)
  return n >= w.usdMin && n <= w.usdMax ? { usd: n } : { error: `From ${amount(w.usdMin)} to ${amount(w.usdMax)}: this amount was not asked` }
}

/** Where two addresses part: the length of their common start. @param {string} a @param {string} b */
export function sameStart (a, b) { let i = 0; while (i < a.length && a[i].toLowerCase() === b[i]?.toLowerCase()) i++; return i }

/**
 * The largest-gaps list in its two groups: against a current issuer price, then against an older one. Inside each the
 * order is the number the reader sees, the size of the gap whatever its sign.
 * @template {{ premium: number, reference_held?: boolean }} R
 * @param {R[]} rows
 * @returns {{ current: R[], older: R[] }}
 */
export function gapGroups (rows) {
  const by = (/** @type {boolean} */ old) => rows.filter((r) => (r.reference_held === true) === old).sort((a, b) => Math.abs(b.premium) - Math.abs(a.premium))
  return { current: by(false), older: by(true) }
}
