// @ts-check
// scripts/stocks/text-batch.test.mjs: symbol() and name() of many tokens in one eth_call, where a token that burns its gas,
// refuses or answers with a flood of bytes fails alone (text-batch.mjs). The program's bytes run in a small EVM with gas
// (test-fake-evm.mjs); no network.
//
// Run: node scripts/stocks/text-batch.test.mjs
import { readTexts, readCalls, decodeBatch, encodeBatch, encodeCalls, assemble, bytesOf, BATCH, GAS_PER_CALL, MAX_TEXT, MAX_TEXT_WHOLE, MAX_PER_RUN } from './text-batch.mjs'
import { decodeText, decodeDecimals } from './text-evidence.mjs'
import { evmNode, runProgram, says, burns, reverts, floods, abiText } from './test-fake-evm.mjs'

/** @typedef {import('./test-fake-evm.mjs').Token} Token */
let pass = 0, fail = 0
/** @param {string} label @param {unknown} ok @param {unknown} [detail] */
const check = (label, ok, detail) => { if (ok) pass++; else { fail++; console.log(`  FAIL ${label}${detail === undefined ? '' : ': ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400)}`) } }
/** @param {number} n */
const addr = (n) => '0x' + (0x10000000 + n).toString(16).padStart(40, '0')
/** A node that counts what it is asked. @param {Token[]} list @param {{ gas?: number, programs?: boolean, failAt?: number }} [opts] */
function nodeOf (list, { gas, programs, failAt = Infinity } = {}) {
  const answer = evmNode({ tokens: new Map(list.map((t, i) => [addr(i), t])), gas, programs }), asked = /** @type {{ method: string, params: any[] }[]} */ ([])
  /** @param {string} _url @param {{ body: string }} init */
  const fetchImpl = async (_url, init) => {
    const { method, params } = JSON.parse(init.body)
    asked.push({ method, params })
    if (asked.length >= failAt) return { ok: false, status: 503 }
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, ...answer(method, params) }) }
  }
  return { asked, fetchImpl, calls: () => asked.filter((q) => q.method === 'eth_call').length }
}
/** @param {ReturnType<typeof nodeOf>} node @param {number} n @param {object} [more] */
const read = (node, n, more = {}) => readTexts({ chain: 'robinhood', addresses: Array.from({ length: n }, (_, i) => addr(i)), fetchImpl: node.fetchImpl, env: {}, ...more })
/** @param {import('./text-batch.mjs').TokenText | undefined} t */
const words = (t) => (t ? [t.symbol_return && decodeText(t.symbol_return), t.name_return && decodeText(t.name_return)] : null)

console.log('a batch')
{
  const node = nodeOf([says('NVDA', 'NVIDIA'), says('PEPE', ''), says('X'.repeat(200), 'long name '.repeat(30))]), got = await read(node, 4)
  check('every token gets its own two texts, whatever their length', JSON.stringify([0, 1, 2].map((i) => words(got.get(addr(i))))) === JSON.stringify([['NVDA', 'NVIDIA'], ['PEPE', ''], ['X'.repeat(200), 'long name '.repeat(30)]]), [0, 1, 2].map((i) => words(got.get(addr(i)))))
  check('...at the block that was pinned', got.get(addr(0))?.block_number === 998)
  check('an address with no contract, which gives no bytes, was not read: it may have one later', got.get(addr(3))?.unread === true && got.get(addr(3))?.empty === true && !got.get(addr(1))?.empty, got.get(addr(3)))
  check('...in one call, to no contract', node.calls() === 1 && !('to' in node.asked[2].params[0]) && node.asked[2].params[1] === '0x3e6', node.asked.map((q) => q.method))
  const long = nodeOf(Array.from({ length: 100 }, (_, i) => says('S'.repeat(480) + i, 'N'.repeat(480) + i))), all = await read(long, 100)
  check('long texts take more calls, each answer inside what a node returns', all.size === 100 && words(all.get(addr(99)))?.[1] === 'N'.repeat(480) + 99 && long.calls() > 3 && long.asked.every((q) => !q.params[0].to), [all.size, long.calls()])
}

console.log('other questions')
{
  const who = '5a'.repeat(20).padStart(64, '0')
  /** What it was asked, echoed. @type {Token} */
  const echo = (_gas, data) => ({ ok: true, data: '0x' + (data.length === 74 && data.startsWith('0x70a08231') ? data.slice(10) : 'ff'), used: 5_000 })
  const tokens = new Map([[addr(0), echo], [addr(1), burns], [addr(2), reverts], [addr(3), floods(65)], [addr(4), echo]])
  const got = decodeBatch(runProgram(encodeCalls([0, 1, 2, 3, 4].map(addr), ['70a08231'], { arg: who }), 50_000_000, tokens), 1).map(([e]) => (typeof e === 'object' ? e.data : e))
  check('a question with an argument: each contract gets the whole of it, and how each call ended is told apart', JSON.stringify(got) === JSON.stringify(['0x' + who, 'burnt', 'reverted', 'long', '0x' + who]), got)
  let refused = 0
  for (const [s, arg] of /** @type {[string[], string | undefined][]} */ ([[[], undefined], [['0x70a08231'], undefined], [['70a08231'], 'ff']])) { try { encodeCalls([addr(0)], s, { arg }) } catch (_) { refused++ } }
  check('...anything but selectors and one word of argument is refused', refused === 3)
}

