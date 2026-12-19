### Added
- **The signed Stamp's format, its signing and its verifying, as a library** (owner, 17.12: the paid Stamp; the
  signed-verdict standard of 12.12). `evm/core/stocks/stamp-eip712.mjs` is EIP-712 hashing and low-s secp256k1 signing,
  checked against the EIP's own example byte for byte. `evm/core/stocks/statement.mjs` is the Stamp:
  - its types, with no free text signed;
  - rules R1 to R10, refused by the signer and rejected by the verifier through one function;
  - a verifier with exit statuses 0 to 3 and a closed list of reasons, in `current` and `record` modes.
  - nothing signs a bare digest: the module signs typed data only, and every signer refusal is a closed reason;
  - a verifier called wrongly (no key set, a clock that is not a number, a mode it does not know) answers `bad_call`,
    never valid.
  Golden vectors are signed by a public test-only key. Nothing is served or signed with a real key yet.
