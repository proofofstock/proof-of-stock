### Changed
- The 30-day keys the site sells are written to a directory of their own, `STP_KEY30_KEYS_DIR`, the one keys directory
  the site can write; the owner's partner keys stay read only to it. The site reads both, and a record in the sold-keys
  file is taken only if it is a sold key on a sold key's terms whose id and hash no owner's key has, so it can never
  add or override an owner's key. `partner-key.mjs` lists both, and revokes or thaws a sold key in its own directory.
