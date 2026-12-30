// @ts-check
// apps/stocks-verify-only.mjs: the chains that answer one question alone: is this address on the issuer's own list?
// (evm/core/stocks/chains.mjs verifyOnlyChains: BNB Chain, behind STP_CHAIN_BSC, and Solana, behind STP_CHAIN_SOLANA.)
//
// apps/stocks-web.mjs holds everything else per chain in maps keyed by the price recorder's CHAINS. A chain here is in none
// of them: this module keeps its lists, its holds and its on-chain lock, and answers /verify, the badge and
// verify_stock_tokens for it. Every other route and tool knows the chain as unknown and refuses it, so no price, premium,
// simulation or buy decision can be asked of a chain that has none.
//
// ⚠ THE PRIMARY ISSUER'S LIST DECIDES, exactly as on the other chains: not read lately is no answer (registry
//   unavailable), never "not listed". A co-issuer's list only widens the yes (evm/core/stocks/issuers.mjs).
// ⚠ TWO THINGS TAKE A "LISTED" AWAY and none gives one: the new-listing hold (evm/core/stocks/listing-hold.mjs), and the
//   consistency lock (evm/core/stocks/chain-lock.mjs): the contract must be there and carry the list's symbol. Both answer
//   with no verdict. On Solana the lock also asks that the mint's authority is one of the wallets the issuer publishes.
//   That too only holds: anyone can give a mint of their own the issuer's authorities, so a match never lists it.
// ⚠ A TOKEN GONE FROM ONE READ IS NOT GONE YET. The xStocks list comes in pages by number: an asset removed while they
//   are read shifts the next page by one, and a token that is still listed falls between two pages. So the first read,
//   and any read that misses an address the last one had, counts only when a second read names the same addresses. The
//   second read asks for pages of another size, so a page skipped or cut in one is not skipped alike in the other.
// ⚠ ONE LIST, READ ONCE. xStocks' list names every chain it is on. With two chains on it is due for both at once and one
//   pass over its pages serves both, a page at a time: neither the traffic nor the memory of a read doubles.
// ⚠ WHAT THE ANSWER CANNOT SAY IS NAMED (not_available_on_chain), so an empty field is never taken for a clear one: no
//   look-alike list is kept here, so `impostor: null` means not looked at. issuer_listed asks for a human, not for
//   check_before_buy: no buy decision is made on this chain.

import { verifyToken } from '../evm/core/stocks/verify.mjs'
import { heldError } from '../evm/core/stocks/listing-hold.mjs'
import { coverageFields } from '../evm/core/stocks/coverage.mjs'
import { bindingOf } from '../evm/core/stocks/code-fingerprint.mjs'
import { marketBlock } from '../evm/core/stocks/market-block.mjs'
import { codeFields, decisionCodeOf } from '../evm/core/stocks/answer-codes.mjs'
import { withCoListing, coListingOf, coListFreshS, VERIFY_ONLY_ISSUERS } from '../evm/core/stocks/issuers.mjs'
import { normAddress, caselessOf, isCaseChanged, LETTER_CASE_CHANGED } from '../evm/core/stocks/address.mjs'
import { missingCapabilities, verifyOnlyChains } from '../evm/core/stocks/chains.mjs'
import { lockOf, lockDue, LOCK_FRESH_MS, LOCK_REREAD_MS, LOCK_RETRY_MS } from '../evm/core/stocks/chain-lock.mjs'
import { readOndo } from '../evm/core/stocks/registries.mjs'
import { readXstocksOn, readXstocksWallets } from '../evm/core/stocks/xstocks.mjs'
import { mintFactsOf, MINT_FACTS_FRESH_MS } from '../evm/core/stocks/token-2022.mjs'
import { BSC_DESCRIPTOR } from '../evm/chains/bsc/descriptor.mjs'
import { createCoLists } from './stocks-co-issuers.mjs'
import { createListingHold } from './stocks-listing-hold.mjs'
import { createStandings, writeHealth, forgetHealth, healthFile, disputesBefore, fingerprint } from './verify-only-health.mjs'
import { tag5xx, verifyRefusalReason } from './server-5xx-reasons.mjs'
import { readTokenFacts, BSC_NODES } from './evm-token-reader.mjs'
import { readMints } from './solana-mint-reader.mjs'

