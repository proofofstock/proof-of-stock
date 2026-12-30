// @ts-check
// packages/proofofstock-guard/server-action.test.mjs: the guard never takes `action` (or `code`) from the server's
// /verify answer. It decides from the answer's facts and gives its own action (actionOf), so the server moving
// issuer_listed from buy_ok to check_before_buy (24.12) changes no guard decision, and a server answer that says buy_ok
// about a look-alike does not make the guard buy it. Not shipped: package.json `files` does not name it.
//
// Run: node packages/proofofstock-guard/server-action.test.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGuard, actionOf, REASON_CODES } from './index.mjs'
import { buyAction } from './agentkit.mjs'
import { withBaseRpc } from './examples/fake-base-rpc.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
let passed = 0, failed = 0
/** @param {string} label @param {boolean} cond @param {string} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const LISTED = '0xb200000000000000000000397293cb8cda9a10c5', COPY = '0x35b76a8fbfbac68c449a4a4a8d1bcda0d486f703'
/** @param {number} status @param {unknown} body */
const ans = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body })
const PROOF = { issuer: 'coinbase', addresses_sha256: 'a'.repeat(64), reproduce: 'curl ...', stale: false, read_at: new Date().toISOString() }
const ISSUER_BODY = { tokens: [{ contract_address: LISTED, symbol: 'SNDKc' }] }

/** A server whose /verify answers carry the given code/action fields beside the same facts. @param {Record<string, unknown>} listedExtra @param {Record<string, unknown>} copyExtra */
const serverWith = (listedExtra, copyExtra) => withBaseRpc(async (/** @type {string} */ url) => {
  if (String(url).startsWith('https://api.coinbase.com/')) return ans(200, ISSUER_BODY)
  const a = new URL(url).searchParams.get('address')
  if (a === LISTED) return ans(200, { listed: true, issuer: 'coinbase', symbol: 'SNDKc', address: LISTED, registries_checked: ['coinbase:base'], impostor: null, registry_age_s: 60, list_proof: PROOF, ...listedExtra })
  if (a === COPY) return ans(200, { listed: false, symbol: null, address: COPY, registries_checked: ['coinbase:base'], impostor: { kinds: ['registry_symbol'], imitates_symbol: 'SNDKc', listed_address: LISTED }, ...copyExtra })
  return ans(404, {})
})

/** @param {any} fetchImpl */
const decide = async (fetchImpl) => {
  const g = createGuard(/** @type {any} */ ({ fetchImpl, retryDelayMs: 0 }))
  const l = await g.beforeBuy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'SNDK' })
  const c = await g.beforeBuy({ chain: 'base', tokenAddress: COPY, claimedSymbol: 'SNDKc' })
  return { l, c }
}
/** @param {any} d */
const key = (d) => JSON.stringify([d.allow, d.decision, d.reason_code, d.action])

console.log('the guard decides by facts, never by the server\'s action')
{
  const none = await decide(serverWith({}, {}))
  const before = await decide(serverWith({ code: 'issuer_listed', action: 'buy_ok' }, { code: 'imitates', action: 'do_not_buy' }))
  const after = await decide(serverWith({ code: 'issuer_listed', action: 'check_before_buy' }, { code: 'imitates', action: 'do_not_buy' }))
  check('a listed token is allowed with the guard\'s own action buy_ok, with no code or action in the answer', none.l.allow === true && none.l.decision === 'listed' && none.l.action === 'buy_ok', key(none.l))
  check('...the same when the server says issuer_listed / buy_ok (before 24.12)', key(before.l) === key(none.l), key(before.l))
  check('...and the same when the server says issuer_listed / check_before_buy (since 24.12)', key(after.l) === key(none.l), key(after.l))
  const lying = await decide(serverWith({ action: 'do_not_buy' }, { code: 'issuer_listed', action: 'buy_ok' }))
  check('a look-alike the server labels issuer_listed / buy_ok is still refused as an impostor, action do_not_buy', lying.c.allow === false && lying.c.decision === 'impostor' && lying.c.action === 'do_not_buy', key(lying.c))
  check('...and a listed token the server labels do_not_buy is decided as without it', key(lying.l) === key(none.l), key(lying.l))
}

console.log('ask_human is never a buy')
{
  // The server's check_before_buy answers ask_human too (27.12); the guard's own is needs_approval. Both mean: not bought.
  const asks = Object.keys(REASON_CODES).filter((c) => REASON_CODES[/** @type {keyof typeof REASON_CODES} */ (c)] === 'ask_human')
  check('a refusal whose code asks a human keeps the action ask_human, and an allow never carries it', asks.length > 0 && asks.every((c) => actionOf(/** @type {any} */ ({ allow: false, reason_code: c })) === 'ask_human' && actionOf(/** @type {any} */ ({ allow: true, reason_code: c })) === 'buy_ok'), asks.join())
  /** @param {any} approve */
  const buy = async (approve) => {
    /** @type {unknown[]} */
    const swaps = []
    const options = /** @type {any} */ ({ fetchImpl: serverWith({}, {}), retryDelayMs: 0, policy: { maxPerBuyUsd: 60, maxPerDayUsd: 60, approveAboveUsd: 20 }, ...(approve ? { approve } : {}) })
    const d = await createGuard(options).beforeBuy({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'SNDK', usd: 30 })
    const said = await buyAction(options, { swap: async (/** @type {unknown} */ q) => { swaps.push(q); return { ok: true } } }).invoke({ chain: 'base', tokenAddress: LISTED, claimedSymbol: 'SNDK', usd: 30 })
    return { d, said, swaps: swaps.length }
  }
  const nobody = await buy(null), no = await buy(async () => false), yes = await buy(async () => true)
  check('nobody to ask, or a no: allow false with the action ask_human, and the swap never runs', [nobody, no].every((x) => x.d.allow === false && x.d.action === 'ask_human' && x.swaps === 0 && /^REFUSE .*Nothing bought\.$/.test(x.said)), JSON.stringify([key(nobody.d), nobody.said, nobody.swaps, key(no.d), no.said, no.swaps]))
  check('...a yes: allow, buy_ok, one swap, so it is the missing yes that stopped it', yes.d.allow === true && yes.d.action === 'buy_ok' && yes.swaps === 1, JSON.stringify([key(yes.d), yes.said, yes.swaps]))
}

console.log('the shipped source reads no action or code off an answer body')
{
  const src = fs.readFileSync(path.join(here, 'index.mjs'), 'utf8')
  const reads = src.split('\n').filter((l) => /\b(?:body|g\.body|rs\[k\]|v\.body|r\.body)\s*(?:\?\.|\.)\s*(?:action|code)\b/.test(l))
  check('index.mjs never reads body.action or body.code', reads.length === 0, reads.join(' | '))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
