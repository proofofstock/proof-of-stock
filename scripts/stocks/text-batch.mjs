// @ts-check
// scripts/stocks/text-batch.mjs: symbol() and name() of many tokens in one eth_call, where a token that burns all its gas
// fails alone.
//
// Why (28.12, outside review): Multicall3 gives each call all the gas that is left. A symbol() that burns it takes the
// whole batch with it, so finding one such token cost a list many reads, and anyone can make them by the hundred: a flood
// of them held the pool sweep back while other look-alikes waited.
//
// How: the eth_call names no contract (`to` is left out), so the node runs our own small program (PROGRAM) for that one
// call. Nothing is deployed and nothing is written. The program asks each token with a gas limit (GAS_PER_CALL) and copies
// at most MAX_TEXT bytes of an answer, so neither a burnt call nor a huge answer reaches the tokens after it. It stops by
// itself before the node's gas or the size of an answer runs out, and says how many tokens it settled: the rest go into the
// next request.
//
// ⚠ A CALL THAT FAILS UNDER A LIMIT IS NOT AN ANSWER. A token can cost more than the limit, or look at the gas it was given and
//   refuse. Such a token is marked `unread`; whoever reads it asks once more with `whole`: alone, with all the gas the node
//   gives. There a revert is the token's own answer (it has no such text), as it was before.
// ⚠ ANSWERS OF NO BYTES TO EVERY CALL ARE NOT "NO TEXT": it is what an address with no contract behind it gives, one not
//   deployed yet or not there yet at the block of a node that lags. Such a token is `unread` and `empty`. A block older than
//   the caller's `atLeast`, or a node on another chain, answers for nothing at all.
// ⚠ A node that does not take a call without a contract is read by Multicall3, and a token asked alone by a plain eth_call.
//   `stats` counts both ways, because there one such token fails its whole list again.
//
// readCalls() reads any of ASKS; readTexts() is symbol() and name() for the pool sweep. Lists longer than one, what a node
// did not answer, and the second ask with all the gas: text-read-all.mjs.
import { pinBlock, rpcAtBlock, rpcUrlOf, multicall, call, ONCHAIN, RPC_LARGE_TIMEOUT_MS } from './onchain-pools.mjs'

/** @typedef {(url: string, init: any) => Promise<any>} FetchLike */
/** @typedef {{ number: number, hash: string }} Block */
/** What a token said at a block. `unread`: at least one of its two calls did not answer, so a null there is not "no text".
 * `empty`: neither gave a byte.
 * @typedef {{ block_number: number, symbol_return: string | null, name_return: string | null, unread?: boolean, empty?: boolean }} TokenText */
/** Reads answered by the program, and by the other way because the program was not. @typedef {{ program: number, fallback: number }} Stats */
/** One call's end: its bytes; 'reverted'; 'burnt' (it failed after more than half of the gas it could use); 'long'.
 * @typedef {{ data: string } | 'reverted' | 'burnt' | 'long'} CallEnd */
/** What a token's calls ended in, in the order they were asked. `unread`: at least one of them is no answer.
 * `empty`: none gave a byte.
 * @typedef {{ block_number: number, ends: CallEnd[], unread: boolean, empty?: boolean }} TokenCalls */
/** What a read is given besides its tokens. `pin`: the caller's, one for a list: the block is asked for once and is there for
 * the reads after it. `whole`: each token alone, with all the gas the node gives. `atLeast`: the block that named the tokens; a
 * node that is not there yet has not read them, and that is thrown in words, as is a node on another chain than `chainId`.
 * @typedef {{ chain: string, chainId?: number | null, addresses: string[], fetchImpl?: FetchLike, env?: NodeJS.ProcessEnv, pin?: { block?: Block | null }, whole?: boolean, atLeast?: number, stats?: Stats }} Asked */

/** The questions a token can be asked, none with an argument, and their selectors. */
export const ASKS = Object.freeze({ symbol: '95d89b41', name: '06fdde03', decimals: '313ce567' })
/** @typedef {keyof typeof ASKS} Ask */
/** The most tokens one read takes. */
export const MAX_PER_RUN = 300

/** Gas for one call. A plain token needs a few thousand, one behind two proxies some tens of thousands. */
export const GAS_PER_CALL = 200_000
/** The longest answer taken in a batch, in bytes, and the longest when a token is asked alone: one to each of ASKS has to
 * fit in ROOM. */
