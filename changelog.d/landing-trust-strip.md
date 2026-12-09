### Added
- **Four counts in the landing's hero** (owner, 09.12). One compact card under the agent wire, in the hero's right
  column (under the hero's text on a phone): checks answered over 30 days, from the same counter as /status; the AI
  agents that used Proof of Stock, the general count GET /api/status/agents gives (every program that called MCP or
  the API, our own monitors left out), with the apps that named themselves as small print in its title; the issuer
  tokens on the lists of the chains the page shows; and the look-alikes on our list as published now. Each is a number
  and a short label, with one "How we count" link to /status; the detail is in each number's title. The server writes
  the numbers into the page when it builds it, the browser fetches nothing for them, and a number counts up once on
  first view, never under reduced motion or without script.
  - A window the counts do not cover says the real number of days ("AI agents, 12 d" while the agent store is
    younger than 30 days). A source that cannot be read gives a dash and "not counted", never a number: no daily
    summary in the last two days, an agent count with no number or no agent in the last two days, an issuer list not
    fresh on any chain shown (no partial sum), or a look-alike list that is not published right now.
- `GET /api/status/agents` also gives `last_day`, the newest day with an agent.

### Changed
- **The 30-day agent line under "Ask it from your agent" moved into the card** (owner, 09.12): the page shows the
  agent count once, in the hero. The apps sentence beside it became the agents number's small print, over 30 days
  instead of 7.
