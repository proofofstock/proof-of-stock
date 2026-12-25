// evm/core/stocks/impostor.mjs: does a token that is NOT in its chain's issuer registry present itself as one that is?
//
// Pure. The registry decides identity (an exact contract address); a name never does. What a name CAN do is claim an
// identity, and a token that claims one it does not have is the case a holder most needs flagged, so this module
// only ever answers for tokens outside the registry, and only says what the name resembles and how strongly.
//
// Strength, strongest first:
//   registry_symbol      the symbol is, character for character, a registry token's symbol on this chain, AND that
//                        symbol is distinctive: it is not just the bare ticker (Coinbase's `NVDAc`, not Robinhood's `GME`)
//   issuer_name_suffix   the name ends the way the issuer names its tokens ("… Robinhood Token")
//   registry_name        the whole name is a listed company's name ("NVIDIA", "Marvell Technology"), corporate ending aside;
//                        a ONE-word name counts only when the symbol backs it (symbolBacksName, 26.11)
//   name_and_symbol      BOTH the name and the symbol are the listed stock's own: each, letters and digits only, is that
//                        stock's ticker or its company name ("NVDA"/NVDA, "NVIDIA"/NVIDIA, "Nvidia Corp"/NVDA). The token
//                        has no identity of its own besides the share's (owner, 08.12: copies another public checker
//                        catalogued that we did not). A borrowed ticker in ONE field stays `ticker`.
//   ticker               the symbol equals a registry ticker ignoring case (`NVDA`, `nvda`). WEAK: plenty of memecoins
//                        borrow a ticker without pretending to be the share, so this is a resemblance, not a claim.
//
// ⚠ A RESEMBLANCE IS NOT A VERDICT. The row says what the name looks like; it does not say the token is a scam, and it
// does not change the token's class (it stays a memecoin unless something else says otherwise).

import { normalizeUntrusted } from './untrusted-text.mjs'

export const RESEMBLANCE_KINDS = Object.freeze(['registry_symbol', 'issuer_name_suffix', 'registry_name', 'name_and_symbol', 'ticker'])
/**
 * The kinds that make a token an impostor in everything we publish (the list, the denylist, /verify, the case archive).
 * The ONE list: verify, the denylist, the impostor list and the report import it, so a new kind cannot reach one surface
 * and miss another. The Bankr skill ships alone and keeps a copy; impostor.test.mjs holds that copy equal to this list.
 */
export const STRONG_RESEMBLANCE_KINDS = Object.freeze(['registry_symbol', 'issuer_name_suffix', 'registry_name', 'name_and_symbol'])

// Robinhood's own convention for its stock tokens' names (see evm/core/screener/equity-filter.mjs, where it was found).
const ROBINHOOD_NAME = /\S\s+robinhood\s+token\s*$/i

// A company name compared without the case, the punctuation and the corporate ending an issuer writes and a copier drops
// ("Marvell Technology, Inc." and "Marvell Technology" are one name). Shorter than this, a name is a word, not a company.
const CORPORATE_END = /\s+(inc|incorporated|corp|corporation|co|ltd|plc|n v|nv|s a|sa|class [a-z]|common stock|holdings)$/
export const COMPANY_NAME_MIN = 3

/** The comparable form of a name: normalized, lower case, no punctuation, no corporate ending. */
export function companyName (name) {
  let s = normalizeUntrusted(name).toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 3; i++) { const t = s.replace(CORPORATE_END, '').trim(); if (t === s) break; s = t }
  return s
}

/** The company a registry record names: Robinhood writes "Tesla \u2022 Robinhood Token", Coinbase "Tesla, Inc.". */
export function registryCompany (rec) {
  return recordKeys(rec).company
}

