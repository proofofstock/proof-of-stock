// @ts-check
// scripts/stocks/lookalike-rules.mjs: is a token on BNB Chain or Solana a look-alike of a stock token there? Pure.
//
// A look-alike uses the ticker or the name of a tokenized stock and is not on the issuer's own list. That is all the word
// says: nothing here knows, or claims, why somebody made it.
//
// ⚠ THE NAME RULES ARE THE ONES OF BASE AND ROBINHOOD CHAIN (evm/core/stocks/impostor.mjs resemblance), not a second set.
//   They are asked twice per token, since these issuers write a ticker and a name of their own into each token:
//   - against the token as the issuer writes it ("NVDAx", "NVIDIA xStock");
//   - against the stock behind it ("NVDA", "NVIDIA"), as Robinhood Chain's list gives it.
//   The strong kinds make a look-alike, and a borrowed ticker alone is counted and not kept, as there. One thing is not as
//   there: a token that says only an ordinary word that is a listed company's name ("Apple"/APPLE, "Target"/TARGET) is
//   `registry_name` by the shared rules. Here it is kept under a weaker kind of its own, `company_word` (WORD_COMPANIES).
// ⚠ TWO KINDS ARE DECIDED HERE because the shared module writes them for its own two issuers: `registry_symbol` (it knows
//   Coinbase's ending, `c`; here the list itself says where the ticker ends) and `issuer_name_suffix` (it knows "Robinhood
//   Token"; here " xStock" and " (Ondo Tokenized)").
// ⚠ WHAT DOES NOT CARRY OVER: the address signals. The start `0xb2` + zeros is Coinbase's on Base, and the head and tail of
//   an address were measured on neither of these chains.
// ⚠ AN ADDRESS IS COMPARED AS ITS CHAIN WRITES IT. Hex in any case is one address; two base58 spellings that differ in case
//   are two. The shared module lowers what it is given, so a listed address is taken out here, before it is asked.
// ⚠ NOT ACCUSED ON A LIST NOBODY READ. Other issuers have stock tokens on these chains and this service reads no list of
//   theirs there. A token that carries such an issuer's naming may be genuine: it is set aside and counted. So a copy of
//   one of those is not found.
// ⚠ AND STILL A GENUINE TOKEN CAN BE TAKEN FOR A COPY: an issuer nobody here knows of, or a bridge, whose token carries the
//   share's plain name and no mark. Superstate's do (PUBLISHED_ELSEWHERE). So a match is a question for a person, and the
//   collector writes every one down as unreviewed.

import { resemblance, companyName, registryCompany, shownAscii, BACKING_MIN, STRONG_RESEMBLANCE_KINDS } from '../../evm/core/stocks/impostor.mjs'
import { normalizeUntrusted } from '../../evm/core/stocks/untrusted-text.mjs'
import { EVM_ADDRESS } from '../../evm/core/stocks/address.mjs'
import { decodeKey } from '../../evm/core/stocks/base58.mjs'
import { UNREAD_ISSUERS } from '../../evm/core/stocks/issuers.mjs'

/** @typedef {'bsc' | 'solana'} Chain */
/** @typedef {{ issuer: string, address: string, symbol: string | null, name: string | null, underlying_symbol?: string | null, [k: string]: unknown }} ListRecord */
/** A stock behind a listed token, in the shape the shared rules read. @typedef {{ issuer: string, address: string, symbol: string, name: string }} RuleRecord */
/** @typedef {{ kind: string, ticker: string, listed_symbol: string, listed_address: string, issuer: string }} Match */
/** @typedef {'listed' | 'case_changed' | 'other_issuer' | 'wrapped' | 'borrowed_ticker'} Aside */
/** @typedef {{ match: Match } | { aside: Aside } | null} Judged */
/**
 * What a chain's lists come to, made once a run.
 * @typedef {object} Book
 * @property {Chain} chain
 * @property {ReadonlySet<string>} listed    every address on a list now, every one that ever was, and PUBLISHED_ELSEWHERE
 * @property {ReadonlySet<string>} caseless  the same without their letter case, on Solana alone
 * @property {readonly RuleRecord[]} own     the tokens as their issuers write them
 * @property {readonly RuleRecord[]} stocks  the stocks behind them
 * @property {ReadonlyMap<string, RuleRecord>} bySymbol   an issuer's exact symbol -> the listed token
 * @property {ReadonlyMap<string, { stock: RuleRecord, own: RuleRecord }>} byAddress
 */

/** @type {readonly Chain[]} */
export const CHAINS = Object.freeze(/** @type {Chain[]} */ (['bsc', 'solana']))

