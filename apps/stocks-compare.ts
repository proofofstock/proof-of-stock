// apps/stocks-compare.ts: the facts behind /compare/<TICKER>: one stock's tokens from Coinbase on Base and from Robinhood
// on Robinhood Chain, side by side. Pure: handed what the server already holds in memory, it returns values and plain
// words; the page is apps/stocks-compare-page.ts. Each token's numbers are the matrix's own (evm/core/stocks/
// cross-chain.mjs venueOf), so this page, /api/matrix and the token's passport never disagree.
//
// ⚠ THE SAME SHARE IS MATCHED BY ISIN. Two lists can use one ticker for two securities: then nothing is compared.
// ⚠ ACROSS ISSUERS, A PRICE IS PER SHARE. One token stands for `multiplier` shares, and the two multipliers differ, so a
//   price per token of one issuer says nothing beside a price per token of the other.
// ⚠ A GAP IS WITHIN ONE ISSUER. It is the pool's price over THAT issuer's own reference, both per token. The two
//   references are different kinds of number, so the two gaps are never subtracted, ranked or compared here.
// ⚠ A NUMBER THAT CANNOT BE SAID IS null WITH A SENTENCE, never a code and never a guess. A refusal this file does not
//   know shows no price at all.
// ⚠ A NUMBER WITHOUT A TIME THAT CAN BE TRUE IS NOT SHOWN. A reading or an issuer's figure whose time is missing,
//   unreadable or ahead of the clock gives none, and no other time is ever put in its place.

import { venueOf } from '../evm/core/stocks/cross-chain.mjs'
import { marketBlock } from '../evm/core/stocks/market-block.mjs'
import { usEquitySession } from '../evm/core/stocks/market-session.mjs'
import { resolveTicker, tickerOf, versionsOf, shareName, uncheckedWords, CHAIN_LABEL, ISSUER_LABEL } from './stocks-token-page.mjs'
import type { IssuerId } from './stocks-compare-terms.ts'

export type ChainId = 'base' | 'robinhood'

/** A record of an issuer's list, as evm/core/stocks/registries.mjs gives it: the fields read here. */
export interface IssuerRecord {
  issuer: string
  symbol: string
  name?: string | null
  address: string
  isin: string | null
  multiplier: number | null
  multiplier_pending?: number | null
  /** When an announced change takes effect, and whether the list says in its own words that none is announced. */
  multiplier_pending_at?: string | null
  multiplier_pending_none?: boolean
  paused?: string[] | null
}
/** What the server holds of one chain whose issuer list is fresh (apps/stocks-web.mjs tokenChains). */
export interface ChainRead {
  trusted: IssuerRecord[]
  held: Map<string, { reason?: string }>
  raw: IssuerRecord[] | null
  co: { issuer: string, records: IssuerRecord[] }[]
  coHeld?: Iterable<[string, { reason?: string, issuer?: string, record?: IssuerRecord }]>
  window: unknown
}
export interface ListsRead {
  chains: Partial<Record<ChainId, ChainRead>>
  missing: string[]
  staleCo: { chain: string, issuer: string }[]
  /** When each chain's issuer list was read (epoch ms): the time of a multiplier no reading carries. */
  listReadAt: Partial<Record<ChainId, number | null>>
}

export interface Reference { kind: string, pricePerToken: number, updatedAt: string | null, ageS: number | null }
/** One token of the comparison. Each null number has its sentence beside it. */
export interface TokenFacts {
  issuer: IssuerId
  chain: ChainId
  symbol: string
  address: string
  paused: string[]
  halted: boolean
  /** Shares one token stands for, and when that was read. */
  multiplier: number | null
  multiplierAt: string | null
  /** What it was when the pool was read, when the issuer's list has changed it since. */
  multiplierWas: number | null
  multiplierPending: number | null
  multiplierPendingAt: string | null
  /** The announced change was due already, and the list still names the number before it. */
  multiplierDue: boolean
  /** The list neither announces a change nor says there is none. */
  pendingUnsaid: boolean
  pricePerToken: number | null
  pricePerShare: number | null
  priceWhy: string | null
  liquidityUsd: number | null
  /** When the pool was read: the time of the price, the liquidity and the gap. */
  readAt: string | null
  reference: Reference | null
  /** The pool's price over this issuer's own reference, a fraction. */
  gap: number | null
  gapWhy: string | null
  /** What the hour of the day does to the gap (evm/core/stocks/market-block.mjs, in plainer words); null in the regular session. */
  marketNote: string | null
}
/** One issuer's side: its tokens of the stock, or in words why there is none. */
export interface Side { issuer: IssuerId, chain: ChainId, tokens: TokenFacts[], why: string | null }
export interface Comparison {
  ticker: string
  name: string | null
  isin: string | null
  /** 'same': one ISIN. 'different': the ticker names two securities. 'unconfirmed': a list gives no ISIN to match by. */
  identity: 'same' | 'different' | 'unconfirmed'
  sides: readonly [Side, Side]
  /** A price of one share now on both sides, of the same share. */
  live: boolean
  /** What is missing, one sentence each; empty when `live`. */
  missing: string[]
  /** Other issuers' tokens of the stock, which carry no price read here. */
  others: { symbol: string, issuer: string, chain: string }[]
  /** The US market now, in a sentence. */
  market: string
}

