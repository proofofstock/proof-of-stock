### Added
- **The widget: the issuer's verdict as a card on a partner's own token page** (owner, 17.12). One script tag,
  `<script src="https://proofofstock.com/widget@1.js" …>`, and a `<div data-pos-widget data-chain="base"
  data-ticker="NVDA">` (or `data-address="0x…"`) give a compact card: Issuer-listed, Imitates X, Not in the registry,
  or amber when the issuer list could not be read or was not read lately (never green on old data); the issuer, the
  time of the check, the full checksummed address with a copy button, and for a ticker the look-alikes first seen in
  the last 14 days, counted and linked. Dark and light, from 280 px up.
  - Isolation: each card is a sandboxed iframe of ours (`/widget/frame`), sent with no referrer, under its own CSP
    (one inline style and one inline script by hash, nothing else loads, `frame-ancestors *`). The script reads only
    its own `data-*` attributes, adds no global, fetches nothing itself, sets no cookie and touches no storage. A host
    under a strict CSP allows `script-src` and `frame-src` proofofstock.com.
  - `/widget.js` is the current version and `/widget@1.js` the pinned one, both sent to any origin; the SRI hash is in
    `docs/how-to/embed-the-widget.md`, held to the served script by a test. The same verdict as JSON at
    `GET /api/widget`. Both routes have their own limit per client (240 a minute), outside the API's free minute.
  - `/widget`: the snippet to copy and live cards. The kill switch blocks `/widget/*` with the other verdict routes
    (the Cloudflare Worker needs a redeploy to pick that up).
