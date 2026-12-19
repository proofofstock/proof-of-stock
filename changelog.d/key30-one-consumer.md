### Changed
- **A 30-day key works for one consumer only** (owner, 19.12). The key works only with a signature from the wallet that
  paid; one active session at a time. The key alone opens nothing on the data routes (401): `POST /api/key30/session`
  with the key returns a message to sign (EIP-191, a nonce of ours, five minutes); signed by the paying wallet it returns
  a session token for an hour, sent in `X-POS-Key` like any key. A new session ends the live one at once ("session
  replaced"); more than 6 replacements within an hour freeze the key and alert the owner once. The key's record keeps
  the paying wallet as a salted hash; tokens are kept as hashes in memory; a replacement is logged with a hashed client
  address and its network name. The Buy button on `/impostors` starts a session from the same wallet and renews it while the tab is open (the wallet asks to sign each time).
- Key sale follow-ups from its outside review: `X-POS-Claim` in either case, an empty one refused; the key's 402 carries
  its own x402 Bazaar extension; every keyless answer of the sale carries its code and action; `docs/legal.md` and
  `/privacy` say what the Buy button signs and what a 30-day key keeps.
- After the outside review of the binding: the paying wallet comes from the payment module's own record (recovered
  from the payment's signature, v1 or v2), never from a client header; challenges are not stored and are capped per
  key and client; only takeovers from another client count toward a freeze; the owner thaws a frozen key on the host
  (`partner-key.mjs thaw`); a new key in place of one not received needs the paying wallet's signature; the offer and
  the Buy page say a contract wallet cannot use the key. Claims are compared in lower case: none were stored before,
  the payment module having never been installed.
- After the second outside review: a replaced key keeps its id, what is noted on it and its count toward a freeze, and
  a frozen or revoked key is never replaced; a freeze that cannot be written is still alerted and held until written;
  a payer named in checksum case is the same wallet, and a settled payment whose payer cannot be read says how to get
  the key without paying again; a reissue's wait or freeze is said before any signature is spent; the offer states the
  wire format, and "already used" says whom a payment's answer goes to and how its owner gets it back.
- After the third outside review: the Buy page's session button reads the server's nonce as it is (it could not start
  a session before), tested against the real route; a client may name itself in the signed challenge, and the same
  client id is one consumer from any address; spent challenges are held five minutes and capped; the reference says a
  session token is a bearer token for its hour; "already used" says that without a claim the network address counts;
  the reconcile record names who may receive a payment's answer.
