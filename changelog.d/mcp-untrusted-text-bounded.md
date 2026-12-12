### Security
- **A stranger's text never reaches an agent as ours** (adversarial pass, 12.12). The sentence every MCP answer opens
  with is built from our own words, numbers, validated addresses, an issuer's symbol of the right form and codes; anything
  else is said as "in the JSON". `structuredContent.summary` is always that sentence: a provider field named `summary`
  no longer replaces it. Every string of an answer, in `structuredContent` and in the JSON text block, is one visible
  line and bounded; a token creator's symbol and name are labels that lose markup and links, the ellipsis counted in
  the cap. Errors are bounded too, a verify status other than ok fails the batch, and a protocol error repeats a
  caller's tool, method or argument name only when it has the form of a name. U+0085 and U+2800 now separate words.