// ⚠ SPEED, NOT A RULE (10.12): every token is compared with every registry record, and the forms derived from a record
// (its company name, its ticker in letters and digits) cost a Unicode normalization each. Recomputed per token, they made
// the Robinhood list (hundreds of thousands of tokens) take most of its step budget, and on 10.12 it ran past it. They
// are computed once per record and kept beside it; a record whose symbol, name or issuer changed is computed again, so a
// kept form never differs from a fresh one (impostor.test.mjs holds that).
const RECORD_KEYS = new WeakMap()
function recordKeys (rec) {
  if (!rec || typeof rec !== 'object') return deriveKeys(rec)
  const c = RECORD_KEYS.get(rec)
  if (c && c.symbol === rec.symbol && c.name === rec.name && c.issuer === rec.issuer) return c
  const k = deriveKeys(rec)
  RECORD_KEYS.set(rec, k)
  return k
}
function deriveKeys (rec) {
  const raw = typeof rec?.name === 'string' ? rec.name.replace(/\s*\u2022?\s*robinhood\s+token\s*$/i, '') : ''
  const company = companyName(raw), ticker = tickerOf(rec)
  return { symbol: rec?.symbol, name: rec?.name, issuer: rec?.issuer, company, ticker, tickerLower: ticker.toLowerCase(),
    tickerAlnum: alnum(ticker), companyAlnum: alnum(company), nameLower: rec?.name ? normalizeUntrusted(rec.name).toLowerCase() : null }
}

/** The ticker a registry symbol stands for: Coinbase appends a lower-case `c` (NVDAc → NVDA); Robinhood does not. */
export function tickerOf (rec) {
  const s = typeof rec?.symbol === 'string' ? rec.symbol : ''
  return rec?.issuer === 'coinbase' && /^[A-Z0-9.]+c$/.test(s) ? s.slice(0, -1) : s
}

const alnum = (s) => normalizeUntrusted(s).toLowerCase().replace(/[^a-z0-9]/g, '')
// Cyrillic and Greek capitals and lower-case letters drawn like a Latin one. A name that copies a ticker with one of them
// ("NVDA" written with a Cyrillic A, U+0410) is a deliberate copy, so it is compared as the Latin it shows.
const LATIN_LOOKALIKE = Object.freeze(Object.fromEntries([...'\u0410A\u0412B\u0415E\u041AK\u041CM\u041DH\u041EO\u0420P\u0421C\u0422T\u0425X\u0430a\u0435e\u043Eo\u0440p\u0441c\u0443y\u0445x\u0456i\u0458j\u0455s\u0501d\u043Ak\u0391A\u0392B\u0395E\u0396Z\u0397H\u0399I\u039AK\u039CM\u039DN\u039FO\u03A1P\u03A4T\u03A5Y\u03A7X\u03BFo\u03BDv\u03BAk\u03B9i\u03B1a\u03C4t\u03C1p\u03C5u'].reduce((acc, ch, i, all) => (i % 2 ? acc : [...acc, [ch, all[i + 1]]]), [])))
/** The text as the Latin it shows, letters and digits only; null when a letter outside ASCII is left that looks like none. */
export const shownAscii = (s) => {
  const raw = [...normalizeUntrusted(s)].map((ch) => LATIN_LOOKALIKE[ch] || ch).join('')
  return /\p{L}/u.test(raw.replace(/[\u0000-\u007f]/g, '')) ? null : alnum(raw) || null
}
/** Two words or more, a hyphen counting as a break ("Coca-Cola", "Rolls-Royce"): distinctive enough without backing. */
/**
 * Is a ticker distinctive enough that a token NAMED just the ticker claims the share (name_and_symbol)? 4+ letters and
 * digits, and not an ordinary word, a name, or a crypto ticker a token would call itself anyway. COMMON_WORD_TICKERS holds
 * such words: the listed tickers that are one (checked against both registries, 09.12) and the ones a listing could
 * become (SPOT, GRAB, ALLY: post-deploy audit, 09.12). `node scripts/stocks/ticker-words.mjs` prints every listed 4+
 * ticker not on it, for a person to read; a new listing that is a word belongs here (deployment/RELEASING.md).
 */
