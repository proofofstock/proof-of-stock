### Added

- **Guides** (search work, 17.12): six pages under `/guides/` that answer the questions people type about tokenized
  stocks: which ones are authorized by their issuer (with the Impostor Report as the public list of tokens that are not),
  how to tell if one is authorized by its issuer, the issuers compared (Coinbase, Robinhood, Ondo, Dinari, xStocks),
  what a look-alike token is, where to find a stock token's contract address, and what can be checked about a tokenized
  stock on Base. Their JSON-LD carries the text the page reads, never markdown. Each opens with a direct answer, links the issuers' own sources, says the day it was checked, and carries
  its FAQ as FAQPage JSON-LD beside an Article or HowTo node. Linked from the footer (Product → Guides), the docs home and
  llms.txt.

### Changed

- **A ticker page opens with one sentence to quote:** the tokens authorized by their issuers at their contracts, when
  they were checked, and how many look-alikes flagged in the last 14 days, not authorized by the issuer, copy the ticker (counted on the chains whose
  lists were read). Its FAQ asks whether each token is authorized by its issuer, and says that "authorized" here means
  the exact contract is on the issuer's own published list. "Authorized" (in the first sentence, the FAQ and its "Yes") is said only from a list read lately, and a
  token at another address is called not authorized only when that list names no other contract for the ticker; any
  other contract it names, listed or held, is named first. The first sentence counts look-alikes flagged in the last 14
  days, and only on the chains it names as counted, the chains whose every list was read.
- **The sitemap's dates are when a page changed.** A ticker page carries the day its issuer listing, verdict or
  look-alikes last changed, the Impostor Report the day its newest look-alike was first seen, a guide the day it was
  checked; only /now, /history and /status carry the build day, and no date is ever after it. It now also lists
  /agent-test, every public how-to and explanation, and the guides, and becomes an index of `/sitemap-<n>.xml` parts
  past 1000 URLs. It is built at most every 10 minutes.
