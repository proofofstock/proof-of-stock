// apps/mcp-errors.mjs: which error sentences an MCP tool may pass on from a service, and the busy tail it adds.
// Used by the MCP server (apps/stocks-mcp-http.mjs) and by check_before_buy's MCP call (apps/stocks-check-before-buy.mjs).

// ⚠ A SERVICE'S ERROR TEXT IS NOT OURS until it is shown to be (outside review of #511, 12.12). An error answer is the
//   only text an agent gets, so it is held to the lead's rule: it is passed on only when it is one of our own error
//   sentences, matched whole below (each names only a chain, a number or a fixed word), and otherwise replaced by a
//   fixed sentence for its status. The sentences come from apps/stocks-web.mjs, apps/stocks-simulate.mjs,
//   apps/stocks-archive.mjs, apps/stocks-signals.mjs, apps/stocks-history.mjs and evm/core/stocks/check-before-buy.mjs;
//   a new one that is not added here reads as the fixed sentence, which is safe, only less precise, and
//   apps/mcp-errors.test.mjs fails until it is listed here or named HTTP-only there: a changed word is never silent.
export const CH = '(?:base|robinhood)'
export const OWN_ERRORS = [
  `the ${CH}( and ${CH})? registry is not loaded yet(; try again in a minute)?`,
  'no issuer registry is loaded yet; try again in a minute',
  `the ${CH} registry has not been read in the last \\d{1,4} minutes; no list is given`,
  'the issuer list was read again while answering; ask again',
  'the issuer registry is not loaded yet',
  'the issuer registry has not been read in the last \\d{1,4} minutes, so no verdict is given',
  'no verdict: the issuer list names this address, but the chain does not back it',
  `the ${CH} impostor list is (not loaded|not generated yet|unreadable)`,
  `the ${CH} issuer lists could not be read just now, so no look-alike list is given`,
  `the ${CH} issuer list has not been read in the last \\d{1,4} minutes, so no look-alike list is given`,
  `the [a-z:_]{1,30}( and [a-z:_]{1,30}){0,3} list on ${CH} has not been read lately, so no look-alike list is given`,
  'types must be among [a-z0-9_]{1,40}(, [a-z0-9_]{1,40}){0,40}',
  'the history archive could not be read',
  'not loaded yet',
  'address must be 0x followed by 40 hex characters',
  `chain must be one of ${CH}(, ${CH})*`,
  'date must be (a real calendar day, )?YYYY-MM-DD',
  'date is in the future',
  'since must be an ISO time',
  'limit must be a whole number from 1 to \\d{1,4}',
  '(simulate_buy|check_before_buy) is not available on this server',
  'the signal feed is not available on this server',
  'the quote source is busy; try again in a few seconds',
  'the chain node is busy; try again in a minute',
  'registry unavailable',
  // Money (outside review of #511): a payment of unknown outcome must reach the agent in our words, "do not sign a new
  // payment", never as "unavailable; try again", and a pass out of credits must not read as a busy server.
  'the payment could not be finished and its outcome is not known: the USDC may have moved\\. Do not sign a new payment for this\\. Sending the same request again after 30 seconds gives the pass if the payment is found; if it is refused as already used, write to hello@proofofstock\\.com with the transaction or the authorization nonce, and it is reconciled by hand\\.',
  'this pass has no series credits left for this request; buy another pass',
  'no issuer registry is loaded yet',
  'no issuer list is wired to this archive',
  'the look-alike list cannot be checked right now',
  'tokens takes at most \\d{1,4} addresses',
  'tokens\\[\\d{1,4}\\] must be 0x followed by 40 hex characters',
  'the arguments must be an object',
  'chain must be one of base, robinhood',
  'token must be the contract address, 0x and 40 hex digits \\(a ticker is not taken here: find it with find_stock_token or /api/find first\\)',
  'usd is required',
  'usd must be a number from [0-9.]{1,12} to [0-9.]{1,12}',
  'usd takes at most 2 decimals',
  'slippage_bps must be a whole number from \\d{1,5} to \\d{1,5}',
  'wallet must be a public address, 0x and 40 hex digits',
  'policy must be an object',
  'policy\\.[a-z_]{1,40} must be (true or false|(a whole number|a fraction \\(0\\.03 is 3%\\)|a number)( from [0-9.]{1,12} to [0-9.]{1,12}, or null to turn the rule off)?)',
  '[a-z_]{1,40} is always checked; a policy cannot turn it off',
  'unknown (argument|policy field) ([A-Za-z0-9_.-]{1,40}|\\(a name that looks like a key or an address, not repeated\\))',
].map((p) => new RegExp('^(?:' + p + ')$'))
export const STATUS_ERROR = Object.freeze({ 400: 'the request was refused as given; check the arguments against the tool\'s input schema', 404: 'nothing is recorded for that', 429: 'too many requests; try again in a minute' })
/** A service's error as an agent may read it: one of our own sentences, else the fixed sentence for its status. */
export function ownError (m, status) {
  // 600: the longest sentence of ours (the payment of unknown outcome) is about 360 characters.
  const t = typeof m === 'string' ? m.slice(0, 600) : ''
  return OWN_ERRORS.some((re) => re.test(t)) ? t : STATUS_ERROR[status] || 'the service is unavailable right now; try again in a minute'
}

/** The busy tail of an error, typed: a retry time from 1 to 3600 s, and the pass offer only as OUR configuration
 *  writes it (`passOffer`, from the site's own origin and price), never the service's text: a service's offer could
 *  name any host and any price in the right shape (outside review of #511). No offer configured, none said. */
export function busyTailOf (passOffer) {
  const offer = typeof passOffer === 'string' && passOffer ? ' ' + passOffer : ''
  return (b) => (Number.isFinite(b?.retry_after_s) && b.retry_after_s > 0 && b.retry_after_s <= 3600 ? ` (retry after ${Math.round(b.retry_after_s)} s)` : '') + (b?.skip_queue ? offer : '')
}
