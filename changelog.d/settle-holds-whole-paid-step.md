### Fixed
- **A restart holds a payment for its whole step, not only its purchase.** The stop now waits from the moment a
  payment header is accepted (before the paid MCP call reads its body) to after the purchase and its bookkeeping, and
  a payment that would start once the stop is over is refused with a 503 ("not taken: send it again"), never started
  under a process that is exiting. A held payment the route refuses before taking it (415, 400, 413) does not hold the
  stop. Outside audit of the settlement fix.
