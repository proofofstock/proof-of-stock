// evm/core/stocks/chainlink.mjs: Chainlink's public feeds for Coinbase's stock tokens on Base, and Base's sequencer
// uptime feed, as the passport, simulate_buy and check_before_buy see them (owner, 08.12). Pure: the pinned table, the
// calldata, the decoding of what apps/b20-reader.mjs read, the passport's `oracles` block and the sequencer's state. It
// fetches nothing.
//
// ⚠ A FEED NEVER LISTS A TOKEN, AND NEVER DECIDES A PRICE. The table is keyed by the issuer's own contract address; a
//   feed whose token is not on Coinbase's list (COIN) is not in it. No premium, reference or verdict is computed from
//   a feed here: the passport shows each feed's price, its age and its kind, and how it stands against the reference
//   the passport already uses, where the two are in the same unit. The only rule a feed takes part in is the
//   sequencer's (below), which can make a price-based check `unknown` and never `ok`.
// ⚠ PER TOKEN OR PER SHARE, SAID FOR EACH KIND, AND THE MULTIPLIER IS NEVER APPLIED TWICE. A token is `multiplier`
//   shares. A price per share times the multiplier is a price per token; a price per token is compared with a price per
//   token as it is. The kinds (Chainlink's directory, docs.chain.link/data-feeds/tokenized-equity-feeds):
//     nav            "Coinbase <T>", productTypeCode primaryTokenizedPrice, 24/5. PER TOKEN: it is exactly the
//                    `nav_price` Coinbase's API serves for the token (the passport's nav_total_return reference), the
//                    multiplier already in it. Measured: SNDKc, multiplier 8, stands at eight shares' price, not one.
//                    Compared with a nav_total_return reference as it is, never multiplied.
//     ref_price      "Coinbase <T> / USD", productTypeCode RefPrice, 24/5. PER TOKEN by Chainlink's documentation
//                    (share price × the issuer's multiplier) and its directory (the asset is the Coinbase token). Not yet
//                    provable by value: every such token's multiplier is within 0.01% of 1. Coinbase serves no NAV for
//                    these tokens, so there is no reference to compare it with.
//     smoothed_24_7  "Coinbase <T> (24/7)", productTypeCode 247. UNSETTLED: Chainlink's 24/7 page says the price is
//                    multiplied by the issuer's multiplier, its directory names the share (<T>_EQ) as the asset, and the
//                    multipliers of GOOGLc, NVDAc and TSLAc are too close to 1 to tell. It is a different price from
//                    the NAV even in session (smoothed, perpetual futures off hours). Never compared with anything.
// ⚠ THE TABLE IS PINNED HERE, NOT FETCHED. Chainlink's directory is a website; a change there must not silently change
//   what we show. Each read checks description() and decimals() against the table: a mismatch shows no price.
// ⚠ UNREADABLE IS `unknown`. A feed that did not answer, a round that is not complete, an answer not above zero, a
//   reading the two RPCs disagree on, or one older than STALE_S: no price, with the reason. And a feed's own round
//   older than FEED_MAX_AGE_S for its kind, or updated ahead of our clock, is `feed_stale`: no price, no comparison,
//   its age still shown (pre-merge audit, 09.12: a current reading of an old round showed the old round's price). The sequencer the same:
//   only a current, decoded "up" for longer than SEQUENCER_GRACE_S is `up`.
//
// Proxies, not aggregators: a proxy is upgraded in place. Verified on Base on 08.12.2026: every proxy's description()
// is the string below, decimals() 8 (the sequencer feed: 0), latestRoundData() decodes; each nav feed's answer equals
// the `nav_price` of the token on Coinbase's list; each token address is on that list.

import { STALE_S } from './b20.mjs'

