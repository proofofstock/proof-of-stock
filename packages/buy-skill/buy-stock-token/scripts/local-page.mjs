// packages/buy-skill/buy-stock-token/scripts/local-page.mjs: the local server under both of the skill's pages (the buy
// page, buy.mjs, and the grant page, grant.mjs). It answers only the page it served:
//   - on the loopback, on a random port, under a random path;
//   - a request with another Host is refused (DNS rebinding), and a POST with another Origin (another site in the same
//     browser), without an Origin, or not JSON (a form post) is refused;
//   - every answer carries a strict CSP, no caching and no referrer;
//   - the page's reports are known events with a real hash, and a reason is one plain short line;
//   - nothing a request does takes the process down; it closes itself after a quiet while, unless the page that uses it
//     holds it open (the buy page, while a swap's outcome is not known).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

/** The server closes itself when the page has been quiet this long. */
export const IDLE_MS = 15 * 60_000
export const HERE = path.dirname(fileURLToPath(import.meta.url))
const HASH = /^0x[0-9a-fA-F]{64}$/
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }

/**
 * @param {object} o
 * @param {string} o.page          the HTML file served at the path itself
 * @param {string[]} o.files       the other files it may serve (page.js, page.css...), by name, from this folder
 * @param {Set<string>} o.events   the event kinds the page may report (POST event {kind, hash?, why?})
 * @param {function} o.route       async (name, body) -> [status, json], for every other POST
 * @param {function} o.out         one event object per call
 * @param {function} [o.onListen]  extra fields for the `listening` event
 * @param {function} [o.onEvent]   (kind, hash, why, id) for each event the page reported, after it is checked; id is
 *                                 what the page sent back of an answer it had (the buy page: its swap_start's id)
 * @param {function} [o.holdIdle]  true while a quiet page must not close the server yet (checked each idle period)
 * @param {function} [o.closedWith] extra fields for the `closed` event (they may name why, instead of "idle")
 */
export function localPage ({ page, files, events, route, out = () => {}, idleMs = IDLE_MS, onListen = () => ({}), onEvent = () => {}, holdIdle = () => false, closedWith = () => ({}) }) {
  const token = crypto.randomBytes(16).toString('hex')
  let port = null, idle = null
  const html = fs.readFileSync(path.join(HERE, page), 'utf8')

  const send = (res, status, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }
  const readJson = (req) => new Promise((resolve) => {
    let s = ''
    req.on('data', (c) => { s += c; if (s.length > 4096) { req.destroy(); resolve(null) } })
    req.on('end', () => { try { resolve(JSON.parse(s)) } catch (_) { resolve(null) } })
    req.on('error', () => resolve(null))
  })
  const touch = () => {
    clearTimeout(idle)
    idle = setTimeout(() => {
      if (holdIdle()) return touch()
      out({ event: 'closed', why: 'idle', ...closedWith() })
      server.close(); server.closeAllConnections()
    }, idleMs)
    idle.unref && idle.unref()
  }

  const server = http.createServer((req, res) => {
    // Nothing a request does may take the process down: the agent is told, and the page gets an error to show.
    handle(req, res).catch(() => {
      out({ event: 'failed', why: 'server error' })
      try { if (!res.headersSent) send(res, 500, { error: 'server_error' }); else res.end() } catch (_) {}
    })
  })
  async function handle (req, res) {
    // Only the page it served, on the loopback: another Host is a rebinding, another Origin is another site.
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
    if (!hosts.includes(String(req.headers.host || ''))) return send(res, 421, { error: 'host' })
    const u = new URL(req.url, `http://127.0.0.1:${port}`)
    const base = `/${token}/`
    if (!u.pathname.startsWith(base)) return send(res, 404, { error: 'not_found' })
    const rest = u.pathname.slice(base.length)
    touch()
    if (req.method === 'GET') {
      if (rest === '') return send(res, 200, html, 'text/html; charset=utf-8')
      if (files.includes(rest)) return send(res, 200, fs.readFileSync(path.join(HERE, rest), 'utf8'), TYPES[path.extname(rest)])
      return send(res, 404, { error: 'not_found' })
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method' })
    if (!hosts.map((h) => 'http://' + h).includes(String(req.headers.origin || ''))) return send(res, 403, { error: 'origin' })
    if (!/^application\/json\b/.test(String(req.headers['content-type'] || ''))) return send(res, 415, { error: 'content_type' })
    const body = await readJson(req)
    if (!body || typeof body !== 'object') return send(res, 400, { error: 'bad_body' })

    if (rest === 'event') {
      const kind = String(body.kind || '')
      if (!events.has(kind)) return send(res, 400, { error: 'bad_event' })
      const hash = body.hash == null ? null : String(body.hash)
      if (hash != null && !HASH.test(hash)) return send(res, 400, { error: 'bad_hash' })
      const e = { event: kind, ...(hash ? { hash, explorer: `https://basescan.org/tx/${hash}` } : {}) }
      if (kind === 'failed' || kind === 'rejected' || kind === 'swap_unknown') e.why = String(body.why || '').replace(/[^\w .,:()'-]/g, ' ').slice(0, 120)
      out(e)
      onEvent(kind, hash, String(body.why || ''), body.id == null ? null : String(body.id).slice(0, 40))
      return send(res, 200, { ok: true })
    }
    const [status, json] = await route(rest, body)
    return send(res, status, json)
  }

  return {
    token,
    async start (p = 0) {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(p, '127.0.0.1', resolve) })
      port = server.address().port
      touch()
      const url = `http://127.0.0.1:${port}/${token}/`
      out({ event: 'listening', url, ...onListen() })
      return { port, url }
    },
    // A browser keeps its connections open: close them too, or stopping waits for the browser (seen in CI, 05.12).
    stop () { clearTimeout(idle); return new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections() }) },
  }
}
