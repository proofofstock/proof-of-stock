// @ts-check
// scripts/articles-import.test.mjs: the import of an editor's draft into an article file (scripts/articles-import.mjs)
// drops the draft's source markers, editor notes and internal sources section, refuses a result that still carries
// one, keeps the day an article was first published, and gives an article whose editor note names a known pull
// request the requirement that makes it wait for that code.
//
// All drafts here are synthetic. Run: node scripts/articles-import.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { importDraft, importOne } from './articles-import.mjs'
import { readArticle, articleLeaks, REQUIREMENTS } from '../apps/stocks-articles.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const SCRIPT = fileURLToPath(new URL('./articles-import.mjs', import.meta.url))
const [reqKey, req] = Object.entries(REQUIREMENTS)[0]

const DRAFT = [
  '---',
  'slug: a-synthetic-piece',
  'title: "A synthetic piece: how a draft becomes a page"',
  'meta_description: "A made-up article that exercises every part the import keeps and every part it drops."',
  'editor_note: Internal only.',
  '---',
  '',
  '> EDITOR NOTE (internal): a line for the editors only.',
  '> A second line of the same note.',
  '',
  '# A synthetic piece: how a draft becomes a page',
  '',
  'Some 12 [n1] things happened, and 3 [n2b] more [n3, n4].',
  '',
  'Editor note: a plain paragraph for the editors,',
  'on two lines.',
  '',
  '## A section',
  '',
  '| a | b |',
  '|---|---|',
  '| 1 [n5] | 2 |',
  '',
  '```bash',
  '# a shell comment, not a heading',
  'curl -s https://example.com/x',
  '```',
  '',
  '## Sources (internal, remove before publishing)',
  '',
  '- [n1] where the 12 came from, in a local report.',
  '- [n2b] and so on.',
  '',
].join('\n')

