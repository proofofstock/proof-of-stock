### Changed
- **/demo shows five of the tokens found, not all of them** (owner, 17.12). On a phone, a search that finds eighteen
  look-alikes filled a whole screen with one fake. The list now shows at most five rows: the original first, then up to
  three fakes (distinct symbols before repeats of one), then one token the issuer doesn't list. A button under them
  counts the rest by kind ("+13 more: 11 fake, 2 unlisted") and shows the whole list in place. It is a real button,
  collapsed by default, with `aria-expanded` and `aria-controls`. The card's own count stays the whole list's. This is
  display only: the agent, the guard's check and the simulated buy see every token as before.
