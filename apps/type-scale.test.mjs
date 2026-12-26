// apps/type-scale.test.mjs: one type scale for every public page (owner, 09.12: /agent-test reads best, "large fonts
// and everything clear", so every page takes its sizes). The scale is written once, as --fs-* steps in style.css's
// :root; a page stylesheet names a step and never a size of its own, so the pages cannot drift apart again. Page
// widths are two, --w-text and --w-wide, by what a page holds.
//
// Run: node apps/type-scale.test.mjs
import fs from 'node:fs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const dir = new URL('./stocks-web/', import.meta.url)
const read = (p) => fs.readFileSync(new URL(p, dir), 'utf8')
const uncomment = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const sheets = fs.readdirSync(dir).filter((f) => f.endsWith('.css')).sort()
const css = Object.fromEntries(sheets.map((f) => [f, uncomment(read(f))]))

// The scale block: style.css's first :root, the only place a size is written.
const root = (css['style.css'].match(/:root \{[^}]*\}/) || [''])[0]
const steps = Object.fromEntries([...root.matchAll(/(--fs-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
const px = (v) => /^[\d.]+rem$/.test(v) ? parseFloat(v) * 16 : /^[\d.]+px$/.test(v) ? parseFloat(v) : NaN

console.log('the scale is written once, from /agent-test')
check('style.css :root holds the scale', Object.keys(steps).length >= 12, Object.keys(steps).join(','))
const want = { '--fs-sm': 13, '--fs-table': 13, '--fs-code': 13, '--fs-body': 15, '--fs-h3': 17, '--fs-lead': 17, '--fs-h2': 26, '--fs-h1': 32 }
check('its steps are /agent-test\'s: body 15, secondary 13, tables and code 13, lede and h3 17, h2 26, h1 32',
  Object.entries(want).every(([k, v]) => px(steps[k] || '') === v), JSON.stringify(steps))
check('the steps go up and never down: 2xs < xs < sm < md < body < h3 < h2 < h1',
  ['--fs-2xs', '--fs-xs', '--fs-sm', '--fs-md', '--fs-body', '--fs-h3', '--fs-h2', '--fs-h1'].map((k) => px(steps[k] || '')).every((v, i, a) => i === 0 || v > a[i - 1]))
check('a headline step grows with the window between a floor and a ceiling', /^clamp\(2rem, [\d.]+vw, 3\.25rem\)$/.test(steps['--fs-hero'] || ''), steps['--fs-hero'])
check('steps are rem, on the browser\'s own 16px, so a reader\'s larger default font enlarges every page',
  Object.entries(steps).every(([, v]) => !/px/.test(v)) && !/(^|[\s;{])html\s*\{[^}]*font(-size)?:/.test(css['style.css']))
const phoneRoot = (css['style.css'].match(/@media \(max-width: 760px\) \{\s*:root \{[^}]*\}/) || [''])[0]
check('on a phone the large steps step down in :root alone: h2 22', /--fs-h2: 1\.375rem;/.test(phoneRoot), phoneRoot)

console.log('no page stylesheet writes a size of its own')
const decls = []
for (const [f, text] of Object.entries(css)) {
  const body = f === 'style.css' ? text.replace(root, '').replace(phoneRoot, '') : text
  for (const m of body.matchAll(/(?:^|[;{\s])(font(?:-size)?)\s*:\s*([^;}]*)/g)) decls.push([f, m[1], m[2].trim()])
}
// A size is a step (var(--fs-*)), inherit, 0 (text hidden for a ::after label) or relative to the parent (em, %).
const raw = decls.filter(([, , v]) => /\d(\.\d+)?(px|rem|pt|vw|vh)\b|clamp\(/.test(v.replace(/var\(--fs-[\w-]+\)/g, '')))
check('every font size in every page stylesheet is a step of the scale', decls.length > 300 && raw.length === 0,
  raw.slice(0, 8).map(([f, p, v]) => `${f} ${p}: ${v}`).join(' ;; '))
const named = new Set(decls.flatMap(([, , v]) => [...v.matchAll(/var\((--fs-[\w-]+)\)/g)].map((m) => m[1])))
const unknown = [...named].filter((k) => !(k in steps))
check('every step a page names is in the scale: a misspelt one would fall back to the browser\'s default', named.size > 8 && unknown.length === 0, unknown.join(','))

console.log('pages rendered by the server bring no sizes of their own')
const pagesDir = new URL('./', import.meta.url)
const pageMods = fs.readdirSync(pagesDir).filter((f) => /^stocks-.*\.mjs$/.test(f) && !f.endsWith('.test.mjs'))
// font-size= on an <svg> <text> (a badge, a share card) is a drawing's own unit, not page type.
// The widget's frame (stocks-widget.mjs) is no page of this site: it is drawn inside other sites' pages, loads no file
// of ours and carries its one style inline, pinned by hash in its own CSP. It has its own type, on its own scale.
const FRAMES = new Set(['stocks-widget.mjs'])
const inline = pageMods.filter((f) => !FRAMES.has(f) && /style="[^"]*font|<style[\s>]/.test(fs.readFileSync(new URL(f, pagesDir), 'utf8')))
check('no page template carries an inline font style or a <style> block', pageMods.length > 10 && inline.length === 0, inline.join(','))

console.log('docs prose: one step larger, on purpose')
const docs = css['docs.css']
const raws = read('docs.css')
check('docs prose is the --fs-prose step, above body', /\.prose \{ --measure: [\d.]+em; max-width: \d+px; color: var\(--soft\); font: var\(--fs-prose\)\/1\.65 var\(--sans\); \}/.test(docs) && px(steps['--fs-prose'] || '') > px(steps['--fs-body'] || ''))
check('...and the stylesheet says why', /\/\*[^*]*long reading[\s\S]*?\*\/\s*\.prose \{ --measure/.test(raws))

console.log('two page widths')
const widths = { 'style.css': ['.hero', '.term', '.dry', '.tape', '.board', '.faq', '.foot'], 'docs.css': ['.st-main', '.hs-main', '.ap-main', '.nw-main'], 'impostors.css': ['.ir'], 'demo.css': ['.dm-main'], 'lab.css': ['.lb-main'] }
const off = []
for (const [f, sels] of Object.entries(widths)) {
  for (const s of sels) {
    const rule = (css[f].match(new RegExp('(^|\\n)' + s.replace('.', '\\.') + ' \\{[^}]*\\}')) || [''])[0]
    if (!/max-width: var\(--w-(text|wide)\)/.test(rule)) off.push(`${f} ${s}`)
  }
}
check('every page column is --w-text or --w-wide', off.length === 0, off.join(','))
check('the two widths are written once, in :root', /--w-text: \d+px;/.test(root) && /--w-wide: \d+px;/.test(root))
check('the table pages take the wide one: /now and /token, /impostors, /api, /demo (24.12)', /\.nw-main \{ max-width: var\(--w-wide\)/.test(docs) && /\.ir \{[^}]*max-width: var\(--w-wide\)/.test(css['impostors.css']) && /\.ap-main \{ max-width: var\(--w-wide\)/.test(docs) && /\.dm-main \{ max-width: var\(--w-wide\)/.test(css['demo.css']))
check('the text pages take the narrow one below 761px (the wide column from there, apps/page-edges.test.mjs): /status, /history', /\.st-main \{ max-width: var\(--w-text\)/.test(docs) && /\.hs-main \{ max-width: var\(--w-text\)/.test(docs))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
