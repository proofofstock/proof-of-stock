### Added
- **An ERC-8004 registration file, for our entry in the agent Identity Registry on Robinhood Chain** (owner, 12.12).
  `/.well-known/agent-registration.json` serves `apps/agent-registration.json` as committed: the registration-v1 type, what
  an agent calls us for, the MCP endpoint, the site and the contact, `x402Support` and an empty `registrations` until
  the owner registers. It is the `agentURI` the on-chain entry will point to, at the path the spec names for proving
  the endpoint domain is ours, so agent catalogues that read that registry can list us.
  - `node scripts/erc8004-register-calldata.mjs` prints the contract, the chain, the function and the calldata of
    `register(string agentURI)` for the owner to send from their own wallet. It encodes only: no network, no key.
  - nginx passes the path to the app on both hosts, GET only, before the dot-path refusal.