/** @typedef {import('../evm/core/stocks/chain-lock.mjs').IssuerWallets} IssuerWallets */
/** @typedef {import('../evm/core/stocks/token-2022.mjs').MintFacts} MintFacts */
/** What a chain says of a token beyond the lock's two: on Solana, its mint authority, its state and as of which slot. @typedef {{ mintAuthority?: string | null, facts?: MintFacts | null, slot?: number }} Extra */
/** @typedef {import('../evm/core/stocks/chain-lock.mjs').TokenReading & Extra} TokenReading */
/** @typedef {{ address: string, symbol: string | null, [k: string]: unknown }} ListRecord */
/** @typedef {{ issuer: string, records: ListRecord[], at: number }} FreshList */
/** @typedef {{ status: string, body: Record<string, any> }} VerifyResult */
/** What one node, `by`, said of a token. @typedef {{ exists: boolean, symbol: string | null, by: string } & Extra} Facts */
/**
 * How the tokens of a chain are read for the lock: the facts of each address some node answered for, handed over batch by
 * batch (`onFacts`) and all together at the end. `without` leaves nodes out, by the name they
 * give in `by`; `start` counts over all of them.
 * @typedef {(o: { fetchImpl: typeof fetch, addresses: readonly string[], start: number, without?: readonly string[], onFacts?: (facts: Map<string, Facts>) => void }) => Promise<Map<string, Facts>>} TokenReader
 */
/**
 * chainId: null for a chain with no EVM id. readWallets: the wallets the issuer publishes as its own, where the lock asks a
 * token's mint authority against them. rereadMs: how often a good reading is taken again. factsOf: a listed token's own
 * state for the answer, from its reading, under `chain_facts`.
 * @typedef {object} VerifyOnlyConfig
 * @property {number | null} chainId
 * @property {TokenReader} readTokens
 * @property {(fetchImpl: typeof fetch) => Promise<Set<string>>} [readWallets]
 * @property {number} [rereadMs]
 * @property {(reading: any, now: number) => Record<string, unknown>} [factsOf]
 */

/** How many other nodes are asked about a reading that would change our mind. Two: one bad node of any list cannot be both. */
const OTHERS_ASKED = 2
/** Nodes that disagree for this long, with no two alike in between, are told to the owner: a change on its way through them takes minutes. */
export const SPLIT_LONG_MS = 3 * 3600e3
/** A token the run before left in dispute is asked about every LOCK_RETRY_MS for so long, and then once in CARRIED_PACE_MS: with one node alive it stays open for days. */
export const CARRIED_SOON_MS = 3 * 3600e3
export const CARRIED_PACE_MS = 3600e3
/** So many of its tokens are named in the message, the latest first; the count says how many there are. */
const SPLIT_NAMED = 10
/** Readings of a chain that gives no facts are old here: half of the way from the reread to the hold is gone. */
const READINGS_OLD_MS = (LOCK_REREAD_MS + LOCK_FRESH_MS) / 2
/** The wallets are read every few minutes, and hold every listing once they are a day old. */
const WALLETS_OLD_MS = LOCK_FRESH_MS / 2

/** What each chain here needs beyond its issuers. A chain in the table with no entry here is an error at start. */
/** @type {Readonly<Record<string, VerifyOnlyConfig>>} */
export const VERIFY_ONLY_CONFIG = Object.freeze({
  bsc: Object.freeze({
    chainId: BSC_DESCRIPTOR.chainId,
    readTokens: (/** @type {Parameters<TokenReader>[0]} */ o) => readTokenFacts({ ...o, chainId: BSC_DESCRIPTOR.chainId, nodes: BSC_NODES }),
  }),
  // A sweep is a few calls (a hundred mints in one), and a mint says what a holder wants fresh (paused): read often.
  solana: Object.freeze({
    chainId: null,
    readTokens: readMints,
    readWallets: (/** @type {typeof fetch} */ f) => readXstocksWallets(f, 'solana'),
    rereadMs: 30 * 60e3,
    factsOf: mintFactsOf,
  }),
})

/** @param {number | undefined} ms */
const isoOf = (ms) => (ms === undefined ? null : new Date(ms).toISOString())
/** The page size of the second read of the xStocks list: page edges elsewhere than the first read's. */
const AGAIN_PAGE = 90
/**
 * The list readers, by issuer, as createCoLists calls them: (fetchImpl, { chainId, chain }). Ondo's list is one file.
 * xStocks' is read for all its chains at once: a read asked while one is under way takes its own chain's part of it.
 * @param {readonly string[]} chains
 */
const READERS = (chains) => {
  const mine = chains.filter((c) => VERIFY_ONLY_ISSUERS[c].primary === 'xstocks')
  /** The passes under way: the first read of the list, and the one over other page edges. @type {Map<boolean, ReturnType<typeof readXstocksOn>>} */
  const under = new Map()
  return Object.freeze({
    xstocks: confirmingLosses(async (f, { chain, again = false }) => {
      let pass = under.get(again)
      if (!pass) { pass = readXstocksOn(f, mine, again ? { pageSize: AGAIN_PAGE } : {}).finally(() => { under.delete(again) }); under.set(again, pass) }
      const got = (await pass).get(chain)
      if (!got || got instanceof Error) throw got || new Error('no list was read for this chain')
      return got
    }),
    ondo: readOndo,
  })
}

