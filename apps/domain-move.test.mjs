// apps/domain-move.test.mjs: proofofstock.com is the canonical host (docs/domain-move-tz.md step H), and
// proofofstock.xyz stays one of ours. The app writes .com into every link by default; the receipt checker, the
// canary's old host and the registry name keep .xyz, because receipts already issued name it inside their own hash and
// the registry proves its name on it. And the served docs name .xyz only as the mailbox or to say it keeps answering.
//
// Run: node apps/domain-move.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb, DEFAULT_PUBLIC_ORIGIN } from './stocks-web.mjs'
import { LIST_ORIGINS } from '../evm/core/stocks/receipt.mjs'
import { OLD_HOST } from '../scripts/canary.mjs'
import { DEFAULT_ENDPOINT, VERSION as GUARD_VERSION } from '../packages/proofofstock-guard/index.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8')
const COM = 'https://proofofstock.com', XYZ = 'https://proofofstock.xyz'
// x.y.z at least min, compared as numbers: 0.10.0 is above 0.4.0, which a pattern on the text gets wrong.
const atLeast = (v, min) => {
  const a = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v)), b = min.split('.').map(Number)
  if (!a) return false
  for (let i = 0; i < 3; i++) { const x = Number(a[i + 1]); if (x !== b[i]) return x > b[i] }
  return true
}

console.log('the canonical host')
{
  check('the app\'s default canonical origin is proofofstock.com', DEFAULT_PUBLIC_ORIGIN === COM)
  check('...and the app takes it as its default, unless STOCKS_PUBLIC_ORIGIN says otherwise', /publicOrigin = process\.env\.STOCKS_PUBLIC_ORIGIN \|\| DEFAULT_PUBLIC_ORIGIN,/.test(read('apps/stocks-web.mjs')))
  const saved = process.env.STOCKS_PUBLIC_ORIGIN
  delete process.env.STOCKS_PUBLIC_ORIGIN
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-domain-'))
  const app = createStocksWeb({ listLocks: false, roots: { base: empty, robinhood: empty }, fetchImpl: async () => { throw new Error('offline') }, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null })
  if (saved !== undefined) process.env.STOCKS_PUBLIC_ORIGIN = saved
  const { port } = await app.start(0, '127.0.0.1')
  try {
    const r = await fetch(`http://127.0.0.1:${port}/stocks/mcp`, { redirect: 'manual', headers: { accept: 'text/html' } })
    check('a running app with no origin set sends a browser to proofofstock.com', r.status === 302 && r.headers.get('location') === COM + '/#mcp', r.status + ' ' + r.headers.get('location'))
  } finally { await app.stop(); fs.rmSync(empty, { recursive: true, force: true }) }
  const srv = JSON.parse(read('server.json'))
  check('server.json points the registry at proofofstock.com and is named by it (owner, 08.12)', srv.name === 'com.proofofstock/proof-of-stock' && srv.websiteUrl === COM && srv.remotes.every((x) => x.url.startsWith(COM + '/')) && srv.icons.every((x) => x.src.startsWith(COM + '/')))
  check('the guard asks proofofstock.com by default, from 0.4.0', DEFAULT_ENDPOINT === COM && atLeast(GUARD_VERSION, '0.4.0') && JSON.parse(read('packages/proofofstock-guard/package.json')).version === GUARD_VERSION, GUARD_VERSION)
}

check('...and the version rule is a number rule: 0.10.0 and 1.0.0 pass, 0.3.9 does not', atLeast('0.10.0', '0.4.0') && atLeast('1.0.0', '0.4.0') && atLeast('0.4.0', '0.4.0') && !atLeast('0.3.9', '0.4.0') && !atLeast('0.4', '0.4.0'))

console.log('proofofstock.xyz stays ours')
{
  check('.xyz remains in LIST_ORIGINS, beside .com', LIST_ORIGINS.includes(XYZ) && LIST_ORIGINS.includes(COM))
  check('the canary\'s old host is .xyz, whatever the site it checks', OLD_HOST === XYZ)
  // Owner, 08.12: the name moves to com.proofofstock; publishing proves .com, and only the --deprecate-xyz mode proves
  // .xyz, to mark the earlier name deprecated with a pointer to the new one.
  const reg = read('scripts/mcp-registry-publish.sh')
  const pubPart = (reg.match(/^if \[ "\$ACTION" = publish \]; then\n[\s\S]*?(?=^else$)/m) || [''])[0]
  const depPart = (reg.match(/^else\n[\s\S]*?(?=^fi$)/m) || [''])[0]
  check('the registry publishes under .com, proved on .com', /login http --domain proofofstock\.com /.test(pubPart) && /\.\/mcp-publisher publish$/m.test(pubPart) && !/proofofstock\.xyz/.test(pubPart))
  check('...and the --deprecate-xyz mode, by hand only, proves .xyz and deprecates every version of the old name with a pointer to the new', /^if \[ "\$\{1:-\}" = "--deprecate-xyz" \]; then ACTION=deprecate-xyz; shift; fi$/m.test(reg) && /^OLD_NAME=xyz\.proofofstock\/proof-of-stock$/m.test(reg) && /login http --domain proofofstock\.xyz /.test(depPart) && /\.\/mcp-publisher status --status deprecated --all-versions --yes --message "Moved to \$server_name[^"]*" "\$OLD_NAME"$/m.test(depPart) && !/mcp-publisher publish/.test(depPart))
}

console.log('the served docs')
{
  // What the site serves under /docs (PUBLIC_DOCS in apps/stocks-web.mjs): README.md, legal.md and four directories.
  const files = ['docs/README.md', 'docs/legal.md']
  const walk = (rel) => { for (const n of fs.readdirSync(new URL('../' + rel, import.meta.url))) { const p = rel + '/' + n; if (n.endsWith('.md')) files.push(p); else if (!n.includes('.')) walk(p) } }
  for (const d of ['tutorials', 'how-to', 'reference', 'explanation']) walk('docs/' + d)
  files.push('README.md', 'SECURITY.md', 'packages/proofofstock-guard/README.md')
  // .xyz is fine as the mailbox (until hello@proofofstock.com is routed), as a nginx file name, and on a line that
  // says it keeps answering or names both domains; anywhere else it is a canonical link left behind.
  const left = []
  for (const f of files) {
    read(f).split('\n').forEach((line, i) => {
      const bare = line.replace(/hello@proofofstock.com/g, '').replace(/proofofstock\.xyz\.conf/g, '')
      if (/proofofstock\.xyz/.test(bare) && !/keeps? (working|answering)|proofofstock\.com and proofofstock\.xyz/.test(line)) left.push(`${f}:${i + 1}`)
    })
  }
  check('no served doc names proofofstock.xyz as the site', files.length > 10 && left.length === 0, left.join(' '))
}

console.log(`\n${passed} passed, ${failed} failed`)
// Not process.exit: an exit forced while the stopped server's sockets still close aborts node on Windows (libuv's
// UV_HANDLE_CLOSING assertion, 04.12), a pass reported as a crash. Nothing is left running, so the suite ends by itself.
process.exitCode = failed ? 1 : 0