/** How each issuer read here writes a token: the ending of its symbol and of its name. */
const NAMING = Object.freeze({
  xstocks: Object.freeze({ symbol: 'x', name: /\s*\bxstocks?\s*$/i }),
  ondo: Object.freeze({ symbol: 'on', name: /\s*\(\s*ondo tokenized\s*\)\s*$/i }),
})
/** @param {string} issuer */
const namingOf = (issuer) => (Object.hasOwn(NAMING, issuer) ? NAMING[/** @type {keyof typeof NAMING} */ (issuer)] : null)

/** The names by which issuers whose lists are read on neither chain mark their tokens. */
const ELSEWHERE = /\bbackpack\b|\bb-?stocks?\b|\bpre-?stocks?\b|\bbacked\b|\bdinari\b|\bdshares?\b|\bsuperstate\b|\bopening bell\b|\bremora\b|\br-?stocks?\b/i
/** The ending such an issuer puts on a ticker: Remora's TSLAr. It closed in February 2026; its tokens are still there. */
const ELSEWHERE_ENDING = Object.freeze({ bsc: '', solana: 'r' })
/**
 * Genuine shares whose issuer writes no mark into them, only the company's name and its bare ticker, so nothing but the
 * address tells them from a copy. Superstate (Opening Bell), each from its own page superstate.com/assets/<ticker>, read on
 * 27.12 and held against the token's own symbol and name on the chain. It lists none on BNB Chain.
 * @type {Readonly<Record<Chain, readonly string[]>>}
 */
export const PUBLISHED_ELSEWHERE = Object.freeze({
  bsc: Object.freeze(/** @type {string[]} */ ([])),
  solana: Object.freeze([
    '2HehXG149TXuVptQhbiWAWDjbbuCsXSAtLTB5wc2aajK', // GLXY
    '7GzQgf6DPo6ZANjnbhe9tNCpkGTv3zqHbsDx74jyQf9', // FWDI
    '3DBudkWQNbXGAjzEAtpjMKorb76sjozcHCzc8ZtkHDAQ', // EXOD
  ]),
})
/** The same for an issuer read on one of the chains and not on the other (evm/core/stocks/issuers.mjs UNREAD_ISSUERS). */
const UNREAD_MARK = Object.freeze({ ondo: /\bondo\b/i, xstocks: /\bxstocks?\b/i })
/** A token that says it stands for another one, moved over a bridge or wrapped. Its word alone: nothing here proves it. */
const WRAPPED = /\bwrapped\b|\bbridged\b|\bwormhole\b|\bportal\b|\blayerzero\b|\baxelar\b|\bceler\b|\ballbridge\b|\bdebridge\b|\bmultichain\b/i

/**
 * Tickers of these lists that are ordinary words, names or coins, beside COMMON_WORD_TICKERS (impostor.mjs): that list was
 * read against the issuers of Base and Robinhood Chain, and xStocks' is many times longer. Read by a person from the
 * issuers' lists on 27.12, as scripts/stocks/ticker-words.mjs asks for. Kept here: there a new word would close cases.
 */
export const MORE_WORD_TICKERS = Object.freeze(new Set([
  'ares', 'big5', 'brain', 'cart', 'casy', 'coke', 'cold', 'cube', 'dino', 'docs', 'docu', 'dram', 'exod', 'fang', 'five', 'flex', 'form', 'foxa',
  'gild', 'glen', 'hive', 'inch', 'jazz', 'keel', 'keys', 'kyiv', 'line', 'lope', 'morn', 'musa', 'nong', 'otis', 'oust', 'pave', 'pega', 'pico',
  'post', 'prim', 'race', 'ryan', 'saro', 'shoe', 'sino', 'site', 'sols', 'solv', 'spry', 'stag', 'stan', 'strc', 'strk', 'task', 'tech', 'tonx',
  'trex', 'velo', 'vici', 'vida', 'virt', 'weir', 'well', 'wrld', 'xiao', 'year', 'zion']))

/**
 * Company names of these lists that are one ordinary word each ("Target", "Block", "Shell"). A token that says only that
 * word, in its name and its symbol, may be a copy or may mean the word: it is kept as `company_word`, the weakest kind. With
 * the share's own ticker beside it ("Target"/TGT) it is a claim as before. Read by a person from the issuers' lists on
 * 27.12. A made-up name (Nvidia) or a brand that is no ordinary word (Tesla, Uber) is not here: that is a claim by itself.
 */