export const COMMON_WORD_TICKERS = Object.freeze(new Set([
  // listed tickers that are words or names (pre-merge audit 08.12, registry check 09.12)
  'ball', 'beam', 'bill', 'bird', 'boot', 'bros', 'bull', 'cake', 'coin', 'coll', 'comp', 'cost', 'dash', 'dave', 'deck', 'echo',
  'ever', 'figs', 'fizz', 'four', 'game', 'glue', 'halo', 'hims', 'hood', 'iron', 'iren', 'jack', 'kura', 'lite', 'love',
  'lulu', 'mane', 'mara', 'meta', 'next', 'olli', 'onto', 'open', 'path', 'peng', 'phat', 'pins', 'play', 'plug', 'poet',
  'pump', 'purr', 'quit', 'real', 'riot', 'root', 'sail', 'sana', 'sats', 'serv', 'shop', 'snap', 'snow', 'sofi', 'team',
  'trip', 'tron', 'uber', 'usde', 'vale', 'vera', 'wing', 'wolf', 'woof', 'wulf', 'yelp', 'yeti', 'zeta',
  // words a listing could become: a memecoin named one is not claiming a share
  'ally', 'bark', 'bear', 'base', 'cash', 'cats', 'chad', 'dogs', 'fast', 'fire', 'free', 'frog', 'fund', 'good', 'gold',
  'grab', 'hope', 'king', 'life', 'moon', 'nova', 'pets', 'pool', 'rent', 'safe', 'spot', 'star', 'wish',
  // crypto tickers and memes: a token named one copies a coin, not a share
  'aave', 'avax', 'bonk', 'doge', 'link', 'pepe', 'shib', 'usdc', 'usdt', 'wbtc', 'weth']))
export const distinctiveTicker = (t) => { const k = alnum(t || ''); return k.length >= 4 && !COMMON_WORD_TICKERS.has(k) }

/**
 * Word-like tickers that are also a company's or a product's brand (owner, 24.12): a token named only the brand still
 * reads as the company, so isWordTicker never narrows these. Lower-case, letters and digits, all on COMMON_WORD_TICKERS.
 */
export const BRAND_WORD_TICKERS = Object.freeze(new Set(['uber', 'yeti', 'dave']))
/** A letter outside ASCII left in the text after normalization (Cyrillic, Greek, CJK): such a field never narrows. */
const nonAsciiLetter = (s) => /\p{L}/u.test(normalizeUntrusted(s).replace(/[\u0000-\u007f]/g, ''))
/**
 * Do the name and the symbol say only one ordinary word that is also the ticker ("Root"/ROOT, "Snap"/SNAP, "Vale"/VALE)?
 * Then nothing in the token points at the share: a borrowed ticker, not a claim. Not one:
 * - "compass"/COMP: the name is the company's and is not the ticker;
 * - "Root, Inc."/ROOT, "Snap Inc."/SNAP: the name AS WRITTEN is compared, so a corporate ending keeps the claim;
 * - a name or symbol with a letter outside ASCII ("ROOT" written with Cyrillic O, U+041E): fails closed, a confusable copy stays a case;
 * - a brand (BRAND_WORD_TICKERS: "Uber"/UBER).
 * @param {unknown} symbol  the token's symbol
 * @param {unknown} name    the token's name as written (never companyName(): it drops "Inc.")
 * @param {unknown} ticker  the listed stock's ticker
 * @returns {boolean}
 */
export const isWordTicker = (symbol, name, ticker) => {
  const t = alnum(ticker)
  if (!t || nonAsciiLetter(symbol) || nonAsciiLetter(name)) return false
  return alnum(symbol) === t && alnum(name) === t && COMMON_WORD_TICKERS.has(t) && !BRAND_WORD_TICKERS.has(t)
}
/**
 * Does the address start like the issuer's own tokens? The start /verify reports as issuer_like_address on Base
 * (verify.mjs ISSUER_ADDRESS_PREFIX: `0xb2` and FULL_PREFIX_ZEROS zero hex digits, held equal by impostor.test.mjs).
 * Read on ANY chain, on purpose: a token elsewhere ground to Coinbase's start is posing just the same, and a check by
 * chain would let the case archive (which knows no registry chain in goneReason) disagree with the list.
 * Reaching it takes about 2^88 tries, so a token outside the list on it was made to pass for the issuer's: an ordinary
 * word in its name and symbol is then no excuse (ECHO/ECHO on such an address, 24.12). Read here, not imported from
 * verify.mjs: that module imports this one.
 * @param {unknown} address
 * @returns {boolean}
 */
