// Types for @proofofstock/guard (written by hand; the package has no build step).

export type Chain = 'base' | 'robinhood'

export interface ListProof {
  issuer: 'coinbase' | 'robinhood'
  source: string | null
  addresses: number
  /** SHA-256 hex of the list's addresses, lowercase, sorted, one per line */
  addresses_sha256: string
  /** "sha256:<hex>", the canonical list hash the archive uses */
  registry_hash: string
  reproduce: string | null
  reproduce_unavailable: string | null
  read_at: string | null
  stale: boolean
  ledger: string
  list_url?: string | null
  addresses_url?: string | null
  note: string
}

export interface VerifyBody {
  listed: boolean
  registries_checked: string[]
  chain: Chain
  address: string
  issuer: string | null
  symbol: string | null
  name: string | null
  isin: string | null
  minted: boolean | null
  listed_on_other_chain: { chain: Chain, symbol: string } | null
  impostor: { kinds: string[], imitates_symbol: string | null, listed_address: string | null } | null
  delisted_at: string | null
  registry_age_s: number
  checked_at: string
  passport: string
  list_proof?: ListProof | null
  [key: string]: unknown
}

export interface VerifyResult { status: 'ok' | 'unavailable' | 'error', body: VerifyBody | { error: string } | null }
export interface VerifyManyResult { status: 'ok' | 'unavailable' | 'error', body: { results: VerifyBody[], list_proofs: (ListProof | null)[] } | { error: string } | null }

export interface CrossCheck {
  status: 'match' | 'list_changed' | 'issuer_unavailable' | 'no_recipe'
  address_in_issuer_list: boolean | null
  issuer_sha256: string | null
  /** The symbol the issuer's own list gives the address (0.4.2), when it is on the list and has a ticker's shape. */
  issuer_symbol?: string | null
}

/** What the guard read from Base itself (0.5.0), at the latest block. */
export interface ChainReading {
  block: number
  block_time: string
  /** seconds between the block's time and the guard's clock */
  head_age_s: number
  /** isPaused(feature): true, false, or null when the call did not answer one of them */
  paused: Record<'TRANSFER' | 'MINT' | 'BURN' | 'SEIZE', boolean | null>
  /** Chainlink's L2 sequencer uptime feed: up only an hour after it last came back */
  sequencer: { state: 'up' | 'grace' | 'down' | 'unknown', status_since: string | null }
}

export interface Decision {
  allow: boolean
  /** `paused`: listed, but the issuer has paused TRANSFER, MINT or BURN on chain; never allowed, failOpen or not */
  decision: 'listed' | 'impostor' | 'not_listed' | 'wrong_stock' | 'paused' | 'unknown' | 'invalid_input' | 'policy'
  /** with decision 'policy': which rule refused the buy */
  policy_rule?: PolicyRule
  /** with policy_rule 'max_gap': over_limit, or why the gap could not be held (gap_unknown, gap_stale, reference_frozen) */
  gap_reason?: 'over_limit' | 'gap_unknown' | 'gap_stale' | 'reference_frozen'
  /** with a policy's maxGapPct: the gap the decision was held to (premium is a fraction, limit_pct a percent) */
  gap?: { premium: number | null, limit_pct: number, observed_at?: string | null, reference_frozen_since?: string, premium_refused?: string | null, rate_limited?: true }
  /** true when a buy above the policy's approveAboveUsd was approved through createGuard({ approve }) */
  approved?: boolean
  /** with a policy, on an allow: the hold on the day's dollars this buy took; pass it to recordBuy or releaseBuy */
  hold_id?: string
  reason: string
  /** On an impostor only: the issuer's contract, lowercase, and only when the guard found it on the issuer's own list itself (and, on Base, in the issuer's address form); otherwise null. */
  use_instead: string | null
  verify: VerifyBody | { error: string } | null
  cross_check?: CrossCheck
  /** on Base, for a decision that would allow a buy: what the chain said, or why it could not say */
  onchain?: ChainReading | { error: string }
}