export const SEL_FEED = Object.freeze({ description: '7284e416', decimals: '313ce567', latestRoundData: 'feaf968c' })
export const FEED_DECIMALS = 8
/** Base's L2 sequencer uptime feed (Chainlink): answer 0 is up, 1 is down; startedAt is when that status began. */
export const SEQUENCER_FEED = Object.freeze({ proxy: '0xbcf85224fc0756b9fa45aa7892530b47e10b6433', description: 'L2 Sequencer Uptime Status Feed', decimals: 0 })
/**
 * After the sequencer comes back up, prices are not taken for this long: Chainlink's own example uses an hour. Feeds
 * that missed updates while it was down catch up in this time, and a pool's price may still be one the sequencer's
 * outage left behind. A constant we chose, from Chainlink's guidance (docs.chain.link/data-feeds/l2-sequencer-feeds).
 */
export const SEQUENCER_GRACE_S = 3600
/** A time in seconds past this (the year 5138) is no time: a Date cannot hold it, so it is refused, never thrown on. */
const MAX_TIME_S = 100_000_000_000n
/** A sequencer startedAt this far ahead of our clock is not believed. */
export const FUTURE_SKEW_S = 120

export const FEED_KINDS = Object.freeze(['nav', 'ref_price', 'smoothed_24_7'])
/**
 * The oldest a feed's own round (updatedAt) may be and still be shown as a price, by kind. Constants we chose, not
 * Chainlink's heartbeats: a 24/5 feed stands still from Friday's close to Sunday evening, and a Monday holiday adds a
 * day, so four days; a 24/7 feed moves around the clock, so a day and an hour. Past it, `feed_stale`.
 */
export const FEED_MAX_AGE_S = Object.freeze({ nav: 4 * 86400, ref_price: 4 * 86400, smoothed_24_7: 86400 + 3600 })
/** What each kind's price is per: `token` (the multiplier in it), or `unsettled` (not compared with anything). */
export const PRICES = Object.freeze({ nav: 'token', ref_price: 'token', smoothed_24_7: 'unsettled' })
export const KIND_WORDS = Object.freeze({
  nav: 'Coinbase\'s NAV feed (primaryTokenizedPrice, 24/5): the nav_price Coinbase serves, per token, multiplier included',
  ref_price: 'Chainlink reference price for Coinbase\'s token (RefPrice, 24/5): per token by Chainlink\'s documentation; Coinbase does not serve it',
  smoothed_24_7: 'Chainlink 24/7 smoothed price (247): follows perpetual futures off hours; whether it is per share or per token is not settled, and nothing compares it',
})
export const UNIT_BASIS = Object.freeze({
  nav: 'equals Coinbase\'s nav_price for this token at every check; a token with multiplier 8 (SNDKc) stands at eight shares\' price',
  ref_price: 'Chainlink\'s documentation (share price times the issuer\'s multiplier) and directory (the asset is the Coinbase token); not provable by value while the multiplier is near 1',
  smoothed_24_7: 'Chainlink\'s 24/7 page says multiplied by the issuer\'s multiplier, its directory names the share; not settled',
})
/** Why a feed shows no price. */
export const FEED_REFUSALS = Object.freeze(['not_current', 'call_failed', 'description_mismatch', 'decimals_mismatch', 'undecodable', 'no_answer', 'round_incomplete', 'feed_stale'])
export const SEQUENCER_STATES = Object.freeze(['up', 'down', 'grace', 'unknown'])
export const SEQUENCER_REASONS = Object.freeze(['not_read', 'read_failed', 'stale', 'rpc_disagree', 'single_source', 'undecodable', 'started_in_future', null])
export const READING_REASONS = Object.freeze(['not_read', 'read_failed', 'stale', 'rpc_disagree', 'single_source', null])
export const SOURCE = 'Chainlink AggregatorV3 proxies on Base, read with the B20 reading at one block on two RPCs that must agree'