/** The two sides, in the order shown. */
const SIDES: readonly { issuer: IssuerId, chain: ChainId }[] = [{ issuer: 'coinbase', chain: 'base' }, { issuer: 'robinhood', chain: 'robinhood' }]
/** A pool read longer ago than this is not the pool now: two of the recorder's runs, as on the board and in the matrix. */
export const STALE_S = 1800
/** How far ahead of the clock a time may be, two clocks never agreeing exactly. */
export const AHEAD_S = 120
/** Whether a moment can be when something was read: there, readable, and not ahead of the clock. */
const canBe = (iso: string | null | undefined, now: number): iso is string => iso != null && Date.parse(iso) <= now + AHEAD_S * 1000

const blockOf = marketBlock as unknown as (now: number, o: { referenceUpdatedAt: string | null }) => { session: string, reference_frozen_since: string | null }
const chainName = (c: string): string => (CHAIN_LABEL as Record<string, string>)[c] ?? c
const issuerName = (i: string): string => (ISSUER_LABEL as Record<string, string>)[i] ?? i

/** Refusals that are about the issuer's figure alone: the pool's price stands, only the gap does not. */
const REFERENCE_ONLY: Readonly<Record<string, string>> = {
  no_reference: 'The issuer publishes no price for this token right now, so there is nothing to measure the pool against.',
  reference_spread_wide: 'The issuer\'s bid and ask are too far apart right now for the point halfway between them to mean much.',
}
/** Refusals that say the pool gives no price to rely on. */
const POOL: Readonly<Record<string, string>> = {
  not_minted: 'The token is on the issuer\'s list, but none of it exists on this chain yet.',
  no_readings: 'No pool of this token has been read yet.',
  pairs_unavailable: 'The pools could not be read at the last attempt.',
  no_pairs: 'No pool trades this token.',
  no_eligible_pool: 'It has a pool, but none with enough money in it to take a price from.',
  sources_disagree: 'Two sources gave different prices for its largest pool, so neither is shown.',
  implausible_vs_reference: 'Its largest pool shows a price that cannot be this token\'s, so it is not shown.',
  pools_disagree: 'Its largest pool disagrees with its other pools, so its price is not shown.',
  pool_frozen: 'Nobody has traded in its largest pool for hours while the issuer\'s price moved, so its price is not shown.',
}
const STALE = 'The last reading of its pool is more than half an hour old, so its price is not shown as the price now.'
const NO_TIME = 'The time of its last reading is missing or cannot be right, so its price is not shown.'
const NO_REFERENCE_TIME = 'The time of the issuer\'s price is missing or cannot be right, so the pool is not measured against it.'
const CHANGED = 'The number of shares in one token has changed, so the price of one share waits for the next reading.'
const UNKNOWN = 'Its pool price did not pass our checks, so it is not shown.'
/** Every refusal this file can put in words, for the test that holds it to the recorder's own list. */
export const REFUSALS_IN_WORDS: ReadonlySet<string> = new Set([...Object.keys(REFERENCE_ONLY), ...Object.keys(POOL)])

/** Whether two numbers of shares per token are one number, but for the last digits of a fraction. */
const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.abs(b)

/** The price of one share, from the price of one token and the shares it stands for; null when either is unknown. */
export function perShare (pricePerToken: number | null, multiplier: number | null): number | null {
  if (pricePerToken == null || multiplier == null || !Number.isFinite(pricePerToken) || !Number.isFinite(multiplier) || multiplier <= 0) return null
  return pricePerToken / multiplier
}

/** What venueOf returns of the fields read here. */
interface Venue {
  multiplier: number | null
  reference_kind: string | null
  reference_price_usd: number | null
  reference_updated_at: string | null
  reference_age_s: number | null
  dex_price_usd: number | null
  liquidity_usd: number | null
  premium: number | null
  premium_refused: string | null
  observed_at: string | null
  stale: boolean
}

