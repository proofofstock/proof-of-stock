# Threat model

Who we do not trust, what we do about it, and what a successful attack on this service would look like.

This page exists because a security review without a threat model produces generic advice. It is also the honest
version of the sales pitch: the whole product is a claim about other people's tokens, so the only thing worth
attacking here is the claim itself.

## What there is to take

Nothing of yours. There are no accounts, no sessions, no cookies, no personal data, no custody, no approvals and no
transaction we can send on your behalf. If this server were taken over completely, nobody's tokens would move.

The project holds two private keys and three other credentials. All live on the host, in root-only files under
`/etc/pos`, and each reaches only the systemd units that use it, through `LoadCredential`; no unit can read `/etc/pos`
itself. The public repository holds no Actions secret at all, and the MCP registry's signing key (it proves the
registry name, and moves nothing) lives only on the owner's own machine.

- **The anchor key** (`stp-anchor-mirror`) signs one kind of transaction: to its own address, value zero, carrying
  the day's manifest hash as text.
- **The settlement key** (`stp-web`, only on a host that sells paid passes) pays the gas to settle a pass a buyer
  has already paid for: it submits the buyer's own signed USDC `transferWithAuthorization` to the USDC contract on
  Base. The buyer's signature fixes the payee, the amount and a one-time nonce, so the key cannot change who is paid,
  how much, or reuse a payment; the USDC goes to the payee address, which is a separate wallet this key does not
  control. The server sends it only after checking that the payee and the amount are exactly the ones its own 402
  named. It holds no USDC and no token of anyone's. It settles x402 v1 payments, and v2 ones only where the next
  credential is absent.
