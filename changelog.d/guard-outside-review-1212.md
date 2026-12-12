### Fixed
- **`@proofofstock/guard` 0.6.3: fixes from an outside adversarial review (12.12).**
  - **An allow counts against the day unless it is released.** A hold nobody records or releases now lasts the whole
    day (`POLICY_HOLD_MS` = 24 hours), not ten minutes: a buy that went through and was never recorded is still
    counted, so a forgotten `recordBuy` over-restricts and never under-restricts.
  - `recordBuy` counts a time earlier than now as now (an `at` in seconds no longer drops the buy from the day), and
    with `hold` counts the larger of `usd` and the dollars held.
  - `failOpen` never buys, on Base, an address without the issuer's address form, nor through a rate limit (`429`).
  - The age of the issuer list is read on the guard's own clock (`now`); an age that is negative or not a number is
    not fresh.
  - Every read asks for no HTTP cache and follows no redirect (`FETCH_FRESH`).
  - `CONTRADICTED` is read-only; a policy's fields and lists are read once, so the limit kept is the one validated;
    a claimed symbol is repeated into a reason only in ticker form.
  - The AgentKit action takes `usd`, and requires it when the guard has a policy; the "Use instead" check asks about
    the same dollars and holds none; an ALLOW names its hold, and the action exposes its `guard` for `recordBuy`.