const feed = (symbol, token, kind, proxy, description) => Object.freeze({ symbol, token, kind, proxy, description, decimals: FEED_DECIMALS })
// https://reference-data-directory.vercel.app/feeds-ethereum-mainnet-base-1.json, every "Coinbase " feed (08.12.2026),
// matched to https://api.coinbase.com/v1/tokenized-stocks by symbol; COIN has a feed and no token, and is left out.
export const ORACLE_FEEDS = Object.freeze([
  feed('AAPLc', '0xb200000000000000000000c2e324d24d7eecd1fb', 'nav', '0x787f13dea48db0897cbcdd985de77809d837f988', 'Coinbase AAPL'),
  feed('AMZNc', '0xb200000000000000000000d9192b6b456483c2e8', 'nav', '0x06a8e4b3abb3b7543d8396fb2b763d22820cb295', 'Coinbase AMZN'),
  feed('ANTc', '0xb20000000000000000000016e38fd364d271ba28', 'nav', '0xeedc7412e991a3f2bd693eb2ac7fb0f27d4660da', 'Coinbase ANT / USD'),
  feed('CRCLc', '0xb20000000000000000000019f6e7c675b73c2e4d', 'nav', '0x0231cf2635d1e17bb5c2462cc7504ba1fbd61f33', 'Coinbase CRCL'),
  feed('GOOGLc', '0xb2000000000000000000002d0ba3164cc74f58b7', 'nav', '0x5bf49e0ffa937ce2fff033c739ad7c634c4d34f2', 'Coinbase GOOGL'),
  feed('INTCc', '0xb2000000000000000000004aff16039ba04bdfbc', 'nav', '0xab657c39bac0d5886250d70849e2e3e008f2eecb', 'Coinbase INTC'),
  feed('METAc', '0xb2000000000000000000008bc8786b856e61707c', 'nav', '0x6526ae6797a76123638b863aee4dd27ba4e4b27d', 'Coinbase META'),
  feed('MSFTc', '0xb200000000000000000000ab99cfa739e253872b', 'nav', '0xeb10a6c9aa7e537aed766c08c35dae35b321b18c', 'Coinbase MSFT'),
  feed('MSTRc', '0xb2000000000000000000004884b426556b92883d', 'nav', '0xb3ce282cd188b35da0e38d8bc7d58e33173d202a', 'Coinbase MSTR'),
  feed('NVDAc', '0xb20000000000000000000078ee7ce2fe4908108c', 'nav', '0x04689a41629776563e6822f76f2e57d148d28513', 'Coinbase NVDA'),
  feed('SNDKc', '0xb200000000000000000000397293cb8cda9a10c5', 'nav', '0x388b0dc46c0fb05a74bee0994fa5b02c6fcca2ea', 'Coinbase SNDK'),
  feed('SPCXc', '0xb2000000000000000000007b9fcbd005511acbd5', 'nav', '0x6a634b235903c4ad6376892180d6ff8612e3fa68', 'Coinbase SPCX'),
  feed('TSLAc', '0xb2000000000000000000001e800a7f5189430cd0', 'nav', '0xfaf869185383a24f8cb00e27bda6b63b9905dcb4', 'Coinbase TSLA'),
  feed('AMDc', '0xb2000000000000000000000d8ce462e99ee7a47b', 'ref_price', '0xcf5fc199f6fd382c06268eb68205c134e533baf1', 'Coinbase AMD / USD'),
  feed('NFLXc', '0xb20000000000000000000058b8c947e44011dfe6', 'ref_price', '0x47b87f45bd4b579c39384bfdec9b22af43946e23', 'Coinbase NFLX / USD'),
  feed('NOWc', '0xb20000000000000000000082cd2c7801305808df', 'ref_price', '0x5dc18ad2c67b136f56b17352ffec2b7685691269', 'Coinbase NOW / USD'),
  feed('ORCLc', '0xb200000000000000000000347afba223d7b6b63c', 'ref_price', '0xa38ee6b67f266fdacacf7555226c792c75104687', 'Coinbase ORCL / USD'),
  feed('PLTRc', '0xb2000000000000000000007d16372840df4dabbe', 'ref_price', '0xe4a7ae370fbaed5b05f9ba1af56d2b5e10c8a0a5', 'Coinbase PLTR / USD'),
  feed('GOOGLc', '0xb2000000000000000000002d0ba3164cc74f58b7', 'smoothed_24_7', '0xdd9b9ec942477aa672a15adf91ac5089bd86cd85', 'Coinbase GOOGL (24/7)'),
  feed('NVDAc', '0xb20000000000000000000078ee7ce2fe4908108c', 'smoothed_24_7', '0x48d9731af6cc55b879fe76a4bd1a6c2c0bdaf944', 'Coinbase NVDA (24/7)'),
  feed('TSLAc', '0xb2000000000000000000001e800a7f5189430cd0', 'smoothed_24_7', '0xa5ccd0315346b9a8a1d0afecd7cc4e820e405e96', 'Coinbase TSLA (24/7)'),
])

