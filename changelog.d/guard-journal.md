### Added
- **`@proofofstock/guard` 0.6.6: a local decision journal.** Every `beforeBuy` and `beforeBuyMany` outcome, allowed or
  refused, is one record: the time, chain, token, ticker, dollars, the decision and a stable code for why, the policy
  rule and gap reason, whether it was let through only by `failOpen`, the hold, and whether a human was asked and what
  they said. A ring of 1000 in memory by default (`journal: { size }`, `guard.journal()`), an optional local JSONL file
  (`journal: { path }`, rotated past `maxBytes` with `keep` older files) and an `onDecision` hook. Nothing goes over the
  network, no reason text or answer body is kept, and a write or hook that fails never changes a decision.
- Every decision now carries `reason_code`, a stable word for why (`listed`, `impostor`, `max_per_day`, `max_gap`,
  `registry_unavailable`, `identity_unreadable`, …), and with an approval asked, `approval` (`yes`, `no`, `error`,
  `unavailable`). The reason text may be reworded; the code is not.
- **The codes are a closed list with what to do (owner, 12.12).** `REASON_CODES` is exported and typed, each code with
  an action (`buy_ok`, `do_not_buy`, `ask_human`, `ask_again_later`), and every decision carries its `action`; a test
  reads every decision path and fails on a code outside the list. Names are the server's own where the meaning is the
  same.
- **A tamper-evident journal file, and `npx @proofofstock/guard verify-journal <path>`.** Each line carries its number
  and the sha256 of the line before it (across a rotation too), and `<path>.head` says where the chain ends, where it
  began and where the oldest kept line starts (moved only by retention); the command says in plain lines whether the
  journal is well formed, in order and one chain from that start to that end, and exits 0 or 1. A start cut off or a
  rotated file removed fails (outside review). The head is written atomically, and a lost head is rebuilt from the
  files (marked, and said by the command), never a new chain inside them; one left behind by a stop is moved forward
  over the lines that chain from it. A deny names the entry that matched.
- **README: "Threat levels and known limits".** What the guard holds against an outside caller, a hostile token, a
  compromised upstream and your own agent, and what it does not, each with the test that shows it. The release tool
  now refuses a guard version whose changelog has no `Known limits` line for it.

### Fixed
- **Guard 0.6.6, open items from the threat model (12.12).** A listed answer that also carries a delisting time already
  passed, or one that cannot be read, is refused (`reason_code: 'delisted'`), whatever `failOpen` says; the server sends
  a delisting time only for an address it does not list, so this is a second line. Both stock lists match the stock
  a token is, decided by case, never guessed (`underlyingOf`, outside review): the answer's `underlying_symbol` when it
  gives one; else, from an issuer that writes the c suffix (`SUFFIX_C_ISSUERS`, Coinbase), its symbol without a
  lower-case c after an upper-case ticker (`NVDAc` is NVDA, `BAc` is BA); else the symbol in upper case (`BAC` is BAC
  from anyone, `NVDAC` is NVDAC). A list entry is kept in upper case, and one written exactly as a ticker plus a
  lower-case c is that ticker; an upper-case C is never stripped. So `BA` never denies BAC, `BAC` never denies
  Coinbase's `BAc`, and `NVDA` denies Coinbase's `NVDAc` and Robinhood's `NVDA`. A deny also fails closed on an
  upper-case ticker plus a lower-case c from any issuer, named or not, as the ticker without the c (`NVDA` denies
  Robinhood's `NVDAc`), unless the answer names the underlying; an allow is never widened, and an upper-case C is
  never stripped. This replaces the 08.12 reading, which made a deny of `NVDAC` also deny NVDA. Two allow lists with nothing in common keep allowing nothing (pinned by
  tests).

### Security
- **Known limits, guard 0.6.6:** the journal file is tamper-evident, not tamper-proof: an agent running as the same
  user can rewrite the whole chain and its head, and it still verifies. A head the guard had to rebuild
  from the files (its own lost) vouches only for the chain inside them, said as "head rebuilt". An allow list matches by
  case alone: an issuer outside `SUFFIX_C_ISSUERS` that wrote a stock as its ticker plus a c is not allowed by an allow
  of the plain ticker (refused, never bought). A list entry written all in lower case (`nvdac`) is a literal ticker
  (NVDAC), not the issuer's form. Unchanged: a swap sent without the guard, a policy the agent can write, and
  `failOpen` (README, "What it does not protect against").