export const WORD_COMPANIES = Object.freeze(new Set([
  'acuity', 'admiral', 'affirm', 'alphabet', 'amber', 'api', 'apple', 'arm', 'ball', 'bill', 'block', 'booking', 'bullish', 'carnival', 'caterpillar',
  'chewy', 'circle', 'coherent', 'continental', 'crane', 'crown', 'diploma', 'dow', 'elastic', 'ensign', 'equitable', 'everest', 'flex', 'fox',
  'freedom', 'gap', 'gold', 'grab', 'harmonic', 'informa', 'leonardo', 'lineage', 'lucid', 'man', 'match', 'merlin', 'meta', 'monster', 'morningstar',
  'news', 'next', 'nova', 'open', 'opera', 'oracle', 'orange', 'ouster', 'penumbra', 'people', 'pool', 'popular', 'post', 'progressive', 'sage',
  'shell', 'snap', 'snowflake', 'southern', 'strategy', 'strive', 'tapestry', 'target', 'toast', 'ton', 'tron', 'vanguard', 'viking', 'visa', 'waters',
  'whirlpool', 'workhorse']))

/**
 * An address of the chain in its own form, or null. Not normAddress: that answers for a chain that is switched on, and this
 * job serves no chain.
 * @param {Chain} chain
 * @param {unknown} s
 * @returns {string | null}
 */
export function addressOn (chain, s) {
  if (typeof s !== 'string') return null
  if (chain === 'solana') return decodeKey(s) ? s : null
  const a = s.toLowerCase()
  return EVM_ADDRESS.test(a) ? a : null
}

/**
 * The stock behind a listed token: the issuer's symbol and name without its own endings. Null for a token of no one stock
 * (a fund of the issuer's own, a dollar token): its list names no ticker behind it.
 * @param {ListRecord} r
 * @returns {{ ticker: string, company: string } | null}
 */
export function stockOf (r) {
  const naming = namingOf(r.issuer), symbol = r.symbol || ''
  if (!naming || !r.underlying_symbol || r.underlying_symbol === '-' || !symbol.endsWith(naming.symbol)) return null
  const ticker = symbol.slice(0, -naming.symbol.length)
  return ticker ? { ticker, company: (r.name || '').replace(naming.name, '').trim() } : null
}

/**
 * @param {Chain} chain
 * @param {readonly ListRecord[]} records   every list of the chain, whole
 * @param {Iterable<string>} [listedBefore] addresses a list named on an earlier day: the issuer's own, though gone from it
 * @returns {Book}
 */
export function bookOf (chain, records, listedBefore = []) {
  const listed = new Set([...listedBefore, ...records.map((r) => r.address), ...PUBLISHED_ELSEWHERE[chain]])
  /** @type {RuleRecord[]} */
  const own = []
  /** @type {RuleRecord[]} */
  const stocks = []
  /** @type {Map<string, RuleRecord>} */
  const bySymbol = new Map()
  /** @type {Map<string, { stock: RuleRecord, own: RuleRecord }>} */
  const byAddress = new Map()
  for (const r of records) {
    if (!r.symbol) continue
    const mine = { issuer: r.issuer, address: r.address, symbol: r.symbol, name: r.name || '' }, s = stockOf(r)
    own.push(mine)
    const stock = s ? { issuer: r.issuer, address: r.address, symbol: s.ticker, name: s.company } : mine
    if (s) stocks.push(stock)
    byAddress.set(r.address, { stock, own: mine })
    // A one or two letter ticker with its ending ("Fon", "Vx") is a word like any other, so it needs its name too.
    if (s && s.ticker.length >= BACKING_MIN.ticker && !bySymbol.has(r.symbol)) bySymbol.set(r.symbol, mine)
  }
  return { chain, listed, caseless: new Set(chain === 'solana' ? [...listed].map((a) => a.toLowerCase()) : []), own, stocks, bySymbol, byAddress }
}

/** The kind of a token that says only an ordinary word that is a company's name. Beside the kinds of impostor.mjs. */
export const COMPANY_WORD = 'company_word'
/**
 * What a token that says one ordinary word and nothing of the share comes to: `ticker` where the word is the ticker
 * (impostor.mjs isWordTicker, over the longer list), COMPANY_WORD where it is the company's name and the share's ticker is
 * not beside it. Null: it says more than that.
 * @param {string} symbol @param {string} name @param {RuleRecord} stock
 * @returns {string | null}
 */
function wordAlone (symbol, name, stock) {
  if (/[^\u0000-\u007f]/.test(symbol + name)) return null // a letter drawn like a Latin one is no accident
  const ticker = shownAscii(stock.symbol), word = shownAscii(name), sym = shownAscii(symbol) || ''
  if (word === null) return null
  if (word === ticker && sym === ticker && MORE_WORD_TICKERS.has(word)) return 'ticker'
  if (!WORD_COMPANIES.has(word) || word !== shownAscii(registryCompany(stock))) return null
  // The ticker beside the word is a claim, unless the ticker is that word ("Gap"/GAP), is only a part of it (SHEL in
  // "Shell"/SHELL), or is too short to be told in a longer symbol.
  return ticker === null || ticker === word || !(sym === ticker || (ticker.length >= BACKING_MIN.ticker && sym.replace(word, '').includes(ticker))) ? COMPANY_WORD : null
}