function factsOf (side: { issuer: IssuerId, chain: ChainId }, r: IssuerRecord, read: ListsRead, now: number): TokenFacts {
  const window = read.chains[side.chain]?.window
  const v = venueOf(side.chain, r, window, now, STALE_S) as Venue
  const latest = (window as { byToken?: Map<string, { latest?: { multiplier?: number | null, reference?: { halted?: boolean | null } } }> } | null)?.byToken?.get(r.address)?.latest
  const timed = latest != null && canBe(v.observed_at, now)
  const refused = v.premium == null ? v.premium_refused ?? 'unknown' : null
  // The pool's price is shown only when nothing but the issuer's figure was wrong: a refusal not known here shows none.
  const priceOk = v.dex_price_usd != null && v.dex_price_usd > 0
  const poolWhy = latest != null && !timed ? NO_TIME : v.stale ? STALE : refused == null || Object.hasOwn(REFERENCE_ONLY, refused) ? (priceOk ? null : UNKNOWN) : POOL[refused] ?? UNKNOWN
  const pricePerToken = poolWhy == null ? v.dex_price_usd : null
  const figure = v.reference_price_usd != null && v.reference_price_usd > 0 && v.reference_kind != null
  const reference: Reference | null = figure && canBe(v.reference_updated_at, now)
    ? { kind: v.reference_kind as string, pricePerToken: v.reference_price_usd as number, updatedAt: v.reference_updated_at, ageS: v.reference_age_s }
    : null
  // The reading's shares per token go with its price. A list read since that names another number (a split) makes that
  // price per share wrong by the whole ratio, so there is none until the pool is read again. So does an announced change
  // whose time has passed while the list still names the old number.
  const listed = r.multiplier, readMultiplier = timed ? latest?.multiplier ?? null : null
  const changed = listed != null && readMultiplier != null && !same(listed, readMultiplier)
  const multiplier = changed ? listed : readMultiplier ?? listed
  const pending = r.multiplier_pending != null && (multiplier == null || !same(r.multiplier_pending, multiplier)) ? r.multiplier_pending : null
  const due = pending != null && r.multiplier_pending_at != null && Date.parse(r.multiplier_pending_at) <= now
  const pricePerShare = changed || due ? null : perShare(pricePerToken, multiplier)
  const gap = pricePerToken != null && reference != null ? v.premium : null
  const listAt = read.listReadAt[side.chain]
  return {
    ...side, symbol: r.symbol, address: r.address, paused: (r.paused ?? []).map(String).filter(Boolean), halted: latest?.reference?.halted === true,
    multiplier, multiplierAt: readMultiplier != null && !changed ? v.observed_at : listAt != null && Number.isFinite(listAt) ? new Date(listAt).toISOString() : null,
    // A reading that already carries the announced number is newer than the list, not what the token was before.
    multiplierWas: changed && !(due && readMultiplier != null && same(pending, readMultiplier)) ? readMultiplier : null,
    multiplierPending: pending,
    multiplierPendingAt: r.multiplier_pending_at != null && Number.isFinite(Date.parse(r.multiplier_pending_at)) ? r.multiplier_pending_at : null,
    multiplierDue: due,
    pendingUnsaid: r.multiplier_pending == null && r.multiplier_pending_none !== true,
    pricePerToken, pricePerShare,
    priceWhy: poolWhy ?? (changed || due ? CHANGED : pricePerShare == null ? 'The issuer\'s list does not say how many shares one token stands for, so a price per share cannot be worked out.' : null),
    liquidityUsd: pricePerToken != null ? v.liquidity_usd : null, readAt: timed ? v.observed_at : null,
    reference, gap,
    gapWhy: gap != null ? null : poolWhy ?? (figure && reference == null ? NO_REFERENCE_TIME : refused != null ? REFERENCE_ONLY[refused] ?? UNKNOWN : REFERENCE_ONLY.no_reference ?? UNKNOWN),
    marketNote: hourNote(now, v.reference_updated_at),
  }
}

/** What the hour does to a gap, in plain words: the block's own cases, without its trade words. */
function hourNote (now: number, referenceUpdatedAt: string | null): string | null {
  const b = blockOf(now, { referenceUpdatedAt })
  if (b.session === 'regular') return null
  if (b.session === 'unknown') return 'Whether the US market is open right now is not known here.'
  return b.reference_frozen_since != null
    ? 'The US market is not in its regular hours. The issuer\'s price has stood still while people kept trading the token, so some distance between the two is ordinary.'
    : 'The US market is not in its regular hours, but the issuer is still updating its price.'
}

