// evm/core/stocks/listing-chain-check.mjs: before a newly listed Coinbase or Robinhood address leaves its hold
// (listing-hold.mjs, chain_unconfirmed), nodes of two different operators must each show that THE ISSUER CREATED IT:
// the creation transaction the factory mirror recorded (scripts/stocks/issuer-mirror.mjs) was sent by the issuer's own
// deployer, straight to the issuer's factory, succeeded, and its receipt holds the factory's log creating this address.
// The issuers' lists come over HTTPS from their APIs; this is the chain's word beside them, read the way Dinari's list
// is confirmed (registries.mjs readDinari: one node reads, a node of another operator, by operatorOf, confirms).
//
// WHY THE CREATOR, NOT THE CODE (coordinator, 11.12). A contract that merely looks like the issuer's (the same B20
// marker, a proxy pointing at the same beacon) can be deployed by anyone if the beacon or implementation does not check
// who uses it. Who created it cannot be copied. Read on chain 11.12.2026 through the public nodes (read-only; the
// explorer was behind a browser check):
//   Coinbase on Base   every creation log of the factory 0x4ba3e29e…534d that the nodes served was in a transaction
//                      sent by one externally owned account, DEPLOYERS.base, straight to the factory.
//   Robinhood Chain    every creation log of the factory 0x4783c67b…c046 since the chain began was in a transaction sent
//                      by one externally owned account, DEPLOYERS.robinhood, straight to the factory; and the factory
//                      refuses a stranger: an eth_call of a new stock from another sender reverts, from this one it
//                      succeeds. Robinhood publishes its canonical addresses at docs.robinhood.com/chain/contracts.
// A new deployer (the issuer rotated its key) makes the next listings chain_unconfirmed with a mismatch that names it,
// and list-unconfirmed alerts: a deployer is pinned here, by a reviewed change, never learned from the list or the chain.
//
// ⚠ WHICH STATE. On Base the creation must be at or below each node's own finalized block. Robinhood Chain's nodes keep
//   no state but the latest (checked 11.12: publicnode and Robinhood's own refuse "finalized"), so there the receipt is
//   read as it is now, and only for a listing first seen at least minAgeMs ago (an hour; the chain finalizes in about a
//   quarter of one): a creation a reorganisation could still take back is never confirmed.
// ⚠ ONE NODE DECIDES NOTHING. confirmed needs two operators, and so does mismatch (outside review, 15.12): a node that
//   shows the transaction sent by someone else, to something else, failed, without the creation log, or no code is one
//   word, and a flaky public node can serve an empty receipt or `0x`. Nodes of two different operators that both show
//   something else make `mismatch` (the listing is then contradicted, listing-hold.mjs: factory_conflict); one alone,
//   or one against a confirmation, leaves the listing `failed` (one_node_mismatch, nodes_disagree), still held and asked
//   again. A node that does not answer, answers for another chain, or does not have the transaction yet passes the
//   question to the next node.
// ⚠ NO RECORDED CREATION, NO CHECK. Without the mirror's record (block, block hash, transaction, log index) there is
//   nothing to ask the nodes: `failed`, and the listing stays held; the list locks hold it too (trustOf).
// ⚠ WHICH NODES. Free public nodes, each its own operator; the issuer's own node last (mainnet.base.org is Coinbase's,
//   rpc.mainnet.chain.robinhood.com Robinhood's): it may confirm only where two others could not be reached, and never
//   alone. A URL is never written down or shown: only its operator's name.
import { cappedJson, operatorOf, DINARI_RPCS } from './registries.mjs'
import { MIRRORS, receiptHolds } from '../../../scripts/stocks/issuer-mirror.mjs'
import { WHY_CODES, NODE_ERROR_CODES } from './listing-hold.mjs'

/** The issuers' deployers: the one account each issuer's creations were sent from (read 11.12, above). */
export const DEPLOYERS = Object.freeze({
  base: Object.freeze(['0xe090ecbee12d4b6aee5e73ff60945f2545ef5c6f']),
  robinhood: Object.freeze(['0x5516b3451d4d6c9f63353fe7bc9537477ecce000']),
})

export const LISTING_PATTERNS = Object.freeze({
  base: Object.freeze({ issuer: 'coinbase', chainId: 8453, factory: MIRRORS.base.factory, deployers: DEPLOYERS.base, what: "Coinbase's factory, in a transaction from Coinbase's deployer", state: 'finalized', minAgeMs: 0 }),
  robinhood: Object.freeze({ issuer: 'robinhood', chainId: 4663, factory: MIRRORS.robinhood.factory, deployers: DEPLOYERS.robinhood, what: "Robinhood's factory, in a transaction from Robinhood's deployer", state: 'latest', minAgeMs: 3600e3 }),
})

