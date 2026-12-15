### Changed
- **The price recorder reads its tokens from the chain in batches** (node budget, 15.12: one `eth_call` a token was most
  of a run's node calls). Up to 20 tokens (`BATCH_TOKENS`) are read in one Multicall3 `aggregate3` at the run's pinned
  block, a batch cut so its calls fit one aggregate3 and no token's calls straddle two. Every call may fail alone
  (`allowFailure`), so a token whose pool reverts costs only its own pools. The rows are the same as before: each
  token's reading keeps its own calls and results, so its `price_evidence` replays alone, byte for byte. A batch whose
  call fails is no token's reading: each of its tokens is read alone when the run reaches it, as before, and a failure
  still counts token by token toward the breaker. The run row counts `onchain.batches` (Multicall3 calls) and
  `onchain.read_alone` (tokens read alone after their batch failed).
