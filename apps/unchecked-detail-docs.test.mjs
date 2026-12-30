// @ts-check
// apps/unchecked-detail-docs.test.mjs: unchecked_detail and human_question are said wherever the shape of a
// check_before_buy answer is: the HTTP reference, the tools reference, the how-to, /openapi.json, /llms.txt, the tool's
// description and the safe_buy prompt. The words of `clears` are one closed list, the same in the code and in the docs.
//
// Run: node apps/unchecked-detail-docs.test.mjs
import fs from 'node:fs'
import { CLEARS, uncheckedDetailOf, humanQuestionOf } from '../evm/core/stocks/unchecked-detail.mjs'
import { openApiOf } from './x402-discovery.mjs'
import { llmsTxt, loadDocs } from './stocks-web.mjs'
import { CHECK_TOOLS } from './stocks-check-before-buy.mjs'
import { getPrompt } from './mcp-prompts.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
/** @param {string} p */
const doc = (p) => fs.readFileSync(new URL('../docs/' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
/** The words of the first column of the table under `| \`clears\` |`. @param {string} text */
const table = (text) => {
  const rows = text.slice(text.indexOf('| `clears` |')).split('\n\n')[0].split('\n').slice(2)
  return rows.map((r) => /^\| `([a-z_]+)` \|/.exec(r)?.[1]).join()
}
const http = doc('reference/http-api.md'), howTo = doc('how-to/check-before-buy.md'), tools = doc('reference/tools.md')
check('the HTTP reference and the how-to table the closed list of clears, in its order', table(http) === CLEARS.join() && table(howTo) === CLEARS.join(), table(http) + ' / ' + table(howTo))
check('the tools reference and the tool\'s description name every word of it', CLEARS.every((c) => tools.includes('`' + c + '`') && CHECK_TOOLS[0].description.includes(c)))
const openapi = JSON.stringify(openApiOf({ origin: 'https://example.test', priceUsd: '0.10', passMinutes: 10, passRate: 600, freeRate: 60, version: '0' }).paths['/api/check_before_buy'])
const llms = llmsTxt(loadDocs(), 'https://example.test', '0').split('\n').find((/** @type {string} */ l) => l.includes('/api/check_before_buy')) || ''
const prompt = getPrompt({ name: 'safe_buy', arguments: { chain: 'base', token: 'TSLAc', usd: '100' } }).result?.messages[0].content.text || ''
for (const [where, text] of Object.entries({ 'the HTTP reference': http, 'the tools reference': tools, 'the how-to': howTo, '/openapi.json': openapi, '/llms.txt': llms })) {
  check(`${where} names unchecked_detail, and human_question with the action it comes with`, text.includes('unchecked_detail') && text.includes('human_question') && text.includes('ask_human'), text.length < 2000 ? text : where)
}
check('the prompt hands on human_question', prompt.includes('human_question'))
/** A text on one line, without its code marks. @param {string} t */
const flat = (t) => t.replace(/`/g, '').replace(/\n> /g, ' ').replace(/\s+/g, ' ')
check('the weaker check has its own reply, the same words wherever an agent reads them, and a plain yes never leads there', /Send strict: false only when your human replies "weaker check"/.test(flat(howTo)) && /A plain "yes" is neither/.test(flat(howTo)) && /Send policy\.strict false only when they reply "weaker check"\. "stop" is no buy\. A plain yes is neither/.test(prompt) && /send strict: false only when they reply "weaker check" \("stop": no buy; a plain yes is neither: ask again\)/.test(CHECK_TOOLS[0].description) && /"weaker check" is the reply on which strict: false may be sent, and no other reply is: a plain "yes" means neither/.test(flat(http)) && /only the reply "weaker check" lets you send strict: false, never a plain yes/.test(flat(tools)))
const yes = Object.entries({ http, howTo, tools, prompt, tool: CHECK_TOOLS[0].description }).filter(([, t]) => /strict: false,? (only )?after (a|your|the human|they|your human)( says?)? yes|after they say yes|after your yes/.test(flat(t))).map((x) => x[0])
check('...and nowhere is it sent after a yes', yes.length === 0, yes.join())
const rule = { rule: 'trading_not_halted', enforced: true, ok: null, reason: 'no_source', basis: 'not_reported' }, rule2 = { ...rule, rule: 'multiplier_not_pending' }
const made = { decision: 'unknown', action: 'ask_human', chain: 'base', token: '0x' + 'a1'.repeat(20), usd: 100, symbol: 'NVDAc', issuer: 'Coinbase', wallet_checked: true, policy: { strict: true }, market: null, rules: [rule, rule2] }
const said = String(humanQuestionOf(made, uncheckedDetailOf(made), { chain: 'Base', issuer: 'Coinbase' }))
check('the how-to\'s example question is the one the code writes', flat(howTo).includes(said), said)
check('...and market_open: the opening is the latest, and after_s is the wait', [http, howTo].every((t) => /next regular session( clears it)? at the latest/.test(flat(t)) && /after_s in next(, which may be much sooner| may be much shorter)/.test(flat(t))))
// The mixed case (nothing published for one rule, another waits for time) is told the same way in every place, in English.
/** @type {Record<string, string>} */
const places = { 'the HTTP reference': http, 'the tools reference': tools, 'the how-to': howTo, '/openapi.json': openapi, '/llms.txt': llms, 'the tool\'s description': CHECK_TOOLS[0].description, 'the safe_buy prompt': prompt }
const told = Object.entries(places).map(([where, t]) => ({ where, t: t.replace(/`/g, '').replace(/\s+/g, ' ') }))
const silent = told.filter(({ t }) => !/One rule only a human clears is enough for (buy_unverified and ask_human|this code), even while other rules wait for time/.test(t)).map((x) => x.where)
check('one rule only a human clears is enough for buy_unverified and ask_human: said in the same words in all seven places', silent.length === 0, silent.join(', '))
const old = told.filter(({ t }) => /the code is buy_unknown and next gives ask_human|With any reason time can clear beside them it is buy_unknown|If next (also )?names ask_human( first)?,|unless another rule is unknown for a reason time can clear/.test(t)).map((x) => x.where)
check('...and none of them still says buy_unknown for it', old.length === 0, old.join(', '))
const signedDoc = flat(doc('how-to/keep-a-signed-verdict.md')), signedRef = flat(doc('reference/signed-verdicts.md'))
const unsigned = Object.entries({ 'the HTTP reference': flat(http), '/openapi.json': flat(openapi), '/llms.txt': flat(llms), 'the how-to on signed verdicts': signedDoc, 'the signed verdict reference': signedRef })
  .filter(([, x]) => !(/(human_question and next( of a check_before_buy answer)? are|human_question and the steps in next, with their order and waits, are|covers neither field, nor next: .{0,400}are) advice without a signature/.test(x) && /decides? by (the signed )?code and action/i.test(x))).map((x) => x[0])
check('the signature covers the code and the action, not human_question or next: said wherever a signed answer is described', unsigned.length === 0, unsigned.join(', '))
check('...in English only', told.every(({ t }) => !/[\u0400-\u04FF]/.test(t)))

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
