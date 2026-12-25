#!/usr/bin/env node
// @ts-check
// apps/stocks-articles-gate.mjs: which articles wait for code they describe (apps/stocks-articles.mjs publishes the
// rest). Kept apart and free of any package, so the public export (scripts/export-public.sh) can ask it in a tree that
// has no node_modules: an article whose gate is closed in the exported tree is left out of the public copy too.
//
// Run: node apps/stocks-articles-gate.mjs --closed [dir]   print, one per line, the article files (relative to the
//                                                          working directory) whose requirement is unmet or unknown
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ACTION_OF } from '../evm/core/stocks/answer-codes.mjs'
// As a namespace: a tree without the change has no such export, and the gate reads that as closed, never as a crash.
import * as impostor from '../evm/core/stocks/impostor.mjs'

/**
 * Behaviour an article can wait for. `met` reads the code this tree runs, so the article appears on the deploy that
 * carries the change and not before. `pr` is the change's number, which the import reads from a draft's editor note.
 * @type {Readonly<Record<string, { pr: number, what: string, met: () => boolean }>>}
 */
export const REQUIREMENTS = Object.freeze({
  'listed-asks-check-before-buy': Object.freeze({
    pr: 769,
    what: 'an issuer-listed answer asks for check_before_buy; buy_ok comes only with buy_allowed',
    met: () => /** @type {Record<string, string>} */ (ACTION_OF).issuer_listed === 'check_before_buy',
  }),
  'word-ticker-not-a-claim': Object.freeze({
    pr: 770,
    what: 'a token whose name and symbol are one ordinary word equal to the ticker (Root/ROOT) is a borrowed ticker, not a look-alike',
    met: () => {
      const w = /** @type {Record<string, unknown>} */ (impostor).isWordTicker
      return typeof w === 'function' && w('Root', 'Root', 'ROOT') === true && w('Root, Inc.', 'ROOT', 'ROOT') === false
    },
  }),
})

/**
 * Is a requirement met here? An unknown one never is.
 * @param {string} key
 * @param {Readonly<Record<string, { met: () => boolean }>>} [table]
 */
export const requirementMet = (key, table = REQUIREMENTS) => {
  if (!Object.hasOwn(table, key)) return false
  // A check that throws (a module of another shape) is a gate closed, never an article let through.
  try { return table[key].met() === true } catch { return false }
}

/**
 * The front matter of a markdown file (`key: value` lines between two `---` lines) and the text after it. A value
 * written in double quotes is read as a JSON string; one in single quotes loses them.
 * @param {string} text
 * @returns {{ meta: Record<string, string>, body: string }}
 */
export function parseFrontMatter (text) {
  const s = String(text).replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(s)
  /** @type {Record<string, string>} */
  const meta = {}
  if (!m) return { meta, body: s }
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (!kv) continue
    let v = kv[2].trim()
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
      try { v = String(JSON.parse(v)) } catch { v = v.slice(1, -1) }
    } else if (v.startsWith('\'') && v.endsWith('\'') && v.length >= 2) v = v.slice(1, -1).replace(/''/g, '\'')
    meta[kv[1]] = v
  }
  return { meta, body: s.slice(m[0].length) }
}

/**
 * The article files in a directory whose requirement is unmet or unknown, by name.
 * @param {string} dir
 * @param {(key: string) => boolean} [met]
 * @returns {string[]}
 */
export function closedArticleFiles (dir, met = (k) => requirementMet(k)) {
  /** @type {string[]} */
  let names = []
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort() } catch { return [] }
  return names.filter((n) => {
    const req = parseFrontMatter(fs.readFileSync(path.join(dir, n), 'utf8')).meta.requires
    return Boolean(req) && !met(req)
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args[0] !== '--closed') { console.error('usage: node apps/stocks-articles-gate.mjs --closed [dir]'); process.exit(2) }
  const dir = args[1] || path.relative(process.cwd(), fileURLToPath(new URL('./articles/', import.meta.url)))
  for (const n of closedArticleFiles(dir)) console.log(path.join(dir, n).split(path.sep).join('/'))
}
