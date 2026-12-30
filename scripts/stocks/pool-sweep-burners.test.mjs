// @ts-check
// scripts/stocks/pool-sweep-burners.test.mjs: a flood of tokens whose symbol() burns all its gas does not hold the pool
// sweep back (outside review, 28.12). Such tokens can be made on purpose, by the hundred, to keep a look-alike unread while
// it is sold. Whole runs, hour after hour, with the real reader and a small EVM behind a made-up node (test-fake-evm.mjs).
// No network; the numbers are the test's own.
//
// Run: node scripts/stocks/pool-sweep-burners.test.mjs [tokens that break an hour]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { poolSweepChecks } from './health-check.mjs'
import { runPoolSweep, readPoolState, poolSources, tokensOfLog, readSplitting, POOL_FILE, CONFIRMATIONS, RUN_BUDGET, QUEUE_SHARE, RETRY_TRIES, RETRY_PER_RUN, NO_CONTRACT_PER_RUN, NO_CONTRACT_MAX, TOPIC } from './pool-sweep.mjs'
import { evmNode, says, burns, reverts, floods } from './test-fake-evm.mjs'

/** @typedef {import('./test-fake-evm.mjs').Token} Token */
/** @typedef {{ address: string, block: number, topics: string[] }} Log */
let pass = 0, fail = 0
/** @param {string} label @param {unknown} ok @param {unknown} [detail] */
const check = (label, ok, detail) => { if (ok) pass++; else { fail++; console.log(`  FAIL ${label}${detail === undefined ? '' : ': ' + JSON.stringify(detail).slice(0, 500)}`) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pool-burners-'))
const SRC = poolSources('robinhood'), REG = ['d0', 'd1', 'd2'].map((x, i) => ({ issuer: 'robinhood', address: '0x' + x.repeat(20), symbol: ['NVDA', 'TSLA', 'AAPL'][i], name: ['NVIDIA', 'Tesla', 'Apple'][i] + ' • Robinhood Token' }))
const WETH = '0x' + '0b'.repeat(20), HEAD = 40_000_000, HOUR = 36_000
/** @param {number} n */
const addr = (n) => '0x' + (0x10000000 + n).toString(16).padStart(40, '0')
/** @param {string} a */
const word = (a) => '0x' + '0'.repeat(24) + a.slice(2)

/** A chain that grows by the hour, and the node of one run on it. */
function chainOf () {
  const tokens = /** @type {Map<string, Token>} */ (new Map([...REG.map((r) => /** @type {[string, Token]} */ ([r.address, says(r.symbol, r.name)])), [WETH, says('WETH')]])), logs = /** @type {Log[]} */ ([])
  let n = 0
  return {
    tokens, logs, head: HEAD,
    /** @param {{ id: string, address: string, topics: string[][] }} src @param {number} block @param {Token} token */
    add (src, block, token) {
      const a = addr(n++), t = src.topics[0][0], pair = [word(a), word(WETH)]
      tokens.set(a, token); logs.push({ address: src.address, block, topics: t === TOPIC.v4Initialize ? [t, '0x' + 'ab'.repeat(32), ...pair] : [t, ...pair] })
      return a
    },
    /** `lag`: the node that is asked for texts is so many blocks behind the one that gave the head.
     * @param {string} dir @param {{ deadlineMs?: number | null, latency?: number, budget?: object, lag?: number, programs?: boolean, on?: number, at?: number }} [opts] @returns {Promise<any>} */
    async run (dir, { deadlineMs = null, latency = 0, budget = RUN_BUDGET, lag = 0, programs = true, on = 4663, at = 0 } = {}) {
      const block = this.head + CONFIRMATIONS - lag, later = new Set(logs.filter((l) => l.block > block).flatMap(tokensOfLog))
      const answer = evmNode({ tokens: new Map([...tokens].filter(([a]) => a === WETH || !later.has(a))), block, programs, chainId: on })
      let sent = 0, clock = 1.8e12 + at
      /** @param {string} _url @param {{ body: string }} init */
      const fetchImpl = async (_url, init) => {
        sent++; clock += latency
        const { method, params } = JSON.parse(init.body), q = params[0]
        /** @type {any} */
        let r = answer(method, params)
        if (method === 'eth_blockNumber') r = { result: '0x' + (this.head + CONFIRMATIONS).toString(16) }
        if (method === 'eth_getLogs') {
          const of = [q.address].flat(), from = parseInt(q.fromBlock, 16), to = parseInt(q.toBlock, 16)
          r = { result: logs.filter((l) => l.block >= from && l.block <= to && of.includes(l.address) && q.topics[0].includes(l.topics[0])).map((l) => ({ address: l.address, topics: l.topics, blockNumber: '0x' + l.block.toString(16) })) }
        }
        return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, ...r }) }
      }
      const s = await runPoolSweep(/** @type {any} */ ({ chain: 'robinhood', chainId: 4663, dir, registry: REG, fetchImpl, env: {}, now: () => clock, sleep: async (/** @type {number} */ ms) => { clock += ms }, deadlineMs, budget }))
      return { ...s, sent, took: clock - 1.8e12 - at }
    },
  }
}
/** @param {string} name */
const near = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d); fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify({ cursors: Object.fromEntries(SRC.map((s) => [s.address, HEAD + 1])), tokens: {}, retry: {} })); return d }
/** Text only when it is asked with a good deal of gas. @type {Token} */
const shy = (gas, sel) => (gas < 1_000_000 ? reverts(gas, sel) : says('NVDA', 'NVIDIA')(gas, sel))

