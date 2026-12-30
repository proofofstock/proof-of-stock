// @ts-check
// scripts/stocks/pool-sweep-requests.test.mjs: one run of the pool sweep sends at most budget.requests HTTP requests, of
// every kind. A text read is several requests, and one token that cannot be read has its whole list asked again in halves,
// so a hundred such tokens made thousands (outside review, 28.12). What the cap cuts is asked by the next run: never passed
// unread, never held against a token, a contract or the node. A made-up node, no network; the numbers are the test's own.
//
// Run: node scripts/stocks/pool-sweep-requests.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runPoolSweep, readPoolState, poolSources, tokensOfLog, POOL_FILE, CONFIRMATIONS, RUN_BUDGET, TOPIC } from './pool-sweep.mjs'

let pass = 0, fail = 0
/** @param {string} label @param {unknown} ok @param {string} [detail] */
const check = (label, ok, detail) => { if (ok) pass++; else { fail++; console.log(`  FAIL ${label}${detail ? ': ' + detail : ''}`) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pool-requests-'))
const SRC = poolSources('robinhood'), V3 = SRC.find((s) => s.id === 'uniswap') ?? SRC[0], LAST = SRC[SRC.length - 1]
const REG = [{ issuer: 'robinhood', address: '0x' + 'd0'.repeat(20), symbol: 'NVDA', name: 'NVIDIA • Robinhood Token' }]
const HEAD = 40_000_000
/** @param {number} n */
const addr = (n) => '0x' + (0x10000000 + n).toString(16).padStart(40, '0')
/** @param {string} a */
const word = (a) => '0x' + '0'.repeat(24) + a.slice(2)
/** @param {string} s */
const abi = (s) => '0x' + '20'.padStart(64, '0') + s.length.toString(16).padStart(64, '0') + Buffer.from(s).toString('hex').padEnd(64, '0')
/** @param {{ id: string, address: string, topics: string[][] }} src @param {number} block @param {string} token */
const pool = (src, block, token) => ({ address: src.address, block, topics: src.topics[0][0] === TOPIC.v4Initialize ? [TOPIC.v4Initialize, '0x' + 'ab'.repeat(32), word(token), word('0x' + '0b'.repeat(20))] : [src.topics[0][0], word(token), word('0x' + '0b'.repeat(20))] })
/** @typedef {ReturnType<typeof pool>} Log */

/**
 * A node, and a text read that is four requests to it, like the real one; a list with a token of `bad` in it answers nothing.
 * @param {{ head?: number, logs: Log[], bad?: Set<string>, copies?: Set<string> }} p
 */
function nodeOf ({ head = HEAD, logs, bad = new Set(), copies = new Set() }) {
  const st = { requests: 0, read: /** @type {Set<string>} */ (new Set()), asked: /** @type {string[][]} */ ([]) }
  /** @param {string} _url @param {{ body: string }} init */
  const fetchImpl = async (_url, init) => {
    st.requests++
    const { method, params } = JSON.parse(init.body)
    /** @param {unknown} result */
    const answer = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) })
    if (method === 'text') return answer(null)
    if (method === 'eth_blockNumber') return answer('0x' + (head + CONFIRMATIONS).toString(16))
    if (method === 'eth_getBlockByNumber') return answer({ timestamp: '0x' + (1_700_000_000 + parseInt(params[0], 16)).toString(16) })
    const q = params[0], from = parseInt(q.fromBlock, 16), to = parseInt(q.toBlock, 16), of = [q.address].flat()
    return answer(logs.filter((l) => of.includes(l.address) && l.block >= from && l.block <= to && q.topics[0].includes(l.topics[0])).map((l) => ({ address: l.address, topics: l.topics, blockNumber: '0x' + l.block.toString(16) })))
  }
  /** @param {{ addresses: string[], fetchImpl: typeof fetchImpl }} q */
  const readEvidence = async ({ addresses, fetchImpl: ask }) => {
    try { for (let i = 0; i < 4; i++) await ask('text', { body: '{"method":"text"}' }) } catch (_) { return new Map() }
    st.asked.push(addresses)
    if (addresses.some((a) => bad.has(a))) return new Map()
    for (const a of addresses) st.read.add(a)
    return new Map(addresses.map((a) => [a, { block_number: 7, symbol_return: abi(copies.has(a) ? 'NVDA' : 'PEPE'), name_return: abi(copies.has(a) ? 'NVDA' : 'Pepe') }]))
  }
  return { st, fetchImpl, readEvidence }
}
/** @param {string} name @param {object} state */
const stateDir = (name, state) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify(state)); return d }
/** @param {string} dir @param {ReturnType<typeof nodeOf>} node @param {object} budget @returns {Promise<any>} */
const run = (dir, node, budget) => runPoolSweep(/** @type {any} */ ({ chain: 'robinhood', dir, registry: REG, fetchImpl: node.fetchImpl, env: {}, sleep: async () => {}, readEvidence: node.readEvidence, deadlineMs: null, budget }))
/** Every contract read up to `back` blocks under the head. @param {number} back */
const near = (back) => ({ cursors: Object.fromEntries(SRC.map((s) => [s.address, HEAD + 1 - back])), tokens: {}, retry: {} })
/** Tokens in blocks the state says were read, that no read answered and that are not waiting. @param {Log[]} logs @param {any} st @param {Set<string>} read */
const lost = (logs, st, read) => logs.filter((l) => l.block < (st.cursors[l.address] ?? 0)).flatMap(tokensOfLog).filter((a) => !read.has(a) && !st.retry[a] && !st.given_up?.[a])

