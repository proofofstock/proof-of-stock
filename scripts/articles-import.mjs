#!/usr/bin/env node
// @ts-check
// scripts/articles-import.mjs: an editor's draft in, the site's article file out (apps/articles/<slug>.md, served at
// /articles/<slug> by apps/stocks-articles.mjs).
//
// A draft has front matter (slug, title, meta_description or description, and perhaps an editor_note; with no
// description, its first paragraph stands in), its text under
// one "# " heading, and the parts that are only for its editors: numbered source markers ([n1], [n2b]), editor notes
// (a quoted block or a paragraph that starts "EDITOR NOTE", any case) and its internal sources section (a "Sources"
// heading to the next heading of its level or the end). This keeps the text and drops those parts, then refuses to
// write anything that still carries one (LEAKS), a Cyrillic letter, an en or em dash, the word "checker", or a second
// top heading.
//
// The file it writes keeps the day the article was first published, and its "updated" day moves only when the text
// changed. An editor note that names the pull request of a REQUIREMENTS entry (#769) gives the article that
// requirement, so it waits for that code; a file that already has one keeps it, and --requires sets one by hand.
//
// Run: node scripts/articles-import.mjs <draft.md> ... [--date YYYY-MM-DD] [--out dir] [--requires key] [--check]
//   each draft by its file: never a directory, which may hold drafts not meant for the site;
//   --date   the day to write as updated (and as published for a new article); today in UTC by default;
//   --out    where the article files go; apps/articles/ by default;
//   --check  write nothing, say what would change, exit 1 on any problem.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFrontMatter, readArticle, articleLeaks, leadDescription, REQUIREMENTS, ARTICLES_DIR } from '../apps/stocks-articles.mjs'

const SITE_SUFFIX = ' · Proof of Stock'
const BAD_CHARS = /[\u0400-\u04FF\u2013\u2014]/
const CHECKER = /checker/i

/**
 * @typedef {object} Imported
 * @property {string} slug
 * @property {string} h1
 * @property {string} title
 * @property {string} description
 * @property {string} body       the markdown under the heading, the internal parts dropped
 * @property {number[]} prs      pull requests named in the draft's editor notes
 * @property {string[]} problems what keeps it from being written
 */

/**
 * Is this line the start of an editor note?
 * @param {string} line
 */
const notesStart = (line) => /^\s*(>\s*)?[*_]*\s*editor[\s_-]*note\b/i.test(line)

/**
 * A draft as the article it becomes.
 * @param {string} text
 * @returns {Imported}
 */