const EACH = Number(process.argv[2] || 100)
console.log(`${EACH} tokens an hour that break, among 300 others, for thirty hours`)
{
  const chain = chainOf(), d = near('flood'), breaks = [burns, burns, burns, floods(10_000)], copies = /** @type {{ a: string, hour: number, kept: number | null, hidden: boolean }[]} */ ([]), bad = new Set()
  let most = 0, late = 0, lost = 0, behind = 0, slow = 0, queue = 0, reads = 0, again = 0
  for (let hour = 0; hour < 30; hour++) {
    const at = chain.head + 1
    chain.head += HOUR
    for (let i = 0; i < 300; i++) chain.add(SRC[i % 2 ? 0 : i % SRC.length], at + i * 100, i % 50 ? says('PEPE' + i) : reverts)
    // They stand all over the hour, on every contract, before and after each look-alike.
    for (let i = 0; i < EACH; i++) {
      const token = breaks[i % breaks.length], a = chain.add(SRC[i % SRC.length], at + (i * 37 % EACH) * Math.floor(HOUR / EACH), token)
      if (token === burns) bad.add(a)
    }
    for (const [i, s] of SRC.entries()) copies.push({ a: chain.add(s, at + 1_000 * (i + 1), says('NVDA', 'NVIDIA')), hour, kept: null, hidden: false })
    copies.push({ a: chain.add(SRC[hour % SRC.length], at + 20_000, hour % 2 ? shy : says('NVDA', 'NVDA', 5_000_000)), hour, kept: null, hidden: true })
    const r = await chain.run(d, { deadlineMs: 240_000, latency: 250 }), st = readPoolState(d)
    most = Math.max(most, r.sent); slow = Math.max(slow, r.took); queue = r.retry_queue; reads = Math.max(reads, r.reads)
    if (!r.done || r.stuck.length || r.error || r.request_cap && r.sent >= RUN_BUDGET.requests) behind++
    for (const c of copies) if (c.kept == null && st.tokens[c.a]) c.kept = hour
    for (const a of chain.logs.flatMap(tokensOfLog)) if (bad.has(a) && !st.retry[a] && !st.given_up?.[a]) lost++
    again += Object.values(st.retry).filter((/** @type {any} */ q) => q.tries > RETRY_TRIES).length
  }
  late = copies.filter((c) => c.kept == null ? !(c.hidden && c.hour === 29) : c.kept > c.hour + (c.hidden ? 1 : 0)).length
  if (process.argv[2]) console.log(JSON.stringify({ most, slow, queue, reads, late, worst: Math.max(...copies.map((c) => (c.kept ?? 99) - c.hour)), behind, lost }))
  check('every look-alike is kept by the run of its own hour, on every contract', copies.filter((c) => !c.hidden && c.kept !== c.hour).length === 0, copies.filter((c) => !c.hidden && c.kept !== c.hour).slice(0, 3))
  check('one that costs too much for the batch, or refuses under little gas, is kept by the next run', late === 0, copies.filter((c) => c.hidden && c.kept !== c.hour + 1).slice(0, 3))
  check('every run reads all contracts up to the head, inside its requests and its time', behind === 0 && most < RUN_BUDGET.requests / 2 && slow < 240_000, { behind, most, slow })
  check('a token that breaks is never dropped without a word: it waits, or is named as given up', lost === 0, lost)
  check('the queue holds a day of them and no more', queue > 0 && queue <= EACH * (RETRY_TRIES + 2) + 20, queue)
  const st = readPoolState(d)
  check('...and those of the first hour have been given up', again === 0 && Object.keys(st.given_up ?? {}).length >= EACH / 2, Object.keys(st.given_up ?? {}).length)
}

