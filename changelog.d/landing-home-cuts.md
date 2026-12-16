### Changed
- **A shorter home page, nothing lost** (owner, 16.12). The page now runs: the headline, the terminal, the $100 block,
  the look-alikes, agents, where the gaps open, questions. Every block that left moved somewhere, and every old link
  still lands:
  - **How it works** has a page of its own, [How it works](docs/explanation/how-it-works.md), in the docs index, the
    sitemap and `llms.txt`. A one-line link keeps the old place on the page, and `/#how` opens the page.
  - **What we check, step by step** folds under the $100 block, in one closed expander; `/#checks` lands on it.
  - **Paid passes (x402)** are one line in the agents' section, linking to [Pay per call](docs/how-to/pay-per-call.md),
    which now opens with the three steps. Where the page has no such line, `/#pay` opens that page.
  - **The seal's demo** is one line under the $100 block, with the sentence on why the chain is there and a link to
    check a seal yourself; `/#seal` lands on it.
  - **The look-alikes board** shows the three freshest cases and links to every one on Impostors.
### Removed
- The drawing's and the seal demo's scripts (`flow.js`, `seal.js`) and their styles, now that neither block is on the
  page.
