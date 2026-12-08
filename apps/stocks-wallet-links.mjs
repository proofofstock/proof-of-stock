// apps/stocks-wallet-links.mjs: "open in a wallet" links for an issuer's own token (owner, 07.12: the site as an app
// for ordinary people, read-only). A link opens an exchange's own swap screen with the issuer's contract filled in;
// the person picks the amount and signs in their own wallet. We build no transaction and touch no wallet.
//
// ⚠ ONLY THE ISSUER'S CONTRACT. A link is built only for a token the issuer's list names (listed === true), from that
//   list's address alone, after it matches ^0x[0-9a-f]{40}$. A look-alike never gets a link, and nothing a token's
//   creator wrote (its symbol, its name) goes into one. The finished link is parsed again and must land on the exact
//   host and path below, with exactly the parameters below, or no link is shown.
// ⚠ ONLY WHAT THE EXCHANGE DOCUMENTS. Uniswap documents its swap link with inputCurrency, outputCurrency and chain
//   (github.com/Uniswap/interface, README "deepLinking"); Aerodrome's link is the one the passport has carried since
//   25.11 (apps/terminal-swap.test.mjs). Both are on Base. Robinhood Chain gets no link until an exchange documents
//   one for it: the page shows the issuer's address with a copy button, and says why.

export const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const ADDRESS = /^0x[0-9a-f]{40}$/

/** Said beside every Base link (owner's words, 07.12). */
export const COINBASE_NOTE = 'Coinbase tokenized stocks are available only outside the US; you buy in your own wallet.'
/** Said where Robinhood Chain would have a link. */
export const ROBINHOOD_NO_LINK = 'No swap link on Robinhood Chain: no exchange documents one for it yet, so none is built here. Copy the issuer\'s address into your own wallet instead.'

// Each venue: the link, and what a parsed link must be exactly. Nothing else is ever opened.
const VENUES = Object.freeze([
  Object.freeze({
    venue: 'Uniswap',
    host: 'app.uniswap.org',
    path: '/swap',
    build: (a) => 'https://app.uniswap.org/swap?chain=base&inputCurrency=' + USDC_BASE + '&outputCurrency=' + a,
    params: (a) => ({ chain: 'base', inputCurrency: USDC_BASE, outputCurrency: a }),
  }),
  Object.freeze({
    venue: 'Aerodrome',
    host: 'aerodrome.finance',
    path: '/swap',
    build: (a) => 'https://aerodrome.finance/swap?from=' + USDC_BASE + '&to=' + a + '&chain0=8453&chain1=8453',
    params: (a) => ({ from: USDC_BASE, to: a, chain0: '8453', chain1: '8453' }),
  }),
])

/** True when `href` is exactly the venue's link for `address`: https, the host, the path, these parameters and no more. */
function exactly (v, href, address) {
  let u
  try { u = new URL(href) } catch (_) { return false }
  if (u.protocol !== 'https:' || u.host !== v.host || u.pathname !== v.path || u.hash || u.username || u.password) return false
  const want = v.params(address)
  const got = [...u.searchParams.keys()]
  return got.length === Object.keys(want).length && new Set(got).size === got.length && Object.entries(want).every(([k, x]) => u.searchParams.get(k) === x)
}

/**
 * The links to open the issuer's token in an exchange, or none.
 * @param {object} t
 * @param {string} t.chain    'base' gets links; any other chain none
 * @param {string} t.address  the issuer list's address for the token
 * @param {boolean} t.listed  true only for a token on the issuer's list; anything else gets none
 * @param {boolean} [t.minted] false for a token the issuer lists but has not minted: no pool, no link
 * @returns {{venue: string, href: string}[]}
 */
export function walletLinks ({ chain, address, listed, minted } = {}) {
  if (listed !== true || chain !== 'base' || minted === false) return []
  const a = String(address || '').toLowerCase()
  if (!ADDRESS.test(a) || a === USDC_BASE) return []
  const out = []
  for (const v of VENUES) {
    const href = v.build(a)
    if (exactly(v, href, a)) out.push({ venue: v.venue, href })
  }
  return out
}
