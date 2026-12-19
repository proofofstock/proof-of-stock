### Fixed
- **The Base factory mirror no longer stores a token's name length as its decimals** (coordinator, 19.12). Coinbase's
  creation event has four head words (the name's offset, the symbol's offset, an address, the B20 salt) and carries no
  decimals; the decoder read the fifth word, the name's length. It now records `decimals: null`, as on Robinhood Chain,
  and records written before are read without it and rewritten at the next scan. No answer served the mirror's
  decimals. The test holds one creation exactly as Base logged it.
