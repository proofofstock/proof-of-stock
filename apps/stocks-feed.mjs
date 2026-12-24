// @ts-check
// apps/stocks-feed.mjs: the changelog as an Atom feed (RFC 4287), at /changelog.atom (SEO T8).
//
// One entry per release of the repository's own CHANGELOG.md ("## [0.11.0] - 2026-12-07"), newest first, dated by the
// changelog and nothing else: the Unreleased section has no day and is not an entry, and a release dated after the
// server's today waits for its day (as the sitemap's lastmod does, apps/stocks-seo.mjs notAfter). Each entry links the
// release's own heading on the changelog page (/docs/changelog.md#0-11-0-2026-12-07, the anchor apps/stocks-docs.mjs
// gives that heading) and carries its markdown as plain text. The feed's author is the organisation: no person is named.
import { slug } from './stocks-docs.mjs'

/** Where the feed is served, under the site's path. */
export const FEED_PATH = '/changelog.atom'
/** Its content type. */
export const FEED_TYPE = 'application/atom+xml; charset=utf-8'
/** The most releases one feed carries: a reader wants what is new, the page keeps the rest. */
export const FEED_ENTRIES = 20
/** What the feed is called, in its <title> and in each page's <link rel="alternate">. */
export const FEED_TITLE = 'Proof of Stock changelog'

const RELEASE_RE = /^## \[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})\s*$/
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/** Is this a day that exists on the calendar (2026-02-30 and 2026-13-01 are not)? Never throws: a month past 12 is an
 *  invalid Date, and toISOString() of one throws (#740 review), so the time is read as a number first. */
export const realDay = (/** @type {string} */ d) => {
  if (!DAY_RE.test(d)) return false
  const t = Date.parse(d + 'T00:00:00Z')
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d
}

/**
 * @typedef {{ version: string, date: string, heading: string, body: string }} Release
 */

/**
 * The dated releases of a changelog, in the order it lists them (newest first, as Keep a Changelog writes it). A
 * heading whose day does not exist is not a release here. `body` is the markdown under the heading, up to the next one;
 * a `## ` line inside a fenced code block (``` or ~~~) is the body's text, never a heading (#740 review).
 * @param {string} md
 * @returns {Release[]}
 */
export function changelogReleases (md) {
  /** @type {Release[]} */
  const out = []
  /** @type {Release | null} */
  let cur = null
  /** @type {string[]} */
  let lines = []
  /** The fence that opened the code block we are in ('```' or '~~~'), or null outside one. */
  /** @type {string | null} */
  let fence = null
  const close = () => { if (cur) out.push({ ...cur, body: lines.join('\n').trim() }); cur = null; lines = [] }
  for (const line of String(md).split(/\r?\n/)) {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (f && (fence === null || (f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]))) fence = fence === null ? f[1] : null
    else if (fence === null && line.startsWith('## ')) {
      close()
      const m = line.match(RELEASE_RE)
      if (m && realDay(m[2])) cur = { version: m[1], date: m[2], heading: line.slice(3).trim(), body: '' }
      continue
    }
    if (cur) lines.push(line)
  }
  close()
  return out
}

/** Text for XML: &, < and > escaped, and the characters XML 1.0 cannot hold dropped. */
export function xmlText (/** @type {string} */ s) {
  // eslint-disable-next-line no-control-regex
  return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/[&<>"]/g, (c) => (/** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }))[c])
}

/** The anchor of a release's heading on the changelog page. */
export const releaseAnchor = (/** @type {Release} */ r) => slug(r.heading)

/**
 * The Atom feed of the changelog's releases, newest first, at most `entries`, none dated after `today`. Null when no
 * release is left to show: the route then answers 404, never an empty feed that says "nothing has ever changed".
 * @param {{ md: string, site: string, today: string, entries?: number }} p
 *   `site` is the public origin with its path (https://proofofstock.com); `today` is the server's day, YYYY-MM-DD.
 * @returns {string | null}
 */
export function changelogAtom ({ md, site, today, entries = FEED_ENTRIES }) {
  const shown = changelogReleases(md).filter((r) => r.date <= today).slice(0, Math.max(0, entries))
  if (!shown.length) return null
  const page = `${site}/docs/changelog.md`
  const at = (/** @type {string} */ d) => `${d}T00:00:00Z`
  const updated = shown.map((r) => r.date).sort().at(-1) ?? shown[0].date
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">',
    `  <id>${xmlText(page)}</id>`,
    `  <title>${xmlText(FEED_TITLE)}</title>`,
    '  <subtitle>Every release of Proof of Stock: what was added, changed and fixed.</subtitle>',
    `  <link rel="self" type="application/atom+xml" href="${xmlText(site + FEED_PATH)}"/>`,
    `  <link rel="alternate" type="text/html" href="${xmlText(page)}"/>`,
    `  <updated>${at(updated)}</updated>`,
    `  <author><name>Proof of Stock</name><uri>${xmlText(site + '/')}</uri></author>`,
    ...shown.map((r) => [
      '  <entry>',
      `    <id>${xmlText(page + '#' + releaseAnchor(r))}</id>`,
      `    <title>${xmlText('Proof of Stock ' + r.version)}</title>`,
      `    <link rel="alternate" type="text/html" href="${xmlText(page + '#' + releaseAnchor(r))}"/>`,
      `    <updated>${at(r.date)}</updated>`,
      `    <published>${at(r.date)}</published>`,
      `    <content type="text">${xmlText(r.body || `Release ${r.version}.`)}</content>`,
      '  </entry>',
    ].join('\n')),
    '</feed>',
    '',
  ].join('\n')
}
