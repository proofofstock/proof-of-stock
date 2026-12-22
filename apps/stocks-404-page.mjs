// apps/stocks-404-page.mjs: the page a person sees at an address that does not exist (SEO T3, 22.12).
//
// Until now every unknown path answered the API's JSON ({"error":"not found",...}) to a browser too: somebody who came
// by a broken link saw raw JSON and no way on. A browser (its Accept prefers text/html) now gets this page: what
// happened, and the site's main pages. A program (no Accept, */*, or JSON first) still gets the JSON, byte for byte, and
// the API, the MCP server and /verify answer JSON whatever they are sent: an agent reads codes, not pages.
//
// Status 404, noindex and no-store either way. No inline style or script: the same CSP as every other page. No search
// over our data here: a made-up path costs nothing but this fixed text.
// Pure: handed where the site's root is from the page and the versioned asset paths, it returns HTML.

import { siteBar, siteFoot } from './stocks-nav.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/** The pages it offers, relative to the site's root, in the order of the bar and the footer. */
export const NOT_FOUND_LINKS = Object.freeze([
  Object.freeze({ href: 'now', label: 'Now', what: 'every issuer token against the chain, with its time' }),
  Object.freeze({ href: 'impostors', label: 'Impostors', what: 'the look-alikes of the issuers\' tokens' }),
  Object.freeze({ href: 'scan', label: 'Scan a wallet', what: 'whether the stock tokens in a wallet are the issuers\' own' }),
  Object.freeze({ href: 'docs/', label: 'Docs', what: 'how to connect an agent, and every tool' }),
  Object.freeze({ href: 'guides/', label: 'Guides', what: 'short answers about tokenized stocks' }),
  Object.freeze({ href: 'api', label: 'API reference', what: 'every route, with examples to run' }),
])

/** The one public address. */
export const NOT_FOUND_CONTACT = 'hello@proofofstock.com'

/**
 * Whether a request's Accept header prefers a page to JSON: text/html is named with a weight above zero, and above
 * application/json's when that is named too. No header, or only *\/*, is a program: it gets JSON.
 * @param {string|undefined} accept
 */
export function prefersHtml (accept) {
  const q = (type) => {
    for (const part of String(accept || '').toLowerCase().split(',')) {
      const [t, ...params] = part.trim().split(';').map((x) => x.trim())
      if (t !== type) continue
      // "q=0.5" or "q = 0.5": the parameter's name and value trimmed apart (RFC 9110 allows the spaces).
      const p = params.map((x) => x.split('=').map((y) => y.trim())).find(([k]) => k === 'q')
      const v = p ? (p[1] === '' || p[1] === undefined ? NaN : Number(p[1])) : 1
      return Number.isFinite(v) ? v : 0
    }
    return null
  }
  const html = q('text/html'), json = q('application/json')
  return html != null && html > 0 && (json == null || html > json)
}

/**
 * Whether a path never gets the page: the API, the MCP server and /verify answer programs, in any case of the letters
 * (/API and /Api/x are the API's misspellings, not pages), and a dot-path is a file.
 * @param {string} sub  the path under the site's root
 */
export const machinePath = (sub) => /^\/(api|mcp|verify)(\/|$)/i.test(sub) || /(^|\/)\./.test(sub)

/**
 * The site's root seen from a path, for relative links that work at any depth and under any prefix (/stocks in the
 * app, the domain's root in public): /nope is './', /a/b is '../'.
 * @param {string} sub
 */
export const rootFrom = (sub) => { const up = Math.max(0, String(sub).split('/').length - 2); return up ? '../'.repeat(up) : './' }

/**
 * @param {object} p
 * @param {string} p.root    the site's root relative to the page (rootFrom)
 * @param {{ css: string, docsCss: string }} p.assets  versioned asset paths, relative to the site's root
 */
export function notFoundHtml ({ root, assets }) {
  const links = NOT_FOUND_LINKS.map((l) => `<li><a href="${esc(root + l.href)}">${esc(l.label)}</a>: ${esc(l.what)}</li>`).join('')
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Page not found · Proof of Stock</title>
  <meta name="description" content="There is no page at this address on Proof of Stock. The main pages are linked here.">
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#08090c" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f4f6f9" media="(prefers-color-scheme: light)">
  <link rel="icon" type="image/svg+xml" href="${esc(root)}favicon.svg">
  <link rel="stylesheet" href="${esc(root + assets.css)}">
  <link rel="stylesheet" href="${esc(root + assets.docsCss)}">
</head>
<body class="dx">
  ${siteBar({ current: null, root })}
  <main class="nw-main tk-main">
    <h1>Page not found</h1>
    <p class="tk-answer">There is no page at this address. It may have moved, or the link may have a typo. These are the main pages:</p>
    <ul class="nf-links">${links}</ul>
    <p>To check a token, paste its contract address or ticker on the <a href="${esc(root)}#terminal">home page</a>. If a link on this site brought you here, write to <a href="mailto:${esc(NOT_FOUND_CONTACT)}">${esc(NOT_FOUND_CONTACT)}</a> and we will fix it.</p>
  </main>
  ${siteFoot({ root })}
</body>
</html>`
}