export const LISTING_CHECK_RPCS = Object.freeze({
  // Dinari's free Base nodes (registries.mjs DINARI_RPCS): publicnode, Pocket, 1RPC, Blast, then base.org (Coinbase's).
  base: Object.freeze(DINARI_RPCS[8453].map((n) => n.url)),
  robinhood: Object.freeze(['https://robinhood-rpc.publicnode.com', 'https://robinhood.drpc.org', 'https://rpc.mainnet.chain.robinhood.com']),
})

const TIMEOUT_MS = 15_000
const RPC_MAX_BYTES = 256 * 1024

const HASH32 = /^0x[0-9a-f]{64}$/
/** Whether a creation record from the mirror carries what a node can be asked about. Pure. */
export const creationRecordOk = (t, address) => Boolean(t && t.address === address && Number.isInteger(t.block) && t.block >= 0 && Number.isInteger(t.log_index) && t.log_index >= 0 && HASH32.test(String(t.block_hash || '')) && HASH32.test(String(t.tx || '')))

// Every `why` this check gives, and every code in `node_errors`: our own fixed words, never text from a node, a token's
// name or its symbol (agents read them; coordinator, 11.12). Kept in listing-hold.mjs, which holds every answer to them.
export { WHY_CODES, NODE_ERROR_CODES }
// receiptHolds' sentences (issuer-mirror.mjs, our own words) as codes.
const RECEIPT_CODES = { 'no receipt': 'no_receipt', 'the transaction is in another block now': 'other_block', 'the transaction failed': 'tx_failed', 'the creation log is not in the receipt': 'no_creation_log', "the receipt's log does not create this token": 'log_not_this_token' }
const nodeError = (code) => Object.assign(new Error(code), { code })

/**
 * Whether a transaction and its receipt show the issuer creating this token: sent by a pinned deployer, straight to the
 * pinned factory, successful, the factory's creation log for this address in it at the recorded place. Pure.
 * { ok: true } or { ok: false, why } with why one of WHY_CODES.
 */
export function createdByIssuer (chain, creation, tx, receipt) {
  const p = LISTING_PATTERNS[chain]
  if (!p) return { ok: false, why: 'no_pattern' }
  if (!tx || typeof tx !== 'object') return { ok: false, why: 'no_transaction' }
  if (String(tx.hash || '').toLowerCase() !== String(creation.tx || '').toLowerCase()) return { ok: false, why: 'other_transaction' }
  if (String(tx.to || '').toLowerCase() !== String(p.factory).toLowerCase()) return { ok: false, why: 'not_to_factory' }
  const from = String(tx.from || '').toLowerCase()
  if (!p.deployers.includes(from)) return { ok: false, why: 'not_from_deployer' }
  const r = receiptHolds(chain, creation, receipt)
  return r.ok ? { ok: true } : { ok: false, why: RECEIPT_CODES[r.why] || 'receipt_mismatch' }
}

