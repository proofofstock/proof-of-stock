// @ts-check
// apps/bounded-page-cache.mjs: built pages kept until what they are built from changes, at most `max` of them and at
// most `maxBytes` in all, the least recently used dropped first.
//
// For pages whose keys a visitor chooses from a long but bounded set (an Impostor Report case: chain × order × one of
// the listed look-alikes, post-deploy audit 08.12): every key is a real page, so each is worth keeping, but the set is
// too large to keep every one, so the map is capped rather than left to grow with what has been asked. Capped by bytes
// too (pre-merge audit, 08.12): pages differ in size by a hundred times, and a count alone let a few hundred large ones
// hold a hundred megabytes in a service with a 512 MB ceiling. A page larger than the whole budget is served, never kept.
//
// Kept by inputs, not by a short clock (23.12): `generation` names the state of the data the pages are built from (the
// site bumps it at the end of each refresh and wherever else a page's input changes), and it is part of every key, so
// a page built before a refresh is never served after it. `ttlMs` is only the safety cap for a refresh that stalls; a
// call may ask for a shorter one when its page also reads something no generation follows.

/**
 * @typedef {object} PageCache
 * @property {(key: string, build: () => string, ttlMs?: number) => string} get  the page under `key`, built when absent,
 *   from another generation, or older than the cap (or than `ttlMs`, when shorter)
 * @property {number} size   pages held, of any generation
 * @property {number} bytes  their bytes (UTF-8)
 */

/**
 * @param {object} o
 * @param {number} o.max       pages kept at most
 * @param {number} o.maxBytes  bytes (UTF-8) kept at most, all pages together
 * @param {number} o.ttlMs     a page older than this is built again, whatever its generation (the safety cap)
 * @param {() => number} o.now
 * @param {() => (string | number)} [o.generation]  the inputs' state now; a page of another one is never served
 * @param {(hit: boolean) => void} [o.seen]  told of each hit or miss (the Server tab's cache counts)
 * @returns {PageCache}
 */
export function createPageCache ({ max, maxBytes, ttlMs, now, generation = () => 0, seen = () => {} }) {
  if (!(Number.isInteger(max) && max > 0)) throw new Error('max must be a positive integer')
  if (!(Number.isInteger(maxBytes) && maxBytes > 0)) throw new Error('maxBytes must be a positive integer')
  if (!(ttlMs > 0)) throw new Error('ttlMs must be positive')
  /** @type {Map<string, { at: number, html: string, bytes: number }>} key → page, in order of last use */
  const pages = new Map()
  let bytes = 0
  /** @param {string} key */
  const drop = (key) => { const c = pages.get(key); if (c) { bytes -= c.bytes; pages.delete(key) } }
  return {
    get (key, build, callTtl) {
      // The generation is part of the key: a refresh moves every page to a key no earlier build was kept under. The old
      // ones are never served again and go first, being the least recently used, so the bounds below always hold.
      const k = `${generation()}\n${key}`
      const ttl = callTtl != null && callTtl > 0 ? Math.min(callTtl, ttlMs) : ttlMs
      const c = pages.get(k)
      const fresh = Boolean(c && now() - c.at < ttl)
      seen(fresh)
      if (c && fresh) { pages.delete(k); pages.set(k, c); return c.html }
      drop(k)
      const html = build()
      const size = Buffer.byteLength(String(html))
      if (size > maxBytes) return html
      pages.set(k, { at: now(), html, bytes: size })
      bytes += size
      while (pages.size > max || bytes > maxBytes) { const first = pages.keys().next().value; if (first === undefined) break; drop(first) }
      return html
    },
    get size () { return pages.size },
    get bytes () { return bytes },
  }
}
