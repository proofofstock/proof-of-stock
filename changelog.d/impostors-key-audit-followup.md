### Changed
- **One name and one sentence for the 30-day key** (outside review of the pass-plan change). Every text that names it
  now says the same: a partner key sent in the `X-POS-Key` header, valid for 30 days and reaching back 30 days,
  planned at 50 USDC as one x402 payment with no renewal; the 0.01 USDC per-call pass does not open older records;
  until it is on sale, a letter to hello@proofofstock.com, and a partner key already held works the same. The
  OpenAPI description of `/api/history/cases` loses a broken sentence and gains these terms.
- **No text sells who bought a look-alike with the key.** How many bought a look-alike and its same-deployer count are
  in no list, with or without a key; a key holder's `/api/impostors` and `/denylist.json` items drop the hidden fields
  too. The `?token=` notice and the reference say so.
- **Every sentence that stops a list names the batch call with its parameter**:
  `/api/verify?chain=<chain>&addresses=<a,b,...>`, up to 50 at once, free.
- **The free batch is served and checked** in the tests: 50 addresses answer free with payments on, 51 without a payment get the 402,
  and a pass really bought still gets the 403 for older case events. The MCP tool list and the OpenAPI document go
  through the no-recurring-plan sweep. New locks: batch-pointer-denylist, batch-pointer-find, older-pass-note-key,
  impostors-key-box-style; impostors-key-page now fails on a test of the box itself.
