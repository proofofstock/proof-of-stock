// scripts/stocks/logs-limits.test.mjs: a node that serves a log query only up to so many addresses x blocks. A window for
// several contracts is that number divided by how many there are; a refusal for size narrows the window and is never held
// against a contract or a group. A made-up node, no network. The numbers below are the test's own, but for the node's words.
//
// Run: node scripts/stocks/logs-limits.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TOPIC, runPoolSweep, readPoolState, poolSources, logsWindow, POOL_FILE, CONFIRMATIONS, MAX_SPAN } from './pool-sweep.mjs'
import { logsLimitsFor, windowOf, learnLimits, OPERATOR_LOGS_AREA, LEAST_BLOCKS } from './logs-limits.mjs'

let pass = 0, fail = 0
const check = (label, ok, detail) => { if (ok) pass++; else { fail++; console.log(`  FAIL ${label}${detail ? ': ' + detail : ''}`) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'logs-limits-'))
const noSleep = async () => {}
const KEYED = 'https://lb.drpc.live/robinhood/not-a-real-key', OTHER = 'https://node.example/rpc', PUBLIC = 'https://rpc.mainnet.chain.robinhood.com'
const SRC = poolSources('robinhood'), LAST = SRC.at(-1), HEAD = 1_000_000
const REG = [{ issuer: 'robinhood', address: '0x' + 'd0'.repeat(20), symbol: 'NVDA', name: 'NVIDIA • Robinhood Token' }]
const word = (a) => '0x' + '0'.repeat(24) + a.slice(2)
const COPY = '0x' + 'c1'.repeat(20), COPY2 = '0x' + 'c2'.repeat(20), WETH = '0x' + '0b'.repeat(20)
const pool = (block, token) => ({ address: LAST.address, topics: [LAST.topics[0][0], word(token), word(WETH)], block })
const LOGS = [pool(5, COPY), pool(HEAD, COPY2)]
const abiString = (s) => '0x' + '20'.padStart(64, '0') + Buffer.byteLength(s).toString(16).padStart(64, '0') + Buffer.from(s).toString('hex').padEnd(64, '0')
const readEvidence = async ({ addresses }) => new Map(addresses.map((a) => [a, { block_number: 7, symbol_return: abiString(a === WETH ? 'WETH' : 'NVDA'), name_return: abiString(a === WETH ? 'Wrapped Ether' : 'NVDA') }]))

// The node: `area` addresses x blocks and `span` blocks in one query, refused in the real node's words and way.
// `says`: the limit of addresses x blocks its refusal names, when that is not the one it holds to.
function nodeOf ({ area = Infinity, says = area, span = Infinity, head = HEAD, terse = false }) {
  const asked = [], refused = []
  const fetchImpl = async (_u, init) => {
    const { method, params } = JSON.parse(init.body), answer = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) })
    if (method === 'eth_blockNumber') return answer('0x' + (head + CONFIRMATIONS).toString(16))
    if (method === 'eth_getBlockByNumber') return answer({ timestamp: '0x' + (1_700_000_000 + parseInt(params[0], 16)).toString(16) })
    const q = params[0], from = parseInt(q.fromBlock, 16), to = parseInt(q.toBlock, 16), of = [q.address].flat(), blocks = to - from + 1
    const no = (message) => { refused.push({ n: of.length, blocks }); return { ok: false, status: 500, text: async () => JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: 22, message } }) } }
    if (blocks > span) return no(`eth_getLogs range over ${span} blocks is not supported on robinhood`)
    if (of.length * blocks > area) return no(`eth_getLogs on robinhood is limited to ${says} addresses x blocks` + (terse ? '' : ` and this request needs ${of.length * blocks}, narrow the fromBlock/toBlock range or filter on fewer addresses`))
    asked.push({ n: of.length, blocks })
    return answer(LOGS.filter((l) => of.includes(l.address) && l.block >= from && l.block <= to && q.topics[0].includes(l.topics[0])).map((l) => ({ address: l.address, topics: l.topics, blockNumber: '0x' + l.block.toString(16) })))
  }
  return { fetchImpl, asked, refused }
}
const run = (name, node, url, state = null) => {
  const dir = path.join(tmp, name)
  fs.mkdirSync(dir, { recursive: true })
  if (state) fs.writeFileSync(path.join(dir, POOL_FILE), JSON.stringify(state))
  return runPoolSweep({ chain: 'robinhood', dir, registry: REG, fetchImpl: node.fetchImpl, env: { STP_RPC_ROBINHOOD: url }, sleep: noSleep, readEvidence, deadlineMs: null }).then((r) => ({ r, st: readPoolState(dir) }))
}
const whole = ({ r, st }) => r.done === true && !r.stuck.length && Object.values(r.sources).every((s) => !s.error) && Boolean(st.tokens[COPY] && st.tokens[COPY2])

