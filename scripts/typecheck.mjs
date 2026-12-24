#!/usr/bin/env node
// @ts-check
// scripts/typecheck.mjs: the one type check of the repository's JavaScript. No build and nothing emitted: tsc reads
// the JSDoc types and reports.
//
// A TypeScript module (.ts, .mts, .cts; not a .d.ts) is typed by what it is and always checked. A JavaScript file opts
// in with `// @ts-check` on its first line (on the second after a shebang). The list is found by scanning
// the tree, never kept by hand, so a file that opts in is checked from the commit that adds the line. Two groups, each
// with its own config: the site's browser scripts (apps/stocks-web/*.js, tsconfig.browser.json: DOM, no modules) and
// everything else (tsconfig.json: Node, ES modules). tsc runs once per group, on exactly the opted-in files; a file
// they import without the line is read for its types and not reported.
//
// scripts/typecheck.test.mjs runs this in the suite (POS_TYPES_TEST=required in CI makes a missing typescript a
// failure, not a skip). Which modules must opt in is scripts/ts-ratchet.mjs.
//
// Run: node scripts/typecheck.mjs            check both groups, exit 1 on any error
//      node scripts/typecheck.mjs --list     print the files each group checks
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
// Fixtures may be wrong on purpose; node_modules and dot-directories (other checkouts, tooling) are never ours.
const SKIP_PATHS = new Set(['tests/fixtures'])

/**
 * The files the root .gitignore names by their full path, such as evm/core/stocks/x402.mjs: host files, copied in beside
 * a checkout by hand and never tracked. CI never has them, so the scan leaves them out too, or a host's tree would fail
 * where CI passed (the 23.12 deploy gate). A deploy tree has no .git, so this reads .gitignore itself rather than asking
 * git. Only a plain path counts: a glob, a directory, or a bare name matched anywhere is left to git, and a later
 * `!path` takes the path back.
 * @param {string} root
 * @returns {Set<string>}
 */
export function ignoredPaths (root) {
  /** @type {Set<string>} */
  const out = new Set()
  let text = ''
  try { text = fs.readFileSync(path.join(root, '.gitignore'), 'utf8') } catch { return out }
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim()
    const back = line.startsWith('!')
    const p = (back ? line.slice(1) : line).replace(/^\//, '')
    if (!p || line.startsWith('#') || p.endsWith('/') || /[*?[\\]/.test(p) || !p.includes('/')) continue
    if (back) out.delete(p)
    else out.add(p)
  }
  return out
}

/**
 * Does this source opt in: `// @ts-check` on its first line, or on the second after a shebang, and no `@ts-nocheck`
 * in the comments that open the file, in any letter case (tsc reads pragma names so). tsc obeys a `// @ts-nocheck`
 * there over the `// @ts-check` above it and reports nothing, so a file that says both is not typed.
 * @param {string} text
 * @returns {boolean}
 */
export function optsIn (text) {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const body = t.startsWith('#!') ? t.slice(t.indexOf('\n') + 1) : t
  // The marker itself is the one spelling this repository writes: another case is not counted, which only ever asks
  // for more (the ratchet names the file), never lets one through.
  return body.startsWith('// @ts-check\n') && !/@ts-nocheck/i.test(openingComments(body))
}

/**
 * The comments a source opens with: line and block comments and blank lines, up to its first code.
 * @param {string} body
 */
export function openingComments (body) {
  // Whitespace as tsc counts it between comments: JavaScript's, and also U+0085 and U+200B.
  const m = /^(?:[\s\u0085\u200B]+|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))*/.exec(body)
  return m ? m[0] : ''
}

/**
 * Every .mjs, .js and .cjs file below `root`, as a repository path with forward slashes, sorted.
 * @param {string} root
 * @param {string[]} [dirs] top-level directories to walk; all of them when left out
 * @returns {string[]}
 */
export const jsFiles = (root, dirs) => filesBelow(root, /\.(?:mjs|cjs|js)$/, dirs)

/**
 * Every TypeScript module below `root` (.ts, .mts, .cts), declaration files (.d.ts) left out: they type a package's
 * JavaScript and are read by tsc through it.
 * @param {string} root
 * @param {string[]} [dirs]
 * @returns {string[]}
 */
export const tsFiles = (root, dirs) => filesBelow(root, /\.[cm]?ts$/, dirs).filter((p) => !/\.d\.[cm]?ts$/.test(p))

