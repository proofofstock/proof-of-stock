### Fixed
- **/privacy names the AI-traffic labels, and /terms links BACKUP.md where it exists** (review of #628 and #636,
  19.12). /privacy's "What we count" now says what #628 added: a link's `utm_source` is kept as a label from a fixed
  list (or as `other`), never the rest of the link, and a crawler is kept by its published name, never its full browser
  string. `docs/legal.md` linked to `deployment/BACKUP.md` by a path the site does not serve, so the link returned 404
  from /terms and from the docs page. It now points to the file in the public repository.