console.log('what is known of a node, and what its refusal says')
{
  const known = logsLimitsFor('robinhood', KEYED, MAX_SPAN.robinhood)
  check('drpc.org on Robinhood Chain: 200,000 addresses x blocks, beside its limit of blocks', OPERATOR_LOGS_AREA['drpc.org'].robinhood === 200_000 && known.area === 200_000 && known.span === 100_000, JSON.stringify(known))
  check('a window for several contracts is that number over how many there are', windowOf(known, 7) === 28_571 && windowOf(known, 4) === 50_000)
  check('...and for one or two the limit of blocks holds', windowOf(known, 1) === 100_000 && windowOf(known, 2) === 100_000)
  check('a node with no known limit, the chain\'s public one among them, keeps the sweep\'s window for any number', [PUBLIC, OTHER].every((u) => windowOf(logsLimitsFor('robinhood', u, MAX_SPAN.robinhood), 7) === MAX_SPAN.robinhood))
  const l = { span: 1_000_000, area: Infinity }
  check('the real words of a refusal are read: addresses x blocks', learnLimits(l, 'answered 500: eth_getLogs on robinhood is limited to 200000 addresses x blocks and this request needs 399604, narrow the fromBlock/toBlock range or filter on fewer addresses') && l.area === 200_000 && l.span === 1_000_000, JSON.stringify(l))
  check('...and blocks alone', learnLimits(l, 'eth_getLogs range over 100000 blocks is not supported on robinhood') && l.span === 100_000 && l.area === 200_000, JSON.stringify(l))
  learnLimits(l, 'limited to 900000 addresses x blocks'); learnLimits(l, 'range over 500000 blocks is not supported')
  check('a larger number later never widens what is known', l.span === 100_000 && l.area === 200_000, JSON.stringify(l))
  const low = { span: 100_000, area: 200_000 }
  check('a limit under LEAST_BLOCKS for each contract is a refusal for size, and is not kept', learnLimits(low, 'limited to 1 addresses x blocks', 7) && learnLimits(low, `limited to ${7 * LEAST_BLOCKS - 1} addresses x blocks`, 7) && learnLimits(low, 'range over 1 blocks is not supported') && low.area === 200_000 && low.span === 100_000, JSON.stringify(low))
  check('...one at LEAST_BLOCKS is', learnLimits(low, `limited to ${7 * LEAST_BLOCKS} addresses x blocks`, 7) && windowOf(low, 7) === LEAST_BLOCKS, JSON.stringify(low))
  check('other words name no limit, and no limit makes a window of no block', !learnLimits(l, 'internal error') && !learnLimits(l, undefined) && l.area === 200_000 && windowOf({ span: 100, area: 3 }, 7) === 1)
}

console.log('a run on the node whose limit is known')
{
  const node = nodeOf({ area: 200_000, span: 100_000 }), x = await run('known', node, KEYED)
  check('no call is spent on a refusal', node.refused.length === 0, JSON.stringify(node.refused.slice(0, 3)))
  check('all contracts are read together, each query as wide as the node serves, and every look-alike is kept', whole(x) && node.asked.every((w) => w.n === SRC.length) && node.asked[0].blocks === 28_571, JSON.stringify({ a: node.asked.slice(0, 2), s: x.r.stuck }))
  const hour = 30_000, cursors = (back) => ({ cursors: Object.fromEntries(SRC.map((s) => [s.address, HEAD + 1 - back])), tokens: {}, retry: {} })
  const h1 = nodeOf({ area: 200_000, span: 100_000 }), h2 = nodeOf({ area: 200_000, span: 100_000 })
  const one = await run('hour', h1, KEYED, cursors(hour)), two = await run('missed', h2, KEYED, cursors(2 * hour))
  check('an hour of blocks of every contract, and an hour that was missed, take a few queries', one.r.done && two.r.done && h1.asked.length === 2 && h2.asked.length === 3 && !h1.refused.length && !h2.refused.length, JSON.stringify([h1.asked, h2.asked]))
}