export const MAX_TEXT = 1_024
export const MAX_TEXT_WHOLE = 7_900
/** Tokens named in one request; the program settles as many as the node's gas allows. */
export const BATCH = 150
/** The bytes the program may return: a node takes them for a new contract's code, which has a limit of 24,576. */
const ROOM = 24_000
/** Gas kept for the end: the same rule charges 200 for each byte returned. */
const GAS_TO_RETURN = 5_000_000
/** @param {number} asks how many calls each token gets */
const limitsOf = (asks) => ({
  batch: { gas: GAS_PER_CALL, max: MAX_TEXT, need: Math.ceil(asks * GAS_PER_CALL * 65 / 64) + 60_000 + GAS_TO_RETURN },
  // A limit over what is left gives the call all of it but a 64th, which is enough for name() after a burnt symbol().
  whole: { gas: 0xffffffff, max: MAX_TEXT_WHOLE, need: 0 },
})

/** @type {Readonly<Record<string, string>>} */
const OPCODE = Object.freeze({ ADD: '01', SUB: '03', LT: '10', GT: '11', ISZERO: '15', SHL: '1b', SHR: '1c', CODESIZE: '38', CODECOPY: '39', RETURNDATASIZE: '3d', RETURNDATACOPY: '3e', POP: '50', MLOAD: '51', MSTORE: '52', MSTORE8: '53', JUMP: '56', JUMPI: '57', GAS: '5a', DUP1: '80', SWAP1: '90', RETURN: 'f3', STATICCALL: 'fa' })
/** @param {number} n @param {number} bytes */
const push = (n, bytes) => { if (!(n >= 0 && n < 256 ** bytes)) throw new Error(`text batch: ${n} does not fit`); return '0x' + n.toString(16).padStart(bytes * 2, '0') }

/**
 * The program, in EVM assembly: `0x…` pushes a constant, `@x` pushes the place of `x:`, `;` starts a comment. The tokens'
 * addresses, 20 bytes each, follow its last byte (`@end`). Memory: 0x00 the selector, 0x20 where the next address is, 0x40
 * where the next answer goes, 0x60 the token, 0x80 on the answers.
 * It returns one byte 01, then for each settled token an answer to each of `asks`: two bytes of length and the bytes, or,
 * with no bytes, ffff reverted, fffe burnt, fffd too long.
 * `arg`: 32 bytes given to every call after its selector (a wallet, for balanceOf). The call's data is then at 0x80 and the
 * answers start at 0xc0.
 * @param {readonly string[]} asks selectors @param {{ gas: number, max: number, need: number, arg?: string, own?: boolean }} limits
 */
const PROGRAM = (asks, { gas, max, need, arg, own = false }) => {
  const from = arg ? 0xc0 : 0x80, data = arg ? '0x80' : '0x00', at = push(from, 1)
  return `
  0x01 ${at} MSTORE8   ${push(from + 1, 1)} 0x40 MSTORE   @end 0x20 MSTORE
next:                                            ; stop at the last address, or when gas or room is short of one token more
  CODESIZE 0x20 MLOAD LT ISZERO @done JUMPI
  GAS ${push(need, 4)} GT @done JUMPI
  0x40 MLOAD ${push(from + ROOM - asks.length * (max + 2), 2)} LT @done JUMPI
  0x14 0x20 MLOAD 0x6c CODECOPY
${asks.map((k, i) => `  0x${k} @r${i} @ask JUMP\nr${i}:\n`).join('')}  0x20 MLOAD 0x14 ADD 0x20 MSTORE   @next JUMP
ask:                                             ; [selector, return to]
  SWAP1 0xe0 SHL ${data} MSTORE   ${arg ? `0x${arg} 0x84 MSTORE   ` : ''}GAS
  0x00 0x00 ${arg ? '0x24' : '0x04'} ${data} 0x60 MLOAD ${push(gas, 4)} STATICCALL @ok JUMPI
  DUP1 GAS SWAP1 SUB SWAP1 ${own ? `POP ${push(gas >> 1, 4)}` : '0x01 SHR'} LT           ; more than half of the gas there was before the call (own: of its limit): burnt
  0xffff SUB 0x00 SWAP1 @put JUMP
ok:
  POP RETURNDATASIZE ${push(max, 2)} LT @long JUMPI
  RETURNDATASIZE 0x00 0x40 MLOAD 0x02 ADD RETURNDATACOPY
  RETURNDATASIZE RETURNDATASIZE @put JUMP
long:
  0x00 0xfffd
put:                                             ; [return to, bytes after the length, the length or the mark]
  DUP1 0x08 SHR 0x40 MLOAD MSTORE8   0x40 MLOAD 0x01 ADD MSTORE8
  0x40 MLOAD ADD 0x02 ADD 0x40 MSTORE   JUMP
done:
  ${at} 0x40 MLOAD SUB ${at} RETURN
`
}