export const startsLikeIssuer = (address) => vanityZeros(address) >= FULL_PREFIX_ZEROS
export const isMultiWord = (own) => /[\s-]/.test(own)
/** Shorter than this, a ticker or name inside a longer symbol is too likely by chance to count as backing. */
export const BACKING_MIN = Object.freeze({ ticker: 3, name: 4 })

/**
 * Does the token's symbol back its one-word company name? Yes when the symbol, letters and digits only, is the listed
 * token's ticker or the company name itself, or contains either (ticker ≥ 3, name ≥ 4 characters).
 * Yes: "NVIDIA"/NVDA, "NVIDIA"/NVIDIA, "McDonald's"/MCDONALDS, "McDonald's"/MCD.
 * No: "McDonald's"/Mc, "Tron"/TRX, "Snap"/THANOS, "Unity"/PEPE on Unity Software's U (a one-letter ticker inside a symbol
 * proves nothing). See the tests.
 */
export function symbolBacksName (symbol, ownName, rec) {
  return symbolBacksTicker(symbol, ownName, tickerOf(rec))
}

/**
 * The same test with the ticker given directly: a case row carries its ticker, not the registry record
 * (history.mjs goneReason). ⚠ Fails CLOSED on a symbol with letters outside ASCII (Cyrillic, Greek, CJK, full width
 * after NFKC is already ASCII): "NVDA" spelled with a Cyrillic A (U+0410) is a deliberate copy, and stripping the letter must not let it
 * through. Such a symbol counts as backing.
 */
export function symbolBacksTicker (symbol, ownName, ticker) {
  const raw = normalizeUntrusted(symbol)
  if (/[^\u0000-\u007f]/.test(raw) && /\p{L}/u.test(raw.replace(/[\u0000-\u007f]/g, ''))) return true
  const s = alnum(symbol), t = alnum(ticker), n = alnum(ownName)
  if (!s) return false
  return s === t || s === n || (t.length >= BACKING_MIN.ticker && s.includes(t)) || (n.length >= BACKING_MIN.name && s.includes(n))
}

/**
 * @param identity  { address, symbol, name } of the token being checked
 * @param registry  issuer records for the SAME chain (evm/core/stocks/registries.mjs)
 * @returns null when the token is in the registry or resembles nothing; else { kind, ticker, registry_symbol, registry_address }
 */
export function resemblance (identity, registry) {
  const addr = typeof identity?.address === 'string' ? identity.address.toLowerCase() : null
  const recs = Array.isArray(registry) ? registry : []
  if (!addr || recs.some((r) => r.address === addr)) return null
  return nameHits(identity, recs)[0] || null
}

/**
 * Every name kind the identity matches, strongest first (RESEMBLANCE_KINDS order). The ONE place the name rules live:
 * resemblance() takes the first, resemblances() takes them all. The caller has already excluded registry addresses.
 */
