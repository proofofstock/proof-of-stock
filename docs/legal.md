# Legal

This is the one canonical text for Proof of Stock: the site at proofofstock.com, its HTTP API, its MCP
server and the `@proofofstock/guard` package. Other pages link here instead of repeating it.

## Not investment advice

Nothing here is investment, financial, legal or tax advice. Nothing here is a trading signal or a recommendation to
buy, sell or hold anything. A premium, a gap, an "issuer-listed" answer or an impostor flag is a fact about data at a
stated time. What you do with it is your decision.

## No affiliation

Proof of Stock is not affiliated with, endorsed by or sponsored by Coinbase or Robinhood. It reads their
public APIs. "Issuer-listed" means the address appears on the issuer's public registry as we last read it. It does
not mean the issuer has verified, approved or reviewed anything here. Coinbase, Robinhood, their product names and the
tickers they use are their trademarks, and the names and tickers of the underlying companies belong to those
companies.

## Holder rights

What a token holder is entitled to is set by the issuer's prospectus and terms, not by the token contract and not by
this project. Read the issuer's documents.

## Data as is

All data is provided as is, with its time and its source, and without warranty of any kind: not of accuracy,
completeness, timeliness or fitness for a purpose. Sources can be wrong, late or unavailable, and so can we. There is
no service level agreement. Every answer carries the time it was produced and the age of each number in it; check
them.

Short-lived private copies of third-party responses (DEX data providers' answers) may be kept for our own error
checking; they are not published, not resold, and not evidence.

## Not a trading service

This is not a trading service, a broker, an exchange or a wallet. The site, its API and its MCP tools enable no
trading: there are no accounts, no order routing, no custody and no trading tools. `simulate_buy` quotes a swap and
runs it as a dry run, and signs, sends and returns no transaction. The Buy skill is separate software that runs on your
own machine: it prepares a swap of the stock you name, which a wallet or key on your machine signs, and our servers
never see that key or hold its funds. Where the 30-day key is on sale, the Buy button on `/impostors` asks your own
wallet for one payment signature: a USDC payment of the key's price to us (EIP-3009 `transferWithAuthorization`,
EIP-712 typed data), which the wallet shows before you sign. After that it asks the same wallet only to sign plain
messages of ours (EIP-191 `personal_sign`), each shown in the wallet: to start or renew a session of the key, or to
replace a key that did not reach you. Those move no funds and approve nothing. It asks for no transaction, and we never
see the wallet's key. The key needs a wallet that can sign such a message, an ordinary wallet; a contract (smart)
wallet cannot use it. That holds for everyone, including US persons. Whether
you may hold or trade a tokenized stock is a matter between you, the issuer and the law that applies to you.

## Data licensing