/** The program's bytes, as hex with no 0x. @param {string} source */
export function assemble (source) {
  const words = source.replace(/;.*$/gm, '').split(/\s+/).filter(Boolean)
  /** @param {string} w */
  const size = (w) => (w.startsWith('@') ? 3 : w.startsWith('0x') ? w.length / 2 : 1)
  /** @type {Map<string, number>} */
  const at = new Map()
  let pc = 0
  for (const w of words) { if (w.endsWith(':')) at.set(w.slice(0, -1), pc); pc += size(w) }
  at.set('end', pc)
  return words.map((w) => {
    if (w.endsWith(':')) return '5b'
    if (w.startsWith('0x')) return (0x5f + w.length / 2 - 1).toString(16) + w.slice(2)
    const op = w.startsWith('@') ? at.get(w.slice(1)) : OPCODE[w]
    if (op == null) throw new Error(`text batch: no such word: ${w}`)
    return typeof op === 'number' ? '61' + op.toString(16).padStart(4, '0') : op
  }).join('')
}
/** @type {Map<string, string>} */
const built = new Map()
/** @param {readonly Ask[]} asks @param {boolean} whole */
function codeOf (asks, whole) {
  const key = `${asks} ${whole}`
  let code = built.get(key)
  if (code === undefined) { code = assemble(PROGRAM(asks.map((k) => ASKS[k]), limitsOf(asks.length)[whole ? 'whole' : 'batch'])); built.set(key, code) }
  return code
}

/** @type {readonly Ask[]} */
const TEXT = Object.freeze(['symbol', 'name'])
/** The eth_call data for these tokens. @param {string[]} addresses @param {boolean} [whole] @param {readonly Ask[]} [asks] */
export const encodeBatch = (addresses, whole = false, asks = TEXT) => '0x' + codeOf(asks, whole) + addresses.map((a) => a.slice(2).toLowerCase()).join('')

/**
 * The eth_call data for other questions, asked together: every contract each of `selectors` (8 hex characters), `arg` (32
 * bytes, 64 hex characters) after each. An answer is at most `max` bytes. Read what it returns with decodeBatch(hex, selectors.length);
 * 'burnt' is a call that failed after more than half of its own limit.
 * @param {string[]} addresses @param {readonly string[]} selectors @param {{ arg?: string, max?: number }} [opts]
 */
export function encodeCalls (addresses, selectors, { arg, max = 64 } = {}) {
  if (!selectors.length || selectors.some((s) => !/^[0-9a-f]{8}$/.test(s)) || (arg !== undefined && !/^[0-9a-f]{64}$/.test(arg))) throw new Error('text batch: not a selector or an argument')
  return '0x' + assemble(PROGRAM(selectors, { ...limitsOf(selectors.length).batch, max, arg, own: true })) + addresses.map((a) => a.slice(2).toLowerCase()).join('')
}

/** What the program returned: for each token it settled, in order, how its `asks` calls ended. Throws on anything it cannot
 * have returned. @param {unknown} hex @param {number} [asks] @returns {CallEnd[][]} */
export function decodeBatch (hex, asks = TEXT.length) {
  const h = typeof hex === 'string' && /^0x01([0-9a-f]{2})*$/i.test(hex) ? hex.slice(4) : null
  if (h == null) throw new Error('text batch: not its answer')
  /** @type {CallEnd[]} */
  const ends = []
  for (let p = 0; p < h.length;) {
    const n = parseInt(h.slice(p, p + 4), 16)
    p += 4
    if (n >= 0xfffd) { ends.push(n === 0xffff ? 'reverted' : n === 0xfffe ? 'burnt' : 'long'); continue }
    if (!(n * 2 <= h.length - p)) throw new Error('text batch: cut short')
    ends.push({ data: '0x' + h.slice(p, p + n * 2) })
    p += n * 2
  }
  if (ends.length % asks) throw new Error('text batch: cut short')
  return Array.from({ length: ends.length / asks }, (_, i) => ends.slice(asks * i, asks * (i + 1)))
}

/** The bytes of a call that answered, else null. @param {CallEnd} end */
export const bytesOf = (end) => (typeof end === 'object' ? end.data : null)

/**
 * How `asks` of each address end, all at one block. A Map address -> TokenCalls with every token that was settled, the
 * broken ones marked `unread`; an address that is not in it was not read (the node, or a run's cap on requests).
 * @param {Asked & { asks: readonly Ask[] }} q
 * @returns {Promise<Map<string, TokenCalls>>}
 */