/** The US market now. Outside its regular hours the issuers' figures stand still or move little, and it is said. */
export function marketSentence (now: number): string {
  const s = usEquitySession(now) as { session: string, reason: string, holiday: string | null }
  const tail = 'People still trade the tokens, but an issuer\'s own price may be hours or days old.'
  if (s.session === 'regular') return 'The US market is open.'
  if (s.session === 'pre') return `The US market is not open yet: it is in its pre-market hours. ${tail}`
  if (s.session === 'post') return `The US market has closed for the day: it is in its after-hours trading. ${tail}`
  if (s.session === 'closed') return `The US market is closed${s.reason === 'weekend' ? ' for the weekend' : s.holiday ? ` (${s.holiday})` : ' for the night'}. ${tail}`
  return 'Whether the US market is open right now is not known here.'
}

/** Why an issuer's side has no token to show. */
function whyNone (side: { issuer: IssuerId, chain: ChainId }, ticker: string, isin: string | null, read: ListsRead): string {
  const who = issuerName(side.issuer), where = chainName(side.chain), chain = read.chains[side.chain]
  if (!chain) return `${who}'s list on ${where} was not read lately, so whether it has a token of this stock is not known right now.`
  const held = (chain.raw ?? []).some((r) => chain.held.has(r.address) && (tickerOf(r) === ticker || (isin != null && r.isin === isin)))
  if (held) return `${who}'s list on ${where} names a token of this stock, but it is new or not confirmed on the chain yet, so it is not shown here.`
  return `${who}'s list on ${where} has no token of this stock.`
}

/** The comparison of a known ticker (resolveTicker has named it). */
export function comparisonOf (ticker: string, read: ListsRead, now: number): Comparison {
  const listed = SIDES.map((s) => ({ side: s, records: (read.chains[s.chain]?.trusted ?? []).filter((r) => r.issuer === s.issuer) }))
  const named = listed.flatMap((l) => l.records.filter((r) => tickerOf(r) === ticker))
  const isins = [...new Set(named.map((r) => r.isin ?? null))]
  const identity: Comparison['identity'] = isins.filter((i) => i != null).length > 1 ? 'different' : isins.includes(null) && named.length > 1 ? 'unconfirmed' : 'same'
  const isin = identity === 'same' ? isins[0] ?? null : null
  // By ISIN, so a token another issuer lists under its own symbol joins; a token with no ISIN stands by its ticker alone.
  const sides = listed.map(({ side, records }): Side => {
    const mine = records.filter((r) => (identity === 'same' && isin != null ? r.isin === isin : tickerOf(r) === ticker))
    const tokens = identity === 'same' ? mine.map((r) => factsOf(side, r, read, now)) : []
    return { ...side, tokens, why: mine.length ? null : whyNone(side, ticker, isin, read) }
  }) as [Side, Side]
  const versions = versionsOf({ ticker, chains: read.chains, now, staleS: STALE_S }) as { symbol: string, issuer: string, chain: string, name: string | null, status: string }[]
  const priced = (s: Side): boolean => s.tokens.some((t) => t.pricePerShare != null)
  const live = identity === 'same' && sides.every(priced)
  const missing: string[] = []
  if (identity === 'different') missing.push(`The two lists use the letters ${ticker} for two different securities (their ISINs differ), so their tokens are not compared.`)
  else if (identity === 'unconfirmed') missing.push(`One of the lists gives no security number (ISIN) for ${ticker}, so it is not certain that the two tokens follow the same share, and they are not compared.`)
  else if (!live) for (const s of sides) if (!priced(s)) missing.push(s.why ?? s.tokens.map((t) => `${t.symbol} on ${chainName(t.chain)} has no price here. ${t.priceWhy ?? UNKNOWN}`).join(' '))
  return {
    ticker, name: shareName(versions), isin, identity, sides, live, missing,
    others: versions.filter((v) => v.status !== 'held' && !SIDES.some((s) => s.issuer === v.issuer)).map(({ symbol, issuer, chain }) => ({ symbol, issuer, chain })),
    market: marketSentence(now),
  }
}

/** What a word in the address names: a ticker, a ticker under another spelling, nothing, or nothing that can be told now. */
export type Word =
  | { is: 'ticker', ticker: string }
  | { is: 'moved', ticker: string }
  | { is: 'unknown' }
  | { is: 'unread', lists: string }

/**
 * The same rule as the ticker page: any case, or an issuer's symbol (NVDAc), moves to the ticker in capitals. A word no
 * list names is unknown only when every list was read; with one unread it may be that list's own.
 */
export function wordOf (word: string, read: ListsRead): Word {
  const could = /^[A-Za-z0-9.-]{1,16}$/.test(word)
  const ticker = could ? resolveTicker(read.chains, word) as string | null : null
  if (ticker != null) return { is: ticker === word ? 'ticker' : 'moved', ticker }
  const unread = uncheckedWords(read.missing, read.staleCo) as string[]
  return could && unread.length ? { is: 'unread', lists: unread.join(' and ') } : { is: 'unknown' }
}
