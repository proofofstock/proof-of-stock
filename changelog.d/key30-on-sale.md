### Added
- **The 30-day key on sale: x402 and a Buy button** (owner, 18.12). `GET /api/key30` sells a partner key valid 30 days
  for one x402 payment of exactly 50 USDC on Base, no renewal, no account. The key is written only after the settlement
  is confirmed, under the keys lock, one per payment, and shown once in the paid answer; the host keeps its hash and the
  payment's ref, never the key. On `/impostors` the key box shows the price and the payee, then a Buy button: the
  person's own wallet signs the payment (EIP-3009, EIP-712 typed data) and the page shows the key once with a Copy
  button. Until the host's payment module names the offer, the route is a 404 and the page keeps "write to us".
  A paid key stays redeemable for 31 days: by the buyer's claim (`X-POS-Claim`) from any address, or from the address
  that paid. With a claim the buyer sends the key back once (`X-POS-Key-Received`) to settle it; until then, and for a
  key never delivered, the same payment issues a new key in its place only when the buyer asks (`X-POS-Reissue: 1`), at
  most one every two minutes. After signing, the Buy button treats a 429 as "wait" and asks again. Once signed, the Buy button keeps
  the payment in the tab and asks again until a definite answer, across reloads, never signing twice.
- The owner's payment alert names a 30-day key or a case context call beside the pass.