function nameHits (identity, recs) {
  // Compared as one visible line (untrusted-text.mjs): an invisible character or a full-width letter in the symbol was a
  // way past the exact comparison. No length cut here: the naming rule reads the END of the name.
  const sym = normalizeUntrusted(identity.symbol)
  const name = normalizeUntrusted(identity.name)
  const hit = (kind, r) => ({ kind, ticker: tickerOf(r), registry_symbol: r.symbol, registry_address: r.address })
  const hits = []
  if (sym) {
    // ⚠ Only a DISTINCTIVE issuer symbol makes the strong claim. Robinhood names its tokens with the bare ticker
    // (GME, COIN, F, BULL), and on its chain thousands of memecoins carry those same letters: measured, the strong
    // grade without this condition took in borrowed tickers by the thousand. Those fall through to `ticker`.
    const exact = recs.find((r) => r.symbol === sym && tickerOf(r) !== r.symbol)
    if (exact) hits.push(hit('registry_symbol', exact))
  }
  // ⚠ Never fewer cases than before: the name as written is tested too. A stem made only of invisible characters
  //   satisfied the rule's \S until normalization removed it, and a case that stops matching is closed as gone.
  const asWritten = typeof identity.name === 'string' ? identity.name : ''
  if ((ROBINHOOD_NAME.test(name) || ROBINHOOD_NAME.test(asWritten)) && recs.some((r) => r.issuer === 'robinhood')) {
    const stem = name.replace(/\s+robinhood\s+token\s*$/i, '').trim().toLowerCase()
    const symLower = sym.toLowerCase()
    const r = recs.find((x) => { if (x.issuer !== 'robinhood') return false; const k = recordKeys(x); return k.tickerLower === symLower || (k.nameLower != null && k.nameLower.startsWith(stem)) })
    hits.push({ kind: 'issuer_name_suffix', ticker: r ? tickerOf(r) : null, registry_symbol: r ? r.symbol : null, registry_address: r ? r.address : null })
  }
  // The whole name IS a listed company's name ("NVIDIA", "McDonald's", "Marvell Technology"): the token takes the share's
  // name without the issuer's naming. Added 2026-11-12 (owner: published, a strong claim): an eye check of tokens that
  // resembled a listed stock by meaning found that real copies were mostly exactly this, and the symbol and suffix
  // rules let them through. The token's own name keeps any issuer suffix, so the suffix rule above is not doubled.
  // ⚠ A ONE-WORD company name needs the symbol to back it (26.11, outside review): "Unity", "Tron", "Snap", "Axon",
  // "McDonald's" are also ordinary words and memes, and a token named so with an unrelated symbol is not posing as the
  // share. A name of two words or more ("Marvell Technology") is distinctive enough alone. See symbolBacksName().
  // Every record of that company counts (share classes collapse to one name: Alphabet Class A and C); the one the
  // symbol backs is named, else the first.
  // ⚠ v5 (24.12): a one-word name that IS its own ticker, and an ordinary word ("Root"/ROOT, "Snap"/SNAP, "Vale"/VALE):
  // both fields say one word, so nothing in them points at the share (isWordTicker, the same word list as name_and_symbol
  // below). Not on an address that starts like the issuer's own (startsLikeIssuer): there the word is part of the pose.
  const posing = startsLikeIssuer(identity?.address)
  const own = companyName(identity.name)
  if (own.length >= COMPANY_NAME_MIN) {
    const same = recs.filter((x) => registryCompany(x) === own)
    const r = isMultiWord(own) ? same[0] : same.find((x) => symbolBacksName(sym, own, x) && (posing || !isWordTicker(identity.symbol, identity.name, tickerOf(x))))
    if (r) hits.push(hit('registry_name', r))
  }
  // Both fields are the stock's own (name_and_symbol, 08.12). Each field, letters and digits only and the corporate ending
  // dropped from the name, must equal the SAME record's ticker or company name. ⚠ One field alone is a borrowed ticker
  // (a memecoin that happens to share it), so it stays `ticker` below.
  // ⚠ A name that is only the ticker (pre-merge audit, 08.12): "Coin"/COIN, "Hood"/HOOD, "Meta"/META, "Bull"/BULL are
  // words a memecoin uses for itself, not a claim to be the share. Such a name counts only when the ticker is
  // DISTINCTIVE (distinctiveTicker: 4+ characters and not an ordinary word); else the name must be the company name.
  // A letter drawn like a Latin one counts as that letter ("NVDA" with a Cyrillic A, U+0410, is NVDA); any other letter outside
  // ASCII keeps the field apart. ⚠ The name must be at least COMPANY_NAME_MIN characters, as for registry_name: "F"/F or
  // "Nu"/NU are words and single letters, the very borrowed tickers the strong grade must not take in.
  const keyOf = (s) => { const k = shownAscii(s); return k && k.length >= COMPANY_NAME_MIN ? k : null }
  const nameKey = keyOf(companyName(identity.name)), nameRaw = keyOf(identity.name), symKey = shownAscii(sym)
  if (symKey && (nameKey || nameRaw)) {
    const both = recs.find((x) => {
      const { tickerAlnum: tk, companyAlnum: co } = recordKeys(x)
      if (symKey !== tk && symKey !== co) return false
      const names = [nameKey, nameRaw].filter(Boolean)
      // A company name that is itself the ordinary-word ticker ("Root" for Root, Inc.) is the same borrowed word as above;
      // on an issuer-like address an ordinary word as both fields counts, as a distinctive ticker does.
      return (co && names.includes(co) && (posing || !isWordTicker(identity.symbol, identity.name, tk))) || ((distinctiveTicker(tk) || (posing && COMMON_WORD_TICKERS.has(tk))) && names.includes(tk))
    })
    if (both) hits.push(hit('name_and_symbol', both))
  }
  if (sym) {
    const symLower = sym.toLowerCase()
    const t = recs.find((r) => recordKeys(r).tickerLower === symLower)
    if (t) hits.push(hit('ticker', t))
  }
  return hits
}

