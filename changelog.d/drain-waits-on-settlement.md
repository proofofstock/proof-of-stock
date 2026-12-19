### Fixed
- **A restart waits for a payment being settled even when its client has gone away.** The stop used to wait on the
  request's connection; a client that left mid-settlement (nginx's 25 s read timeout, a dropped connection) let the
  process exit while the x402 settlement still ran. The settlement is now held by the drain itself, up to the same
  140 s cap (`apps/graceful-stop.mjs`, `settle`). Outside audit of the zero-drop restarts.
