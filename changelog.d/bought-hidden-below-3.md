### Changed
- **Who bought the fakes: hidden below 3** (owner, 18.12). A chain with 1 or 2 bought look-alikes no longer publishes
  its totals: `/api/impostors` gives that chain `bought: { "fewer_than": 3, "note", "as_of" }`, and `/impostors` says
  "fewer than 3" for it. A sum over one or two look-alikes would be their own figures. A chain where none was bought
  keeps its zeros. The report's sum over all chains stays, except when the chains hidden this way come to 1 or 2
  together: the sum less the other chains would then be their figure again, so the page points to each chain's tab.