console.log('a token that breaks, from its first read to the end')
{
  const chain = chainOf(), d = near('one'), at = chain.head + 1, asked = /** @type {number[]} */ ([]), gas = /** @type {number[]} */ ([])
  let hour = 0
  chain.head += HOUR
  const BAD = chain.add(SRC[0], at, (g, sel) => { if (sel === '0x95d89b41') { asked.push(hour); gas.push(g) } return burns(g, sel) })
  for (; hour < 30; hour++) await chain.run(d)
  const runs = [...new Set(asked)]
  check('it is asked every run at first, then after 3, 6 and 12 runs, and given up after a day of runs', JSON.stringify(runs) === '[0,1,2,3,6,12,24]' && Boolean(readPoolState(d).given_up?.[BAD]), runs)
  check('with all the gas once, and under the limit the other times', gas.filter((g) => g > 40_000_000).length === 1 && gas[1] > 40_000_000 && gas.length === runs.length, gas)
  // A contract that starts to answer later (its code can change behind a proxy) is kept by the next ask.
  const d2 = near('turns'), turned = chainOf()
  turned.head += HOUR
  const LATER = turned.add(SRC[0], at, burns)
  for (let i = 0; i < 5; i++) await turned.run(d2)
  turned.tokens.set(LATER, says('NVDA', 'NVIDIA'))
  for (let i = 0; i < 3; i++) await turned.run(d2)
  check('one that answers later is kept, and leaves the queue', Boolean(readPoolState(d2).tokens[LATER]) && !readPoolState(d2).retry[LATER], readPoolState(d2).retry)
  const d3 = near('name'), half = chainOf()
  half.head += HOUR
  const NAMED = half.add(SRC[0], at, (g, sel) => (sel === '0x95d89b41' ? burns(g, sel) : says('', 'NVIDIA • Robinhood Token')(g, sel)))
  await half.run(d3)
  check('one whose symbol breaks and whose name resembles a listed token is kept at once', readPoolState(d3).tokens[NAMED]?.name === 'NVIDIA • Robinhood Token', readPoolState(d3).retry)
}

console.log('a look-alike read by half')
{
  const chain = chainOf(), d = near('half'), at = chain.head + 1, SYMBOL = '0x95d89b41', COMPANY = 'NVIDIA'
  /** An answer with so many zero bytes after it. @param {Token} token @returns {Token} */
  const padded = (token) => (gas, sel) => { const r = token(gas, sel); return { ...r, data: r.data + '00'.repeat(2_000) } }
  /** One of the two answers in another way. @param {string} sel @param {Token} token @returns {Token} */
  const only = (sel, token) => (gas, s) => ((s === SYMBOL) === (sel === 'symbol') ? token : says('NVDA', COMPANY))(gas, s)
  const ways = /** @type {[string, Token][]} */ ([['long', padded(says('NVDA', COMPANY))], ['costly', says('NVDA', COMPANY, 250_000)], ['shy', (gas, sel) => (gas < 1_000_000 ? reverts(gas, sel) : says('NVDA', COMPANY)(gas, sel))]])
  const kinds = /** @type {[string, Token][]} */ (ways.flatMap(([w, t]) => [[`name ${w}`, only('name', t)], [`symbol ${w}`, only('symbol', t)], [`both ${w}`, t]]))
  const made = kinds.map(([kind, token], i) => ({ kind, a: chain.add(SRC[i % SRC.length], at + i, token) }))
  // Its name never answers: a ticker is all that is known of it.
  const NEVER = chain.add(SRC[0], at + 50, only('name', burns))
  chain.head += HOUR
  await chain.run(d)
  const half = Object.values(readPoolState(d).tokens).filter((t) => t.symbol == null || t.name == null)
  check('none is kept on a borrowed ticker while its name was not read', half.length === 0, half)
  await chain.run(d)
  const st = readPoolState(d), lost = made.filter(({ a }) => st.tokens[a]?.symbol !== 'NVDA' || st.tokens[a]?.name !== COMPANY).map((x) => x.kind)
  check('every one is kept whole by the next run: too long, too costly or shy of little gas, in its name, its symbol or both', made.length === 9 && lost.length === 0, lost)
  for (let i = 0; i < 26; i++) await chain.run(d)
  check('...and one whose name never answers is given up by name, not kept as a ticker', !readPoolState(d).tokens[NEVER] && Boolean(readPoolState(d).given_up?.[NEVER]), readPoolState(d).tokens[NEVER])
}

