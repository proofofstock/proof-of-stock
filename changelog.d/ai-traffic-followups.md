### Fixed
- **AI-traffic counts: review follow-ups to #628** (outside review, 18.12). AI referrals now count browser visitors
  only: a crawler or a program on a link tagged with utm_source is no longer a referral. A day from before the labels
  existed shows no number instead of zero. A crawler is named by the first token in its user agent, so
  "TelegramBot (like TwitterBot)" is telegrambot. A utm_source over 64 characters is "other" before any pattern reads
  it, and trailing slashes are cut without backtracking.
