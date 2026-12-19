### Changed
- **The site bar on a phone: "Scan a wallet" is a quiet item in the tabs' row** (owner, 19.12). Below 561px it was a
  full-width pill with a gradient rim on a row of its own under the tabs. Now it follows Now, Impostors, Demo Agent and
  Docs as "Scan" with a small radar, in their type size and colour, with no rim and no extra row. At 364px and under it
  keeps the radar alone, and its link keeps the name "Scan a wallet". Wider screens are unchanged.
- `apps/site-bar-phone-browser.test.mjs` checks the bar at 320, 362, 375 and 390px on the landing, /now, /scan,
  /impostors and a docs page:
  - the bar is no taller than its two rows without the entry;
  - nothing wraps, spills or overlaps;
  - the entry has no rim or gradient, and the tabs' type size;
  - on a desktop it keeps its pill.
- **/scan on a phone** (owner, 19.12, an iPhone screenshot):
  - the bar has no "Scan a wallet" on /scan itself, at any width: the page's own form is the scan;
  - the wallet field is the form's main element: a 56px box with a rim and a lighter ground of its own, 16px type so iOS
    does not zoom in on focus, the placeholder "Paste a wallet address (0x…)", and the Scan button under it, the whole
    width. The chain choices and the privacy line are as they were.
  - the same browser test checks it at 375 and 390px: the field at least 44px tall and at least 40% of the field and
    button block, the button below it, the 16px type, the rim, the placeholder, and no bar entry on /scan.