console.log('a node that lags, an address with no contract yet, a node of another chain')
{
  const chain = chainOf(), d = near('lag'), COPY = chain.add(SRC[0], chain.head + HOUR - 5, says('NVDA', 'NVIDIA'))
  chain.head += HOUR
  const r = await chain.run(d, { lag: 80 })
  check('a block behind the head the pools were read up to is no answer: the token is not dropped, and the reason is said', !readPoolState(d).tokens[COPY] && r.done === false && /is at block \d+, behind \d+/.test(JSON.stringify(r.sources)), r.sources)
  await chain.run(d)
  check('...and it is kept once the node is there', Boolean(readPoolState(d).tokens[COPY]), readPoolState(d).cursors)
  // The pool can be made first and the token after it.
  const LATER = chain.add(SRC[0], chain.head + 10, says('NVDA', 'NVIDIA')), token = chain.tokens.get(LATER)
  chain.tokens.delete(LATER)
  chain.head += HOUR
  await chain.run(d)
  const q = readPoolState(d).retry[LATER]
  chain.tokens.set(LATER, token ?? burns)
  await chain.run(d)
  check('an address with no contract is asked again, with the others, and is kept once it has one', q?.tries === 0 && q.failed === undefined && Boolean(readPoolState(d).tokens[LATER]), q)
  const NEXT = chain.add(SRC[0], chain.head + 10, says('NVDA', 'NVIDIA'))
  chain.head += HOUR
  const other = await chain.run(d, { on: 8453 })
  check('a node of another chain: nothing is swept, and that is said', /on chain 8453, not 4663/.test(other.error) && other.done === false && !readPoolState(d).retry[NEXT], other)
}