console.log('tokens that break')
{
  const kinds = { burns, reverts, floods: floods(300_000), 'just over the length': floods(MAX_TEXT + 1), 'costs too much': says('NVDA', 'NVDA', GAS_PER_CALL + 1) }
  for (const [kind, token] of Object.entries(kinds)) {
    const list = Array.from({ length: MAX_PER_RUN }, (_, i) => (i % 5 === 4 ? says('T' + i, 'N' + i) : token)), node = nodeOf(list), got = await read(node, list.length)
    const good = list.every((_, i) => (i % 5 === 4 ? words(got.get(addr(i)))?.join() === `T${i},N${i}` && !got.get(addr(i))?.unread : got.get(addr(i))?.unread === true && got.get(addr(i))?.symbol_return === null))
    check(`${kind}: each fails alone, the others are read, and a full list takes a few calls`, good && got.size === list.length && node.calls() <= 4, { size: got.size, calls: node.calls() })
  }
  /** @type {Token} */
  const half = (gas, sel) => (sel === '0x95d89b41' ? burns(gas, sel) : says('', 'NVIDIA')(gas, sel))
  const got = await read(nodeOf([half, says('A')]), 2)
  check('a name is there when only the symbol breaks, and the token is still marked', words(got.get(addr(0)))?.[1] === 'NVIDIA' && got.get(addr(0))?.unread === true && words(got.get(addr(1)))?.[0] === 'A')
}

console.log('alone, with all the gas')
{
  const list = [says('NVDA', 'NVDA', 3_000_000), reverts, burns, floods(MAX_TEXT_WHOLE + 1), says('Y'.repeat(300))], node = nodeOf(list), got = await read(node, list.length, { whole: true })
  check('a costly token is read', words(got.get(addr(0)))?.[0] === 'NVDA' && !got.get(addr(0))?.unread, got.get(addr(0)))
  check('a revert is the token\'s own answer: it has no such text', got.get(addr(1))?.symbol_return === null && got.has(addr(1)) && !got.get(addr(1))?.unread)
  check('one that burns all of it stays unread', got.get(addr(2))?.unread === true)
  check('an answer too long for the program is read by a plain call', got.get(addr(3))?.symbol_return?.length === 2 + 2 * (MAX_TEXT_WHOLE + 1) && !got.get(addr(3))?.unread)
  check('...one call for each token, one more for each text of the long one, and one block for all', node.calls() === list.length + 2 && node.asked.filter((q) => q.method !== 'eth_call').length === 2, node.asked.length)
  // A proxy keeps a 64th of its gas when what is behind it burns the rest, and then reverts by itself.
  const proxy = nodeOf([(gas) => ({ ok: false, used: Math.floor(gas * 63 / 64) })])
  check('a revert after the gas was burnt inside is no answer', (await read(proxy, 1, { whole: true })).get(addr(0))?.unread === true)
}

console.log('decimals too')
{
  /** @type {Token} */
  const noDecimals = (gas, sel) => (sel === '0x313ce567' ? burns(gas, sel) : says('B')(gas, sel))
  const list = Array.from({ length: MAX_PER_RUN }, (_, i) => (i % 3 === 0 ? burns : i % 3 === 1 ? noDecimals : says('T' + i))), node = nodeOf(list)
  const got = await readCalls({ chain: 'robinhood', asks: ['symbol', 'name', 'decimals'], addresses: list.map((_, i) => addr(i)), fetchImpl: node.fetchImpl, env: {} })
  const good = list.every((_, i) => { const t = got.get(addr(i)); return i % 3 === 0 ? t?.unread && t.ends.every((e) => bytesOf(e) === null) : i % 3 === 1 ? t?.unread && decodeText(bytesOf(t.ends[0])) === 'B' && bytesOf(t.ends[2]) === null : !t?.unread && t?.ends.length === 3 && decodeText(bytesOf(t.ends[1])) === 'T' + i && decodeDecimals(bytesOf(t.ends[2])) === 18 })
  check('three calls a token, each under the limit, and each token fails alone', good && got.size === list.length && node.calls() <= 5, { size: got.size, calls: node.calls() })
  const one = nodeOf([says('A', 'A', 3_000_000), floods(MAX_TEXT_WHOLE)])
  const alone = await readCalls({ chain: 'robinhood', asks: ['symbol', 'name', 'decimals'], addresses: [addr(0), addr(1)], fetchImpl: one.fetchImpl, env: {}, whole: true })
  check('...and alone, with all the gas, by the program too: three of the longest answers fit', one.calls() === 2 && one.asked.every((q) => !q.params[0].to) && [0, 1].every((i) => alone.get(addr(i))?.unread === false && alone.get(addr(i))?.ends.every((e) => bytesOf(e))), one.asked.map((q) => q.params[0].to ?? q.method))
}

