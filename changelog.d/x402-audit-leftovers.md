### Security
- **Paid passes: the public reconcile ref leads nowhere on chain, and a payment with a known transaction gets a final
  answer** (outside audit of the 12.12 fixes). The paid-pass module is pinned to a new copy.
  - A payment on the reconcile record with no transaction was named on `/api/status/payments` and in the stp-health
    alert by a salted payer hash beside the authorization's raw nonce, and one log lookup on chain for that nonce named
    the payer. The ref is now an HMAC of the payer and nonce under the ledger's salt: nothing public matches it. The
    status route drops a ref of the old shape, so it never shows one even beside an older module. On the host,
    `node scripts/stocks/x402-ref.mjs <ref>` reads the payment's payer, nonce and transaction from the ledger for a
    refund by hand.
  - Payments with a transaction are named by their ref too: neither the status route nor the stp-health alert shows a
    transaction any more, since a settlement's calldata names the payer. A late settlement is shown by its payment's
    ref.
  - A payment on the reconcile record is no longer dropped after 30 days. It stays until the pass is granted, the chain
    shows nothing was taken, or a person marks it resolved (`x402-ref.mjs --resolved <ref>`).
  - With no independent confirming node (`STP_X402_CONFIRM_RPC_BASE` off, not public `https`, or the settlement node),
    no payment is written off as expired unused; `/api/status/payments` says `confirm_degraded`, and stp-health
    alerts.
  - A payer's retry for our own transaction with no receipt asked the chain again on every try, forever. It now ends as
    a payment with no transaction does: "not taken" once the authorization is cancelled, or expired unused by two
    answers at two blocks, and the record cleared; anything else stays on the record.
  - The lookups for a payment used or cancelled on chain searched only the last hour of blocks, whenever they were
    asked: a payer coming back later read "none found". They now search the blocks of the authorization's own validity
    window (and, for a cancel, on to the head).
  - The address that sent a payment found on chain no longer reaches the pass receipt or the ledger.
  - An error after our broadcast with no transaction in it is put on the record by the transaction we sent, and the
    payer's retry reads its receipt; a node error no longer blocks the payer.
  - A seller over a ledger it cannot write says so on `/api/status/payments` from its start, not at the first failed
    sale. A start that lost its ledger keeps its no-grant window across a restart inside it.
  - The confirming node's block must be past the authorization's window by its time as well as by its number, and a
    block time that is not hex is no answer. The confirming node is `STP_X402_CONFIRM_RPC_BASE`, now in
    `deployment/PUBLISHING.md`.
  - Coinbase's facilitator: a `/verify` with no answer (a timeout, a 5xx, a body we cannot read) sent nothing, so it is
    no longer put on the reconcile record. The buyer is asked to send the same payment again shortly, and told the
    USDC did not move when the chain says the authorization is unused. Before any "not taken" or "try again" at
    `/verify`, the chain is asked whether the authorization is already used: used, it is looked up as a payment
    someone else sent (a pass only if it paid us); after a lost ledger with no answer from the chain, the buyer is
    told not to sign a new payment. The facilitator's "may already be used" reasons are one list, shared by both
    checks.
  - Fourth review round. A `/verify` refusal when the chain does not answer whether the authorization is used is now
    "not known yet, do not sign a new payment" with the ledger intact too, never "not taken". The reconcile record is
    bounded: a payer or a client with three payments on it buys nothing more until a person resolves them, a full
    record refuses new sales and says so (`to_reconcile_full`), the same payment again is one entry, and a cancel
    signed long before the payment is searched for a week back, so it is "not taken" and no entry. A payment resolved
    by hand stays closed in the ledger: a replay of its header is never settled or granted again. `x402-ref.mjs --resolved` appends a ref
    once, hands the file to the ledger's owner when run as root, and the lookup says when not to refund yet.
    `confirm_degraded` reads anything but a plain false as degraded. A late settlement no ref names is only counted
    on the status and alerted by its count. Past the first five reconcile alerts, one alert counts the rest by reason.
  - Fifth review round. A payer at the record's bound is asked about on chain before any refusal: a payment it
    settled to us itself gets its pass, and "not taken" is said only when the chain shows the authorization unused.
    An authorization used by a transfer that did not pay us is not ours, with no entry and no alert; only what the
    chain cannot settle goes on the record, and the kinds an outsider could make are limited per payer and in all,
    with sales going on when that limit is reached. An empty week-wide search is remembered per authorization. The
    client half of the bound applies only to a payer with an entry of its own, and a paid payment is answered before a
    ref resolved by hand: closing a ref gives no pass and ends none that was paid for, and a replay is never settled
    or granted again (x402-ref.mjs and PUBLISHING.md say the same). `x402-ref.mjs` refuses a link or any non-regular
    file at `<ledger>.resolved` or the ledger, and holds the refund for any reason it does not name as refundable; the
    stp-health alert holds it too for a reason it has no words for.
  - Sixth review round. "Not ours" only with certainty: a receipt status of 1 or 0x01 reads as success, and a use
    that cannot be matched to the presented header stays on the record, never deleted. A payment the record could not
    take is told so, with its ref and where to write, never "a pass or a refund"; the count of those is on the status
    (`to_reconcile_refused`).
  - The RPC URL guard also refuses 192.0.0.0/24, 198.18.0.0/15, the local-use NAT64 prefix, and 6to4 addresses of a
    private IPv4.
