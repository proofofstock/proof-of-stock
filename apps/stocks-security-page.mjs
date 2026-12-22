// apps/stocks-security-page.mjs: /security, SECURITY.md under its own address (owner, 20.12: an outside review found no
// security page on the site; SECURITY.md lived only in the repository). SECURITY.md stays the one text: the docs carry
// it as docs/security.md, and /security is that docs page, its links written for /security (relinkDocPage, as /terms
// is legal.md's page). Only two things change from the file in the repository:
//   - its links into docs/ are written relative to docs/, where the docs renderer finds them (`docs/legal.md` becomes
//     `legal.md`), so each opens from /docs/security.md the page it opens on GitHub;
//   - the page's tab title names it Security.
// Pure: handed the markdown or the rendered page, each returns text.
import fs from 'node:fs'
import { relinkDocPage, ownTrail } from './stocks-terms-page.mjs'

/** Where the docs carry SECURITY.md. */
export const SECURITY_DOC = 'security.md'

/** SECURITY.md as a docs page: its links into docs/ written relative to docs/. */
export function securityDocText (md) {
  return String(md).replace(/\]\(docs\//g, '](')
}

/** SECURITY.md from the repository's root, as the docs carry it; null when the file is not there. */
export function loadSecurityDoc (file = new URL('../SECURITY.md', import.meta.url)) {
  try { return securityDocText(fs.readFileSync(file, 'utf8')) } catch (_) { return null }
}

/** Whether this tree has SECURITY.md, so /security answers: the footer links it only then (outside review of #696). */
export const SECURITY_PAGE_ON = loadSecurityDoc() != null

/** The rendered docs/security.md page, its relative links written for /security. */
/** The name of /security in its trail and its BreadcrumbList. */
export const SECURITY_NAME = 'Security'

export function securityPage (html) {
  return ownTrail(relinkDocPage(html, SECURITY_DOC), SECURITY_NAME).replace(/<title>[^<]*<\/title>/, '<title>Security · Proof of Stock</title>')
}