/**
 * A reader of a list that comes in pages, whose losses are read twice (the header): the first read, and any read without an
 * address the last one had, is taken only when a second read right after it names the same addresses. The second is told so
 * (`again`), to ask for the list over other page edges.
 * @param {(f: typeof fetch, o: { chain: string, again?: boolean }) => Promise<any>} read
 * @returns {(f: typeof fetch, o: { chain: string }) => Promise<any>}
 */
export function confirmingLosses (read) {
  /** The addresses of the last read taken, per chain. @type {Map<string, Set<string>>} */
  const last = new Map()
  const setOf = (/** @type {ListRecord[]} */ rs) => new Set(rs.map((r) => r.address))
  return async (f, o) => {
    let records = /** @type {ListRecord[]} */ (await read(f, o))
    const got = setOf(records), had = last.get(o.chain)
    if (!had || [...had].some((a) => !got.has(a))) {
      // Its addresses are all the second read is held against: two whole lists are never in memory for it.
      records = []
      records = await read(f, { ...o, again: true })
      const again = setOf(records)
      if (again.size !== got.size || [...got].some((a) => !again.has(a))) throw new Error('two reads in a row do not name the same addresses: neither is taken for the list')
    }
    last.set(o.chain, got)
    return records
  }
}

/**
 * The service, or null when no chain is served for verify alone (every switch off): then nothing of it exists.
 * @param {object} o
 * @param {typeof fetch} o.fetchImpl
 * @param {() => number} o.now
 * @param {(m: string) => void} [o.log]
 * @param {string | null} [o.listBase]   where /api/list serves a list by its hash
 * @param {string | null} [o.dir]        where the last good lists and first-seen times are kept across restarts
 * @param {readonly string[]} [o.chains]
 * @param {Readonly<Record<string, VerifyOnlyConfig>>} [o.config]
 * @param {(chains: readonly string[]) => Record<string, any>} [o.readers]  made per service: what the last read held is this service's own
 * @param {(chain: string) => Array<{ chain: string, records: ListRecord[], held?: unknown }>} [o.otherChains]  the other chains' listed records, and the held ones
 * @param {Record<string, string | undefined>} [o.env]
 * @param {() => number} [o.random]  for the node a run begins with
 */
