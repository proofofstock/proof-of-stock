### Fixed
- **A token page given only half of what was read says nothing is clean** (outside audit of #618, 18.12). A caller
  of `tokenFaq` or `tokenPage` must pass both `missing` and `staleCo`; if either is left out, every chain counts as
  not read. One helper, `listsRead`, decides this for both functions. The site always passes both.
