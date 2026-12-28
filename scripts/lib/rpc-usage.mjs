// scripts/lib/rpc-usage.mjs: how many JSON-RPC calls each service makes, by method, to the nodes the host pays for and
// to the free ones (node budget, 14.12: the provider bills one key for every service, so only our own count can say
// which service spends it).
//
// ⚠ ONE COUNTER, AT THE FETCH. Every reader takes a fetch (an injected `fetchImpl`, or the global one by default), so the
//   count is made where every call leaves the process: installRpcUsage() wraps globalThis.fetch once, at a service's
//   entry point, before anything has taken a reference to it. A JSON-RPC body is counted per item (a batch of 200 is
//   200 calls), by its method. Nothing else about a request is read or kept.
// ⚠ PAID IS A NODE THE HOST NAMES. A call goes to a paid node when its URL is one the host sets in its environment
//   (STP_*RPC* variables: STP_RPC_BASE, STP_LOGS_RPC_ROBINHOOD, STP_DINARI_RPC_BASE, the fallback lists, ...), other than
//   a built-in keyless node (FREE_NODES) and other than the code reader's free list (STP_CODE_RPC_FREE_*). Every other
//   JSON-RPC call is free. A request that is not JSON-RPC is not counted.
// ⚠ A URL IS NEVER WRITTEN DOWN. A keyed URL carries its key: the counts are by label (paid, free) and method only.
// ⚠ ONE LINE A RUN, ONE LINE AN HOUR. A collector prints `[rpc-usage] {json}` on stderr when its process exits (stdout
//   is some collectors' report); stp-web logs the hour's counts every RPC_USAGE_EVERY_MS and keeps its totals since start,
//   and when it exits (a deploy's SIGTERM ends in process.exit) the calls since its last hourly line, as one more line
//   (`"window":"exit"`), so a day's lines add up to the day's calls across restarts (15.12: each restart lost them).
//   A count never throws into a call.
// ⚠ A SERVICE INSIDE A SERVICE. Work one process does for another (stp-web scanning for the bot's wallet watch) runs
//   inside asService(name, fn): its calls are counted under that name, apart from the process's own, and written as
//   their own line with "service":name (wallet watch, 22.12: its node calls must show on their own). The name is a
//   fixed word of ours (SERVICE_NAME), never a value from a request.
import { AsyncLocalStorage } from 'node:async_hooks'
import { ONCHAIN } from '../stocks/onchain-pools.mjs'
import { DINARI_RPCS } from '../../evm/core/stocks/registries.mjs'

/** The built-in keyless nodes: never paid, whatever the environment names. */
export const FREE_NODES = Object.freeze([...new Set([
  ...Object.values(ONCHAIN).map((c) => c.rpc),
  ...Object.values(DINARI_RPCS).flatMap((l) => l.map((n) => n.url)),
].filter(Boolean))])
/** How often stp-web logs its counts. */
export const RPC_USAGE_EVERY_MS = 3600e3
const ENV_NODE = /^STP_[A-Z0-9_]*RPC[A-Z0-9_]*$/
const FREE_ENV = /^STP_CODE_RPC_FREE_/
const METHOD = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/
/** One node however it is written: no spaces, no trailing slash. */
/** A sub-service's name: a fixed word of ours. */
export const SERVICE_NAME = /^[a-z][a-z0-9-]{1,31}$/
const serviceStore = new AsyncLocalStorage()
/** Runs fn with every JSON-RPC call it makes, awaited or not, counted under `service`. Returns what fn returns. */
export function asService (service, fn) {
  if (!SERVICE_NAME.test(String(service))) throw new Error('a service name is a fixed lower-case word')
  return serviceStore.run(service, fn)
}
/** The sub-service the current call runs under, or null. */
export const serviceNow = () => serviceStore.getStore() ?? null
const sameNode = (u) => String(u ?? '').trim().replace(/\/+$/, '')
const FREE_SAME = new Set(FREE_NODES.map(sameNode))

