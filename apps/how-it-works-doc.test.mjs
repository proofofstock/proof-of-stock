// apps/how-it-works-doc.test.mjs: docs/explanation/how-it-works.md, where the landing's "How it works" went on 16.12
// (home cuts). The landing's drawing was held by apps/landing-flow.test.mjs; its words now live on this page, and are
// held the same way (outside review of #570): the four checks are the rules the service enforces, in order; the three
// answers are the service's own, in its order; a rule that could not be checked is never an allow; nothing is called
// safe, advice or guaranteed; nothing here buys or signs; no figure that could be read as a measurement; every link lands.
//
// Run: node apps/how-it-works-doc.test.mjs
import fs from 'node:fs'
import { DECISIONS, RULE_NAMES } from '../evm/core/stocks/check-before-buy.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const DOC = new URL('../docs/explanation/how-it-works.md', import.meta.url)
const doc = fs.readFileSync(DOC, 'utf8')
const prose = doc.replace(/```[\s\S]*?```/g, ' ')

// The checks as written, in order, and the rules of check-before-buy.mjs each one stands for.
const STATIONS = [
  ['Issuer registry', ['issuer_listed']],
  ['Price against the issuer\'s', ['max_premium', 'max_reference_age']],
  ['Liquidity and the sell-back', ['min_liquidity', 'simulated_buy']],
  ['Look-alikes and pauses', ['not_lookalike', 'trading_not_halted', 'transfers_allow_buyer']],
]

console.log('the checks and the answers')
{
  const listed = [...prose.matchAll(/^\d\. \*\*([^*]+?)\.\*\*/gm)].map((m) => m[1])
  check('the four checks, in order, as the numbered list names them', listed.join('|') === STATIONS.map((s) => s[0]).join('|'), listed.join('|'))
  check('every check named stands for rules the service enforces', STATIONS.every((s) => s[1].every((r) => RULE_NAMES.includes(r))))
  check('the diagram draws the same four, in the same order', /registry ─▶ price ─▶ liquidity ─▶ look-alikes/.test(doc))
  check('the answers are the service\'s own three, in its order', DECISIONS.join() === 'allow,deny,unknown' && /comes back as `allow`, `deny` or `unknown`/.test(prose.replace(/\s+/g, " ")) && /The answer is `allow` when[^`]*`deny` when[^`]*`unknown` when/.test(prose.replace(/\s+/g, " ")))
  check('...and the diagram answers in the same order', /▶ allow[\s\S]*▶ deny[\s\S]*▶ unknown/.test(doc))
  check('a rule that could not be checked is never an allow', prose.includes('A rule that could not be checked is never an `allow`.'))
  check('it says where the checks come from: the code that runs them', prose.includes('`evm/core/stocks/check-before-buy.mjs`') && fs.existsSync(new URL('../evm/core/stocks/check-before-buy.mjs', import.meta.url)))
}

console.log('what it promises')
check('allow is never called safe, and nothing is called advice or guaranteed', !/\bsafe\b|guarantee|recommend|should buy/i.test(doc))
check('the Buy part says who buys and signs: the reader, in their own wallet, and nothing here buys or signs', /\*\*Buy: you buy, in your own wallet\.\*\*/.test(prose) && /You pick the amount and sign in your own wallet; nothing here buys or signs for you\./.test(prose.replace(/\s+/g, ' ')))
check('the Guard part says allow, deny or unknown under your own policy, with the evidence', /\*\*Guard: check before a trade\.\*\* Allow, deny or unknown under your own policy, with every rule's evidence\./.test(prose.replace(/\s+/g, ' ')))
check('no figure that could be read as a measurement (the list\'s own numbers aside)', !/\d/.test(prose.replace(/^\d\. /gm, '').replace(/\]\([^)]*\)/g, '](x)').replace(/`[^`]*`/g, '')), (prose.replace(/^\d\. /gm, '').match(/\S*\d\S*/) || [''])[0])
check('every link stays on this site and lands on a page that exists', (() => { const l = [...doc.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]); return l.length >= 3 && l.every((h) => !/^[a-z]+:/i.test(h) && fs.existsSync(new URL(h.split('#')[0], DOC))) })())

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
