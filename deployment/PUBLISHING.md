# Publishing: npm package and MCP catalogs

Each step needs the owner's own login. No credential for npm, GitHub or Smithery lives in this repository or on a host.

## 1. `@proofofstock/guard` on npm

Published, and from the next version on it is published **from CI, with provenance**, not from anyone's laptop.

**Why.** A package sitting inside somebody else's agent is a link in their supply chain: a stolen npm account would
be enough to put code there, and nothing we do on our own host would stop it. A publish from the workflow attaches
npm provenance, so the registry records and displays which public repository and which commit the tarball was built
from, signed by GitHub's OIDC token. "What you install is what the repository says" stops being our promise and
becomes a link on the package page.

**There is no publishing token.** npm's trusted publishing is used instead: the package names this repository and
this workflow file as the only thing allowed to publish it, and the job proves who it is with a short-lived OIDC
token GitHub mints for that run. Nothing long-lived exists to steal, rotate or leak.

**Set up once (the owner):** npmjs.com, Packages, `@proofofstock/guard`, Settings, **Trusted publishing**, GitHub
Actions:

| Field | Value |
|---|---|
| Organization or user | `proofofstock` |
| Repository | `proof-of-stock` |
| Workflow filename | `publish-guard.yml` |
| Environment name | leave empty |
| Allowed actions | leave BOTH unchecked: `npm stage publish` is always allowed, and that is all this workflow may do |

Two things to know. The first publish through it must happen **within two days** of saving, or the configuration
expires and has to be made again. And `repository.url` in the package's `package.json` must match that repository
exactly, which it does.

Afterwards, in Settings, Publishing access, choose **"Require two-factor authentication and disallow tokens"**: then
no token can publish this package at all, by anybody, and the workflow is the only way in.

**Each release:**

1. Bump `version` in `packages/proofofstock-guard/package.json`, merge it, and export the public repository as usual.
2. In the public repository: Actions, **Publish guard to npm**, Run workflow.
3. The workflow runs the package's tests, refuses a version that is already in the registry, and **stages** it.
4. On npmjs.com, the package page shows the staged version: look at it and release it. That click is the only way a
   version reaches anybody's install, so a compromised repository or workflow still cannot do it alone.
5. Check the package page afterwards: it should show the commit the tarball was built from.

Publishing by hand still works and needs the owner's own login (`npm login`, then `npm publish --access public` in
the package directory), but it produces a version without provenance, so it is for an emergency only. `npm pack
--dry-run` shows exactly which files go out.

## 2. The official MCP registry

`server.json` at the repository root describes the remote server (`https://proofofstock.com/mcp`). Its `version` must match `package.json`, and a test checks this.