export function importDraft (text) {
  const { meta, body } = parseFrontMatter(text)
  /** @type {number[]} */
  const prs = []
  /** @type {string[]} */
  const problems = []
  const notes = [meta.editor_note || '']
  const lines = body.split('\n')
  /** @type {string[]} */
  const kept = []
  let fence = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const f = /^\s*(```|~~~)/.exec(line)
    if (f) { fence = fence === f[1] ? null : fence || f[1]; kept.push(line); continue }
    if (fence) { kept.push(line); continue }
    // The internal sources section: its heading to the next heading of the same level or higher, or the end.
    const h = /^(#{1,6})\s+Sources\b/i.exec(line)
    if (h) {
      let j = i + 1
      for (; j < lines.length; j++) { const n = /^(#{1,6})\s/.exec(lines[j]); if (n && n[1].length <= h[1].length) break }
      i = j - 1
      continue
    }
    // An editor note: a quoted block that starts with one, or a paragraph that does (to its blank line).
    if (notesStart(line)) {
      const quoted = /^\s*>/.test(line)
      let j = i
      for (; j < lines.length; j++) {
        if (quoted ? !/^\s*>/.test(lines[j]) : !lines[j].trim()) break
        notes.push(lines[j])
      }
      i = j - 1
      continue
    }
    kept.push(line)
  }
  for (const n of notes.join('\n').matchAll(/#(\d{2,6})\b/g)) if (!prs.includes(Number(n[1]))) prs.push(Number(n[1]))
  let md = kept.join('\n')
    // A source marker, with the space before it: "238 [n1] contracts" reads "238 contracts".
    .replace(/[ \t]*\[n\d+[a-z]?(?:\s*[,;-]\s*n?\d+[a-z]?)*\](?!\()/gi, '')
  // The heading: the first "# " line outside code.
  const hm = /^#\s+(.+?)\s*#*\s*$/m.exec(md.replace(/^(```|~~~)[\s\S]*?^\1/gm, (m) => m.replace(/^#/gm, ' ')))
  const h1 = hm ? hm[1].trim() : ''
  if (hm) md = md.slice(0, hm.index) + md.slice(hm.index + hm[0].length)
  md = md.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim() + '\n'
  const slug = meta.slug || ''
  const title = (meta.title || h1).trim()
  // No description in the draft: the first paragraph stands in, as the site would read it (leadDescription).
  const description = (meta.meta_description || meta.description || '').trim() || leadDescription(md)
  if (!h1) problems.push('no "# " heading')
  if (!slug) problems.push('no slug')
  if (!description) problems.push('no meta_description and no first paragraph')
  else if (description.length > 160) problems.push(`the description is ${description.length} characters, over 160`)
  const all = [title, description, md].join('\n')
  for (const l of articleLeaks(all)) problems.push(`still carries ${l}`)
  const bad = md.split('\n').map((l, i) => (BAD_CHARS.test(l) ? i + 1 : 0)).filter(Boolean)
  if (BAD_CHARS.test(title + description) || bad.length) problems.push(`a Cyrillic letter or an en or em dash${bad.length ? ` (body lines ${bad.slice(0, 8).join(', ')})` : ''}`)
  if (CHECKER.test(all)) problems.push('the word "checker"')
  return { slug, h1, title: title.endsWith(SITE_SUFFIX) ? title : title + SITE_SUFFIX, description, body: md, prs, problems }
}

/**
 * The article file's text.
 * @param {{ slug: string, h1: string, title: string, description: string, published: string, updated: string, requires: string|null, body: string }} a
 */
export function articleFile (a) {
  const q = (/** @type {string} */ v) => JSON.stringify(v)
  return ['---', `slug: ${a.slug}`, `h1: ${q(a.h1)}`, `title: ${q(a.title)}`, `description: ${q(a.description)}`,
    `published: ${a.published}`, `updated: ${a.updated}`, ...(a.requires ? [`requires: ${a.requires}`] : []), '---', '', a.body].join('\n')
}

/**
 * Import one draft against what the output directory holds.
 * @param {string} text
 * @param {{ outDir: string, date: string, requires?: string|null }} o
 * @returns {{ slug: string, file: string|null, text: string|null, changed: boolean, requires: string|null, problems: string[] }}
 */
export function importOne (text, { outDir, date, requires = null }) {
  const d = importDraft(text)
  // The slug names the file: checked before it is joined to a path, so no draft writes outside the directory.
  const file = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(d.slug) ? path.join(outDir, `${d.slug}.md`) : null
  if (d.slug && !file) return { slug: d.slug, file: null, text: null, changed: false, requires: null, problems: [...d.problems, `the slug ${JSON.stringify(d.slug)} is not lower-case words joined by dashes`] }
  /** @type {{ meta: Record<string, string>, body: string }|null} */
  let old = null
  if (file && fs.existsSync(file)) old = parseFrontMatter(fs.readFileSync(file, 'utf8'))
  const byPr = Object.keys(REQUIREMENTS).find((k) => d.prs.includes(REQUIREMENTS[k].pr)) || null
  const req = requires || (old && old.meta.requires) || byPr
  const problems = [...d.problems]
  if (req && !Object.hasOwn(REQUIREMENTS, req)) problems.push(`unknown requirement ${req}`)
  const unknownPrs = d.prs.filter((n) => !Object.values(REQUIREMENTS).some((r) => r.pr === n))
  if (unknownPrs.length) problems.push(`its editor note names #${unknownPrs.join(', #')}, which no requirement covers: add one to REQUIREMENTS or pass --requires`)
  if (problems.length) return { slug: d.slug, file, text: null, changed: false, requires: req, problems }
  const sameText = Boolean(old && old.body.trim() === d.body.trim() && old.meta.h1 === d.h1 && old.meta.title === d.title && old.meta.description === d.description)
  const published = (old && old.meta.published) || date
  const updated = sameText && old ? old.meta.updated : date
  const out = articleFile({ slug: d.slug, h1: d.h1, title: d.title, description: d.description, published, updated: updated < published ? published : updated, requires: req, body: d.body })
  // The same reader the site uses: a file it would not publish is never written.
  const back = readArticle(out)
  if (!back.article) return { slug: d.slug, file, text: null, changed: false, requires: req, problems: back.problems }
  const changed = !old || fs.readFileSync(/** @type {string} */ (file), 'utf8') !== out
  return { slug: d.slug, file, text: out, changed, requires: req, problems: [] }
}

/** @param {string[]} argv */
function main (argv) {
  /** @type {string[]} */
  const inputs = []
  let date = new Date().toISOString().slice(0, 10), outDir = fileURLToPath(ARTICLES_DIR), check = false
  /** @type {string|null} */
  let requires = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--date') date = argv[++i]
    else if (a === '--out') outDir = argv[++i]
    else if (a === '--requires') requires = argv[++i]
    else if (a === '--check') check = true
    else inputs.push(a)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !inputs.length) {
    console.error('usage: node scripts/articles-import.mjs <draft.md> ... [--date YYYY-MM-DD] [--out dir] [--requires key] [--check]')
    return 2
  }
  const drafts = inputs
  const dirs = drafts.filter((p) => fs.existsSync(p) && fs.statSync(p).isDirectory())
  if (dirs.length) { console.error(`name each draft file: ${dirs.join(', ')} is a directory, and a directory may hold drafts not meant for the site`); return 2 }
  let bad = 0
  /** @type {Set<string>} */
  const seen = new Set()
  for (const p of drafts) {
    const r = importOne(fs.readFileSync(p, 'utf8'), { outDir, date, requires })
    if (r.slug && seen.has(r.slug)) { bad++; console.log(`FAIL ${p}: slug ${r.slug} twice`); continue }
    seen.add(r.slug)
    if (r.problems.length) { bad++; console.log(`FAIL ${p}: ${r.problems.join('; ')}`); continue }
    const what = r.changed ? (check ? 'would write' : 'wrote') : 'unchanged'
    if (!check && r.changed && r.file && r.text != null) { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(r.file, r.text) }
    console.log(`ok   ${r.slug}: ${what} ${path.relative(process.cwd(), r.file || '')}${r.requires ? ` (waits for ${r.requires}, #${REQUIREMENTS[r.requires].pr})` : ''}`)
  }
  return bad ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)))
