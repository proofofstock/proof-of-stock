// @ts-check
// scripts/lib/test-verify-only.mjs: the world of the suites on the alerts of the chains served for verify alone: the real
// service over made-up nodes and lists, a pass of stp-health every fifteen minutes, the real alert code, and the owner's
// telephone. Time is turned by hand and the files are kept in memory, so a day takes a moment. No network.
import path from 'node:path'
import { memoryDir } from './test-memory-files.mjs'
import { keyOf } from './test-mint.mjs'

process.env.STP_CHAIN_SOLANA = '1' // read once, when the chain table is loaded: before any import of it
process.env.STP_CHAIN_BSC = '1'
const { createVerifyOnly, VERIFY_ONLY_CONFIG } = await import('../../apps/stocks-verify-only.mjs')
const { healthFile, readHealth, writeHealth, fingerprint } = await import('../../apps/verify-only-health.mjs')
const { readVerifyOnlyChecks } = await import('../stocks/verify-only-alerts.mjs')
const { alert } = await import('./alert.mjs')

export const MIN = 60e3, H = 60 * MIN
const MINTER = keyOf(7)
const FACTS = { paused: false, default_account_state: 'initialized', transfer_hook: null, permanent_delegate: null, multiplier: 1, next_multiplier: 1, next_at: 0 }

/**
 * A server with one chain on, and the owner's telephone. Everything the world does is in `w`, to be changed as time goes.
 * @param {'bsc' | 'solana'} chain
 * @param {number} [size]
 * @param {{ ondo?: number, both?: boolean, named?: boolean, seed?: number, dispute?: string[] }} [o]  how many tokens Ondo lists; both chains on, `chain` the one asked; xStocks' tokens T0, T1 and on, not all of one symbol; a seed for nodes taken by chance, where by turns would fall in step with the reads; tokens a run before this one, up for long, left in dispute
 */