The name is on our own domain, `com.proofofstock/proof-of-stock` (reverse DNS of proofofstock.com, the registry's form), so a reader sees the listing comes from the domain the server runs on. Until 08.12 it was `xyz.proofofstock/proof-of-stock` (owner, 12.11); the owner moved it to `.com` on 08.12. The old name is kept and marked deprecated with a pointer to the new one (`scripts/mcp-registry-publish.sh --deprecate-xyz`, once); proofofstock.xyz is ours for good and keeps serving the proof. The registry proves the name over HTTP:

- `deployment/mcp-registry-auth` holds one line, `v=MCPv1; k=ed25519; p=<public key>`. The site serves it at `https://proofofstock.com/.well-known/mcp-registry-auth` and the same on `proofofstock.xyz` (an exact nginx location, like security.txt).
- The private half lives only on the owner's own machine, in `~/.config/proofofstock/mcp-registry-key` (mode 600). It is in no file here, no host, no environment file and no repository secret: the public repository holds no Actions secret at all, and a test holds every workflow to that (outside audit, 08.12).
- `scripts/mcp-registry-publish.sh` (run by hand, by the owner, on Linux or WSL) checks that `server.json` and `package.json` agree, downloads `mcp-publisher` pinned by the SHA-256 of its release archive, reads the key file with `cat` for the one `login http --domain proofofstock.com` call, and publishes. With `--deprecate-xyz` it proves `proofofstock.xyz` instead and marks every version of `xyz.proofofstock/proof-of-stock` deprecated, with a message naming the new name (the registry has no field for a successor; a deprecated entry stays listed, with a warning). That is run once, after the first publish under `com`.
- The old `MCP_REGISTRY_KEY` Actions secret, if it is still set: `gh secret delete MCP_REGISTRY_KEY -R proofofstock/proof-of-stock`.

To make or replace the key (the owner, in Git Bash or WSL, OpenSSL 3), then commit the printed line to `deployment/mcp-registry-auth` and deploy:

```bash
openssl genpkey -algorithm Ed25519 -out pos-mcp-key.pem && openssl pkey -in pos-mcp-key.pem -noout -text | grep -A3 'priv:' | tail -n +2 | tr -d ' :\n' > ~/.config/proofofstock/mcp-registry-key && chmod 600 ~/.config/proofofstock/mcp-registry-key && echo "v=MCPv1; k=ed25519; p=$(openssl pkey -in pos-mcp-key.pem -pubout -outform DER | tail -c 32 | base64)" && rm pos-mcp-key.pem
```

Several catalogs (PulseMCP, GitHub's MCP list and others) read from the official registry.

## 3. Smithery

smithery.ai → Add server → "URL / remote" → `https://proofofstock.com/mcp`. It needs no key and no configuration.

## 4. Glama: claiming the connector

Glama lists the server by itself, taken from the official registry, so there is nothing to submit. To manage that
listing (its description, its thumbnail, its health checks and its analytics) the connector has to be claimed, and
the method that needs nothing of DNS or GitHub is a file we serve: `GET /mcp/.well-known/glama.json`.

**The claim belongs to the host, never to this repository.** The repository is exported to a public one, and an
ownership claim has no business being published. The site reads it from the environment, so it lives in one file on
the host, like the alert token and the statistics ignore list. Without it the path answers 404 and nothing breaks.

On the host, as root. The claim comes from the Claim ownership dialog on the connector's page:

```sh
umask 077
install -d -m 0755 /etc/pos
read -rp 'Glama claim (glama_claim_...): ' C
printf 'STP_GLAMA_CLAIM=%s\n' "$C" > /etc/pos/web.env
unset C
chown root:root /etc/pos/web.env; chmod 0600 /etc/pos/web.env
sed 's/=.*/=.../' /etc/pos/web.env; stat -c '%U:%G %a %n' /etc/pos/web.env
systemctl restart stp-web
curl -fsS https://proofofstock.com/mcp/.well-known/glama.json; echo
```

The unit reads `/etc/pos/web.env` through `EnvironmentFile=-`, so an absent file is the normal state. The vhost needs
the matching location (`deployment/nginx/proofofstock.xyz.conf`), one of the dot-paths it serves;
without it nginx answers 404 before the app is reached. `ship.sh` installs neither units nor nginx config, so both
have to be copied by hand after a release that changes them.

### 402index.io domain claim

[402index.io](https://402index.io/verify) verifies that the domain is ours by reading the SHA-256 hash of a token it
issues at `https://proofofstock.xyz/.well-known/402index-verify.txt`. The token is the credential for editing the
listing: it stays with the owner (a password manager), never on the host and never in git. Only its hash goes on the
host, in the same `/etc/pos/web.env`, as `STP_402INDEX_HASH`; the app serves it as plain text and answers 404 without
it. The vhost has the matching exact location, a fourth dot-path.

1. `POST https://402index.io/api/v1/claim` with `{"domain": "proofofstock.xyz"}`: the answer holds `verification_token`
   and `verification_hash`. Keep the token; the claim expires after 72 hours if not verified.
2. On the host, append `STP_402INDEX_HASH=<verification_hash>` to `/etc/pos/web.env` (as above: root, 0600), copy the
   vhost, `nginx -t && systemctl reload nginx`, `systemctl restart stp-web`, and check the path answers the hash.
3. `POST https://402index.io/api/v1/claim/verify` with `{"domain": "proofofstock.xyz"}`: the answer says `verified`.

## Opening the source

This repository stays private. The public one, `proofofstock/proof-of-stock`, is a copy built by
`scripts/export-public.sh`: the tree at a commit, internal notes replaced by a stub, as one commit with no history,
refused if it names anything on `scripts/public-deny.txt`. CI dry-runs that export on every push.

The site's GitHub links (a footer chip, the docs top bar and the docs footer) point at `repository.url` in
`package.json` and stay hidden while `stp.source_public` is false, so no visitor follows one to a 404. To open:

1. Export the commit that runs in production and add it on top of the public repository's `main` (no force-push: each
   release is one new commit there, the tree exactly as exported):
   ```bash
   scripts/export-public.sh /tmp/pos-public <sha>
   cd /tmp/pos-public
   git remote add origin https://github.com/proofofstock/proof-of-stock && git fetch -q origin main
   git reset --soft FETCH_HEAD                                 # same tree, parent = the public main
   git -c user.name='Proof of Stock' -c user.email=hello@proofofstock.com commit -q -C HEAD@{1}
   git log -1 --format='%an <%ae> / %cn <%ce>'                  # both must be Proof of Stock <hello@…>, never a person
   git push origin HEAD:main
   ```
   Every commit of the public history becomes visible, so an old one must pass today's deny list too (checked 11.11).
2. Make `proofofstock/proof-of-stock` public (Settings → Danger zone → Change visibility).
3. Set `"stp": { "source_public": true }` in `package.json`, merge and deploy. The links appear with that release.
4. Run the MCP registry workflow (section 2).

## After a deploy that changes what the canary pins

The outside check lives in the PUBLIC repository and pins facts about the live site: how many MCP tools there are, a
known listed address, a known look-alike (`scripts/canary.mjs`, `KNOWN`). The host is deployed from the private
repository, so between a deploy and the next public export those two disagree, and the check alerts about a
difference that is only our own lag. That happened on 14.11: the seventh tool went live in the morning and the public
copy followed in the evening, so the outside check was red for hours and every alert it sent was false.

**So: a deploy that changes anything in `KNOWN` is followed by the public export in the same sitting**, not next
week. A false alert costs more than a late export: it is the thing that teaches everybody to ignore the alarm.

## The comparison page: turning it on

`/compare/<TICKER>` (one stock's tokens from two issuers side by side) is off unless the web process has
`STP_COMPARE_PAGE=1` in its environment, exactly that value. Off, the address is an ordinary 404 and the page's modules
are not loaded.

1. On the host, `node --version` must be 22.18 or newer: the modules are TypeScript, which Node runs without a build
   from there on. On an older one the page stays off and the log says `[compare] ... stays off`; the site runs as before.
2. Append `STP_COMPARE_PAGE=1` to `/etc/pos/web.env` and restart `stp-web`.
3. Open `/compare/<TICKER>` for a stock with a pool on both chains. The page is `noindex` and no page links to it.
4. The page has no line in the changelog while it is off: the changelog is served in `/llms-full.txt` and in the docs, so
   the line would name an address that is a 404. Add it in the release that shows the page.

To turn it off, remove the line and restart. Before turning it on for good, read the issuers' documents again: the terms
in `apps/stocks-compare-terms.ts` carry the day they were read, and the documents change. `apps/compare-page.test.mjs` pins them word for word, so a changed
term is changed in both.

## The new terminal: turning it on

The new terminal, at its preview address `/terminal-next`, is off unless the web process has `STP_TERMINAL_NEXT=1` in its environment, exactly that value. Off, its
addresses are ordinary 404s and its modules are not loaded. They are TypeScript, so the host needs Node 22.18 or newer, as
the comparison page does; on an older one it stays off and the log says `[terminal] ... stays off`.

Its amount field asks `GET /api/terminal_check`: the default check_before_buy for a contract address and an amount, 12 a
minute for one address and 24 for the whole site, counted apart from the free units (`apps/stocks-terminal-check.ts`). To
turn it on, append the line to `/etc/pos/web.env` and restart `stp-web`; to turn it off, remove it and restart. The page is `noindex`
and nothing links to it; like the comparison page, it has no line in the changelog while it is off.

## Each release

The protocol, every Monday, is [RELEASING.md](RELEASING.md): `node scripts/release.mjs <x.y.z> --summary "..."` moves `package.json`, `package-lock.json`, `server.json`, the changelog and README's table together, then the deploy, the export, the GitHub release, this registry publish (`scripts/mcp-registry-publish.sh`, by hand) and the guard. The guard takes a new version whenever a file npm ships changes (`packages/proofofstock-guard/shipped.json`, held in CI).

## Paid passes (x402): turning them on

**Off by default.** Without the two host facts below every refusal stays the plain 429 and no 402 is ever served,
which is the free service exactly as it was.

**The module is a host file.** `evm/core/stocks/x402.mjs` and its test are **gitignored** (owner, 15.11): the money
path does not belong in a repository that is exported to a public one. So it is in neither repository, and therefore
in no release built from `git archive`.

A repository of its own, private, for the money path alone was weighed and declined (owner, 16.11). The module is not
self-contained (it imports `evm-tx.mjs` from this tree and its test runs inside this checkout), so a second repository
buys a history we already have three copies of, at the price of one more place the money path lives. Revisit it when
somebody outside this pair touches that code, or when its tests have to run in CI rather than in the host's own gate.

That has one consequence worth more than the rest of this section. **A release only has it because the deploy puts
it there.** The deploy copies everything under `/opt/stp/host/` into the new release before the gate runs, so:

```sh
install -D -m 644 x402.mjs      /opt/stp/host/evm/core/stocks/x402.mjs
install -D -m 644 x402.test.mjs /opt/stp/host/evm/core/stocks/x402.test.mjs
sh /opt/stp/current/scripts/deploy.sh --status        # says which host files the running release has
```

**Which copy is pinned.** `deployment/host-files.sha256` names the sha256 the module must have for a release built
from that commit. A copy in `/opt/stp/host` that differs refuses the deploy before anything is switched, and
`--status` says `DIFFERS FROM ITS PIN` if a running release carries another copy (outside audit, 06.12: the copy in
the operator's checkout was older than production). Before installing, compare `sha256sum x402.mjs` with the pin; a
change to the module pins its new sha256 in the same reviewed change that needs it, and that copy is installed on
the host before the release is shipped. A pinned module not installed at all is not refused (a host rebuilt from
nothing still serves the free API), and both the deploy log and `--status` say `PINNED BUT NOT INSTALLED`.
Every file in `/opt/stp/host` needs a pin, the module's tests included: a host file with no pin refuses the deploy,
because it would land over whatever the release has at that path (outside review, 08.12). The pin guards against a
mistake on the host, an old copy or a stray file; it is no defence against a host in someone else's hands, who can
rewrite the release and the script as well.

A rollback to a release that pins the older module is refused while the newer one is in `/opt/stp/host`: install
the older copy first. It is in the previous release's tree (`releases/<sha>/evm/core/stocks/x402.mjs`), which
`deploy.sh` keeps among the last few; check its `sha256sum` against that release's own `deployment/host-files.sha256`.
A release from before 08.12 pins no `x402.test.mjs`: a rollback to one is refused while that file is in
`/opt/stp/host`, so move it out of the host directory first (it is not needed to run).
Before rolling the module itself back past 08.12, copy the ledger aside
(`cp -p /var/lib/stp-x402/ledger.json /var/lib/stp-x402/ledger.json.before-rollback`): a module from before 08.12 reads
the ledger but writes no reconcile record (`owed`), so its first write drops every payment waiting there. Reconcile
those from the copy by hand.
The currently pinned module writes and accepts `pos-x402-ledger/1`. Credited Transfers and a settle asked of the
facilitator with no answer yet are fields within that format. Each write rebuilds the ledger from the module's known
maps; unknown fields are not preserved. Before changing modules, verify the format supported by both copies and keep
a protected ledger backup. An unsupported format is set aside as `ledger.json.unreadable-<time>` and reported as
unreadable, rather than migrated automatically. Never replace live payment state with an older backup as a routine
code rollback: it may remove passes or forget payments accepted since that backup.

Put them there, not into a release: a release is replaced by the next deploy. On 15.11 the module was copied into the
release tree by hand, and the first deploy after that built a tree without it. Nothing complained, because a host
without the module is a working free service. `--status` now names every host file and says MISSING when a release
does not carry one, and the site logs a line at startup if the host names a payee or a key file and the module is
not there.

`/opt/stp/host` holds no secrets (the settlement key stays in `/etc/pos/`), but it is the only copy of the money path
on the machine: it belongs in the host's config backup.

To turn the passes on, give the web unit both facts (in `/etc/pos/web.env` or the unit's environment):

1. `STP_X402_PAY_TO` : the Base address that receives the payments. A fresh wallet made for this; it is public and it
   appears in every 402 the site serves.
2. The settlement key: a file with 32 bytes of hex, never in the repository, never an env value. This is the same
   pattern as the anchor mirror's key (`loadKey` there), and it is made the same way, on the host, printing only the
   address:

   ```sh
   sudo node /opt/stp/current/scripts/ops/anchor-keygen.mjs --file=/etc/pos/x402.key    # root:root 0600
   ```

   `stp-web` cannot read `/etc/pos` (`InaccessiblePaths=`), so `STP_X402_KEY_FILE` pointing there does not work
   for it. The key reaches it through `LoadCredential`, which systemd reads as root before the sandbox exists; the
   module then finds it at `$CREDENTIALS_DIRECTORY/x402-key`. That line is a **host-only drop-in**, not part of
   `deployment/systemd/stp-web.service`, because a unit naming a credential file that is absent does not start, and a
   host without passes must still serve:

   ```ini
   # /etc/systemd/system/stp-web.service.d/x402.conf
   [Service]
   LoadCredential=x402-key:/etc/pos/x402.key
   # The ledgers of passes and payments, kept across restarts (24.11). Client addresses are stored as salted hashes.
   StateDirectory=stp-x402
   StateDirectoryMode=0700
   ReadWritePaths=/var/lib/stp-x402
   Environment=STP_X402_STATE=/var/lib/stp-x402/ledger.json
   ```

   The other units run as the same `pos` user, so they are told the ledger does not exist for them
   (`InaccessiblePaths=-/var/lib/stp-x402` in `stp-tg-bot.service`). Without `STP_X402_STATE` the module keeps its
   ledgers in memory, as before 24.11, and every restart ends every live pass.

   Like the anchor key, it is deliberately in no backup: it holds only gas, and a lost one is replaced by making a new
   one and funding it. The drop-in and `/etc/pos/web.env` are host config, and belong in the host's config backup.

   What the key signs: one transaction per purchase, calling USDC's `transferWithAuthorization` with the buyer's own
   signature. That signature fixes the payee, the amount and the nonce, and the server sends it only after checking
   the payee and amount are the ones its own 402 named, so the key cannot redirect or enlarge a payment. The USDC goes
   to `STP_X402_PAY_TO`, a wallet this key does not control.

The settlement wallet needs gas on Base: about 0.001 ETH covers thousands of settlements at the fee cap in the module.
A dry wallet refuses politely (the buyer is told the payment was not taken) and the journal says
`the settlement wallet is out of gas`. The node it settles through is `STP_RPC_BASE`, the same env the anchor mirror
reads; the default is `mainnet.base.org`.

Before the module writes off a payment whose authorization expired unused, it asks a second node, run by another
operator, at a later block: one balanced endpoint could give both answers. That node is `STP_X402_CONFIRM_RPC_BASE`
(set it in `/etc/pos/web.env` beside `STP_RPC_BASE`); unset, it is `base-rpc.publicnode.com`, the third node the B20
reader uses. It must be a public `https` node other than `STP_RPC_BASE`. When it is not (`off`, a url that is not
public `https`, or the settlement node itself), no payment is written off as expired unused: each stays on the
reconcile record, `/api/status/payments` says `confirm_degraded: true`, and stp-health alerts (`x402:confirm`).

Every payment on the reconcile record is named by its ref on `/api/status/payments` and in the stp-health alert: an
HMAC of its payer and nonce under the ledger's salt. Never its transaction: a settlement's calldata names the payer.
On the host, `node scripts/stocks/x402-ref.mjs <ref>` reads the ledger (`STP_X402_STATE`) and prints that payment's
payer, nonce and transaction, which a refund by hand needs, and whether to refund now or check first (the reasons
whose alert says "Do not refund yet"). Run it as `stp-web`, the site's own user (`sudo -u stp-web node scripts/stocks/x402-ref.mjs <ref>`, deployment/WEB-USER.md), or as root.
A record is never dropped by age: it stays until the pass is granted, the chain shows nothing was taken, or a person
marks it resolved after the refund with `node scripts/stocks/x402-ref.mjs --resolved <ref>`, which appends the ref to
`<ledger>.resolved` once (a re-run adds nothing). Run as root, it hands that file to the ledger's owner and group, so
the module (user `pos`) can read it. The module takes the entry off the record at its next request and keeps its ref
as closed in the ledger for good: a replay of the same payment header is never settled or granted again. The one
answer it still gets is the pass it already bought, to the same client while that pass lasts (a payment granted, then
cleared from the record by hand): closing a ref ends no pass that was paid for, and gives none.

The record is bounded, since nothing leaves it by age. A payer with 3 payments on it, or a payer with one there behind
a client key with 3, buys nothing more until a person resolves them; the chain is asked first, so a payment the payer
settled to us themselves still gets its pass, and "not taken" is said only when the chain shows the authorization
unused. A payment the chain shows used is looked up a week back: used by a transfer that did not pay us, it is not
ours, final, with no entry and no alert; cancelled, "not taken". Only what the chain cannot settle goes on the record,
and of those (`preempted_not_found`, `preempted_lookup_failed`, the kinds an outsider could make for the price of a
transaction) a payer gets one entry per 10 minutes and 3 at most, and the record 500 in all (`to_reconcile_full`,
alert `x402:reconcile-full`). Past that they are named in the journal by ref and not recorded; sales go on, and no
entry is ever dropped to make room. The same payment again is one entry. Past the first five entries, stp-health
sends one alert with the rest counted by reason. `x402-ref.mjs` refuses a `<ledger>.resolved` or ledger that is a
link or anything but a regular file, and says "do not refund yet" for every reason it does not name as refundable, as the stp-health alert does for a
reason it has no words for.

**Every paid pass is one Telegram message to the owner** (15.12): the module's `onPaid` hook, stp-web's outbox
(`STP_X402_PAID_OUTBOX`, set in `stp-web.service`) and `stp-paid-alert.timer`; the ref, the amount and the time only, never
the payer or the transaction. Install: [ALERTS.md](./ALERTS.md#a-message-for-every-paid-pass-host-step-once).

**The alarms reach Telegram through stp-health** (since 20.11; before that they were journal lines nobody read). The
site keeps what is needed in `/api/status/payments`, and stp-health turns it into alerts every 15 minutes:

- `x402:paused`: settlements from several different payers failed after broadcast for a reason the payer cannot
  cause (a send that never lands, a receipt that is not the payment). Selling resumes by itself after 30 minutes, and a
  day's settlements may not cost more than 0.0003 ETH of gas in any case (`DAILY_GAS_WEI` in the module).
  **A revert never pauses selling** (owner decision 12.12, replacing the rule of 24.11, after the outside review of
  12.12): a payer can make our transaction revert at will, so ten cheap wallets could switch off every sale again and
  again. A revert blocks only its own payer for 30 minutes; the day's gas budget caps what reverts cost. Two risks
  remain, accepted with the decision:
  - an attacker with many wallets can spend the day's gas budget on reverts; our own wallet then settles nothing until
    the next day (v2 payments through Coinbase's facilitator go on, since they cost us no gas);
  - the authorization is not checked again right before the broadcast, so a payer can still cancel it between our
    check and the block and make us pay that revert's gas.
- `x402:late:<tx>`: a broadcast had no receipt for 10 minutes. Look the hash up on BaseScan and refund by hand if the
  USDC moved and no pass was given. Sent once; it is a task, never "resolved".
- `x402:gas`: the settlement wallet holds less than a day of gas (0.0003 ETH), or its balance could not be read.

Every settlement writes `[x402] settled <tx> payer <address>` to the journal: that line is the refund record.

The price, the pass length, the cooldown and the queue cap live in `evm/core/stocks/x402.mjs`, not in env: changing
them is a code change and a release, so that the price a buyer was shown in a 402 and the price settled can never
disagree. After enabling, watch the journal for `[x402] settled <tx> payer <address>` on the first live purchase, and run the how-to's
own two-step curl against the live site.

### x402 v2 payments through Coinbase's facilitator (CDP)

Since 22.11 an x402 v2 payment (`PAYMENT-SIGNATURE`) is settled by Coinbase's x402 facilitator, not by the settlement
wallet: the module still verifies the payment itself first (payee, amount, window, signature, replay), then asks CDP to
verify and settle it. Catalogues such as x402scan and the Bazaar count settlements they see through a facilitator they
know, and the gas is Coinbase's. v1 payments (`X-PAYMENT`) keep the settlement wallet above, which therefore stays.

The facilitator needs a CDP **secret API key** (portal.cdp.coinbase.com, API Keys, Secret API Keys, Ed25519), made by
the owner and kept in their password manager. Its **IP allowlist** names this server's outbound addresses: **on a move
to another server, add the new addresses to the key's allowlist before traffic moves**, or v2 payments are refused
(the module then answers that the payment was not taken; nothing moves). On the host the key lives in
`/etc/pos/x402-cdp.env` (`CDP_API_KEY_ID=` and `CDP_API_KEY_SECRET=`, root:root 0600), typed in by the owner with
`read -rs` so it never passes through a chat or a log. It reaches the unit like the settlement key, through a second
host-only drop-in:

```ini
# /etc/systemd/system/stp-web.service.d/x402-cdp.conf
[Service]
LoadCredential=x402-cdp:/etc/pos/x402-cdp.env
```

then `systemctl daemon-reload && systemctl restart stp-web`. The module reads `$CREDENTIALS_DIRECTORY/x402-cdp`;
`/api/status/payments` says `settles_v2: "cdp"`. **To fall back** to our own settlement for v2 too, remove the drop-in
and restart: without the key every payment settles through the wallet, as before 22.11. A key file that does not read
does the same and logs why, never the key.

A settle whose answer is lost may still have landed on chain: the module never settles it a second time. The payer is
told to send the same payment again, and that retry asks the chain (the USDC `AuthorizationUsed` log) before anything
else. Sales settled by CDP do not come from the settlement wallet, so the wallet's count on `/status` covers v1 only;
the v2 ones are on x402scan.

**The x402 Bazaar** (Coinbase's catalogue, 30.11). There is no form to fill in: CDP lists a route after a payment for
it has settled through the facilitator, if that payment carries the route's `resource` and `extensions.bazaar`. The
gates hand the module the route a payment was made on, and the module puts our own resource and Bazaar extension into
the payment it sends to verify and settle (`discoveryPayload`). A buyer's echo is not trusted for either. Only a
route that answers a stranger with 402 can be listed, which today is `/api/pass`. So after a release that carries the
module, **one real paid v2 call to `https://proofofstock.com/api/pass` on Base mainnet** starts the listing. The owner
makes that call; it takes up to 15 minutes to show. Before it, the free check needs no key:

```sh
curl -s -X POST https://api.cdp.coinbase.com/platform/v2/x402/validate -H 'content-type: application/json' \
  -d '{"resource":"https://proofofstock.com/api/pass","method":"GET"}'
```

It should say `"valid":true`. A listing with no settlement for 30 days is removed.

## The Telegram bot

`scripts/stocks/tg-bot.mjs`, run by `deployment/systemd/stp-tg-bot.service`. Send it a contract address and it answers
the issuer-list verdict (Base first; Robinhood Chain only where the address is listed there), the price gap and the
passport link; send it a ticker and it answers the issuer's own contract. It uses no language model: every reply is
fixed words with the issuer's symbol and address, and neither a token creator's text nor the chat's own message is
ever sent back. It reads only the site's API on the loopback and talks only to `api.telegram.org`; it holds no wallet.
Optionally it posts each newly opened look-alike case to a channel, once, in the issuer's words.

The token is a credential for the bot account, so it is handled like the other host secrets: the owner types it on the
host, it never passes through a chat with an agent, a commit or a command line.

1. In Telegram, @BotFather → `/newbot`; pick the name and the username (it must end in `bot`). Set its description and
   `/setcommands` → `check - check a contract address` there too.
2. On the host, as root, type the token in without echo and lock the file:
   ```bash
   read -rs T && printf 'TG_BOT_TOKEN=%s\n' "$T" > /etc/pos/tg-bot.env && unset T
   chown root:root /etc/pos/tg-bot.env && chmod 0600 /etc/pos/tg-bot.env
   ```
3. Alerts (optional): add the bot to the channel as an administrator allowed to post, then
   `printf 'STP_TG_ALERT_CHAT=@<channel>\n' > /etc/pos/tg-bot-alerts.env` (root, 0600). Its first pass only marks the
   cases already open, so a start or a restart never floods the channel.
4. Install the unit by hand, like the others: copy it from the release to `/etc/systemd/system/`, then
   `systemctl daemon-reload && systemctl enable --now stp-tg-bot` and `journalctl -u stp-tg-bot -n 20`: no token in it,
   ever. Send the bot a listed address and a look-alike from `/history` and read both answers.
5. The bot is `@ProofofStockBot`, already linked from the footer of `apps/stocks-web/index.html` (the robot icon, `.i-bot`).
   A new username means changing that link and `apps/landing-faq.test.mjs`.

Rotating the token: @BotFather → `/revoke`, repeat step 2, `systemctl restart stp-tg-bot`.

A deploy restarts the bot once the site is healthy (`scripts/long-running.sh`, called by `scripts/deploy.sh`); a bot
that does not start makes the deploy exit 5 with a `!!!` line but never rolls the site back. `scripts/ship.sh --status`
shows the release the bot's process runs from, and `STALE` when it is not the current one.

How much it is used (owner, 08.12): per UTC day, messages answered by kind and distinct chats, plus distinct chats over
30 days, a chat kept only as a salted hash (`docs/legal.md`, "What we count"). The owner reads them on `/stats`
(Overview, the "Telegram bot @ProofofStockBot" block). The salt and the hashed chat sets stay in the bot's own state
directory (`/var/lib/stp-tg-bot`, 0700), which stp-web cannot see (`InaccessiblePaths`); the bot writes a summary with
counts only to `/var/lib/stp-tg-bot-stats/usage-summary.json` (`STP_TG_USAGE_SUMMARY`, set in both units), and that is
all /stats reads. Until the first message the block says "counting since <date>". The same numbers on the host:
```bash
sudo -u pos node /opt/stp/current/scripts/stocks/tg-bot-usage.mjs            # last 14 days as a table
sudo -u pos node /opt/stp/current/scripts/stocks/tg-bot-usage.mjs --days=30 --json
```
The numbers it prints are results: they go to the owner, never into git.

**Wallet watch** (owner, 22.12; `scripts/stocks/wallet-watch.mjs`). Shipped off. To turn it on, on the host, add to
`/etc/pos/tg-bot-alerts.env` (root, 0600) and restart the bot:
```bash
STP_WALLET_WATCH=on
STP_TG_OWNER_CHAT=<the owner's chat id>      # optional: the daily line, counts only
# optional caps, defaults shown: WATCH_MAX_WALLETS=200 WATCH_PER_CHAT=3 WATCH_SCANS_PER_HOUR=20
```
```bash
systemctl restart stp-tg-bot && journalctl -u stp-tg-bot -n 5 | grep -F 'wallet watch'   # "wallet watch on"
```
The store is `/var/lib/stp-wallet-watch` (the unit's StateDirectory, 0700, in no backup); its keys are in
`/var/lib/stp-tg-bot`. The bot reaches stp-web's `/internal/watch/*` routes on the loopback; anything through nginx gets
a 404 there. Its node calls show in stp-web's journal as `[rpc-usage] {"service":"wallet-watch",...}`. To turn it off,
remove the line and restart: no scan or alert runs, but `/stop` and `/unwatch` still delete and 90 idle days still
delete, as legal.md promises; `rm -r /var/lib/stp-wallet-watch` deletes it all at once (say so in the channel if anyone
was watching).