// ── W2-static: every kind at once, and three address-level signals (docs/stocks-truth-layer-tz.md §W2) ─────────────────
//
// `resemblance()` above is the PUBLISHED answer (the site, /verify and the impostor list decide by it) and stays as it
// is. `resemblances()` below is the radar's internal answer: it returns every kind that fires, the name kinds in the
// order `resemblance()` ranks them and then the address kinds. ⚠ The address kinds are INTERNAL until their precision
// is measured (§W2c): nothing public may read them before that.
//
//   vanity_prefix_partial  Base only. The address starts `0xb2` + k zero hex digits, VANITY_MIN_ZEROS ≤ k <
//                          FULL_PREFIX_ZEROS, and is not listed. Every Coinbase-listed Base address carries `0xb2` +
//                          ≥ 20 zeros; a random address carries `0xb2` + k zeros with probability 16^-(2+k), so at k = 4
//                          a chance match is about 1 in 16^6: someone ground a vanity address to look like the issuer's.
//   unlisted_full_prefix   Base only. `0xb2` + ≥ FULL_PREFIX_ZEROS zeros and not listed. Forging that is ~2^88 work, so
//                          this is most likely a fresh Coinbase deploy the registry has not published yet. It is NEVER an
//                          impostor kind (NEVER_IMPOSTOR_KINDS): it means "look again when the registry refreshes".
//   address_lookalike      the address equals a listed address in the characters a wallet shows, while the middle
//                          differs. Per chain (LOOKALIKE_RULES): Robinhood compares the first 6 and the last 4 hex after
//                          0x. On Base every listed address shares the head `b20000…`, so the head carries no information
//                          and the rule is the last 6 hex alone. ⚠ HYPOTHESIS: tail-6 is an unmeasured threshold. A
//                          random address matches one listed tail with probability 16^-6, times the registry size times
//                          the tokens scanned, so chance hits are expected; W2c measures its precision before anyone
//                          sees it.
//
// Self-check (prefixSelfCheck): the prefix signals rest on an observed fact about Coinbase's deploys, not on a rule
// anyone published. If ANY Coinbase registry address lacks the full prefix, the fact no longer holds: both prefix
// signals switch off and the result says so (`prefix_check.active === false`, with the reason), so a caller can raise
// the alarm instead of flagging on a dead pattern. An empty Coinbase registry also switches them off: nothing to check.
//
// Invariant shared by all of them: a registry address is never flagged. A listed token gets no hit at all.

export const ADDRESS_SIGNAL_KINDS = Object.freeze(['address_lookalike', 'vanity_prefix_partial', 'unlisted_full_prefix'])
/** Kinds that are counted and recorded but must never make a token an impostor. */
export const NEVER_IMPOSTOR_KINDS = Object.freeze(['ticker', 'unlisted_full_prefix'])
export const VANITY_HEAD = 'b2'
export const VANITY_MIN_ZEROS = 4
export const FULL_PREFIX_ZEROS = 20
/** Characters a wallet shows, per chain: `head` hex after 0x and `tail` hex at the end must equal a listed address's. */
export const LOOKALIKE_RULES = Object.freeze({
  robinhood: Object.freeze({ head: 6, tail: 4 }),
  base: Object.freeze({ head: 0, tail: 6 }), // ⚠ hypothesis, measured in W2c
})

const HEX40 = /^0x[0-9a-f]{40}$/
const ISSUER_CHAIN = { coinbase: 'base', robinhood: 'robinhood' }

/** The chain a registry belongs to, from its issuer; null when it cannot be told. */
export function chainOfRegistry (registry) {
  const recs = Array.isArray(registry) ? registry : []
  const chains = new Set(recs.map((r) => ISSUER_CHAIN[r?.issuer]).filter(Boolean))
  return chains.size === 1 ? [...chains][0] : null
}

