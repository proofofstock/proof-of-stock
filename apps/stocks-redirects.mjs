// apps/stocks-redirects.mjs: one canonical address for each page a person reads (SEO, 22.12).
//
// A link somebody else wrote with a trailing slash (/scan/), in other letters (/Scan) or to the old file name
// (/index.html) used to end in a 404. Each now answers one 301, in one hop, to the page's own address, query kept:
//   - the pages without a slash (/scan, /impostors, /now, ...): /scan/ and /Scan/ both go to /scan;
//   - the folders (/docs/, /guides/, /articles/): /Docs and /GUIDES/ go to the folder, the slash added;
//   - /index.html goes home, and /terminal (with or without the slash) goes to the home's terminal, /#terminal: the
//     terminal has no page of its own (owner, 19.12), but a link to /terminal should not be a dead end.
// Only these known paths move. /api, /api/... and /mcp are never touched: a client that joins a base URL with a slash
// (/api/) or writes it in capitals gets the API's JSON 404 as before, never a 301 to an HTML page. A docs file keeps
// its own letters, and a token page already moves to its upper-case ticker by itself.

/** The pages a person reads that have no trailing slash. Each also answers with one (/scan/), by a 301 here. */
export const SLASHLESS_PAGES = Object.freeze([
  '/scan', '/impostors', '/now', '/demo', '/history', '/status', '/record',
  '/pricing', '/terms', '/privacy', '/security', '/agent-test', '/widget', '/desk', '/integrators', '/about',
])

/** The folders, whose address ends in a slash. */
export const FOLDER_PAGES = Object.freeze(['/docs/', '/guides/', '/articles/'])

/** Where the home's terminal lives. */
export const TERMINAL_TARGET = '/#terminal'

const KNOWN = new Map([
  ...SLASHLESS_PAGES.map((p) => [p, p]),
  ...FOLDER_PAGES.map((p) => [p.slice(0, -1), p]),
  ['/terminal', TERMINAL_TARGET],
  ['/index.html', '/'],
])

/**
 * The canonical address a path moves to, or null when it stays (it is already canonical, or not one we know).
 * @param {string} sub     the path under the site's root (/scan/, /Scan, /index.html)
 * @param {string} [search] the query, with its "?" (kept; it goes before the fragment of /#terminal)
 * @returns {string|null}  the new path and query, relative to the site's root
 */
export function canonicalRedirect (sub, search = '') {
  if (typeof sub !== 'string' || !sub.startsWith('/') || sub === '/') return null
  // One trailing slash at most: /scan// and /api/find are not in the map, so they stay as they are.
  const bare = sub.endsWith('/') ? sub.slice(0, -1) : sub
  const target = KNOWN.get(bare.toLowerCase())
  if (!target || target === sub) return null
  const hash = target.indexOf('#')
  return hash < 0 ? target + search : target.slice(0, hash) + search + target.slice(hash)
}
