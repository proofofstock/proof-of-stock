// apps/next-steps.test.mjs: `next` and the fix lines (owner, 15.12, "agent experience"). Every answer of
// check_before_buy, simulate_buy, verify_stock_tokens, find_stock_token and get_stock_passport carries steps from a
// closed set, built from our own words and checked addresses; a look-alike is never named as the thing to buy, check or
// pick. A bad_arguments or not_found error says how to fix it in one line. First the builders, then the site on the
// loopback (NVDAc listed once, DUPc twice, a look-alike copying NVDAc and one called FAKEc).
//
// Run: node apps/next-steps.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { NEXT_ACTIONS, NEXT_TOOLS, NOTE_OF, step, nextOfCheck, nextOfVerify, nextOfFind, nextOfPassport, nextOfSimulate, nextOfTickerRefusal, impostorsOf } from '../evm/core/stocks/next-steps.mjs'
import { FIX_OF, FIX_HTTP_OF, withNextBody, withFix, nextFor, guarded, bodyWithFix, messageWithFix, withNextResult, decoratorFaults, setDecoratorLog } from './next-steps-web.mjs'
import { createStocksWeb } from './stocks-web.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const J = (x) => JSON.stringify(x)
const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20), X = '0x' + 'e9'.repeat(20)
const UNTIL = '2026-12-15T12:00:30Z'
// Every step names a look-alike only to say not to buy it.
const buyTargets = (steps) => steps.filter((s) => s.action !== 'do_not_buy').flatMap((s) => [s.address, s.args?.token, s.args?.address, ...(s.candidates || [])]).filter(Boolean)
{
  // The schema's closed list of next actions is NEXT_ACTIONS, in order: a new action is added in both or neither.
  const sch = fs.readFileSync(new URL('../docs/reference/passport.schema.json', import.meta.url), 'utf8')
  const en = [...sch.matchAll(/"enum": \[("buy_this_address"[^\]]*)\]/g)].map((m) => JSON.parse('[' + m[1] + ']'))
  check('the passport schema lists every next action, as NEXT_ACTIONS does', en.length >= 1 && en.every((e) => JSON.stringify(e) === JSON.stringify(NEXT_ACTIONS)), JSON.stringify(en))
}
const closed = (steps) => steps.every((s) => NEXT_ACTIONS.includes(s.action) && (s.tool == null || NEXT_TOOLS.includes(s.tool)))