console.log('a hundred tokens that cannot be read among three thousand')
{
  const tokens = Array.from({ length: 3_000 }, (_, i) => addr(i)), logs = tokens.map((a, i) => pool(SRC[i % SRC.length], HEAD - 30_000 + i * 10, a))
  const bad = new Set(tokens.filter((_, i) => i % 30 === 7)), copies = new Set(tokens.filter((_, i) => i % 100 === 3))
  const free = nodeOf({ logs, bad, copies })
  await run(stateDir('free', near(31_000)), free, { ...RUN_BUDGET, requests: undefined })
  check('with no cap one run sends many times as many as a run may', free.st.requests > 3 * RUN_BUDGET.requests, String(free.st.requests))
  const d = stateDir('bad', near(31_000)), read = new Set()
  let runs = 0, most = 0, gone = 0, stuck = 0, r = null, moved = 0, before = 0
  for (; runs < 30 && !(r && r.done); runs++) {
    const node = nodeOf({ logs, bad, copies })
    r = await run(d, node, RUN_BUDGET)
    for (const a of node.st.read) read.add(a)
    const st = readPoolState(d), at = Object.values(st.cursors).reduce((x, y) => x + y, 0)
    most = Math.max(most, node.st.requests); gone += lost(logs, st, read).length; stuck += r.stuck.length
    if (at > before) moved++
    before = at
    if (r.requests !== node.st.requests) gone += 1e6
  }
  check('no run sends more than its cap, and the summary counts them', most <= RUN_BUDGET.requests && most > RUN_BUDGET.requests / 2 && gone < 1e6, String(most))
  check('nothing is passed unread: every token in the blocks passed was read, or waits', gone === 0, String(gone))
  check('every run moves on, and all of it is read in the end', r.done === true && moved === runs, JSON.stringify({ runs, moved, p: r.progress }))
  check('a run the cap cut says so, and no contract is named stuck for it', stuck === 0)
  const st = readPoolState(d)
  check('every look-alike is kept, with the block of its pool', [...copies].filter((a) => !bad.has(a)).every((a) => st.tokens[a]?.pool_block === logs[tokens.indexOf(a)].block))
}

