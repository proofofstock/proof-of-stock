// deployment/cloudflare/killswitch/worker.mjs: the kill switch as a Cloudflare Worker (owner, 25.11). The decision is
// logic.mjs; this file only wires it to Cloudflare:
//   - scheduled (cron, every minute): read the stored state, observe, decide, write only what changed, alert;
//   - fetch (each verdict host routed whole, wrangler.toml.example): a verdict path, as the origin will see it, answers
//     503 while tripped; anything else, pages included, is passed on unchanged with no store read, so the routes that
//     now carry every page cost one cheap invocation each.
//
// Bindings (set by the owner in Cloudflare, never in this repository):
//   POS_KS            a KV namespace: "trip" (written once, when it trips) and "state" (the decision's memory)
//   TG_TOKEN, TG_CHAT optional secrets: a Telegram bot and chat for the alerts
//
// ⚠ THE TRIP IS ITS OWN KEY, WRITTEN ONCE AND NEVER BY A LATER RUN. A run that read an old "state" (KV is eventually
// consistent) or none at all can no longer write tripped:false over a trip (outside review, 25.11). Only the owner
// clears it (deployment/KILLSWITCH.md).
// ⚠ A STORE THAT COULD NOT BE READ IS NOT AN EMPTY ONE. A run whose read of "trip" or "state" failed writes nothing and
// alerts. A missing key is a fresh start; a failed read is no run.
// ⚠ NO BYPASS. There is no header, cookie or query that lets a request past a tripped switch: anything a request can
// carry, an attacker can send. The path is matched as the origin will see it (normalizePath).
// ⚠ FAILS OPEN ON ITS OWN FAULT, CLOSED ON OURS. If the trip key cannot be read when a request comes, the request passes
// as if the switch were not there: a broken switch must not take the site down. A trip that was read is always obeyed.

import { observe, decide, isBlocked, suspended } from './logic.mjs'

/** A KV read that tells a missing key ({ ok: true, value: null }) from a failed read ({ ok: false }). */
// One cache time for every read, at a value Cloudflare accepts under any of its rules (60 s): a cacheTtl it refused
// would throw, read as a failed read, and let every request past (outside review, 30.11).
export const KV_CACHE_TTL_S = 60

export async function readKey (env, key, cacheTtl = KV_CACHE_TTL_S) {
  try { const v = await env.POS_KS.get(key, { type: 'json', cacheTtl }); return { ok: true, value: v && typeof v === 'object' ? v : null } } catch (_) { return { ok: false, value: null } }
}

async function alert (env, fetchImpl, text) {
  if (!env.TG_TOKEN || !env.TG_CHAT) return
  // Telegram's answer is read: a revoked token or a blocked bot shows in the Worker's log instead of vanishing.
  try { const r = await fetchImpl(`https://api.telegram.org/bot${env.TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: env.TG_CHAT, text: String(text).slice(0, 3800) }) }); if (r && r.ok === false) console.log(`kill switch alert not delivered: HTTP ${r.status}`) } catch (e) { console.log(`kill switch alert not delivered: ${String(e && e.message || e).slice(0, 120)}`) }
}

export async function runOnce (env, { fetchImpl = globalThis.fetch, now = () => Date.now(), random = Math.random } = {}) {
  const [trip, prev] = await Promise.all([readKey(env, 'trip'), readKey(env, 'state')])
  const onTheHour = Math.floor(now() / 60e3) % 60 === 0
  if (!trip.ok || !prev.ok) {
    // Once an hour: a store that stays unreadable must not send 1,440 of these a day.
    if (onTheHour) await alert(env, fetchImpl, 'Proof of Stock kill switch: its store could not be read, so this run checked nothing and wrote nothing.')
    return { skipped: 'store unreadable' }
  }
  const obs = await observe({ fetchImpl, random })
  const r = decide(prev.value, obs, now(), undefined, { tripped: Boolean(trip.value) })
  // The trip first, once: if writing the state fails after it, the trip still stands. Neither write failing may swallow
  // this run's alerts (outside review, 30.11): a trip that could not be written is said, every run, until it can be.
  let unwritten = null, tripUnwritten = null
  if (r.trip && !trip.value) { try { await env.POS_KS.put('trip', JSON.stringify(r.trip)) } catch (e) { tripUnwritten = e } }
  if (tripUnwritten) await alert(env, fetchImpl, `Proof of Stock kill switch: it decided to TRIP (${String(r.trip.reason || '').slice(0, 200)}) but could not write the trip (${String(tripUnwritten && tripUnwritten.message || tripUnwritten).slice(0, 120)}). Verdicts are NOT suspended. Check now.`)
  if (r.persist) { try { await env.POS_KS.put('state', JSON.stringify(r.state)) } catch (e) { unwritten = e } }
  // While the state cannot be written, the same alerts would be decided again every minute from the same stale state:
  // they go out on the hour only. A trip's alert always goes out.
  for (const line of r.alerts) if (!unwritten || onTheHour || /TRIPPED/.test(line)) await alert(env, fetchImpl, line)
  // Once an hour, not every minute: while writes fail the switch cannot count strikes, and it says so without burying
  // every other message under 1,440 of these a day.
  if (unwritten && onTheHour) await alert(env, fetchImpl, `Proof of Stock kill switch: its state could not be written (${String(unwritten && unwritten.message || unwritten).slice(0, 160)}); it cannot count strikes or trip until writes work again.`)
  return r
}

export async function handle (request, env, { fetchImpl = globalThis.fetch } = {}) {
  // Any fault of the switch's own on the request path passes the request on: a path shape nobody tried must not turn
  // into an error page for the whole site (outside review, 30.11). A trip that was read is still always obeyed.
  let answer = null
  try {
    if (isBlocked(new URL(request.url).pathname)) {
      const t = await readKey(env, 'trip')
      if (t.ok && t.value) {
        // A trip that was read is obeyed even when its answer cannot be built (an old or hand-written record): a plain 503.
        try { const r = suspended(t.value); answer = new Response(r.body, { status: r.status, headers: r.headers }) } catch (_) { answer = new Response('{"error":"verdicts suspended"}', { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }) }
      }
    }
  } catch (e) { console.log(`kill switch passed a request on its own fault: ${String(e && e.message || e).slice(0, 120)}`) }
  return answer || fetchImpl(request)
}

export default {
  fetch: (request, env) => handle(request, env),
  scheduled: (event, env, ctx) => {
    ctx.waitUntil(runOnce(env).catch((e) => alert(env, globalThis.fetch, `Proof of Stock kill switch: a run failed (${String(e && e.message || e).slice(0, 200)}). It checks nothing until this is fixed.`)))
  },
}
