# The private dashboard at /stats

`https://proofofstock.com/stats` is the owner's dashboard: visits by day, the MCP agents with discovery kept apart from
use, the recorder's last runs per chain and the latest public exam. It shows aggregates only, from the same counter as
`scripts/stocks/analytics-report.mjs`: no pseudonym, no address, no user agent. The one exception is today's MCP
callers' addresses, held in memory only (see "Networks" below).

**Wallet scans** (owner, 21.12), on the Product tab: per UTC day the scans by source (site, API, MCP), chain and outcome
(look-alike found, clean, unknown), the distinct wallets (counted through a day's salt held in memory, only the number
kept; "at most" after a restart) and the scans of our own wallets; then the latest 50 scans, each only as kept: the last
four hex characters (`…2b07`), the day, the source, the chain, and "own" for ours. No outcome per row: four characters
beside what a wallet holds could single out a holder on the chain. `apps/wallet-scan-log.mjs` writes one file a day in
`/var/lib/stp-wallet-scans` (0700, `STP_WALLET_SCANS_DIR`), deleted at 360 days; never a full address. Our own wallets
are `STP_STATS_OWN_WALLETS` in `/etc/pos/analytics.env` (on the host, never in git) and the test wallet in
`apps/base-rpc.mjs`. The MCP watch (`scripts/stocks/mcp-watch.mjs`) scans the docs' example wallet once an hour with
its partner key; that scan is ours by the key, not by the wallet (outsiders scan the docs' example too) and not by
the user agent (anyone can send it). `STP_STATS_OWN_KEYS` in the same file holds the ids of our own partner keys (the
8 hex characters `partner-key.mjs list` shows for "POS live checks"; ids only, never a key): a scan served on one counts
under own and its row says "own". Without it the probe's scan counts as anyone's. Days already written stay as they
were. Set it on the host:

```bash
ssh -t <host> 'read -rp "Our partner key ids, comma separated: " K; printf "STP_STATS_OWN_KEYS=%s\n" "$K" >> /etc/pos/analytics.env && systemctl restart stp-web && echo saved'
```

**End agents per partner key** (owner, 22.12; not on the page yet): a partner key may send `X-POS-On-Behalf-Of`, an
opaque id for the end agent it serves (`/integrators`). `apps/on-behalf-log.mjs` keeps per key id and UTC day the calls
that carried it and the distinct ids, counted through a day's salt held in memory; never the id itself. One file a day,
`obo-YYYY-MM-DD.json`, in `/var/lib/stp-on-behalf` (0700, `STP_ON_BEHALF_DIR`), deleted at 360 days.
**Not counted from 2026-12-22 21:42Z to 2026-12-23 12:36Z**: the stp-web unit installed on the host lacked the
`STP_ON_BEHALF_DIR` line, so the counter did not count in that window. A reader or a report starts at 2026-12-23
12:36Z, or marks the window "not counted".

## MCP: discovery is not demand

Since the MCP registry entry (12.11) most of what connects is catalogues and health checkers indexing us, so the page
keeps the two apart. An agent counts as **use** for a day once it called a tool that day, and every request it sent
that day counts with it; everything else is **discovery**. The split is behaviour, never the client name: a name list
would go stale the day a new crawler appears, and a crawler can send any name, so the name is kept as a label in "Who
connected" only. A probe that happens to call a tool counts as use, and the card says so.

### The Agents tab: the same, without the checkers

The owner asked to see it without the catalogues (21.11), so the **Agents** tab hides every client that names itself a
checker: a name with probe, check, health, liveness, uptime, catalog, registry, census, scan, review, rank and similar
words, plus the few catalogues with none (`isCheckerName` in `scripts/stocks/analytics-report.mjs`). One row of the day
with such a name hides the whole agent. It is a view beside the split, never the split itself: the agents chart's "All" view still goes
by behaviour, and a checker that calls a tool is still use there. A name is what a client chose to send, so the view
can only undercount checkers: one with a plain name, or with no name, still shows as an agent.

On the page itself the view and its notes say **probes** ("Without probes", "probes hidden"): public text never
uses the word "checker", and `apps/stats-redesign.test.mjs` fails if the rendered page carries it in any case.

**Came back** (owner, 01.12): which apps called a tool on two days or more, and on how many days in a row. The chart shows, per day, the client names that called a tool and how many of them also called the day before; the list shows each name with its longest run, its days and its last day (`returningNames` in `apps/stocks-stats.mjs`). It goes **by name only**: a visitor is a daily pseudonym, so one agent cannot be followed from one day to the next. A name is a kind of app, not a person ("claude-code" is many people). A day keeps its ten most active names, so a rare name may be missed. A day with no file breaks a run; it never joins one.

### The public count: AI agents in the last 30 days

The front page (under "Ask it from your agent") and `GET /api/status/agents` show how many AI agents used Proof of
Stock in the last 30 days (owner, 08.12). An agent is every program the counter writes an `mcp` or `api` row for,
checkers and catalogues included; ourselves never, by the rules of "Not counting ourselves" below, which since 08.12
also name the health check, the live invariants, the Telegram bot and the agent-test receipt check. Distinct over the
window from a keyed hash of address and user agent (`apps/stocks-agent-count.mjs`), of which only a 20-bit bucket
is written. Without the salt the files name no caller; with it, one given address and user agent can be tested
against a day (a filled bucket almost always means it called), and the salt is never rotated, since a new one inside
the window would count a caller twice, so keep it as secret as the files are; the count is estimated from the buckets
filled (linear counting), exact for a few and within a fraction of a percent for thousands. An IPv6 address counts by
its /48, and one address at most 4 user agents a day (the rest fold into one bucket for it). In `/var/lib/stp-analytics/agents/`:
`agents.salt` (made on first use, never copied anywhere: the folder is outside the backup, pinned by a test),
`agents.since` (the day the store was made) and one `agents-YYYY-MM-DD.txt` a day, at most 5,000 buckets, deleted
after 30 days. Deleting `agents.salt` starts the count again from zero: the old day files go with it. Until the first
agent is counted, the page shows a dash with the reason. For its first 30 days the line says over how many days it
counts and since when.

**Ran a check** (owner, 11.12): beside it, `count_called_check` in `GET /api/status/agents`, shown only in the card's
title: how many of those agents ran a check, an MCP `tools/call` of a check tool (`verify_stock_tokens`,
`get_stock_passport`, `check_before_buy`, `simulate_buy`) or a check route (`/verify`, `/api/passport`,
`/api/check_before_buy`, `/api/simulate`), where most MCP traffic only connects and lists the tools. Same buckets, same
salt, same window and exclusions: one `checked-YYYY-MM-DD.txt` a day beside the agents file, a bucket only if the day's
agents file holds it, and `checked.since` (the day the set began). Until that day is over the field is null with
`counting since <date>`, and the title says so; afterwards `called_check_days` says how many days it covers.

The step this brought to the counter's own numbers: from 08.12 the visit counter also leaves out the health check,
the live invariants, the Telegram bot, the agent-test receipt check and the site's own self-calls by name, where before it
left out only the canary and the exam. API use before and after that day is not counted the same way.

### Networks: where the callers call from

The owner asked who the callers are, most of them sending no name (08.12). Under each name in **Who called a tool**,
"(no name)" included, is the network its agents called from, as the network's owner: `AS64500 EXAMPLE-CLOUD 2 ·
AS64501 EXAMPLE-HOSTING 1`, in agents. A cloud provider says "a server, somebody's agent"; an internet provider says "a
person's own machine"; a company's own network names the company.

**The address, in memory only** (owner, 08.12: "the panel is only for me"). When the day shown is today, each address
a caller called from is listed under its name too: `203.0.113.5 · AS64500 EXAMPLE-CLOUD · 12 calls`, at most five per name.
It comes from the server's memory, never from a file (`callersToday` in `apps/stocks-analytics.mjs`): held for the
current UTC day, gone at midnight and at every restart of `stp-web`, so after a restart the list starts again (the card
says since when). It is never written to the day files, the journal or a backup, the unit writes no core file
(`LimitCORE=0`), and this page is the only place that shows it, behind the password and with `cache-control: no-store,
private`. Yesterday's addresses are dropped at midnight by a timer, quiet night or not. At most 2000 callers a day are
held (one per address and user agent); past that new ones are only counted, and the page says how many under
"(no name)". nginx's own access log, kept three days, holds every request's address as it always has; this changes
nothing there. `docs/legal.md` says this to the public in one sentence. The files keep only the
network label (`net` on an `mcp` row), looked up from a table held in memory (`apps/stocks-asn.mjs`).

A screenshot of this tab holds addresses: crop it before it goes anywhere.

The table is [iptoasn.com](https://iptoasn.com)'s `ip2asn-combined.tsv.gz` (public domain), at `STP_ASN_DB`
(`/var/lib/stp-asn/ip2asn-combined.tsv.gz`, set in `deployment/systemd/stp-web.service`). The site never downloads
it; the owner puts it there, once and then every month or so (networks change hands slowly), and the site reads a new
file within the hour by itself. The script replaces the file only with one it has read whole:

```bash
ssh -t <host> 'install -d -o pos -g pos -m 0755 /var/lib/stp-asn && cd /opt/stp/current && sudo -u pos node scripts/stocks/asn-db.mjs --out /var/lib/stp-asn/ip2asn-combined.tsv.gz'
```

The first time, the unit with `STP_ASN_DB` has to be installed as well (a release does not install unit files):
`sh /opt/stp/current/deployment/web-user.sh apply`, which installs it with the site's own user and restarts it
(deployment/WEB-USER.md). The journal then says `[asn] network table read: N ranges`. With no file the line says so, and the
dashboard shows the names alone, as before. Days written before this have no networks, and an agent whose address no
range holds is in no network's count, so the networks under a name can add up to less than its count. An agent is
counted under the first network it called from that day.

## The layout (owner's spec, 23.12)

The page follows the owner's spec of 23.12 (kept outside the repository; stages 1 to 3 are built, the two-handle day
range of stage 4 is not yet). From the top:

- **The header**: the title, one period switch (Today, Yesterday, 7 days, 14 days; the page opens on 14 days), the
  build line, a "?" with what the page keeps and the day's restarts, and links to /status and /history.
- **The status line**: green with what it looked at ("recorder 2/2 ok · exam N/N passed · no 5xx today"), or each
  problem, and each problem is a link that opens its System section: a recorder chain that is not ok in the last hour
  (a stopped run, a slow one, a burst of 429s, no run) or whose last run found the chain unreadable; the exam's
  failures, or no report from the last 36 h; 5xx answers today (`serverToday` in `apps/stocks-server-timings.mjs`); the
  payers' chain read failing; a server that cannot read its own addresses.
- **Six tiles**, 112 px each: **People** (the value, the average of full days, the 30 s+ count) and **Agents with
  calls** (agents that called a tool, of all that connected), which follow the period; then the four weekly tiles of
  Product, per week (below), which say "week" and do not follow it. A tile has its value, its change and a small line.
- **Five tabs**: Overview, Audience, Agents, Product, System. System has its sections: Recorder, Exam, Server, Old MCP
  tool names, Not counted.

Each block is drawn once and carries the tabs it shows on: Overview shows the first chart and list of Audience and
Agents and the week's card of Product (two charts, then three lists), so nothing is drawn twice.

- **Audience**: People by day (People or Time, the median seconds per person); one card of Pages, Countries, Came
  from, Passports, Actions and Not people; Came from, by day; the day table, folded at the bottom.
- **Agents**: one row of numbers (connected, called a tool, discovery / use, without probes, tool calls, days with a
  call); the agents chart (Requests or Agents, All or Without probes); the apps that called a tool by name, and came
  back; one card of MCP calls, Who connected, Who called a tool, Came back.
- **Product**: the week's lists in one card (Apps, Warnings, Sites, Payers); AI assistants, per week (not drawn before
  any day of the week has the labels, 18.12); the Telegram bot (a chart and one card of Totals and By kind); look-alike
  buyers; wallet scans.
- **System**: the recorder's charts and tables, the exam, the server's tables and the chain reads, old MCP tool
  names, who is not counted.

**The period.** Today, Yesterday, 7 days or 14 days; the page opens on 14 days (owner, 24.12). Today is never set
against a whole yesterday: its tile says "day not finished" and draws no arrow, until the counter keeps hours.
Yesterday is set against the day before, 7 days against the 7 before per full day; averages leave today out. Over 7
and 14 days a person counts once a day, so the tiles say person-days (agent-days), and "incl. today" in their label
while today is in the sum. A day keeps only its top rows (pages and passports 15, countries and referrers 10, MCP calls
15, client and agent names 10), so a list says "top 15" for one day, and over several days the tops are added up and
the list says "approximate". A chart shows the last 7 days for 7 days and the 14 kept for the rest; the history stays
14 days, and nothing new is collected for this layout.

**What scrolls.** Only lists and tables, each inside its own box: a list up to 280 px (176 px on Overview, so the
Overview fits 1440x900), with every row and its count in the heading instead of "+N more"; a table up to 360 px with its
head held. Each box is a keyboard stop with a name and shows a shadow at the edge that has more; no box holds another.
This replaces the rule of 11.12 that nothing scrolls inside a card. A block with nothing to show is not drawn: each
tab and System section says what it left out and why, in one "No data" line. A card is as tall as its content.

**Charts**: drawn on the server as inline SVG, a plot of 180 px (150 on a phone); a value under a bar is short (1.2k,
123k) and its exact number shows on hover or a tap; on a phone a chart of 11 bars or more writes every other value,
today's kept, so none runs into the next. **Sizes**: from 1280 px six tiles a row, two charts, three lists;
from 700 px three tiles, one chart, two lists; below that two tiles and one column, the tabs one row that scrolls.
Text is 12 px or more and 4.5:1 against the page in both colour schemes. The tabs, the period and every card's views
are radio inputs and CSS: the page runs no script, and its CSP is unchanged. A card's views sit alone in their own
box (`.sx-vs`), because the CSS that opens one counts siblings by element type: anything put above the views, such as
a row of tiles, would otherwise shift which view a choice opens. `apps/stats-layout-browser.test.mjs` measures all of
this at 1280, 1440, 1920, 1024 and 390 px in both schemes, and clicks every card through every view, every period on
every tab and every System section, each choice showing exactly one view; `apps/stats-redesign.test.mjs` holds where
each block goes and that each view card has as many views as choices. It does not refresh itself (a reload would reset the open tab); reload it to see new numbers.

## Automated browsers: not people (owner, 25.12)

A person is a daily pseudonym whose page ran its script in a browser. A program that drives a real browser does that
too, sends a browser user agent and passes the bot rules, so a wave of them counted as people and made the People
tile jump. Since 25.12 such visitor-days are counted apart, as **automated browsers**, under Audience, Not people (with
their countries, each day's top five summed) and in the day table's "automated" column. They are in none of the
people's numbers: People, 30 s+, time on site, pages, countries, Came from, passports, actions; nor in "no beacon",
which stays the browsers that ran no script.

**The decision rule** (`apps/stocks-automated-visits.mjs`, written before any count relied on it). A visitor-day is an
automated browser when all of these hold over that UTC day's rows of its pseudonym:

1. it would otherwise be a person: at least one view or hide beacon from a browser user agent;
2. landing only: every page load, beacon and action of it is for `/`, and nothing else;
3. no link: no Referer host on any of its rows (the server's, on the page load, or the beacon's own), no
   utm_source label on its page loads (`src`, "other" included), and no view of a passport (a shared link such as
   `/?base=TSLA`, opened from an app that sends no Referer, is still a link);
4. no recorded action: none but a section that stayed on screen (which the page reports without a click), and no
   other kind of row, such as an MCP call from the page. Only the actions the page reports count; a click it does
   not report is not seen;
5. a short stay: its hide beacons add up to under 10 visible seconds (`AUTOMATED_DWELL_S`). A visitor-day with no hide
   at all reported no time: on a finished day that counts as short; today it stays a person until the day is over,
   since the page may still be open. After midnight the same file is read again as a finished day.

Anything that fails one condition stays a person. **The country is never a reason**: a visitor from the same country
as a wave with a link, a second page, a click or a longer stay still counts, and a wave from any country is caught.
The rule does not read the user agent (the bot rules already do) or the address (never stored), and nothing new is
stored for it: it reads the fields the day's rows already hold, so it applies to every day the counter still keeps,
when the summary is computed. The network (ASN) is not recorded for page rows, so it is not used.

Its cost:

- a real person who came from no link (a typed address, a bookmark, an app that sends no Referer), saw only the
  landing page, did nothing the page records and left within 10 seconds counts as an automated browser too; that
  visit read nothing either;
- today is judged on the hides so far: a visitor who switched tabs after a few seconds (one short hide) and came back
  counts as automated until a later hide brings it to 10 seconds, and stays automated if that later hide is lost;
- a page left open across midnight with no hide yet reported no time on the earlier day, so it counts as automated
  there;
- load rows carry `src` since 18.12, so on the days before it a utm-tagged visit with no Referer is judged on the
  other conditions alone. The public `/status` count of people on the site reads the same summary, so it
leaves automated browsers out as well.

## A break in the series: reports from every page (26.12)

Until the deploy of this change the counter dropped the page's own report (view, hide, act) for most pages, while their
load rows were written. A browser that opened only such pages was in `browsers_without_beacon`; from that deploy it
counts among people, people of 30 s and more, time, pages and countries. Days before and after are not comparable on
those numbers: the step is this change, not growth.

## Product, per week

The owner, 08.12: judge the product by who uses it and what it tells them, not by visits. Four of the page's six tiles
(`apps/stocks-product.mjs`) are four numbers, each for the last **7 full UTC days** (ending yesterday: a week with
today in it would compare part of a day with whole ones) against the 7 before, with an arrow, and a small line of
eight such weeks; they say "week" and do not follow the page's period. On Overview and the Product tab, one card holds
the week's lists: every app by calls, the warnings by class, the embedding hosts and the paying wallets.

1. **Calling apps**: distinct apps that called an MCP tool or a data route (`api` rows) in the week. Connecting and
   listing the tools alone is discovery, not a call. An app is the `app` label the counter writes on `mcp` and `api`
   rows: the name an MCP client sent in `initialize` (held in memory for that client's daily pseudonym, so its tool
   calls carry it too; a restart forgets it and they fall back to the next rule), else the first word of the user
   agent, lowercased (`python-requests`, `curl`, `guard`). A browser and a crawler (`CRAWLER_UA` in
   `apps/stocks-analytics.mjs`; narrower than the page counts' bot list, since curl, python and node are how programs
   call an API) get no label and are not counted. Our own checks are not counted, as everywhere (below), and neither
   are checkers by name (`isCheckerName`). A label is the same every day, so one that a single caller sends would
   link that caller's daily pseudonyms: a label is written only when it is in `KNOWN_APPS` or came from two
   pseudonyms that day (`APP_SHARED_BY`), and is "other" until then (audit, 08.12). So a new app with one user counts
   as "other", and the first calls of any unlisted app do too. Where a row also has a network label (`net`), one name on two networks is
   two apps.
2. **Warning share**: of the answers those apps got from verify, passport, check_before_buy and simulate_buy, the share
   whose class is not `ok`. Each answer is one class (`verdictClassOf`): `deny` (DENY, or not on the issuer's list),
   `unknown` (UNKNOWN, or no verdict), `impostor`, `held` (a held listing, a pause, a halt), `stale` (the list past its
   freshness, or the reference past the policy's age), `premium` (over the limit). A batch counts each of its answers.
   The row keeps `verdicts: { class: count }` and nothing of the answer itself.
3. **Embedding sites**: distinct hosts of pages that loaded `/badge.svg` or an agent-test badge, from an `embed` row
   written once per image, host and day with the host alone (from the Referer; no Referer, or our own site, writes
   nothing). Cloudflare caches the badge for hours and answers repeat loads without asking us, so this counts sites,
   never views. A page whose Referer policy sends nothing is not seen at all.
4. **Paying wallets** (only where passes are sold; a server without them builds no node caller): distinct wallets
   that sent at least the pass price in USDC to the x402 payee on Base in the week, and the payments (anyone can send
   dust to an address; transfers under the price are counted apart, never as payments), read
   from USDC's `Transfer` logs to the payee (`createPayers`) through the Base node (`STP_RPC_BASE`). This is the
   only payer count on the page: the payment state (`/api/status/payments`, for stp-health) counts no sales and names
   no payer since 12.12, so there is no second card that could count our own wallets as customers. Read in the background when the page is opened, at most every ten minutes, and kept in memory
   only: a restart reads the eight weeks again. A wallet is shown shortened. The tile is **External payers**: our own
   wallets are never in it. They are shown apart under the list, as **first-party**, each with its label, so our own
   real usage is visible and said as ours (owner, 17.12: grow without wash trading). The labelled wallets are
   `FIRST_PARTY_PAYERS` in `apps/base-rpc.mjs`: the test wallet, the Bazaar autopay (the monthly pass that keeps the
   CDP Bazaar listing) and the Checked Buyer demo agent; any other wallet of ours goes in `STP_STATS_OWN_WALLETS`
   (empty until the owner fills it), shown as "ours". Any payer number said in public is the external one; a
   first-party number, if ever said, is said as ours, beside it, never added to it. Set it from your own terminal, on the host, in the same file as the ignore list:

   ```bash
   ssh -t <host> 'read -rp "Our wallets, comma separated: " W; printf "STP_STATS_OWN_WALLETS=%s
" "$W" >> /etc/pos/analytics.env && systemctl restart stp-web && echo saved'
   ```

   With no payee set on the server the tile says so, and a node that fails says why, never a zero.

The day files are read once per process each and kept by size and time, so the block reads eight weeks without
reading them again. The numbers stay on the page: none goes into this repository, a commit or a pull request.

## Server, a System section: how fast the server answers (site speed, 08.12)

`apps/stocks-server-timings.mjs` times the server itself, kept per UTC day in memory and written every five minutes
(and at stop) to `$STP_ANALYTICS_DIR/server-YYYY-MM-DD.json`, beside the counter's day files; a restart the same day
carries on from the file; files older than 30 days are deleted. The section shows:

- **Requests today** by route group: count, p50, p95, p99, slowest, how many took a second or more, how many were 5xx.
  A group is a fixed word for the path's first part (`home`, `api/passport`, `page/token`, `mcp`, `static`, ...); an
  API word that is not one of the API's own routes is `api/other`, and every refusal (any 4xx: 400, 402, 404, 405, 429)
  is one group, `4xx`, so a scanner's guesses never make new names. No path past its first word, no query.
- **Upstream today** by the host's registrable domain (`kyberswap.com`, `base.org`, `quiknode.pro`, ...; an IP is
  `ip`): calls, time to the first byte, HTTP errors, timeouts, other errors. Read from Node's own fetch events
  (`diagnostics_channel`), so a call made with another client than `fetch` is not counted. A signed delivery to a
  partner's webhook is counted as `webhook`, never by the partner's domain (they go out through `node:https` today,
  which is not counted at all).
- **Process**: event-loop lag (how late a 100 ms timer fires: p50, p99, worst, and the worst in the last minute), CPU
  as a share of one core, the CPU periods the unit's `CPUQuota` throttled (from the service's cgroup `cpu.stat`, where
  readable), memory now and the day's largest (RSS, JS heap), time up.
- **Background jobs today**: each part of the five-minute refresh (registry, readings, impostors, names, decimals,
  history, pools, series, per chain): runs, p50, slowest. A synchronous part holds every request while it runs.
- **Caches today**: hits and misses of the page cache (/status, /history, sitemap), the front page's board and its
  apps sentence.
- **By day**: all requests, p50/p95/p99, slowest, slow ones, lag p99, CPU, throttled share, and how many times the
  process started that day. A day before the first file kept says "not collected before DD.MM" (the first day read
  from the files, never a date written in the code); a later day with no file says "no record".

Every deploy restarts the process. Each start is kept in the day's record (`starts`, UTC times), and the tab and the
page's top line say "N starts today (HH:MM, ... UTC)": the day's counts are kept across them, while the process's own
numbers (RSS now, the lag this minute) run from the last start, which the Process card names.

**Background reads.** The two slowest upstreams at the median, GitHub's raw files (`githubusercontent.com`, the
latest public exam report, `apps/stocks-exam.mjs`) and the file share behind Ondo's list (`dropbox.com`,
`evm/core/stocks/registries.mjs` readOndo), are read only by the five-minute refresh, which does not await either;
every request answers from memory. `apps/stats-honest.test.mjs` starts the site with both never answering.

Latencies are kept in fixed logarithmic buckets (a quarter of a doubling each), so days merge and the file stays a
few kilobytes; a percentile is the upper bound of its bucket, up to about a fifth above the true value. The same
duration goes out on every page and API answer that succeeded (2xx; never on a refusal or a failure) as `Server-Timing: app;dur=<ms>` (one name, no detail), so a browser's
network panel or `curl -I` shows how much of a slow answer was the server.

## Node calls by service (node budget, 14.12)

The provider bills one key for every service, so the split by service is ours to count. Every service that asks a chain
node counts its JSON-RPC calls at the fetch (`scripts/lib/rpc-usage.mjs`), one per batch item, by method, under `paid`
(a node the host names in its environment: `STP_RPC_<CHAIN>`, `STP_LOGS_RPC_<CHAIN>`, `STP_DINARI_RPC_BASE`, the fallback
lists, a built-in keyless node excepted) or `free` (every other node, the code reader's own free list
`STP_CODE_RPC_FREE_<CHAIN>` included: a node named there is counted free, so name only keyless nodes there). A URL is
compared without a trailing slash. No URL or key is ever written. Each collector run (stp-peg, stp-impostors,
stp-mirror, stp-anchor-mirror, stp-invariants, stp-health, stp-lab) writes one line to stderr when it exits, and stp-web
one an hour (the units' scripts that can call a node are found from `deployment/systemd` by
`scripts/lib/rpc-usage.test.mjs`, which fails when one does not count):

```
journalctl -u stp-peg --since today | grep -F '[rpc-usage]'
journalctl -u stp-web --since today | grep -F '[rpc-usage]'
```

Each line is `[rpc-usage] {"service":...,"script":...,"chain":...,"paid":{method:count},"free":{method:count}}`
(stp-web's with `"window":"1h"`, and one more with `"window":"exit"` when it stops: the calls since its last hourly line,
so a day's lines add up across restarts). The Telegram bot's wallet watch (#726) reads wallets through stp-web, so its calls show in stp-web's
journal as lines of their own, `"service":"wallet-watch"` (hourly and at exit, only when it counted something), and are
**not** in stp-web's own lines: stp-web's node use on the key is the sum of all of its `[rpc-usage]` lines (`stp-web`, `b20`, `code-reader`, `co-lists`,
`refresh`, `own-probes`, `wallet-watch`, below). The bot itself calls no node.

stp-web splits the rest of its calls by source the same way (`apps/rpc-sources.mjs`, 24.12), so its journal says which
part of the site spent the key. Each of these is a line of its own, hourly and at exit, only for a window that counted
something, and none of them is in stp-web's own line:

| `"service"` | what it counts |
|---|---|
| `b20` | the B20 transfer-rule reader's cycle (`apps/b20-reader.mjs`) |
| `code-reader` | the code reader's cycle, events and whole reads (`apps/code-reader.mjs`) |
| `co-lists` | the co-issuer lists' reads (`apps/stocks-co-issuers.mjs`) |
| `refresh` | everything else the 5-minute refresh starts: the registries, usually the new-listing hold's chain checks |
| `own-probes` | the requests of our own probes, known by their user agent: stp-health's simulate probe and mcp-watch (`proofofstock-probe`), the canaries and the browser canary's Demo Agent (`proofofstock-canary`), stp-invariants, the field sweep, the exam, the health check and the agent test check (`OWN_PROBE_UA`) |
| `wallet-watch` | the Telegram bot's wallet watch, as above |

stp-web's own line (`"service":"stp-web"`) is then the requests of everybody else: agents, visitors, the owner's
`/stats`, and the Telegram bot's answers to people (its user agent is not a probe's). Anyone can send a probe's user
agent; it only moves that caller's calls to the `own-probes` line, and decides nothing else. Work shared between
sources is counted under whoever started it, so the split is usually, not always, by who needed the call: the
new-listing hold's queue of chain checks is drained by the run that started it, so an address a later refresh adds to
a drain still running is counted under the cycle that started the drain (today only the refresh adds to it, so the line
is `refresh` either way), and a cached quote or the shared head is counted under the request that asked first, while
another request that reuses it within its window adds nothing. The names are a closed set of fixed words: nothing a request sends ever becomes one.

```
journalctl -u stp-web --since today | grep -F '[rpc-usage]' | grep -F '"service":"own-probes"'
```

stp-web's code reader also gives its own day on the host's node per chain in
`/api/status` (`code_reader`, with `read_every_cycle`: the fingerprints of a proxy kind that emits no upgrade event,
read again every refresh; `logs_failed_last`: why the last events read failed, in closed words, so a chain that reads every
slot every cycle says why), and stp-health alerts when a chain's day passes its budget (`code-reader-budget:<chain>`).

## How it is closed

1. nginx asks for a password (`location = /stats` in `deployment/nginx/proofofstock.xyz.conf`, `auth_basic`).
2. Only that location sets the header `X-Pos-Stats: gate`. Every other location clears it. The app answers `/stats` with
   404 unless the header is there, so a request that skipped the password sees the same 404 as an unknown path.
3. The page is `no-store, private` and `noindex`. It loads no script and no beacon, so the owner's own visits are not
   counted.

Until the password file exists, nginx refuses every request to `/stats`.

## Setting the password (the owner, once)

Run this from your own terminal, with <host> being the server's SSH name. The password is typed on the host and never passes through a chat or a file in this
repository:

```bash
ssh -t <host> 'read -rp "User name: " U; printf "%s:%s\n" "$U" "$(openssl passwd -apr1)" > /etc/nginx/pos-stats.htpasswd && chown root:www-data /etc/nginx/pos-stats.htpasswd && chmod 640 /etc/nginx/pos-stats.htpasswd && echo saved'
```

`openssl passwd` asks for the password twice. To change it later, run the same command again. nginx reads the file on
each request, so no reload is needed.

## What a restart keeps (outside review, 10.12)

The day's visits, MCP and server numbers are read from the day's files, so a restart keeps them. What lives in memory
for the day is rebuilt from the day's own file when the day's salt is read back (`rehydrate` in
`apps/stocks-analytics.mjs`): which client name each pseudonym sent, which labels came from two pseudonyms, the
embeds written and each visitor's rows against its cap. The one thing never rebuilt is today's callers' addresses,
which are never written anywhere: their card says "since HH:MM UTC (restart)".

**Recorder, last hour.** The banner judges every run of the last hour per chain, not the last one: no run in the hour
or a stopped latest run is red; an earlier stopped run, a run at 80%+ of its budget, or 20 or more 429 answers in the
hour (`RATE_LIMIT_SPIKE`) is a warning, each with its count.

**Came from, by day.** The Audience tab lists referring hosts over the days shown: people (the beacon's referrer, a
page that ran its script) and page loads (the server's Referer on every page load since 10.12, every class, bots too,
counted in distinct visitors), each by day. The host only: no path, no query, no port, never our own site or a bare
address. The card says from which day page loads were kept, from the data.

## Not counting ourselves

Our own visits are no statistic. Two layers:

1. **No setting needed.** Loopback (`127.0.0.0/8`, `::1`) and every address this host's own interfaces hold are never
   counted, and neither is the CI canary, which names itself (`user-agent: proofofstock-canary`). The host's health
   check talks to `127.0.0.1`, so loopback already covers it. Reading the host's own addresses needs
   `AF_NETLINK` in the unit's `RestrictAddressFamilies=` (`getifaddrs`); without it the server counts its own visits
   and says so at startup:

   ```bash
   ssh <host> 'journalctl -u stp-web -n 30 --no-pager | grep -i "cannot read this host" || echo "its own addresses are being read"'
   ```
2. **The owner's own address** is configuration: `STP_ANALYTICS_IGNORE`, read by `stp-web` from
   `/etc/pos/analytics.env`. Plain addresses and CIDR ranges, IPv4 and IPv6, several of them, separated by commas,
   spaces or newlines, with `#` comments. No setting, or an empty one, ignores nothing beyond layer 1.

The dashboard says it itself: System, Not counted, has a card with how many addresses the list holds, how
many of its own the server reads (or that it cannot), loopback, the canary, and the date from which this works. Counts
and a date, never an address: a dashboard ends up in a screenshot.

That date is `IGNORING_SINCE` in `apps/stocks-analytics.mjs`, the day this went live on the host (13.11.2026). It is a
constant because the files cannot tell whose a row was: if the counter is ever moved to a host where the ignoring
starts on another day, change it there, or the card will call earlier days clean when they are not.

An ignored request leaves no row at all: it is in no tile, no day, no country and no button count, and the file keeps
nothing about it. It is dropped before the pseudonym is computed, not when the dashboard reads the files, because the
files hold no address to filter on later: the pseudonym's key is kept for its day only (`visitors/visitors.salt` in the
counter's folder, 0600, outside the backup, so a restart the same day keeps one visitor one) and is overwritten by the next
day's. The
other side of that: rows already written for an address keep being shown. To start clean, delete the day files
(`/var/lib/stp-analytics/hits-*.jsonl`) or just the ones for the days in question.

Set it from your own terminal, with `<host>` the server's SSH name. The address is typed on the host and never passes
through a chat, this repository or git. A release does not install unit files (`scripts/deploy.sh` only restarts
`stp-web`), so the unit that reads the file is copied in the same command, once:

```bash
ssh -t <host> 'sh /opt/stp/current/deployment/web-user.sh apply && read -rp "Addresses or ranges to ignore, comma separated: " A; install -d -m 0755 /etc/pos && printf "STP_ANALYTICS_IGNORE=%s\n" "$A" > /etc/pos/analytics.env && chown root:root /etc/pos/analytics.env && chmod 0600 /etc/pos/analytics.env && systemctl restart stp-web && echo saved'
```

To find your own address first, run `curl -s https://api.ipify.org` on your own machine (not on the host, which would
give the host's). An address from an ISP usually changes now and then, and a phone on mobile data is a different one
again, so this is a list you add to: put every address or range you browse from in it, and check it after a change of
provider or router. Nothing else tells you it went stale; a visit of yours simply shows up in the numbers again. The list is read at startup, so `stp-web` must be restarted after a change; the line it logs then
says how many entries it took, never the addresses themselves:

```bash
ssh <host> 'journalctl -u stp-web -n 20 --no-pager | grep -i "not counting" || echo "nothing configured"'
```
