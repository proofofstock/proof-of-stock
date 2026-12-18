### Added
- **Our own visit counter tells AI-assistant traffic apart** (owner, 18.12). A page load now keeps two labels, each
  from a closed list and the same for everyone who sends it: `src`, the link's `utm_source` as a short label
  (`chatgpt`, `perplexity`, `claude`, `gemini`, `bing`...; `other` for any value off the list), and for a bot, `bot`,
  its crawler's name from the tokens its vendor publishes (`gptbot`, `claudebot`, `perplexitybot`, `googlebot`...;
  `other` otherwise). Never the rest of the query, never the user agent, no new per-visitor field. An assistant's own
  site as the Referer host is named with the same labels when the counts are read. The owner's `/stats` gains
  "AI assistants, per week": AI referrals and AI crawlers, each with its eight-week line. `docs/legal.md` "What we
  count" says so.
