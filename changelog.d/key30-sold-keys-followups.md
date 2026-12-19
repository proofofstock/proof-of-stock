### Changed
- Sold 30-day keys, after outside review: a record in the sold-keys file is also checked against the clock (created by
  now, ending at most 31 days from now); a sold key's terms (600 units a minute, 3 webhooks) are pinned on their own,
  apart from the owner's defaults; and an id on no keys file is "unknown" only once both files are read. No key was sold
  before the sold-keys directory, so nothing moves from the owner's directory: the session route serves sold keys only
  from the new one.
