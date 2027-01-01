// @ts-check
// apps/terminal-next-model.test.mjs: what the new terminal says about an answer (apps/stocks-web/terminal-next-model.js), and
// when it asks (apps/stocks-web/terminal-next-ask.js). The answers are apps/terminal-next.fixture.mjs, put through the server's own
// functions for their code, their unread rules and the question to a human.
//   - the right verdict is the answer's decision, for each of the three;
//   - "not real" only for a look-alike the answer names, never for another issuer's token, one on no list or one not read;
//   - a listing the chain contradicts, an address that starts like the issuer's, a pause, no route, a drained pool: each by
//     its own reason, and never as a test buy that did not hold, because none is made;
//   - a missing figure is said to be missing;
//   - a late answer to an old amount is never shown, an answer lives as long as its quote, a refusal keeps the last one.
//
// Every fixture is made up. Run: node apps/terminal-next-model.test.mjs
import * as M from './stocks-web/terminal-next-model.js'
import { createAsk, lifeOf, TYPING_MS, NO_QUOTE_MS, SLOW_MS, REQUEST_MS } from './stocks-web/terminal-next-ask.js'
import { answer, rule, W, TOKEN, REAL, NOW, HELD, SILENT, FAKE } from './terminal-next.fixture.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail !== undefined ? ': ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500) : '')) } }

/** @param {any} a @param {any} [known] */
const read = (a, known) => { const id = M.identityOf(a, W, known); return { id, p: M.priceOf(a, W, id, NOW) } }

