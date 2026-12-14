### Changed
- **The price recorder pins one block a run, not one a token** (node budget, 14.12: every token's chain read began with
  two `eth_getBlockByNumber`, every 15 minutes on both chains). A run reads its tokens at the block its setup pinned for
  up to `PIN_REUSE_MS` (a minute), then pins again; a token's reading still goes to one node only: it reuses the run's
  block only through a fetch bound to the node that pinned it (`nodeFailover`'s new `.bound(node)`), so a block's hash
  and the data under it never come from two nodes. A reading that fails drops the pin, and the next token pins again as
  before; a node a block behind is still asked again. Each token is still read in one `eth_call` (Multicall3), and its
  evidence names the block, its hash and a `cast call` that gives back the same bytes.
