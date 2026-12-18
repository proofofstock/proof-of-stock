### Changed
- **`simulate_buy` and `/api/simulate` answer sooner, and say when they cannot** (latency audit, 18.12).
  - The quotes of one answer are read at one block, pinned once and shared by every quote of the answer (the buy, the
    sell-backs, the sizes) and by the answers that start within a second; each quote used to read the head again
    itself. The answer still names the block its quotes were read at, and every read is pinned to it by hash, so
    nothing older than that block is used. `STP_SHARE_HEAD=off` is the way back.
  - Two answers asking the same quote at the same moment share its one read; only an answer is shared, never a failure.
  - The sizes beside the one asked read the reference and the first probe side by side (the same probes, no new call),
    and start no new probe after 4 s: what was found is said with `complete: false`.
  - The parts' deadline is 8 s from the request's arrival (was 20 s; `STP_SIMULATE_BUDGET_MS`, 2 to 20 s). An answer not
    assembled 1 s later is not sent half made: it is the new error code **`simulation_timeout`** (action
    `ask_again_later`, a 503 with `Retry-After: 2`), with no verdict, price or dry run. `check_before_buy` and MCP pass
    it on as it is.
  - A 503 of the server's own says why in a new field, `cause`: `node_busy`, `aggregator_busy`, `simulation_timeout`
    (`reason` keeps its meaning, a fact about the token). A busy or timed-out answer keeps only 3 units of the call.
  - No new paid RPC call: the shared head is the same two reads a quote made before, made fewer times.
- **The request counter in /stats names every API route** (`api/check_before_buy`, `api/scan_wallet`,
  `api/history/series`, `api/status/b20`, …) from one closed list the router is held to by a test
  (`apps/api-routes.mjs`); an id in a path is never a key, and an unknown path stays `api/other`.
- **A release restart drops nothing.** The site stops accepting at once, finishes what it took (each answer with
  `Connection: close`), and exits; one request still running after 10 s (`STP_DRAIN_MS`) is cut so it cannot hold the
  restart, except one that carries an x402 payment, which may run to 140 s. Connections meanwhile wait in the socket
  systemd holds (`stp-web.socket`) for the next process. nginx never sends a POST again. `apps/graceful-restart.test.mjs`
  fires requests through a restart and counts drops. No host step once the socket is installed (deployment/RELEASING.md
  "A restart drops nothing").
