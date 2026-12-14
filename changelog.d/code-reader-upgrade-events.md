### Changed
- **The code reader reads proxy slots only when something changed** (node budget, 14.12: reading every proxy slot of
  every listed token every refresh made it most of the host node's bill). Each refresh now asks the logs, from the
  block after the last reading, for the proxy upgrade events (EIP-1967's `Upgraded`, `BeaconUpgraded` and
  `AdminChanged`) of every listed token that can delegate and of every beacon those tokens use; only a token with an
  event, a token whose beacon has one, and a token with no fingerprint yet is read again. Every other fingerprint is
  carried to the new block. Every slot is still read at least every six hours, which catches a contract that changes a
  slot without the event; a gap since the last reading too wide for the logs is read whole too.
  - **Only the proxies that emit these events are carried.** An EIP-1967 proxy (`eip1967`, `eip1967_beacon`) is
    carried while no event is seen; an EIP-1822 proxy (its setter emits `CodeUpdated`), a pre-1967 OpenZeppelin proxy
    and an `unknown` one are read again every refresh, counted in `/api/status` (`code_reader.read_every_cycle`).
  - **A carried fingerprint says so.** `code_fingerprint` gains `basis` (`read`, or `no_upgrade_event` when carried),
    `slots_read_block` and `slots_read_at` (when its slots were really read). A fingerprint whose slots were read more
    than six and a half hours ago is not served, and `valid_until` never runs past that.
  - **No false freshness.** A logs read that fails, is refused, or comes from a node that does not show, in the same
    batch, a head at or past the window's end and the window's last block carries nothing: that refresh reads every
    slot instead, and if that fails too the reading ages out as before and answers say
    `code_fingerprint_status: "unavailable"`. A refusal of a window as too wide halves it.
  - **A free node's reading is confirmed.** Slots and code a free node answers are read again at the same block from a
    second node of another operator, and kept only when both agree, code entries included; a disagreement asks the next
    free node, then the host's node, whose answer is kept. With no agreed answer nothing is kept. A free node's events
    answer is confirmed by a second free node over the same window; on a chain with one free node it is taken alone,
    counted. Each events window starts 64 blocks below the last reading, for a reorg. `/api/status` says how many free
    nodes a chain has and whether a host's node is set (`free_nodes`, `host_node`): with one free node and none, no
    reading is confirmed and none is kept.
  - **Free nodes first.** A refresh asks the free nodes first (on Base the same keyless nodes as the Dinari list
    reader, on Robinhood Chain its public node; `STP_CODE_RPC_FREE_<CHAIN>` replaces them, `off` for none) and the
    host's own node (`STP_RPC_<CHAIN>`, any node that is not a free one) only when every free one failed. Only a refresh that reaches the host's node
    takes one of `simulate_buy`'s node answers (`STP_NODE_ANSWERS_PER_MIN`).
  - **Counted.** `/api/status` gives each chain's `code_reader`: its last reading and today's calls, to the host's node
    by method apart from the free nodes'. stp-health alerts (`code-reader-budget:<chain>`) when a chain's calls to the
    host's node in one UTC day pass its budget.
  - [Re-check before you sign](docs/how-to/re-check-before-signing.md) and the passport reference say what
    `checked_block` now means: the last block the reading is known to hold at.