const low = (s) => String(s || '').toLowerCase()
/** The feeds of one token, in the table's order. */
export const feedsOf = (token) => ORACLE_FEEDS.filter((f) => f.token === low(token))

/** The calls of one reading, in order: description(), decimals(), latestRoundData() per feed, then the sequencer's latestRoundData(). */
export function oracleCalls (feeds = ORACLE_FEEDS) {
  return [...feeds.flatMap((f) => [{ to: f.proxy, data: '0x' + SEL_FEED.description }, { to: f.proxy, data: '0x' + SEL_FEED.decimals }, { to: f.proxy, data: '0x' + SEL_FEED.latestRoundData }]),
    { to: SEQUENCER_FEED.proxy, data: '0x' + SEL_FEED.latestRoundData }]
}

const strip = (h) => (typeof h === 'string' && /^0x([0-9a-fA-F]{2})*$/.test(h) ? h.slice(2) : null)
const wordAt = (h, i) => { const s = h.slice(i * 64, i * 64 + 64); return s.length === 64 ? BigInt('0x' + s) : null }
const signed = (v) => (v >= 1n << 255n ? v - (1n << 256n) : v)
/** An ABI `string` return, or null when the bytes are not exactly one. */
export function decodeString (hex) {
  const h = strip(hex)
  if (h == null) return null
  const off = wordAt(h, 0)
  if (off !== 32n) return null
  const len = wordAt(h, 1)
  if (len == null || len > 256n) return null
  const body = h.slice(128, 128 + Number(len) * 2)
  if (body.length !== Number(len) * 2) return null
  // Exactly the canonical encoding: padded to a whole word, nothing after it.
  if (h.length !== 128 + Math.ceil(Number(len) / 32) * 64) return null
  return Buffer.from(body, 'hex').toString('utf8')
}
/** A uint return of one word, or null. */
export function decodeUint (hex) { const h = strip(hex); return h != null && h.length === 64 ? BigInt('0x' + h) : null }
/** latestRoundData()'s five words, as decimal strings (the answer signed), or null unless it is exactly five words. */
export function decodeRound (hex) {
  const h = strip(hex)
  if (h == null || h.length !== 5 * 64) return null
  const [roundId, answer, startedAt, updatedAt, answeredInRound] = [0, 1, 2, 3, 4].map((i) => wordAt(h, i))
  return { round_id: roundId.toString(), answer: signed(answer).toString(), started_at: startedAt.toString(), updated_at: updatedAt.toString(), answered_in_round: answeredInRound.toString() }
}

/**
 * One feed's three results, checked against the table. A plain object of strings and numbers (the two RPCs' readings
 * are compared as JSON). `refused` names the first thing wrong, in FEED_REFUSALS order, and then `price_usd` is null.
 */
export function decodeFeed (f, [rDesc, rDec, rRound] = []) {
  const out = { proxy: f.proxy, price_usd: null, answer: null, round_id: null, updated_at_s: null, refused: null }
  if (![rDesc, rDec, rRound].every((r) => r && r.success)) return { ...out, refused: 'call_failed' }
  const desc = decodeString(rDesc.data)
  if (desc !== f.description) return { ...out, refused: desc == null ? 'undecodable' : 'description_mismatch' }
  const dec = decodeUint(rDec.data)
  if (dec == null) return { ...out, refused: 'undecodable' }
  if (dec !== BigInt(f.decimals)) return { ...out, refused: 'decimals_mismatch' }
  const r = decodeRound(rRound.data)
  if (!r) return { ...out, refused: 'undecodable' }
  const base = { ...out, answer: r.answer, round_id: r.round_id, updated_at_s: Number(r.updated_at) }
  if (!(BigInt(r.answer) > 0n)) return { ...base, refused: 'no_answer' }
  if (BigInt(r.updated_at) === 0n || BigInt(r.answered_in_round) < BigInt(r.round_id) || BigInt(r.updated_at) > MAX_TIME_S) return { ...base, refused: 'round_incomplete' }
  // A price from exact integer arithmetic: answer / 10^decimals, as a Number only at the end.
  return { ...base, price_usd: Number(r.answer) / 10 ** f.decimals }
}