console.log('a pool for an address that never has a contract')
{
  const chain = chainOf(), d = near('bare'), BARE = chain.add(SRC[0], chain.head + 5, burns), DEAD = chain.add(SRC[0], chain.head + 6, burns)
  chain.tokens.delete(BARE)
  chain.head += HOUR
  let given = 0, r = await chain.run(d)
  for (let i = 0; i < 25; i++) { r = await chain.run(d); given += r.given_up }
  const st = readPoolState(d), DAY = 24 * 3600_000
  check('it leaves the queue after a day of runs and is kept apart: only a token that was not read is given up by name', given === 1 && !st.retry[BARE] && !st.given_up?.[BARE] && Boolean(st.given_up?.[DEAD]) && st.no_contract?.[BARE]?.block === HEAD + 5, [given, st.given_up, st.no_contract])
  check('...the run counts it and says it', r.no_contract === 1 && r.progress.some((/** @type {string} */ l) => /1 address\(es\) named by pools have no contract/.test(l)), [r.no_contract, r.progress])
  const soon = await chain.run(d, { at: DAY - 1 }), quiet = await chain.run(d, { at: DAY })
  check('...it is not asked before its day is over, once then, and waits for the next day', soon.retried === 0 && quiet.retried === 1 && quiet.given_up === 0 && quiet.no_contract === 1 && (await chain.run(d, { at: DAY + 3600_000 })).retried === 0, [soon.retried, quiet.retried, quiet.no_contract])
  chain.tokens.set(BARE, says('NVDA', 'NVIDIA'))
  const met = await chain.run(d, { at: 2 * DAY }), after = readPoolState(d)
  check('a look-alike made there days after its pool is kept, as first named by that pool', after.tokens[BARE]?.symbol === 'NVDA' && after.tokens[BARE].pool_block === HEAD + 5 && !after.no_contract[BARE] && !after.retry[BARE] && met.no_contract === 0, [after.tokens[BARE], after.no_contract])
}
{
  // Made there later, and it burns its gas: a day of tries like any token, then the alarm.
  const chain = chainOf(), d = near('bare-burns'), BARE = chain.add(SRC[0], chain.head + 5, burns), at = 24 * 3600_000
  fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify({ ...readPoolState(d), no_contract: { [BARE]: { block: 7, source: SRC[0].id, since: '2026-12-01T00:00:00.000Z', asked: '2026-12-01T00:00:00.000Z' } } }))
  const first = await chain.run(d, { at }), q = readPoolState(d).retry[BARE]
  let given = first.given_up
  for (let i = 0; i < 26; i++) given += (await chain.run(d, { at })).given_up
  check('one that is there by then and cannot be read has its own day of tries, and is then given up by name', first.given_up === 0 && q?.tries <= 1 && q.block === 7 && given === 1 && Boolean(readPoolState(d).given_up?.[BARE]), [first.given_up, q, given])
}
{
  // More of them than one run looks at, and more than are kept.
  const chain = chainOf(), d = near('bare-many'), day = (/** @type {number} */ n) => new Date(1.8e12 - n * 24 * 3600_000).toISOString()
  const list = Array.from({ length: NO_CONTRACT_MAX }, (_, i) => /** @type {[string, object]} */ ([addr(500_000 + i), { block: 7, source: SRC[0].id, since: day(i === 4_000 ? 90 : 40), asked: day(i >= 9_000 ? 9 : 2) }]))
  const GONE = chain.add(SRC[0], 7, burns)
  chain.tokens.delete(GONE)
  fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify({ ...readPoolState(d), no_contract: Object.fromEntries(list), retry: { [GONE]: { block: 7, source: SRC[0].id, tries: RETRY_TRIES - 1, since: day(1), no_code: true } } }))
  const r = await chain.run(d), st = readPoolState(d), now = day(0), asked = list.filter(([a]) => st.no_contract[a]?.asked === now).map(([a]) => a)
  check('a run looks at so many of them and no more, those asked the longest ago first', asked.length === NO_CONTRACT_PER_RUN && asked.every((a) => list.findIndex(([x]) => x === a) >= 9_000) && r.sent < 20, [asked.length, r.sent])
  check('past the most that are kept the one known longest goes, with the alarm, and the run says so', r.given_up === 1 && r.no_contract === NO_CONTRACT_MAX && r.no_contract_dropped === 1 && !st.no_contract[list[4_000][0]] && Boolean(st.no_contract[GONE]) && r.progress.some((/** @type {string} */ l) => /are not looked at any more/.test(l)), [r.no_contract, r.no_contract_dropped])
}

console.log('a node that refuses the program')
{
  const chain = chainOf(), root = path.join(tmp, 'refuses'), d = path.join(root, 'stock-peg'), roots = { robinhood: root }
  fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify({ cursors: Object.fromEntries(SRC.map((s) => [s.address, HEAD + 1])), tokens: {}, retry: {} }))
  /** @param {boolean} programs */
  const hour = async (programs) => {
    chain.add(SRC[0], chain.head + 5, says('PEPE')); chain.head += HOUR
    const r = await chain.run(d, { programs }), h = poolSweepChecks({ roots, env: {} })
    return { r, said: h.lines.some((l) => /Multicall3/.test(l)), bad: h.checks.find((c) => c.key === 'pool-sweep-reads:robinhood')?.bad }
  }
  const good = await hour(true), first = await hour(false), second = await hour(false), back = await hour(true)
  check('the run counts it and says it', !good.r.text_reads && first.r.text_reads?.fallback > 0 && first.r.text_reads.program === 0 && first.r.progress.some((/** @type {string} */ l) => /fell back to Multicall3/.test(l)), first.r.text_reads)
  check('stp-health says it after one run, is red after two, and green once the program is taken again', JSON.stringify([good, first, second, back].map((x) => [x.said, x.bad])) === JSON.stringify([[false, false], [true, false], [true, true], [false, false]]), [good, first, second, back].map((x) => [x.said, x.bad]))
}

