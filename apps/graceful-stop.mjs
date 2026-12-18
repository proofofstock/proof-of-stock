// apps/graceful-stop.mjs: how the site stops for a release (zero-drop restarts, 18.12).
//
// The port is systemd's (deployment/systemd/stp-web.socket): it stays open across `systemctl restart stp-web`, and a
// connection that arrives while no process serves it waits in the kernel's queue for the next one. What was left to the
// process is to stop well, and this module does that:
//   1. stop accepting at once (server.close): every new connection stays in the socket's queue for the next process;
//   2. let every request in flight finish, each answered with `Connection: close` so no connection lingers for another;
//   3. but not forever: past DRAIN_MS what is still running is cut, so a hung request cannot hold the restart (and every
//      request queued behind it) until systemd's TimeoutStopSec kills the whole process;
//   4. except a request that carries a payment (x402: X-PAYMENT or PAYMENT-SIGNATURE): a cut there can leave the payer's
//      USDC of unknown fate, so it alone may run on to PAY_DRAIN_MS, under the unit's TimeoutStopSec=150. The other
//      requests are still cut at DRAIN_MS.
// ⚠ NOTHING IS RETRIED HERE OR BY THE PROXY. A request is finished by the process that took it, or cut; the proxy
//   (deployment/nginx/proofofstock.xyz.conf) never sends a POST again (no `non_idempotent`), so a settlement is never
//   sent twice. The test that fires requests through a restart and counts drops: apps/graceful-restart.test.mjs.

/**
 * How long requests in flight may run on after a stop, in ms: past it they are cut. STP_DRAIN_MS overrides it (1000 to
 * 60000). 10 s: longer than any answer of ours takes (simulate_buy's hard deadline is 9 s), and short enough that the
 * drain and the next process's start (about 9 s, the registries' read) stay under nginx's proxy_read_timeout of 25 s, so
 * a request waiting in the socket meanwhile is still answered.
 */
export const DRAIN_MS = 10_000
/** The same while a payment is being settled: under TimeoutStopSec=150 (deployment/systemd/stp-web.service). */
export const PAY_DRAIN_MS = 140_000
const TICK_MS = 50

/** The drain cap a host sets, else DRAIN_MS; anything else refused at start. */
export function drainMsOf (env = process.env) {
  const raw = env.STP_DRAIN_MS
  if (raw == null || raw === '') return DRAIN_MS
  const n = /^\d+$/.test(String(raw).trim()) ? Number(String(raw).trim()) : NaN
  if (!Number.isInteger(n) || n < 1_000 || n > 60_000) throw new Error('STP_DRAIN_MS must be a whole number of milliseconds from 1000 to 60000')
  return n
}

/**
 * Track `server`'s requests and stop it gracefully.
 * @param {import('node:http').Server} server
 * @param {object} [o]
 * @param {number} [o.drainMs]
 * @param {number} [o.payDrainMs]
 * @param {(req: import('node:http').IncomingMessage) => boolean} [o.isPayment]  whether a request carries a payment; the
 *   web server passes its own paymentOf, the one place payment headers are read (none counts as a payment by default)
 * @param {() => number} [o.now]
 * @param {(line: string) => void} [o.log]
 * @returns {{ stop(): Promise<{ drained: boolean, cut: number, ms: number }>, inFlight(): number, draining(): boolean }}
 */
export function createDrain (server, { drainMs = DRAIN_MS, payDrainMs = PAY_DRAIN_MS, isPayment = () => false, now = Date.now, log = () => {} } = {}) {
  const live = new Set()
  const paying = new WeakSet()
  let draining = false
  let stopping = null
  server.on('request', (req, res) => {
    live.add(res)
    if (isPayment(req)) paying.add(res)
    // A request that arrives on a connection already open while we drain is answered, then its connection closed.
    if (draining && !res.headersSent) res.shouldKeepAlive = false
    res.once('close', () => { live.delete(res) })
  })
  function stop () {
    if (stopping) return stopping
    draining = true
    const t0 = now()
    // No new connection: they wait in the socket's queue for the next process. An idle kept-alive connection goes now.
    server.close(() => {})
    if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections()
    for (const res of live) if (!res.headersSent) res.shouldKeepAlive = false
    let cutCount = 0
    stopping = new Promise((resolve) => {
      const tick = () => {
        const ms = now() - t0
        if (live.size === 0) { if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections(); return resolve({ drained: cutCount === 0, cut: cutCount, ms }) }
        // Past the cap, every request but a payment is cut; past the payment's cap, everything still running.
        if (ms >= drainMs) {
          const doomed = [...live].filter((res) => ms >= payDrainMs || !paying.has(res))
          if (doomed.length) {
            cutCount += doomed.length
            log(`[stop] ${doomed.length} request(s) still running after ${Math.round(ms / 1000)} s: cut`)
            for (const res of doomed) { live.delete(res); try { res.destroy() } catch (_) { /* already gone */ } }
          }
          if (live.size === 0) return resolve({ drained: cutCount === 0, cut: cutCount, ms })
        }
        setTimeout(tick, TICK_MS)
      }
      tick()
    })
    return stopping
  }
  return { stop, inFlight: () => live.size, draining: () => draining }
}