export interface GuardOptions {
  /** default https://proofofstock.com */
  endpoint?: string
  fetchImpl?: typeof fetch
  /** per request, default 8000 */
  timeoutMs?: number
  /** allow a buy when the registry cannot be read; default false */
  failOpen?: boolean
  /** a listed answer from a list read longer ago is unknown; default 900 */
  maxRegistryAgeS?: number
  /** also read the issuer's own list and require the address on it; default true outside a browser, false in one */
  crossCheck?: boolean
  /** on Base, read the token's pause and the sequencer from the chain before allowing a buy; default true */
  chainCheck?: boolean
  /** the Base JSON-RPC the chain is read from; default https://mainnet.base.org */
  rpcUrl?: string
  retryDelayMs?: number
  /** the clock, for tests (ms) */
  now?: () => number
  /** a spending policy: a local layer under the on-chain limit, never in place of it */
  policy?: Policy
  /** asked for a buy above policy.approveAboveUsd, after the registry allowed it; true only once a human said yes */
  approve?: (buy: { chain: Chain, tokenAddress: string, symbol: string | null, usd: number, spentLast24hUsd: number }) => Promise<boolean> | boolean
}

export interface Policy {
  maxPerBuyUsd: number
  maxPerDayUsd: number
  allowTickers?: string[]
  denyTickers?: string[]
  approveAboveUsd?: number
  /** in percent (3 = 3%), above 0, at most 100: refuse a buy whose on-chain price is further than this from the issuer's
   *  reference, either way (the passport's latest.premium). Fails closed: a gap unknown, stale or against a frozen
   *  reference is refused too, policy_rule 'max_gap' with its gap_reason. One more request per buy (/api/passport). */
  maxGapPct?: number
}
export type PolicyRule = 'no_amount' | 'ticker_denied' | 'ticker_not_allowed' | 'max_per_buy' | 'max_per_day' | 'needs_approval' | 'max_gap'

export interface BuyRequest {
  chain: Chain
  tokenAddress: string
  claimedSymbol?: string
  /** the buy's dollars: required when the guard has a policy */
  usd?: number
  /** dollars already spent in the last 24 hours by the caller's own record (added to what recordBuy was told) */
  spentLast24hUsd?: number
}

export interface Guard {
  verify (chain: Chain, address: string): Promise<VerifyResult>
  verifyMany (chain: Chain, addresses: string[]): Promise<VerifyManyResult>
  beforeBuy (p: BuyRequest): Promise<Decision>
  beforeBuyMany (chain: Chain, tokens: { tokenAddress: string, claimedSymbol?: string, usd?: number }[], options?: { spentLast24hUsd?: number }): Promise<Decision[]>
  /** tell the guard a buy went through, for the policy's rolling 24 hours (in memory, this process only). at is in milliseconds
   *  (Date.now()) and never earlier than now; with hold, the larger of usd and the held dollars counts. */
  recordBuy (buy: { usd: number, at?: number, hold?: string | null }): void
  /** an allowed buy that will not be made: its held dollars go back to the day; true when a hold was released */
  releaseBuy (decisionOrHoldId: Decision | string): boolean
  /** the policy in force, checked and frozen, or null */
  readonly policy: Readonly<Policy> | null
  /** the token's pause and Base's sequencer at the latest block; never throws */
  readChain (tokenAddress: string): Promise<ChainReading | { error: string }>
}