/** The sequencer feed's one result: { answer: 0|1|null, started_at_s, refused }. */
export function decodeSequencer (r) {
  if (!r || !r.success) return { answer: null, started_at_s: null, refused: 'call_failed' }
  const x = decodeRound(r.data)
  if (!x) return { answer: null, started_at_s: null, refused: 'undecodable' }
  const a = BigInt(x.answer), s = BigInt(x.started_at)
  // Only 0 (up) and 1 (down) are statuses; a startedAt of 0 is a round that has not started, and one past MAX_TIME_S is
  // no time. The round must be complete, as a price feed's (outside review, 08.12).
  if ((a !== 0n && a !== 1n) || s === 0n || s > MAX_TIME_S) return { answer: null, started_at_s: null, refused: 'undecodable' }
  if (BigInt(x.updated_at) === 0n || BigInt(x.answered_in_round) < BigInt(x.round_id)) return { answer: null, started_at_s: null, refused: 'undecodable' }
  return { answer: Number(a), started_at_s: Number(s), refused: null }
}

/** One reading's results (in oracleCalls order) into { feeds: { proxy: decoded }, sequencer }. */
export function decodeOracles (results, feeds = ORACLE_FEEDS) {
  const out = { feeds: {}, sequencer: null }
  feeds.forEach((f, k) => { out.feeds[f.proxy] = decodeFeed(f, results.slice(k * 3, k * 3 + 3)) })
  out.sequencer = decodeSequencer(results[feeds.length * 3])
  return out
}

/** Whether a reading of the reader may be acted on now: agreed, not failed, current by its block's time and by the monotonic clock. */
export function currentOf (reading, { now, mono = null } = {}) {
  if (!reading) return { current: false, reason: 'not_read' }
  // No clock, no age: never current (outside review, 08.12: a missing `now` made every age NaN, which no limit refuses).
  if (!Number.isFinite(now)) return { current: false, reason: 'stale' }
  if (reading.error) return { current: false, reason: 'read_failed' }
  if (reading.source_state === 'rpc_disagree' || reading.source_state === 'single_source') return { current: false, reason: reading.source_state }
  const ageMs = Number.isFinite(reading.read_at) ? now - reading.read_at : null
  const monoOk = !(Number.isFinite(reading.expires_mono) && Number.isFinite(mono)) || mono <= reading.expires_mono
  if (ageMs == null || ageMs > STALE_S * 1000 || !monoOk) return { current: false, reason: 'stale' }
  return { current: true, reason: null }
}

/**
 * The sequencer's state now, from the reader's oracle reading: `up` only from a current reading whose status has been
 * up for SEQUENCER_GRACE_S; `down` or `grace` from a current reading that says so; `unknown` otherwise.
 */
export function sequencerOf (reading, { now, mono = null } = {}) {
  const c = currentOf(reading, { now, mono })
  const out = { state: 'unknown', reason: c.reason, status_since: null, grace_until: null, grace_s: SEQUENCER_GRACE_S, block: reading && Number.isInteger(reading.block) ? reading.block : null, feed: SEQUENCER_FEED.proxy, source: 'Chainlink\'s L2 sequencer uptime feed on Base' }
  if (!c.current) return out
  const s = reading.oracles && reading.oracles.sequencer
  if (!s || s.refused || (s.answer !== 0 && s.answer !== 1)) return { ...out, reason: 'undecodable' }
  const since = s.started_at_s * 1000
  if (since > now + FUTURE_SKEW_S * 1000) return { ...out, reason: 'started_in_future', status_since: new Date(since).toISOString() }
  const at = { status_since: new Date(since).toISOString() }
  if (s.answer === 1) return { ...out, ...at, state: 'down', reason: null }
  const until = since + SEQUENCER_GRACE_S * 1000
  if (now < until) return { ...out, ...at, state: 'grace', reason: null, grace_until: new Date(until).toISOString() }
  return { ...out, ...at, state: 'up', reason: null }
}