export async function readCalls ({ chain, chainId = null, asks, addresses, fetchImpl = fetch, env = process.env, pin = {}, whole = false, atLeast = 0, stats = { program: 0, fallback: 0 } }) {
  /** @type {Map<string, TokenCalls>} */
  const out = new Map()
  const { url } = rpcUrlOf(chain, env)
  let rest = [...new Set(addresses.map((a) => String(a).toLowerCase()))].slice(0, MAX_PER_RUN)
  if (!(/** @type {any} */ (ONCHAIN)[chain]) || !url || !rest.length) return out
  if (!pin.block) {
    let block, id
    try { block = await pinBlock(fetchImpl, url); id = chainId == null ? null : Number(await rpcAtBlock(fetchImpl, url, 'eth_chainId', [], RPC_LARGE_TIMEOUT_MS)) } catch (_) { return out }
    if (id !== chainId) throw new Error(`the node is on chain ${id}, not ${chainId}`)
    if (block.number < atLeast) throw new Error(`the node is at block ${block.number}, behind ${atLeast}`)
    pin.block = block
  }
  const block = /** @type {Block} */ (pin.block), at = '0x' + block.number.toString(16)
  // Under a limit a revert may be the limit's doing; alone, with all the gas, it is the token's answer.
  /** @param {string} a @param {CallEnd[]} ends */
  const settle = (a, ends) => {
    const empty = ends.every((e) => bytesOf(e) === '0x'), unread = empty || ends.some((e) => typeof e === 'string' && !(whole && e === 'reverted'))
    out.set(a, { block_number: block.number, ends, unread, ...(empty ? { empty } : {}) })
  }
  // The way without the program. Together: Multicall3, with no limit for a token, so one can fail them all. Alone: a plain
  // eth_call for each question, whose error says whether the token refused or burnt its gas. False: the node did not answer.
  /** @param {string[]} part */
  const before = async (part) => {
    try {
      if (!whole) {
        const res = await multicall(fetchImpl, url, part.flatMap((a) => asks.map((k) => call(a, ASKS[k]))), block.number)
        part.forEach((a, i) => settle(a, res.slice(asks.length * i, asks.length * (i + 1)).map((r) => (r.success ? { data: r.data } : 'reverted'))))
        return true
      }
      /** @type {CallEnd[]} */
      const ends = []
      for (const k of asks) {
        try { ends.push({ data: await rpcAtBlock(fetchImpl, url, 'eth_call', [{ to: part[0], data: '0x' + ASKS[k] }, at], RPC_LARGE_TIMEOUT_MS) }) } catch (e) {
          const said = String(e instanceof Error ? e.message : e)
          if (/out ?of ?gas|gas required exceeds|gas limit|invalid\w* ?opcode/i.test(said)) ends.push('burnt')
          else if (/revert/i.test(said)) ends.push('reverted')
          else return false
        }
      }
      // No bytes to one question and an answer to another: a node that slipped, or a token that says nothing there. Neither is
      // taken for "it has none" on this way.
      const none = ends.every((e) => bytesOf(e) === '0x')
      settle(part[0], ends.map((e) => (!none && bytesOf(e) === '0x' ? 'burnt' : e)))
      return true
    } catch (_) { return false }
  }
  while (rest.length) {
    const part = rest.slice(0, whole ? 1 : BATCH)
    /** @type {CallEnd[][]} */
    let ends = []
    try { ends = decodeBatch(await rpcAtBlock(fetchImpl, url, 'eth_call', [{ data: encodeBatch(part, whole, asks) }, at], RPC_LARGE_TIMEOUT_MS), asks.length) } catch (_) { /* read the way without it */ }
    if (!ends.length || ends.length > part.length) {
      if (!(await before(part))) return out
      stats.fallback++
      rest = rest.slice(part.length); continue
    }
    stats.program++
    for (const [i, e] of ends.entries()) {
      // Asked alone, an answer too long for the program is read without it.
      if (whole && e.includes('long') && await before([part[i]])) continue
      settle(part[i], e)
    }
    rest = rest.slice(ends.length)
  }
  return out
}

/**
 * symbol() and name() of `addresses`, for the pool sweep: readCalls() as TokenText.
 * @param {Asked} q
 * @returns {Promise<Map<string, TokenText>>}
 */
export async function readTexts (q) {
  const got = await readCalls({ ...q, asks: TEXT })
  return new Map([...got].map(([a, { block_number: n, ends: [symbol, name], unread, empty }]) => [a, { block_number: n, symbol_return: bytesOf(symbol), name_return: bytesOf(name), ...(unread ? { unread } : {}), ...(empty ? { empty } : {}) }]))
}