/** k: the number of zero hex digits right after `0xb2`; -1 when the address does not start `0xb2`. */
export function vanityZeros (address) {
  const a = typeof address === 'string' ? address.toLowerCase() : ''
  if (!HEX40.test(a) || !a.startsWith('0x' + VANITY_HEAD)) return -1
  return /^0*/.exec(a.slice(2 + VANITY_HEAD.length))[0].length
}

/**
 * Does Coinbase still deploy on the full prefix? Only Base has the pattern.
 * @returns { active, reason, checked, without_prefix: [addresses] }
 */
export function prefixSelfCheck (registry, chain = chainOfRegistry(registry)) {
  if (chain !== 'base') return { active: false, reason: 'not_applicable', checked: 0, without_prefix: [] }
  const recs = (Array.isArray(registry) ? registry : []).filter((r) => r?.issuer === 'coinbase')
  if (!recs.length) return { active: false, reason: 'empty_registry', checked: 0, without_prefix: [] }
  const without = recs.filter((r) => vanityZeros(r.address) < FULL_PREFIX_ZEROS).map((r) => r.address)
  if (without.length) return { active: false, reason: 'registry_address_without_full_prefix', checked: recs.length, without_prefix: without }
  return { active: true, reason: null, checked: recs.length, without_prefix: [] }
}

/** The listed record `address` imitates in the characters a wallet shows, or null. A listed address never matches. */
export function addressLookalike (address, registry, chain = chainOfRegistry(registry)) {
  const a = typeof address === 'string' ? address.toLowerCase() : ''
  const rule = LOOKALIKE_RULES[chain]
  const recs = Array.isArray(registry) ? registry : []
  if (!rule || !HEX40.test(a) || recs.some((r) => r.address === a)) return null
  const hex = a.slice(2)
  const head = hex.slice(0, rule.head), tail = hex.slice(-rule.tail), middle = hex.slice(rule.head, -rule.tail)
  return recs.find((r) => {
    const h = typeof r?.address === 'string' && HEX40.test(r.address) ? r.address.slice(2) : null
    return h && h.slice(0, rule.head) === head && h.slice(-rule.tail) === tail && h.slice(rule.head, -rule.tail) !== middle
  }) || null
}

/**
 * Every kind the token matches, plus the prefix self-check state.
 * @param identity  { address, symbol, name }
 * @param registry  issuer records for the SAME chain
 * @param [opts.chain]        'base' | 'robinhood'; inferred from the registry's issuer when omitted
 * @param [opts.prefixCheck]  a precomputed prefixSelfCheck(registry), for a caller scanning many tokens
 * @returns { listed, hits: [{ kind, ticker, registry_symbol, registry_address, ... }], prefix_check }
 */
export function resemblances (identity, registry, { chain, prefixCheck } = {}) {
  const recs = Array.isArray(registry) ? registry : []
  const ch = chain || chainOfRegistry(recs)
  const prefix_check = prefixCheck || prefixSelfCheck(recs, ch)
  const addr = typeof identity?.address === 'string' ? identity.address.toLowerCase() : null
  if (!addr) return { listed: false, hits: [], prefix_check }
  if (recs.some((r) => r.address === addr)) return { listed: true, hits: [], prefix_check }
  const hit = (kind, r, extra) => ({ kind, ticker: r ? tickerOf(r) : null, registry_symbol: r ? r.symbol : null, registry_address: r ? r.address : null, ...extra })
  const hits = nameHits(identity, recs)
  const look = addressLookalike(addr, recs, ch)
  if (look) hits.push(hit('address_lookalike', look, { rule: LOOKALIKE_RULES[ch] }))
  if (ch === 'base' && prefix_check.active) {
    const k = vanityZeros(addr)
    if (k >= FULL_PREFIX_ZEROS) hits.push(hit('unlisted_full_prefix', null, { zeros: k }))
    else if (k >= VANITY_MIN_ZEROS) hits.push(hit('vanity_prefix_partial', null, { zeros: k }))
  }
  return { listed: false, hits, prefix_check }
}