/**
 * @param {string} root
 * @param {RegExp} name
 * @param {string[]} [dirs]
 * @returns {string[]}
 */
function filesBelow (root, name, dirs) {
  /** @type {string[]} */
  const out = []
  const ignored = ignoredPaths(root)
  /** @param {string} rel */
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      const p = rel ? `${rel}/${e.name}` : e.name
      if (SKIP_PATHS.has(p) || ignored.has(p)) continue
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && name.test(e.name)) out.push(p)
    }
  }
  for (const d of dirs || ['']) if (d === '' || fs.existsSync(path.join(root, d))) walk(d)
  return out.sort()
}

/** The site's service worker: its globals are a worker's, not a page's, and no config here types them yet. */
export const SERVICE_WORKER = /** @type {string} */ ('apps/stocks-web/sw.js')

/**
 * Is this repository path one of the site's browser scripts (the service worker is not one)?
 * @param {string} p
 */
export const isBrowserScript = (p) => /^apps\/stocks-web\/[^/]+\.js$/.test(p) && p !== SERVICE_WORKER

/**
 * The opted-in files of each group, and the ones that opt in where no config can check them (the service worker):
 * those are refused, never left out unsaid.
 * @param {string} [root]
 * @returns {{ node: string[], browser: string[], unchecked: string[] }}
 */
export function typedFiles (root = ROOT) {
  const js = jsFiles(root).filter((p) => optsIn(fs.readFileSync(path.join(root, p), 'utf8')))
  const unchecked = js.filter((p) => p === SERVICE_WORKER)
  const own = js.filter((p) => !unchecked.includes(p))
  return { node: [...own.filter((p) => !isBrowserScript(p)), ...tsFiles(root)].sort(), browser: own.filter(isBrowserScript), unchecked }
}

/** @returns {string | null} the installed tsc, or null when typescript is not installed (a production install) */
export function tscPath (root = ROOT) {
  const p = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  return fs.existsSync(p) ? p : null
}

/**
 * Run tsc with `config` on exactly `files`: a throwaway config extends it and names them. Removed afterwards.
 * @param {string} tsc
 * @param {string} config absolute path of the config to extend
 * @param {string[]} files absolute paths
 * @returns {{ ok: boolean, output: string }}
 */
export function runTsc (tsc, config, files) {
  if (!files.length) return { ok: true, output: '' }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-typecheck-'))
  try {
    const project = path.join(dir, 'tsconfig.json')
    fs.writeFileSync(project, JSON.stringify({ extends: config, files, include: [] }))
    // tsc turns on Node's compile cache, which would leave a directory in the caller's temp dir: off for this run.
    const r = spawnSync(process.execPath, [tsc, '-p', project, '--pretty', 'false'], { encoding: 'utf8', env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' } })
    return { ok: r.status === 0, output: ((r.stdout || '') + (r.stderr || '')).trim() }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

/**
 * Check both groups.
 * @param {string} tsc
 * @param {string} [root]
 */
export function typecheck (tsc, root = ROOT) {
  const files = typedFiles(root)
  /** @param {string[]} list */
  const abs = (list) => list.map((p) => path.join(root, p))
  return {
    files,
    node: runTsc(tsc, path.join(root, 'tsconfig.json'), abs(files.node)),
    browser: runTsc(tsc, path.join(root, 'tsconfig.browser.json'), abs(files.browser)),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--list')) {
    const f = typedFiles()
    console.log(`node (tsconfig.json):\n${f.node.map((p) => '  ' + p).join('\n')}\nbrowser (tsconfig.browser.json):\n${f.browser.map((p) => '  ' + p).join('\n')}`)
    process.exit(0)
  }
  const tsc = tscPath()
  if (!tsc) { console.error('typescript is not installed: run npm ci (it is a devDependency)'); process.exit(2) }
  const r = typecheck(tsc)
  for (const g of /** @type {const} */ (['node', 'browser'])) {
    console.log(`${r[g].ok ? 'ok  ' : 'FAIL'} ${g}: ${r.files[g].length} files`)
    if (!r[g].ok) console.log(r[g].output)
  }
  for (const p of r.files.unchecked) console.log(`FAIL ${p} opts in, but no config here checks it (a service worker's globals); leave the line out for now`)
  process.exit(r.node.ok && r.browser.ok && !r.files.unchecked.length ? 0 : 1)
}
