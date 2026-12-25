// @ts-check
// apps/b20-chunks.mjs: how the B20 reads (apps/b20-reader.mjs) cut their calls into aggregate3 chunks, and what they do
// when a node refuses a chunk for its size.
//
// ⚠ A NODE THAT LOWERS ITS CAP DEGRADES THE READ, IT DOES NOT BREAK IT. A chunk is CHUNK calls; a node that refuses
//   one for its size (an HTTP 413, or an error whose words are about gas, size or payload, never a rate limit) gets
//   the same calls again as two halves, each once, at the same block. A half refused again fails as any chunk does.
//   The provider's own text only decides the word `size`; it is never kept.

/**
 * Calls per aggregate3, for every family of call the reader batches. Each family was checked live at this size, once,
 * read-only, on both nodes of the pair and on the third, before the chunk was raised from 200: the token reads
 * (policyId and isPaused), the policy registry's policyExists and isAuthorized, the Chainlink oracle reads, and the
 * factory precompile's derivation reads (getB20Address and isB20Initialized). Every node answered every family, and
 * each chunk came back well under RPC_TIMEOUT_MS (apps/b20-reader.mjs) and well inside the node's gas cap; the same
 * reads at the same block, in far fewer calls. A family that later proves heavier gets its own size through
 * multicallAt's `chunk` option.
 */
export const CHUNK = 1000

/** An HTTP status that refuses a request for its size. */
const SIZE_STATUS = new Set([413])
/** Words of a JSON-RPC error that refuses a call for its gas or size. */
const SIZE_WORDS = /gas|too large|too big|size|payload|exceed(?:s|ed)? (?:the )?(?:max|limit)/i
/** Words of a rate limit, which halving would only make worse. */
const RATE_WORDS = /rate|too many|throttl|quota|credit|compute units|\bcu\b|per second|requests? per/i

/**
 * Whether an RPC's answer refuses the call for its size: an HTTP status, or a JSON-RPC error object's message.
 * @param {number | null | undefined} status
 * @param {unknown} [error] the JSON-RPC `error` member, if any
 * @returns {boolean}
 */
export function sizeRefusal (status, error) {
  if (status != null && SIZE_STATUS.has(status)) return true
  if (!error || typeof error !== 'object') return false
  const msg = String(/** @type {{ message?: unknown }} */ (error).message ?? '')
  return SIZE_WORDS.test(msg) && !RATE_WORDS.test(msg)
}

/**
 * Whether a failure (b20-reader.mjs's fail(): its `detail` is `host:413` or `host:size`) was a size refusal.
 * @param {unknown} e
 * @returns {boolean}
 */
export function isSizeRefused (e) {
  const detail = e && typeof e === 'object' ? /** @type {{ detail?: unknown }} */ (e).detail : null
  return /(?:^|:)(?:413|size)$/.test(String(detail ?? ''))
}

/**
 * `calls` cut into chunks of `size`, in order.
 * @template T
 * @param {T[]} calls
 * @param {number} [size]
 * @returns {T[][]}
 */
export function chunksOf (calls, size = CHUNK) {
  const n = Math.max(1, Math.floor(size))
  const out = []
  for (let i = 0; i < calls.length; i += n) out.push(calls.slice(i, i + n))
  return out
}

/**
 * Run one chunk; if it is refused for its size, run its two halves, each once and in order, and join their answers.
 * Any other failure, and a half refused again, is thrown as it came.
 * @template T, R
 * @param {T[]} part
 * @param {(part: T[]) => Promise<R[]>} run
 * @param {{ onSplit?: (size: number) => void }} [o]
 * @returns {Promise<R[]>}
 */
export async function runSplitting (part, run, { onSplit } = {}) {
  try { return await run(part) } catch (e) {
    if (!isSizeRefused(e) || part.length < 2) throw e
    if (onSplit) onSplit(part.length)
    const h = Math.ceil(part.length / 2)
    const a = await run(part.slice(0, h))
    const b = await run(part.slice(h))
    return [...a, ...b]
  }
}
