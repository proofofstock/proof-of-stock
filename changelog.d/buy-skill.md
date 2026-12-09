### Fixed
- **The Buy chain on top of guard 0.5.0** (rebase, 09.12).
  - `agent-buy.mjs` holds a built swap to name the wallet it pays (`onBehalfOf` in limit mode), not the agent that
    sends it: held to the agent, every limit-mode buy would have been refused.
  - Guard `beforeBuy` with `failOpen` and a registry that cannot be read goes through the policy too: its stock lists
    and the human's approval above the threshold are never skipped (`beforeBuyMany` already did so).
- **The Buy skill and the guard, after the overnight audit** (09.12).
  - Guard `policyCheck` holds the dollar limits (`maxPerBuyUsd`, `maxPerDayUsd`) before the stock lists. With an allow
    list and no `claimedSymbol`, `beforeBuy` used to set the list refusal aside until the registry named the stock, and
    the dollar limits went with it: a buy far over the per-buy limit passed.
  - `spend.mjs`: the record of a partly bought basket is one line per basket and wallet (`buy-stock-token-basket/2`; the
    one-line format 1 is still read). Another basket's run no longer writes over it or lets it go, so a rerun of the
    first buys only the legs it had not bought. The basket's line is written before its first leg: a record that cannot
    be written refuses the basket with nothing bought.
  - A request whose amount is 0 or missing (what double quotes leave of `"buy $20 of NVDA"`, the shell reading `$2`) is
    refused by `buy.mjs` and `spend.mjs` with a hint to use single quotes. Every documented command uses single quotes.
- **The Buy skill's limit mode, after a pre-merge audit** (08.12).
  - `agent-wallet.mjs return` with no record of where the agent's USDC came from no longer falls back to the grant's
    wallet: it reads the USDC transfers into the agent on chain (about eight days back, newest first, until they cover
    what it holds) and returns only when all of them came from the grant's wallet; one other wallet is named, several
    or too few are refused (`mixed_sources`, `no_source`), nothing sent.
  - A built swap's minimum is held to the issuer's own price too, not only to the quote's minimum: at worst the
    premium asked over it, less the slippage (`navFloorOk`). Without the issuer's price nothing is handed on.
  - The dashboard keeps its approvals beside the rules, where `spend.mjs` keeps them under a policy, whatever its
    `--state-dir`.
  - SKILL.md says the day is per agent key while the rules are the user's; the guard's README says its day is kept in
    memory, per process, unless the caller passes `spentLast24hUsd`.

### Changed
- **The docs home's "will never" card speaks of the Buy skill** (owner, 08.12). "Trade for you" and "Ask for keys or a
  wallet" gave way to "Hold your keys or your funds" (our servers never trade for you or touch your money; the Buy skill
  runs on your machine) and "Buy what you didn't ask for" (only the stock you name; in limit mode, up to the limit you
  sign, revocable).
  The README and the legal page now say the site and its tools only read, and the Buy skill runs locally.