export function createVerifyOnly ({ fetchImpl, now, log = () => {}, listBase = null, dir = null, chains = verifyOnlyChains(), config = VERIFY_ONLY_CONFIG, readers = READERS, otherChains = () => [], env = process.env, random = Math.random }) {
  if (!chains.length) { forgetHealth(dir); return null }
  for (const c of chains) if (!config[c] || !VERIFY_ONLY_ISSUERS[c]) throw new Error(`the chain ${c} is served for verify alone and has no configuration`)
  const has = (/** @type {unknown} */ c) => typeof c === 'string' && chains.includes(c)
  const primaryOf = (/** @type {string} */ c) => /** @type {string} */ (VERIFY_ONLY_ISSUERS[c].primary)

  // No archive on these chains: first seen is kept by the hold itself, and a list seen for the first time waits its window.
  const hold = createListingHold({ roots: {}, primary: {}, now, log, dir, checks: false, env, fetchImpl })
  const lists = createCoLists(/** @type {any} */ ({
    chainIds: Object.fromEntries(chains.map((c) => [c, config[c].chainId])), fetchImpl, now, log, listBase, dir, hold, checkers: {},
    readers: readers(chains), together: ['xstocks'],
    issuersOf: (/** @type {string} */ c) => [primaryOf(c), ...VERIFY_ONLY_ISSUERS[c].co],
  }))

  // ── The consistency lock's readings, in memory: a restart reads them again, and holds every listing until it has. ──
  /** @type {Map<string, Map<string, TokenReading>>} */
  const readings = new Map(chains.map((c) => [c, new Map()]))
  /** @type {Map<string, Map<string, number>>} */
  const tried = new Map(chains.map((c) => [c, new Map()]))
  /**
   * Which node a run begins with: by chance. A count falls in step with the reread time: with one listing held, a run is
   * made every 10 minutes and the whole list read in every third, by the same node of three each time.
   */
  const anyNode = () => Math.floor(random() * 0x7fffffff)
  /** The slot each node last gave, and since when it has given no later one. @type {Map<string, { slot: number, at: number }>} */
  const heights = new Map()
  /**
   * Whether a node stands still: its slot is no later than the one it gave a while ago, so what it says is no news of now.
   * Held against that node alone, and never said of a chain that gives no slot.
   * @param {string} chain @param {Facts} f
   */
  function standsStill (chain, f) {
    if (f.slot === undefined) return false
    const node = `${chain} ${f.by}`, had = heights.get(node)
    if (had && now() - had.at < LOCK_RETRY_MS) return false
    if (had && f.slot <= had.slot) { had.slot = f.slot; return true }
    heights.set(node, { slot: f.slot, at: now() })
    return false
  }
  /**
   * The tokens on which no two nodes said the same: since when, when last, and the nodes that said otherwise than what is
   * kept and have not come back to it. For the alerts alone: no answer reads it.
   * @type {Map<string, Map<string, { first: number, last: number, by: Set<string> }>>}
   */
  const splits = new Map(chains.map((c) => [c, new Map()]))
  /**
   * The tokens the run before this one left in dispute, by fingerprint, each with what the nodes have said of it since. One
   * leaves only when two nodes have said the same of it to this process, or no list names it any more. Like `splits` it is
   * for the alerts alone: it makes a token due sooner, and is no reading of it.
   * @type {Map<string, Map<string, Map<string, { at: number, f: Facts }>>>}
   */
  const carried = new Map(chains.map((c) => [c, new Map()]))
  /** Since when no disagreement of a chain was forgotten: this start, where the run before left no word. @type {Map<string, number>} */
  const disputesSince = new Map(chains.map((c) => [c, now()]))
  for (const c of chains) {
    const had = disputesBefore(dir, c, now())
    if (had) { disputesSince.set(c, had.since); carried.set(c, new Map(had.ids.map((id) => [id, new Map()]))) }
  }
  const standings = createStandings(now), began = now()
  // The wallets each issuer publishes, where a chain's lock asks for them: in memory too, and read again after a restart.
  /** @type {Map<string, IssuerWallets & { keys: Set<string> }>} */
  const wallets = new Map()
  /** @type {Map<string, number>} */
  const walletsTried = new Map()
  /** A read that lacks a wallet the one kept has, until the next read says the same. @type {Map<string, Set<string>>} */
  const shorter = new Map()
  /** For lockOf: undefined where the chain asks for none, null while none was read. @param {string} chain */
  const walletsOf = (chain) => (config[chain].readWallets ? wallets.get(chain) ?? null : undefined)
  /**
   * Reads a chain's issuer wallets when due. A failed read keeps the last good ones, no longer than they are fresh. So does
   * one that lacks a wallet they have, until the next read lacks it too: one short answer would hold every mint under it. What it adds counts at once, as ever.
   * @param {string} chain
   */
  async function readWallets (chain) {
    const read = config[chain].readWallets
    if (!read || now() - (walletsTried.get(chain) ?? -Infinity) < LOCK_RETRY_MS) return
    walletsTried.set(chain, now())
    try {
      const keys = await read(fetchImpl), had = wallets.get(chain), before = shorter.get(chain)
      const lost = had && now() - had.at <= LOCK_FRESH_MS ? [...had.keys].filter((a) => !keys.has(a)) : []
      if (had && lost.length && !(before && lost.every((a) => !before.has(a)))) {
        shorter.set(chain, keys)
        const both = new Set([...had.keys, ...keys])
        wallets.set(chain, { at: had.at, has: (a) => both.has(a), keys: both })
        log(`[verify-only] ${chain}: the issuer's wallets lack ${lost.length} of those read before: they stand until the next read says so too`)
        return
      }
      shorter.delete(chain)
      wallets.set(chain, { at: now(), has: (a) => keys.has(a), keys })
    } catch (e) { log(`[verify-only] ${chain}: the issuer's wallets could not be read (${e instanceof Error ? e.message.slice(0, 120) : 'error'})`) }
  }
  /** Why the chain holds a listed record, or null. @param {string} chain @param {ListRecord} record */
  const lockFor = (chain, record) => lockOf({ record, reading: readings.get(chain)?.get(record.address), now: now(), wallets: walletsOf(chain) })

  /** The fresh lists of a chain, the primary apart. @param {string} chain */
  function listsOf (chain) {
    const { fresh, stale } = /** @type {{ fresh: FreshList[], stale: string[] }} */ (lists.freshOf(chain))
    const own = primaryOf(chain)
    return { primary: fresh.find((l) => l.issuer === own) || null, co: fresh.filter((l) => l.issuer !== own), staleCo: stale.filter((i) => i !== own), fresh }
  }

  /**
   * Reads the contracts of the fresh lists that are due. Each batch counts as it comes: a sweep takes minutes, and a token
   * already read is not held for the rest of it.
   * ⚠ ONE NODE DOES NOT CHANGE OUR MIND. A reading that says otherwise than the one kept (a listed token's contract gone or
   *   under another symbol, or a mismatch that is a match now) counts only when a second node says the same. Until then
   *   the kept one stands, no longer than it is fresh: one too old to stand is no reading, and asks for no second node,
   *   or with one node left a genuine token would stay held for as long as that lasts. The same for what the answer
   *   gives as facts (paused and the rest), within the time they are given for.
   * ⚠ TWO MORE NODES ARE ASKED, one after the other, until one agrees. With one asked, a bad node that happens to be it
   *   silences a good one. No node is asked twice of one reading: whoever has given its word is left out.
   * ⚠ A SLOT DECIDES NOTHING BETWEEN NODES. It is a node's own word: one that always gives a slot far ahead would, if an older one were
   *   passed over, shut out every honest reading after its own. A node that lags is held by the same rule as one that is
   *   wrong: what it says differently waits for a second node.
   *   Against the node itself it counts: one whose own slot stands still says nothing (standsStill), or it would renew an
   *   old state for ever as read just now. On a chain that itself stands still that is every node, and readings run out.
   * @param {string} chain
   */
  async function readContracts (chain) {
    const seen = /** @type {Map<string, TokenReading>} */ (readings.get(chain)), last = /** @type {Map<string, number>} */ (tried.get(chain))
    const at = now()
    const { primary, staleCo, fresh } = listsOf(chain), records = fresh.flatMap((l) => l.records)
    const waiting = /** @type {Map<string, Map<string, { at: number, f: Facts }>>} */ (carried.get(chain))
    if (waiting.size && primary && !staleCo.length) {
      const named = new Set(records.map((r) => fingerprint(r.address)))
      for (const id of [...waiting.keys()]) if (!named.has(id)) waiting.delete(id)
    }
    // One left in dispute is asked about as often as one in dispute now, for the first hours.
    const pace = at - began < CARRIED_SOON_MS ? LOCK_RETRY_MS : CARRIED_PACE_MS
    const again = (/** @type {string} */ a) => waiting.size > 0 && waiting.has(fingerprint(a)) && at - (last.get(a) ?? -Infinity) >= pace
    const due = records.filter((r) => lockDue({ record: r, reading: seen.get(r.address), triedAt: last.get(r.address), now: at, rereadMs: config[chain].rereadMs }) || again(r.address)).map((r) => r.address)
    if (!due.length) return
    for (const a of due) last.set(a, at)
    const { factsOf } = config[chain]
    const keep = (/** @type {string} */ a, /** @type {Facts} */ f) => seen.set(a, { at: now(), exists: f.exists, symbol: f.symbol, ...(factsOf ? { mintAuthority: f.mintAuthority ?? null, facts: f.facts ?? null, slot: f.slot } : {}) })
    const alike = (/** @type {Extra & { exists: boolean, symbol: string | null }} */ x, /** @type {Facts} */ f) => x.exists === f.exists && x.symbol === f.symbol && (x.mintAuthority ?? null) === (f.mintAuthority ?? null)
    const alikeFacts = (/** @type {Extra} */ x, /** @type {Facts} */ f) => JSON.stringify(x.facts ?? null) === JSON.stringify(f.facts ?? null)
    /** A node's word on a token left in dispute: settled when another node has said the same. @param {string} a @param {Facts} f */
    const hear = (a, f) => {
      const id = waiting.size ? fingerprint(a) : '', said = waiting.get(id)
      if (!said || (f.exists && f.symbol === null)) return
      if ([...said].some(([by, x]) => by !== f.by && now() - x.at <= LOCK_FRESH_MS && alike(x.f, f) && alikeFacts(x.f, f))) waiting.delete(id)
      else said.set(f.by, { at: now(), f })
    }
    /** The facts that would change our mind, by the node that gave them. @type {Map<string, Map<string, Facts>>} */
    const doubts = new Map()
    const split = /** @type {Map<string, { first: number, last: number, by: Set<string> }>} */ (splits.get(chain))
    /** Each word given on a token in doubt. @type {Map<string, Facts[]>} */
    const words = new Map()
    const take = (/** @type {Map<string, Facts>} */ got) => {
      for (const [a, f] of got) {
        if (standsStill(chain, f)) continue
        hear(a, f)
        const had = seen.get(a), kept = had && now() - had.at <= LOCK_FRESH_MS ? had : undefined
        // A contract whose symbol did not come back this time says nothing new: what is kept stands until it is too old.
        if (f.exists && f.symbol === null && kept && (kept.symbol !== null || !kept.exists)) continue
        if (!kept || (kept.exists && kept.symbol === null) || (alike(kept, f) && (alikeFacts(kept, f) || now() - kept.at > MINT_FACTS_FRESH_MS))) {
          keep(a, f)
          const s = split.get(a)
          if (s && s.by.delete(f.by) && !s.by.size) split.delete(a)
          continue
        }
        doubts.set(f.by, (doubts.get(f.by) || new Map()).set(a, f))
        words.set(a, [f])
      }
    }
    const start = anyNode()
    const facts = await config[chain].readTokens({ fetchImpl, addresses: due, start, onFacts: take })
    /** What waits for another node's word, and the nodes that gave theirs. */
    let open = [...doubts].map(([by, said]) => ({ asked: [by], said }))
    for (let k = 0; k < OTHERS_ASKED; k++) {
      /** @type {typeof open} */
      const still = []
      for (const { asked, said } of open) {
        const other = await config[chain].readTokens({ fetchImpl, addresses: [...said.keys()], start, without: asked })
        /** The ones not agreed on, by the node that said otherwise. @type {Map<string, Map<string, Facts>>} */
        const apart = new Map()
        for (const [a, f] of said) {
          const s = other.get(a)
          if (!s) continue
          const heard = !standsStill(chain, s)
          if (heard) { words.get(a)?.push(s); hear(a, s) }
          if (heard && alike(s, f) && alikeFacts(s, f)) keep(a, f)
          else apart.set(s.by, (apart.get(s.by) || new Map()).set(a, f))
        }
        for (const [by, rest] of apart) still.push({ asked: [...asked, by], said: rest })
      }
      open = still
    }
    for (const [a, said] of words) {
      if (said.some((x, i) => said.slice(0, i).some((y) => alike(x, y) && alikeFacts(x, y)))) { split.delete(a); continue }
      const s = split.get(a) || { first: now(), last: now(), by: new Set() }
      s.last = now(); s.by.add(said[0].by); split.set(a, s)
    }
    // An address no list names any more is forgotten. Only when every list is fresh: one that could not be read lately
    // still names its tokens, and is back with the next good read.
    if (primary && !staleCo.length) {
      const listed = new Set(records.map((r) => r.address))
      for (const m of [seen, last, split]) for (const a of [...m.keys()]) if (!listed.has(a)) m.delete(a)
    }
    log(`[verify-only] ${chain}: ${facts.size} of ${due.length} contracts read; ${records.filter((r) => lockFor(chain, r) !== null).length} listings held by the chain`)
  }

  /** The chains being read now. @type {Map<string, Promise<void>>} */
  const running = new Map()
  /**
   * Reads what is due: each chain's lists, then the contracts they name. One run at a time for a chain, and none waits for
   * another chain's: a sweep takes minutes, and longer over slow nodes. A list is read once whoever asks (apps/stocks-co-issuers.mjs).
   * Never throws.
   */
  async function refresh () {
    // How the chains stand, as the calls before left them: a sweep that does not end is told like any other state.
    look()
    await Promise.all(chains.map((c) => {
      // The lists are asked for on every call: a sweep under way holds up no list.
      const read = lists.refresh(c)
      if (!running.has(c)) {
        running.set(c, (async () => {
          await read
          await readWallets(c)
          try { await readContracts(c) } catch (e) { log(`[verify-only] ${c}: the contracts could not be read (${e instanceof Error ? e.name : 'error'})`) }
        })().finally(() => { running.delete(c) }))
      }
      return Promise.all([read, running.get(c)])
    }))
  }

  /** How each chain stands, for the owner (apps/verify-only-health.mjs). Never throws. */
  function look () {
    try {
      for (const c of chains) standings.note(c, lookAt(c))
      if (dir && !writeHealth(healthFile(dir), { ...standings.health(), disputes_since: Object.fromEntries(disputesSince) })) log('[verify-only] how the chains stand could not be written: stp-health says so only if an earlier word is there to grow old, and nothing watches these chains until it can')
    } catch (e) { log(`[verify-only] how the chains stand could not be told (${e instanceof Error ? e.name : 'error'})`) }
  }
  /** @param {string} chain @returns {import('./verify-only-health.mjs').Look} */
  function lookAt (chain) {
    const t = now(), { fresh } = listsOf(chain), shrunk = lists.shrunkOf(chain), seen = readings.get(chain), factsOf = config[chain].factsOf
    /** @type {import('./verify-only-health.mjs').Look} */
    const out = {}
    for (const l of /** @type {Array<Record<string, any>>} */ (lists.status()).filter((s) => s.chain === chain)) {
      out[`list:${l.issuer}`] = { bad: !l.fresh, detail: { primary: l.issuer === primaryOf(chain), read_at: l.read_at, refused: shrunk.get(l.issuer)?.refused ?? null } }
      const cut = shrunk.get(l.issuer)?.shrunk
      if (cut !== undefined) out[`shrunk:${l.issuer}`] = { bad: cut !== null, detail: { primary: l.issuer === primaryOf(chain), ...cut } }
    }
    if (config[chain].readWallets) { const at = wallets.get(chain)?.at; out.wallets = { bad: at === undefined || t - at > WALLETS_OLD_MS, detail: { read_at: isoOf(at), issuer: primaryOf(chain) } } }
    // Each issuer's list by itself: a long good one must not hide a short one that is held whole. A list that is not fresh
    // is not judged, and its own state says why.
    for (const l of fresh) {
      let held = 0, waiting = 0, old = 0, until = ''
      const listed = l.records.length
      /** @type {Record<string, number>} */
      const why = {}
      for (const r of l.records) {
        const h = heldOf(chain, l.issuer, r), reading = seen?.get(r.address)
        // A window that ends by itself is one thing, a hold with no end in sight another.
        if (h?.hold_until) { waiting++; if (h.hold_until > until) until = h.hold_until } else if (h) { held++; why[h.reason] = (why[h.reason] || 0) + 1 }
        if (!reading || (factsOf ? !reading.facts || t - reading.at > MINT_FACTS_FRESH_MS : t - reading.at > READINGS_OLD_MS)) old++
      }
      out[`held:${l.issuer}`] = { bad: held * 2 > listed, detail: { held, listed, reason: Object.keys(why).sort((a, b) => why[b] - why[a])[0] ?? null } }
      out[`waiting:${l.issuer}`] = { bad: waiting * 2 > listed, detail: { waiting, listed, until: until || null } }
      out[`old:${l.issuer}`] = { bad: old * 2 > listed, detail: { old, listed } }
    }
    const symbols = new Map(fresh.flatMap((l) => l.records.map((r) => [r.address, r.symbol])))
    // The latest first: they are the ones a message about a set that grew is for.
    const long = [...(splits.get(chain) || [])].filter(([, s]) => s.last - s.first >= SPLIT_LONG_MS && t - s.last <= LOCK_FRESH_MS).sort(([, a], [, b]) => b.first - a.first).map(([a]) => a)
    // Then what the run before left. That no token is in dispute says nothing in the first day after a start with no word of
    // the run before, the time for which one not heard again is remembered: until then it is not judged.
    const waiting = [...(carried.get(chain) || new Map()).keys()], late = long.filter((a) => !waiting.includes(fingerprint(a))), ids = [...late.map(fingerprint), ...waiting]
    const byId = waiting.length ? new Map([...symbols].map(([a, s]) => [fingerprint(a), s])) : new Map()
    const names = [...late.map((a) => symbols.get(a)), ...waiting.map((id) => byId.get(id))].slice(0, SPLIT_NAMED).filter((s) => typeof s === 'string' && /^[A-Za-z0-9.]{1,12}$/.test(s))
    if (ids.length || t - (disputesSince.get(chain) ?? t) >= LOCK_FRESH_MS) out.split = { bad: ids.length > 0, detail: { tokens: ids.length, ids, symbols: names } }
    return out
  }

  /** Each list's addresses without their case, made once per read of the list. @type {WeakMap<object, Set<string> | null>} */
  const caseless = new WeakMap()
  /** Whether an address on none of these lists is a listed one with its letter case changed. @param {string} chain @param {string} addr @param {readonly FreshList[]} fresh */
  const caseChangedOn = (chain, addr, fresh) => fresh.some((l) => {
    let set = caseless.get(l.records)
    if (set === undefined) { set = caselessOf(chain, l.records); caseless.set(l.records, set) }
    return isCaseChanged(set, addr) && !l.records.some((r) => r.address === addr)
  })
  /**
   * The first of the addresses that is a listed one but for its letter case, or -1: asked before a request is metered.
   * @param {string} chain
   * @param {readonly unknown[]} addresses
   */
  function caseChangedOf (chain, addresses) {
    const { fresh } = listsOf(chain)
    return addresses.findIndex((a) => { const x = normAddress(chain, a); return x !== null && caseChangedOn(chain, x, fresh) })
  }

  /**
   * Why a listed record is held, or null: the new-listing hold first, then the chain's own word.
   * @param {string} chain
   * @param {string} issuer
   * @param {ListRecord} record
   * @returns {Record<string, any> | null}
   */
  function heldOf (chain, issuer, record) {
    const h = hold.holdFor(chain, issuer, record.address)
    if (h) return h
    const reason = lockFor(chain, record)
    return reason ? { reason, since: null } : null
  }

  /** The list_proof of a chain's primary list, or null before its first read. @param {string} chain */
  const proofOf = (chain) => lists.proofOf(chain, primaryOf(chain))

  /**
   * The answer for one address, from memory only: the shape verifyToken and the site's verify give on every chain.
   * @param {string} chain
   * @param {unknown} address
   * @returns {VerifyResult}
   */
  function verifyOf (chain, address) {
    const issuer = primaryOf(chain), { primary, co, staleCo, fresh } = listsOf(chain)
    const addr = normAddress(chain, address)
    // A definite "not listed" of a genuine token whose address some tool lowered would send its buyer away from it.
    if (primary && addr && caseChangedOn(chain, addr, fresh)) return { status: 'bad_address', body: { ...LETTER_CASE_CHANGED, chain, address: addr } }
    const own = primary && addr ? primary.records.find((r) => r.address === addr) || null : null
    /** @type {VerifyResult} */
    const r = verifyToken(/** @type {any} */ ({ chain, issuer, address, records: primary ? primary.records : null, registryAt: primary ? primary.at : null, now: now(),
      freshS: coListFreshS(issuer), held: own ? heldOf(chain, issuer, own) : null, otherChains: otherChains(chain) }))
    if (r.status !== 'ok') return r.status === 'unavailable' ? tag5xx(r, verifyRefusalReason(r.body, proofOf(chain) !== null)) : r
    /** @type {Record<string, any>} */
    const body = withCoListing(r.body, /** @type {any} */ ({ chain, fresh: co, stale: staleCo, now: now() }))
    const hit = r.body.listed ? null : coListingOf(body.address, co)
    if (hit) {
      const h = heldOf(chain, hit.issuer, hit.record)
      if (h) return tag5xx({ status: 'unavailable', body: { error: heldError(h.reason), reason: h.reason, held: true, held_since: h.since ?? null, ...(h.listed_since !== undefined ? { listed_since: h.listed_since } : {}), ...(h.hold_until ? { hold_until: h.hold_until } : {}), listed_by: hit.issuer, registries_checked: body.registries_checked, chain, address: body.address, registry_age_s: body.registry_age_s, checked_at: body.checked_at } }, verifyRefusalReason({ reason: h.reason }, true))
    }
    const decided = body.listed ? /** @type {string} */ (body.issuer) : issuer
    const proof = lists.proofOf(chain, decided)
    const record = own || (hit ? hit.record : null)
    // The halt is the list's own word, as of list_proof.read_at; an issuer that publishes none is unknown, and says so.
    if (record) Object.assign(body, { trading_halted: record.trading_halted ?? null, trading_halted_basis: record.trading_halted_basis ?? 'not_reported' })
    // The token's own state, read with the lock's reading; null for an address on no list, which nobody read.
    const { factsOf } = config[chain]
    if (factsOf) body.chain_facts = record ? factsOf(readings.get(chain)?.get(record.address), now()) : null
    body.case = null
    body.not_available_on_chain = [...missingCapabilities(chain)]
    Object.assign(body, coverageFields({ chain, registriesChecked: body.registries_checked, unread: body.co_registries_unavailable, stale: proof?.stale !== false, listed: body.listed, imitatesSymbol: undefined }))
    Object.assign(body, bindingOf({ now: now(), registryAt: hit ? hit.at : primary ? primary.at : null, registryFreshS: coListFreshS(decided), on: false }))
    // The session alone: no price is read here, so nothing is said about one.
    body.market = { session: marketBlock(now()).session, reference_frozen_since: null, note: null }
    Object.assign(body, codeFields(decisionCodeOf(body, body.listed === true)))
    // check_before_buy refuses this chain, so an agent is never sent there: a purchase here is its human's call.
    if (body.action === 'check_before_buy') body.action = 'ask_human'
    body.list_proof = proof
    return { status: 'ok', body }
  }

  /**
   * The first of the addresses that would get no answer now, as its answer, or null: asked before a request is metered or
   * a payment taken, so nothing is charged for a 503.
   * @param {string} chain
   * @param {readonly unknown[]} addresses
   * @returns {VerifyResult | null}
   */
  function unansweredOf (chain, addresses) { return answersOf(chain, addresses).missing }

  /**
   * The answer of each address, or the first that is none now (`missing`): what looks before the gate hands its answers on
   * to be sent, so they are worked out once.
   * @param {string} chain
   * @param {readonly unknown[]} addresses
   * @returns {{ missing: VerifyResult | null, answers: VerifyResult[] }}
   */
  function answersOf (chain, addresses) {
    /** @type {VerifyResult[]} */
    const answers = []
    for (const a of addresses) {
      const r = verifyOf(chain, a)
      if (r.status === 'unavailable') return { missing: r, answers: [] }
      answers.push(r)
    }
    return { missing: null, answers }
  }

  /** For /api/status/verify-only, served only while a chain is on: each list, and how many of its listings are held and why. */
  function status () {
    return chains.map((chain) => {
      /** @type {Record<string, number>} */
      const held = {}
      for (const l of listsOf(chain).fresh) for (const r of l.records) { const h = heldOf(chain, l.issuer, r); if (h) held[h.reason] = (held[h.reason] || 0) + 1 }
      return { chain, lists: lists.status().filter((/** @type {{ chain: string }} */ s) => s.chain === chain), held, ...(config[chain].readWallets ? { issuer_wallets_read_at: isoOf(wallets.get(chain)?.at) } : {}) }
    })
  }

  return { chains, has, refresh, verifyOf, unansweredOf, answersOf, caseChangedOf, proofOf, status, listByHash: lists.listByHash }
}