- Public data on the site, the API and the MCP server is free to read.
- Automated use must respect the published rate limits (see
  [Known limitations](explanation/methodology.md#known-limitations)).
- The code is under the MIT license. The data the site serves is free to read and to quote with its time and source.
- Bulk mirroring of the data (copying the dataset or the history wholesale), or building a competing list from it,
  needs our written permission.
- Reselling our answers, or serving them onward free, is allowed to anyone who keeps the three rules on
  [Integrators & resellers](https://proofofstock.com/integrators) (attribution, freshness, the signed receipt passed
  through unchanged when you ask for one). A partner key is recommended, not required. See
  [Use of our data](#use-of-our-data).
- Training models on the data, or collecting it into a dataset, is not allowed: see [Use of our data](#use-of-our-data).

## Use of our data

The code and the data are two different things. The code in the public repository is under the MIT license, and
that license is not changed here: copy it, run it, train on it, build on it, as it says. This section is about the
**data the service serves** from proofofstock.com and its other names, which no code license covers.

**What counts as our data:** every answer of the HTTP API and the MCP server (verdicts, passports, quotes, dry runs,
policy decisions, signals), the pages of the site, the token list, the look-alike list (`/denylist.json`), the
history and its cases, the look-alike buyer figures, the agent test's results, and the daily anchors and their record
files.

**Allowed:**

- An agent, app or bot that calls the API or the MCP server and uses the answer for a decision: whether to buy, sell,
  hold, warn or refuse a token. Keeping the answers you acted on, as your own record of why, is part of that.
- Loading the token list or the look-alike list into a wallet, app or agent, fetched from us, so that it can warn its
  users or refuse a token. That is what they are published for.
- Showing an answer to a person, with its time and its source.
- Search engines and answer engines reading and indexing the pages, and quoting or citing them with a link.
- Quoting the data in an article, a post or a report, with its time and source.
- Reselling our answers, or serving them onward free, to your own agents and users, in your own product and at your own
  price: allowed to anyone who keeps the three rules on [Integrators & resellers](https://proofofstock.com/integrators)
  (attribution, freshness, the signed receipt passed through unchanged when you ask for one). A partner key is
  recommended, not required. Bulk mirroring is not part of it.

**Not allowed:**

- Using our answers, pages, lists, look-alike list, history, buyer figures or archives to train, fine-tune or evaluate
  a machine-learning model, or as retrieval data stored for one.
- Systematic or bulk collection into a dataset: scraping the pages, or calling the API or the MCP server at scale to
  archive what they answer, beyond what your own or your users' decisions need.
- Bulk mirroring: copying the dataset or the history wholesale, or republishing or redistributing it in bulk, raw or
  repackaged. Serving answers onward one call at a time under the three rules is not this. The look-alike list
  (`/denylist.json`) too: loading it into your own wallet, app or agent and warning your users from it is allowed;
  republishing the file publicly as your own list or feed is bulk mirroring.

If you want any of that, write to [hello@proofofstock.com](mailto:hello@proofofstock.com) first; a written
permission from us is the only exception.

The same reservation is said to machines: `/.well-known/tdmrep.json` and a `tdm-reservation: 1` header on every
answer that carries data (W3C TDM Reservation Protocol) mark text and data mining as reserved, with `tdm-policy` pointing here. `robots.txt` says it a third way. The crawlers that collect pages to train models (such as `GPTBot`, `ClaudeBot`,
`CCBot`, `Google-Extended`, `Applebot-Extended`, `Bytespider` and `meta-externalagent`) are refused the whole site. So
is a crawler that also collects for training when it also powers answers, such as `Amazonbot`, which has no separate
opt-out token. The crawlers of Chinese search and AI companies (such as `Baiduspider`, `PetalBot`, `Sogou`, `KimiBot`
and `DeepSeekBot`) are refused too, whatever their purpose, because we have no Chinese audience; that group includes
`Kimi-SearchBot` and `Kimi-User`. For the 360 crawlers (`360Spider` and its image and video variants) `robots.txt` asks
them to stay out, but their published names contain digits, which a strict RFC 9309 parser may ignore.

Reading the pages to answer a person's question is not blocked, and `robots.txt` does not block search or answer engines
(such as `Googlebot`, `bingbot`, `OAI-SearchBot`, `PerplexityBot` and `Claude-SearchBot`), except the crawlers named
above.

On a breach we may refuse access, slow it down or revoke a partner key or a pass, without notice. That is the remedy
this page itself can promise; any other rights the law gives us are kept.

## What we count

The site counts its own visits, with no cookie, no third-party counter and no stored address
(`apps/stocks-analytics.mjs`, `apps/stocks-web/beacon.js`). The fonts are served from this site as well, so a page view
asks no other host for anything. For each visit we keep:

- which page was shown, and for how many seconds it was on screen;
- which passport was open, and the host name of the site that linked here, if any;
- what was done on the page, as a kind from a fixed list: which button under the headline, what kind of search
  (ticker, name, ISIN or address) and whether it found anything, which question was opened, which sections were
  on screen for a second, what was copied, which kind of outside link was followed. Never the text typed, never a
  position on the screen, never a recording;
- the country Cloudflare reports, and whether the requester looks like a browser, a bot or a tool;
- whether a page was opened from an AI assistant or a search engine, as a short label from a fixed list: when the link
  carried a `utm_source` (as ChatGPT's links do, `?utm_source=chatgpt.com`), the label for it, such as `chatgpt`,
  `perplexity`, `claude`, `gemini` or `bing`, or `other` for any value not on the list. Never the value itself when it
  is not on the list, and never any other part of the address after the `?`. A link from an assistant's own site
  (chatgpt.com, perplexity.ai, claude.ai and the like) is already counted by its host name, as above;
- for a crawler, its name from a fixed list of the names its vendor publishes (such as `GPTBot`, `ClaudeBot`,
  `PerplexityBot`, `Googlebot`), or `other`. Never its full browser string. These labels are the same for everyone who
  sends them, so they tell nobody apart;
- for the MCP server, the method and the tool name, and for a tool call the code of its answer from a fixed list
  (such as `buy_allowed` or `bad_arguments`), never the arguments and never the rest of the answer. For a tool call, also
  which of the tool's own fields was missing or wrong and how (such as `chain`, `missing`), the nearest of our tools to a
  tool name we do not have, which of our own aliases were taken for a field (such as `address` for `token`), whether
  the chain was filled in because only one chain's issuer list has the token, and how many of the tokens asked about
  are on the other chain's list: names and counts from our own lists, never a value the caller sent. And the network the request came from: the
  number and name of the network's owner (its ASN, such as a cloud or internet provider, "AS64500 EXAMPLE-CLOUD"), looked
  up from the address in a table on our own server while the request is answered. The network is written; the
  address is not. A network holds many addresses, so it cannot be turned back into one, but a small network can be
  one organization's own;
- for a program calling the MCP server or the API, which program it is, as a short label: the name an MCP client
  sends about itself, or else the first word of its user agent (`python-requests`, `node`). The same label for
  everyone who runs that program, never an address. A browser or a crawler gets none. Because a label stays the
  same from one day to the next, a label that only one caller sends could link that caller's days, which the daily
  pseudonym exists to prevent. So a label is kept only when it is a widely used client from a fixed list, or when
  at least two different visitors sent it that day; any other is written as "other";
- for an answer about a token (verify, passport, check before buy, simulate), its class only: fine, not listed,
  unknown, impostor, held, stale or over the premium limit. Never the token, never the answer;
- when a page on another site shows our badge, the host name of that page, once a day: not its path, not who
  looked at it.

One thing the counter holds is not a pseudonym: the address any MCP request came from is kept in the server's memory
for at most a day, visible only to the site's operator, to tell abuse and bots apart (our legitimate interest in
keeping the service up), and the counter never stores it: it is gone at midnight UTC and at every restart, and the
counter writes it to no file or backup. Like every request, it is also in the web server's own log, kept three
days, as the next section says.

Some requests are not counted at all, and leave no row: our own, the server's own, and the addresses the host is set to
skip. A visitor is a pseudonym: a hash of the address and the browser string with a random key that is replaced every day
at midnight UTC. The day's key is kept on the server's disk for that day only, readable by the service alone and in no
backup, so that a restart of the server does not make one visitor two; the next day's key overwrites it. Nobody, us
included, can turn a pseudonym back into an address, and the same person is a new visitor the next day. The counts are for us; nothing is sold or shared. A day's file is deleted after 180 days.

The server also times itself (`apps/stocks-server-timings.mjs`), for the same private page. For each day it keeps how
many answers it gave and how long they took, by a fixed word for the kind of page or API route (the first part of the
path only: never the rest of it, never the query, so never an address or a search); how long the outside services it
asks took and how often they failed, by the service's domain only (a delivery to a partner's webhook is counted as
"webhook", never by the partner's address); how long its own background jobs took; how often its
caches answered; and its own memory, CPU and delays. Nothing about who asked: no address, no browser string, no
pseudonym. A day's file is deleted after 30 days. Each page and API answer that succeeded also says how long it took the
server, in a `Server-Timing` header with one number and no detail.

The Telegram bot, [@ProofofStockBot](https://t.me/ProofofStockBot), counts its own use apart from the site
(`scripts/stocks/tg-bot-usage.mjs`). For each day it keeps how many messages it answered, by kind from a fixed list
(an address, a ticker or a name search, `/check`, `/start`, help, something it could not read, too many in a minute),
and how many different chats sent them. To tell chats apart it keeps a keyed hash of each chat's number, with a random
key made on its own server that never leaves it; never the number itself, never a name or a username, never the text
sent. The hashes are deleted after 30 days, the daily counts after 400. The hashes and their key stay on the bot's
server, readable by the bot alone; the counts alone, with no hash in them, are shown on our private stats page. None of
it is published, sold or shared.

The Impostor Report counts who bought each look-alike (`scripts/stocks/impostor-buyers.mjs`), from the public chain,
not from anyone's visit. It publishes per look-alike how many different wallets bought it from a pool, how many buys,
the dollars paid, how many of those wallets are likely real buyers and the dollars they paid, and, only once at least 5 wallets bought it, the UTC days (never the hour) of the first and last buy, and
per chain the same summed: numbers only, never an address. With fewer buyers no day is given: a purchase time could
point at one wallet on the public chain.

We keep the buyers' addresses. For every purchase it reads, the collector writes down, on our own server and in our
encrypted backup and nowhere else, the chain, the look-alike, the block and its time, the transaction, the address that bought it and the address
that sent the transaction, what was paid and its dollar value, and whether the look-alike's deployer bought it: all of
it read from the public chain, where anyone can read the same. We keep it for research and safety work: to study who
these look-alikes reach and to warn about them. Beside it the collector keeps, to count distinct wallets, a keyed hash
of each buyer's address (and of other senders it has checked are not pools) with a random key made there, the
addresses of the look-alike's pools and the last block read. To tell the likely real buyers from round trips, bots and
the creator's own wallets (since 11.12), it also keeps, under the same keyed hashes, the times and blocks of each
wallet's buys and sales of the look-alike and which wallets are the creator's; and, in a file of its own beside the state
(`impostor-creators.json`, 0600), the address that created each look-alike, read once from its creation transaction (or, where that is not found, its first mint's) on
the public chain. Our impostor list takes that address as the look-alike's deployer, so the site can count how many
look-alikes share one; the address itself is not published. All of it is kept with no set end date.

These files live outside the data the site reads (`/var/lib/stp-impostor-buyers`), in a directory of the collector's
own: `/var/lib/stp-impostor-buyers` itself is 0755 (the mode its service unit gives every directory it creates) and
holds only one directory per chain, 0700, with the state file and the purchase ledger in it, each 0600. The site and the
Telegram bot, and every other service of ours that runs as that user, would not be kept out by the modes alone: each is
run so that the path does not exist for it. The one other service that reads it is our backup, which copies it with the
rest of our data, encrypted on our server before it leaves (restic, to a storage bucket that sees only encrypted
blocks; [BACKUP.md](https://github.com/proofofstock/proof-of-stock/blob/main/deployment/BACKUP.md)).

No buyer's address is published: none is written to any file we publish, any page, any picture, any API answer or any
log line, and none is sold or shared. That rule stands whatever we keep.

The wallet scan is counted apart (since 21 December 2026, `apps/wallet-scan-log.mjs`): we keep the last four characters
of a scanned address, its day, source and chain, for 360 days to count use; that does not name a wallet on its own.
Beside them each day keeps how many scans there were by source, chain and outcome, and how many different wallets were scanned,
counted through a keyed hash with a random key that is made for each day, held in memory and never written; only the
number is kept. The full address is never stored. None of it is published, sold or shared.

An integrator calling with a partner key may send `X-POS-On-Behalf-Of`, an id of its own for the end agent a call
serves (since 22 December 2026, `apps/on-behalf-log.mjs`). We keep counts per key and day: how many calls carried it,
and how many different ids there were, counted through a keyed hash with a random key that is made for each day, held
in memory and never written; only the number is kept. The id itself is never stored or logged. The counts are kept for
360 days and are not in the backup. None of it is published, sold or shared.

To show how many AI agents used the site in the last 30 days, a program that calls the MCP server or the API is also
kept as one of about a million buckets, picked by a keyed hash of its address and user agent with a random key that
stays on our server, one file a day, each deleted after 30 days. Without that key nobody can tell from these files
whether a given address called, and the counts alone name no one. We hold the key, so we could check whether one given
address and user agent falls in a filled bucket on a day, which, with as few callers as a day has, would most likely
mean it called; the key is kept for as long as the count runs, so that one caller on two days is counted once, and such
a check would work on every day the files still hold. We do not run such checks.

Since 11 December 2026 a second file a day holds the same buckets for the programs that ran a check that day (asked
for a token's verdict, passport, pre-buy check or simulated buy, not only connected or listed the tools), so the page
can say how many of the counted programs ran one. It is the same bucket from the same key, nothing else about the
request, deleted after 30 days like the first, and what is said above about the key holds for it too.

## What the web server logs

The counter above is not the only thing that sees a request, and this is the part that is not a pseudonym. Like any
web server, ours keeps a log. Since 8 December 2026 a line of it holds the address your browser came from, the time,
and the path that was asked for, but not the part of the link after `?`, not the page you came from and not your
browser's name. A search in the terminal travels in that part (`/?q=...`), so the words you typed there are not in
the access log; a contract address that is part of the path itself still is. When a request fails at the server
itself, or is refused for too many requests or connections at once, nginx writes a line about it to a second file
beside the first, and that line does hold the whole link, the search with it, the address your browser came from, the
site's name it was sent to and, when your browser sent one, the page you came from.

Those two files are this site's own, kept apart from every other log on the machine, and deleted after three days
(`deployment/nginx/proofofstock.xyz.conf`, `deployment/nginx/logrotate-proofofstock`). We read them when something
breaks, and for nothing else: they are not counted, not published, not sold and not shared, and nothing in them
reaches the numbers above.

Three days is a decision for the site's first weeks, to see how it is used. The honest end of it is to stop keeping
the requested link at all, not to make the window longer; leaving out the part after `?` is the first step of that.

A wallet address is never part of a link we take: the wallet a caller sends to `simulate_buy` (the MCP tool, or
`POST /api/simulate`) travels in the request body, which neither log writes. It is passed to the aggregator and the
node for that one answer, and kept by us nowhere.

## What a paid pass keeps

Only if you buy a pass. The server keeps a ledger of passes and payments on disk, so that a restart neither ends your
pass nor lets someone else reuse your payment: for each payment, the paying wallet and the transaction (both public on
the chain anyway), when the pass ends, and the client it was granted to as a salted hash, never as an address. A
payment's record in that ledger is deleted a day after it settled, a pass's when it ends. The ledger is read by the
payment code alone, and is not counted, published, sold or shared.

## What we keep about each payment

Apart from the ledger, for every payment (a pass, a history pass, a 30-day key or a case context call) we keep a short
record of what it was for, for 360 days, and then delete it: its time, price and kind; the route or tool that asked
for it, as a fixed name (a path we do not serve is kept as `other`, never as you wrote it); the kind of client it came
from, as a short name from a fixed list (such as `curl` or `browser`), never the user agent itself; the last four
characters of the paying wallet; the settlement transaction; and for a pass, how many units it used and how many calls
it made on which routes. Never your IP address.

The transaction is public, and on the chain it names the paying wallet in full, so this record is a summary of what
that wallet paid for and how it used it. It is summarised to the owner of this site in a private Telegram message
when the payment arrives, and in a second one when its pass ends or, for a 30-day key or a case context call, when its
request was answered and how. Those messages carry the payment's reference, the route, the kind of client and the use
counts, never a wallet address or the transaction; they stay in that private chat and are not deleted after 360 days.
The record is not published, sold or shared. The server's encrypted
backups hold copies of it: a record deleted after 360 days is gone from new backups at once and from old ones as they
expire, which takes up to twelve months for the monthly backups and thirty days more in the storage bucket.

## What a 30-day key keeps

Only if you buy one. The same ledger keeps the key's payment for 31 days, so that the paid answer can be asked for again
(the key itself is never shown twice): the paying wallet and the transaction, and who may ask again, as salted hashes:
the claim you chose (`X-POS-Claim`) and the client the payment came from, never an address. Apart from the ledger,
the key's payment also has the record of [what we keep about each payment](#what-we-keep-about-each-payment), for 360
days, and that record keeps the settlement transaction as it is, which names the paying wallet on the chain. The key is kept as a
partner key, as its SHA-256 hash only, never the key, with the payment's reference, when it expires and when you
confirmed you had it, and the paying wallet as a salted hash. The key works only with a signature from the wallet that
paid; one active session at a time. A session is started by signing a message of ours (EIP-191 `personal_sign`: it
moves no funds and approves nothing) and lasts an hour; it is kept as its hash only, in the server's memory. When a new
session replaces a live one, the server's log notes the key's id, a hashed form of the client's address and the name
of its network, never the address. A key whose sessions are replaced again and again within an hour, as if two
consumers shared it, is frozen and we are told; write to us to have it unfrozen. In your browser, the Buy button keeps the payment you signed and a random claim of its own in
that tab's session storage until the key is in your hands, so a reload cannot lose it, then removes them. It never
keeps the key or a session.

## Wallet watch

Only if you ask for it: in a private chat with [@ProofofStockBot](https://t.me/ProofofStockBot), with `/watch` and a
wallet address. Until you do, nothing in this section applies to you. It is the one place we keep the full address of a
wallet someone gave us. A scan keeps only its last four characters ([what we count](#what-we-count)); a watch has to
read the same wallet again every day, so it keeps the address whole, for as long as the watch lasts. You choose to share
it, and you can delete it at any time.

For each watch we keep, on the bot's own server: the wallet's full address; the chains you chose; when the watch began
and when the wallet was last read; the stock tokens found in it, each as its contract address, whether it is the
issuer's own token or a look-alike, and the issuer's ticker; and which alerts were already sent to you, with their time,
so none is sent twice. For your chat we keep a keyed hash of its number, so your watches can be found when you write;
the number itself, encrypted, so the bot can write to you; and when you last sent a watch command. Never your name,
your username or what you write. The keys are made on that server, are kept apart from these records, and never leave it.

What is done with it: when the watch starts, and then about once a day, our server reads the wallet's balances of the
stock tokens and look-alikes we know from the chain's node, as a scan does, and the node sees the address as it does for
a scan. These reads are not counted as scans. The alerts are matched on our server against what the last read found,
with no further call: a look-alike found in the wallet; for an issuer's token it holds, a trading halt, a pause
by the issuer or by the token's contract (and their end), a split or another change of the issuer's multiplier announced
or made, the token no longer on the issuer's list, or its pool price straying from the issuer's past our published line. Each alert names
only the issuer's ticker, the last four characters of the wallet and the chain. They are facts, not advice. The watch
never asks for a key, a signature or a payment, and cannot move anything in the wallet.

How long: `/unwatch <address>` deletes that watch at once, and `/stop` deletes everything of your chat at once. A
chat that sends no watch command for 90 days is deleted, with a warning 7 days before; `/list` keeps it. A chat that
blocks the bot, or no longer exists, is deleted at the first alert that cannot reach it. An alert's record is deleted
with its watch, and in any case after 120 days.

Where: in a directory on that server (`/var/lib/stp-wallet-watch`, 0700) that the bot's service account and the
server's administrator can read. The site and every other service of ours are run so that the path does not exist for
them; a program started by hand under the bot's account could still read it, as the administrator can. It is in no backup: a deleted watch is gone at
once, and if the server were lost the watches would be lost with it, and you would send `/watch` again. Nothing of it
goes into a log: a log line about the watch carries no address and no chat. Nothing of it is published, sold or shared;
the owner of this site sees only daily counts (how many wallets are watched, how many alerts and reads were made).

## Who our servers talk to

Our servers send nothing about a visitor to anyone. To do their work they read from, and in three cases write to,
these services; each is named so that a reader can check what leaves our host:

- **the issuers**: Coinbase's tokenized-stocks API (its token list and its list of dividends and splits) and Robinhood's assets and prices APIs, for the lists and the
  reference prices;
- **market data**: DexScreener and GeckoTerminal, for pools and for the symbol search that finds look-alikes;
- **quotes**: when someone asks `simulate_buy`, KyberSwap's route API (and, with a wallet, its swap builder, which is
  sent that wallet address) and the chain's node, for that one answer, and only for a token on the issuer's list;
- **the chains**: public Base and Robinhood Chain nodes, to read pools, contracts, the issuers' factories and the
  transfers of the look-alikes on the Impostor Report (to count who bought them), and to
  send our daily anchor (one transaction to our own address on each chain) and, when someone buys a paid pass, the
  settlement of the payment they signed;
- **witnesses of the anchor**: independent nodes (publicnode and dRPC on Base and Robinhood Chain) that confirm our anchor transactions,
  so the seal does not rest on the node we sent through;
- **Bitcoin**: the OpenTimestamps calendars, to stamp the day's hash, and mempool.space and blockstream.info, to check
  the block a proof points to;
- **GitHub**: the latest report of the public exam, at most every 30 minutes;
- **Glama**: the score badge of our MCP connector, at most once an hour, so the footer can show it from this site
  instead of your browser asking Glama for it;
- **Sentry**: our server's own errors, so we see a fault before a user reports it. An error report holds what failed and
  where in our code, the kind of page or call (its path with every address and id replaced by a placeholder), and our
  release; never an address, a query, a request body, a header, an IP or anything else about who asked;
- **Telegram**: alerts about our own service, to us, among them a message for each payment and when its pass ends
  (its reference, route, kind of client and use counts, never a wallet address or a transaction); and [@ProofofStockBot](https://t.me/ProofofStockBot), which reads
  the messages sent to it and answers them. It writes no message to disk, and a chat only as a keyed hash for the
  counts above; a chat's number is held in memory only to answer it and to limit how often it is answered, except for a
  chat that uses the [wallet watch](#wallet-watch), whose number is kept encrypted for as long as its watch lasts.
- **the chains, for a wallet watch**: once when a watch starts and then about once a day, the wallet's balances of the
  tokens we know, read from the chain's node, which sees the address as it does for a scan.

Cloudflare serves the site. The fonts come from this site too, not from Google Fonts, so a page view tells no font host
who is reading. Nothing else on the page reaches a third party.

## Contact

hello@proofofstock.com

[Not investment advice](#not-investment-advice)
