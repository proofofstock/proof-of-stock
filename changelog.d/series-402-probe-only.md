### Fixed

- `/api/history/series`: only the bare probe, with no query at all, gets the 402 offer first. A question that is asked and malformed (a wrong token, a bad date) gets its 400 before any offer, so a client that pays on a 402 never buys a pass for a request that could only be refused.
