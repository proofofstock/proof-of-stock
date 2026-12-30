// @ts-check
// apps/how-to-agent.test.mjs: the sample agent in docs/how-to/check-before-buy.md, run as a reader would run it against a
// server that misbehaves. It must buy nothing and must not crash: a page instead of JSON, an empty object, a connection
// that is cut, and a server that never answers are all an unknown. The answers are made up.
//
// Run: node apps/how-to-agent.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const doc = fs.readFileSync(new URL('../docs/how-to/check-before-buy.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const code = /```js\n(\/\/ check-then-buy\.mjs[^]*?)\n```/.exec(doc)?.[1] || ''
check('the how-to holds the sample agent, with a timeout on its call', /AbortSignal\.timeout\(20_000\)/.test(code))

/** @type {http.RequestListener} */
let answer = (_q, r) => { r.end() }
const server = http.createServer((q, r) => { q.resume(); answer(q, r) })
await new Promise((done) => server.listen(0, '127.0.0.1', () => done(null)))
const { port } = /** @type {import('node:net').AddressInfo} */ (server.address())
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'how-to-agent-'))
const file = path.join(dir, 'check-then-buy.mjs')
// Only the address and the length of the wait are ours.
fs.writeFileSync(file, code.replace("'https://proofofstock.com'", `'http://127.0.0.1:${port}'`).replace('20_000', '1_500'))
/** @param {http.RequestListener} f @returns {Promise<{ code: number|null, out: string }>} */
const run = (f) => new Promise((done) => {
  answer = f
  const p = spawn(process.execPath, [file], { env: { ...process.env, WALLET: '' } })
  let out = ''
  p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { out += d })
  p.on('close', (c) => done({ code: c, out }))
})
/** @param {{ code: number|null, out: string }} r */
const twoUnknowns = (r) => r.code === 0 && (r.out.match(/^UNKNOWN /gm) || []).length === 2 && !/^ALLOW/m.test(r.out)
try {
  const page = await run((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<!doctype html><p>please wait') })
  check('a 200 that is not JSON: unknown, no crash', twoUnknowns(page), page.out)
  const empty = await run((_q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end('{}') })
  check('a 200 with no decision: unknown, no crash', twoUnknowns(empty), empty.out)
  const cut = await run((_q, r) => { r.destroy() })
  check('a connection that is cut: unknown, no crash', twoUnknowns(cut), cut.out)
  const silent = await run(() => {})
  check('a server that never answers: unknown after the wait, no crash', twoUnknowns(silent) && /timed out/.test(silent.out), silent.out)
  const half = await run((_q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.write('{"decision":') })
  check('...and one that stalls in the middle of its answer', twoUnknowns(half) && /timed out/.test(half.out), half.out)
  const used = await run((_q, r) => { r.writeHead(402, { 'content-type': 'application/json', 'retry-after': '41' }); r.end('{"x402Version":1,"accepts":[]}') })
  check('the free minute used up: unknown, with the wait the 402 names', twoUnknowns(used) && /retry after 41 s/.test(used.out), used.out)
  const asks = await run((_q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ decision: 'unknown', action: 'ask_human', human_question: 'A made-up question for a human?', summary: 'a made-up answer', rules: [], next: [{ action: 'ask_human' }] })) })
  check('an unknown only a human can clear: nothing bought, and the question is said word for word', twoUnknowns(asks) && (asks.out.match(/^ {8}A made-up question for a human\?$/gm) || []).length === 2 && /do not retry/.test(asks.out), asks.out)
  const both = await run((_q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ decision: 'unknown', action: 'ask_human', human_question: 'A made-up question for a human?', summary: 'a made-up answer', rules: [], next: [{ action: 'ask_human' }, { action: 'ask_again_later', after_s: 3600 }] })) })
  check('...with a wait beside it: the human first, then the wait', twoUnknowns(both) && both.out.indexOf('A made-up question') < both.out.indexOf('once your human has answered, ask again in 3600 s') && /once your human has answered, ask again in 3600 s, not sooner/.test(both.out), both.out)
  const wait = await run((_q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ decision: 'unknown', action: 'ask_again_later', summary: 'a made-up answer', rules: [], next: [{ action: 'ask_again_later', after_s: 3600 }] })) })
  check('an unknown with a wait: the wait is said', twoUnknowns(wait) && /ask again in 3600 s, not sooner/.test(wait.out), wait.out)
} finally {
  server.closeAllConnections(); server.close()
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