console.log('the builders')
{
  check('a step off the closed set, or with an address not in its form, is dropped', step('sign_anything') === null && step('use_issuer_address', { address: 'BUY ME' }) === null && step('find_address', { tool: 'rm_rf' }) === null)
  const allow = nextOfCheck({ decision: 'allow', chain: 'base', token: A, usd: 50, valid_until: UNTIL, wallet_checked: false, rules: [] })
  check('ALLOW: buy this address until valid_until, re-check before signing, pass a wallet for the dry run', J(allow.map((s) => s.action)) === J(['buy_this_address', 'recheck_before_signing', 'pass_wallet']) && allow[0].address === A && allow[0].until === UNTIL && allow[1].args.token === A && allow[2].args.wallet === '<your public address>', J(allow))
  const deny = nextOfCheck({ decision: 'deny', chain: 'base', token: X, usd: 50, use_instead: A, rules: [{ rule: 'not_lookalike', ok: false, enforced: true }] })
  check('DENY of a look-alike: do not buy it, the issuer\'s real token, and a check of that one', J(deny.map((s) => s.action)) === J(['do_not_buy', 'use_issuer_address', 'decide_with_check_before_buy']) && deny[1].address === A && deny[2].args.token === A && !buyTargets(deny).includes(X), J(deny))
  const forged = nextOfCheck({ decision: 'deny', chain: 'base', token: X, usd: 50, use_instead: B, impostor_matches: [{ address: B }], rules: [{ rule: 'not_lookalike', ok: false, enforced: true }] })
  check('...a use_instead that is itself a look-alike is never offered', !buyTargets(forged).includes(B) && forged.every((s) => s.action !== 'use_issuer_address'), J(forged))
  const strict = nextOfCheck({ decision: 'unknown', chain: 'base', token: A, usd: 50, policy: { strict: true }, rules: [{ rule: 'trading_not_halted', enforced: true, ok: null, reason: 'no_source' }, { rule: 'issuer_listed', enforced: true, ok: true }] })
  check('UNKNOWN only because strict refused a rule with no source: ask your human, and nothing in next is callable (no tool, no args)', J(strict.map((s) => s.action)) === J(['ask_human']) && strict.every((s) => s.tool == null && s.args == null) && strict[0].note === NOTE_OF.ask_human, J(strict))
  check('...the note names the weaker check as the human\'s choice on its own reply, and asking again as useless', /policy\.strict false/.test(NOTE_OF.ask_human) && /only on their reply "weaker check"/.test(NOTE_OF.ask_human) && /does not clear/.test(NOTE_OF.ask_human))
  check('no step ever carries a policy: strict false is never handed to an agent ready to call', step('decide_with_check_before_buy', { tool: 'check_before_buy', args: { chain: 'base', token: A, policy: { strict: false } } })?.args?.policy === undefined)
  const byCode = nextOfCheck({ decision: 'unknown', code: 'buy_unverified', action: 'ask_human', chain: 'base', token: A, usd: 50, rules: [] })
  check('...and so for the answer code buy_unverified alone (strict by default on Base)', J(byCode.map((s) => s.action)) === J(['ask_human']) && byCode.every((s) => s.tool == null && s.args == null), J(byCode))
  const unk = nextOfCheck({ decision: 'unknown', chain: 'base', token: A, usd: 50, policy: { strict: true }, rules: [{ rule: 'issuer_listed', enforced: true, ok: null, reason: 'registry_unavailable' }, { rule: 'trading_not_halted', enforced: true, ok: null, reason: 'no_source' }] })
  check('...with something else unknown too: ask your human first (asking again cannot clear the strict ones), then ask again later', J(unk.map((s) => s.action)) === J(['ask_human', 'ask_again_later']) && unk[0].tool == null && unk[0].args == null && unk[1].tool === 'check_before_buy' && unk[1].args?.policy === undefined, J(unk))
  // The live shape (Base, strict by default): two rules with nothing to read and a route pool pool life does not track.
  const mixed = nextOfCheck({ decision: 'unknown', code: 'buy_unverified', chain: 'base', token: A, usd: 50, policy: { strict: true }, rules: [{ rule: 'issuer_listed', enforced: true, ok: true }, { rule: 'trading_not_halted', enforced: true, ok: null, reason: 'no_source' }, { rule: 'multiplier_not_pending', enforced: true, ok: null, reason: 'no_source' }, { rule: 'pool_not_drained_24h', enforced: true, ok: null, reason: 'pool_not_tracked' }] })
  check('no_source with pool_not_tracked (code buy_unverified): ask_human, then ask_again_later, never ask_again_later alone', J(mixed.map((s) => s.action)) === J(['ask_human', 'ask_again_later']), J(mixed))
  const later = nextOfCheck({ decision: 'unknown', code: 'buy_unknown', chain: 'base', token: A, usd: 50, policy: { strict: true }, rules: [{ rule: 'pool_not_drained_24h', enforced: true, ok: null, reason: 'pool_not_tracked' }, { rule: 'max_reference_age', enforced: true, ok: null, reason: 'reference_held' }, { rule: 'trading_not_halted', enforced: false, ok: null, reason: 'turned_off' }] })
  check('only reasons time can clear (pool_not_tracked, reference_held; a rule turned off does not count): ask_again_later alone', J(later.map((s) => s.action)) === J(['ask_again_later']), J(later))
  const offToo = nextOfCheck({ decision: 'unknown', chain: 'base', token: A, usd: 50, policy: { strict: true }, rules: [{ rule: 'trading_not_halted', enforced: true, ok: null, reason: 'no_source' }, { rule: 'max_price_impact', enforced: false, ok: null, reason: 'turned_off' }] })
  check('a rule the policy turned off counts for neither: no_source beside it is still ask_human alone', J(offToo.map((s) => s.action)) === J(['ask_human']), J(offToo))
  // Robinhood Chain without a wallet: transfers_allow_buyer is unknown for want of the buyer (UNKNOWN diagnosis, 22.12).
  const bu = { rule: 'transfers_allow_buyer', enforced: true, ok: null, reason: 'buyer_unknown' }
  const rhNo = nextOfCheck({ decision: 'unknown', chain: 'robinhood', token: A, usd: 50, wallet_checked: false, policy: { strict: false }, rules: [{ rule: 'issuer_listed', enforced: true, ok: true }, bu] })
  check('only the buyer unknown, no wallet given: repeat with the wallet, never ask again as it is', J(rhNo.map((s) => s.action)) === J(['pass_wallet']) && rhNo[0].tool === 'check_before_buy' && J(rhNo[0].args) === J({ chain: 'robinhood', token: A, usd: 50, wallet: '<your public address>' }), J(rhNo))
  const rhMix = nextOfCheck({ decision: 'unknown', chain: 'robinhood', token: A, usd: 50, wallet_checked: false, policy: { strict: false }, rules: [bu, { rule: 'max_price_impact', enforced: true, ok: null, reason: 'no_mid_at_quote' }] })
  check('...beside a reason time can clear: the wallet, then ask again later', J(rhMix.map((s) => s.action)) === J(['pass_wallet', 'ask_again_later']), J(rhMix))
  const rhWal = nextOfCheck({ decision: 'unknown', chain: 'robinhood', token: A, usd: 50, wallet_checked: true, policy: { strict: false }, rules: [bu] })
  check('...a wallet was given (its dry run not judged): no pass_wallet, ask again later', J(rhWal.map((s) => s.action)) === J(['ask_again_later']), J(rhWal))
  const looseSrc = nextOfCheck({ decision: 'unknown', chain: 'base', token: A, usd: 50, policy: { strict: false }, rules: [{ rule: 'trading_not_halted', enforced: true, ok: null, reason: 'no_source' }] })
  check('no_source is a strict reason: with strict off it does not call the human (ask again later)', J(looseSrc.map((s) => s.action)) === J(['ask_again_later']), J(looseSrc))
  const amb = nextOfTickerRefusal({ reason: 'ticker_ambiguous', candidates: [{ address: A }, { address: X }], impostor_matches: [{ address: X }] }, 'check_before_buy', 'base')
  check('an ambiguous ticker: call again with one of the candidates, never a look-alike', amb[0].action === 'call_again_with_address' && J(amb[0].candidates) === J([A]), J(amb))
  check('a ticker with no candidate: find the address', nextOfTickerRefusal({ reason: 'ticker_not_exact', candidates: [] }, 'check_before_buy', 'base')[0].action === 'find_address')
  const ver = nextOfVerify({ results: [{ address: A, listed: true }, { address: X, listed: false, impostor: { listed_address: A } }] }, 'base')
  check('verify: a listed address is decided with check_before_buy, a look-alike points at the issuer\'s token', ver[0].action === 'decide_with_check_before_buy' && ver[0].args.token === A && ver[1].action === 'use_issuer_address' && ver[1].address === A && !buyTargets(ver).includes(X), J(ver))
  const f1 = nextOfFind({ matches: [{ chain: 'base', address: A, match_quality: 'exact' }], impostor_matches: [{ address: X }] }, 'base')
  const f2 = nextOfFind({ matches: [{ chain: 'base', address: A, match_quality: 'exact' }, { chain: 'base', address: B, match_quality: 'exact' }] }, 'base')
  check('find: one exact match is decided with check_before_buy; several are a pick by address', f1[0].action === 'decide_with_check_before_buy' && f1[0].args.token === A && f2[0].action === 'call_again_with_address' && f2[0].candidates.length === 2)
  const pp = nextOfPassport({ chain: 'base', address: X, in_registry: false, coverage_verdict: 'definite', code: 'imitates', action: 'do_not_buy', resembles: { registry_address: A } }, 'base')
  check('passport of a copy: do not buy it, the issuer\'s token instead', J(pp.map((s) => s.action)) === J(['do_not_buy', 'use_issuer_address', 'decide_with_check_before_buy']) && !buyTargets(pp).includes(X), J(pp))
  const self = nextOfPassport({ chain: 'base', address: X, in_registry: false, coverage_verdict: 'definite', code: 'imitates', action: 'do_not_buy', resembles: { registry_address: X } }, 'base')
  check('...a copy that names itself as the original points nowhere', !buyTargets(self).includes(X), J(self))
  // next never contradicts the answer's own code (review of #543): a passport with no verdict is ask again, never do_not_buy.
  for (const [label, b] of [
    ['coverage_verdict none', { chain: 'base', address: X, in_registry: false, coverage_verdict: 'none', code: 'cannot_tell', action: 'ask_again_later' }],
    ['no verdict field at all', { chain: 'base', address: X, in_registry: false }],
    ['a listed token from a last good copy (list_stale)', { chain: 'base', address: A, in_registry: true, code: 'list_stale', action: 'ask_again_later', list_stale: true }],
  ]) {
    const n = nextOfPassport(b, 'base')
    check(`a passport with no verdict (${label}): ask again, never do_not_buy and never a buy`, n.length === 1 && n[0].action === 'ask_again_later' && !n.some((x) => ['do_not_buy', 'buy_this_address', 'decide_with_check_before_buy'].includes(x.action)), JSON.stringify(n))
  }
  const sim = nextOfSimulate({ chain: 'base', usd: 50, refusal: 'impostor', verdict: { address: X, listed: false, impostor: { listed_address: A }, use_instead: A } })
  check('simulate_buy of a look-alike: do not buy, the issuer\'s token, a check of it', sim[0].action === 'do_not_buy' && sim[1].address === A && !buyTargets(sim).includes(X), J(sim))
  check('every builder stays in the closed set', [allow, deny, strict, amb, ver, f1, f2, pp, sim].every(closed))
  check('impostorsOf reads look-alikes from results, matches and the not_lookalike rule', impostorsOf({ results: [{ address: X, impostor: {} }] }).has(X) && impostorsOf({ token: X, rules: [{ rule: 'not_lookalike', ok: false }] }).has(X))
}

