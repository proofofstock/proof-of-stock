// @ts-check
// apps/stocks-web/terminal-next-ask.js: when the new terminal asks, and which answer it may show. No page in here: the
// request, the clocks and the timer are handed in, so a test drives them.
//
// ⚠ A LATE ANSWER NEVER REPLACES A NEWER QUESTION. Each answer is kept under its own question (chain, token, amount) and is
//   shown only while that question is still the one asked.
// ⚠ AN ANSWER IS KEPT FOR AS LONG AS IT HOLDS, no longer: switching the view or going back to an amount inside that time asks
//   nothing; past it the next look asks again.
// ⚠ TWO CLOCKS, AND EITHER MAY END IT (docs/how-to/re-check-before-signing.md). The page's own clock may stand still while
//   the computer sleeps, the wall clock may be set back: an answer is as old as the older of the two says, counted from
//   before the request was sent, and a wall clock that ran backwards ends it.
// ⚠ A REFUSAL KEEPS WHAT WAS THERE. On a limit or a failure the last answer for this token stays, with its own amount and
//   time, beside what went wrong and when to try again.

/** @typedef {{ chain: string, token: string, usd: number }} Question */
/** @typedef {{ mono: number, wall: number }} Moment  one moment on both clocks, in ms */
/** @typedef {{ q: Question, body: any, sent: Moment, life: number, at: number }} Kept  life: ms from `sent`; at: when it came, by the wall */
/** @typedef {{ message: string, limited: boolean, from: Moment, waitMs: number|null }} Trouble */
/** @typedef {{ q: Question|null, state: 'idle'|'asking'|'answered'|'trouble', answer: Kept|null, trouble: Trouble|null }} View */
/** @typedef {{ status: number, body: any }} Reply */

export const TYPING_MS = 600
/** What a refused visitor reads: a whole sentence, shown as it is. */
export const LIMITED = 'Many checks right now. Try again in a minute.'
/** How long an answer with no quote in it is kept: a list's verdict, which changes with the list. */
export const NO_QUOTE_MS = 30e3
const KEPT_MAX = 24
/** How far the wall clock may fall behind the page's own before it is read as set back. */
const SET_BACK_MS = 2000

/**
 * How long an answer holds, from before it was asked for: its own valid_until less its own generated_at, so a clock set
 * wrong here stretches nothing, and never past its quote. A quote or an allow whose time does not parse holds nothing.
 * @param {any} body
 */
export function lifeOf (body) {
  const own = Date.parse(body?.valid_until) - Date.parse(body?.generated_at), s = body?.quote?.valid_for_s
  if (!body?.quote) return body?.decision === 'allow' ? 0 : NO_QUOTE_MS
  return Number.isFinite(own) && own > 0 && Number.isFinite(s) && s > 0 ? Math.min(own, s * 1000) : 0
}

/** @param {Question} q */
const keyOf = (q) => `${q.chain}|${q.token.toLowerCase()}|${q.usd}`
/** @param {Question|null} a @param {Question} b */
const sameToken = (a, b) => a != null && a.chain === b.chain && a.token.toLowerCase() === b.token.toLowerCase()

/**
 * @param {object} o
 * @param {(q: Question) => Promise<Reply>} o.request   rejects only when no answer came
 * @param {(v: View) => void} o.show
 * @param {() => number} o.now                          ms, the page's own clock
 * @param {() => number} o.wall                         ms, the wall clock
 * @param {(f: () => void, ms: number) => any} o.later
 * @param {(t: any) => void} o.cancel
 */
export function createAsk ({ request, show, now, wall, later, cancel }) {
  /** @type {Map<string, Kept>} */
  const kept = new Map()
  /** @type {Map<string, Promise<void>>} */
  const flying = new Map()
  /** @type {Question|null} */
  let current = null
  /** @type {any} */
  let timer = null
  /** @type {Kept|null} */
  let last = null

  /** @returns {Moment} */
  const mark = () => ({ mono: now(), wall: wall() })
  /** Milliseconds since a moment, by the clock that says more. @param {Moment} m */
  const since = (m) => { const a = now() - m.mono, b = wall() - m.wall; return a < 0 || b < a - SET_BACK_MS ? Infinity : Math.max(a, b) }
  /** What is left of an answer, 0 once it is over. @param {Kept} k */
  const left = (k) => Math.max(0, k.life - since(k.sent))

  /** @param {View['state']} state @param {Kept|null} answer @param {Trouble|null} [trouble] */
  const say = (state, answer, trouble = null) => show({ q: current, state, answer, trouble })

  /** @param {Question} q @param {Moment} sent @param {Reply} r */
  function land (q, sent, r) {
    const mine = current != null && keyOf(current) === keyOf(q)
    if (r.status === 200 && r.body && typeof r.body.decision === 'string') {
      /** @type {Kept} */
      const k = { q, body: r.body, sent, life: lifeOf(r.body), at: wall() }
      kept.delete(keyOf(q)); kept.set(keyOf(q), k)
      while (kept.size > KEPT_MAX) kept.delete(/** @type {string} */ (kept.keys().next().value))
      if (!mine) return
      last = k
      return say('answered', k)
    }
    if (!mine) return
    const wait = Number(r.body?.retry_after_s), limited = r.status === 429
    say('trouble', sameToken(last && last.q, q) ? last : null, {
      limited, from: mark(), waitMs: Number.isFinite(wait) && wait > 0 ? wait * 1000 : null,
      message: limited ? LIMITED : r.status === 0 ? 'Could not reach the server' : r.status === 400 ? 'The check does not take this' : 'The check could not be made right now',
    })
  }

  function go () {
    timer = null
    const q = current
    if (!q) return
    const k = keyOf(q)
    if (flying.has(k)) return
    const sent = mark()
    flying.set(k, request(q).catch(() => ({ status: 0, body: null })).then((r) => { flying.delete(k); land(q, sent, r) }))
  }

  return {
    /**
     * The question now on the screen. An answer still good is shown at once; else it is asked after `wait` ms, and a
     * newer question before that replaces it.
     * @param {Question} q @param {{ wait?: number, fresh?: boolean }} [o]  fresh: ask even when an answer is kept
     */
    ask (q, { wait = 0, fresh = false } = {}) {
      if (timer != null) { cancel(timer); timer = null }
      const token = sameToken(current, q)
      current = q
      if (!token) last = null
      const k = kept.get(keyOf(q))
      if (k && !fresh && left(k) > 0) { last = k; return say('answered', k) }
      say('asking', last)
      if (wait > 0) timer = later(go, wait); else go()
    },
    /**
     * Takes back a question that has not been sent: what is typed now is no amount. The last answer stands, under its own
     * amount. One already sent, or refused, is left as it is.
     */
    hold () {
      if (timer == null) return
      cancel(timer); timer = null
      if (last) { current = last.q; say('answered', last) }
    },
    left,
    /** Milliseconds until a refusal said to try again. @param {Trouble} t */
    waitLeft: (t) => (t.waitMs == null ? 0 : Math.max(0, t.waitMs - since(t.from))),
    /** Leaves the question: nothing asked, nothing late shown. */
    leave () { if (timer != null) { cancel(timer); timer = null } current = null; last = null },
  }
}
