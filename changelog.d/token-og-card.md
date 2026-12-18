### Added
- **Each share's page has its own link-preview picture** (owner, 17.12). `/token/NVDA` now names
  `/token/NVDA/card.png` as its `og:image` and `twitter:image`: the ticker, the verdict on the issuers' lists
  (listed, partly paused, paused, on hold), the look-alikes flagged and the day that verdict was first drawn.
  - Drawn once per verdict and kept on disk under the verdict's signature, which the link carries, so a changed verdict
    is a new link and an unchanged one is never drawn again. The price is left out on purpose, so it never redraws.
  - At most 20 fresh drawings a minute. Past that, or without the picture's assets, the site's shared picture as before.
  - No contract address is drawn: a shortened one can be matched by a vanity address, and a screenshot of the card would
    then vouch for a fake. The address stays on the page, where it can be copied.
  - "None flagged in the last 14 days" is drawn only when every chain's issuer list and every chain's look-alike list (younger than
    three hours) was read; otherwise the line says not checked and the badge is never green.
  - A picture lost from memory or disk is drawn again at most once every ten minutes per share.
- **A weekly Impostor Report digest, drafted for the owner** (`scripts/outreach/impostor-digest.mjs`): the post in
  English and Russian, and an X card (1200 × 675) and a square card (1080 × 1080). Every figure is read from the live
  `/api/impostors` and `/impostors` when it runs, the day is stamped on it, and it writes outside the repository. It
  never posts.
  - Each chain's list must be under 48 hours old when the issue is built; an older one, or a chain missing from the
    answer, is named as not read and left out. Buyers are never summed across chains (one wallet on both would count
    twice): the largest chain's, as a lower bound. An issue is written whole into its folder or not at all, and one
    already there is never overwritten without `--replace`.
