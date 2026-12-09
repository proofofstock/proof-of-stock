### Changed
- **A quote is fit for its size only when the round trip costs at most 10%** (owner's review of the landing, 09.12).
  `fit_rule.min_sell_back_share` is now 0.9 (was 0.5): the best exit for the bought tokens must return at least 90%
  of the input. A line under it is unfit (`sell_back_low`): on Base the other source's line is the price when it
  passes, otherwise the answer is `no_fit_quote`, and `check_before_buy`'s `simulated_buy` denies it with the share
  and the floor in its evidence.
- **The sell-back is the best exit across the venues we ask** (owner, 09.12). A pool whose USDC side is thin quoted a
  fair buy and paid back far less on the way out, while the aggregator took the same tokens back near the price; the
  round trip was that one pool's thin side. Now a line's tokens are quoted for sale on Aerodrome and KyberSwap, and
  the one that returns the most is its sell-back: `sell_back.source` is the exit's venue, `tokens_of` the buy's, and
  `exits` every venue asked with its own return. The lead names both legs ("bought via Aerodrome, sell-back via
  KyberSwap") and says the other exit when the two are more than 2% of the input apart. Aerodrome's line asks the
  aggregator for its exit only when its own exit is under the line and its buy within the impact line, so the
  per-client share keeps a call for KyberSwap's build. A thin exit read is never replaced by one not read: the line stays unfit and the lead says the other venue was not read; a
  venue the issuer's B20 rules refuse is no exit. `check_before_buy` reads a sell-back from the other venue when it
  sells this quote's tokens (`tokens_of`) and names its venue in the evidence.
- **An exit not measured is said, never a plain fit** (core-truth audit, 10.12): each line carries `exit_measured`
  (additive). A line whose sell-back was not read is fit on its quote alone: it is the price only when no fit line's
  exit was measured, the lead says "Its fit rests on the quote alone", the landing card says so instead of "yes",
  and `check_before_buy` stays unknown on it. When the issuer's B20 rules refuse Aerodrome's exit, the same tokens'
  exit through KyberSwap is asked, and the lead says Aerodrome's is refused.
- **The landing's live example says what "fit" was held to:** "yes: the round trip costs at most 10%, and the buy is
  at most 5% over the pool's own price", or "no: sell_back_low (the round trip costs more than 10%)"; its Sell-back
  row names the exit's venue, and the other venue's return beside it when the two are far apart.
- **The counts card's agents tile reads "AI bots, N d"**: the count is every program that called our API or MCP (AI
  agents, catalogs and scanners, once per address and user agent, our own monitors left out), and its title says so.
  The apps that named themselves stay as small print. The API field and route are unchanged.
- **Card 02 shows NVDAc's current issuer price with its age**, written in by the server from the list it holds; with
  none held, the line names its token and gives no figure. A fixed sample price no longer stands beside the live one.
- **The landing names each chain's issuers:** Coinbase and Dinari on Base, Robinhood and Ondo on Robinhood Chain; the
  transfer rules (B20) are Coinbase's; the Buy card says Robinhood Chain gets no swap link yet. While the page shows
  Base alone, the look-alikes board says "on Base" in its title and where Robinhood Chain's cases are.
- **US spelling throughout the site and the docs** ("centralized", "color", "license", "catalog").

### Fixed
- **The connect box no longer cuts lines or scrolls sideways**, from 320 px to 1920 px: every line wraps, each URL
  stands on its own line, mcp.json is spread over lines, and the copy buttons still copy the full text (one line for the
  Claude Code command, the URL alone for Claude and ChatGPT, valid JSON).
- **Nothing on the landing or the docs is wider than the screen** at 320, 375, 768, 1280 or 1920 px: the docs'
  category cards and long addresses in inline code wrap instead of widening the page. A headless-browser test
  (`apps/layout-overflow-browser.test.mjs`) checks every width.
- **The Coinbase list is never silently cut at a page.** The reader already followed `next_page_token`; a page that
  comes back full with no cursor is now read again at a smaller page, cursor by cursor, and kept only when both reads
  agree, else the read fails (`list_may_be_cut`) and the last good list stays. The one-line hash command fails on a
  full page or a next page instead of hashing part of the list, and is offered only for a list under one page.
- **Landing layout:** "Ask it from your agent" starts beside its connect box instead of below a gap; the identity
  check in "One question, two kinds of answer" answers the same rows as the simulation (marking what it leaves out)
  and stays beside it on wide screens; the How it works diagram no longer draws a ring at the box's edge beside the
  answer's dot, and its label reads "Price vs the issuer's price"; look-alike rows show the contract's short address,
  so two contracts with one name no longer read as a duplicate.
