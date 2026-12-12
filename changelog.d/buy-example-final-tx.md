### Security
- **The guard's agent-buy example holds the whole router call, the token's own decimals, the quote's minimum, and runs
  the exact transactions it hands over** (adversarial review, 12.12). `examples/router-call.mjs` decodes KyberSwap's
  `swap(SwapExecutionParams)` call field by field, and a call that does not re-encode to its own bytes is refused, so
  nothing hides in padding, an overlapping region or trailing data. The executor called, what the router approves,
  where the USDC goes and how much, the fees, the flags, the permit and the executor's program are each held to what
  live builds carry, and anything else is refused. The executor's own program is bounded rather than decoded. The
  token's decimals are read from Base itself and must be the quote's. The build is asked for the slippage that keeps
  its minimum at or above the quote's minimum and the price limit the person is told, and a build under either is
  refused. The approve and the swap, those exact bytes, are run from the signer on Base (`eth_simulateV1`, transfers
  traced): the signer must lose exactly the USDC asked and nothing else, approve nothing else, and the wallet paid must
  receive at least the minimum. A node that cannot run them ends the buy unverified (exit 4), with nothing handed over.
  The example says what is simulated where: the dry run is Proof of Stock's own swap, and the final run is these
  bytes, which does not run the sale after them.
- **The example prints a guard or passport answer as codes and addresses only; guard 0.6.5** (outside review, 12.12): a paused
  list from the passport was printed as the service wrote it. The AgentKit action gives the model the guard's reason as
  one plain line and a decision the guard knows, and says ALLOW for an unknown decision only when failOpen was set.
