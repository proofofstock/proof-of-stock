### Fixed
- **The widget no longer turns a healthy Dinari card amber** 15 minutes after each read. Dinari's list on Base is read in
  full once a day and checked for a change every 15 minutes; the card held every list to 15 minutes. It now takes a
  co-issuer list's own window, only for the issuer that listed the token and only on a chain that co-lists it; every
  other list keeps 15 minutes.
- **The /widget demo and the how-to ask for `NVDAc`**, Coinbase's NVIDIA on Base, the same token as the address
  example. The bare `NVDA` on Base is Dinari's symbol, so the old demo showed Dinari's token.
