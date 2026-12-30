# Check a purchase against your own policy before an agent makes it

Use this when an agent is about to spend money on a tokenized stock and you want one answer it can act on: **allow**,
**deny** or **unknown**, for that exact contract and amount, under limits you set, with the evidence behind each rule.

`/verify` and `@proofofstock/guard` answer "is this the issuer's contract?"
([Check before listing](check-before-listing.md)). `check_before_buy` asks that first and then the questions a buyer
has after it: is the price of this size near the issuer's, is that price fresh, is the pool deep enough, would the swap
go through for this wallet, do the issuer's transfer rules allow it, is a share split pending, did the pool just drain.

| You have | Use |
|---|---|
| a terminal, or code without a wallet | `GET /api/check_before_buy` |
| code with the buyer's public wallet | `POST /api/check_before_buy`, a JSON body |
| an agent | the MCP tool `check_before_buy` |

All three return the same answer. Nothing is signed or sent; the swap stays yours.

## Ask once, by hand

```bash
curl -s 'https://proofofstock.com/api/check_before_buy?chain=base&token=0xb2000000000000000000001e800a7f5189430cd0&usd=500&max_premium=0.02' \
  | jq '{decision, summary, failed, unchecked}'
```

Read it in this order:

1. **`decision`.** `allow`: every enforced rule held. `deny`: at least one failed, named in `failed`. `unknown`: none
   failed, but at least one could not be checked, named in `unchecked`. **Treat `unknown` as "not now"**, never as
   allow: no evidence, no allow. On an `unknown`, `unchecked_detail` says what clears each of those rules, and with
   `action: "ask_human"`, `human_question` is the question to put to your human ([below](#when-the-answer-is-unknown)).
2. **`rules`.** Each one says what was measured (`value`), against what (`limit`), from which reading (`evidence`),
   and, when it did not hold, why (`reason`). An `unknown` on `max_reference_age` (`reference_held`) is the issuer's
   price standing still: over a weekend, at night, and on Base often for more than an hour in the session, since
   Coinbase refreshes it at irregular times; it is a `deny` only past a limit you set yourself. A `deny` on
   `min_liquidity` is a pool too thin for the limit you set.
3. **`use_instead`.** For a look-alike, the issuer-listed contract. The look-alike itself is never priced.

## Set your own policy

Every field has a default; send only what you change. A number set to `null` (or `off` in a URL) turns its rule off.

| Field | Default | Tighten when | Loosen when |
|---|---|---|---|
| `max_premium` | 0.03 | the agent trades size and every basis point counts | you accept a wider spread on a thin name |
| `max_reference_age_s` | 3600 | you want a `deny`, not an `unknown`, on an old price: a limit you set denies past it, while the default only leaves the rule unknown (`reference_held`) | you accept the issuer's last price over a weekend |
| `min_liquidity_usd` | 50000 | you may need to sell the position back soon | you buy small amounts of a new listing |
| `max_price_impact` | 0.02 | the amount is large against the pool | the amount is tiny and fees dominate, or the route has no single pool whose mid is read with the quote (a KyberSwap route across pools; on Robinhood Chain, a route that is not one pool a known factory names), where the rule is `unknown` (`no_mid_at_quote`) |
| `require_dry_run` | false | you never want an allow without your wallet's own dry run | (off is the default) |
| `multiplier_not_pending` | true | (on is the default) | you have read the issuer's notice of the split (on Base, a dividend or split Coinbase has announced is in the rule's evidence, `corporate_actions`; not every change is announced ahead, so Coinbase may still change the multiplier with no notice) |
| `pool_not_drained_24h` | true | (on is the default since 15.12: no pool that dropped, drained or vanished in a day; a pool under pool life's $10,000 floor is not tracked, and the rule then answers `unknown`, never held) | you buy a pool pool life does not track and accept no fall check: `false` |
| `strict` | Base true, Robinhood Chain false | (on is the default on Base: no allow rests on a field the issuer's token list does not carry, Base's halts and pending multipliers, `basis: not_reported`, so no allow on Base today, code `buy_unverified`) | your human accepts the weaker check: `strict: false` lets those two rules hold unchecked, and the allow names them (`allow_basis: "partly_unverified"`) |

The issuer's list, the look-alike check, a halt and the issuer's transfer rules are not in the table: they are always
checked, and a policy that names one is refused.

## When the answer is unknown

"The token list this check reads does not say" and "not read this time" are different things, and `unchecked_detail`
tells them apart: one entry per rule in `unchecked`, with its `reason` and what `clears` it.

| `clears` | What the agent does |
|---|---|
| `human_only` | The token list this check reads does not say. Asking again never changes it: ask your human |
| `market_open` | The issuer's price has not moved since its last update and the US market is closed. The next regular session clears it at the latest; an issuer may price the token again before that, so ask again after `after_s` in `next`, which may be much sooner |
| `retry` | A source was not read, or a state that passes. Ask again after `after_s` in `next` |
| `wallet_address` | Ask again with `wallet`, the buyer's public address |
| `other_issuer` | Another issuer lists this token. No field of the request changes that: ask your human |
| `other_rule` | The check stopped before this rule, at another one in the list. Clear that one |

When the answer's `action` is `ask_human`, `human_question` holds plain sentences to pass on word for word: what
could not be checked and why, then the choice, with a reply of its own for each way on. For example, with a made-up amount:

> Before buying $100 of NVDAc on Base, I could not check whether trading in the share is halted and whether a change of
> the share multiplier (how much of a share one token stands for) is coming, because the Coinbase token list this check
> reads does not say. What do I do next? Reply "stop" to not buy, or "weaker check" to let what that list does not say
> pass unread: only then do I send strict: false.

**Send `strict: false` only when your human replies "weaker check".** "stop" is no buy. A plain "yes" is neither: put
the choice to them again. The weaker check is still a check, not a purchase: the answer to it can be `deny` or
`unknown` too. With any other `action`, `human_question` is `null`.

One rule only a human clears is enough for `buy_unverified` and `ask_human`, even while other rules wait for time, as on
Base with the US market closed. The question then says both, the rest in short, and that no new check can pass until the
rest clears; `next` gives `ask_human` first and `ask_again_later`, with its wait, after it.

The question is made of our own words, the amount, the chain, the time the issuer's price was last updated, the issuer's ticker from its own list and, where there is
no such ticker, the contract's address. It never carries a name or symbol read from a contract, or your own text.

## An agent that obeys it

A minimal Node agent: it asks before each purchase, buys only on `allow`, and logs why otherwise. Node 20+, no
dependencies. The buy itself is left as a stub: wire your own swap there.

```js
// check-then-buy.mjs: node check-then-buy.mjs
const SITE = 'https://proofofstock.com'
const WALLET = process.env.WALLET // your PUBLIC address; never a private key
// strict is left at its default: on Base no allow rests on a rule the issuer's token list has no field for (the table
// above). Sending strict: false is the weaker check, and it is your human's call, not the agent's.
const POLICY = { max_premium: 0.02, min_liquidity_usd: 100000, require_dry_run: Boolean(WALLET) }

async function checkBeforeBuy (chain, token, usd) {
  const body = { chain, token, usd, policy: POLICY, ...(WALLET ? { wallet: WALLET } : {}) }
  try {
    // The signal covers the body too: a connection that stalls halfway ends as well.
    const r = await fetch(`${SITE}/api/check_before_buy`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
    const a = await r.json().catch((e) => { if (e.name === 'SyntaxError') return null; throw e }) // null: not JSON, a proxy's page for one
    if (r.status === 503) return { decision: 'unknown', summary: `busy, retry after ${r.headers.get('retry-after') || 2} s` }
    if (r.status === 402) return { decision: 'unknown', summary: `the free minute is used up, retry after ${r.headers.get('retry-after') || 60} s` }
    if (!r.ok) return { decision: 'unknown', summary: `HTTP ${r.status}: ${a?.error || 'no answer'}` }
    if (!['allow', 'deny', 'unknown'].includes(a?.decision)) return { decision: 'unknown', summary: 'HTTP 200 without a decision: not an answer' }
    return a
  } catch (e) { // no connection, or no answer within the 20 s
    return { decision: 'unknown', summary: `no answer: ${e.name === 'TimeoutError' ? 'timed out after 20 s' : e.message}` }
  }
}

const PLAN = [
  { chain: 'base', token: '0xb2000000000000000000001e800a7f5189430cd0', usd: 250 },
  { chain: 'base', token: '0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703', usd: 250 },
]
for (const p of PLAN) {
  const askedAt = performance.now() // the answer's life counts from here, whatever this computer's clock says
  const a = await checkBeforeBuy(p.chain, p.token, p.usd)
  console.log(`${a.decision.toUpperCase().padEnd(7)} ${p.token}  ${a.summary}`)
  if (a.decision !== 'allow') {
    for (const r of (a.rules || []).filter((x) => x.enforced && x.ok !== true)) console.log(`        ${r.rule}: ${r.reason} (value ${JSON.stringify(r.value)}, limit ${JSON.stringify(r.limit)}, basis ${r.basis})`)
    if (a.use_instead) console.log(`        the issuer-listed contract is ${a.use_instead}`)
    // buy_unverified (action ask_human): asking the same again is not enough. next says what is: your human, or your
    // wallet's address in the call. ask_again_later names its wait: after_s, up to a day while a price stands still.
    if (a.action === 'ask_human') console.log('        asking again alone does not clear this: ask your human, do not retry')
    if (a.human_question) console.log(`        ${a.human_question}`) // pass it on word for word; strict: false only on the reply "weaker check"
    const wait = (a.next || []).find((s) => s.action === 'ask_again_later')?.after_s
    if (wait) console.log(`        ${a.action === 'ask_human' ? 'once your human has answered, ' : ''}ask again in ${wait} s, not sooner`)
    continue
  }
  // Right before signing: still in time, and still the code that was checked (how-to/re-check-before-signing.md).
  // if (!(await stillTheSame(RPC, p.token, a, askedAt))) continue // ask again
  // await mySwap(p.chain, p.token, p.usd, a.quote.min_received) // your own swap, signed by your own wallet
}
```

The second address is a look-alike: it is denied on `issuer_listed` and `not_lookalike`, with the listed contract in
`use_instead`, and no quote is made for it. A contract on another issuer's list for the chain (Ondo on Robinhood Chain, Dinari on Base) comes back `unknown` with `reason: "other_issuer"` and the action `ask_human`: the agent above does not buy it, and asking again would not change it. While such a list is not fresh (`co_registries_unavailable` on `/verify`), a token on no list that was read is `unknown` with `reason: "registry_unavailable"`, not `not_listed`: it may be on the list that was not read.

## Things to know

- **A quote lives seconds.** `quote.quoted_at` and `quote.valid_for_s` say how long; ask again right before the swap,
  rather than acting on an `allow` from minutes ago.
- **An allow expires, and names the code it was about.** Never sign after `valid_until` (the verdict's limit, cut to
  the quote's life). Do not rest that on your own clock alone: a slow one makes an expired answer look fresh, so count
  the answer's life (`valid_until` minus `generated_at`) from the moment you asked as well.
  Before you sign, compare `code_fingerprint` with your own node's `eth_getCode` and the proxy slot it names, in one batch: a proxy upgraded since the check shows as a difference. With `code_fingerprint: null`
  (`code_fingerprint_status` `unavailable` or `off`) the answer is not bound to the token's code: read `eth_getCode`
  yourself or check again right before signing, as `code_fingerprint_note` says. The recipe:
  [Re-check before you sign](re-check-before-signing.md).
- **Deterministic, not frozen.** The same inputs and the same data give the same answer. A new quote, a new pool
  reading or a new issuer price are new data, and may change it.
- **The wallet** goes in a POST body only, to the aggregator and the node for this one answer, and is never echoed.
- **Cost.** 10 units of the free minute, 15 with a wallet, as `simulate_buy`. See [pay per call](pay-per-call.md) for
  more than the free minute.
- **No allow on Base while its sequencer is not up**, whatever your policy turns off. Down, back up less than an hour
  ago, or not read: the price rules that held and `simulated_buy` are `unknown`, `reason: "sequencer_not_up"`, so the
  decision is `unknown` (a rule that failed still denies).
- **No allow on Robinhood Chain from a head that is not current** (since 15.12). It has no sequencer feed, so the head
  the answer read is the yardstick: more than 120 s old, as far ahead of the clock, or not read, and the same rules are
  `unknown`, `reason: "head_not_current"`.
- **A gap after the close is a caution, not a deny.** Outside the regular US session the issuer's price is the last
  close while the pool keeps trading: a premium past your limit then is `max_premium` `unknown`, `reason:
  "reference_frozen"`, and the answer's `market.note` leads the summary. Only up to max(3 x your limit, 10%): past that
  it denies, `reason: "reference_frozen_gap_too_large"`. Only against a reference frozen since the close and at most
  an hour old: an issuer still quoting the token after the close is measured as in the session, and once the
  reference is held (more than an hour old outside the session, more than 30 minutes in it) no gap is compared at
  all. `max_premium` is then `unknown`, `reason: "reference_held"`, at any gap, small or large. To deny on an old
  price, set `max_reference_age_s` yourself: past a limit you set, `max_reference_age` denies. A look-alike, a
  delisting or a pause still denies at any hour.
- **Allow is your policy's word, not ours.** It says each rule you enforced held at the time its evidence states. It is
  not investment advice.

The rules in full: [HTTP API](../reference/http-api.md#route-check-before-buy) and
[MCP tools](../reference/tools.md#tool-check_before_buy).
