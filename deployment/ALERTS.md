# Alerts

Until 12 Nov 2026 every ALARM went to the server journal only. Now the owner gets a Telegram message when something is
off, and one more when it clears.

## What raises an alert

| Check | When | Source |
|---|---|---|
| a unit failed | `stp-peg`, `stp-impostors`, `stp-web`, `stp-health`, `stp-invariants`, `stp-anchor`, `stp-anchor-mirror` or `pos-backup` exits with an error (not when a deploy or an operator stops it with SIGTERM: that is said in the journal only). One-shot jobs resolve on their next good run; persistent services resolve when stp-health sees them active (the site must also answer its API) | `OnFailure=stp-alert@%n.service`; one-shot `OnSuccess=stp-alert@ok:%n.service`; `stp-health` |
| a day was not anchored | every OpenTimestamps calendar refused, or a proof is still pending after 3 days | `stp-anchor`, daily |
| a day was not mirrored | a chain refused the write, reverted it, skipped it because the gas price was out of line, or took a transaction that is still not in a block a day later (dropped by the sequencer). The run looks at the last 3 days and writes again what is missing, so an alert here means it could not | `stp-anchor-mirror`, daily |
| the anchor key is running out | under 30 days of writes left at the current gas price (a day costs a fraction of a cent, so this means months of warning) | `stp-anchor-mirror`, daily |
| the site does not answer | `GET http://127.0.0.1:3005/stocks/api/status` fails | `stp-health`, every 15 min |
| an issuer list is not read | older than 15 min, or a read error (the site then answers "registry unavailable", never "not listed") | `/api/status` |
| another issuer's list is not read (`co-list:<chain>:<issuer>`) | a co-issuer list (Ondo on Robinhood, Dinari on Base) is not fresh (Ondo's older than an hour; Dinari's last full read older than 24 hours, its last change check older than an hour, or a changed length not read yet; or never read): `/denylist.json` is 503 for both chains, the chain gives no look-alike list, and no address off the primary list is called a look-alike until it is read | `/api/status` (`co_lists`) |
| Coinbase's list of dividends and splits is not read (`corporate-actions:base`, daily message) | no good read for an hour, or none in the first 20 minutes after a start: passports then say `not_read`, never "none announced". No verdict reads it, so nothing else changes | `base.corporate_actions` in `/api/status` |
| the chains served for verify alone (`verify-*`) | only while `STP_CHAIN_BSC` or `STP_CHAIN_SOLANA` is on: a list not read, a list that lost more than half, most listings held, old readings, nodes that do not agree. [Their own section](#the-chains-served-for-verify-alone) | a file `stp-web` writes on the host, `stp-health` |
| price readings are stale | the newest is older than 30 min | `/api/status` |
| the look-alike list is old | older than 3 h (rebuilt every hour) | `/api/status` |
| the pool sweep falls behind on new pools (`pool-sweep:<chain>`) | the newest pools of one of the chain's pool contracts have come no nearer to being read over 6 h of runs, or the list is rebuilt with no sweep before it, or the sweep's file cannot be read: a new look-alike with its first pool there is not found from the chain. Old pools still being caught up are never an alert: the daily message says how much is left. Not checked where the sweep is off (`POS_POOL_SWEEP=0`, or `POS_POOL_SWEEP_BASE=0`): set it in `/etc/pos/rpc.env`, which `stp-health` reads too, not in a drop-in of `stp-impostors` alone | `pool-tokens.json`, `scripts/stocks/pool-ranges.mjs` |
| the recorder stopped | no run for 30 min, a list read error, or a run that stopped early | the last run row |
| DexScreener is failing | more than 20% of a run's tokens got an error or a 429 | the last run row |
| the chain is unreadable | the RPC failed, or more than 20% of tokens could not be read | the last run row |
| sources disagree | more than 10% of tokens refused with `sources_disagree` | the last run row |
| a deepest pool stands apart | any token refused with `pools_disagree`: its deepest pool is more than 2% from at least two other pools that agree; the line names the token, the dex and the pool. Told in the daily message, not at once (see below). A task, not an outage: the chain reader may not read that pool kind, or an aggregator misprices it | `lone_pools` and `refused.pools_disagree` in the last run row |
| a source changed its format | a new field, a field gone, a type changed, or a list that shrank by more than 10% (Coinbase, Robinhood, DexScreener) | `shape_changes` in the run row (`evm/core/stocks/shape.mjs`) |
| the token streams stopped | the newest `static/token-static-*` day file of a chain's token dataset (another project's collector) is older than 8 h, or cannot be read: "the token streams that feed the look-alike list have not been updated for X h; the list may be stale" | `tokenStreamChecks`, `TOKEN_STREAM_MAX_AGE_S` |
| a token's B20 transfer rules changed | a Base token's bound policy id, its pause, or a policy's answer for an account we check changed between two readings both RPCs agreed on (docs/b20-transfers-tz.md §5). `stp-web` writes each change, with the baseline it leads to and a sequence high-water mark that never goes down, to one file written atomically, `/var/lib/stp-b20/b20-state.json` (`StateDirectory=stp-b20`), so a restart or a crash loses and repeats nothing; a write that fails commits nothing and shows as `outbox_write_failed` and one dated `[b20]` journal line; `stp-health` reads the outbox from `/api/status/b20/events` with its cursor in `/var/lib/stp-alerts/b20-sent.json`, batches a burst into few messages, each line with the change's stable id, and counts a message only when Telegram answered ok with a message id (a short `retry_after` is waited for). A cursor file it cannot read, or cannot write after a send, stops B20 alerts and is itself an alert; the file the deployed release before this one wrote there (`{ tokens, told }`) is taken as an upgrade: its outbox did not exist, so the cursor starts at 0 and everything the new outbox holds is told; any other file without a valid cursor is an error and an alert. Changes the site dropped before they were told, gaps inside the outbox and an outbox reset (a new outbox epoch) are said. During a Telegram outage nothing moves; a batch Telegram refuses while it takes other messages is moved past after three runs, and only once a loss notice naming its ids has been delivered. At-least-once: a message Telegram took whose answer was lost comes again, with the same ids. `stp-web` holds no bot token | `stp-health`, every 15 min |
| `probe:<call>` | simulate_buy on Base, on Robinhood Chain, or check_before_buy on Base failed the live probe two runs in a row: a status other than 200 (a 5xx, a refused partner key), a body that is not JSON, a timeout after 30 s, or an answer outside its documented shape (`quoted` without tokens out or without a sell-back read; an `unknown` or a refusal whose reason is not in the enum; a decision that is not its rules'). Cleared by the first run that passes. The message names the call and the last reason code, never the answer. Asked only while the site answers (`site:down` covers the rest). The probe runs on every other `stp-health` pass, about every 30 min (25 min or more since its last run, `scripts/stocks/probe-cadence.mjs`; owner, 25.12), so a broken simulate_buy is told about an hour after it broke; the faults it served (`faults:simulate`) are still read every pass | `stp-health`, every 30 min (every other pass), `scripts/stocks/simulate-probe.mjs` |
| `probe-source:<chain>:<source>` | the aerodrome or kyberswap line of the probe's simulate_buy answer was `unknown` for an outage (the aggregator unavailable or busy, a timeout, the RPC, a quote that did not read) two runs in a row: the answer is still served, without that source's quote. An `unknown` for a fact about the venue (it does not serve the token, the issuer does not allow it) is not counted. On Robinhood Chain KyberSwap is the only line, so this is every quote there | `stp-health`, every 30 min (every other pass) |
| `probe-quote:<chain>` | simulate_buy gave the deep probe token no quote two runs in a row while none of its lines was silent: the sources answer, yet find no route for the deepest token, which points at a lost pool map rather than the market. Cleared by the first quoted run | `stp-health`, every 30 min (every other pass) |
| `probe:state` | stp-health could not write the probe's state file (beside the alert state): without it "two runs in a row" and the fault counter never fire. Cleared by the next run that writes it | `stp-health`, every 15 min |
| `mcp-tool:<tool>` | An MCP tool failed the probe two runs in a row over the public endpoint: initialize, tools/list, every tool this release names (called with the first example its own schema publishes) and `/api/verify`, `/api/passport` for the release's example token. A failure is a timeout after 10 s, no connection, a status other than 200, a body that is not JSON or not JSON-RPC, a JSON-RPC or tool error, an error answer code, a verdict outside what the tool says about a listed token, or the tool missing from tools/list. simulate_buy and check_before_buy (the quote aggregator) and scan_wallet (one Base scan, the node) are asked once an hour. More than four at once is one message, `mcp-tool:many`, which stays the one message until none fails: no tool's own alert or recovery is sent beside it. Cleared by the first run that passes. The message names the tool and our own reason, never the answer. Carries the probe's user agent (never counted) and partner key (its own minute) | `stp-health`, every 15 min, `scripts/stocks/mcp-watch.mjs` |
| `mcp-tool:nokey` | stp-health has no probe key (`STP_PROBE_KEY` in `/etc/pos/probe.env`), or a site the key may not go to (only https://proofofstock.com, or this host over loopback; `STP_TOOL_PROBE_SITE` set anywhere else counts as no key): the watch checks initialize and tools/list only and calls no tool, since an anonymous probe shares the free minute and would page on its own 429. Cleared by the first run with the key | `stp-health`, every 15 min |
| `mcp-tool:state` | stp-health could not write the MCP watch's state file (`STP_TOOL_PROBE_STATE`, beside the alert state): without it "two runs in a row" never fires. Cleared by the next run that writes it | `stp-health`, every 15 min |
| `mcp-usage:error:<tool>` | A real caller (not a crawler, not a client that names itself a monitor or a catalogue) got server error codes (`unavailable`, `simulation_timeout`) from that tool: two in the last hour, or one in the last hour and one in the hour before (it persisted across two checks). A single error alone is not told. Counts by code only | `stp-health`, hourly, `scripts/stocks/mcp-watch.mjs` |
| `mcp-usage:bad-args:<tool>` | At least 3 real calls to that tool in 6 h and at least 80% of them refused as `bad_arguments`. Names the schema field and rule counts (closed lists), never a value | `stp-health`, hourly |
| `mcp-usage:unknown-tools` | At least 5 real calls to tool names we do not have in 6 h, and at least three times the usual 6 h of the week before. Names the nearest tool counts | `stp-health`, hourly |
| `mcp-usage:silent` | No real tool call in 24 h while the median day of the week before had at least 5: the endpoint may be unreachable for agents | `stp-health`, hourly |
| `faults:simulate` | `/api/simulate`, `/api/check_before_buy`, their MCP tools or the `/mcp` endpoint itself served an uncaught exception or a 5xx since the last run (`GET /api/status/faults`, counts per route since the process started; a restart counts all of the new process's as new; with no state file yet, what the site counted is the baseline, not news). The counts live in the site's memory: faults served in the minutes before a restart are lost with it, and the probe's next run is what still sees a lasting break. The first one is enough: told at once, red for an hour after the last one, then cleared. The two 503s with `Retry-After` (a busy quote source, an unread registry) are counted apart and not alerted: their own checks cover them | `stp-health`, every 15 min, `apps/route-faults.mjs` |
| `invariants:<chain>` | the daily live check of every minted listed token found an answer that breaks its own rules (`scripts/stocks/live-invariants.mjs`): the message names each invariant, its count and up to three token symbols; flags are not alerts. Cleared by the next run that finds none and checked enough (a run that got too few answers clears nothing) | `stp-invariants`, daily at 04:30 UTC |
| `invariants:<chain>:errors` | more than a fifth of a chain's tokens got no answer in that run, or were not reached before its 100 minutes ran out, so it checked too little to say (usually the partner key missing, or the site failing or slow) | `stp-invariants`, daily |
| `invariants:<chain>:nodes` | at least 3 of a chain's answered tokens, and a tenth of them, came back unknown because a node did not answer (`rpc_unavailable`, `estimate_disagrees`, `block_unavailable`; `nodes_failing_often` in `live-invariants.mjs`); cleared only by a run that checked enough | `stp-invariants`, daily |
| the B20 reader is blind | its last cycle that read both RPCs and agreed is older than 20 min, or there has been none (`base.b20.last_ok_at` in `/api/status`); clears when a cycle succeeds | `stp-health`, every 15 min |
| the B20 pair has lost one RPC (`b20:base:pair`, daily message) | one of the pair has given no usable head for 12 cycles in a row (an hour) and the third RPC stands in (`base.b20.third_streak`); the reader still reads, but one more failure leaves it blind. Clears when both of the pair answer again. The count lives in the site's memory: a restart of `stp-web` starts it again, so a pair that stays degraded is told an hour after the last restart | `stp-health`, every 15 min |
| `list-burst:<chain>` | one read of an issuer's list added more new addresses than its growth cap (`STP_LIST_GROWTH_MAX`; 50 for Coinbase, 20 for each other issuer): all of them are held with `listing_burst` for 24 hours (`STP_LIST_BURST_HOLD_H`), then each must pass the two-operator chain check. Information only: nothing to run, nobody releases them; it clears when their hold ends | `/api/status` (`list_locks.held_bursts`) |
| `list-unconfirmed:<chain>` | a new Coinbase or Robinhood address is past its 6-hour window and two operators' nodes have not both shown the issuer's pinned deployer creating it through the issuer's factory (`chain_unconfirmed`): the chain contradicts it (another sender: possibly a new deployer, which needs a reviewed change to `DEPLOYERS` in `evm/core/stocks/listing-chain-check.mjs`), or the check's nodes are down. A listing inside its window alone never alerts | `/api/status` (`list_locks.held_unconfirmed`) |
| `exam:stale` | the public exam's newest report (`reports/latest.json` on the `exam` branch of the public repository) finished more than 36 h ago, or cannot be dated: the site then answers 503 on `/api/exam` and hides its exam (owner, 16.12). Told once, and once more when a report lands. GitHub not answering is no check either way | `stp-health`, every 15 min |
| `exam:failed` | the exam workflow's newest completed run (`exam.yml`, GitHub's public API, no token) did not pass: the exam could not run, or found a wrong verdict; the message links the run. Cleared by the next run that passes | `stp-health`, every 15 min |
| no backup | the last successful backup of `/var/lib/pos` is older than 24 h, or none is recorded ([BACKUP.md](BACKUP.md)) | `backupChecks`, `/var/lib/pos-backup/status.json` |
| `stale:npm-guard` | the latest `@proofofstock/guard` on npm (`registry.npmjs.org/@proofofstock%2fguard/latest`) has been below the deployed release's `packages/proofofstock-guard/package.json` for more than 3 days. Publishing is the owner's step ([PUBLISHING.md](PUBLISHING.md) §1) | `stp-health`, every 15 min, `staleChecks` |
| `stale:mcp-registry` | the official MCP registry's latest version of our server (`registry.modelcontextprotocol.io/v0/servers/<name>/versions/latest`, by the `name` in `server.json`) has been below the deployed release's `server.json` for more than 3 days ([PUBLISHING.md](PUBLISHING.md) §2) | `stp-health`, every 15 min, `staleChecks` |
| `stale:github-release` | the latest GitHub release of `proofofstock/proof-of-stock` (`api.github.com/repos/proofofstock/proof-of-stock/releases/latest`, its tag with or without `v`) has been below the deployed release's `server.json` for more than 3 days, or there has been no release at all. Making it is step 4 of [RELEASING.md](RELEASING.md) | `stp-health`, every 15 min, `staleChecks` |
| `audit:<chain>:<day>` | once a day from 01:00 UTC, the day before's peg readings of each chain (`<root>/stock-peg/stock-peg-<day>.jsonl`) read through the peg audit (`scripts/stocks/peg-audit.mjs`), counters and token symbols only, never a row. First the recorder's own promises (a premium that is not the DEX price over the reference, no premium and no refusal reason, a premium with a refusal reason, a premium against a quote the peg rule refuses): any of these is a recorder bug. Then what the site showed: a premium while the issuer marked trading halted, from a deepest pool more than 2% from the median of the token's other pools, of 3% or more from an aggregator price alone, or after the same pool's price moved more than 10% within 30 minutes (against any of its readings in those 30 minutes, so a ramp of small steps counts). Last, four kinds that last, each an episode: a premium of 3% or more from a token's only eligible pool (lone pool), a deepest pool the recorder called frozen (`evm/core/stocks/pool-still.mjs`), a premium refused as `pools_disagree`, and a premium shown in the regular session against a reference unchanged for more than 30 minutes. Their tokens are kept in `audit.json`, symbols only, and the entry opens with the tokens the day before's audit did not have (`NEW …`); a first audit, or a day read only in part, calls nothing new. A clean day says nothing; a missing, empty or unreadable day file is said. The read stops after 20 s per chain and 30 s for all chains together, and says it is partial, or that a chain was not audited: the rest of the health run keeps its time. The day is marked in `/var/lib/stp-alerts/audit.json` before it runs, so a failed audit is not retried every 15 minutes | `stp-health`, once a day, into the daily message |
| `limit:partner:<name>-<id>` | a partner key was refused (429) for its rate in the UTC hour now or the hour before. Told at once: a partner is never refused without the owner knowing. The text names the key by the owner's name and its 8-hex id (never the key), the refusals, the units it asked over its limit, the hour and the step: raise its limit (`scripts/stocks/partner-key.mjs`) or ask it to slow down. A wrong, revoked or expired key is a 401 and not counted. Clears when neither hour holds a refusal | `stp-health`, every 15 min, `scripts/stocks/limit-alerts.mjs`, from the file `stp-web` writes every minute (`/var/lib/stp-analytics/limits/limits.json`, `STP_LIMITS_FILE`; `apps/limit-refusals.mjs`) |
| `limit:partner-near:<name>-<id>` | a partner key spent 80% or more of its units a minute in 5 or more minutes of one of those hours (`NEAR_MINUTES`). Not refused yet: suggest raising its limit before it is | same |
| `limit:free` | the free minute refused more than 1000 calls in one of those hours (`FREE_REFUSALS_PER_HOUR`, a constant, not read from traffic): a scraper, or a free minute too small for real use. The text gives the count, the units asked and the hour; distinct callers are in the daily message, never an address | same |
| `limit:state` | the counts file exists but cannot be read, or has not been written for 30 min (the site writes it every minute, quiet or not). No file at all (the counter off) is no check | same |
| `timer:<name>.timer` | a `stp-*` or `pos-*` timer on the host that is enabled but not active, or that last fired (never fired: was started) more than twice its own interval ago: it stopped firing, or the run it started hangs. The interval is the timer's own as systemd has it loaded (the gap between the next two elapses of each `OnCalendar=`, from `systemd-analyze calendar`, or an `OnUnitActiveSec=`), so a new timer is watched the day it is installed; a disabled timer is not watched; a schedule that cannot be read is said in the daily message, never cleared. Owner, 09.12: a timer that silently stopped is an alert at once | `stp-health`, every 15 min, `scripts/stocks/timer-checks.mjs` |
| `pos-guard-beat@1`, `pos-guard-beat@2` failed (TESTNET) | a PosGuard beat run of one of the two beaters on Base Sepolia sent no beat (the other may still be keeping the guard fresh): fewer than two public nodes answered at the safe head, they disagreed, an intended halt in `/var/lib/posguard/intended-halts.json` is not on chain (the halters must send it first: this key cannot halt), the beater role is not granted, gas over the cap, a balance too small, or the beat not mined in 90 s. Every 5 min; cleared by the next beat | `OnFailure=stp-alert@%n.service`, `evm/guard/ops/beat.mjs` |
| `posguard:beat` (TESTNET) | the testnet guard's last beat, read from the chain, is more than 15 min old, or there is none, once a beater is named in `evm/guard/deployments/base-sepolia.json`. At 30 min every token reads STALE there. Catches what the unit's own alert cannot: a stopped timer, a host that is down, a revoked role | `stp-health`, every 15 min, `evm/guard/ops/beat-health.mjs` |
| `posguard:balance` (TESTNET) | a beater has test ETH for under 3 days of beats at the current gas price | same |
| `posguard:anchors` (TESTNET) | "Anchored token not listed": a token the guard's `Anchored` logs (or the deployment record) name has a stored anchor that `clearAnchor` would delete now (simulated by eth_call). Until cleared, that anchor keeps its time while the token is hidden; anyone clears it (deployment/GUARD-OPS.md §6). Also bad when the record's guard address has no contract or the node is on another chain. A failed log node, a scan still catching up, or watched tokens left for a later pass of the round (the simulations are capped per pass) are "not checked", not bad; a state file that cannot be written is said in the heartbeat ("scan position not saved"). Not checked for the previous guard | same |
| `site` / `silent` (from the other host) | the site, from outside: `GET https://proofofstock.com/` or `GET /api/status/heartbeat` not 200 within 15 s two runs in a row ("site down"), or the heartbeat older than 35 min or absent while the site answers ("<host> silent N min"). Once an hour while it lasts, RESOLVED once | `watchdog-pos` on the second server, every 5 min ([below](#the-watchdog-on-the-other-host)) |
| `stale:release` | `[Unreleased]` in the deployed release's `CHANGELOG.md` or its `changelog.d/` fragments hold entries and its newest dated release is more than 7 days old (counted in UTC days): changes are deployed but no release is cut | `stp-health`, every 15 min, `staleChecks` |

## The watchdog on the other host

Owner, 09.12: "shout in Telegram as soon as something breaks". Every check above runs on the production host
(the production host), so a host that is down, frozen or cut off from the network says nothing. The watchdog runs on the second
server (the old production host, whose `stp-*` units are disabled) and asks the site from outside every 5 minutes
(`deployment/systemd/watchdog-pos.timer`, `scripts/watchdog/watchdog.mjs`):

- `GET https://proofofstock.com/` and `GET https://proofofstock.com/api/status/heartbeat` must answer 200 within 15 s.
  Two runs in a row that fail either: **site down**, with the reason (the status, a timeout, a network error by name).
- The heartbeat is the time `stp-health` last finished a pass: it writes `{ "at": <ISO time> }` to
  `/var/lib/stp-alerts/alive.json` (`STP_HEALTH_HEARTBEAT`) as the last thing of every pass, and the site serves that
  time and its age at `/api/status/heartbeat` (`apps/health-heartbeat.mjs`), nothing else, never cached, at no unit.
  Older than 35 minutes, or none, while the site answers: **<host> silent N min** (`WATCHDOG_HOST_NAME` in the env file names the host). A pass that hangs, dies or does
  not start leaves it old; a site that is down leaves it unknown, neither told nor cleared.

The same alert at most once an hour while it lasts, and one RESOLVED when it clears. Its throttle is recorded only once
Telegram took the message (three tries a message), so an undelivered alert is sent again on the next run, and the run
exits 1 (`systemctl --failed` on the second server shows it). Its state is `/var/lib/pos-watchdog/state.json`. The messages start
with a level emoji (🔴 site down, 🟡 silent, 🟢 resolved) and `Proof of Stock watchdog:`, so they are told apart from the host's own.

The script is one file of node built-ins: the second server gets no release, so it is copied there by itself. Nothing watches the
watchdog yet: if the second server goes down, nobody says so.

### Install on the second server (as root, after the release that serves `/api/status/heartbeat` is deployed)

The bot and the chat go into `/etc/pos/watchdog.env`, root 0600, read by systemd only: never `source` it, never print
it. The same two variables as the host's alert file (`STP_ALERT_TELEGRAM_TOKEN`, `STP_ALERT_TELEGRAM_CHAT`).

```sh
# 0. The site serves the heartbeat (a 404 here means the release is not deployed yet: stop).
curl -s -o /dev/null -w '%{http_code}\n' https://proofofstock.com/api/status/heartbeat
# 1. The bot file: the host's own alert file, if it is the one the production host uses (compare hashes, never the contents).
sha256sum /etc/stp/alert.env   # here, and the same command on the production host: the two must match
install -m 0600 -o root -g root /etc/stp/alert.env /etc/pos/watchdog.env
grep -c -E '^STP_ALERT_TELEGRAM_(TOKEN|CHAT)=.' /etc/pos/watchdog.env   # must print 2
printf 'WATCHDOG_HOST_NAME=%s\n' "<the production host's name>" >> /etc/pos/watchdog.env
# 2. The script and the units, from a checkout of this commit (scp them over first).
install -D -m 0644 -o root -g root scripts/watchdog/watchdog.mjs /opt/pos-watchdog/watchdog.mjs
install -m 0644 deployment/systemd/watchdog-pos.service deployment/systemd/watchdog-pos.timer /etc/systemd/system/
systemctl daemon-reload
# 3. One run by hand, then the timer.
systemctl start watchdog-pos.service; journalctl -u watchdog-pos -n 5 --no-pager
systemctl enable --now watchdog-pos.timer
```

If the hashes in step 1 differ, the second server's file is an older bot: write the file by hand instead, typing the token into a
prompt as in [A bot of its own](#a-bot-of-its-own) point 3, into `/etc/pos/watchdog.env`. To check the chain end to end
without breaking anything, run it once against a site that does not answer: `systemd-run --wait -p
EnvironmentFile=/etc/pos/watchdog.env -p User=pos -p StateDirectory=pos-watchdog-test -E WATCHDOG_SITE=https://127.0.0.1:9
-E WATCHDOG_STATE=/var/lib/pos-watchdog-test/state.json /usr/bin/node /opt/pos-watchdog/watchdog.mjs` twice: the second
run sends "site down"; then `rm -rf /var/lib/pos-watchdog-test`.

### When Telegram does not take an alert

On the production host an alert Telegram refused or could not be reached for is written to the journal (`[alert] <key>: telegram
...`) and tried again on the next run; on the second server the run exits 1. There is no second channel: neither host has a mail
path (no sendmail, msmtp or postfix, and no SMTP account on the host; checked 09.12), and the owner's `admin@` address
sends through Gmail's web settings, not from a server. A mail fallback needs an SMTP account for the host first.

## Told at once, or in the daily message

Owner, 05.12.2026: too many alerts to read. So the checks are split in two (`scripts/stocks/alert-digest.mjs`):

- **At once**: everything that stops verdicts, prices, payments, backups or the site, or needs the owner's hand now: the
  site, the issuer lists, the readings, the recorder, the chain reader, the B20 reader and its rule changes, payments,
  backups, disks, anchors, restarts, the canary, the look-alike list, the token streams and the mirrors. A new check is
  told at once until its exact key is named in the digest (`DIGEST_STATES`, `DIGEST_EVENTS`).
- **In the daily message** at 06:00 UTC (09:00 in Istanbul), together with the heartbeat: a deepest pool apart
  (`lone-pool:`), sources disagreeing (`disagree:`), DexScreener failing (`dexscreener:`), slow recorder runs
  (`slow:`), publishing lag (`stale:`), a B20 pair that lost one RPC (`b20:base:pair`), Coinbase's list of dividends and splits not read
  (`corporate-actions:base`), format changes (`shape:`), the
  peg audit of the day before (`audit:`, under its own title) and the pool events ("pools changed"). The message
  says what is still open and since when, what came and went with its start and end, and only counts a condition that
  cleared within an hour (a flap). It is kept in `digest.json` beside the alert state (`STP_DIGEST_STATE` overrides);
  pool lines are written there before the pool cursor moves. The message, heartbeat included, stays under Telegram's
  limit: what does not fit is held back for the next one and counted, never dropped, and only a delivered message
  empties what it showed. The full digest is also written to the journal when the message goes. A digest file that
  cannot be read or written is itself an alert at once (`digest:state`). Keys still red from before the digest began
  are taken over from the alert state with the time they were last told.

An ongoing problem is sent once when it starts (`ALERT`), reminded every 6 hours while it lasts (`STILL (since ...)`), and sent once as `RESOLVED` when it clears (owner, 10.12: the same look-alike alert came every hour for nine hours). Its key names the problem, never its age, so "8 h old" and "9 h old" are one alert. Each message starts with the emoji of its level: 🔴 critical (a user-facing answer is wrong or missing), 🟡 medium (data aging or degraded, the answers still hold), 🟢 low (informational, and every `RESOLVED`). The levels are one table, `ALERT_LEVELS` in `scripts/lib/severity.mjs`, and `scripts/lib/severity.test.mjs` fails when a key has none. The daily message takes the emoji of the worst red check. The throttle and a resolution are recorded only once the message is delivered, under a lock on the state file shared by `stp-health` and `stp-alert@`, so a failed alert is tried again and no writer loses another's entry. The thresholds are `THRESHOLDS` and the constants beside
each check in `scripts/stocks/health-check.mjs`.

The four `stale:` checks compare the release `stp-health` runs from (`/opt/stp/current`) with what the world sees
(owner, 27.11: every merge was deployed, but nothing was published or released, and nothing said so; the GitHub release
was added 05.12). What to do for each is in [RELEASING.md](RELEASING.md). "More than 3
days" counts from the first run that saw the registry behind; that time is kept under `stale-since` in the alert state
file (`/var/lib/stp-alerts/state.json`) and dropped once the registry catches up. Within the 3 days the check is neither
an alert nor a clear, so a lost state file never sends RESOLVED for something still behind. A registry that does not
answer, or answers about another package or server, is not compared (GitHub's 404 for a repository with no release
is the exception: that is "none", which is behind): the run writes one `[stp-health]` line to the
journal saying so and keeps the first-seen time, and it is never an alert by itself. The registries are asked only in the
run itself; `npm test` injects its fetch and asks nobody.

The 8 hours for the token streams come from the host (12.11, 30 days of `observed_at`): ordinary quiet stretches last
up to 5.1 h, and the one real outage (1 to 2 Nov) lasted about 30 h on both chains. `STP_TOKEN_STREAM_MAX_AGE_H` in the
unit overrides it.

## The chains served for verify alone

BNB Chain and Solana are not in `/api/status`. While one of them is on, `stp-web` writes how it stands to
`/var/lib/stp-co-issuers/verify-only-health.json` at each refresh, and `stp-health` reads it
(`apps/verify-only-health.mjs`, `scripts/stocks/verify-only-alerts.mjs`). No route serves the file. With both switches off
there is no file, no check and no line.

| Key | Told when | Meanwhile a person sees |
|---|---|---|
| `verify-list:<chain>:<issuer>` 🔴 | the list is no longer fresh: an hour since its last good read, or never read 20 minutes after a start. One that is read and refused for what is gone from it is said to be refused, not unread | the chain's own list: a 503 on every address. The second issuer's: its tokens are not said to be listed, and the answer says so |
| `verify-shrunk:<chain>:<issuer>` 🔴 | for half an hour the list has been refused for naming less than half of the tokens held | nothing yet; from an hour after the last good read, the same as above, until a restart |
| `verify-held:<chain>:<issuer>` 🔴 | for an hour more than half of the issuer's listed tokens have been held, by the chain or with no end set | a 503 on each of them, with no verdict |
| `verify-waiting:<chain>:<issuer>` 🟢 | for an hour more than half of the issuer's have been in the window of a new listing. Expected after the switch; at another time the issuer's list was replaced | a 503 on each of them until the window ends |
| `verify-old:<chain>:<issuer>` 🟡 | for an hour the readings of more than half of the issuer's have been old: two hours on Solana, eighteen on BNB Chain | Solana: "listed" with every field of `chain_facts` null. BNB Chain: nothing |
| `verify-wallets:<chain>` 🟡 | for an hour the issuer's wallets have been unread for more than half a day, or since a start | nothing; a 503 on every listing after a day |
| `verify-split:<chain>` 🟡 | nodes have gone on disagreeing about a token for three hours, and no two said the same. Told again when a token joins that was not in it before, once for each; one that leaves is not told, and one RESOLVED ends it for all. A restart carries them on, and one carried on ends when two nodes have said the same of it since: with one node left alive it stays open. In the first day after the chain is switched on, or after a start with no word of the run before, the RESOLVED waits for the end of that day | the answer read before, which may be old |
| `verify-only:silent` 🟡 | the site answers and the file is older than 45 minutes, dated more than 5 minutes ahead of the clock, or cannot be read | nothing: these alerts are blind |

Each limit is longer than an ordinary slow night of free nodes; the reasons are at the top of
`scripts/stocks/verify-only-alerts.mjs`. A state that comes and goes is one state: it has ended when nothing of it was seen
for half an hour, and only then is it said to be over. One cause is one message: a list refused for shrinking is not told
as unread too, nor held tokens as ones with old readings. Each chain and issuer has its own message and its own RESOLVED,
also when one cause has stopped several of them: a key already open would hide the second. A hold whose cause changes while
it lasts keeps its key (the nodes answer again and the symbols now differ from the list, say): the new cause is first told
in the next reminder, up to 6 hours later. The table says what a person sees when nothing else is wrong; the message
itself says it of the state as it is then. The times are kept in the site's memory, so a restart begins them again and
tells nothing by itself. The red ones are repeated every 6 hours while they last, like every alert; the others once a
day. When a chain is switched off, its alerts stop without a RESOLVED.

## Set up (the owner)

1. In Telegram, talk to **@BotFather**: send `/newbot`, choose a name and a username. It answers with a token.
2. Send any message (`/start`) to your new bot, so it may write to you.
3. Find your chat id: open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser. The number at
   `"chat":{"id":…}` is it.
4. On the host, as root, write the file the units read, typing the token into the prompt (it is not shown and goes
   nowhere else): the steps in [A bot of its own](#a-bot-of-its-own), point 3.

## Install the units (on the owner's word)

The units on the host are copies; a deploy does not update them. Since the move to /var/lib/pos and the user pos, all
of them are installed together by [CUTOVER.md](CUTOVER.md) step 4; the lines below are the first install of 12.11.

```sh
cd /opt/stp/current
cp deployment/systemd/stp-alert@.service deployment/systemd/stp-health.timer deployment/systemd/stp-peg.service /etc/systemd/system/
sh deployment/web-user.sh apply   # stp-health, stp-impostors and stp-web go in only with the site's own user (deployment/WEB-USER.md)
systemctl daemon-reload
systemctl enable --now stp-health.timer
systemctl start stp-health.service && journalctl -u stp-health -n 5 --no-pager
```

Check the chain end to end: `systemctl start stp-alert@test.service` sends "test: it failed" to the chat.

### Upgrade recovery hooks

Deploy the release supporting `ok:<unit>` first and verify its health before installing the new unit copies.
Keep the installed copies in a root-only backup directory before replacing them, preserve host-only drop-ins,
and run `systemctl daemon-reload` after copying the changed files from `deployment/systemd/`.
Install the `OnSuccess=stp-alert@ok:%n.service` hooks only on one-shot jobs; web and Telegram recover through
the health check while active. No timer job needs to be started just to install its hook.

Before rolling back to a release without `ok:<unit>` support, restore those saved unit copies and run
`systemctl daemon-reload` first. Otherwise an old notifier would treat successful runs as failures of an
unknown unit named `ok:<unit>`. A failed deploy that has not switched the release must not install new hooks.

Unit failure/recovery transitions retain their last failure notification time through recovery. Within one
reminder window the first failure and recovery are sent; further transitions are recorded in the journal.
After the window a new failure is sent normally. Other alert keys keep their existing reminder behavior.

## A bot of its own

Until now the alerts may go through a bot that belongs to another project: if that bot's token is rotated there, POS
goes silent. POS's own bot needs no code change, only a new token in two places.

1. Create the bot with **@BotFather** (`/newbot`), send it `/start` from your own Telegram, and find your chat id
   (`https://api.telegram.org/bot<TOKEN>/getUpdates`, in your own browser).
2. Check that the units on the host already read `/etc/pos/alert.env` (installed by [CUTOVER.md](CUTOVER.md)):
   `grep EnvironmentFile /etc/systemd/system/stp-health.service` lists it after `/etc/stp/alert.env`; the later file
   wins. Before the cutover, write `/etc/stp/alert.env` instead in point 3.
3. On the host, as root:

   ```sh
   install -d -m 0755 /etc/pos
   umask 077
   read -rsp 'Bot token (not shown): ' T; echo
   read -rp  'Chat id: ' C
   printf '%s\n' "$T" > /etc/pos/alert-telegram-token
   printf 'STP_ALERT_TELEGRAM_CHAT=%s\n' "$C" > /etc/pos/alert.env
   unset T C
   chown root:root /etc/pos/alert-telegram-token /etc/pos/alert.env
   chmod 0600 /etc/pos/alert-telegram-token /etc/pos/alert.env
   # The token as a credential: a host-only drop-in, written only once the file is there and not empty.
   test -s /etc/pos/alert-telegram-token || { echo 'no token file: no drop-in'; exit 1; }
   for u in stp-health.service stp-alert@.service stp-invariants.service stp-paid-alert.service; do
     install -d -m 0755 /etc/systemd/system/$u.d
     printf '[Service]\nLoadCredential=alert-telegram-token:/etc/pos/alert-telegram-token\n' > /etc/systemd/system/$u.d/alert-token.conf
   done
   systemctl daemon-reload
   systemctl start stp-alert@test.service
   ```

   The last line sends "test: it failed" through the new bot. systemd reads both files as root: the token reaches the
   unit as a credential (`$CREDENTIALS_DIRECTORY/alert-telegram-token`), never as an environment variable, and the
   chat as one; the user `pos` cannot read either file itself. The `LoadCredential=` line is in the drop-in
   `alert-token.conf`, never in the units of this repository: a unit naming a credential file that is absent does
   not start, and an empty `SetCredential=` does not save it on the host's systemd 255 (checked 09.12). So a host
   without the file runs the units as they are and takes the token from `alert.env`. Once the test message arrived,
   delete `STP_ALERT_TELEGRAM_TOKEN` from `alert.env` if it is still there (security audit, 08.12).

   **The file and the drop-in go together.** Never remove `/etc/pos/alert-telegram-token` while the drop-in is there:
   the units that alert would stop starting, and the alerts with them. To go back, remove the drop-ins first
   (`rm /etc/systemd/system/stp-health.service.d/alert-token.conf /etc/systemd/system/stp-alert@.service.d/alert-token.conf /etc/systemd/system/stp-invariants.service.d/alert-token.conf /etc/systemd/system/stp-paid-alert.service.d/alert-token.conf`,
   `systemctl daemon-reload`), and put `STP_ALERT_TELEGRAM_TOKEN` back in `alert.env`.
4. The outside check (`.github/workflows/canary.yml`) holds no copy: the public repository has no Actions secret, and
   `stp-health` alerts on the canary's failed runs from the host. If the old secrets are still set, delete them:

   ```sh
   gh secret delete STP_ALERT_TELEGRAM_TOKEN --repo proofofstock/proof-of-stock
   gh secret delete STP_ALERT_TELEGRAM_CHAT --repo proofofstock/proof-of-stock
   ```

5. Once the test message arrived from the new bot, `/etc/stp/alert.env` may be deleted
   (`rm /etc/stp/alert.env`); the units ignore a missing one.

## B20 outbox (host step, once)

`deployment/systemd/stp-web.service` gives the site a state directory for the B20 outbox: `StateDirectory=stp-b20` and
`STP_B20_DIR=/var/lib/stp-b20`. After the release that carries it, as root: `systemctl daemon-reload && systemctl
restart stp-web`. systemd creates `/var/lib/stp-b20` owned by `pos`; nothing else is needed. Without it the site keeps
the outbox in memory, and a restart forgets changes not yet told (`base.b20.durable` in `/api/status` says which).

## Errors to Sentry (host step, once)

Owner, 16.12: stp-web sends its own errors to Sentry (`apps/error-report.mjs`): a request that failed with a 500, an
error it logs (a registry, a list or a file it could not read), and a crash. On only with `SENTRY_DSN`, in a root-only
file systemd reads before the sandbox hides `/etc/pos`; the DSN is never in this repository, in the unit's
`Environment=`, or printed. What an event holds and never holds is in that file's header: no buyer's address, query,
body, header, IP or RPC URL. At most 30 events a minute, one per error per five minutes; a send that fails is dropped,
never retried, and never touches the request.

As root, after the release that carries it (the unit gains `EnvironmentFile=-/etc/pos/sentry.env` and the state
directory `stp-errors`, for a crash's event until the next start sends it):

```sh
install -m 0600 -o root -g root /dev/null /etc/pos/sentry.env
${EDITOR:-vi} /etc/pos/sentry.env           # one line: SENTRY_DSN=https://<key>@<org>.ingest.de.sentry.io/<project>
sh /opt/stp/current/deployment/web-user.sh apply   # installs stp-web.service with its user and restarts it (deployment/WEB-USER.md)
journalctl -u stp-web -n 50 | grep '\[errors\]'   # want: "[errors] reporting errors to Sentry"; the DSN is never in it
```

Off again: empty or remove the file and restart. A DSN that is not `https://<key>@<host>.sentry.io/<project>` is off
too, never a POST elsewhere. The unit's address filter refuses only private ranges, so the ingest host needs no rule.

## The browser canary on the host (host step, once)

Owner, 16.12: "so that from now on I know when something does not work", within half an hour. GitHub runs the public
canary hours apart (its `canary:runs` alert waits 12 h), so the host runs the same browser checks itself:
`stp-canary.timer` every 30 minutes runs `scripts/stocks/host-canary.mjs`, which opens the live site in headless
Chrome as a visitor would (`scripts/canary-browser.mjs`: the Demo Agent with NVIDIA, the terminal, / and /impostors at
1280 and 390 px, the exam chip, /now), asks a failed check once more a minute later, and writes
`/var/lib/stp-canary/state.json`. `stp-health` reads that file on the same host and tells:

- `host-canary:failed`: a check failed twice, a minute apart. The alert names each check, its URL and the reason (a
  console error, a refused request such as `mainnet.base.org`, the agent's stop). The reason is text the page controls: it reaches
  Telegram as plain ASCII with no markup, capped, and a host that is not ours or a named service has its dots written
  `(.)`, so it is not a link (`alertText` in `scripts/stocks/health-check.mjs`).
- `host-canary:stale`: the file is older than 90 minutes, missing or unreadable. The timer stopped, or Chrome no longer
  starts.

So a page that stops working is told within about 45 minutes (the timer's half hour, a minute's retry, then the next
`stp-health` pass). No token, no secret: the unit asks the public site what any browser asks, as its own user `stp-canary`, which owns
nothing of ours.

It must run on the host `stp-health` runs on, which reads the file. As root, after the release that carries it:

```sh
command -v google-chrome google-chrome-stable chromium chromium-browser   # one path wanted; none: install Chrome first
# Google's deb, not the snap: a snap's Chromium does not start under the unit's sandbox.
#   install the google-chrome-stable package from Google's apt repository (https://www.google.com/linux/linux_signing_key.pub)
# Its own user (Chrome runs with --no-sandbox; this user owns nothing of ours). It must be able to read the release:
id stp-canary >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin stp-canary
sudo -u stp-canary test -r /opt/stp/current/scripts/stocks/host-canary.mjs && echo readable   # want: readable
install -m 0644 /opt/stp/current/deployment/systemd/stp-canary.service /opt/stp/current/deployment/systemd/stp-canary.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now stp-canary.timer
systemctl start stp-canary.service; journalctl -u stp-canary -n 20 --no-pager   # want: "host canary: N passed, 0 failed"
```

Until the timer has run once, `stp-health` says `host-canary:stale` ("no state file"): that is the reminder to install
it. Chrome at another path: `systemctl edit stp-canary.service` with `Environment=CHROME_BIN=/path/to/chrome`.

## A message for every paid pass (host step, once)

Owner, 15.12: every pass paid in USDC is one Telegram message, "💵💵💵 Payment received: 0.01 USDC, a 10-minute pass
(600 units a minute), our own settlement, ref <ref>", within about a minute. The ref is the one the reconcile record
uses (`node scripts/stocks/x402-ref.mjs <ref>` on the host finds the payment); the text never has the payer or the
transaction. Its own kind (`x402:paid:*`, 💵 in `scripts/lib/severity.mjs`), not an alarm.

How it travels: the payment module calls `onPaid` once for every pass it grants against USDC that reached payTo (our
settlement, the CDP facilitator's, a payment found on chain, a late settlement reconciled), never for one refused or not
known. stp-web appends it to `/var/lib/stp-paid/outbox.jsonl` (`StateDirectory=stp-paid`, `STP_X402_PAID_OUTBOX`); it
holds no bot token. `stp-paid-alert.timer` runs `scripts/stocks/paid-alert.mjs` every minute as `pos`, which sends what
it has not sent through the same bot and chat as stp-health and keeps the refs it sent in
`/var/lib/stp-alerts/paid-sent.json`, so a restart never says a payment twice. The payment ledger is out of its reach.
A ref is written to that record before its message goes, so a record that cannot be written (a full disk) sends
nothing and fails the run, never the same payment every minute; a process that dies between the write and Telegram
loses that one message, which the journal names. Telegram refusing five runs in a row (no token drop-in, a wrong chat)
fails the run too, so stp-alert@ says it. What was said, or is older than a week, is trimmed out of the outbox, which
is walled off from stp-tg-bot like the ledger.

After the release that carries it, as root:

```sh
cd /opt/stp/current
cp deployment/systemd/stp-paid-alert.timer /etc/systemd/system/
test -s /etc/pos/alert-telegram-token && { install -d -m 0755 /etc/systemd/system/stp-paid-alert.service.d; printf '[Service]\nLoadCredential=alert-telegram-token:/etc/pos/alert-telegram-token\n' > /etc/systemd/system/stp-paid-alert.service.d/alert-token.conf; }
sh deployment/web-user.sh apply   # stp-web, stp-tg-bot and stp-paid-alert go in only with the site's own user; restarts what ran
systemctl enable --now stp-paid-alert.timer
systemctl start stp-paid-alert.service && journalctl -u stp-paid-alert -n 3 --no-pager
```

The drop-in line is the one of [A bot of its own](#a-bot-of-its-own), point 3, for this unit: written only when the
token file is there. Keep any host-only drop-in of `stp-web.service` (the x402 one) when its unit file is copied. Until
the first payment the outbox does not exist and each run says nothing.

## The partner key of the live checks

`stp-health` (the probe) and `stp-invariants` send a partner key of their own as `X-POS-Key`, so their questions are
charged to its minute and never meet the free minute's refusal. The key lives in `/etc/pos/probe.env`, one line
`STP_PROBE_KEY=<key>`, root 0600, read by systemd through `EnvironmentFile=` and by nothing else: never `source` it,
never print it. To issue it, on the host, one command that puts the key straight into the file:

```sh
sudo sh -c 'umask 077; out=$(sudo -u stp-web node /opt/stp/current/scripts/stocks/partner-key.mjs issue --name "POS live checks" --units 600 --dir /var/lib/stp-partner-keys); k=$(printf "%s\n" "$out" | grep -E "^pos_pk_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$"); [ -n "$k" ] || { printf "%s\n" "$out" | grep -v "^pos_pk_"; exit 1; }; printf "STP_PROBE_KEY=%s\n" "$k" > /etc/pos/probe.env && chown root:root /etc/pos/probe.env && chmod 600 /etc/pos/probe.env && printf "%s\n" "$out" | head -1 && echo "written: /etc/pos/probe.env"'
```

It prints only the line `issued <id> for POS live checks: ...` (the id is what `partner-key.mjs revoke <id>` takes) and
never the key: the key goes from the command's output into the file, not onto the screen or into the shell's history.
When the issue fails, its own message is printed and the file is not touched. Without the file the probe still runs on the free minute (a run costs 30 units of 60) and the daily message
says so; the daily invariants run would be refused most of its answers and tell that instead.
