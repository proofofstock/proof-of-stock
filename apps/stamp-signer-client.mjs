// apps/stamp-signer-client.mjs: how the site asks the signer (scripts/stocks/stamp-signer.mjs) for a Stamp. One
// request per connection, one JSON line back. The site never holds the key, and never verifies its own answer less
// strictly than a buyer would: a statement that does not verify against the published keys, or says something other
// than what was asked, is not handed out (outside review, 17.12: before, any ok:true answer passed through).
import net from 'node:net'
import { verifyStatement, statementDigestHex, REASONS } from '../evm/core/stocks/statement.mjs'
import { SIGNER_REASONS } from '../evm/core/stocks/signer-core.mjs'

/** Every reason this client may resolve with: the statement's and the signer's own, nothing else. */
export const CLIENT_REASONS = Object.freeze([...new Set([...REASONS, ...SIGNER_REASONS, 'not_verified'])])
const closed = (r) => (typeof r === 'string' && CLIENT_REASONS.includes(r) && r !== 'ok' ? r : 'unavailable')

/** JSON with every object's keys sorted, so two equal values compare equal whatever order they were built in. */
const canonical = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x))

/**
 * Is `st` the Stamp asked for? Every field the site sent is in it unchanged; the signer adds only keyId and notice.
 * Compared by value, not by key order: a signer that rebuilds the message in its own order is still the same answer
 * (outside review, 18.12). Exported for its tests.
 * @param {any} st @param {{ chainId: number, message: any }} req
 */
export function sameAsAsked (st, { chainId, message }) {
  if (!st || !st.domain || st.domain.chainId !== chainId || !st.message || !st.message.verdict || !message || !message.verdict) return false
  const { keyId, notice, ...verdict } = st.message.verdict
  return canonical({ ...st.message, verdict }) === canonical(message) && keyId !== undefined && notice !== undefined
}

/**
 * Ask the signer to sign. Resolves { ok: true, statement, digest } or { ok: false, reason }; never rejects, never throws.
 * The answer is held to the published key set (`keys`, the same file buyers check against) at `now` (unix seconds).
 * @param {string} socket
 * @param {{ chainId: number, message: object }} req
 * @param {{ keys: object, now?: () => number, timeoutMs?: number }} o
 */
export function askSigner (socket, req, { keys, now = () => Math.floor(Date.now() / 1000), timeoutMs = 3000 } = /** @type {any} */ ({})) {
  return new Promise((resolve) => {
    let line
    try { line = JSON.stringify({ v: 1, kind: 'stamp', chainId: req.chainId, message: req.message }) + '\n' } catch { return resolve({ ok: false, reason: 'shape' }) }
    let buf = ''
    let settled = false
    /** @type {net.Socket | null} */
    let conn = null
    const done = (v) => { if (settled) return; settled = true; try { conn && conn.destroy() } catch { /* gone */ } resolve(v) }
    const accept = (a) => {
      if (!a || a.ok !== true) return done({ ok: false, reason: closed(a && a.reason) })
      let good = false
      try {
        const v = verifyStatement(a.statement, { keys, now: now(), expect: { chainId: req.chainId, token: req.message?.verdict?.token, nonce: req.message?.verdict?.requestNonce } })
        good = v.status === 0 && typeof a.digest === 'string' && a.digest === statementDigestHex(a.statement) && sameAsAsked(a.statement, /** @type {any} */ (req))
      } catch { good = false }
      done(good ? { ok: true, statement: a.statement, digest: a.digest } : { ok: false, reason: 'not_verified' })
    }
    try {
      conn = net.createConnection(socket, () => { try { conn && conn.write(line) } catch { done({ ok: false, reason: 'unavailable' }) } })
      conn.setEncoding('utf8')
      conn.setTimeout(timeoutMs, () => done({ ok: false, reason: 'unavailable' }))
      conn.on('data', (c) => {
        buf += c
        if (buf.length > 65536) return done({ ok: false, reason: 'unavailable' })
        const nl = buf.indexOf('\n')
        if (nl < 0) return
        let a
        try { a = JSON.parse(buf.slice(0, nl)) } catch { return done({ ok: false, reason: 'unavailable' }) }
        accept(a)
      })
      conn.on('error', () => done({ ok: false, reason: 'unavailable' }))
      conn.on('end', () => done({ ok: false, reason: 'unavailable' }))
    } catch { done({ ok: false, reason: 'unavailable' }) }
  })
}
