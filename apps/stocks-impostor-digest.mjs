// @ts-check
// apps/stocks-impostor-digest.mjs: the weekly Impostor Report on the site, at /impostors/digest (owner, 22.12: the
// digest published on the site, not only as a post), with each issue at /impostors/digest/YYYY-MM-DD and an Atom feed
// at /impostors/digest.xml.
//
// ⚠ AN ISSUE IS ITS FILE. The digest script (scripts/outreach/impostor-digest.mjs --publish) writes each issue the owner
//   approved into one folder (STP_IMPOSTOR_DIGEST_DIR) as YYYY-MM-DD.json, its summary, and YYYY-MM-DD.png, its X card.
//   These pages render those files and nothing else: no figure is worked out at request time, no node is called, and a
//   week that was not published has no page. Publishing is a file appearing.
// ⚠ EVERY FIELD IS CHECKED, and an issue with one that is off is not shown (and logged), never shown in part: a page
//   must not publish a figure the digest itself would have refused.
// ⚠ NO FOLDER, NO ISSUE: an empty archive, never an error. A day in an address is a real day or a 404, never a path.
// English only. Our words and the figures only: no look-alike's own text is in an issue file.

import fs from 'node:fs'
import path from 'node:path'
import { siteBar, siteFoot } from './stocks-nav.mjs'
import { floor2, usd, count, dayWords, asOfWords, oldestTime, CHAIN_LABEL } from './impostor-digest-words.mjs'

