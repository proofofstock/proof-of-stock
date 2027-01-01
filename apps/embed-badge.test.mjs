// apps/embed-badge.test.mjs: the passport's "embed this badge" (owner, 23.11: nobody could find the badge). Each
// passport, the issuer's token and a stranger's alike, offers the badge it renders and its HTML and Markdown to copy;
// both are built from the chain and the checked address only, never from a token's own symbol or name (its creator's
// words); the how-to is in the docs index and the /api page points at it.
//
// Run: node apps/embed-badge.test.mjs
import fs from 'node:fs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
console.log('the how-to and the /api page')
const how = read('../docs/how-to/embed-a-badge.md')
check('the how-to says every state the badge can take, and that it never shows a price', ['Issuer-listed', 'Imitates', 'Not in the Coinbase registry', 'Registry unavailable'].every((s) => how.includes(s)) && /never shows a price/.test(how))
check('...with HTML and Markdown for the badge', how.includes('<img src="https://proofofstock.com/badge.svg?chain=base&address=0x…" alt="Proof of Stock verdict"') && how.includes('[![Proof of Stock verdict](https://proofofstock.com/badge.svg?chain=base&address=0x…)](https://proofofstock.com/?chain=base&address=0x…)'))
check('...and it is in the docs index', read('../docs/README.md').includes('(how-to/embed-a-badge.md)'))
check('the /api badge card points at it', /embed-a-badge\.md/.test(read('./stocks-api-page.mjs')))
const css = read('./stocks-web/style.css')
check('the code wraps on a phone instead of running off the card', /\.embed-code code \{[^}]*overflow-wrap: anywhere/.test(css) && /@media \(max-width: 560px\) \{ \.embed-code \{ grid-template-columns: 1fr; \} \}/.test(css))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