console.log('a decorator never costs the answer (review of #543)')
{
  // A body whose field throws when read: the builders throw, the decorators return the answer as it was.
  const bomb = { status: 200, body: Object.defineProperty({ chain: 'base', address: A }, 'in_registry', { enumerable: true, get () { throw new Error('boom') } }) }
  let out, err = null
  try { out = withNextBody('get_stock_passport', bomb, { chain: 'base' }) } catch (e) { err = e }
  check('withNextBody: a throwing builder drops next and returns the body, never throws', err === null && out === bomb.body && !('next' in Object.getOwnPropertyDescriptors(out) && out.next), String(err))
  const res = { isError: true, content: [{ type: 'text', text: 'x' }], structuredContent: Object.defineProperty({}, 'code', { get () { throw new Error('boom') } }) }
  let r2, e2 = null
  try { r2 = withFix('check_before_buy', res) } catch (e) { e2 = e }
  check('withFix: the same, the error result as it was', e2 === null && r2 === res, String(e2))
  // A throw in withNextBody's own code, not only in a builder it calls (which nextFor guards on its own).
  const bomb2 = { body: { chain: 'base' }, get status () { throw new Error('boom') } }
  let out2, err2 = null
  const f2 = decoratorFaults()
  try { out2 = withNextBody('get_stock_passport', bomb2, { chain: 'base' }) } catch (e) { err2 = e }
  check('withNextBody: a throw in its own code returns the body as it was', err2 === null && out2 === bomb2.body && decoratorFaults() === f2 + 1, String(err2))
  check('nextFor: the same, no steps', nextFor('get_stock_passport', bomb.body, {}) === null)
  const seen = []
  const g = guarded(() => { throw new Error('x') }, (...a) => a[0], (e) => seen.push(e.message))
  check('guarded: the fallback answers, and the error is reported', g('kept') === 'kept' && seen.join() === 'x')
  // Every decorator, not two of six (outside review, 15.12): the HTTP fix line, the JSON-RPC message, the MCP result.
  const badBody = Object.defineProperty({}, 'error', { enumerable: true, get () { throw new Error('boom') } })
  let b3, e3 = null
  const f3 = decoratorFaults()
  try { b3 = bodyWithFix('check_before_buy', 400, badBody) } catch (e) { e3 = e }
  check('bodyWithFix: a throw returns the body as it was', e3 === null && b3 === badBody && decoratorFaults() === f3 + 1, String(e3))
  const badMsg = { toString () { throw new Error('boom') } }
  let m3, e4 = null
  const f4 = decoratorFaults()
  try { m3 = messageWithFix('check_before_buy', badMsg) } catch (e) { e4 = e }
  check('messageWithFix: a throw returns the message as it was', e4 === null && m3 === badMsg && decoratorFaults() === f4 + 1, String(e4))
  const badRes = Object.defineProperty({ isError: false, structuredContent: { chain: 'base', address: A, in_registry: true } }, 'content', { enumerable: true, get () { throw new Error('boom') } })
  let r3, e5 = null
  const f5 = decoratorFaults()
  try { r3 = withNextResult('get_stock_passport', { chain: 'base' }, badRes) } catch (e) { e5 = e }
  check('withNextResult (MCP): a throw returns the tool result as it was', e5 === null && r3 === badRes, String(e5))
  // Control (audit of #546): the bomb went off, so the check above proves the guard and not a path that never reached it.
  check('...control: that result\'s throw did fire, and was caught by the guard', decoratorFaults() === f5 + 1, String(decoratorFaults() - f5))
  // A swallowed error is counted and goes to the journal, by the decorator's name and the error's class only.
  const journal = []
  setDecoratorLog((m) => journal.push(m))
  const before = decoratorFaults()
  withFix('check_before_buy', res)
  bodyWithFix('check_before_buy', 400, Object.defineProperty({}, 'x', { enumerable: true, get () { throw new TypeError('secret 0xabc in the body') } }))
  setDecoratorLog(null)
  check('a dropped decorator is counted and logged, by name and error class, never the message', decoratorFaults() === before + 2 && journal.length === 2 && /^\[next\] withFix failed \(Error\)/.test(journal[0]) && /^\[next\] bodyWithFix failed \(TypeError\)/.test(journal[1]) && !journal.join().includes('secret'), JSON.stringify(journal))
}
// ── the site ──
const NV = '0xb200000000000000000000' + 'ab'.repeat(9), D1 = '0xb200000000000000000000' + 'd1'.repeat(9), D2 = '0xb200000000000000000000' + 'd2'.repeat(9)
const IMP = '0x' + '44'.repeat(20), IMP2 = '0x' + '45'.repeat(20)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'next-steps-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
const lookalikes = [
  { address: IMP, symbol: 'NVDAc', name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: NV, first_seen_at: '2026-12-09T00:00:00Z' },
  { address: IMP2, symbol: 'FAKEc', name: 'NVIDIA', kind: 'registry_name', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: NV, first_seen_at: '2026-12-09T00:00:00Z' },
]
for (const [c, items] of [['base', lookalikes], ['robinhood', []]]) {
  fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-11T06:00:00Z', chain: c, counts: {}, items }))
}
const ONDO_REC = { issuer: 'ondo', chain_id: 4663, address: '0x' + 'd0'.repeat(20), symbol: 'EXAon', name: 'Example (Ondo Tokenized)', isin: null, underlying_symbol: 'EXA', multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true }
const DINARI = Object.assign([{ address: '0x' + 'f1'.repeat(20), symbol: 'EXA.d', name: 'Example - Dinari', isin: null }], { source: 'https://basescan.org/address/0x' + '11'.repeat(20), block: 256 })
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
const tok = (a, s, n, isin) => ({ contract_address: a, symbol: s, name: n, isin, multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-11T20:50:00Z', total_supply: '5' })
const fetchImpl = async (url) => {
  const u = String(url)
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [tok(NV, 'NVDAc', 'NVIDIA', 'US67066G1040'), tok(D1, 'DUPc', 'Dup One', 'US0000000001'), tok(D2, 'DUPc', 'Dup Two', 'US0000000002')] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: '0x' + 'cc'.repeat(20) }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  throw new Error('offline')
}
const t = Date.parse('2026-12-11T20:59:00Z')
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { readers: { ondo: async () => [ONDO_REC], dinari: async () => DINARI } }, b20: { enabled: false }, roots, fetchImpl, now: () => t, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at'), code: { enabled: false }, signals: { dir: path.join(tmp, 'sig'), pools: null } })
const { port } = await app.start(0, '127.0.0.1')
const base = `http://127.0.0.1:${port}/stocks`
let ipN = 0
const ip = () => ({ 'x-real-ip': `198.51.100.${(ipN++ % 250) + 1}` })
const get = async (p) => { const r = await fetch(base + p, { headers: ip() }); return { status: r.status, j: await r.json() } }
const mcp = async (name, args) => (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...ip() }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json())
const refusedAs = (r, reason) => r.result?.isError === true && r.result.structuredContent?.code === 'bad_arguments' && r.result.structuredContent?.action === 'fix_arguments' && r.result.structuredContent?.reason === reason

