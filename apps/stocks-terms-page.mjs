// apps/stocks-terms-page.mjs: /terms, docs/legal.md under its own address (18.12: x402 catalogues check for a terms
// page; /terms, /legal and /pricing all answered 404). Not a second text: the docs renderer's own page for legal.md,
// word for word, so nothing is said here that legal.md does not say. Only two things change:
//   - every relative link is resolved against docs/legal.md and written again relative to /terms (both sit under the
//     site's root, whatever path it is served at), so the page's styles, its links into the docs and its ?format=md open
//     from /terms exactly as they do from the docs page; an in-page anchor (#contact) stays;
//   - the tab's title names it Terms.
// /security (apps/stocks-security-page.mjs) is SECURITY.md's docs page moved the same way, by `relinkDocPage`.
// Pure: handed the rendered page, it returns HTML.

const SKIP = /^(?:[a-z][a-z0-9+.-]*:|#|\/)/i

/** A rendered docs page (`rel` under docs/), its relative links written for an address at the site's root. */
export function relinkDocPage (html, rel) {
  const base = new URL('http://site/docs/' + rel)
  return String(html)
    .replace(/(\s(?:href|src)=")([^"]*)"/g, (m, pre, href) => {
      if (!href || SKIP.test(href)) return m
      const u = new URL(href.replace(/&amp;/g, '&'), base)
      return `${pre}${('.' + u.pathname + u.search + u.hash).replace(/&/g, '&amp;')}"`
    })
}

/** The rendered legal.md page, its relative links written for /terms. */
export function termsPage (html) {
  return relinkDocPage(html, 'legal.md').replace(/<title>[^<]*<\/title>/, '<title>Terms · Proof of Stock</title>')
}