### Added
- **The Buy skill's limit mode gets the user's own rules, an approval above a threshold, and a sandbox** (owner, 08.12).
  - *A policy:* one object, `{ maxPerBuyUsd, maxPerDayUsd, allowTickers?, denyTickers?, approveAboveUsd? }`, in
    `~/.buy-stock-token/policy.json` (set on the dashboard's "Rules" card; no flag moves it), with any `policy.json`
    beside the grant read too, the stricter holding. `spend.mjs` holds every buy to it before
    anything is sent; the day is a rolling 24 hours counted from the agent's own record of its swaps. `--policy` and
    `--approve-above` only tighten it. A policy that cannot be read, or has a key it does not know, stops every buy.
    Under a policy `--state-dir` cannot move the day's record. The limit on chain stays the cap; the policy is a
    stricter local layer under it, and an agent that can write the user's files can undo it.
  - *Approval above a threshold:* a buy (or a basket's total) above `approveAboveUsd` stops once its check has passed,
    with exit 9 and `approval_needed`. The user approves it on the dashboard, where their wallet signs a text naming the
    stock, the dollars, the wallet, the agent, the grant, the id and the time it ends; `--approval <id>` then buys it
    once. The signature is checked against the grant's wallet (its key, or ERC-1271 for a smart wallet); no flag of the
    skill approves, so an agent cannot approve itself. A smart wallet's answer is asked of Base's own RPC, never the
    run's `--rpc`, and only the whole magic word counts. Each approval is used up before any USDC is taken, and its
    files copied under another id are no approval.
  - *A sandbox:* `sandbox.mjs setup` funds a fresh agent and a made-up wallet on a local fork of Base (anvil or
    Hardhat), and `spend.mjs --sandbox` runs the real path against it: the same check, route, pull, approve and swap,
    with nothing sent to Base. It refuses any RPC that is not a development fork on this machine, and a sandbox grant
    is refused without `--sandbox`; `--sandbox` runs only a grant and key from a folder `setup` marked.
  - **`@proofofstock/guard` 0.6.0:** `createGuard({ policy, approve })`. With a policy every `beforeBuy` needs `usd`, and
    a buy outside it is refused with `decision: 'policy'` and a named `policy_rule`; above `approveAboveUsd` only the
    integrator's `approve` function can let it through (there is no per-call flag). `recordBuy`, `normalizePolicy`,
    `tighterPolicy`, `policyCheck` and `needsApproval` are new exports.
- **The buy skill's limit mode: the agent buys by itself within a limit the user signs once** (owner, 06.12).
  `grant.mjs` opens a local page where the user signs a Coinbase spend permission (USDC only, to the agent's own
  address only, at most $N a day, until a date; enforced by the SpendPermissionManager on Base) or approves a USDC
  allowance of $N in total (any wallet). `spend.mjs` then takes "buy $5 of NVDA on Base": the same full check as the
  browser mode, plus what the limit has left, the user's USDC and the agent's gas, all read on chain, before any USDC
  moves; the swap is built to be sent by the agent and to pay the user's wallet, and its decoded data must say so.
  Anything that fails after the USDC was taken gives exactly it back. The agent's key is its own (`agent-wallet.mjs`),
  signs EIP-1559 transactions for Base only under a gas cap, and is never printed. `agent-buy.mjs` gains `onBehalfOf`
  for this. Mutation locks: spend, grant read, agent key, grant server, grant page, and the shared local page server.
- **Both buy-skill pages let the user pick a wallet** (owner, 06.12). With several wallet extensions in one browser
  (MetaMask, Rabby, Coinbase Wallet, Phantom...), each one that announces itself (EIP-6963) is listed by name, and the
  page asks only the one picked, never whichever holds `window.ethereum`; picking another drops the last one's check
  or limit. A wallet's name is shown as text, its icon only from a data: image. A wallet that does not announce is
  still found as `window.ethereum`. Mutation locks for the picker.
- **A dashboard for the buy skill's limit mode** (`dashboard.mjs`; owner, 06.12). One local page where the user picks
  and switches wallets, sees the agent's and the wallet's balances on Base and every limit with what is left on chain,
  gives a new limit (held to the form before the wallet is asked), revokes one, and starts a buy by the agent within a
  limit or one they sign themselves. A buy runs only for a grant file of the folder by its plain name and a request of
  the usual form, one at a time. `grant.mjs`'s routes are shared with it (`grantHandler`), and so is the page's check of
  a limit (`grant-sound.js`). Mutation locks for its server and page.
- **The dashboard after an outside review** (06.12). A grant or revoke keeps the account it began with for every
  request and answer, and nothing else that asks the wallet (connect again, change account, another wallet, "I sign it
  myself") can start while it runs. The wallet card shows what the wallet lets the agent take on Base, listed limit or
  not, with a Revoke: an approve that was mined without a grant file can be undone too. A transaction's outcome is read
  on Base by the dashboard, not taken from the wallet, and "Revoked" is said only once Base shows nothing left. Wallet
  requests time out instead of holding the page; the agent's buy is watched for 15 minutes at most. On the server: one
  revoke at a time and never beside a buy; each limit asked for keeps its own id and file name; a grant's lock file
  holds an id of its own and is touched while a buy runs, so a long buy keeps it and an unlock never removes another
  run's lock; a limit that rounds to less than one USDC unit is refused. The grant and buy pages drop an answer asked
  for before the wallet's account changed, and a wallet that went away is no longer replaced by the first one listed.
- **The agent's key file can be sealed by Windows** (`key-store.mjs`; owner, 06.12). `agent-wallet.mjs seal <key>`
  replaces a plain key file with one encrypted by DPAPI for the current Windows user (with an entropy string of its
  own), only after the sealed file opens to the same address; on Windows `new` writes it sealed. Every script reads a
  sealed file and a plain one alike. The key goes to PowerShell on stdin and back on stdout, never on a command line.
  It stops a copied file (backup, sync folder, a scan that copies files out), not a program running as the same user.
  Mutation locks for it.
- **A basket of 2 or 3 stocks, and "check only"** (owner, 06.12). `spend.mjs` and the dashboard take "buy $5 of NVDA,
  $3 of AAPL and $2 of TSLA on Base": every stock goes through the whole check and its dry run first, with the limit,
  the wallet's USDC and the agent's gas held to the basket's total, and none is bought unless all pass. Then each is
  bought in turn, checked again just before its USDC is taken; one that does not end bought stops the rest, and the
  agent says which were bought (nothing is sold). `--check` (and the dashboard's "Check only") runs the check and the
  dry run for one stock or a basket and sends nothing. The dashboard's Buy card takes up to three stocks.
- **Basket fixes after an outside bug hunt** (06.12). A partly bought basket exits 7, never with the failed stock's own
  code (5 or 1 read as "nothing bought"); a stock whose outcome is not known keeps 6. The word "of" is never read as a
  stock ("$3 of ON Base", "$5 ofNVDA" are refused; OFG in capitals is read). A request longer than any basket is
  refused before a regex reads it. `spendBuy` given a basket total that is not a number returns `bad_input` instead of
  throwing. The bug hunt's cases are kept as `basket-bughunt.test.mjs`; stale mutation locks renewed, new ones for the basket.
  After an outside review of the basket: the Buy card refuses the ticker OF itself, as the server does, and the exit
  code legend says that 0 with `--check` means the check passed and nothing was sent.
- **After a second outside review** (06.12). Sealing overwrites the plain key in place and flushes every write to
  disk, so a power cut leaves a key file that opens either way; a new key that does not open to its address is not
  kept; Windows PowerShell is called by its full path. The dashboard checks that the hash a wallet gives is a
  transaction from the account asked to the contract asked, locks the form while the wallet is asked, says which amount
  and account a prompt is for and what to do if one times out, and resets fully when the picked wallet goes away. One
  answer to a limit at a time; a revoke from the command line takes the grant's lock. The connect button says
  "Connected" while a wallet is.
- **A buy skill that the user signs in their own wallet** (owner, 05.12). `packages/buy-skill/buy-stock-token` lets an
  agent take "buy $20 of NVDA on Base" through the full check (the issuer's contract, the quote held to the issuer's
  reference, a dry run from that wallet) and hand the user a local page (`127.0.0.1`, a random path) where a browser
  wallet extension signs an approve of exactly the amount and the swap. The agent never signs. The page signs nothing
  older than a minute, for another account or off Base, and the aggregator's swap data is decoded and held to the check
  (recipient, token, amount, minimum) before it is shown.