/** A policy checked and frozen; throws a code (policy_unknown_key, policy_bad_max_per_buy, ...) on anything off. */
export function normalizePolicy (policy: Policy): Readonly<Policy>
/** The stricter of two policies: merging only ever tightens. */
export function tighterPolicy (a: Readonly<Policy> | null, b: Readonly<Policy> | null): Readonly<Policy> | null
/** One buy held to a policy, approval aside. */
export function policyCheck (policy: Readonly<Policy>, buy: { ticker?: string | null, usd: number, spentUsd?: number, totalUsd?: number | null }): { ok: true } | { ok: false, rule: Exclude<PolicyRule, 'needs_approval' | 'max_gap'>, why: string }
/** True when a buy of `usd` needs the user's approval under the policy. */
export function needsApproval (policy: Readonly<Policy> | null, usd: number): boolean
/** The policy's day, in ms: a rolling 24 hours. */
export const POLICY_DAY_MS: number
/** How long an allowed buy holds its dollars against the day before recordBuy or releaseBuy, in ms: the whole day (24 h). An allow nobody records or releases counts as spent. */
export const POLICY_HOLD_MS: number
/** With a policy's maxGapPct: the oldest reading of the gap a buy is held to, in seconds (1800). */
export const GAP_READING_MAX_AGE_S: number

export const VERSION: string
export const DEFAULT_ENDPOINT: string
export const MAX_BATCH: number
export function createGuard (options?: GuardOptions): Guard
export function addressesSha256 (addresses: string[]): Promise<string>
export function checkListProof (proof: ListProof | null | undefined, options?: { address?: string | null, fetchImpl?: typeof fetch, timeoutMs?: number }): Promise<CrossCheck>
/** Whose list decides on each chain: by the chain, never by an answer. */
export const ISSUER_OF: Readonly<{ base: 'coinbase', robinhood: 'robinhood' }>
/** The address start every issuer token has on that chain (Base only; Robinhood has none). Pinned. */
export const ISSUER_ADDRESS_PREFIX: Readonly<{ base: string }>
/** The only shape a symbol from an answer is repeated in: a ticker as the issuers write them (NVDAc, BRK.B). */
export const SYMBOL: RegExp
/** How long the guard keeps an issuer list it read itself, in ms. */
export const ISSUER_LIST_TTL_MS: number
/** The server's no-verdict reasons that mean the chain contradicts the issuer's list: never bought, failOpen or not. Read-only: add, delete and clear throw. */
export const CONTRADICTED: ReadonlySet<string>
/** The fetch options every read of the guard carries: no HTTP cache, no redirect followed. */
export const FETCH_FRESH: Readonly<{ cache: 'no-store', redirect: 'error' }>
/** How long a failed read of an issuer's list is kept, in ms. */
export const ISSUER_FAIL_TTL_MS: number
/** Pages of an issuer's list the guard follows. */
export const ISSUER_MAX_PAGES: number
/** The issuer's list as the guard reads it itself: lowercase addresses and their SHA-256, or null when unreadable. */
export function readIssuerList (issuer: 'coinbase' | 'robinhood', options?: { fetchImpl?: typeof fetch, timeoutMs?: number }): Promise<{ list: Set<string> | null, sha: string | null, symbols: Map<string, string> | null, navs?: Map<string, number> }>
/** The Base JSON-RPC the guard reads by default. */
export const BASE_RPC: string
/** The selector of a B20 token's isPaused(uint8 feature). */
export const IS_PAUSED: string
/** B20's PausableFeature enum, in order: TRANSFER 0, MINT 1, BURN 2, SEIZE 3. */
export const PAUSE_FEATURES: readonly ['TRANSFER', 'MINT', 'BURN', 'SEIZE']
/** The features whose pause refuses a buy (SEIZE is the issuer's tool, not a stop of the token). */
export const PAUSE_REFUSES: readonly ['TRANSFER', 'MINT', 'BURN']
/** Chainlink's Base L2 sequencer uptime feed (proxy). */
export const SEQUENCER_FEED: string
/** Seconds after the sequencer comes back up before prices count as current: 3600. */
export const SEQUENCER_GRACE_S: number
/** A latest block older than this many seconds means the chain could not say: 120. */
export const HEAD_STALE_S: number
/** The most bytes of any one answer the guard reads: 8 MiB. */
export const MAX_BODY_BYTES: number
/** An answer's JSON, read up to `max` bytes (default MAX_BODY_BYTES); a larger one throws. */
export function readJsonCapped (r: Response | { json(): Promise<unknown> }, max?: number): Promise<any>