export function server (chain, size = 8, { ondo = 1, both = false, named = false, seed = 0, dispute = [] } = {}) {
  const symbolOf = (/** @type {number} */ k) => (named && k < 1000 ? 'T' + k : 'Xx')
  const dir = memoryDir(), state = path.join(dir, 'alerts', 'state.json')
  const on = both ? ['bsc', 'solana'] : [chain]
  const address = (/** @type {number} */ k, /** @type {any} */ c = chain) => addressOf(c, k)
  const ondoAt = (/** @type {number} */ j) => addressOf('bsc', 1000 + j)
  let t = Date.parse('2026-12-01T12:00:00Z'), slot = 1000, turn = 0
  /** @type {string[]} */
  const told = []
  const w = {
    /** The one chain whose xStocks list is down, while listUp. */
    downOn: '',
    listUp: true, ondoUp: true, listed: size, walletsUp: true, siteUp: true,
    /** What a node says of the token k (1000 and on: Ondo's); null for a node that does not answer. @type {(node: number, k: number) => { symbol?: string | null, paused?: boolean } | null} */
    says: () => ({}),
    /** The node every read begins with, in place of chance. @type {number | null} */
    first: null,
  }
  const NODES = 3
  /** How often each token was asked about, second words apart. @type {Map<string, number>} */
  const asks = new Map()
  if (dispute.length) writeHealth(healthFile(dir), { at: t, started_at: 1, chains: Object.fromEntries(on.map((c) => [c, { split: { bad_since: 1, good_since: null, detail: { tokens: dispute.length, ids: dispute.map(fingerprint) } } }])), disputes_since: Object.fromEntries(on.map((c) => [c, 1])) })
  const readTokensOf = (/** @type {string} */ c) => async (/** @type {any} */ { addresses, start, without = [], onFacts = () => {} }) => {
    /** @type {Map<string, any>} */
    const all = new Map()
    if (!without.length) for (const a of addresses) asks.set(a, (asks.get(a) || 0) + 1)
    const known = new Map([...Array.from({ length: size }, (_, k) => /** @type {[string, number]} */ ([address(k, c), k])), ...Array.from({ length: ondo }, (_, j) => /** @type {[string, number]} */ ([ondoAt(j), 1000 + j]))])
    for (let i = 0; i < NODES; i++) {
      const node = (start + i) % NODES
      if (without.includes(`n${node}`) || w.says(node, 0) === null) continue
      slot++
      for (const a of addresses) { const s = w.says(node, known.get(a) ?? 0); all.set(a, { exists: true, symbol: s?.symbol === undefined ? symbolOf(known.get(a) ?? 0) : s.symbol, by: `n${node}`, ...(c === 'solana' ? { mintAuthority: MINTER, slot, facts: { ...FACTS, paused: s?.paused ?? false } } : {}) }) }
      break
    }
    onFacts(all)
    return all
  }
  const row = (/** @type {string} */ a, symbol = 'Xx') => ({ address: a, symbol, trading_halted: null, trading_halted_basis: 'not_reported' })
  const make = () => /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({
    fetchImpl: fetch, now: () => t, dir, chains: on, random: () => { if (w.first !== null) return (w.first + 0.5) / 0x7fffffff; if (seed) return (seed = seed * 48271 % 0x7fffffff) / 0x7fffffff; return (turn++ % NODES + 0.5) / 0x7fffffff },
    config: Object.fromEntries(on.map((c) => [c, { ...VERIFY_ONLY_CONFIG[c], readTokens: readTokensOf(c), ...(c === 'solana' ? { readWallets: async () => { if (!w.walletsUp) throw new Error('down'); return new Set([MINTER]) } } : {}) }])),
    readers: () => ({
      xstocks: async (/** @type {unknown} */ _f, /** @type {{ chain: string }} */ { chain: c }) => { if (!w.listUp || w.downOn === c) throw new Error('down'); return Array.from({ length: w.listed }, (_, k) => row(address(k, c), symbolOf(k))) },
      ondo: async () => { if (!w.ondoUp) throw new Error('down'); return Array.from({ length: ondo }, (_, j) => row(ondoAt(j))) },
    }),
  })))
  let vo = make(), ticks = 0
  const env = { STP_ALERT_STATE: state, STP_ALERT_TELEGRAM_TOKEN: 'none', STP_ALERT_TELEGRAM_CHAT: '1' }
  const fetchImpl = /** @type {any} */ (async (/** @type {unknown} */ _u, /** @type {any} */ o) => { told.push(JSON.parse(o.body).text); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })) })
  const pass = async () => { for (const c of readVerifyOnlyChecks({ now: t, siteUp: w.siteUp, file: healthFile(dir) })) await alert({ key: c.key, text: c.text, ok: !c.bad, parts: c.parts }, { env, fetchImpl, now: () => t, log: () => true, ...(c.everyMs ? { everyMs: c.everyMs } : {}) }) }
  return {
    w, dir, address, ondoAt, asks,
    /** What the site's file says of the tokens in dispute. */
    split () { const r = readHealth(healthFile(dir)); return 'health' in r ? r.health.chains[chain]?.split : undefined },
    now: () => t,
    /** Time goes by: the site's refresh every five minutes, stp-health every fifteen. @param {number} ms @param {(at: number) => void} [each] */
    async go (ms, each = () => {}) {
      for (let at = 0; at < ms; at += 5 * MIN) { t += 5 * MIN; each(at); if (w.siteUp) await vo.refresh(); if (++ticks % 3 === 0) await pass() }
    },
    /** Only stp-health runs. @param {number} ms */
    async wait (ms) { for (let at = 0; at < ms; at += 15 * MIN) { t += 15 * MIN; await pass() } },
    restart () { vo = make() },
    ask: (k = 0) => /** @type {any} */ (vo.verifyOf(chain, address(k)).body),
    /** The messages since the last look, the reminders apart. */
    told () { const m = told.splice(0); return m.filter((x) => !/STILL/.test(x)) },
    /** The reminders alone, since the last look. */
    still () { const m = told.splice(0); return m.filter((x) => /STILL/.test(x)) },
  }
}
/** A server whose chain has been on since the waiting window ended, the messages of that taken. */
/** @param {'bsc' | 'solana'} chain @param {number} [size] @param {{ ondo?: number, both?: boolean, named?: boolean, seed?: number, dispute?: string[] }} [o] */
export async function settled (chain, size, o) { const s = server(chain, size, o); await s.go(8 * H); const first = s.told(); return { ...s, first } }
/** The addresses `server` gives its tokens, for a file written before it. @param {'bsc' | 'solana'} chain @param {number} k */
export const addressOf = (chain, k) => (chain === 'solana' ? keyOf(60 + k) : '0x' + ((k >= 1000 ? 0x9000 - 1000 : 0x1000) + k).toString(16).padStart(40, '0'))
/** Messages cut to be shown in a failure. */
export const short = (/** @type {string[]} */ m) => m.map((x) => x.slice(0, 90)).join(' | ')