console.log('a run on a node whose limit is not known, or is lower than what is known')
{
  const node = nodeOf({ area: 200_000 }), x = await run('unknown', node, OTHER)
  check('one refusal teaches it: no second one in the run', node.refused.length === 1 && whole(x), JSON.stringify({ refused: node.refused.slice(0, 4), s: x.r.stuck }))
  check('...the group stays a group: no contract is asked alone for a refusal of size', node.asked.length > 0 && node.asked.every((w) => w.n === SRC.length), JSON.stringify(node.asked.slice(0, 3)))
  check('...and its next window is the widest the node serves, not a half of a half', node.asked[0].blocks === 28_571, JSON.stringify(node.asked[0]))
  // The two more are the block times of the two look-alikes.
  check('...the refused call counts in the run\'s calls', x.r.calls === node.asked.length + node.refused.length + 2, JSON.stringify({ calls: x.r.calls, asked: node.asked.length }))
  const terse = nodeOf({ area: 200_000, terse: true }), t = await run('terse', terse, OTHER)
  check('the limit alone, with no word of a range, is a refusal for size too: the group stays a group', whole(t) && terse.refused.length === 1 && terse.asked.every((w) => w.n === SRC.length), JSON.stringify({ r: terse.refused.length, a: terse.asked[0] }))
  const both = nodeOf({ area: 200_000, span: 20_000 }), y = await run('both', both, OTHER)
  check('a node with both limits teaches both', whole(y) && both.refused.length === 1 && both.asked[0].blocks === 20_000, JSON.stringify(both.refused))
  const lower = nodeOf({ area: 70_000, span: 100_000 }), z = await run('lower', lower, KEYED)
  check('a node that lowered its limit is followed, for one refused call', whole(z) && lower.refused.length === 1 && lower.asked[0].blocks === 10_000, JSON.stringify({ r: lower.refused, a: lower.asked[0] }))
  // A refusal that names a limit no node has: it is not kept, and the window is found by halves.
  for (const [name, url, area] of [['absurd', OTHER, 2_000_000], ['absurd-known', KEYED, 150_000]]) {
    const node = nodeOf({ area, says: 1 }), a = await run(name, node, url)
    check(`a refusal that names an absurdly small limit (${name}) does not make every window one block: the run reads all`, whole(a) && node.refused.length > 0 && node.asked.every((w, i) => w.n === SRC.length && (w.blocks > 10_000 || i === node.asked.length - 1)), JSON.stringify({ done: a.r.done, refused: node.refused.length, asked: node.asked.slice(0, 3) }))
  }
  const free = nodeOf({}), w = await run('public', free, PUBLIC)
  check('the public node is asked as it always was: the sweep\'s own window, for all contracts at once', whole(w) && free.asked[0].n === SRC.length && free.asked[0].blocks === MAX_SPAN.robinhood, JSON.stringify(free.asked[0]))
}

console.log('a window the node refuses at every size')
{
  let calls = 0, err = null
  const never = async () => { calls++; return { ok: false, status: 500, text: async () => JSON.stringify({ error: { code: 22, message: 'eth_getLogs on robinhood is limited to 1 addresses x blocks and this request needs 2' } }) } }
  try { await logsWindow({ fetchImpl: never, url: OTHER, source: { address: [LAST.address, SRC[0].address], topics: [[TOPIC.v4Initialize]] }, from: 0, to: 9, sleep: noSleep }) } catch (e) { err = e }
  check('it ends at one block, with the node\'s words and what it cost', calls === 5 && err?.calls === 5 && /limited to 1 addresses x blocks/.test(err.message), JSON.stringify({ calls, e: err?.message }))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
