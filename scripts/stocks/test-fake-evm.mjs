// @ts-check
// scripts/stocks/test-fake-evm.mjs: a small EVM and a made-up node around it, for the tests of the batched text read
// (text-batch.mjs). The program is run instruction by instruction, with gas, so a test holds what the bytes do and not what
// their source says. Only the instructions the program uses are here; any other fails the call, as an unknown one does.
// A token is a function: the gas it may use and the selector in, how it ended and what it used out.
import { MULTICALL3, decodeAggregate3Calldata, encodeAggregate3Result } from './onchain-pools.mjs'

/** @typedef {{ ok: boolean, data?: string, used: number }} Ended */
/** @typedef {(gas: number, selector: string) => Ended} Token */

const SYMBOL = '0x95d89b41', NAME = '0x06fdde03'
/** An ABI string, as 0x hex. @param {string} s */
export const abiText = (s) => { const h = Buffer.from(s).toString('hex'); return '0x' + '20'.padStart(64, '0') + (h.length / 2).toString(16).padStart(64, '0') + h.padEnd(Math.ceil(h.length / 64) * 64, '0') }
/** A token that says its text for `cost` gas, and runs out under less. @param {string} symbol @param {string} [name] @param {number} [cost] @returns {Token} */
export const says = (symbol, name = symbol, cost = 3_000) => (gas, sel) => (gas < cost ? { ok: false, used: gas } : { ok: true, data: sel === SYMBOL ? abiText(symbol) : sel === NAME ? abiText(name) : '0x' + '12'.padStart(64, '0'), used: cost })
/** Burns whatever it is given. @type {Token} */
export const burns = (gas) => ({ ok: false, used: gas })
/** Has no such function. @type {Token} */
export const reverts = () => ({ ok: false, used: 300 })
/** Answers with so many zero bytes. @param {number} bytes @returns {Token} */
export const floods = (bytes) => () => ({ ok: true, data: '0x' + '00'.repeat(bytes), used: 5_000 })

/** Runs a program with no contract behind it; what it returns, or a throw in a node's words.
 * @param {string} data @param {number} gasLimit @param {Map<string, Token>} tokens */