/** The URLs the host names in its environment, as paid nodes (a built-in keyless one excepted). */
export function paidNodesOf (env = process.env) {
  const out = new Set()
  for (const [k, v] of Object.entries(env || {})) {
    if (!ENV_NODE.test(k) || FREE_ENV.test(k) || typeof v !== 'string') continue
    for (const u of v.split(',').map(sameNode)) if (/^https?:\/\//.test(u) && !FREE_SAME.has(u)) out.add(u)
  }
  return out
}

/** The JSON-RPC methods of a request body, one per item; [] when it is not JSON-RPC. */
export function methodsOf (body) {
  if (typeof body !== 'string' || !body.includes('"jsonrpc"')) return []
  let j
  try { j = JSON.parse(body) } catch (_) { return [] }
  const items = Array.isArray(j) ? j : [j]
  return items.filter((x) => x && x.jsonrpc === '2.0').map((x) => (METHOD.test(String(x.method)) ? x.method : 'other'))
}

/**
 * A counter for one service. `count(url, init)` counts a request's calls; `take()` gives the counts since the last
 * take and starts again; `totals()` gives every count since start.
 */
export function createRpcUsage ({ env = process.env } = {}) {
  const paid = paidNodesOf(env)
  const fresh = () => ({ paid: {}, free: {} })
  let window = fresh()
  const all = fresh()
  // The sub-services' own counts (asService): name -> { window, all }. Never added to the process's own.
  const subs = new Map()
  const add = (o, label, m) => { o[label][m] = (o[label][m] || 0) + 1 }
  return {
    /** The label a URL is counted under. */
    labelOf (url) { return paid.has(sameNode(url)) ? 'paid' : 'free' },
    count (url, init, service = serviceNow()) {
      const methods = methodsOf(init && init.body)
      if (!methods.length) return 0
      const label = paid.has(sameNode(url)) ? 'paid' : 'free'
      let w = window, a = all
      if (service != null && SERVICE_NAME.test(String(service))) {
        if (!subs.has(service)) subs.set(service, { window: fresh(), all: fresh() })
        const s = subs.get(service); w = s.window; a = s.all
      }
      for (const m of methods) { add(w, label, m); add(a, label, m) }
      return methods.length
    },
    take () { const w = window; window = fresh(); return w },
    totals () { return { paid: { ...all.paid }, free: { ...all.free } } },
    /** Each sub-service's counts since the last take, by name; each starts again. */
    takeServices () { const out = {}; for (const [k, s] of subs) { out[k] = s.window; s.window = fresh() } return out },
    /** Each sub-service's counts since start, by name. */
    serviceTotals () { const out = {}; for (const [k, s] of subs) out[k] = { paid: { ...s.all.paid }, free: { ...s.all.free } }; return out },
  }
}

/** A fetch that counts each JSON-RPC call it sends through `usage`, then sends it as it came. */
export function countingFetch (inner, usage) {
  return function (input, init) {
    try { usage.count(typeof input === 'string' || input instanceof URL ? String(input) : input && input.url, init) } catch (_) { /* a count never fails a call */ }
    return inner(input, init)
  }
}

/** The line a run prints: the service, its chain when it has one, and the counts. Never a URL. */
export function usageLine ({ service, script = null, chain = null, window = null, counts }) {
  return '[rpc-usage] ' + JSON.stringify({ service, ...(script ? { script } : {}), ...(chain ? { chain } : {}), ...(window ? { window } : {}), paid: counts.paid, free: counts.free })
}

/**
 * Count every JSON-RPC call this process makes, from now on, through globalThis.fetch. `hourly`: a long-running service
 * (stp-web) logs each hour's counts; else one line when the process exits. Returns the counter. Call it once, at the
 * entry point, before anything takes the global fetch.
 * @param {{ service?: string, script?: string | null, env?: Record<string, string | undefined>, hourly?: boolean, write?: (l: string) => unknown, everyMs?: number }} [o]
 */
export function installRpcUsage ({ service, script = null, env = process.env, hourly = false, write = (l) => process.stderr.write(l + '\n'), everyMs = RPC_USAGE_EVERY_MS } = {}) {
  const usage = createRpcUsage({ env })
  if (typeof globalThis.fetch === 'function') globalThis.fetch = countingFetch(globalThis.fetch.bind(globalThis), usage)
  const chain = ((process.argv || []).find((a) => a.startsWith('--chain=')) || '').slice(8) || null
  if (hourly) {
    // A sub-service's line is written only for an hour it counted something: a quiet one stays out of the journal.
    const counted = (w) => Object.keys(w.paid).length || Object.keys(w.free).length
    const subLines = (win) => { for (const [k, w] of Object.entries(usage.takeServices())) if (counted(w)) write(usageLine({ service: k, script, chain, window: win, counts: w })) }
    const t = setInterval(() => { try { write(usageLine({ service, script, chain, window: '1h', counts: usage.take() })); subLines('1h') } catch (_) {} }, everyMs)
    if (t.unref) t.unref()
    // The part of the hour not yet written, at exit: written only when it counted something.
    process.on('exit', () => {
      try { const w = usage.take(); if (counted(w)) write(usageLine({ service, script, chain, window: 'exit', counts: w })); subLines('exit') } catch (_) {}
    })
  } else {
    process.on('exit', () => { try { write(usageLine({ service, script, chain, counts: usage.totals() })); for (const [k, w] of Object.entries(usage.serviceTotals())) write(usageLine({ service: k, script, chain, counts: w })) } catch (_) {} })
  }
  return usage
}