console.log('a draft')
{
  const d = importDraft(DRAFT)
  check('it reads with no problem', d.problems.length === 0, d.problems.join('; '))
  check('the heading, the title with the site after it, the description', d.h1 === 'A synthetic piece: how a draft becomes a page' && d.title === 'A synthetic piece: how a draft becomes a page · Proof of Stock' && d.description.startsWith('A made-up article'))
  check('no source marker, editor note or sources section is left', articleLeaks(d.body).length === 0 && !/\[n\d|editor|Sources|for the editors|where the 12/i.test(d.body), d.body)
  check('a marker goes with the space before it', d.body.includes('Some 12 things happened, and 3 more.') && d.body.includes('| 1 | 2 |'))
  check('the heading leaves the body; a "#" line in code stays', !/^# A synthetic/m.test(d.body) && d.body.includes('# a shell comment, not a heading'))
  check('no editor note names a pull request here', d.prs.length === 0)
}

console.log('refused')
{
  const leaky = importDraft(DRAFT.replace('## A section', 'A sentence that says EDITOR NOTE in the middle.\n\n## A section'))
  check('an editor note the import cannot cut out is refused, not written', leaky.problems.some((p) => /editor note/.test(p)))
  const dash = importDraft(DRAFT.replace('## A section', 'A dash \u2014 here.\n\n## A section'))
  check('an em dash is refused', dash.problems.some((p) => /dash/.test(p)))
  const word = importDraft(DRAFT.replace('## A section', 'A token ' + 'check' + 'er.\n\n## A section'))
  check('the word "checker" is refused', word.problems.some((p) => /checker/.test(p)))
  // Shapes the import does not cut out by design: refused, never written.
  for (const [shape, add] of [['an editors note', 'Editors note: for us.'], ['a note to the editor', 'Note to editor: check.'], ['a heading of internal sources', '## Internal sources\n\n- one'], ['a references heading', '## References\n\n- one'], ['a bold sources line', '**Sources**\n\n- one'], ['an HTML comment', '<!-- hidden -->'], ['a footnote', 'A claim.[^1]\n\n[^1]: a note.'], ['a local path', 'See C:/x/notes.md.']]) {
    const d = importDraft(DRAFT.replace('## A section', `${add}\n\n## A section`))
    check(`${shape} is refused`, d.problems.some((p) => /still carries/.test(p)), d.problems.join('; '))
  }
  const long = importDraft(DRAFT.replace(/meta_description: .*/, `meta_description: "${'x'.repeat(161)}"`))
  check('a description over 160 characters is refused', long.problems.some((p) => /160/.test(p)))
}

console.log('written')
{
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'articles-import-'))
  try {
    const first = importOne(DRAFT, { outDir: out, date: '2030-01-01' })
    check('a new article: published and updated on the day given, no requirement', first.problems.length === 0 && first.text && /published: 2030-01-01\nupdated: 2030-01-01\n---/.test(first.text) && !/requires:/.test(first.text))
    check('the file it writes is one the site reads', Boolean(first.text && readArticle(first.text).article))
    fs.writeFileSync(/** @type {string} */ (first.file), /** @type {string} */ (first.text))
    const same = importOne(DRAFT, { outDir: out, date: '2030-02-01' })
    check('the same text a month later: unchanged, its days kept', same.changed === false && /published: 2030-01-01\nupdated: 2030-01-01\n/.test(same.text || ''))
    const edited = importOne(DRAFT.replace('## A section', 'A new paragraph.\n\n## A section'), { outDir: out, date: '2030-02-01' })
    check('an edited text: published kept, updated moved', edited.changed && /published: 2030-01-01\nupdated: 2030-02-01\n/.test(edited.text || ''))
    const gated = importOne(DRAFT.replace('editor_note: Internal only.', `editor_note: Publish only after #${req.pr} is live.`), { outDir: out, date: '2030-02-01' })
    check(`an editor note naming #${req.pr} gives the article its requirement`, gated.requires === reqKey && new RegExp(`requires: ${reqKey}\\n`).test(gated.text || ''))
    const bad = importOne(DRAFT.replace('slug: a-synthetic-piece', 'slug: ../../outside'), { outDir: out, date: '2030-02-01' })
    check('a slug that is not lower-case words joined by dashes is refused before it names a file', bad.file === null && bad.text === null && bad.problems.some((p) => /slug/.test(p)) && !fs.existsSync(path.join(out, '..', '..', 'outside.md')))
    const other = importOne(DRAFT.replace('editor_note: Internal only.', 'editor_note: Publish only after #1 is live and #99999 too.'), { outDir: out, date: '2030-02-01' })
    check('an editor note naming a pull request no requirement covers is refused', other.problems.some((p) => /no requirement covers/.test(p)))
    // The command line: --check writes nothing; a directory is refused.
    const draft = path.join(out, 'draft.md')
    fs.writeFileSync(draft, DRAFT)
    const dest = path.join(out, 'dest')
    const dry = spawnSync(process.execPath, [SCRIPT, draft, '--out', dest, '--date', '2030-01-01', '--check'], { encoding: 'utf8' })
    check('--check says what it would write and writes nothing', dry.status === 0 && /would write/.test(dry.stdout) && !fs.existsSync(dest), dry.stdout + dry.stderr)
    const run = spawnSync(process.execPath, [SCRIPT, draft, '--out', dest, '--date', '2030-01-01'], { encoding: 'utf8' })
    check('run, it writes the article file by its slug', run.status === 0 && fs.existsSync(path.join(dest, 'a-synthetic-piece.md')), run.stdout + run.stderr)
    const dir = spawnSync(process.execPath, [SCRIPT, out, '--out', dest], { encoding: 'utf8' })
    check('a directory is refused: each draft is named', dir.status === 2 && /directory/.test(dir.stderr))
  } finally { fs.rmSync(out, { recursive: true, force: true }) }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const f of failures) console.log(f); process.exit(1) }
process.exit(0)