- **The facilitator API key** (`stp-web`, where v2 payments are settled through Coinbase's x402 facilitator). We check
  a v2 payment ourselves first (payee, amount, asset, network, window, one-time nonce), then hand it to the
  facilitator. Its answer that the payment settled is not taken on trust: Coinbase is one of the two issuers this
  service checks, so before a pass is granted we read that transaction's receipt from the chain ourselves, the same
  check as our own settlement (it succeeded, and its Transfer log moves exactly this payment to our payee). No receipt
  yet is "pending"; a receipt that is not this payment grants nothing. Stolen, the key lets someone call the
  facilitator in our name; it moves no money of ours or of anyone's.
- **The Telegram bot token** (`stp-tg-bot`). It lets whoever holds it speak as @ProofofStockBot. The bot holds no
  key, reads only our own API on the loopback, and sends fixed words with every value escaped.
- **The alert bot token** (`stp-health`, `stp-alert@`). It lets whoever holds it message the owner as the alert bot,
  which could hide a real alert among false ones; it moves nothing. Until the host has the credential file, it is read
  from `/etc/pos/alert.env` as before (deployment/ALERTS.md).

The settlement key and the facilitator key sit in `stp-web` for as long as it runs, which is the process that faces
the internet: the "thirty seconds a day" below is the anchor key's exposure, not theirs. What keeps that acceptable is
the same as for the anchor key: the settlement wallet holds gas only, and neither key can move a buyer's money beyond
the one payment that buyer signed.

What either key can do if stolen: spend its own gas, and sign transactions from its own address. Neither can move a
caller's tokens, a buyer's funds beyond the one payment that buyer signed, or the payments already received. The
balance on each is kept at gas only on purpose, so that losing one costs nothing worth defending. Neither is in any
backup: if one is lost or suspected, we make a new one and fund it. For the anchor key the mirrors continue from the
next day under a new address that the record names; for the settlement key the passes continue as soon as the new
address has gas, and until then a purchase is refused without taking the payment.

So the thing worth attacking is **what we say**. Two outcomes are worth something to an attacker: make this service
state something false (an impostor shown as listed, a day's archive shown as proved when it is not), or make it go
quiet while something changes (a drift that is never recorded, an alert nobody receives).

## The parties we do not trust

**You, the caller.** Every argument is validated before it reaches a reader. Text from a request reaches a sentence
the service says only where it has passed a strict pattern first: a ticker or ISIN you compared across venues
(letters, digits, a dot or a dash, at most 16 characters), an address (0x and 40 hex digits), a date. A free-text
search comes back as data, never inside the lead sentence that agents are told to quote. An error message may repeat
up to 64 characters of what you sent, to you alone.

**Somebody else's picture.** None is shown. The site links to our connector's page on Glama as a plain link; the
server fetches nothing from Glama and serves none of its files, so nothing of Glama's runs or renders on our pages.

**The token.** A symbol and a name are text their creator chose. They are shown as short labels, never interpreted,
never put into our sentences, and every answer carries a line saying so (`untrusted_text`).

**The issuers whose lists we read.** They are the subject of the service, not a party to it. Every verdict names the
list it was decided against by the SHA-256 of its sorted addresses, with the command that computes the same hash from
the issuer's own API, and that exact list stays served by its hash after the issuer changes it. We never editorialise
a list: if it cannot be read, the answer says it cannot verify, and never "not listed". A list the issuer has not
answered for 15 minutes counts as unreadable on every route (the passport, search, the list, the page, the board),
not only on `/verify`; and an answer that is empty, or that lost more than half the list in one read, is treated as a
failed read rather than as a mass delisting.

The same rule holds the other way, for a look-alike. The flag list is built on its own clock and knows one issuer per
chain, so it can name a contract the issuer listed since, or a token another issuer lists on that chain (Ondo on
Robinhood Chain, Dinari on Base). Every look-alike answer (the denylist, `/api/impostors`, `list_recent_impostors`, the counts on /now,
the Impostor Report and its pictures, the agent test, a page's title and link preview) is therefore checked, when it is given, against the chain's fresh
issuer list and every co-issuer list on it, and an address any of them names is dropped. When one of those lists is
not fresh, nothing can be checked: no look-alike list is given for that chain (the denylist answers 503), `/verify`
makes no impostor claim for an address it could name, and a page's title says nothing of one. "Unknown", never
"not the issuer's".

The dated case archive is held to the same check. It closes a case only when the hourly collector writes its row, so
for up to an hour after an issuer lists a contract the archive still holds it open, and a co-issuer's token was never
closed at all until the collector learned to read the co-issuer lists. So every reader of the archive that speaks of
now (the `case` of `/verify` and the passport, the landing's board and its counts, /history, `/api/history`, the
archive's answer for today, the signal feed) asks the same one gate the look-alike lists ask, and a case the gate
refuses is served as `listed_now` or `unchecked`, never as open. The rows on disk are never changed. A past day's
answer stays what the archive recorded that day.

**The chains' RPC endpoints, which those same issuers run.** `mainnet.base.org` is Coinbase's and
`rpc.mainnet.chain.robinhood.com` is Robinhood's: the two companies this service checks. So an answer from them is
treated as an interested party's statement. The chain id is checked before anything is signed; the transaction hash a
node returns must equal the one we computed before sending; and a mirror is called confirmed only once a node run by
somebody else confirms the same transaction, in a block, from and to one address, value zero, carrying this day and
this hash. A node that sees something else at that hash makes the record say so.

**The OpenTimestamps calendars.** They are third parties, and their bytes are parsed by our own parser. A fresh answer
must contain nothing but a pending attestation: an answer that already names a Bitcoin block is one somebody made up.
A completed proof is reported as a claim, with the merkle root its path ends at, until that root has been compared
with what sources outside OpenTimestamps report for that block height. Then, and only then, the answer says the hash
is in that block.

**Block explorers.** Two of them, and they can only ever confirm something the proof already says. They cannot make
us state a block that the proof does not name.

**Price aggregators.** Where an aggregator and the chain both see a pool, the chain wins, and a reading is refused
rather than guessed when the two disagree past a threshold. An aggregator being wrong costs a reading, never a
verdict.

**Our own host.** An attacker with root could stop the service, write false readings from that moment on, and spend
the gas on the anchor key. What they could not do is change the past once it is anchored: every day's record files are
hashed into a manifest, the manifests are chained to each other, and each is timestamped into Bitcoin and mirrored on two chains.
Rewriting a day breaks its hash, and the break is visible to anybody who kept an answer or reads `/anchors/`.
An anchor timestamps what we said and when, not that it was true. If our server were compromised, a wrong answer would be anchored too; that is why the guard re-checks the issuer's source.

One thing here is a deliberate trade rather than a defence. The unit that signs runs as `pos`, the same user as the
web server, so code execution as `pos` plus a permissive `ptrace_scope` could read the key out of that process while
it runs. A user of its own would close it. We have not done it, because the window is about thirty seconds a day, the
prize is a few days of gas, the key can be replaced in a minute with no loss to the archive, and a second user
writing the same directory as the anchor is a good way to break the one job that has to run every night. If the
balance on that key ever has to be larger, this is the first thing to change.

### When the source itself lies, or our host does

Everything above protects the path between an issuer's list and you. Two cases sit outside that path, and until
26.11 this model did not name them (the owner asked; nothing had happened):

- **The issuer's list is wrong.** Somebody who gets into an issuer's systems adds a foreign address to its list. We
  would then say "listed" for it, with a hash that honestly matches the list we read, and an agent would buy it. Every
  proof we publish would prove, correctly, that we repeated a lie.
- **Our own host is taken.** Then it can answer whatever it likes, and a check that runs on the same host proves
  nothing.

What answers them is three locks that do not rest on the same thing:

1. **On the buyer's side** (`@proofofstock/guard` 0.3): the guard reads the issuer's own list itself, outside our
   server, and refuses a buy our answer calls listed when that list says otherwise. On Base it also refuses an address
   outside the fixed form every Coinbase stock token has had so far: a new form from Coinbase would be refused until the
   guard is updated, and an agent on an older guard does not get any of this.
2. **Off our host** (`deployment/KILLSWITCH.md`): a small worker in the owner's own Cloudflare account compares our
   answers with the issuers' lists every minute. When we call an address listed that the issuer has not listed, twice
   in a row, it closes the verdict routes and stays closed until the owner opens them by hand. An issuer that cannot
   be read is "unknown", never a mismatch, so an issuer outage cannot close us. It sees only what our host shows it, so a
   host that lies to it alone is the case it cannot catch; that limit is written down where it is set up.
3. **On the chain:** a token counts as the issuer's only when the chain itself records that the issuer's factory
   contract created it, read up to finalized blocks and confirmed through a second, independent node. A list that names
   an address the factory never created gets no verdict at all. The cost is that a brand-new listing turns green 35 to
   50 minutes after it is created. A node that has lost old history, or simply fails, can delay a token, never take one
   back without proof from the block itself.

4. **Time, and a second look at the chain** (11.12): every new address on an issuer's list waits 6 hours with no
   verdict, and a new Coinbase or Robinhood address must also be shown, on two operators' nodes, created by the
   issuer's own deployer through the issuer's own factory. A read that adds more than K addresses at once (50 for
   Coinbase, 20 for the others) waits 24 hours, then the same check; no person releases anything, and the host alert is
   information only. A new real listing becomes buyable after the hold; a foreign address slipped into a list gets
   hours in which the issuer, the kill switch or we can notice, instead of none.

Status on 26.11: the guard lock is in 0.3 in this repository; the worker is in the repository and goes live once the
owner sets it up; the chain lock is written, reviewed and going out in two steps. This section will say when each is
live.

**Ourselves.** The code that checks our answers is public and MIT (rules and collectors added after 30 December 2026 will not be published), the daily exam publishes its own wrong answers to a branch anyone can
rerun, and the archive is anchored. The point of all three is that we cannot quietly change our mind about what we
said last month.

<a id="signed-verdicts"></a>
### Signed verdicts

A [signed verdict](../reference/signed-verdicts.md) is an EIP-712 statement of one answer, signed with a key whose
address is in our key file. It lets an agent keep, pass on or check in a contract what we said, without trusting the
channel it came through. **A signature proves we said it, not that it is true.** What it does not cover:

- **A taken host signs whatever it likes**, within the rules the format enforces (a list it declares stale can never
  carry a definite verdict, but it can declare a stale list fresh). The answer to that is the same three locks as
  above, plus revocation in the key file, which a verifier reads at most every 600 seconds. The key file is served by
  the same host, so while the host is taken a revocation reaches only a verifier that pinned a copy of the key file;
  a key file reachable without our host is a condition of a production key.
- **The key lives in the web process.** While the key is a test key, the server that answers also signs. A separate
  signing process, holding a key made offline, is a condition of any production key, and so is an outside review.
- **Replay.** A statement is about a token, not a permit for one buyer: it names no wallet and no amount, and without
  a nonce it can be shown again unchanged, by anyone, until it expires, at most 300 seconds after it was made. An agent
  that needs one made for its own request sends a nonce and checks it (`--expect-nonce`).
- **A wrong list is signed faithfully.** The statement names the hash of every list it was decided against, so a
  wrong list can be found afterwards; it is not caught at signing.
- **Clocks.** A verifier allows 30 seconds of skew, and its clock decides when a statement has expired.
- **While signing is on, the key is a test key.** The key file then says `stage: test`, and the verify script trusts such a key only with
  `--allow-test-keys` (exit 3 otherwise). The golden vectors' key is public; the server refuses to sign with it.
- **A sound "do not buy".** A valid statement that does not allow a buy is exit 5, never 0, so a script that buys on
  exit 0 fails closed; it still proves only what we said.

## What we do not claim

- Nothing here is investment advice, and "listed" is never "safe to buy": it says which contract is the issuer's, at a
  named time, by a named list.
- "Not listed" is never "scam" and never "fake". It means the address is not on the issuer lists we read for that chain (Coinbase and Dinari on Base; Robinhood and Ondo on Robinhood Chain). A token from another issuer is not covered. Every not-listed answer says so in `coverage_note` and names the lists it read in `checked_issuers`, taken from the lists that answer was decided against; a token that copies a listed one is the separate case, "It copies X's symbol or name, but it is not the issuer's X."
- A reading has an age, and past 30 minutes it is marked stale rather than quietly shown.
- The site is independent: no issuer has reviewed or endorsed it.

### Signed receipts: known limits

Where a receipt carries a signed attestation (EAS offchain, Base Sepolia testnet only today;
[Keep a receipt](../how-to/keep-a-receipt.md#a-signed-receipt)):

1. **A signature proves we said it, not that it is true.** A wrong issuer list is signed as faithfully as a right one;
   the list's hash in the signed data shows which list we repeated, nothing more.
2. **It can be shown again unchanged until it expires** (five minutes). Within that window it says the same thing about
   the same token at the same block, which is still what we said. A verifier passes `--expect-token` and
   `--expect-chain`, so a valid statement about one token cannot stand in for another.
3. **A verifier's clock bounds what it can catch.** Thirty seconds of skew is allowed on expiry only; asked "now",
   nothing issued after the verifier's clock is current, and the list's 15 minutes are counted to the millisecond, from
   the oldest list the verdict rests on (for a negative verdict, every issuer list read on the chain).
4. **A taken host can sign false statements** with the key on it, within the rules the verifier enforces (a definite
   verdict only, a fresh list of the chain's own issuers, five minutes at most), until the key is revoked in
   `/.well-known/pos-eas-attesters.json` and the repository. A revoked key makes every statement it signed invalid.
   The key signs nothing else (no transaction, no funds), and is separate from the anchor and settlement keys.
5. **Testnet.** The key and the schema are Base Sepolia's. A mainnet key is a separate decision, not yet taken.
6. **Not a certification**, an audit or advice: the fixed notice saying so is inside the signed bytes.

## What is not defended against

- **Denial of service beyond the per-client rate limit.** A determined flood takes the site down. Nothing is lost by
  that: the archive is on disk, anchored, and backed up.
- **A deep Bitcoin reorganization**, which would move what a block height means. The proofs name the block, so a reorg
  is visible rather than hidden.
- **A compromised dependency.** There are five, pinned, and two of them (`@noble/curves`, `@noble/hashes`) are the
  only ones in the signing path. We do not vendor them, and a malicious release of one would be a real problem.
- **Your own agent.** If an agent ignores the answer it was given, nothing here can help it. The guard package exists
  for that, and it fails closed.
- **Spending our gas with reverts.** A payment its payer cancels between our check and our broadcast reverts after we
  sent it. That payer is then refused for 30 minutes, and nobody else is: since 12.12 a revert never pauses selling,
  because a payer can cause one at will (selling still pauses when payments from many payers fail for reasons a payer
  cannot cause). The day's gas budget caps what reverts cost us; an attacker with enough wallets can spend it, and our
  own wallet then settles nothing until the next day, while payments through Coinbase's facilitator go on. Failed
  payments are also capped per client on every paid route.

The ledgers of passes and payments live on disk, so a restart keeps every live pass and every spent authorization: a
settled authorization copied from the chain is "already used", not a second pass. They name no client by address:
client addresses are kept as salted hashes.
- **The badge is not metered.** `/badge.svg` answers without the per-client limit, because image proxies fetch it
  from a handful of addresses. It says listed, look-alike or not listed per address, at the proxy's own rate.

## And now somebody depends on us

Publishing `@proofofstock/guard` to npm turns this project into a link in somebody else's supply chain. If the npm
account that owns it were taken, a version could be published into other people's agents, and nothing we do on our
own host would stop it. What holds that: from the second version on, the package is published
**only from a workflow in the public repository, with npm provenance**, so the registry itself records which public
commit a tarball was built from; there is no publishing token at all, because npm checks the short-lived OIDC
identity of that one workflow in that one repository instead, which means there is no long-lived credential anywhere
to steal; the workflow may only STAGE a version, and releasing it is a separate click by the owner on npm, so a
compromised repository cannot reach anybody's install by itself; the package has **no dependencies at all**, so there is nothing underneath us to take instead;
and the whole guard is one readable file, so a reader can compare what the registry serves with what the repository
says. The first version, 0.2.0, was published by hand before this was set up, and carries no provenance.

## What a successful attack would look like

In the order that would hurt most:

1. **A false "listed".** An address shown as the issuer's when it is not. From our side this would need our registry
   read and the list hash to agree on something untrue, which is why the hash and the frozen list are published with
   every verdict. From the issuer's side, a list that is itself wrong agrees with its own hash: that is what the three
   locks under "When the source itself lies, or our host does" are for.
2. **A forged proof of the past.** A day's archive shown as timestamped in Bitcoin when it is not, or shown with a
   block that does not contain it.
3. **A quiet stop.** Readings that stop, an alert that never fires, a proof that never completes and nobody notices.
   Most of the operational work in this repository is against this one.
4. **A sentence of ours carrying somebody else's words.** An agent is told to quote our lead sentence, so text that
   reaches it from a caller, a token, a node or a calendar is the attack surface for every reader downstream.

## What we run against ourselves

Besides the daily exam and the tests, the MCP server is scanned with Snyk's open-source Agent Scan, which looks for
the risks an agent-facing server carries: prompt injection in tool descriptions, untrusted content, private data and
destructive capability. It is run in a throwaway container that is given one configuration file naming nothing but
our public endpoint, so that the scanner cannot read anything else on the machine, and never with its auto-discovery,
which would send every agent configuration on the host to a third party:

```sh
docker run --rm --env-file <file with SNYK_TOKEN> -v <dir with only our mcp.json>:/scan:ro   --tmpfs /tmp:rw,exec,size=1g --tmpfs /home/u:rw,exec,size=512m -e HOME=/home/u -e UV_CACHE_DIR=/tmp/uvcache   --memory 2g --pids-limit 512 python:3.13-slim   bash -c "pip install -q uv && uvx -q snyk-agent-scan@latest /scan/mcp.json --no-skills --dangerously-run-mcp-servers"
```

What leaves the machine is what the scanner needs: the names and descriptions of our tools, which are public already,
since anyone can read them from `tools/list` on the open endpoint. What it finds stays in our own notes.

## Telling us

hello@proofofstock.com, or a private advisory on the repository. From 8 December 2026 money
rewards are paused while the product changes fast; reports are still welcome, answered, and credited publicly with
your consent, and reports received before the pause are paid under the table in force when they arrived. The terms
are in `SECURITY.md`. If
you find a claim this service makes that is not true, that is the finding we want most.