console.log('more of them than the queue can ask')
{
  const chain = chainOf(), d = near('more'), at = chain.head + 1
  chain.head += HOUR
  for (let i = 0; i < 700; i++) chain.add(SRC[i % SRC.length], at + i * 10, burns)
  await chain.run(d, { deadlineMs: 240_000, latency: 250 })
  const before = Object.keys(readPoolState(d).retry), at2 = chain.head + 1
  chain.head += HOUR
  const COPY = chain.add(SRC.at(-1) ?? SRC[0], at2 + 5, says('NVDA', 'NVIDIA'))
  const st0 = readPoolState(d)
  // One more waits behind them all, for a read that failed by the node's fault.
  const QUIET = chain.add(SRC[0], HEAD - 5, says('TSLA', 'Tesla'))
  st0.retry[QUIET] = { block: HEAD - 5, source: SRC[0].id, tries: 0, since: '2026-12-28T00:00:00Z' }
  fs.writeFileSync(path.join(d, POOL_FILE), JSON.stringify(st0))
  // A slow node: the queue's time is up before its requests are.
  const r = await chain.run(d, { deadlineMs: 240_000, latency: 1_000 }), st = readPoolState(d), left = Object.keys(st.retry)
  check('they take their part of the requests and of the time, and the new pools are read in the same run', Boolean(st.tokens[COPY]) && r.done && r.sent <= RUN_BUDGET.requests * (QUEUE_SHARE + 0.1) && r.took < 240_000 * (QUEUE_SHARE + 0.2), { sent: r.sent, took: r.took, done: r.done })
  check('a token that waits for another reason does not wait for them', Boolean(st.tokens[QUIET]), st.retry[QUIET])
  check('the ones not asked stay in front, with no try counted', before.length === 700 && left.length === 700 && st.retry[left[0]].tries === 0 && st.retry[left.at(-1) ?? ''].tries === 1 && RETRY_PER_RUN < 700, [st.retry[left[0]], st.retry[left.at(-1) ?? '']])
}

console.log('the listed tokens that say whether the node is up')
{
  const BAD = addr(9_000), [FIRST, , LAST] = REG.map((r) => r.address), asked = /** @type {string[][]} */ ([])
  /** @param {Set<string>} silent */
  const split = (silent) => readSplitting(/** @type {any} */ ({ part: [BAD], sleep: async () => {}, known: [FIRST, LAST], read: async (/** @type {string[]} */ list) => { asked.push(list); return new Map(list.filter((a) => !silent.has(a)).map((a) => [a, { block_number: 1, symbol_return: null, name_return: null }])) } }))
  check('the first cannot be read: the second is asked, and the node is up', (await split(new Set([BAD, FIRST]))).up === true && JSON.stringify(asked) === JSON.stringify([[BAD], [FIRST], [LAST]]), asked)
  asked.length = 0
  check('the first is read: the second is not asked', (await split(new Set([BAD]))).up === true && asked.length === 2, asked)
  check('neither is read: the node is down', (await split(new Set([BAD, FIRST, LAST]))).up === false)
  // The same in a whole run, on a node that takes no call without a contract, so one token fails its whole list.
  const d = near('two'), logs = [{ address: SRC[0].address, block: HEAD + 10, topics: [SRC[0].topics[0][0], '0x' + 'ab'.repeat(32), word(BAD), word(BAD)] }], silent = new Set([BAD, FIRST])
  /** @param {string} _u @param {{ body: string }} init */
  const fetchImpl = async (_u, init) => { const { method, params: [q] } = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ result: method === 'eth_blockNumber' ? '0x' + (HEAD + HOUR).toString(16) : method === 'eth_getLogs' ? logs.filter((l) => [q.address].flat().includes(l.address) && l.block >= parseInt(q.fromBlock, 16) && l.block <= parseInt(q.toBlock, 16)).map((l) => ({ ...l, blockNumber: '0x' + l.block.toString(16) })) : null }) } }
  const r = await runPoolSweep(/** @type {any} */ ({ chain: 'robinhood', dir: d, registry: REG, fetchImpl, env: {}, sleep: async () => {}, deadlineMs: null, readEvidence: async (/** @type {{ addresses: string[] }} */ { addresses }) => new Map(addresses.some((a) => silent.has(a)) ? [] : addresses.map((a) => [a, { block_number: 1, symbol_return: null, name_return: null }])) }))
  check('...so the contract moves on and the token waits in the queue', Boolean(readPoolState(d).retry[BAD]) && !r.stuck?.length && r.done === true, { stuck: r.stuck, done: r.done })
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