/**
 * How a feed's price stands against the passport's reference, only where both are per token and the reference is the
 * same kind of price: a `nav` feed against a nav_total_return reference. Both per token: the multiplier is NOT applied.
 * Every other pair is not compared, and says why.
 */
export function versusReference (f, priceUsd, reference) {
  const base = { reference_kind: reference ? reference.kind ?? null : null, reference_usd: reference && reference.price_usd > 0 ? reference.price_usd : null, diff: null, multiplier_applied: false, compared: false, not_compared: null }
  if (PRICES[f.kind] !== 'token') return { ...base, not_compared: 'unit_unsettled' }
  if (f.kind !== 'nav') return { ...base, not_compared: 'no_reference_of_this_kind' }
  if (!(reference && reference.kind === 'nav_total_return' && reference.price_usd > 0)) return { ...base, not_compared: 'no_reference_of_this_kind' }
  if (!(priceUsd > 0)) return { ...base, not_compared: 'no_feed_price' }
  return { ...base, diff: priceUsd / reference.price_usd - 1, compared: true }
}

/**
 * The passport's `oracles` block for one Base token (null elsewhere): the sequencer, and each feed of the token with
 * its kind, unit, price and age, from the reader's last oracle reading. A reading that is not current shows no price.
 * @param {object|null} reading   the reader's oracle reading: { block, block_hash, read_at, error, source_state, expires_mono, oracles }
 * @param {object} o  { token, reference (the passport's reference block), now, mono }
 */
export function oraclesBlock (reading, { token, reference = null, now, mono = null } = {}) {
  const c = currentOf(reading, { now, mono })
  const checkedAt = reading && Number.isFinite(reading.read_at) ? reading.read_at : null
  const feeds = feedsOf(token).map((f) => {
    const d = c.current && reading.oracles && reading.oracles.feeds ? reading.oracles.feeds[f.proxy] || null : null
    const decoded = d && !d.refused ? d : null
    const updatedMs = decoded && Number.isFinite(d.updated_at_s) && d.updated_at_s > 0 ? d.updated_at_s * 1000 : null
    // The feed's own round, by our clock: too old for its kind, or ahead of the clock, is no price (feed_stale).
    const stale = decoded != null && (updatedMs == null || now - updatedMs > FEED_MAX_AGE_S[f.kind] * 1000 || updatedMs - now > FUTURE_SKEW_S * 1000)
    const price = decoded && !stale ? d.price_usd : null
    return {
      kind: f.kind, kind_words: KIND_WORDS[f.kind], description: f.description, proxy: f.proxy, decimals: f.decimals,
      prices: PRICES[f.kind], unit_basis: UNIT_BASIS[f.kind],
      price_usd: price, updated_at: decoded && updatedMs != null ? new Date(updatedMs).toISOString() : null,
      age_s: decoded && updatedMs != null ? Math.max(0, Math.round((now - updatedMs) / 1000)) : null,
      round_id: decoded ? d.round_id : null,
      refused: !c.current ? 'not_current' : !d ? 'call_failed' : d.refused ? d.refused : stale ? 'feed_stale' : null,
      vs_reference: versusReference(f, price, reference),
      used_by: f.kind === 'nav' ? 'shown beside the reference; no rule reads it' : 'shown only; no rule reads it',
    }
  })
  return {
    current: c.current, reason: c.reason,
    block: reading && Number.isInteger(reading.block) ? reading.block : null,
    checked_at: checkedAt == null ? null : new Date(checkedAt).toISOString(),
    age_s: checkedAt == null ? null : Math.max(0, Math.round((now - checkedAt) / 1000)),
    sequencer: sequencerOf(reading, { now, mono }),
    feeds,
    source: SOURCE,
  }
}
