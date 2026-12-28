// @ts-check
// apps/answer-first.mjs: the answer first, the payment after it, one way for every route and MCP tool that can take one.
//
// There is no refund of a payment, so a call that would be refused must be refused before the payment is taken. Where a
// payment would be taken for a call (apps/stocks-web.mjs limitGate and passGate, `refuses`), the call's own answer is
// made there first, once: a refusal goes out and the payment stays with its owner; anything else is kept while the
// payment settles and is the one sent, so nothing that turns in those seconds (a list grown too old, a new reading) can
// make a refusal of it.
//
// ⚠ NOTHING IS MADE BEFORE THE GATE FOR A CALL THAT BRINGS NO PAYMENT: it gets the limit's answer as before, and costs
//   the server nothing more. A header in the form of a payment that then is none counts as a failed payment, and past
//   PASS_FAIL_MAX of them a client is refused before anything is made. A refused call counts as none, since its payment
//   is never looked at; its units are counted apart (one, when it failed on our side), and past a free minute's worth of
//   them in a minute the caller gets a 429 before anything is made, which says the payment was not taken and where a pass
//   is sold (askedUntaken in apps/stocks-web.mjs). Nor does such a refusal carry what a paid or free one does: a ticker's
//   candidates are left out (withoutCandidates).
// An answer that asks a node or a quote source (simulate_buy, check_before_buy, a wallet scan) is never made for a call
// not paid yet: `look` runs only its first steps, from memory, and hands back a refusal or null.
// A refusal is not always an HTTP error: simulate_buy says 200 and outcome `refused` for a ticker that names no single
// token or a token it will not quote, and check_before_buy 200 and `unknown` when the issuer's list could not be read. Such
// an answer, known from memory, says in `refused` which status it amounts to (refusedAs).

/**
 * @template A
 * @typedef {{ answer: () => Promise<A>, refuses: () => Promise<number> }} AnswerFirst
 */

/**
 * @template A
 * @param {object} o
 * @param {() => A | Promise<A>} o.make        the whole answer; run at most once
 * @param {(a: A) => number} o.refused         0 for an answer, else the status it is refused with: under 500 for what was
 *   asked, 500 and over for a failure of ours
 * @param {(() => A | null | Promise<A | null>) | null} [o.look]  for a costly answer: a refusal known from memory, or
 *   null. Given, `make` is never run before the payment, and a refusal it finds is the answer
 * @returns {AnswerFirst<A>}
 */
export function answerFirst ({ make, refused, look = null }) {
  /** @type {Promise<A> | null} */
  let made = null
  const answer = () => (made ??= Promise.resolve().then(make))
  const refuses = async () => {
    if (made || !look) return refused(await answer())
    const found = await look()
    if (found == null) return 0
    made = Promise.resolve(found)
    return refused(found)
  }
  return { answer, refuses }
}

/** An answer a route has written and nobody has sent: it stands where the response stands in the route's own code. */
export class HeldAnswer {
  /** @type {[status: number, body: unknown, type?: string, extra?: Record<string, unknown>] | null} */
  sent = null
  get status () { return this.sent ? this.sent[0] : 500 }
  get refused () { return this.status >= 400 ? this.status : 0 }
}

/**
 * What `write` says when it is handed a HeldAnswer in place of the response. A route that says nothing is a fault.
 * @param {(out: HeldAnswer) => unknown} write
 * @returns {Promise<HeldAnswer>}
 */
export async function heldAnswer (write) {
  const out = new HeldAnswer()
  await write(out)
  if (!out.sent) throw new Error('the route made no answer')
  return out
}

/**
 * The status a route's answer is refused with, or 0: its own, or the one a 200 amounts to when nothing was given.
 * @param {{ status: number, refused?: number }} r
 */
export const refusedAs = (r) => (r.status !== 200 ? r.status : r.refused ?? 0)

/**
 * The same for a JSON-RPC answer: 0, 400, or 503 when its action is to ask again.
 * @param {any} json
 */
export const toolRefusedAs = (json) => {
  const said = json?.error ? json.error.data : json?.result?.isError ? json.result.structuredContent ?? {} : null
  return said === null ? 0 : said?.action === 'ask_again_later' ? 503 : 400
}

/** What a refused ticker says to a caller who sent a payment that was not taken, and has no free unit for the call. */
export const NO_CANDIDATES = 'This ticker or ISIN names no single issuer-listed token here. The tokens it may mean are left out of this answer, because no payment was taken for it. Ask again within the free minute, or with a pass or a key, to see them; or send the contract address.'

/**
 * A refused ticker without its candidates: the code, the reason and the sentence above, and nothing else of the answer,
 * whose own sentence and next steps name the candidates too. Any other body is given back as it is. Takes a route's JSON
 * body or a tool's JSON-RPC answer. simulate_buy's refusal keeps its form, with no candidates in its verdict.
 * @param {any} body
 * @returns {any}
 */
export function withoutCandidates (body) {
  const inTool = Boolean(body?.jsonrpc && body.result)
  const said = inTool ? body.result.structuredContent : body
  if (said?.outcome === 'refused' && said.verdict?.candidates?.length) {
    const { next: _next, ...rest } = said
    const kept = { ...rest, summary: NO_CANDIDATES, verdict: { ...said.verdict, candidates: [] } }
    return inTool ? { ...body, result: { ...body.result, content: [{ type: 'text', text: NO_CANDIDATES }, { type: 'text', text: JSON.stringify(kept) }], structuredContent: kept } } : kept
  }
  if (!said || !Array.isArray(said.candidates) || !said.candidates.length) return body
  const bare = { error: NO_CANDIDATES, code: said.code, reason: said.reason, ...(said.action ? { action: said.action } : {}) }
  return inTool ? { jsonrpc: body.jsonrpc, id: body.id, result: { content: [{ type: 'text', text: NO_CANDIDATES }], structuredContent: bare, isError: true } } : bare
}
