### Added
- **Use of our data, in the terms and to machines** (owner, 09.12). `docs/legal.md` gains "Use of our data": the code
  stays under the MIT licence, and the data the service serves (answers, pages, lists, history, buyer figures, anchors)
  may be used by an agent or app to decide on a token, shown and quoted with its time and source, and read and cited by
  answer engines, but not used to train, fine-tune or evaluate models, collected in bulk into a dataset, or
  redistributed. On a breach access may be refused or a key or pass revoked.
  - Every answer that carries data (not a refusal) now carries `tdm-reservation: 1` and `tdm-policy` pointing to that section, and
    `/.well-known/tdmrep.json` reserves every path (W3C TDM Reservation Protocol). `robots.txt` is unchanged and no
    page says `noai`, so answer engines keep reading and citing the pages.
  - A one-line usage note in `llms.txt`, the MCP server's instructions, `server.json` (registry publisher data), the
    HTTP API reference and the README.
