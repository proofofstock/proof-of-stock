### Fixed
- **PosGuard after an adversarial review, before testnet** (owner, 12.12). Not deployed. Issuer reads get a fixed gas
  budget and only a one-word reply is read, so an issuer contract that burns gas or answers a huge reply reads as
  failed instead of taking the caller's gas. The Coinbase proof re-reads the derivation from Coinbase's factory on
  every check, not only at anchoring. An anchor whose proof no longer holds can be replaced; a failed anchor no longer
  hides Dinari's answer. `check(token, 0)` means a beat in this very block. An identity read that fails (a node without the B20 precompile, a reverting
  issuer factory) reads NOT_LISTED with IDENTITY_UNREADABLE: unknown, never a definite "not the issuer's". Halt events name the lease in force. A role
  proposal dies with the guardian that made it, and the proposed guardian cannot hold a pending role.
- The examples: the vault refuses a deposit that would mint zero shares, checks the asset's credit is exact, holds one
  lock over every entry and exit, refuses a receiver the issuer blocks (exits stay open), quotes previews during a
  halt and converts at full precision; the hook refuses native currency as the stock side.