console.log('whose token it is')
{
  const { id, p } = read(answer(), { name: 'Example Corp' })
  check('the issuer\'s own token is real, on whose list and on which chain', id.kind === 'real' && id.title === 'This is the real EXAc' && id.text === "On Coinbase's official list · Example Corp · Base", id)
  check('an allow says the checks passed, for the amount asked', p?.tone === 'good' && p.title === 'The checks passed' && /\$100/.test(p.text), p)
}
{
  const { id, p } = read(answer({ rules: FAKE, symbol: null, issuer: null, quote: null }))
  check('a look-alike the answer names is not real, with the real address beside it', id.kind === 'imitates' && id.title === 'This is not the real EXAc' && id.realAddress === REAL && id.tone === 'bad', id)
  check('and the first verdict is then the whole answer', p === null)
  const odd = read(answer({ rules: [FAKE[0], { ...FAKE[1], evidence: { impostor: { imitates_symbol: 'EXAc', listed_address: 'https://example.com' } } }], symbol: null })).id
  check('an address that is none is never shown as the real one', odd.kind === 'imitates' && odd.realAddress === undefined, odd)
}
{
  /** @type {[string, any, string][]} */
  const others = [
    ['another issuer\'s token', { issuer: 'Dinari', symbol: 'EXA', rules: [rule('issuer_listed', null, { reason: 'other_issuer' })] }, 'other_issuer'],
    ['another issuer\'s token, called not listed here', { issuer: 'Dinari', symbol: 'EXA', rules: [rule('issuer_listed', false, { reason: 'other_issuer' })] }, 'other_issuer'],
    ['a token on no list', { issuer: null, symbol: null, rules: [rule('issuer_listed', false, { reason: 'not_listed', evidence: { checked_issuers: ['coinbase', 'dinari'] } })] }, 'not_listed'],
    ['a token on no list that only borrows a ticker', { issuer: null, symbol: null, rules: [FAKE[0], rule('not_lookalike', false, { reason: 'ticker_reused', evidence: FAKE[1].evidence })] }, 'not_listed'],
    ['a list that was not read', { issuer: null, symbol: null, rules: [rule('issuer_listed', null, { reason: 'unread' }), rule('not_lookalike', null, { reason: 'unread' })] }, 'unread'],
  ]
  const wrong = others.filter(([, o, kind]) => { const id = read(answer(o)).id; return id.kind !== kind || /\bfake\b(?<!not make it a fake)|not the real|look-?alike/i.test(id.title + ' ' + id.text) }).map(([l]) => l)
  check('another issuer\'s token, one on no list and one not read are never called fake', wrong.length === 0, wrong)
  const o = read(answer(others[0][1]))
  check('another issuer\'s token is named with its issuer and with whose it is not', o.id.title === "This is Dinari's EXA, not Coinbase's", o.id)
  const n = read(answer(others[2][1]))
  check('a token on no list names the lists read, and says that this alone is no proof', /Coinbase's or Dinari's list for Base/.test(n.id.text) && /alone does not make it a fake/.test(n.id.text), n.id)
  check('and the answer\'s deny is beside it, by its reason', n.p?.tone === 'bad' && n.p.title === "Don't buy it now" && /on no issuer list/.test(n.p.text), n.p)
}
{
  const bare = { issuer: null, symbol: null, quote: null }, held = (/** @type {string} */ held_reason, /** @type {any} */ o = {}) => answer({ ...bare, rules: [rule('issuer_listed', false, { reason: 'listing_contradicted', evidence: { held_reason }, ...o }), ...['not_lookalike', 'simulated_buy', 'max_premium'].map((x) => rule(x, null, { reason: 'not_reached' }))] })
  const c = ['factory_conflict', 'issuer_prefix_mismatch', 'sources_disagree', 'a_new_one'].map((x) => read(held(x)))
  check('a listing the chain contradicts is a deny told as that, never as a token on no list', c.every(({ id, p }) => id.kind === 'contradicted' && id.tone === 'bad' && /blockchain contradicts/.test(id.title) && /list names this address/.test(id.text) && !/on no issuer list|fake/.test(id.title + id.text) && p?.tone === 'bad' && /contradicts the listing/.test(p.text)), c)
  const w = read(held('newly_listed', { ok: null, reason: 'listing_not_backed_yet' }))
  check('a listing not confirmed yet is neither real nor unread', w.id.kind === 'unread' && /isn't confirmed yet/.test(w.id.title) && !/could not be read/.test(w.id.text) && w.p?.tone === 'wait', w)
  const like = read(answer({ ...bare, rules: [rule('issuer_listed', false, { reason: 'not_listed' }), rule('not_lookalike', false, { reason: 'issuer_like_address', evidence: { issuer_like_address: { prefix: '0xa1' } } })] }))
  check('an address that starts like the issuer\'s says so, and is not the issuer\'s', like.id.tone === 'bad' && like.id.title === "This is not Coinbase's token" && /starts like Coinbase's/.test(like.id.text) && !/fake|not the real/.test(like.id.title + like.id.text) && /starts like Coinbase's/.test(String(like.p?.text)), like)
  const naming = read(answer({ ...bare, rules: [FAKE[0], rule('not_lookalike', false, { reason: 'impostor', evidence: { impostor: { imitates_symbol: null, listed_address: null } } })] })).id
  check('a look-alike that copies the issuer\'s naming alone is one, with no token named', naming.kind === 'imitates' && naming.title === 'This token is a look-alike' && naming.copies === '' && naming.realAddress === undefined, naming)
}
{
  const V = (/** @type {any} */ o, status = 200) => M.identityOfVerify({ status, body: { listed: false, issuer: null, symbol: null, impostor: null, issuer_like_address: null, checked_issuers: ['coinbase'], coverage_verdict: 'definite', code: 'not_listed', ...o } }, { chain: 'base' }, W)
  const on = { listed: true, issuer: 'coinbase', symbol: 'EXAc', name: 'Example Corp', code: 'issuer_listed' }
  const got = [V(on), V({ ...on, code: 'verdict_unknown', coverage_verdict: 'none' }), V({ impostor: { imitates_symbol: 'EXAc', listed_address: REAL } }), V({ ...on, issuer: 'dinari' }), V({}), V({ coverage_verdict: 'none' }), V({ reason: 'factory_conflict' }, 503), V({ reason: 'registry_unavailable' }, 503)].map((x) => x?.kind)
  check('the free answer alone gives the first verdict, and "can\'t tell" for what it does not settle', got.join() === 'real,unread,imitates,other_issuer,not_listed,unread,contradicted,unread' && M.identityOfVerify({ status: 0, body: null }, { chain: 'base' }, W) === null, got.join())
}

console.log('whether the price can be trusted')
{
  const deny = read(answer({ rules: [rule('max_price_impact', false, { reason: 'over_limit', value: 0.071, limit: 0.02 })], usd: 10000 })).p
  check('a deny over the amount says so, with its value and its limit', deny?.tone === 'bad' && deny.title === "Don't buy for $10,000" && /\+7\.10%, the limit is 2%/.test(deny.text), deny)
  const halted = read(answer({ rules: [rule('trading_not_halted', false, { reason: 'halted' })] })).p
  check('a deny over the token itself does not blame the amount', halted?.tone === 'bad' && halted.title === "Don't buy it now" && /halted/.test(halted.text), halted)
  const closed = read(answer({ rules: [...HELD, ...SILENT], market: { session: 'closed' } }))
  check('a held price with the market closed: not confirmed now, and since when', closed.p?.tone === 'wait' && closed.p.title === "Price can't be confirmed now" && /^The US market is closed, Coinbase's price is its last quote \(9 Nov, 21:00 UTC\)$/.test(closed.p.text), closed.p)
  const early = read(answer({ rules: HELD, market: { session: 'pre' } })).p, open = read(answer({ rules: HELD })).p
  check('before the open it is not called closed, and in the open session the market is not blamed', !/closed/.test(String(early?.text)) && /not open yet/.test(String(early?.text)) && !/market/.test(String(open?.text)), [early, open])
  /** @type {[string, string, RegExp, boolean][]} */
  const why = [['simulated_buy', 'paused', /token is paused/, false], ['simulated_buy', 'not_minted', /none have been made yet/, false], ['simulated_buy', 'no_route', /No exchange we ask/, true], ['simulated_buy', 'no_fit_quote', /fit quote/, true], ['simulated_buy', 'sell_back_low', /return too little/, true],
    ['simulated_buy', 'a_new_one', /no \(a new one\)/, false], ['min_liquidity', 'no_pool', /has no pool/, false], ['transfers_allow_buyer', 'transfers_paused', /Transfers of the token are paused/, false], ['max_premium', 'reference_frozen_gap_too_large', /stands still/, false]]
  const off = why.filter(([r, reason, say, amount]) => { const p = read(answer({ quote: null, rules: [rule(r, false, { reason })] })).p; return !p || !say.test(p.text) || /test buy|did not hold/i.test(p.text) || (p.title === "Don't buy for $100") !== amount }).map((x) => x[1])
  check('a deny names its own reason, blames the amount only for what is about it, and speaks of no test buy', off.length === 0, off)
  const facts = ['pool_down', 'pool_fall_pending', 'sequencer_not_up', 'reference_frozen'].map((reason) => read(answer({ rules: [rule(reason.startsWith('pool') ? 'pool_not_drained_24h' : 'max_premium', null, { reason, limit: 0.03 })] })).p)
  check('a fact already read is told as one, in the server\'s words, never as something not read', facts.every((p) => p?.tone === 'wait' && !/not read|not confirmed this time/i.test(p.text)) && /already drained or gone/.test(String(facts[0]?.text)) && /Base's sequencer/.test(String(facts[2]?.text)) && /past the limit/.test(String(facts[3]?.text)), facts)
  const human = read(answer({ rules: SILENT })).p
  check('what only a human can settle says what the list is silent on, in the server\'s words', human?.title === 'The price fits, the rest is your call' && human.text === "Coinbase's list does not say whether trading in the share is halted or whether a change of the share multiplier is coming", human)
  // The heading by what is open: the price only where the price is.
  const PRICE = "Price can't be confirmed now", PART = 'Not everything could be checked'
  const impact = rule('max_price_impact', null, { reason: 'no_mid_at_quote' }), pool = rule('pool_not_drained_24h', null, { reason: 'pool_not_tracked' })
  /** @type {[string, any, string][]} */
  const heads = [['held', { rules: HELD }, PRICE], ['held, and the pool', { rules: [...HELD, pool] }, PRICE], ['the price unread', { rules: [rule('max_premium', null, { reason: 'no_reading' }), impact] }, PRICE], ['no quote', { quote: null, rules: [rule('simulated_buy', null, { reason: 'quote_unavailable' })] }, PRICE],
    ['impact and pool', { rules: [impact, pool] }, PART], ['the pool\'s depth', { rules: [rule('min_liquidity', null, { reason: 'unread' })] }, PART], ['the sale, with a quote', { rules: [rule('simulated_buy', null, { reason: 'sell_unread' })] }, PART]]
  const wrong = heads.filter(([, o, title]) => read(answer(o)).p?.title !== title).map(([what, o]) => [what, read(answer(o)).p])
  check('the heading names what is open: the price only where the price is', wrong.length === 0, wrong)
  const stays = read(answer({ rules: [impact, pool] })), passes = read(answer({ rules: [rule('min_liquidity', null, { reason: 'unread' })] })).p
  check('what another try may not clear is not called unconfirmed "this time"', /^Not confirmed: how far/.test(String(stays.p?.text)) && /^Not confirmed this time: whether the pool is deep/.test(String(passes?.text)), [stays.p, passes])
  const both = answer({ rules: [...HELD, pool] }), rest = M.unreadRows(both, W, read(both).p)
  check('with both open the price is told and the rest stays below', !/drained/.test(String(read(both).p?.text)) && rest.length === 1 && /drained/.test(rest[0].what) && !/in a minute/.test(rest[0].clears), rest)
  // A pool drained, gone or falling is said first, whatever the price: the heading and the text together.
  for (const [chain, issuer] of [['base', 'Coinbase'], ['robinhood', 'Robinhood']]) {
    const closing = { session: 'post' }, lead = 'The US market has closed for the day', off = []
    for (const [reason, fact] of [['pool_down', 'A pool this buy goes through is already drained or gone'], ['pool_fall_pending', 'A fall in a pool this buy goes through was seen and is not confirmed yet']]) {
      const gone = rule('pool_not_drained_24h', null, { reason })
      /** @type {[any, string][]} */
      const cases = [[{ rules: [...HELD, gone], market: closing }, `${fact}. ${lead}, ${issuer}'s price is its last quote (9 Nov, 21:00 UTC)`], [{ rules: [...HELD, gone] }, `${fact}. ${issuer}'s last price (9 Nov, 21:00 UTC) is too old to rely on`],
        [{ rules: [gone], market: closing }, `${fact}. ${lead}; ${issuer}'s price is from 14:59:00 UTC`], [{ rules: [gone, impact] }, fact],
        [{ quote: null, rules: [rule('simulated_buy', null, { reason }), gone] }, fact], [{ rules: [rule('max_premium', null, { reason: 'no_reading' }), gone] }, `${fact}. Not confirmed this time: whether the price is close enough to ${issuer}'s`]]
      for (const [o, text] of cases) { const a = answer({ chain, issuer, ...o }), p = read(a).p; if (p?.title !== "The buy can't be confirmed now" || p.text !== text || M.unreadRows(a, W, p).some((r) => /pool this buy/.test(r.what))) off.push(p) }
    }
    check(`${issuer}: a drained or falling pool comes first, under a heading no milder, and the price after it`, off.length === 0, off)
  }
  // The market's hours and the issuer's price, the same way on both chains.
  for (const [chain, issuer] of [['base', 'Coinbase'], ['robinhood', 'Robinhood']]) {
    const at = (/** @type {any} */ o) => { const a = answer({ chain, issuer, ...o }); return { text: String(read(a).p?.text), q: M.quoteOf(a, W) } }
    const timeless = HELD.map((r) => ({ ...r, evidence: { ...r.evidence, updated_at: undefined } })), noTime = rule('max_reference_age', true)
    const held = at({ rules: HELD, market: { session: 'post' } }), heldNoTime = at({ rules: timeless, market: { session: 'post' } }), fresh = at({ rules: [impact, pool], market: { session: 'closed' } }), freshNoTime = at({ rules: [impact, noTime], market: { session: 'closed' } }), day = at({ rules: [impact, pool] })
    check(`${issuer}: a held price with the market closed is its last quote, with its time or that there is none`, held.text === `The US market has closed for the day, ${issuer}'s price is its last quote (9 Nov, 21:00 UTC)` && heldNoTime.text === `The US market has closed for the day, ${issuer}'s price is its last quote. Its time is not given`, [held.text, heldNoTime.text])
    check(`${issuer}: a fresh price after hours is from its time, never a last quote`, fresh.text.endsWith(`. The US market is closed; ${issuer}'s price is from 14:59:00 UTC`) && freshNoTime.text.endsWith(`. The US market is closed; ${issuer}'s price is given without its time`) && !/last/.test(fresh.q.words + fresh.text.replace('last 24 hours', '')), [fresh.text, freshNoTime.text])
    check(`${issuer}: with the market open its hours are not mentioned`, !/market/.test(day.text), day.text)
    check(`${issuer}: a gap to a held price is one to its last price, and says so`, held.q.held && held.q.words.includes(`than ${issuer}'s last price,`) && !fresh.q.held && fresh.q.words.includes(`than ${issuer}'s price,`) && !day.q.held, [held.q.words, fresh.q.words])
    check(`${issuer}: an allow after hours says so too`, at({ market: { session: 'post' } }).text === `For $100, under our default limits. The US market has closed for the day; ${issuer}'s price is from 14:59:00 UTC`)
  }
  const wallet = read(answer({ chain: 'robinhood', issuer: 'Robinhood', symbol: 'EXA', rules: [rule('transfers_allow_buyer', null, { reason: 'buyer_unknown' })] })).p
  const spent = (/** @type {any} */ a) => M.priceOf(a, W, M.identityOf(a, W), NOW, true)
  check('once the answer has run out no price of it fits any more, and no check passes', spent(answer({ rules: SILENT }))?.title === 'The rest is your call' && spent(answer())?.tone === 'wait' && /run out/.test(String(spent(answer())?.text)))
  check('a rule that needs the wallet says so', wallet?.title === 'The rest depends on your wallet', wallet)
  const down = read(answer({ quote: null, rules: [rule('simulated_buy', null, { reason: 'unread' }), rule('max_premium', null, { reason: 'unread' }), rule('max_price_impact', null, { reason: 'unread' })] }))
  check('a silent source is a price not confirmed, never a pass', down.p?.tone === 'wait' && down.p.title === "Price can't be confirmed now", down.p)
  const words = [closed.p, early, open, human, wallet, down.p].map((x) => `${x?.title} ${x?.text}`).join(' ')
  check('no sentence counts the checks or says the issuer hides something', !/\b(two|three|\d+) checks?\b/i.test(words) && !/doesn.t publish/i.test(words), words)
}
{
  const bad = []
  for (const decision of /** @type {const} */ (['allow', 'deny', 'unknown'])) {
    const a = answer(decision === 'deny' ? { rules: [rule('min_liquidity', false, { reason: 'under_limit', value: 900, limit: 50_000 })] } : decision === 'unknown' ? { rules: SILENT } : {})
    const tone = read(a).p?.tone
    if (a.decision !== decision || tone !== { allow: 'good', deny: 'bad', unknown: 'wait' }[decision]) bad.push(decision + ' ' + tone)
    // The decision alone is followed: rules that all hold do not make a pass of an unknown.
    if (M.priceOf({ ...answer(), decision }, W, read(answer()).id, NOW)?.tone !== { allow: 'good', deny: 'bad', unknown: 'wait' }[decision]) bad.push('forced ' + decision)
  }
  check('the verdict on the screen is the answer\'s decision, all three', bad.length === 0, bad)
}

console.log('what is left to name')
{
  const a = answer({ rules: [...HELD, ...SILENT], market: { session: 'closed' } }), p = read(a).p
  const rows = M.unreadRows(a, W, p)
  check('the list under the answer has only what the verdict did not name', rows.length === 2 && rows.every((r) => /^Whether/.test(r.what)) && /halted/.test(rows[0].what), rows)
  const only = answer({ rules: SILENT })
  check('and is empty when the verdict named it all', M.unreadRows(only, W, read(only).p).length === 0)
}

console.log('the figures')
{
  const q = M.quoteOf(answer(), W)
  check('the gap, the scale and its limit are the answer\'s own', q.gap === 0.004 && q.limit === 0.03 && Math.abs((q.at ?? 0) - 56.667) < 0.01 && /^\+0\.40%, you pay more than Coinbase's price/.test(q.words), q)
  check('a gap past the scale stays at its end', M.quoteOf(answer({ rules: [rule('max_premium', false, { value: -0.2, limit: 0.03, evidence: { reference_usd: 200 } })] }), W).at === 2)
  check('a gap that rounds to nothing has no sign', M.pct(0.00001) === '0.00%' && M.pct(-0.00001) === '0.00%' && M.pct(-0.0123) === '\u22121.23%')
  const none = M.quoteOf(answer({ quote: null }), W)
  check('with no quote there is no figure, and it says so', none.out === null && none.price === null && none.gap === null && none.at === null && none.words === 'No quote for this amount now', none)
  const f = M.factsOf(answer({ quote: null, market: null, rules: [rule('min_liquidity', null), rule('transfers_allow_buyer', null)] }))
  check('a fact not read is said to be not read', f.map((x) => x.v).join() === 'not known,not read,not read,no quote', f)
}
{
  const p = (/** @type {string} */ s) => { const r = M.parseAmount(s, W); return 'usd' in r ? r.usd : 'no' }
  check('the amount: one to a million dollars, two decimals', ['1', '1000000', '$2,500', ' 12.5 ', '0.99', '1000001', '1e3', '-5', '12.345', '', 'abc'].map(p).join() === '1,1000000,2500,12.5,no,no,no,no,no,no,no', ['1', '1000000', '$2,500', ' 12.5 ', '0.99', '1000001', '1e3', '-5', '12.345', '', 'abc'].map(p).join())
  const c = (/** @type {string} */ s) => 'usd' in M.parseAmount(s, W)
  check('a comma someone typed is thousands or nothing: cents are never read as thousands', c('1,000') && c('12,500.50') && c('1000') && !c('12,50') && !c('1,5000') && !c('1,') && !c('1,6') && !c('1,60') && !c('1,0000') && !c('12 50') && c('$1 600'))
  const a = answer({ rules: SILENT }), k = /** @type {any} */ (M.keyFields(a))
  check('the agent\'s fields are the answer\'s, name for name', k.decision === a.decision && k.code === a.code && k.action === a.action && k.human_question === a.human_question && k.unchecked_detail === a.unchecked_detail && k.quote.tokens_out === a.quote.tokens_out)
  check('ask_human reads as asking a human, and a deny never as a buy', a.action === 'ask_human' && /asks its human/.test(M.agentLine(a)) && !/may buy/.test(M.agentLine(answer({ rules: [rule('min_liquidity', false)] }))) && /may buy for \$100,/.test(M.agentLine(answer())), [a.action, M.agentLine(a)])
  check('an allow that has run out is no leave to buy', !/may buy/.test(M.agentLine(answer(), true)) && /run out/.test(M.agentLine(answer(), true)))
  const odd = /** @type {any} */ ({ ...answer({ chain: 'base' }), chain: 'constructor', market: { session: 'toString' } })
  check('a name every object has is no chain, no session and no rule', M.identityOf(odd, W).text.endsWith('constructor') && M.sessionWord(odd.market) === null && M.ruleText('constructor', W, 'x') === 'one of its rules' && M.own(W.chains, 'constructor') === undefined)
  check('the request is one an agent can send as it is', JSON.parse((M.curlOf({ chain: 'base', token: TOKEN, usd: 5 }, 'https://example.com').match(/-d '(.*)'$/) ?? [])[1]).params.arguments.usd === 5)
}

console.log('when it asks, by a clock of its own')
{
  let t = 0, slept = 0
  /** @type {{ at: number, f: () => void }[]} */
  let timers = []
  /** @type {{ q: any, done: (r: any) => void, fail: () => void }[]} */
  const sent = []
  /** @type {any[]} */
  const seen = []
  const ask = createAsk({ now: () => t, wall: () => 1e12 + t + slept, later: (f, ms) => { const x = { at: t + ms, f }; timers.push(x); return x }, cancel: (x) => { timers = timers.filter((y) => y !== x) }, show: (v) => seen.push(v), request: (q) => new Promise((resolve, reject) => sent.push({ q, done: resolve, fail: () => reject(new Error('down')) })) })
  const pass = (/** @type {number} */ ms) => { t += ms; for (const x of timers.filter((y) => y.at <= t)) { timers = timers.filter((y) => y !== x); x.f() } }
  const settle = () => new Promise((r) => setImmediate(r))
  const last = () => seen[seen.length - 1]
  const Q = (/** @type {number} */ usd, token = TOKEN) => ({ chain: 'base', token, usd })
  const good = (/** @type {number} */ usd, s = 14) => ({ status: 200, body: { decision: 'unknown', usd, quote: { valid_for_s: s }, generated_at: '2026-11-10T15:00:00Z', valid_until: new Date(Date.parse('2026-11-10T15:00:00Z') + s * 1000).toISOString() } })

  ask.ask(Q(100)); sent[0].done(good(100)); await settle()
  check('an opened token is asked at once', sent.length === 1 && last().state === 'answered' && last().answer.body.usd === 100)
  for (const usd of [2, 25, 250]) { ask.ask(Q(usd), { wait: TYPING_MS }); pass(200) }
  check('while someone types, nothing is asked', sent.length === 1 && TYPING_MS === 600)
  pass(399)
  const before = sent.length
  pass(1)
  check('600 ms after the last key the last amount alone is asked', before === 1 && sent.length === 2 && sent[1].q.usd === 250)
  ask.ask(Q(300), { wait: 0 })
  sent[2].done(good(300)); await settle()
  sent[1].done(good(250)); await settle()
  check('a late answer to an old amount never replaces the newer one', last().answer.body.usd === 300 && last().q.usd === 300, last())
  ask.ask(Q(250))
  check('but it is kept: going back to that amount asks nothing', sent.length === 3 && last().answer.body.usd === 250)
  pass(13_999); ask.ask(Q(250))
  const kept = sent.length
  pass(1); ask.ask(Q(250))
  check('an answer is kept for as long as its quote holds, and no longer', kept === 3 && sent.length === 4)
  sent[3].done({ status: 429, body: { retry_after_s: 34 } }); await settle()
  check('on a limit the last answer stays, with its own amount, and when to try again', last().state === 'trouble' && last().trouble.limited && ask.waitLeft(last().trouble) === 34_000 && last().answer?.body.usd === 250, last())
  pass(60_000)
  check('and nothing is asked again by itself', sent.length === 4)
  const other = '0x' + 'c3'.repeat(20)
  ask.ask(Q(100, other))
  check('another token starts with nothing of the first one\'s on the screen', last().state === 'asking' && last().answer === null, last())
  sent[4].fail(); await settle()
  check('a failure on another token never shows the first one\'s answer', last().state === 'trouble' && last().answer === null && !last().trouble.limited, last())
  ask.ask(Q(100, other)); ask.leave(); const shown = seen.length; sent[5].done(good(100)); await settle()
  check('an answer that comes after the token was left is not shown', seen.length === shown)
  ask.ask(Q(7, other)); sent[6].done({ status: 200, body: { decision: 'deny', usd: 7, quote: null } }); await settle()
  pass(NO_QUOTE_MS - 1); ask.ask(Q(7, other)); const n = sent.length; pass(1); ask.ask(Q(7, other))
  check('an answer with no quote is kept half a minute', n === 7 && sent.length === 8)
  ask.ask(Q(7, other)); ask.ask(Q(7, other))
  check('one question on its way is not sent twice', sent.length === 8)

  // Two clocks: the page's own stands still in sleep, the wall clock goes on; and a slow answer has used up its time.
  const third = '0x' + 'e7'.repeat(20)
  ask.ask(Q(100, third)); pass(4000); sent[8].done(good(100)); await settle()
  const k = last().answer
  check('an answer\'s time runs from before it was asked for', ask.left(k) === 10_000, ask.left(k))
  slept = 3600e3
  check('an hour asleep ends it, though the page\'s own clock stood still', ask.left(k) === 0)
  ask.ask(Q(100, third))
  check('and it is asked again', sent.length === 10)
  slept = 0; pass(1000); sent[9].done(good(100)); await settle()
  const k2 = last().answer
  slept = -60e3
  check('a wall clock set back ends it too', k2 !== k && ask.left(k2) === 0)
  slept = 0
  check('a time that does not parse holds nothing, nor an allow with no quote', lifeOf({ decision: 'allow', quote: { valid_for_s: 14 }, generated_at: 'x', valid_until: 'y' }) === 0 && lifeOf({ decision: 'allow', quote: null }) === 0 && lifeOf(good(1).body) === 14_000 && lifeOf({ ...good(1, 300).body, quote: { valid_for_s: 14 } }) === 14_000)

  // What is typed is no amount: the question not sent yet is taken back, one already sent is not.
  ask.ask(Q(500, third), { wait: TYPING_MS }); ask.hold(); pass(5000)
  check('a question taken back is not sent, and the last answer stands under its own amount', sent.length === 10 && last().state === 'answered' && last().q.usd === 100 && last().answer === k2, last())
  ask.ask(Q(500, third)); ask.hold(); sent[10].done(good(500)); await settle()
  check('one already sent is answered, under its amount', last().q.usd === 500 && last().answer.body.usd === 500)
}
console.log('a check that gets no answer')
{
  let t = 0
  /** @type {{ at: number, f: () => void }[]} */
  let timers = []
  /** @type {((r: any) => void)[]} */
  const sent = []
  /** @type {any[]} */
  const seen = []
  const ask = createAsk({ now: () => t, wall: () => 1e12 + t, later: (f, ms) => { const x = { at: t + ms, f }; timers.push(x); return x }, cancel: (x) => { timers = timers.filter((y) => y !== x) }, show: (v) => seen.push(v), request: () => new Promise((resolve) => sent.push(resolve)) })
  const pass = (/** @type {number} */ ms) => { t += ms; for (const x of timers.filter((y) => y.at <= t)) { timers = timers.filter((y) => y !== x); x.f() } }
  const settle = () => new Promise((r) => setImmediate(r))
  const last = () => seen[seen.length - 1]
  const Q = { chain: 'base', token: TOKEN, usd: 10000 }
  const body = (/** @type {string} */ decision) => ({ status: 200, body: { decision } })
  ask.ask(Q)
  pass(SLOW_MS - 1)
  const early = last().slow
  pass(1)
  check('after 6 s a check on its way is said to be slow', SLOW_MS === 6000 && !early && last().state === 'asking' && last().slow === true)
  ask.ask(Q, { fresh: true, restart: true })
  sent[0](body('allow')); await settle()
  check('asked again, the request given up on is never shown', sent.length === 2 && last().state === 'asking', last())
  pass(REQUEST_MS)
  check('a request that never ends is given up on, and said', last().state === 'trouble' && /did not answer in time/.test(last().trouble.message), last())
  sent[1](body('allow')); await settle()
  check('...and its late answer is not drawn', last().state === 'trouble', last())
  ask.ask(Q); sent[2](body('deny')); await settle()
  const n = seen.length
  pass(REQUEST_MS + SLOW_MS)
  check('an answer that came takes its own timers with it', seen.length === n && timers.length === 0)
}

console.log('what Enter opens for the words typed')
{
  const row = (/** @type {string} */ symbol, /** @type {string} */ by, tone = by === 'Coinbase' || by === 'Robinhood' ? 'good' : 'plain') => ({ symbol, by, tone })
  const copy = { symbol: null, by: '0x81b1…ae88', tone: 'bad' }
  const base = [row('TSLAc', 'Coinbase'), row('TSLA', 'Dinari'), copy]
  check('a symbol typed whole opens its token', M.opensOn('TSLAc', base) === 0)
  check('...in any case', M.opensOn('tslac', base) === 0)
  check('a ticker two issuers share lists both, though one symbol is the ticker itself', M.opensOn('TSLA', base) === -1)
  check('...on a chain where the other issuer adds a suffix too', M.opensOn('TSLA', [row('TSLA', 'Robinhood'), row('TSLAon', 'Ondo')]) === -1)
  check('...and the suffixed symbol opens there', M.opensOn('TSLAon', [row('TSLA', 'Robinhood'), row('TSLAon', 'Ondo')]) === 1)
  check('an xStocks symbol opens beside another issuer', M.opensOn('TSLAx', [row('TSLAx', 'xStocks'), row('TSLA', 'Dinari')]) === 0)
  check('a symbol two issuers have opens neither', M.opensOn('ABC', [row('ABC', 'Robinhood'), row('ABC', 'Dinari')]) === -1)
  check('...nor one symbol on two chains of one issuer', M.opensOn('TSLAc', [row('TSLAc', 'Coinbase'), row('TSLAc', 'Coinbase')]) === -1)
  check('a look-alike with the same symbol neither opens nor stands in the way', M.opensOn('TSLAc', [{ symbol: 'TSLAc', by: 'x', tone: 'bad' }, ...base]) === 1 && M.opensOn('TSLAc', [{ symbol: 'TSLAc', by: 'x', tone: 'bad' }]) === -1)
  check('with all chains shown, as the home page opens, the typed symbol still opens its token', M.opensOn('TSLAc', [row('TSLAc', 'Coinbase'), row('TSLA', 'Dinari'), row('TSLA', 'Robinhood'), row('TSLAon', 'Ondo')]) === 0)
  check('a part of a symbol opens nothing', M.opensOn('TSL', base) === -1)
}
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