try {
  await app.coRefresh()
  console.log('over MCP')
  const v = await mcp('verify_stock_tokens', { chain: 'base', addresses: [NV, IMP] })
  const vn = v.result?.structuredContent?.next || []
  check('verify_stock_tokens: next decides the listed one with check_before_buy and points the look-alike at it', vn.some((s) => s.action === 'decide_with_check_before_buy' && s.args?.token === NV) && vn.some((s) => s.action === 'use_issuer_address' && s.address === NV) && !buyTargets(vn).includes(IMP), J(vn))
  check('...and the JSON copy in content carries it too', JSON.parse(v.result.content.at(-1).text).next?.length === vn.length)
  const f = await mcp('find_stock_token', { chain: 'base', query: 'NVDAc' })
  check('find_stock_token: next is check_before_buy on the issuer\'s address, never the look-alike with that symbol', J(f.result?.structuredContent?.next?.[0]?.args) === J({ chain: 'base', token: NV }) && !buyTargets(f.result.structuredContent.next).includes(IMP), J(f.result?.structuredContent?.next))
  const p = await mcp('get_stock_passport', { chain: 'base', address: IMP })
  const pn = p.result?.structuredContent?.next || []
  check('get_stock_passport of the look-alike: do not buy it; nothing names it to buy', pn[0]?.action === 'do_not_buy' && !buyTargets(pn).includes(IMP), J(pn))
  const c = await mcp('check_before_buy', { chain: 'base', token: IMP, usd: 100 })
  const cn = c.result?.structuredContent?.next || []
  check('check_before_buy of the look-alike: DENY, do not buy, the issuer\'s token instead', c.result?.structuredContent?.decision === 'deny' && cn[0]?.action === 'do_not_buy' && cn.some((s) => s.action === 'use_issuer_address' && s.address === NV) && !buyTargets(cn).includes(IMP), J(cn))
  const amb = await mcp('check_before_buy', { chain: 'base', token: 'DUPc', usd: 100 })
  check('check_before_buy, an ambiguous ticker: next is call_again_with_address with both candidates', J(amb.result?.structuredContent?.next?.[0]?.candidates?.sort()) === J([D1, D2].sort()), J(amb.result?.structuredContent?.next))
  const sb = await mcp('simulate_buy', { chain: 'base', token: IMP, usd: 100 })
  check('simulate_buy of the look-alike: next never names it to buy', Array.isArray(sb.result?.structuredContent?.next) && !buyTargets(sb.result.structuredContent.next).includes(IMP), J(sb.result?.structuredContent?.next))

  console.log('fix lines')
  const bad = await mcp('check_before_buy', { chain: 'base', token: NV, usd: 1.234 })
  // Refused by the tool's own parser before the call runs (and before a held payment is taken, 26.12): -32602, its fix line last.
  // A refusal the tool itself gives (a ticker no issuer lists on the chain): the error result carries the fix line too.
  const nf = await mcp('check_before_buy', { chain: 'base', token: 'ZZQQX', usd: 100 })
  check('a bad_arguments error result from the tool says how to fix it, in text and as fix', nf.result?.isError === true && nf.result.structuredContent?.code === 'bad_arguments' && nf.result.content[0].text.endsWith(FIX_OF.check_before_buy) && nf.result.structuredContent.fix === FIX_OF.check_before_buy, J(nf))
  check('a bad_arguments error says how to fix it, in text and as fix', bad.error?.code === -32602 && bad.error.data?.code === 'bad_arguments' && bad.error.message.endsWith(FIX_OF.check_before_buy) && !bad.result, J(bad))
  const schema = await mcp('get_stock_passport', { chain: 'base', address: 'nope' })
  check('a schema refusal (-32602) says it too', schema.error?.code === -32602 && schema.error.message.endsWith(FIX_OF.get_stock_passport), J(schema))
  check('every tool that takes a token has a fix line on both transports', ['check_before_buy', 'simulate_buy', 'get_stock_passport', 'verify_stock_tokens', 'find_stock_token'].every((t) => /^To fix: /.test(FIX_OF[t]) && /^To fix: /.test(FIX_HTTP_OF[t])))

  console.log('over HTTP')
  const hp = await get(`/api/passport?chain=base&address=${IMP}`)
  check('/api/passport carries the same next', J(hp.j.next) === J(pn), J([hp.j.next, pn]))
  const hv = await get(`/verify?chain=base&address=${IMP}`)
  check('/verify of the look-alike: next points at the issuer\'s token', hv.j.next?.some((s) => s.action === 'use_issuer_address' && s.address === NV) && !buyTargets(hv.j.next).includes(IMP), J(hv.j.next))
  const hf = await get('/api/find?chain=base&q=NVDAc')
  check('/api/find: check_before_buy on the issuer\'s address', hf.j.next?.[0]?.args?.token === NV, J(hf.j.next))
  const hb = await get('/verify?chain=base&address=0x12')
  check('/verify of a malformed address: 400 with its fix line', hb.status === 400 && hb.j.fix === FIX_HTTP_OF.verify_stock_tokens, J(hb))
  const hpa = await get('/api/passport?chain=base&ticker=DUPc')
  check('/api/passport, an ambiguous ticker: the candidates as next, and the fix line', hpa.status === 400 && hpa.j.next?.[0]?.action === 'call_again_with_address' && hpa.j.fix === FIX_HTTP_OF.get_stock_passport, J(hpa.j))
} catch (e) {
  check('the run', false, e && e.stack)
} finally {
  await app.stop?.()
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
process.exit(0)
