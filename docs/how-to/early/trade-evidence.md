# Show that an answer existed before a trade

**An early step.** This is a tool you run on your own computer. Its wording, its fields and its exit codes may change,
and nothing on the site uses it yet.

You saved a [receipt](../keep-a-receipt.md) or a [signed verdict](../keep-a-signed-verdict.md) when your agent asked
about a token. Later the agent traded. This command puts the two side by side: the answer you saved and the transaction
on the chain. It says which of seven things hold, which do not, and which it cannot tell.

**Whose request this was is not proven.** An answer is about a token, not about a buyer, so anyone who has the file can
hold it up against somebody else's trade. The report says so beside every conclusion.

## Run it

```bash
node scripts/trade-evidence.mjs answer.json 0x<transaction hash>
node scripts/trade-evidence.mjs answer.json 0x<transaction hash> --html report.html    # one page, to print or send
node scripts/trade-evidence.mjs answer.json 0x<transaction hash> --json                # for a program
```

From [the repository](https://github.com/proofofstock/proof-of-stock), after `npm ci`. It needs Node 22.18 or newer: the
tool is TypeScript, and Node runs it as it is. (The other scripts here run on Node 20.) On an older Node it says so and
exits 4.

| option | what it does |
|---|---|
| `--wallet 0x…` | the wallet you mean, when the transaction does not say which one it is: a Safe, or an order somebody else filled. For a wallet that did not act in the transaction the tool never says that it gave money |
| `--rpc <url>` | your own nodes instead of the free ones. Give it once per node, at least two run by different operators. The report says beside its conclusion that they were yours, and never gives exit 0 on their word |
| `--keys <file>` | a key file you saved. It was not read from us, so the report then never says that we issued the answer |
| `--html <file.html>` | also write the report as one page, to a new file. A file that exists is never overwritten |
| `--json` | print the report as JSON |

## What it looks at

1. **Is the answer file intact?** The same checks as `receipt-check.mjs`, `attestation-check.mjs` and
   `verdict-check.mjs`. The issuer list a receipt names is not fetched again: run `receipt-check.mjs` for that.
2. **Is it shown that Proof of Stock issued it?** Only a signature by a production key in our key file is a yes. An
   unsigned receipt can be written by anyone. A signature by a test-stage key carries no standing.
3. **Did the transaction succeed, and is it final?** On the chain the answer names, Base or Robinhood Chain.
4. **Did it bring this token to a wallet?** From the token's own Transfer logs. A log written by another contract does
   not count, whatever it says. What counts is what a wallet had more of at the end.
5. **Did that wallet give money in the same transaction?** In the chain's dollar tokens, wrapped ETH, or ETH sent with the
   transaction. It is a yes only when the wallet itself acted, its money can be followed from transfer to transfer to an
   address this token came from, nothing else was paid in on the way, nobody else shows as the payer, and nothing else
   came to the wallet. For ETH, no more may have been wrapped than was sent. So a fee, a tip, a claim or the price of
   another token is not taken for it. The report never says "bought": a loan repaid with the token handed back looks the
   same, and one person can hold both sides.
6. **Was the answer issued before that, and still valid?** Each time is given with whose clock it is. In a file that is
   not shown to be ours, the times are the word of whoever holds it, so a fit is never a yes. An answer counts as no
   older than the block it names, and one that names the transaction's own block came after it. When the times are less
   than 30 seconds apart, the headline says that it rests on two clocks agreeing.
7. **Did the answer allow a buy?** Only the action `buy_ok` does. "On the issuer's list" alone is not a go-ahead.

The transaction is read from free public nodes. Two run by different operators have to give the same facts, or the
answer is "cannot tell". The nodes are sent the transaction hash and block numbers, and nothing else from your file. For
a signed verdict the tool also reads our key file, a plain read of
`https://proofofstock.com/.well-known/pos-verdict-keys.json`.

## Conclusions and exit codes

One of these, always. A definite fault comes before a gap, and a gap is never a yes.

| exit | outcome | meaning |
|---|---|---|
| 0 | `allowed_before_trade` | we had signed an answer that allowed a buy before the transaction, it was still valid, and in the transaction an address received the token and gave money |
| 1 | `answer_not_intact` | the file was changed, is malformed, breaks a rule of its format, or was signed by a key we have revoked |
| 2 | `answer_not_in_time` | the answer was issued after the transaction, or had already expired |
| 3 | `issuer_not_shown` | nothing with standing shows that we issued the answer: no signature, a test key, a key that is not ours |
| 4 | `cannot_tell` | something is missing or was not confirmed, the nodes were your own, or the command line, the file or this version of Node will not do |
| 5 | `received_payment_not_shown` | a signed answer that allowed a buy was in time and an address received the token; that it gave money for it is not shown |
| 6 | `token_not_received` | the transaction failed, moved something else, or did not bring the token to the wallet you named or to any wallet it shows |
| 7 | `answer_did_not_allow` | a signed answer was in time and did not allow a buy, and an address received the token all the same, whether or not money is shown |

**Exit 0 cannot come out today.** Every key we serve is a test key, so the most a genuine answer gets is 3.

## What it does not show

- That the agent, or anyone, read the answer.
- That the answer was right, or that buying was a good idea.
- Whose request it was, and who a wallet belongs to. One person can hold the addresses on both sides.
- That the money was the price of this token. The report says what a wallet received and what it gave, not why.
- That it was a purchase at all. A loan repaid with the token handed back looks like one. So does taking the token out of
  one liquidity position and adding USDC to another the wallet already holds, in one transaction.
- ETH that moves inside a transaction. A sale for ETH, a pool that holds plain ETH, or change given back in ETH is not in
  the logs. The tool then says "cannot tell" or "up to", also for some ordinary purchases.
- A purchase by a Safe, or through an order somebody else sent. From the chain it looks like the other side of a sale, so
  the most it gets is 5.
- A purchase whose route passes through a token that is not money here. Anyone can make a token, so the money is not
  followed through one, and the most it gets is 5.
- Some purchases through a shared pool contract, one that holds the pools of many tokens. When it is paid in two kinds of
  money in the same transaction, the money there is mixed and the most it gets is 5. An unrelated swap does that, and so
  can the buyer's own route, when it is split and both USDC and WETH reach that contract.
- A purchase in a transaction where somebody's wrapped ETH is turned into plain ETH, for example a router's fee. The most
  it gets is 5.
- **Three things that no log can settle.** In each the report may say that the wallet gave money when it gave only a little:
  - a contract takes a fee of one unit and pays for the token out of its own money. An honest dealer looks the same;
  - the wallet and a friend pay one router, and only a small share of it reaches the pool;
  - the wallet's ETH goes elsewhere, or somebody pays the pool in plain ETH, while the money that shows is no more than the
    wallet gave.

  So the amount is always written out: look at it.
- How many whole tokens arrived. The amount is in the token's smallest units, because its decimals are not read.
- That a transaction does not exist. Free nodes drop old ones, so "no node has it" is "cannot tell".

The report is not signed, and anyone can write a page like it. Whoever has to rely on it should run the tool themselves
on the same file and the same transaction.

What could come next, and how it could be attacked: [a design note](trade-evidence-next-step.md).
