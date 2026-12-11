### Added
- **"US market closed" said everywhere, plainly** (owner, 11.12). Outside the regular US session the issuer's price is
  the last close while the pools keep trading, so a gap then is expected and is not a depeg; it used to read like one.
  - Every answer with a price or a gap carries `market: { session, reference_frozen_since, note }`: `/verify` (single,
    batch and receipt, inside its hash), the passport, `/api/overview`, `simulate_buy`, `check_before_buy`, and their MCP
    tools with `verify_stock_tokens`, `get_stock_passport` and `list_largest_gaps`. Outside the session `note` is the
    summary's first line. A reference the issuer keeps quoting after the close (Robinhood's weekday hours) is not frozen.
  - A gap past the limit outside the session, against a frozen reference, is a caution: `premium_check.caution:
    "reference_frozen"` in `simulate_buy`, and `max_premium` `unknown` (`reference_frozen`) in `check_before_buy`, never
    a deny on its own, up to max(3 x the limit, 10%): past that it denies (`reference_frozen_gap_too_large`). Look-alikes,
    delistings and pauses deny at any hour, as before. A session the holiday table does not know is never relaxed: normal
    rules, alertable, a gap may trip.
  - Frozen is per token, from its own reference time: an issuer still quoting after the close is measured as live. A
    batch and the board say the session only; each result and board row carries its own block.
  - No site-wide market banner (owner, 12.12): the session is said per token. A gap measured against a frozen
    reference carries an `after-hours`, `pre-market` or `closed` badge on the token page, on `/now` and in the terminal.
  - Premium signals (`premium_above`, `premium_back`) carry `data.after_hours` and say it in their summary.
  - Every gap and gap alert says whether it may be an alarm: `alertable` with `not_alertable_reasons` (`after_hours`,
    `reference_frozen`, `stale_reading`) on the passport's `latest`, `premium_check` and premium signals; the answer
    says why when it is not.
  - The NYSE holiday and early-close table is held per year (2026, 2027) by its own test.
