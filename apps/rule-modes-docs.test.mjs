// @ts-check
// apps/rule-modes-docs.test.mjs: the docs say the five-wallets-a-day cap is "being phased in" only while it is (review of
// #752, 24.12). The rule is live only once enforce is set: by the default in apps/rule-modes.mjs, or by a host file
// under deployment/ setting STP_MODE_SCAN_DAILY=enforce (an env file's line, or a unit's Environment= line, quoted or not, alone or after other settings). While neither does, every "Five wallets a day" paragraph opens
// with its switch; once either does, none of them may still say it is phased in.
//
// Run: node apps/rule-modes-docs.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_MODE, envNameOf } from './rule-modes.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {boolean} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const root = new URL('..', import.meta.url)
/** @param {string} p @returns {string} */
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8')

/** Every text file under deployment/, its path and text. @param {string} dir @returns {Array<[string, string]>} */
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name)
  if (d.isDirectory()) return walk(p)
  const t = fs.readFileSync(p)
  return t.includes(0) ? [] : [[p, t.toString('utf8')]]
})
const env = envNameOf('scan_daily')
const hostOn = walk(new URL('deployment', root).pathname.replace(/^\/([A-Za-z]:)/, '$1')).filter(([, t]) => new RegExp(`^\\s*(?:Environment=(?:['"]?[A-Za-z_][A-Za-z0-9_]*=\\S*['"]?\\s+)*)?['"]?${env}\\s*=\\s*['"]?enforce\\b`, 'mi').test(t)).map(([p]) => p)
const live = DEFAULT_MODE === 'enforce' || hostOn.length > 0

/** The "Five wallets a day" paragraphs of a docs file. @param {string} file @returns {string[]} */
const paras = (file) => [...(read(file) + "\n\n").matchAll(/^\*\*Five wallets a day[^]*?(?=\n\s*\n)/gm)].map((m) => m[0])
const docs = ['docs/reference/http-api.md', 'docs/reference/tools.md']
const all = docs.flatMap((f) => paras(f).map((p) => [f, p]))

check('the docs carry the "Five wallets a day" paragraphs (http-api twice, tools once)', all.length === 3, String(all.length))
check(`${env} is enforced neither by the default nor by a host file, or the docs no longer say phased in`,
  live ? all.every(([, p]) => !/phased in/i.test(p)) : true, hostOn.join(', ') || DEFAULT_MODE)
check('while it is not enforced, every "Five wallets a day" paragraph says it is being phased in, before what it refuses',
  live || all.every(([, p]) => /^\*\*Five wallets a day[^]*?being phased in/i.test(p) && p.search(/phased in/i) < p.search(/sixth|once it is/i)),
  all.filter(([, p]) => !/phased in/i.test(p)).map(([f]) => f).join(', '))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
