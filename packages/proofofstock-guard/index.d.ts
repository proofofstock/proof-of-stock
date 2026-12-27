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
  /** when the issuer delisted it. A listed answer carrying a delisting time already passed (or one that cannot be read) is
   *  refused, reason_code 'delisted', whatever failOpen says (0.6.6) */
  delisted_at: string | null
  /** the stock's own ticker, when the answer gives it: the policy's lists then hold this alone (0.6.6) */
  underlying_symbol?: string | null
  registry_age_s: number
  checked_at: string
  passport: string
  list_proof?: ListProof | null
  [key: string]: unknown
}

export interface VerifyResult { status: 'ok' | 'unavailable' | 'rate_limited' | 'no_verdict' | 'error', body: VerifyBody | { error: string } | null }
export interface VerifyManyResult { status: 'ok' | 'unavailable' | 'rate_limited' | 'no_verdict' | 'error', body: { results: VerifyBody[], list_proofs: (ListProof | null)[] } | { error: string } | null }

/** Why the issuer's own source counts as unread (0.6.9). */
export type SourceDown = 'registry_unavailable' | 'no_list_proof' | 'stale' | 'too_old' | 'unknown_age' | 'cross_check_throttled' | 'cross_check_unavailable' | 'cross_check_no_recipe'

export interface CrossCheck {
  status: 'match' | 'list_changed' | 'issuer_unavailable' | 'no_recipe'
  address_in_issuer_list: boolean | null
  issuer_sha256: string | null
  /** The symbol the issuer's own list gives the address (0.4.2), when it is on the list and has a ticker's shape. */
  issuer_symbol?: string | null
  /** With issuer_unavailable (0.6.9): true when the issuer answered 429. */
  throttled?: boolean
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

/** What the guard read on Robinhood Chain itself (0.7.0), at the latest block: the token's own paused(). */
export interface RobinhoodChainReading {
  block: number
  block_time: string
  /** seconds between the block's time and the guard's clock */
  head_age_s: number
  /** paused(): true, false, or null when the call did not answer one word, 0 or 1 */
  paused: boolean | null
}

/** Robinhood's own word on the token (0.7.0), from its asset and price lists read for this decision. */
export interface RobinhoodIssuerReading {
  symbol: string | null
  /** the asset's status; only ASSET_STATUS_ACTIVE is bought; null when the list gave none */
  status: string | null
  multiplier: number | null
  /** the pending multiplier: null when none is pending (Robinhood writes ""); undefined when the list gave one the guard could not read */
  pending?: number | null
  /** true when any quote for the token says halted; false only when exactly one current quote says not halted; else null */
  halted: boolean | null
  /** whether Robinhood's asset list, read now, has the token on Robinhood Chain; null when it was not read */
  on_asset_list: boolean | null
  /** why a list was not read (down, not the shape, dated too far from the clock); empty when both were */
  errors: string[]
}

export interface Decision {
  allow: boolean
  /** `paused`: listed, but the issuer has paused TRANSFER, MINT or BURN on chain; never allowed, failOpen or not */
  decision: 'listed' | 'impostor' | 'not_listed' | 'wrong_stock' | 'paused' | 'unknown' | 'invalid_input' | 'policy'
  /** a stable code for why (0.6.6): listed, impostor, not_listed, wrong_stock, paused, invalid_input, the policy_rule, or for
   *  unknown one of no_list_proof, list_stale, list_too_old, issuer_list_unconfirmed, not_on_issuer_list, identity_unreadable,
   *  issuer_names_other, issuer_contradicts, prefix_mismatch, other_issuer, other_issuer_list, registry_unavailable,
   *  rate_limited, no_verdict (0.7.2: a 200 with no JSON verdict in it, an outage that failOpen decides), malformed, factory_conflict, issuer_prefix_mismatch, chain_unreadable, head_ahead, head_stale,
   *  sequencer_down, sequencer_grace, sequencer_unknown, pause_unread, newly_listed, listing_burst, chain_unconfirmed (0.6.9), delisted (also on not_listed, when the answer says
   *  when). The reason text may change; this does not. */
  reason_code?: ReasonCode
  /** what to do with it (0.6.6): buy_ok for an allow, otherwise its code's action (REASON_CODES) */
  action?: ReasonAction
  /** with decision 'policy': which rule refused the buy */
  policy_rule?: PolicyRule
  /** with policy_rule 'max_gap': over_limit, or why the gap could not be held (gap_unknown, gap_stale, reference_frozen) */
  gap_reason?: 'over_limit' | 'gap_unknown' | 'gap_stale' | 'reference_frozen'
  /** with a policy's maxGapPct: the gap the decision was held to (premium is a fraction, limit_pct a percent) */
  gap?: { premium: number | null, limit_pct: number, observed_at?: string | null, reference_frozen_since?: string, premium_refused?: string | null, rate_limited?: true }
  /** true when a buy above the policy's approveAboveUsd was approved through createGuard({ approve }) */
  approved?: boolean
  /** when the policy asked a human (approveAboveUsd): yes, no, error (approve threw), or unavailable (no approve given) */
  approval?: 'yes' | 'no' | 'error' | 'unavailable'
  /** with a policy, on an allow: the hold on the day's dollars this buy took; pass it to recordBuy or releaseBuy */
  hold_id?: string
  /** With decision 'unknown' and allow false (0.6.9): which issuer source could not be read. Never bought, whatever failOpen says. */
  source_down?: SourceDown
  reason: string
  /** On an impostor only: the issuer's contract, lowercase, and only when the guard found it on the issuer's own list itself (and, on Base, in the issuer's address form); otherwise null. */
  use_instead: string | null
  verify: VerifyBody | { error: string } | null
  cross_check?: CrossCheck
  /** for a decision that would allow a buy, what the chain said, or why it could not say: Base (0.5.0), Robinhood Chain (0.7.0) */
  onchain?: ChainReading | RobinhoodChainReading | { error: string }
  /** on Robinhood Chain, for a decision that would allow a buy: Robinhood's status, multiplier and halt, or why they could not be read (0.7.0) */
  issuer?: RobinhoodIssuerReading | { error: string }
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
  /** read the chain before allowing a buy; default true. Base: the token's pause and the sequencer. Robinhood Chain (0.7.0):
   *  the token's paused() and the head's age, and Robinhood's own status, pending multiplier and isTradingHalt */
  chainCheck?: boolean
  /** the Base JSON-RPC the chain is read from; default https://mainnet.base.org */
  rpcUrl?: string
  /** the Robinhood Chain JSON-RPC paused() is read from (0.7.0); default https://rpc.mainnet.chain.robinhood.com */
  robinhoodRpcUrl?: string
  retryDelayMs?: number
  /** the clock, for tests (ms) */
  now?: () => number
  /** a spending policy: a local layer under the on-chain limit, never in place of it */
  policy?: Policy
  /** asked for a buy above policy.approveAboveUsd, after the registry allowed it; true only once a human said yes */
  approve?: (buy: { chain: Chain, tokenAddress: string, symbol: string | null, usd: number, spentLast24hUsd: number }) => Promise<boolean> | boolean
  /** the decision journal (0.6.6): a ring of `size` records in memory (default JOURNAL_SIZE), and with `path` a local JSONL
   *  file (Node only), rotated before it passes `maxBytes` with `keep` older files. `false` keeps no ring. Never the network. */
  journal?: false | { size?: number, path?: string, maxBytes?: number, keep?: number }
  /** called with each journal record, after the decision is made; what it throws or rejects never changes a decision */
  onDecision?: (record: JournalRecord) => unknown
}

/** One beforeBuy or beforeBuyMany outcome as the journal keeps it: the question and the answer's codes, never reason text,
 *  a verify body, a URL or a wallet (the guard is given none). */
export interface JournalRecord {
  at: string
  kind: 'beforeBuy' | 'beforeBuyMany'
  chain: Chain | null
  token: string | null
  /** the verified symbol, or the one claimed, in ticker form only */
  symbol: string | null
  usd: number | null
  allow: boolean
  /** the decision, or 'error' when the call threw */
  decision: Decision['decision'] | 'error'
  /** the decision's reason_code, or 'error' */
  code: ReasonCode | 'error' | null
  /** the decision's action; ask_again_later when the call threw */
  action: ReasonAction
  policy_rule: PolicyRule | null
  gap_reason: Decision['gap_reason'] | null
  /** allowed although it could not be checked, because failOpen is set */
  fail_open: boolean
  hold_id: string | null
  /** whether a human was asked and what they said; null when nobody was asked */
  human: Decision['approval'] | null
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
  /** the journal's records, oldest first (copies); flush() waits for the file, failures() counts records not written */
  journal: { (): JournalRecord[], flush (): Promise<void>, failures (): number }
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
/** The issuers that write a token as its stock's ticker plus a c (Coinbase: NVDAc). A deny list widens to that suffix for them alone. */
export const SUFFIX_C_ISSUERS: ReadonlySet<string>
/** The stock a token is, as a list ticker (0.6.6): `underlying` when it is a ticker; else, for an issuer in SUFFIX_C_ISSUERS,
 *  the symbol without a lower-case c after an upper-case ticker (NVDAc is NVDA); else the symbol in upper case (BAC is BAC).
 *  With no issuer (a claim), the symbol is read as a list entry is (NVDAc is NVDA, nvdac is NVDAC). Null when nothing is given. */
export function underlyingOf (symbol: string | null | undefined, from?: { issuer?: string | null, underlying?: string | null }): string | null
/** Both lists match underlyingOf(ticker, { issuer, underlying }) (0.6.6); a deny also covers an upper-case ticker plus a lower-case
 *  c from any issuer as the ticker without the c (fails closed), unless `underlying` is given. BA never denies BAC, BAC never Coinbase's BAc. */
export function policyCheck (policy: Readonly<Policy>, buy: { ticker?: string | null, usd: number, spentUsd?: number, totalUsd?: number | null, issuer?: string | null, underlying?: string | null }): { ok: true } | { ok: false, rule: Exclude<PolicyRule, 'needs_approval' | 'max_gap'>, why: string }
/** True when a buy of `usd` needs the user's approval under the policy. */
export function needsApproval (policy: Readonly<Policy> | null, usd: number): boolean
/** The policy's day, in ms: a rolling 24 hours. */
export const POLICY_DAY_MS: number
/** How long an allowed buy holds its dollars against the day before recordBuy or releaseBuy, in ms: the whole day (24 h). An allow nobody records or releases counts as spent. */
export const POLICY_HOLD_MS: number
/** Records the journal keeps in memory by default (1000). */
/** What a caller does with a decision (0.6.6). */
export type ReasonAction = 'buy_ok' | 'do_not_buy' | 'ask_human' | 'ask_again_later'
/** Every reason_code a decision can carry, closed (0.6.6). Shared with the server's check_before_buy where the meaning is the same. */
export type ReasonCode =
  | 'listed'
  | 'impostor' | 'not_listed' | 'wrong_stock' | 'paused' | 'delisted' | 'invalid_input' | 'prefix_mismatch' | 'other_issuer'
  | 'halted' | 'issuer_inactive' | 'multiplier_pending'
  | 'other_issuer_list' | 'not_on_issuer_list' | 'identity_unreadable' | 'issuer_names_other' | 'issuer_contradicts' | 'malformed'
  | 'factory_conflict' | 'issuer_prefix_mismatch'
  | 'no_amount' | 'max_per_buy' | 'max_per_day' | 'ticker_denied' | 'ticker_not_allowed' | 'max_gap' | 'needs_approval'
  | 'registry_unavailable' | 'rate_limited' | 'no_verdict' | 'no_list_proof' | 'list_stale' | 'list_too_old' | 'issuer_list_unconfirmed'
  | 'chain_unreadable' | 'head_ahead' | 'head_stale' | 'sequencer_down' | 'sequencer_grace' | 'sequencer_unknown' | 'pause_unread'
  | 'issuer_status_unread'
  | 'newly_listed' | 'listing_burst' | 'chain_unconfirmed' | 'listing_held'
/** Each code with its action when the buy is refused; listed is buy_ok. */
export const REASON_CODES: Readonly<Record<ReasonCode, ReasonAction>>
export const REASON_ACTIONS: readonly ReasonAction[]
/** buy_ok for an allow (failOpen included), otherwise the code's action; do_not_buy for a code not in REASON_CODES. */
export function actionOf (decision: Decision | null | undefined): ReasonAction
/** A journal head (<path>.head) as the guard writes it (0.6.6). */
export interface JournalHead {
  v: 1
  /** sha256 of the last line, and its number; null and -1 before the first */
  last: string | null
  seq: number
  /** sha256 of the genesis line, record 0 */
  genesis: string | null
  /** where the oldest line kept starts: its number and prev; moved only when retention drops a file */
  oldest: { seq: number, prev: string | null }
  /** when the guard rebuilt this head from the files' own lines: its own lost or unreadable, or left behind by a stop */
  rebuilt?: string
}
/** True for a head in the form the guard writes. */
export function journalHeadOk (head: unknown): head is JournalHead
/**
 * Why `verify-journal` (cli.mjs verifyJournal) says a journal does not hold: a closed list, one per FAIL line,
 * printed in brackets at its end. Every one exits 1.
 */
export type JournalFailureCode =
  | 'head_missing' | 'head_bad' | 'unreadable' | 'empty' | 'bad_line' | 'torn_end' | 'cut_start' | 'chain_broken'
  | 'out_of_order' | 'end_cut'
export const JOURNAL_FAILURE_CODES: readonly JournalFailureCode[]
/** A line dated before the one above it by at most this (5 min) is a clock step back, a warning; beyond it, out_of_order. */
export const JOURNAL_CLOCK_STEP_MS: number
/** What verifyJournal (cli.mjs) returns: the printed lines, and when it fails, its reason codes (the first, and each once). */
export interface JournalCheck {
  ok: boolean
  lines: string[]
  code: JournalFailureCode | null
  codes: JournalFailureCode[]
}
export const JOURNAL_SIZE: number
/** A journal file is rotated before it passes this, in bytes (5 MiB). */
export const JOURNAL_MAX_BYTES: number
/** Rotated journal files kept (3). */
export const JOURNAL_KEEP: number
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
/** The server's reasons for no verdict on a new listing still in its hold (newly_listed: 6 h; listing_burst: more than K new in one read, 24 h; chain_unconfirmed): never bought, failOpen or not (0.6.9). Read-only: add, delete and clear throw. */
export const NEW_LISTING_HELD: ReadonlySet<string>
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
/** How many times a batch is asked when the node says it has not seen the block a call names yet (the first ask included). */
export const RPC_NOT_SEEN_ATTEMPTS: number
/** Robinhood Chain's public JSON-RPC, the guard's default for paused() there (0.7.0). */
export const ROBINHOOD_RPC: string
/** paused() (OpenZeppelin Pausable) selector, read on Robinhood Chain (0.7.0). */
export const PAUSED: string
/** Robinhood's asset list (status, multipliers, deployments) and price list (isTradingHalt), read on Robinhood Chain (0.7.0). */
export const ROBINHOOD_ASSETS: string
export const ROBINHOOD_PRICES: string
/** The only asset status under which a Robinhood token is bought: ASSET_STATUS_ACTIVE. */
export const ROBINHOOD_ACTIVE: string
/** A Robinhood list dated further than this from the guard's clock (HTTP Date, or the quote's generatedAt) is not read: 300 s. */
export const ROBINHOOD_LIST_MAX_AGE_S: number
/** The most bytes of any one answer the guard reads: 8 MiB. */
export const MAX_BODY_BYTES: number
/** An answer's JSON, read up to `max` bytes (default MAX_BODY_BYTES); a larger one throws. */
export function readJsonCapped (r: Response | { json(): Promise<unknown> }, max?: number): Promise<any>
