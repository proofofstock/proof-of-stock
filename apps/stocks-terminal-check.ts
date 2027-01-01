// apps/stocks-terminal-check.ts: GET /api/terminal_check, the amount field of the new terminal: check_before_buy's own answer
// for a chain, a contract address and an amount, under a limit of its own. Behind a switch (apps/stocks-terminal-switch.mjs).
//
// ⚠ ITS OWN COUNT, APART FROM THE FREE UNITS. A person who types amounts spends PER_CLIENT checks a minute here and none of
//   the free units an agent at the same address lives on; an agent's calls take nothing from the field. The whole site gives
//   PER_SITE of them a minute, so many addresses together cannot make it a second free API.
// ⚠ BY ADDRESS, NEVER BY A HEADER THAT SAYS "I AM THE PAGE": anyone can send one. The client is the server's own clientKey
//   (an IPv6 /56 is one client). Whoever calls this directly gets what the page gets: the plain check, a contract address
//   only, no wallet, no policy, no signature, at the same two counts.
// ⚠ THE LIMITS BELOW IT STAND. The quotes' and the node's shares (apps/stocks-simulate.mjs) are taken by the same checker for
//   the same address: this count only ever asks for less.
// ⚠ A REFUSED CALL TAKES NO PLACE, and says when a place comes free.

import type { IncomingMessage, ServerResponse } from 'node:http'
import { withNextBody } from './next-steps-web.mjs'
import { carry5xx } from './server-5xx-reasons.mjs'
import { codeFields } from '../evm/core/stocks/answer-codes.mjs'
import { parseInput } from '../evm/core/stocks/check-before-buy.mjs'
import { chainWords } from '../evm/core/stocks/chains.mjs'

/** Checks a minute for one client, and for all of them together. */
export const PER_CLIENT = 12
export const PER_SITE = 24
export const WINDOW_S = 60

export type Taken = { ok: true } | { ok: false, scope: 'address' | 'site', retryAfterS: number }

/** The two counts over the last minute. It keeps the checks let through and nothing else: PER_SITE entries at most. */
export function createTerminalLimit ({ now = Date.now }: { now?: () => number } = {}) {
  const windowMs = WINDOW_S * 1000
  let taken: { key: string, at: number }[] = []
  // Until the entry that has to leave has left. Entries stand in the order they came.
  const waitFor = (at: number, t: number): number => Math.max(1, Math.ceil((at + windowMs - t) / 1000))
  return {
    take (key: string): Taken {
      const t = now()
      // An entry from the future is a clock set back: dropped, or it would hold a place until the clock caught up.
      taken = taken.filter((x) => x.at <= t && t - x.at < windowMs)
      const mine = taken.filter((x) => x.key === key)
      const own = mine.length >= PER_CLIENT ? waitFor(mine[mine.length - PER_CLIENT].at, t) : 0
      const all = taken.length >= PER_SITE ? waitFor(taken[taken.length - PER_SITE].at, t) : 0
      if (own || all) return { ok: false, scope: own ? 'address' : 'site', retryAfterS: Math.max(own, all) }
      taken.push({ key, at: t })
      return { ok: true }
    },
    size: (): number => taken.length,
  }
}
export type TerminalLimit = ReturnType<typeof createTerminalLimit>

const SAID = {
  address: `This field makes ${PER_CLIENT} checks a minute for one address`,
  site: `This field makes ${PER_SITE} checks a minute for everyone together, and they are taken`,
} as const
/** The refusal: whose count is full, and when to ask again, as seconds and as a time. */
export const limitedBody = (r: { scope: 'address' | 'site', retryAfterS: number }, nowMs: number): Record<string, unknown> => ({
  error: `${SAID[r.scope]}; ask again in ${r.retryAfterS} s`, ...codeFields('rate_limited'), limit: r.scope, retry_after_s: r.retryAfterS, retry_at: new Date(nowMs + r.retryAfterS * 1000).toISOString(),
})

const FIELDS = ['chain', 'token', 'usd'] as const
const ONLY = 'send chain, token (a 0x contract address) and usd, each once and nothing else; a ticker, a wallet, a policy or a signature is taken by /api/check_before_buy'
/** This route's own `fix`: check_before_buy's promises a ticker, which this field does not take. */
export const FIELD_FIX = `To fix: send chain (${chainWords('check_before_buy')}), token as the 0x contract address and usd as a number; for the address behind a ticker or a name ask /api/find?q= first.`
const ADDRESS = /^0x[0-9a-fA-F]{40}$/

export interface CheckResult { status: number, body: unknown, headers?: Record<string, string> }
export interface RouteParts {
  checker: { run: (raw: unknown, ctx: { fromText: boolean, ip: string, startedAt: number }) => Promise<CheckResult> }
  send: (res: ServerResponse, status: number, body: unknown, type?: string, headers?: Record<string, string>) => unknown
  clientIp: (req: IncomingMessage) => string
  clientKey: (ip: string) => string
  now?: () => number
  limit?: TerminalLimit
  log?: (line: string) => void
}

/** GET only, for this site's own page: no CORS header, so another site's page cannot read the answer in a browser. */
export function createTerminalCheckRoute ({ checker, send, clientIp, clientKey, now = Date.now, limit = createTerminalLimit({ now }), log = console.log }: RouteParts) {
  const noStore = { 'cache-control': 'no-store' }
  // One line a UTC day with the number of refusals, and no address. The count is in memory: a restart starts it again.
  const dayOf = (): string => new Date(now()).toISOString().slice(0, 10)
  let day = dayOf(), refused = 0
  const roll = (): void => {
    const today = dayOf()
    if (today === day) return
    log(`[terminal] ${day}: ${refused} amount checks refused by the field's limit`)
    day = today
    refused = 0
  }
  setInterval(roll, 3600e3).unref()
  return async function routeTerminalCheck (req: IncomingMessage, res: ServerResponse, url: URL): Promise<unknown> {
    const startedAt = now()
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' }, undefined, { ...noStore, allow: 'GET' })
    const refuse = (error: string): unknown => send(res, 400, { error, ...codeFields('bad_arguments'), fix: FIELD_FIX }, undefined, noStore)
    const names = [...url.searchParams.keys()]
    if (names.length !== FIELDS.length || !FIELDS.every((f) => names.includes(f))) return refuse(ONLY)
    const raw = Object.fromEntries(url.searchParams)
    if (!ADDRESS.test(raw.token)) return refuse(ONLY)
    const p = parseInput(raw, { fromText: true })
    if (p.error) return refuse(p.error)
    const ip = clientIp(req), t = limit.take(clientKey(ip))
    roll()
    if (!t.ok) refused++
    if (!t.ok) return send(res, 429, limitedBody(t, now()), undefined, { ...noStore, 'retry-after': String(t.retryAfterS) })
    const r = await checker.run(raw, { fromText: true, ip, startedAt })
    return send(carry5xx(r, res), r.status, withNextBody('check_before_buy', r, p.input), undefined, { ...noStore, ...(r.headers ?? {}) })
  }
}
