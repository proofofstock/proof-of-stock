### Changed
- 30-day key, before its install: the `/impostors` footer names the session and reissue signatures; a settled payment
  whose paying wallet cannot be read answers with `payment_unknown` (do not pay again); a key frozen again after a thaw
  is a new alert; a session's answer says whether it was a counted takeover and how many are left; spent challenges
  are capped per key as well as in all; the payment module's "already used" words differ for a pass, a 30-day key and
  a payment spent elsewhere, and the offer asks the buyer to keep its claim and resend it on every later ask.
