// apps/bounded-page-cache.mjs: built pages kept for a while, at most `max` of them and at most `maxBytes` in all, the
// least recently used dropped first.
//
// For pages whose keys a visitor chooses from a long but bounded set (an Impostor Report case: chain × order × one of
// the listed look-alikes, post-deploy audit 08.12): every key is a real page, so each is worth keeping, but the set is
// too large to keep every one, so the map is capped rather than left to grow with what has been asked. Capped by bytes
// too (pre-merge audit, 08.12): pages differ in size by a hundred times, and a count alone let a few hundred large ones
// hold a hundred megabytes in a service with a 384 MB ceiling. A page larger than the whole budget is served, never kept.

/**
 * @param {object} o
 * @param {number} o.max       pages kept at most
 * @param {number} o.maxBytes  bytes (UTF-8) kept at most, all pages together
 * @param {number} o.ttlMs     a page older than this is built again
 * @param {() => number} o.now
 * @param {(hit: boolean) => void} [o.seen]  told of each hit or miss (the Server tab's cache counts)
 */
export function createPageCache ({ max, maxBytes, ttlMs, now, seen = () => {} }) {
  if (!(Number.isInteger(max) && max > 0)) throw new Error('max must be a positive integer')
  if (!(Number.isInteger(maxBytes) && maxBytes > 0)) throw new Error('maxBytes must be a positive integer')
  const pages = new Map() // key → { at, html, bytes }, in order of last use
  let bytes = 0
  const drop = (key) => { const c = pages.get(key); if (c) { bytes -= c.bytes; pages.delete(key) } }
  return {
    get (key, build) {
      const c = pages.get(key)
      const fresh = Boolean(c && now() - c.at < ttlMs)
      seen(fresh)
      if (fresh) { pages.delete(key); pages.set(key, c); return c.html }
      drop(key)
      const html = build()
      const size = Buffer.byteLength(String(html))
      if (size > maxBytes) return html
      pages.set(key, { at: now(), html, bytes: size })
      bytes += size
      while (pages.size > max || bytes > maxBytes) drop(pages.keys().next().value)
      return html
    },
    get size () { return pages.size },
    get bytes () { return bytes },
  }
}