console.log('a token that cannot be read at the head of a window')
{
  const BAD = addr(1), COPY = addr(2), logs = [pool(LAST, HEAD - 500, BAD), pool(LAST, HEAD - 400, COPY)], d = stateDir('head', near(1_000))
  const r = await run(d, nodeOf({ logs, bad: new Set([BAD]), copies: new Set([COPY]) }), RUN_BUDGET), st = readPoolState(d)
  check('a listed token is read, so the node is up: the token waits in the queue and its contract moves on', Boolean(st.tokens[COPY]) && st.retry[BAD]?.block === HEAD - 500 && !r.stuck.length && st.cursors[LAST.address] === HEAD + 1, JSON.stringify({ s: r.stuck, q: st.retry }))
  const d2 = stateDir('down', near(1_000)), r2 = await run(d2, nodeOf({ logs, bad: new Set([BAD, COPY, REG[0].address]) }), RUN_BUDGET), s2 = readPoolState(d2)
  check('...a node that does not read a listed token either is down: nothing is passed or queued, and the contract is named', !Object.keys(s2.retry).length && s2.cursors[LAST.address] === HEAD - 999 && r2.stuck.includes(LAST.id), JSON.stringify({ s: r2.stuck, q: s2.retry }))
}

console.log('a cap reached at any request')
{
  const COPY = addr(5), logs = [pool(LAST, HEAD - 500, COPY), pool(V3, HEAD - 900, addr(6)), pool(V3, HEAD - 100, addr(7))], wrong = []
  for (let requests = 1; requests <= 24; requests++) {
    const d = stateDir('cap-' + requests, { ...near(1_000), retry: { [addr(8)]: { block: 5, source: V3.id, tries: 3, since: '2026-12-28T00:00:00Z' } } }), node = nodeOf({ logs, copies: new Set([COPY]) })
    const r = await run(d, node, { ...RUN_BUDGET, requests }), st = readPoolState(d)
    const tries = st.retry[addr(8)]?.tries ?? 3
    if (node.st.requests > requests || r.stuck.length || tries !== 3 || lost(logs, st, node.st.read).length || Object.values(r.sources).some((/** @type {any} */ s) => s.error)) wrong.push([requests, node.st.requests, r.stuck, tries, r.sources])
    await run(d, nodeOf({ logs, copies: new Set([COPY]) }), RUN_BUDGET)
    if (!readPoolState(d).tokens[COPY]) wrong.push([requests, 'not kept by the next run'])
  }
  check('it is no failure of a contract or a token, no try is counted, and the next run asks what was cut', !wrong.length, JSON.stringify(wrong.slice(0, 2)))
}

console.log('a queue of tokens that cannot be read')
{
  const queued = Array.from({ length: 400 }, (_, i) => addr(20_000 + i)), good = new Set(queued.filter((_, i) => i % 5 === 0)), COPY = addr(9)
  const retry = Object.fromEntries(queued.map((a) => [a, { block: 5, source: V3.id, tries: 0, since: '2026-12-28T00:00:00Z' }]))
  const d = stateDir('queue', { ...near(1_000), retry }), opts = { logs: [pool(LAST, HEAD - 500, COPY)], bad: new Set(queued.filter((a) => !good.has(a))), copies: new Set([COPY]) }
  const node = nodeOf(opts), r = await run(d, node, RUN_BUDGET), st = readPoolState(d)
  check('the queue takes its part of the requests only: the new pools are read in the same run', r.request_cap === true && Boolean(st.tokens[COPY]) && r.progress.every((/** @type {string} */ l) => /up to the head/.test(l)) && node.st.requests <= RUN_BUDGET.requests / 2, JSON.stringify({ n: node.st.requests, p: r.progress }))
  // Settled: read, or asked alone and not read. The cap cut the rest.
  const settled = new Set([...node.st.read, ...node.st.asked.filter((x) => x.length === 1).flat()]), order = Object.keys(st.retry).map((a) => settled.has(a))
  check('what the cap left unasked is first in the queue next time', order[0] === false && order.at(-1) === true && order.indexOf(true) > order.lastIndexOf(false), JSON.stringify([order.indexOf(true), order.lastIndexOf(false)]))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