export function runProgram (data, gasLimit, tokens) {
  const code = Buffer.from(data.slice(2), 'hex'), stack = /** @type {bigint[]} */ ([])
  let mem = Buffer.alloc(0), gas = gasLimit - 53_000 - code.length * 16, pc = 0, ret = Buffer.alloc(0)
  /** @param {number} n */
  const pay = (n) => { gas -= n; if (gas < 0) throw new Error('out of gas') }
  const pop = () => { const v = stack.pop(); if (v === undefined) throw new Error('stack underflow'); return v }
  const num = () => { const v = pop(); if (v > 0xffffffffn) throw new Error('out of gas'); return Number(v) }
  /** @param {bigint} v */
  const put = (v) => { stack.push(BigInt.asUintN(256, v)) }
  /** @param {number} words */
  const cost = (words) => 3 * words + Math.floor(words * words / 512)
  /** @param {number} from @param {number} size */
  const grow = (from, size) => { const words = Math.ceil((from + size) / 32); if (size && words * 32 > mem.length) { pay(cost(words) - cost(mem.length / 32)); mem = Buffer.concat([mem, Buffer.alloc(words * 32 - mem.length)]) } }
  /** @param {Buffer} src @param {boolean} strict */
  const copy = (src, strict) => {
    const to = num(), from = num(), size = num()
    if (strict && from + size > src.length) throw new Error('return data out of bounds')
    pay(3 * Math.ceil(size / 32)); grow(to, size)
    for (let i = 0; i < size; i++) mem[to + i] = src[from + i] ?? 0
  }
  /** @param {number} to */
  const jump = (to) => { if (code[to] !== 0x5b) throw new Error('invalid jump destination'); pc = to }
  for (;;) {
    const op = code[pc++]
    if (op === undefined) return '0x'
    pay(3)
    if (op >= 0x60 && op <= 0x7f) { const n = op - 0x5f; put(BigInt('0x' + code.subarray(pc, pc + n).toString('hex'))); pc += n; continue }
    if (op >= 0x80 && op <= 0x8f) { const v = stack.at(-(op - 0x7f)); if (v === undefined) throw new Error('stack underflow'); put(v); continue }
    if (op === 0x90) { const a = pop(), b = pop(); put(a); put(b); continue }
    if (op === 0x01) put(pop() + pop())
    else if (op === 0x03) { const a = pop(); put(a - pop()) } else if (op === 0x10) { const a = pop(); put(a < pop() ? 1n : 0n) } else if (op === 0x11) { const a = pop(); put(a > pop() ? 1n : 0n) } else if (op === 0x15) put(pop() === 0n ? 1n : 0n)
    else if (op === 0x1b) { const by = pop(); put(pop() << by) } else if (op === 0x1c) { const by = pop(); put(pop() >> by) } else if (op === 0x38) put(BigInt(code.length))
    else if (op === 0x39) copy(code, false)
    else if (op === 0x3d) put(BigInt(ret.length))
    else if (op === 0x3e) copy(ret, true)
    else if (op === 0x50) pop()
    else if (op === 0x51) { const at = num(); grow(at, 32); put(BigInt('0x' + mem.subarray(at, at + 32).toString('hex'))) } else if (op === 0x52) { const at = num(), v = pop(); grow(at, 32); mem.write(v.toString(16).padStart(64, '0'), at, 'hex') } else if (op === 0x53) { const at = num(), v = pop(); grow(at, 1); mem[at] = Number(v & 0xffn) } else if (op === 0x56) jump(num())
    else if (op === 0x57) { const to = num(); if (pop() !== 0n) jump(to) } else if (op === 0x5a) put(BigInt(gas))
    else if (op === 0x5b) continue
    else if (op === 0xfa) {
      const asked = Number(pop()), to = '0x' + pop().toString(16).padStart(40, '0'), from = num(), size = num()
      pop(); pop(); pay(2_600); grow(from, size)
      const given = Math.min(asked, gas - Math.floor(gas / 64)), token = tokens.get(to)
      const r = token ? token(given, '0x' + mem.subarray(from, from + size).toString('hex')) : { ok: true, data: '0x', used: 0 }
      pay(Math.min(given, r.used)); ret = Buffer.from((r.data ?? '0x').slice(2), 'hex'); put(r.ok ? 1n : 0n)
    } else if (op === 0xf3) {
      const from = num(), size = num()
      grow(from, size)
      const out = Buffer.from(mem.subarray(from, from + size))
      if (out.length > 24_576) throw new Error('max code size exceeded')
      if (out[0] === 0xef) throw new Error('invalid code: must not begin with 0xef')
      pay(200 * out.length)
      return '0x' + out.toString('hex')
    } else throw new Error(`invalid opcode: 0x${op.toString(16)}`)
  }
}

/**
 * What a node answers for a block and for an eth_call: the program, a token's own call, or Multicall3, where every call has
 * all the gas that is left. `programs: false`: a node that refuses a call to no contract. null for any other method (the test's own part).
 * @param {{ tokens: Map<string, Token>, gas?: number, programs?: boolean, block?: number, chainId?: number }} p
 * @returns {(method: string, params: any[]) => { result?: unknown, error?: { code: number, message: string } } | null}
 */
export function evmNode ({ tokens, gas = 50_000_000, programs = true, block = 1_000, chainId = 4663 }) {
  return (method, params) => {
    if (method === 'eth_getBlockByNumber') { const n = params[0] === 'latest' ? block : parseInt(params[0], 16); return { result: { number: '0x' + n.toString(16), hash: '0x' + n.toString(16).padStart(64, '0'), timestamp: '0x' + (1_700_000_000 + n).toString(16) } } }
    if (method === 'eth_chainId') return { result: '0x' + chainId.toString(16) }
    if (method !== 'eth_call') return null
    const { to, data } = params[0]
    try {
      if (!to) { if (!programs) throw new Error('missing field to'); return { result: runProgram(data, gas, tokens) } }
      if (to !== MULTICALL3) {
        const token = tokens.get(to), r = token ? token(gas, data) : { ok: true, data: '0x', used: 0 }
        if (!r.ok) throw new Error(r.used >= gas ? 'out of gas' : 'execution reverted')
        return { result: r.data }
      }
      let left = gas
      const results = decodeAggregate3Calldata(data).map((/** @type {{ to: string, data: string }} */ c) => {
        const given = left - Math.floor(left / 64), token = tokens.get(c.to), r = token ? token(given, c.data) : { ok: true, data: '0x', used: 0 }
        left -= r.used + 5_000
        if (left < 0) throw new Error('out of gas')
        return { success: r.ok, data: r.data ?? '0x' }
      })
      return { result: encodeAggregate3Result(results) }
    } catch (e) { return { error: { code: -32000, message: String(e instanceof Error ? e.message : e) } } }
  }
}