console.log('the node')
{
  const list = Array.from({ length: 200 }, (_, i) => says('T' + i))
  const no = nodeOf(list, { programs: false }), got = await read(no, 200)
  check('one that takes no call without a contract is read by Multicall3', got.size === 200 && words(got.get(addr(150)))?.[0] === 'T150' && no.asked.some((q) => q.params[0].to), got.size)
  const mixed = nodeOf([says('A'), reverts, burns, floods(MAX_TEXT_WHOLE + 1)], { programs: false }), alone = await read(mixed, 4, { whole: true })
  check('...and a token asked alone by a plain call: its text, its refusal, its burnt gas told apart', words(alone.get(addr(0)))?.[0] === 'A' && alone.get(addr(1))?.symbol_return === null && !alone.get(addr(1))?.unread && alone.get(addr(2))?.unread === true && alone.get(addr(3))?.unread === undefined, [...alone.values()].map((t) => t.unread))
  const refusals = nodeOf([says('A'), reverts], { programs: false }), some = await read(refusals, 2)
  check('...while a refusal in the shared call, where another may have taken the gas, is no answer yet', some.get(addr(1))?.unread === true && !some.get(addr(0))?.unread)
  const small = nodeOf(Array.from({ length: 60 }, (_, i) => (i % 2 ? burns : says('T' + i))), { gas: 8_000_000 }), few = await read(small, 60)
  check('one with little gas for a call settles fewer tokens in each, and all of them in the end', few.size === 60 && small.calls() > 3 && words(few.get(addr(58)))?.[0] === 'T58', small.calls())
  const cut = nodeOf(list, { failAt: 4 }), part = await read(cut, 200)
  check('one that fails part-way: what was read stays, and the rest is not there', part.size > 50 && part.size < 200 && !part.has(addr(199)), part.size)
  check('...where an address with no contract was not read either', (await read(nodeOf([says('A')], { programs: false }), 2)).get(addr(1))?.empty === true)
  // A plain call that gives no bytes for the name, while the symbol answers.
  /** @type {Token} */
  const slip = (gas, sel) => (sel === '0x06fdde03' ? { ok: true, data: '0x', used: 100 } : says('NVDA', 'NVIDIA')(gas, sel))
  const slipped = (await read(nodeOf([slip], { programs: false }), 1, { whole: true })).get(addr(0))
  check('asked alone by plain calls, no bytes to one question only is no answer', slipped?.unread === true && slipped.name_return === null && !slipped.empty && Boolean(slipped.symbol_return), slipped)
  const stats = { program: 0, fallback: 0 }
  await read(nodeOf(list), 200, { stats }); await read(nodeOf(list, { programs: false }), 10, { stats })
  check('the reads are counted, those by Multicall3 apart', stats.program === 2 && stats.fallback === 1, stats)
  /** @param {object} more */
  const refused = async (more) => { const node = nodeOf(list); try { await read(node, 3, more); return [''] } catch (e) { return [String(e), node.calls()] } }
  const [behind, asked] = await refused({ atLeast: 999 }), [other] = await refused({ chainId: 8453 })
  check('a node behind the block that named the tokens reads nothing, and says so', /is at block 998, behind 999/.test(String(behind)) && asked === 0 && (await read(nodeOf(list), 3, { atLeast: 998 })).size === 3, behind)
  check('...nor does one on another chain', /on chain 4663, not 8453/.test(String(other)) && (await read(nodeOf(list), 3, { chainId: 4663 })).size === 3, other)
  /** @type {{ block?: { number: number, hash: string } | null }} */
  const pin = {}
  const one = nodeOf(list)
  await read(one, 3, { pin }); await read(one, 3, { pin })
  check('the caller\'s pin: the block is asked for once', pin.block?.number === 998 && one.asked.length === 4, one.asked.map((q) => q.method))
  check('no more than a list\'s worth is asked', (await read(nodeOf([]), MAX_PER_RUN + 50)).size === MAX_PER_RUN && BATCH < MAX_PER_RUN)
}

console.log('the answer\'s bytes')
{
  /** @param {unknown} hex */
  const throws = (hex) => { try { decodeBatch(hex); return false } catch (_) { return true } }
  check('anything the program cannot have returned is refused', ['0x', '0x02', '0x01ffff', '0x010004aabb0000', '0x01fffff', null, 5].every(throws))
  check('the marks and the bytes', JSON.stringify(decodeBatch('0x01ffff0002aabbfffefffd')) === JSON.stringify([['reverted', { data: '0xaabb' }], ['burnt', 'long']]))
  let said = ''
  try { assemble('NOPE') } catch (e) { said = String(e) }
  check('a word that is no instruction is refused', /no such word: NOPE/.test(said))
  check('no token: the program returns its first byte alone', runProgram(encodeBatch([]), 50_000_000, new Map()) === '0x01')
  check('the made-up EVM itself runs out of gas', (() => { try { runProgram(encodeBatch([addr(0)]), 56_000, new Map([[addr(0), says('A')]])); return false } catch (e) { return /out of gas/.test(String(e)) } })() && abiText('A').length === 194)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