async function call (fetchImpl, url, method, params) {
  const r = await fetchImpl(url, { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  if (!r.ok) throw nodeError('http_error')
  const j = await cappedJson(r, RPC_MAX_BYTES, method)
  if (!j || j.error || j.result == null) throw nodeError(j && j.error ? 'rpc_error' : 'no_result')
  return j.result
}

/**
 * One node's word on one creation: { ok: true, block } when the node shows the issuer creating it, at or below its
 * finalized block (or, where the chain's nodes keep no older state, as of now), { ok: false, mismatch: true, block, why }
 * when the node shows something else, and a throw when the node cannot say.
 */
/**
 * Whether a creation read at a chain's latest state is old enough to stand: its block at least minAgeMs older than the
 * node's head, by the blocks' own timestamps. The check enforces this itself, not only its caller (outside review,
 * 11.12): a creation a reorg could still remove is never confirmed, whoever asks.
 */
export function oldEnough (minAgeMs, head, made) {
  const ts = (b) => (b && /^0x[0-9a-f]+$/i.test(String(b.timestamp)) ? Number(BigInt(b.timestamp)) : null)
  const h = ts(head), m = ts(made)
  return h != null && m != null && (h - m) * 1000 >= minAgeMs
}

export async function readAt (fetchImpl, url, { chain, creation }) {
  const p = LISTING_PATTERNS[chain]
  const cid = await call(fetchImpl, url, 'eth_chainId', [])
  if (!/^0x[0-9a-f]+$/i.test(String(cid)) || Number(BigInt(cid)) !== p.chainId) throw nodeError('wrong_chain')
  let at
  // The creation's block, for its time: how new the token is on chain (a list read with no baseline waits from it).
  const made = await call(fetchImpl, url, 'eth_getBlockByNumber', ['0x' + Number(creation.block).toString(16), false])
  const madeTs = made && /^0x[0-9a-f]+$/i.test(String(made.timestamp)) ? Number(BigInt(made.timestamp)) * 1000 : null
  if (madeTs == null) throw nodeError('no_creation_time')
  if (p.state === 'latest') {
    const head = await call(fetchImpl, url, 'eth_getBlockByNumber', ['latest', false])
    at = head && head.number
    if (p.minAgeMs > 0 && !oldEnough(p.minAgeMs, head, made)) throw nodeError('too_recent')
  }
  else { const fin = await call(fetchImpl, url, 'eth_getBlockByNumber', ['finalized', false]); at = fin && fin.number }
  if (!/^0x[0-9a-f]+$/i.test(String(at || ''))) throw nodeError('no_block')
  const block = Number(BigInt(at))
  // Not finalized yet on this node, or the node is behind: it cannot say yet.
  if (creation.block > block) throw nodeError('not_final')
  const tx = await call(fetchImpl, url, 'eth_getTransactionByHash', [creation.tx])
  const receipt = await call(fetchImpl, url, 'eth_getTransactionReceipt', [creation.tx])
  const r = createdByIssuer(chain, creation, tx, receipt)
  if (!r.ok) return { ok: false, mismatch: true, block, why: r.why }
  // The contract is there now (a creation whose code is gone is no token to buy).
  // Where the nodes keep only the latest state, the code is read there too: the head read above may be superseded by now.
  const code = String(await call(fetchImpl, url, 'eth_getCode', [creation.address, p.state === 'latest' ? 'latest' : at])).toLowerCase()
  if (!/^0x([0-9a-f]{2})*$/.test(code)) throw nodeError('code_not_hex')
  if (code === '0x') return { ok: false, mismatch: true, block, why: 'no_code' }
  return { ok: true, block, created: madeTs }
}

/**
 * The chain's word on a newly listed address: { status, at, operators, block, why }.
 *   confirmed  two nodes of different operators each show the issuer's deployer creating it through the issuer's factory
 *   mismatch   nodes of two different operators each show something else (which operators, and the first one's why)
 *   failed     no recorded creation to ask about, or no two operators agreed (the reasons, URLs replaced)
 * @param {Function} fetchImpl
 * @param {{ chain: string, address: string, creation: object|null, rpcUrls?: string[], now?: () => number }} o
 *   creation: the factory mirror's record of its creation ({ address, block, block_hash, tx, log_index }), or null
 */
export async function checkListingOnChain (fetchImpl, { chain, address, creation = null, rpcUrls = null, now = Date.now }) {
  if (!LISTING_PATTERNS[chain]) return { status: 'failed', at: new Date(now()).toISOString(), operators: [], block: null, why: 'no_pattern' }
  const addr = String(address || '').toLowerCase()
  const urls = rpcUrls || LISTING_CHECK_RPCS[chain]
  const done = (status, extra) => ({ status, at: new Date(now()).toISOString(), operators: [], block: null, why: null, ...extra })
  if (!/^0x[0-9a-f]{40}$/.test(addr)) return done('failed', { why: 'not_an_address' })
  // The mirror's record in one case (a checksummed address or hash must not read as another creation).
  const rec = creation && typeof creation === 'object' ? { ...creation, address: String(creation.address || '').toLowerCase(), tx: String(creation.tx || '').toLowerCase(), block_hash: String(creation.block_hash || '').toLowerCase() } : null
  if (!creationRecordOk(rec, addr)) return done('failed', { why: 'no_creation_record' })
  const confirmed = [], mismatched = [], errors = []
  for (const url of urls) {
    let op
    try { op = operatorOf(new URL(url).hostname) } catch (_) { continue }
    if (confirmed.some((c) => c.op === op) || mismatched.some((m) => m.op === op)) continue
    try {
      const r = await readAt(fetchImpl, url, { chain, creation: rec })
      if (!r.ok) {
        mismatched.push({ op, block: r.block, why: WHY_CODES.has(r.why) ? r.why : 'receipt_mismatch' })
        if (mismatched.length === 2) return done('mismatch', { operators: mismatched.map((m) => m.op), block: Math.min(...mismatched.map((m) => m.block)), why: mismatched[0].why })
        continue
      }
      confirmed.push({ op, block: r.block, created: r.created })
      // created_at: the later of the two nodes' times, so a disagreement makes the token newer, never older.
      if (confirmed.length === 2) return done('confirmed', { operators: confirmed.map((c) => c.op), block: Math.min(...confirmed.map((c) => c.block)), created_at: new Date(Math.max(...confirmed.map((c) => c.created))).toISOString() })
    } catch (e) { errors.push({ operator: op, code: NODE_ERROR_CODES.has(e && e.code) ? e.code : 'node_error' }) }
  }
  // node_errors: which operator could not say, as our own codes (a node's message is never kept).
  // One node's mismatch, alone or against a confirmation, is no verdict: still held, asked again (never listed).
  const why = mismatched.length ? (confirmed.length ? 'nodes_disagree' : 'one_node_mismatch') : 'not_two_operators'
  return done('failed', { operators: confirmed.map((c) => c.op), why, ...(mismatched.length ? { mismatch_seen: mismatched.map((m) => ({ operator: m.op, why: m.why })) } : {}), node_errors: errors.slice(0, 8) })
}