/** @type {Record<string, string>} */
const HTML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = (/** @type {unknown} */ s) => String(s).replace(/[&<>"']/g, (c) => HTML_ESC[c])
const CHAINS = Object.keys(CHAIN_LABEL)
const TOP_RE = /^\$[A-Z0-9][A-Z0-9.-]{0,11}$/
/** An issue file over this is not one the script writes: not read. */
const MAX_ISSUE_BYTES = 64 * 1024
/** A card over this is not one the script draws: not served. */
const MAX_CARD_BYTES = 4 * 1024 * 1024
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** Whether bytes are a card this page serves: a PNG of a sane size. The script checks the same before it publishes. */
export const isCardBody = (/** @type {Buffer} */ b) => b.length >= PNG_SIGNATURE.length && b.length <= MAX_CARD_BYTES && b.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
/** The archive reads at most this many issue files, the newest by name: ten years of weeks. */
export const MAX_ISSUE_FILES = 520
/** The digest card's size as the script draws it (card-x.png): what og:image says. */
export const CARD_WIDTH = 1200
export const CARD_HEIGHT = 675
// Opened without following a link and without waiting on a pipe: a link or a FIFO in the folder is never read.
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)

/** A plain file, checked by lstat before the open (no link is followed) and by fstat after it (what was opened). */
const plain = (/** @type {fs.Stats} */ st) => st.isFile()

/**
 * A regular file's bytes, at most `cap`, or null: never a link, a pipe or a device (lstat before the open, fstat after
 * it), and never more than cap + 1 bytes read, whatever the size says. `head` reads only that many bytes.
 * @param {string} file
 * @param {number} cap
 * @param {number} [head]
 * @returns {{ body: Buffer, size: number } | null}
 */
export function readRegular (file, cap, head = cap) {
  if (!plain(fs.lstatSync(file))) return null
  const fd = fs.openSync(file, OPEN_FLAGS)
  try {
    const st = fs.fstatSync(fd)
    if (!plain(st)) return null
    // The cap is the bytes read, not the size said: a file that grows after fstat is still refused past it.
    const want = Math.min(head, cap) + 1
    const buf = Buffer.alloc(want)
    let n = 0
    for (let r; n < want && (r = fs.readSync(fd, buf, n, want - n, n)) > 0;) n += r
    if (n > cap) return null
    return { body: buf.subarray(0, Math.min(n, head)), size: st.size }
  } finally { fs.closeSync(fd) }
}
/** The feed carries the last year of issues. */
export const FEED_ISSUES = 52

export const DIGEST_TITLE = 'Impostor Report: the weekly digest'
export const DIGEST_DESCRIPTION = 'Each week, how many look-alike stock tokens pose as the issuers\' own on Base and Robinhood Chain, how many were flagged that week, and what likely real buyers paid for them. From our own archive, issue by issue.'
/** What the counts are, said under every issue. */
export const METHOD_LINE = 'A look-alike is a token on Base or Robinhood Chain that is not on its issuer\'s published list and copies a listed token\'s symbol, the issuer\'s naming or a company\'s name. "Flagged this week" counts those we first flagged in the 7 days before the issue\'s time. Every figure comes from our own archive of the chains, as the Impostor Report showed it at that time; buyer figures are lower bounds, rounded down.'

/** A real calendar day as YYYY-MM-DD, nothing else: an address that is not one is a 404, never a file name. */
/**
 * One issue as the page reads it: only these fields, each checked by issueOf.
 * @typedef {{ date: string, builtAt: string | null, generatedAt: string, boughtAsOf: string | null, read: string[],
 *   unread: string[], listed: number, week: number, buyers: number | null, realBuyers: number | null,
 *   realUsd: number | null, top: string[], card?: boolean }} Issue
 * @typedef {string | { text: string, href: string }} Part  a line's part: our words, or a figure that links its rows
 */

/** @param {unknown} s */
export function isIssueDay (s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const t = Date.parse(s + 'T00:00:00Z')
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s
}

const whole = (/** @type {unknown} */ x) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
const amount = (/** @type {unknown} */ x) => typeof x === 'number' && Number.isFinite(x) && x >= 0
const isTime = (/** @type {unknown} */ x) => typeof x === 'string' && Number.isFinite(Date.parse(x))

/**
 * One issue file's fields, each checked; null when any is off. Only these fields are kept.
 * @param {any} j     the parsed file
 * @param {string} day  the day its name gives
 * @returns {Issue | null}
 */
export function issueOf (j, day) {
  if (!isIssueDay(day) || !j || typeof j !== 'object' || j.date !== day || j.forced === true) return null
  const read = Array.isArray(j.read) ? j.read : null
  if (!read || !read.length || new Set(read).size !== read.length || !read.every((/** @type {unknown} */ c) => typeof c === 'string' && CHAINS.includes(c))) return null
  const unread = Array.isArray(j.unread) ? j.unread : []
  if (!unread.every((/** @type {unknown} */ c) => typeof c === 'string' && CHAINS.includes(c) && !read.includes(c))) return null
  if (!whole(j.listed) || !whole(j.week) || j.week > j.listed) return null
  if (!isTime(j.generatedAt) || (j.boughtAsOf != null && !isTime(j.boughtAsOf)) || (j.builtAt != null && !isTime(j.builtAt))) return null
  const opt = (/** @type {unknown} */ x, /** @type {(x: unknown) => boolean} */ ok) => /** @type {number | null | undefined} */ (x == null ? null : ok(x) ? x : undefined)
  const buyers = opt(j.buyers, whole), realBuyers = opt(j.realBuyers, whole), realUsd = opt(j.realUsd, amount)
  if (buyers === undefined || realBuyers === undefined || realUsd === undefined) return null
  if (buyers != null && realBuyers != null && realBuyers > buyers) return null
  const top = Array.isArray(j.top) ? [...new Set(j.top.filter((/** @type {unknown} */ t) => typeof t === 'string' && TOP_RE.test(t)))].slice(0, 3) : []
  return { date: day, builtAt: j.builtAt ?? null, generatedAt: j.generatedAt, boughtAsOf: j.boughtAsOf ?? null, read: [...read], unread: [...unread], listed: j.listed, week: j.week, buyers, realBuyers, realUsd, top }
}

/** The time an issue's figures are as of: the oldest of its list and of the buyers' counts it says. */
export const asOfOf = (/** @type {Issue} */ issue) => oldestTime([issue.generatedAt, issue.boughtAsOf])

/**
 * Every issue in the folder, newest first, each with whether its card is there. No folder (none published yet, or no
 * folder set) is an empty archive. A file that is not a whole, checked issue is left out and logged.
 * @param {string|null} dir
 * @param {{ log?: (s: string) => void }} [o]
 * @returns {{ issues: Issue[] }}
 */
export function readIssues (dir, { log = () => {} } = {}) {
  if (!dir) return { issues: [] }
  let names
  try { names = fs.readdirSync(dir) } catch (e) { const code = /** @type {NodeJS.ErrnoException} */ (e).code; if (code !== 'ENOENT') log(`[digest] the folder cannot be read: ${code || 'error'}`); return { issues: [] } }
  /** @type {Issue[]} */
  const issues = []
  const days = names.map((n) => (/^(\d{4}-\d{2}-\d{2})\.json$/.exec(n) || [])[1]).filter((d) => d && isIssueDay(d)).sort().reverse()
  if (days.length > MAX_ISSUE_FILES) log(`[digest] ${days.length} issue files: only the newest ${MAX_ISSUE_FILES} are read`)
  for (const day of days.slice(0, MAX_ISSUE_FILES)) {
    const name = `${day}.json`
    try {
      const got = readRegular(path.join(dir, name), MAX_ISSUE_BYTES)
      if (!got) { log(`[digest] ${name} is too large or not a plain file: not shown`); continue }
      const issue = issueOf(JSON.parse(got.body.toString('utf8')), day)
      if (!issue) { log(`[digest] ${name} is not a whole issue: not shown`); continue }
      issues.push({ ...issue, card: hasCard(dir, day) })
    } catch (e) { log(`[digest] ${name} cannot be read: not shown`) }
  }
  return { issues: issues.sort((a, b) => (a.date < b.date ? 1 : -1)) }
}

/** An issue's X card as published beside it, or null: a PNG of a sane size, by a checked day only. */
/**
 * @param {string | null} dir
 * @param {string} day
 * @returns {Buffer | null}
 */
export function cardOf (dir, day) {
  if (!dir || !isIssueDay(day)) return null
  try {
    const got = readRegular(path.join(dir, `${day}.png`), MAX_CARD_BYTES)
    return got && isCardBody(got.body) ? got.body : null
  } catch (_) { return null }
}

/** Whether an issue's card is there, by its size and signature only: the listing never reads a whole card. */
const hasCard = (/** @type {string} */ dir, /** @type {string} */ day) => {
  try {
    const got = readRegular(path.join(dir, `${day}.png`), MAX_CARD_BYTES, PNG_SIGNATURE.length)
    return Boolean(got && got.body.equals(PNG_SIGNATURE))
  } catch (_) { return false }
}

const longDay = (/** @type {string} */ d) => `${dayWords(d)}, ${d.slice(0, 4)}`
/** "Impostor Report, week to Dec 22, 2026". */
export const issueTitle = (/** @type {Issue} */ issue) => `Impostor Report, week to ${longDay(issue.date)}`
const chainsWords = (/** @type {string[]} */ cs) => cs.map((c) => CHAIN_LABEL[c] || c).join(' and ')

/**
 * An issue's lines: each a list of parts, a string or { text, href } (href relative to the site's root). The page links
 * them; the feed and the description read the text only. The same words as the post.
 */
/**
 * @param {Issue} issue
 * @returns {Part[][]}
 */
export function issueLines (issue) {
  const rows = issue.read.length === 1 ? `impostors?chain=${encodeURIComponent(issue.read[0])}` : 'impostors'
  /** @type {Part[][]} */
  const lines = [
    [{ text: `${count(issue.listed)} look-alike stock tokens`, href: rows }, ` on ${chainsWords(issue.read)}, `, { text: `${count(issue.week)} flagged this week`, href: rows }, '; none authorized by their issuers.'],
  ]
  if (issue.realBuyers != null && issue.realUsd != null && issue.realBuyers > 1 && issue.realUsd >= 1) {
    lines.push([{ text: `${count(floor2(issue.realBuyers))}+ likely real buyers paid ${usd(issue.realUsd)}+`, href: rows }, ' for them.'])
  }
  if (issue.top.length) lines.push(['Most copied: ', ...issue.top.flatMap((t, i) => [...(i ? [' '] : []), { text: t, href: 'impostors?sort=reach' }]), '.'])
  if (issue.unread.length) lines.push([`${chainsWords(issue.unread)}: not read that week, not counted.`])
  return lines
}
const lineText = (/** @type {Part[]} */ parts) => parts.map((p) => (typeof p === 'string' ? p : p.text)).join('')
const lineHtml = (/** @type {Part[]} */ parts, /** @type {string} */ root) => parts.map((p) => (typeof p === 'string' ? esc(p) : `<a href="${esc(root + p.href)}">${esc(p.text)}</a>`)).join('')
/** An issue in plain sentences: the description, the feed's summary. */
export const issueText = (/** @type {Issue} */ issue) => issueLines(issue).map(lineText).join(' ')

/**
 * @param {Issue} issue
 * @param {string} root
 * @param {{ h?: string, titled?: boolean }} [o]
 */
function issueBody (issue, root, { h = 'h2', titled = true } = {}) {
  const at = asOfOf(issue)
  return `${titled ? `<${h}><a href="${esc(root)}impostors/digest/${esc(issue.date)}">${esc(issueTitle(issue))}</a></${h}>` : ''}
    <p class="st-note">As of <time datetime="${esc(at)}">${esc(asOfWords(at, new Date(at).toISOString().slice(0, 10)))} on ${esc(longDay(new Date(at).toISOString().slice(0, 10)))}</time>.</p>
    <ul class="dg-lines">
${issueLines(issue).map((l) => `      <li>${lineHtml(l, root)}</li>`).join('\n')}
    </ul>
    ${issue.card ? `<p><img class="dg-card" src="${esc(root)}impostors/digest/${esc(issue.date)}.png" width="1200" height="675" alt="${esc(issueTitle(issue) + ': ' + issueText(issue))}" loading="lazy"></p>` : ''}`
}

/** @typedef {{ css: string, docsCss: string, beacon?: string }} Assets */
/**
 * @param {{ root: string, title: string, description: string, crumbs: { name: string, href?: string }[], body: string, assets: Assets, feed: string }} p
 */
function shell ({ root, title, description, crumbs, body, assets, feed }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <meta name="theme-color" content="#050608">
  <link rel="stylesheet" href="${esc(root + assets.css)}">
  <link rel="stylesheet" href="${esc(root + assets.docsCss)}">
  <link rel="alternate" type="application/atom+xml" title="${esc(DIGEST_TITLE)}" href="${esc(feed)}">
  ${assets.beacon ? `<script src="${esc(root + assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx">
  ${siteBar({ current: null, root })}
  <main class="nw-main tk-main gd-main">
    <nav class="tk-crumbs" aria-label="Breadcrumb">${crumbs.map((c, i) => (i === crumbs.length - 1 ? `<span aria-current="page">${esc(c.name)}</span>` : `<a href="${esc(c.href)}">${esc(c.name)}</a>`)).join(' › ')}</nav>
${body}
    <p class="nw-never">${esc(METHOD_LINE)}</p>
  </main>
  ${siteFoot({ root })}
</body>
</html>`
}

/**
 * /impostors/digest: the newest issue in full, then every earlier one, newest first.
 * @param {{ issues: Issue[], assets: Assets, feedUrl: string }} p
 */
export function digestIndexPage ({ issues, assets, feedUrl }) {
  const root = '../'
  const [latest, ...older] = issues
  const body = `    <h1>${esc(DIGEST_TITLE)}</h1>
    <p class="tk-answer">Every week, the Impostor Report in figures: the look-alike stock tokens on the list, those flagged that week, and what likely real buyers paid for them. Each figure links to the rows on the <a href="${root}impostors">Impostor Report</a>. Subscribe with the <a href="${esc(feedUrl)}">Atom feed</a>.</p>
${latest ? `    <section class="dg-latest">
    ${issueBody(latest, root)}
    </section>` : '    <p>No issue has been published yet.</p>'}
${older.length ? `    <section>
      <h2>Earlier issues</h2>
      <ul class="gd-list">
${older.map((i) => `        <li><a href="${root}impostors/digest/${esc(i.date)}"><b>${esc(issueTitle(i))}</b></a><span class="nw-sub">${esc(lineText(issueLines(i)[0]))}</span></li>`).join('\n')}
      </ul>
    </section>` : ''}`
  return shell({ root, title: DIGEST_TITLE, description: DIGEST_DESCRIPTION, assets, feed: feedUrl, body,
    crumbs: [{ name: 'Proof of Stock', href: root }, { name: 'Impostors', href: `${root}impostors` }, { name: 'Weekly digest' }] })
}

/**
 * /impostors/digest/YYYY-MM-DD: one issue, with the issues before and after it.
 * @param {{ issue: Issue, newer?: Issue | null, older?: Issue | null, assets: Assets, feedUrl: string }} p
 */
export function digestIssuePage ({ issue, newer = null, older = null, assets, feedUrl }) {
  const root = '../../'
  const nav = [older ? `<a href="${esc(older.date)}" rel="prev">← ${esc(longDay(older.date))}</a>` : '', newer ? `<a href="${esc(newer.date)}" rel="next">${esc(longDay(newer.date))} →</a>` : ''].filter(Boolean).join(' · ')
  const body = `    <h1>${esc(issueTitle(issue))}</h1>
    ${issueBody(issue, root, { titled: false })}
    <p class="gd-related"><a href="${root}impostors/digest">Every issue</a>${nav ? ` · ${nav}` : ''}</p>`
  return shell({ root, title: `${issueTitle(issue)} · Proof of Stock`, description: issueText(issue), assets, feed: feedUrl, body,
    crumbs: [{ name: 'Proof of Stock', href: root }, { name: 'Impostors', href: `${root}impostors` }, { name: 'Weekly digest', href: `${root}impostors/digest` }, { name: longDay(issue.date) }] })
}

/** @type {Record<string, string>} */
const XML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }
const xml = (/** @type {unknown} */ s) => String(s).replace(/[&<>"']/g, (c) => XML_ESC[c])
const isoOf = (/** @type {string | number} */ t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z')

/**
 * /impostors/digest.xml: the issues as an Atom feed (RFC 4287), newest first. `updated` is the newest issue's time, or
 * `since` (the site's release day) with none, so the feed changes only when an issue appears.
 * @param {{ issues: Issue[], site: string, since: string }} p
 */
export function digestFeed ({ issues, site, since }) {
  const home = `${site}/impostors/digest`
  const timeOf = (/** @type {Issue} */ i) => isoOf(i.builtAt || i.generatedAt)
  const updated = issues.length ? timeOf(issues[0]) : isoOf(Date.parse(since + 'T00:00:00Z'))
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">
  <title>${xml(DIGEST_TITLE)}</title>
  <subtitle>${xml(DIGEST_DESCRIPTION)}</subtitle>
  <id>${xml(home)}</id>
  <link rel="self" type="application/atom+xml" href="${xml(home)}.xml"/>
  <link rel="alternate" type="text/html" href="${xml(home)}"/>
  <updated>${updated}</updated>
  <author><name>Proof of Stock</name><uri>${xml(site)}/</uri></author>
${issues.slice(0, FEED_ISSUES).map((i) => `  <entry>
    <title>${xml(issueTitle(i))}</title>
    <id>${xml(home)}/${i.date}</id>
    <link rel="alternate" type="text/html" href="${xml(home)}/${i.date}"/>
    <published>${timeOf(i)}</published>
    <updated>${timeOf(i)}</updated>
    <summary type="text">${xml(issueText(i))}</summary>
  </entry>`).join('\n')}
</feed>
`
}
