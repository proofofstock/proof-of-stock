### Added
- **The Stamp signer, its unit and the owner's steps for the key** (owner, 17.12). `stp-signer.service` runs
  `scripts/stocks/stamp-signer.mjs` as its own user, with no network (Unix socket only), the key by `LoadCredential`
  from `/etc/pos/stamp.key`.
  - It signs only the structured Stamp request, with every rule checked again, issued now, under a cap a minute
    (`evm/core/stocks/signer-core.mjs`). It never signs a digest it is handed.
  - Before it answers, it appends each signature to a daily log of four fields and syncs it.
  - The site's client is `apps/stamp-signer-client.mjs`. It hands out only a Stamp that verifies against the
    published key set and says exactly what was asked; any other answer is `not_verified`, never passed through.
  - The published key set is `evm/core/stocks/pos-verdict-keys.json`, empty until the owner's key is added by a
    reviewed PR.
  The owner's steps are in `deployment/STAMP-SIGNER.md`: one command makes the key on the host (`root:root 0600`,
  only the address printed). The layout test now admits a third credentialed unit, by name, with no network.