/**
 * Whether the name ends as an issuer read on this chain ends its names, over a listed stock or beside a listed symbol.
 * @param {Book} book @param {string} symbol @param {string} name
 * @returns {RuleRecord | null}
 */
function namedAsIssued (book, symbol, name) {
  for (const issuer of Object.keys(NAMING)) {
    const naming = namingOf(issuer)
    if (!naming || !naming.name.test(name)) continue
    const stem = companyName(name.replace(naming.name, '')), key = shownAscii(stem), sym = symbol.toLowerCase()
    const hit = book.stocks.find((s) => s.issuer === issuer && ((stem !== '' && registryCompany(s) === stem) || (key !== null && key === shownAscii(s.symbol)) ||
      s.symbol.toLowerCase() === sym || (s.symbol + naming.symbol).toLowerCase() === sym))
    if (hit) return hit
  }
  return null
}

/**
 * What a token is: a look-alike and of which listed token, set aside and why, or nothing of ours (null).
 * @param {Book} book
 * @param {{ address: string, symbol: string, name: string }} token  its address in the chain's own form
 * @returns {Judged}
 */
export function judge (book, token) {
  if (book.listed.has(token.address)) return { aside: 'listed' }
  // Some tool on the way lowered it: the genuine token, spelled wrong. No other key is likely to share its letters.
  if (book.chain === 'solana' && book.caseless.has(token.address.toLowerCase())) return { aside: 'case_changed' }
  const symbol = normalizeUntrusted(token.symbol), name = normalizeUntrusted(token.name)
  const match = matchOf(book, token, symbol, name)
  if (!match) return null
  if (match.kind !== COMPANY_WORD && !STRONG_RESEMBLANCE_KINDS.includes(match.kind)) return { aside: 'borrowed_ticker' }
  if (markedElsewhere(book, symbol, name)) return { aside: 'other_issuer' }
  if (WRAPPED.test(name) || WRAPPED.test(symbol)) return { aside: 'wrapped' }
  return { match }
}

/** @param {Book} book @param {string} symbol @param {string} name */
function markedElsewhere (book, symbol, name) {
  if (ELSEWHERE.test(name) || ELSEWHERE.test(symbol)) return true
  const ending = ELSEWHERE_ENDING[book.chain]
  if (ending && book.stocks.some((s) => s.symbol + ending === symbol)) return true
  for (const issuer of /** @type {readonly string[]} */ (UNREAD_ISSUERS[book.chain] || [])) {
    const mark = Object.hasOwn(UNREAD_MARK, issuer) ? UNREAD_MARK[/** @type {keyof typeof UNREAD_MARK} */ (issuer)] : null, naming = namingOf(issuer)
    if (mark && (mark.test(name) || mark.test(symbol))) return true
    if (naming && book.stocks.some((s) => s.symbol + naming.symbol === symbol)) return true
  }
  return false
}

/** @param {Book} book @param {{ address: string, symbol: string, name: string }} token @param {string} symbol @param {string} name @returns {Match | null} */
function matchOf (book, token, symbol, name) {
  /** @param {string} kind @param {string} address @returns {Match | null} */
  const as = (kind, address) => {
    const r = book.byAddress.get(address)
    return r ? { kind, ticker: r.stock.symbol, listed_symbol: r.own.symbol, listed_address: address, issuer: r.own.issuer } : null
  }
  const exact = book.bySymbol.get(symbol)
  if (exact) return as('registry_symbol', exact.address)
  const suffixed = namedAsIssued(book, symbol, name)
  if (suffixed) return as('issuer_name_suffix', suffixed.address)
  const own = resemblance(token, /** @type {any} */ (book.own))
  if (own && STRONG_RESEMBLANCE_KINDS.includes(own.kind)) return as(own.kind, own.registry_address)
  const stock = resemblance(token, /** @type {any} */ (book.stocks))
  if (stock) {
    const of = book.byAddress.get(stock.registry_address)
    // A kind the shared rules call weak is never raised here.
    return as((of && STRONG_RESEMBLANCE_KINDS.includes(stock.kind) && wordAlone(symbol, name, of.stock)) || stock.kind, stock.registry_address)
  }
  return own ? as(own.kind, own.registry_address) : null
}
