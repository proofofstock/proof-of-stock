# Releasing: nothing we publish goes stale

Every merge is deployed, so the site is always current. What lives **outside** this repository is not: a version
number, a GitHub release, the official MCP registry, the guard on npm, a skill in someone else's repository. Each of
those moves only when somebody moves it, and twice now (27.11, and again by 05.12) they fell behind silently and the
owner noticed before we did. This file is the protocol that stops that: what is published where, when it moves, who
moves it, and what tells us it is late.

The tools: `scripts/release.mjs` (one command for the files of a release), the `stale:` checks of `stp-health`
([ALERTS.md](ALERTS.md)), and `packages/proofofstock-guard/shipped.json` (the guard's shipped files, locked to its
version in CI). How each outside place is set up the first time is in [PUBLISHING.md](PUBLISHING.md).

## The register: everything published outside

| What | Where it lives | What moves it | When | What tells us it is late |
|---|---|---|---|---|
| The site, `/docs/`, the landing | proofofstock.com | `scripts/ship.sh` | every merge, on the owner's go | the canary, `stp-health` |
| The public repository | `proofofstock/proof-of-stock` | `scripts/export-public.sh` and a push ([PUBLISHING.md](PUBLISHING.md), "Opening the source") | in the same sitting as each deploy | the canary goes red when it pins something the export has not caught up with |
| The version: `package.json`, `server.json`, `CHANGELOG.md`, README's release table | this repository, then the site footer and MCP `serverInfo` | `node scripts/release.mjs` | every Monday | `stale:release`: entries in `[Unreleased]` or `changelog.d/` and no dated release for more than 7 days |
| The GitHub release | Releases of `proofofstock/proof-of-stock` | `gh release create` (step 4) | at the export of each release | `stale:github-release`: the latest release below `server.json` for more than 3 days |
| The official MCP registry, and the catalogs that read it (PulseMCP, Glama, GitHub's MCP list) | `registry.modelcontextprotocol.io`, `com.proofofstock/proof-of-stock` (until 08.12 `xyz.proofofstock/proof-of-stock`, now deprecated) | `scripts/mcp-registry-publish.sh`, by the owner on their machine (step 5) | each release | `stale:mcp-registry`: below `server.json` for more than 3 days |
| `@proofofstock/guard` | npm | `publish-guard.yml` stages it, the owner releases it on npmjs.com (step 6) | each release whose guard version is not on npm yet | CI refuses a change to a file npm ships under an old guard version (`shipped.json`); then `stale:npm-guard`: npm below the guard's `package.json` for more than 3 days |
| The Bankr skill | `BankrBot/skills`, made from `packages/bankr-skill/` | a PR to their repository | when `packages/bankr-skill/` changes | nothing automatic: checked at the first release of each month (step 7) |
| Smithery, Glama's listing, 402index.io, the x402 Bazaar | their own sites | nothing to bump: they read the live site or the registry | - | checked at the first release of each month (step 7) |

A new place we publish to gets a row here in the same PR that first publishes there. A row with "nothing automatic" is
a candidate for a `stale:` check of its own.

## The changelog: a fragment per PR, collected on Monday

A PR never edits `CHANGELOG.md`. It adds its entry as its own file, `changelog.d/<slug>.md`, in the same form an entry
in `[Unreleased]` had: a `### Added` / `### Changed` / `### Deprecated` / `### Removed` / `### Fixed` / `### Security`
heading and `- ` entries under it ([changelog.d/README.md](../changelog.d/README.md)). Since 09.12: when every PR wrote
into `[Unreleased]`, almost every PR conflicted with the one merged before it, and each conflict cost a merge of `main`
and another full test run. Two PRs never write the same fragment.

The release (step 1) collects `[Unreleased]` and every fragment into the version's section, by section in the order
above, `[Unreleased]`'s entries first and then each fragment's by file name, and deletes the fragments it collected.
`scripts/release.test.mjs` fails a PR whose fragment the release could not read, so a bad one is found in its own PR,
not on Monday.

**The public changelog is current after every deploy** (owner, 20.12), not only after Monday's release. The export
(`scripts/export-public.sh`) runs `node scripts/release.mjs --fold-unreleased` in the exported tree: every fragment is
merged into `[Unreleased]` by the same rules, and the fragments are left out of the public tree (`changelog.d/README.md`
stays), so no entry is published twice. The private repository keeps its fragments; Monday's release cuts the version
from them, and its section is exactly what the public `[Unreleased]` showed (`scripts/release.test.mjs` holds the two
equal). A fragment the release cannot read refuses the export too, by name. Nothing to do by hand.

## The rhythm

- **Every merge:** deploy on the owner's go, export the public repository in the same sitting. Unchanged.
- **Every Monday:** a release. If `[Unreleased]` and `changelog.d/` are both empty there is nothing to release and the
  week is skipped. The
  version follows the rules at the top of `CHANGELOG.md`: a new field, tool, route or page is a minor; fixes alone are
  a patch; a shape removed or renamed is a major.
- **A `stale:` alert** is a release that is late: do it that day, not the next Monday.

**The owner's go on a release PR covers steps 2 to 6**, the deploy, the export, the GitHub release, the registry and
staging the guard. The one step no agent takes is releasing the staged guard on npmjs.com: that click is the owner's,
by design ([PUBLISHING.md](PUBLISHING.md) §1).

## The steps of a release

1. **The PR.** On a branch from `main`:
   ```sh
   node scripts/release.mjs 0.11.0 --summary "what shipped, in one line"
   ```
   It moves `package.json`, `package-lock.json` and `server.json` to the version together, turns `[Unreleased]` and
   every fragment in `changelog.d/` into `## [0.11.0] - <today>` under a new empty `[Unreleased]`, deletes the
   fragments it collected, adds the summary as a row of README's release table, and
   prints the steps below with the version filled in. It refuses a version that is not above the current one, nothing to
   release (`[Unreleased]` and `changelog.d/` both empty), a fragment it cannot read, and a release that would leave the guard's shipped files changed under its old version (then add
   `--guard <x.y.z>`, which moves the guard's `package.json`, `VERSION` in `index.mjs` and `shipped.json` with it).
   `--dry-run` shows what it would change. It changes files only: commit them, the deleted fragments with them
   (`git add -A CHANGELOG.md changelog.d`), as "Release 0.11.0" and open the PR.
2. **Merge and deploy.** On the owner's go, once the merge gate passes (`scripts/merge-gate.mjs`, run by the merge
   script): `main` is already in the branch (else merge it in and both runs go again), the short private run on the head
   is green, and the public candidate of the same tree (`scripts/public-candidate.mjs`) is green. A security fix that is
   not live yet gets no candidate: label the PR `security` and run `gh workflow run ci.yml --ref <branch> -f full=true`;
   in doubt, the same. A change to what CI or the export run needs the full run too and the lead's acknowledgement
   (the gate lists the files and says how). A security fix merges first; other merges wait for it. Then merge,
   `git fetch`, then
   `STP_HOST=<host> sh scripts/ship.sh <sha>`. The site footer shows the new version.
   **Gate first, push second** (outside audit, 22.12): squash locally, `sh scripts/ship.sh <sha> --gate-only`, push to
   `main` only on `gate OK <sha>`, then `sh scripts/ship.sh <sha>`, which takes the gated tree if its archive hashes the
   same and the gate is under 24 h old. **A gate runs the commit's own deploy.sh, `npm ci` scripts and `npm test` as root
   on the production host**, before the commit is on main: "never switches" holds only for an audited commit, so gate
   only commits whose audit is done.
   **A deploy or a gate stops on unit drift** (23.12): before deploy.sh, ship.sh compares every file of the release's
   `deployment/systemd/` with `/etc/systemd/system` on the host and prints `unit drift: <unit> differs ...` or
   `unit drift: <unit> not installed ...` (or `installed but not reloaded`), then `STOPPED before deploy.sh`: nothing
   switched and no `gate OK`, so nothing is pushed. On `--rollback` the drift is a `WARNING` and the rollback goes on.
   ship.sh never installs a unit; clear it by hand, [below](#a-deploy-stopped-on-unit-drift). **A PR that changes a
   unit** has its unit installed by hand before its gate, [below](#a-pr-that-changes-a-unit).
   **A release that touches `deployment/nginx/` needs the install step too**, on the owner's word: the deploy does not
   copy it. Install the release's `proofofstock.xyz.conf` as its header says (`cp`, `nginx -t`, reload). Until then a
   route it adds answers nginx's 403, and stp-health says `nginx config behind the release` (18.12: /scan was refused
   this way for a day).
3. **Export** the deployed commit to `proofofstock/proof-of-stock`, as after every deploy (its CHANGELOG.md now has the
   version's section and an empty `[Unreleased]`). The export folder holds its
   own `.git`: copy it with `tar cf - --exclude=./.git .`, never over the clone's history.
4. **The GitHub release**, on the commit just exported:
   ```sh
   node scripts/release.mjs --notes 0.11.0 > notes.md
   gh release create v0.11.0 -R proofofstock/proof-of-stock --target main --title 0.11.0 --notes-file notes.md
   ```
   The notes are the changelog section, which is public already. Read them once before creating the release: no number
   that came out of a run belongs in a changelog entry, a release or anywhere else in git (the data rules keep them local).
5. **The MCP registry:** the owner runs `scripts/mcp-registry-publish.sh` on their own machine (the key never leaves it), then check that
   `registry.modelcontextprotocol.io/v0.1/servers/com.proofofstock%2Fproof-of-stock/versions/latest` names the version.
6. **The guard**, if npm's version (`npm view @proofofstock/guard version`) is below the guard's `package.json`:
   `gh workflow run publish-guard.yml -R proofofstock/proof-of-stock`. It stages the version; tell the owner, with the
   package page, that it waits for their release click.
7. **Listed tickers that are words.** `node scripts/stocks/ticker-words.mjs` prints every listed ticker of four
   characters or more that `COMMON_WORD_TICKERS` (`evm/core/stocks/impostor.mjs`) does not hold. Read it: a new listing
   that is an ordinary word, a name or a coin's ticker (SPOT, GRAB, LINK) goes into the list in the release PR, or a
   memecoin named that word would be published as a copy of the share.
8. **Fields that never say anything.** `node scripts/stocks/live-field-sweep.mjs` asks the live site, as a free client
   (at most 40 requests, 1.5 s apart, paced under the rate limit), for TSLAc, NVDAc and AAPLc on Base, TSLA and NVDA on
   Robinhood Chain, one Ondo token on Robinhood Chain and one Dinari token on Base (found by the sweep itself;
   `--ondo 0x…` or `--dinari 0x…` picks one), and prints per tool and chain the fields that are null on every
   answer, empty on every answer or the same on every token. Read it: such a field is a source not read there, or a
   fact to name as `not_reported` or `not_applicable` (`evm/core/stocks/sources.mjs`). The output stays on stdout and
   local; it goes into no PR, commit or release note.
9. **Outside copies.** If `packages/bankr-skill/` changed since the copy in `BankrBot/skills`, open the follow-up PR
   there. At the first release of each month, also look at the listings in the register that nothing checks.
10. **The agent tasks with a real model**, when the release changes a tool (its name, description, arguments, answer or
    `next`) or the server's instructions. `npm test` already runs `scripts/stocks/agent-task-check.mjs` with a scripted
    agent: each task in `TASKS` reachable in at most two calls with only what its sentence gives. A model reads differently,
    so once per such release, after the deploy, connect a client with a real model to `https://proofofstock.com/mcp` and
    give it each task's `say` sentence as it is ("buy $50 NVDA on Base", "is this TSLA token real?", "what changed for
    NVDA today?" and the rest). Note for each which tools it called and with what; a task that took more than two calls,
    asked the user for something the sentence gave, or reached a look-alike is a finding for the next PR. Also run
    `node scripts/stocks/agent-task-check.mjs --origin https://proofofstock.com` against the live server. The notes stay
    local, out of git, like every result.
11. **Done** when four places name the release: the site footer, the latest GitHub release, the MCP registry, and npm
   for the guard's version (or the owner has been told it is staged). Until then the release is not finished.

### A deploy stopped on unit drift

`scripts/units-drift.sh`, run by `scripts/ship.sh` before every deploy and gate, compares each file of the release's
`deployment/systemd/` byte for byte with the unit of the same name in `/etc/systemd/system`. It stops on a unit that
differs, on one that is not installed unless `deployment/systemd/NOT-INSTALLED.txt` names it with a reason (an
allowlisted unit that is installed and differs still stops it), and on one whose file matches but which systemd says
needs a reload (`systemctl show -p NeedDaemonReload --value <unit>` is `yes`: "installed but not reloaded"). A template
such as `pos-guard-beat@.service` is asked through the instances systemd has loaded (`pos-guard-beat@*.service`), since
systemd refuses its bare name; with none loaded it passes. An answer that is not yes or no (systemctl failing, or
printing something else) stops the deploy like drift, as `unit drift: could not tell whether systemd has reloaded
<unit>`, so `--rollback` goes on past it with its warning as for any drift. On 23.12 the installed `stp-web.service` had
fallen behind the release's and two Environment lines and a StateDirectory had not taken effect for a day: a deploy
ships code and never a unit, so a unit change in a PR is live only after this step.

**An unknown reload state that is a transient fault.** Check the unit by hand on the host
(`systemctl show -p NeedDaemonReload <unit>`, for a template one of its instances), then ship again with
`POS_UNITS_DRIFT_UNKNOWN=warn sh scripts/ship.sh <sha> ...`: the unknown answer becomes a `WARNING` naming the unit, and
the last line counts them. ship.sh passes only `warn` or nothing to the host and refuses any other value. It never turns
a "needs a reload" answer, a difference or a missing unit into a warning.

**Drop-ins are not compared.** A `/etc/systemd/system/<unit>.d/*.conf` on the host is outside the check and can
override any setting of a unit that matches the release byte for byte (`systemctl cat <unit>` shows them all). When a
PR brings into the unit what a drop-in set by hand, remove the drop-in once the unit is installed, then daemon-reload.

**On `--rollback`** a drift does not stop: a rollback is an emergency, and every commit older than the host's units
drifts. ship.sh prints the units and `WARNING: rolling back to <sha> with the unit drift above` and goes on. Afterwards
decide per unit: keep the newer unit (it still matches the code once you roll forward), or install the older one by
the steps below.

To clear it, on the host, for each unit named, from the gated or uploaded release tree (or `git show <sha>:deployment/systemd/<unit>`):

1. **Review the diff**: `diff -u /etc/systemd/system/<unit> <release>/deployment/systemd/<unit>`. A change you did not
   expect (a host-only edit, a drop-in's job done in the unit) is a finding: stop and ask, do not overwrite it.
2. **Install by hand, with a backup**: `cp -a /etc/systemd/system/<unit> /root/<unit>.before.$(date -u +%Y%m%dT%H%M%SZ)`,
   then `install -m 0644 -o root -g root <release>/deployment/systemd/<unit> /etc/systemd/system/<unit>`. A unit not
   installed before needs no backup; a new timer also needs `systemctl enable --now <unit>.timer` once it should run.
3. `systemctl daemon-reload`.
4. **Restart if needed**: a service whose running process should take the new unit (`systemctl restart <unit>`); a
   oneshot run by a timer takes it at its next run.
5. **Ship again**: `sh scripts/ship.sh <sha> --gate-only` (or the deploy), which prints `units OK` before deploy.sh.

#### A PR that changes a unit

The gate runs before the merge, on the squash of main and the PR, and stops on its own unit change. So the order is:

1. Install the PR's unit on the host by hand first, from the PR's tree (`git show <squash sha>:deployment/systemd/<unit>`),
   with the steps above: review the diff, back up, install, `systemctl daemon-reload`, restart if needed. The running
   release then runs under the new unit for a while; a unit change that the running code cannot live with is split
   into two PRs (code first, unit second).
2. Gate (`sh scripts/ship.sh <sha> --gate-only`, now `units OK`), push to main on `gate OK <sha>`, deploy.

This applies to the PR that added the check itself: it changes `stp-web.service` (`MemoryMax=512M`), so that unit is
installed by hand before its gate, and the memory drop-in set on the host that day is removed after it.

A unit that should not run on this host at all goes into `NOT-INSTALLED.txt` in a PR, with its reason, never onto the
host as a copy that would then have to be kept in step.

## The /desk collector

`stp-desk.service` and `stp-desk.timer` ship with every release and are listed in `NOT-INSTALLED.txt` until the
operator installs them: copy both to `/etc/systemd/system/`, `systemctl daemon-reload`, `systemctl enable --now
stp-desk.timer`, and remove their two lines from the list in the next change. Until the first run, /desk says it has no
data. It asks GeckoTerminal's keyless API from the same address as the peg recorder, so check both units' journals for
refusals after installing. A run has a slot, ending before
`stp-impostors` starts: started by hand later in the hour it asks nothing and says so; that counts as a failed run,
which ends badly only when the command's alert rule says (scripts/stocks/desk-collect.mjs).

## A restart drops nothing

Every deploy restarts `stp-web` (`scripts/deploy.sh`), several times a day. Nothing a caller sent is lost in it:

- **The port is systemd's** (`deployment/systemd/stp-web.socket`, installed once by `deployment/CUTOVER.md` "Restarts
  without a gap"). A connection that arrives while no process serves it waits in the socket's queue and is answered by
  the next process.
- **The old process stops well** (`apps/graceful-stop.mjs`): it stops accepting at once, finishes every request it took
  (each answered with `Connection: close`), and exits. A request still running after `STP_DRAIN_MS` (10 s unset) is cut,
  so one hung request cannot hold the restart, and the queue behind it, past nginx's 25 s; a request that carries an
  x402 payment may run on to 140 s, under the unit's `TimeoutStopSec=150`, so a settlement is never cut halfway.
  The stop waits on the payment step itself, not on its connection: from the moment the payment header is accepted
  (before the route reads its body) to after the purchase and what is recorded with it. A client that leaves meanwhile
  (nginx's 25 s) does not let the process exit under it, and a payment that would start once the stop is over is
  refused with a 503, nothing taken (`apps/graceful-stop-settle.test.mjs`).
- **Nothing is sent twice**: nginx never retries a POST (no `non_idempotent`, one app address, no upstream group;
  `deployment/nginx/nginx-conf.test.mjs`), so a payment is settled by the process that took it or not at all.
- **Proof**: `apps/graceful-restart.test.mjs` fires steady GETs and in-flight GETs, POSTs and a payment through a
  restart (a process that never accepts holding the socket, as systemd does) and counts drops: none. Its control, a
  process that exits at once, drops what it had in flight.

No host step, once the socket is installed. To check it is, on the host:

```sh
systemctl is-active stp-web.socket                                   # active
journalctl -u stp-web -n 50 --no-pager | grep 'socket from systemd'  # the server took the socket
```

If the socket is not active there, every restart refuses connections for the seconds the new process reads the
registries (nginx answers 502): install it by `deployment/CUTOVER.md` "Restarts without a gap".

## When an alert fires

| Alert or failure | What it means | What to do |
|---|---|---|
| `stale:release` | changes have waited in `[Unreleased]` or `changelog.d/` for more than a week | cut the release today: step 1 onward |
| `stale:github-release` | the release is deployed but has no GitHub release (or none at all) | step 4 |
| `stale:mcp-registry` | the registry still lists an older version | step 5; if the script fails at login, the key is in [PUBLISHING.md](PUBLISHING.md) §2 |
| `stale:npm-guard` | the guard's version is not on npm | step 6; if it is already staged, it waits on the owner's click: remind them with the link |
| CI fails in `scripts/release.test.mjs` on `shipped.json` | a PR changed a file npm ships for the guard (`package.json`, or one listed in its `files`) under the old guard version | in the same PR: an entry in `changelog.d/` with a line `- **Known limits, guard <x.y.z>:** …` ("none new" is fine; the bump is refused without it), then `node scripts/release.mjs --guard-bump <x.y.z>`. The guard then goes to npm at the next release, and `stale:npm-guard` holds us to it |

Why a README edit in the guard needs a new version: npm ships the README, and a published version never changes. A
change that waits behind the old number is a change no registry check can see, which is exactly how the guard on npm
fell behind before.
