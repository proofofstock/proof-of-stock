// apps/mcp-forgiving.test.mjs: the MCP tools take the arguments an agent means (owner, 22.12): an alias is renamed to
// the tool's own field, a chain and an amount written the way agents write them are taken, the chain is filled only when
// exactly one issuer list has the token, a refusal names the field, the rule and a call that works, an unknown tool name
// is answered with the closest real one, and a not-listed address says where it is listed instead. Nothing of the
// caller's is said back, and the analytics row keeps our own names only.
//
// Run: node apps/mcp-forgiving.test.mjs
import { forgive, forgivenMeta, closestTool, chainWord, ALIASES, ALIAS_NAMES, FORGIVEN_META_KEY } from './mcp-forgiving.mjs'
import { createMcpHttp } from './stocks-mcp-http.mjs'
import { mcpWhyOf } from './stocks-analytics.mjs'
import { invalidDetail, ARG_RULES } from '../scripts/lib/mcp-args.mjs'
import { isAnswerCode } from '../evm/core/stocks/answer-codes.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const A = '0x' + 'ab'.repeat(20) // on Base's list only
const B = '0x' + 'cd'.repeat(20) // on Robinhood Chain's list only
const C = '0x' + 'ef'.repeat(20) // on both lists (no chain can be assumed)
const N = '0x' + '11'.repeat(20) // on neither
const listed = { base: new Set([A, C]), robinhood: new Set([B, C]) }
const seen = []
const trouble = { base: null, robinhood: null }
const data = {
  maxHours: 72, chains: ['base', 'robinhood'],
  // `trouble[chain]`: how that chain's list answers just now (the fail-closed cases of review #714): throw, unavailable
  // (a stale list), held (a record in its listing hold), ambiguous (a ticker on two of its lists).
  verify: (c, a) => trouble[c] === 'throw' ? (() => { throw new Error('list not loaded') })()
    : trouble[c] === 'unavailable' ? { status: 'unavailable', body: { error: 'the list is stale' } }
    : trouble[c] === 'stale' ? { status: 'ok', body: { address: a, listed: false, coverage_verdict: 'none', list_stale: true, coverage_note: 'from the last good copy' } }
    : trouble[c] === 'stale-flag' ? { status: 'ok', body: { address: a, listed: false, coverage_verdict: 'definite', list_stale: true } }
    : trouble[c] === 'stale-listed' ? { status: 'ok', body: { address: a, listed: listed[c].has(a), coverage_verdict: 'none', list_stale: true } }
    : trouble[c] === 'held' ? { status: 'unavailable', body: { error: 'held', held: true } }
    : ({ status: 'ok', body: { address: a, listed: listed[c].has(a), symbol: listed[c].has(a) ? 'TSLA' : null, coverage_note: null, coverage_verdict: 'definite', listed_on_other_chain: !listed[c].has(a) && listed[c === 'base' ? 'robinhood' : 'base'].has(a) ? { chain: c === 'base' ? 'robinhood' : 'base', symbol: 'TSLA' } : null } }),
  resolveTicker: (c, t) => {
    if (trouble[c] === 'throw' || trouble[c] === 'unavailable') throw new Error('the list could not be read')
    if (trouble[c] === 'ambiguous') return { refusal: 'ticker_ambiguous', candidates: [] }
    const hit = (c === 'base' && t === 'TSLA') || t === 'BOTH' ? { address: t === 'BOTH' ? C : A } : null
    if (hit && trouble[c] === 'held') return { ...hit, held: 'new_listing' }
    return hit || { refusal: 'ticker_not_exact', candidates: [] }
  },
  check: async (a) => { seen.push(a); return { status: 200, body: { summary: `ALLOW for ${a.token}.`, decision: 'ALLOW' } } },
}
const server = createMcpHttp(data)
const call = async (name, args) => (await server.handle(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }))).json
const metaOf = (j) => j?.result?._meta?.[FORGIVEN_META_KEY]
const lastSeen = () => seen[seen.length - 1]

const schemaOf = (name) => {
  const j = server.handle(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
  return j.then((r) => r.json.result.tools.find((t) => t.name === name).inputSchema)
}

console.log('aliases')
{
  const s = await schemaOf('check_before_buy')
  const f = forgive('check_before_buy', { address: A, network: 'Base', amount_usd: '100' }, { schema: s })
  check('check_before_buy: address, network and amount_usd are taken as token, chain and usd', f.args.token === A && f.args.chain === 'base' && f.args.usd === 100 && !('address' in f.args) && !('network' in f.args) && !('amount_usd' in f.args), JSON.stringify(f.args))
  check('...and each rename is said, alias to field', JSON.stringify(f.renamed) === JSON.stringify([['address', 'token'], ['network', 'chain'], ['amount_usd', 'usd']]), JSON.stringify(f.renamed))
  const both = forgive('check_before_buy', { token: A, address: N, chain: 'base', usd: 5 }, { schema: s })
  check('an alias beside the tool\'s own field is left for the schema to refuse: the field given wins, nothing is picked', both.args.token === A && both.args.address === N && both.renamed.length === 0)
  const two = forgive('check_before_buy', { address: A, contract: N, chain: 'base', usd: 5 }, { schema: s })
  check('two aliases for one field: the first moves, the second stays to be refused', two.args.token === A && two.args.contract === N && two.renamed.length === 1)
  check('...and the schema refuses it, naming no value', invalidDetail(s, two.args)?.rule === 'unknown_arg' && !invalidDetail(s, two.args).message.includes(N))
  const v = await schemaOf('verify_stock_tokens')
  const one = forgive('verify_stock_tokens', { chain: 'base', address: A }, { schema: v })
  check('verify_stock_tokens: one address as address is a list of one', Array.isArray(one.args.addresses) && one.args.addresses.length === 1 && one.args.addresses[0] === A)
  const list = forgive('verify_stock_tokens', { chain: 'base', addresses: `${A}, ${B}\n${N}` }, { schema: v })
  check('...several in one string, separated by commas or spaces, are a list', list.args.addresses.join() === [A, B, N].join())
  const fs = await schemaOf('find_stock_token')
  check('find_stock_token: q, name or ticker is the query', ['q', 'name', 'ticker', 'symbol', 'search'].every((k) => forgive('find_stock_token', { chain: 'base', [k]: 'Tesla' }, { schema: fs }).args.query === 'Tesla'))
  const ps = await schemaOf('get_stock_passport')
  check('get_stock_passport: token with an address goes to address, with a ticker to ticker', forgive('get_stock_passport', { chain: 'base', token: A }, { schema: ps }).args.address === A && forgive('get_stock_passport', { chain: 'base', token: 'TSLA' }, { schema: ps }).args.ticker === 'TSLA')
  check('...a ticker sent as address is the ticker, but only in a ticker\'s form', forgive('get_stock_passport', { chain: 'base', address: 'TSLA' }, { schema: ps }).args.ticker === 'TSLA' && forgive('get_stock_passport', { chain: 'base', address: 'nope' }, { schema: ps }).args.address === 'nope')
  const ws = await schemaOf('scan_wallet')
  check('scan_wallet: address is the wallet', forgive('scan_wallet', { address: A }, { schema: ws }).args.wallet === A)
  check('every alias names a field its tool has', await (async () => { for (const [t, al] of Object.entries(ALIASES)) { const sc = await schemaOf(t); if (!Object.values(al).every((to) => Object.hasOwn(sc.properties, to))) return false } return true })())
  check('no alias is a field of its own tool (it would rename a real argument)', await (async () => { for (const [t, al] of Object.entries(ALIASES)) { const sc = await schemaOf(t); if (Object.keys(al).some((k) => Object.hasOwn(sc.properties, k))) return false } return true })())
}

console.log('values')
{
  const s = await schemaOf('check_before_buy')
  check('a chain in any case and spelling: Base, BASE, base mainnet, Robinhood Chain, robinhood-chain', ['Base', 'BASE', 'base mainnet', ' base '].every((x) => chainWord(x, ['base', 'robinhood']) === 'base') && ['Robinhood Chain', 'robinhood-chain', 'ROBINHOOD_CHAIN'].every((x) => chainWord(x, ['base', 'robinhood']) === 'robinhood'))
  check('...never into a value the schema does not take', chainWord('both', ['base', 'robinhood']) === null && chainWord('ethereum', ['base', 'robinhood']) === null && forgive('check_before_buy', { chain: 'ethereum', token: A, usd: 5 }, { schema: s }).args.chain === 'ethereum')
  check('$TSLA is the ticker TSLA', forgive('check_before_buy', { chain: 'base', token: '$TSLA', usd: 5 }, { schema: s }).args.token === 'TSLA')
  check('usd as text with the form of an amount is the number; anything else is left to be refused', forgive('check_before_buy', { chain: 'base', token: A, usd: '25.50' }, { schema: s }).args.usd === 25.5 && forgive('check_before_buy', { chain: 'base', token: A, usd: '25 dollars' }, { schema: s }).args.usd === '25 dollars')
  const e = forgive('check_before_buy', { chain: 'base', token: A, usd: 5, wallet: '', slippage_bps: null }, { schema: s })
  check('an optional field sent empty is not sent; a required one is left to be refused', !('wallet' in e.args) && !('slippage_bps' in e.args) && forgive('check_before_buy', { chain: '', token: A, usd: 5 }, { schema: s }).args.chain === '')
}

console.log('the chain')
{
  const s = await schemaOf('check_before_buy')
  let asked = 0
  const inf = () => { asked++; return 'robinhood' }
  forgive('check_before_buy', { chain: 'base', token: A, usd: 5 }, { schema: s, inferChain: inf })
  check('a chain given is never replaced, and inference is not even asked', asked === 0)
  check('an inference that throws fills nothing', forgive('check_before_buy', { token: A, usd: 5 }, { schema: s, inferChain: () => { throw new Error('x') } }).args.chain === undefined)
  check('an inferred chain outside the enum fills nothing', forgive('check_before_buy', { token: A, usd: 5 }, { schema: s, inferChain: () => 'ethereum' }).args.chain === undefined)
  const r1 = await call('verify_stock_tokens', { addresses: [B] })
  check('over MCP, an address on one chain\'s list alone is checked on that chain, and _meta says so', !r1.error && /issuer-listed on Robinhood Chain/.test(r1.result?.content?.[0]?.text) && metaOf(r1)?.chain_inferred === 'robinhood' && /Send chain to be sure/.test(metaOf(r1)?.note), JSON.stringify(r1).slice(0, 300))
  const r2 = await call('get_stock_passport', { ticker: 'TSLA' })
  check('...a ticker that resolves on one chain alone likewise', metaOf(r2)?.chain_inferred === 'base', JSON.stringify(r2).slice(0, 300))
  // A buy is never decided or priced on a chain this server picked: the refusal names the one chain to send.
  const before = seen.length
  const d1 = await call('check_before_buy', { token: B, usd: 50 })
  check('check_before_buy without a chain is never inferred: refused, nothing runs', seen.length === before && d1.error?.data?.field === 'chain' && d1.error.data.rule === 'missing', JSON.stringify(d1).slice(0, 300))
  check('...the refusal names the one candidate chain, in words and as the example', JSON.stringify(d1.error?.data?.chain_candidates) === '["robinhood"]' && d1.error.data.example?.chain === 'robinhood' && /on Robinhood Chain's issuer list only: ask again with chain robinhood/.test(d1.error.message), d1.error?.message)
  const d2 = await call('simulate_buy', { token: 'TSLA', usd: 50 })
  check('simulate_buy likewise: refused with the candidate chain', d2.error?.data?.chain_candidates?.[0] === 'base' && d2.error.data.field === 'chain', JSON.stringify(d2).slice(0, 300))
  // Fails closed: a chain counts against the token only on a definite answer.
  for (const how of ['throw', 'unavailable', 'held']) {
    trouble.base = how
    const v = await call('verify_stock_tokens', { addresses: [B] })
    check(`Base's list ${how}: a Robinhood Chain address is not inferred to be Robinhood Chain's`, v.error?.data?.field === 'chain' && !metaOf(v), JSON.stringify(v).slice(0, 200))
    const p = await call('get_stock_passport', { ticker: 'TSLA' })
    check(`Base's list ${how}: a ticker is not inferred either`, p.error?.data?.field === 'chain' && /could not be read just now/.test(p.error.message), JSON.stringify(p).slice(0, 200))
    const k = await call('check_before_buy', { token: 'TSLA', usd: 50 })
    check(`Base's list ${how}: check_before_buy names no candidate chain`, k.error?.data?.field === 'chain' && !k.error.data.chain_candidates, JSON.stringify(k).slice(0, 200))
  }
  {
    // Worked out once per message: precheck and the call share it (review of #714). Two lookups to infer (one a
    // chain), and the tool's own one.
    trouble.base = null
    let asked = 0
    const orig = data.resolveTicker
    data.resolveTicker = (c, t) => { asked++; return orig(c, t) }
    const once = await call('get_stock_passport', { ticker: 'TSLA' })
    data.resolveTicker = orig
    check('the chain is worked out once a message, not again for the call', !once.error && asked === 3, String(asked) + ' ' + JSON.stringify(once).slice(0, 300))
  }
  // The real shape of a stale list (verifyOf from a last good copy, or a co-issuer's list unread): status ok, listed
  // false, coverage_verdict none, list_stale true. No answer either way (review of #714, r3).
  trouble.base = 'stale'
  const st = await call('verify_stock_tokens', { addresses: [B] })
  check('Base answering from a last good copy (status ok, no verdict, stale): a Robinhood Chain address is not inferred', st.error?.data?.field === 'chain' && !metaOf(st), JSON.stringify(st).slice(0, 200))
  trouble.base = 'stale-flag'
  const sf = await call('verify_stock_tokens', { addresses: [B] })
  check('...and list_stale alone, beside a definite verdict, is no answer either', sf.error?.data?.field === 'chain' && !metaOf(sf), JSON.stringify(sf).slice(0, 200))
  trouble.base = null
  trouble.robinhood = 'stale-listed'
  const sl = await call('verify_stock_tokens', { addresses: [B] })
  check('...and a listed true from a stale copy is no yes either', sl.error?.data?.field === 'chain' && !metaOf(sl), JSON.stringify(sl).slice(0, 200))
  trouble.robinhood = null
  // A batch [unsure, no] on Base: one address's no never hides another's unsure.
  const orig = data.verify
  data.verify = (c, a) => c === 'base' && a === A ? { status: 'unavailable', body: { error: 'x' } } : orig(c, a)
  const mix = await call('verify_stock_tokens', { addresses: [A, B] })
  data.verify = orig
  check('a batch with one address unsure on Base and one not on it: Base is unsure, nothing inferred', mix.error?.data?.field === 'chain' && !mix.error.data.chain_candidates && /could not be read just now/.test(mix.error.message), JSON.stringify(mix).slice(0, 300))
  {
    let n = 0
    const o2 = data.verify
    data.verify = (c, a) => { n++; return o2(c, a) }
    await call('verify_stock_tokens', { addresses: Array.from({ length: 51 }, (_, i) => '0x' + i.toString(16).padStart(40, '0')) })
    data.verify = o2
    check('a batch past the cap is never looked up to infer a chain', n === 0, String(n))
  }
  trouble.robinhood = 'ambiguous'
  const amb = await call('get_stock_passport', { ticker: 'TSLA' })
  check('a ticker ambiguous on the other chain: nothing inferred, though Base has it', amb.error?.data?.field === 'chain' && !metaOf(amb), JSON.stringify(amb).slice(0, 200))
  trouble.robinhood = 'unavailable'
  const rb = await call('get_stock_passport', { ticker: 'TSLA' })
  check('the OTHER chain unreadable: a ticker found on Base alone is still not inferred', rb.error?.data?.field === 'chain', JSON.stringify(rb).slice(0, 200))
  trouble.robinhood = null
  const both = await call('check_before_buy', { token: C, usd: 50 })
  const none = await call('check_before_buy', { token: N, usd: 50 })
  const bothT = await call('check_before_buy', { token: 'BOTH', usd: 50 })
  const vBoth = await call('verify_stock_tokens', { addresses: [C] })
  const pBoth = await call('get_stock_passport', { ticker: 'BOTH' })
  check('an address on both lists, on neither, or a ticker on both: no chain is assumed, nothing runs', seen.length === before && [both, none, bothT, vBoth, pBoth].every((j) => j.error?.data?.field === 'chain' && j.error.data.rule === 'missing'), JSON.stringify(both).slice(0, 200))
  check('...and the refusal says why none was assumed', /not on exactly one chain's issuer list/.test(both.error.message))
  const vb = await call('verify_stock_tokens', { addresses: [A, B] })
  const vn = await call('verify_stock_tokens', { addresses: [A, N] })
  check('a batch whose addresses sit on different chains, or partly on none, is not given one', vb.error?.data?.field === 'chain' && vn.error?.data?.field === 'chain', JSON.stringify(vn).slice(0, 200))
}

console.log('refusals say what to send')
{
  const r = await call('check_before_buy', { chain: 'base', usd: 5 })
  const d = r.error?.data
  check('a missing field: its name, the rule, a working example as data, the code from the closed list', d?.field === 'token' && d.rule === 'missing' && d.example?.chain === 'base' && typeof d.example.token === 'string' && d.code === 'bad_arguments' && isAnswerCode(d.code), JSON.stringify(d))
  check('...and the message names the field and shows the example arguments', /token is required/.test(r.error.message) && /Arguments that work: \{"chain":"base"/.test(r.error.message), r.error.message)
  const w = await call('check_before_buy', { chain: 'base', token: A, usd: 'lots' })
  check('a value of the wrong type names the field and wrong_type', w.error?.data?.field === 'usd' && w.error.data.rule === 'wrong_type', JSON.stringify(w.error?.data))
  const secret = 'a1b2'.repeat(8) // the form of a key: its name is never repeated (scripts/lib/mcp-args.mjs argName)
  const u = await call('check_before_buy', { chain: 'base', token: A, usd: 5, [secret]: secret })
  check('an argument we do not know: unknown_arg, no field, and the caller\'s text never said back', u.error?.data?.rule === 'unknown_arg' && !u.error.data.field && !JSON.stringify(u).includes(secret), JSON.stringify(u).slice(0, 300))
  check('every rule invalidDetail gives is on the closed list', [{}, { chain: 1 }, { chain: 'x' }].map((a) => invalidDetail({ type: 'object', properties: { chain: { type: 'string', enum: ['base'] } }, required: ['chain'] }, a)).every((p) => ARG_RULES.includes(p.rule)))
}

console.log('a tool we do not have')
{
  const names = ['check_before_buy', 'verify_stock_tokens', 'find_stock_token', 'get_stock_passport', 'list_stock_tokens', 'scan_wallet']
  const cases = { verifyToken: 'verify_stock_tokens', verify_token: 'verify_stock_tokens', check_before_buying: 'check_before_buy', 'proofofstock.check_before_buy': 'check_before_buy', get_token_info: 'get_stock_passport', search: 'find_stock_token', find_stock_tokens: 'find_stock_token', list_tokens: 'list_stock_tokens' }
  const got = Object.fromEntries(Object.keys(cases).map((k) => [k, closestTool(k, names)]))
  check('a likely guess gets the tool it meant', Object.entries(cases).every(([k, v]) => got[k] === v), JSON.stringify(got))
  check('a name that shares only a word every tool has gets none', ['transfer_stock', 'get_private_key', 'list_wallets', 'token_transfer'].every((k) => closestTool(k, names) === null), JSON.stringify(['transfer_stock', 'get_private_key', 'list_wallets', 'token_transfer'].map((k) => closestTool(k, names))))
  check('a name with nothing in common gets none, and only our names are ever said', closestTool('xyzzy', names) === null && closestTool('<script>', names) === null && closestTool('a'.repeat(80), names) === null)
  const r = await call('verifyToken', { chain: 'base' })
  check('over MCP: unknown tool, did you mean, its example, still -32602 and bad_arguments', r.error?.code === -32602 && r.error.data.did_you_mean === 'verify_stock_tokens' && r.error.data.code === 'bad_arguments' && /Did you mean verify_stock_tokens\? Arguments that work: \{"chain"/.test(r.error.message), JSON.stringify(r).slice(0, 300))
  const odd = await call('totally\nodd name', {})
  check('a name not in a tool name\'s form is not said back', odd.error && !/odd name/.test(odd.error.message))
  const plain = await call('no_such_tool_here', {})
  check('no caller\'s tool name is ever said back, even a plain one', plain.error?.message === 'unknown tool. tools/list names all 14.' && !r.error.message.includes('verifyToken'), plain.error?.message)
}

console.log('not listed says why')
{
  const r = await call('verify_stock_tokens', { chain: 'base', addresses: [A, B, N] })
  const sum = r.result?.structuredContent?.summary || ''
  check('an address on the other chain\'s list is said to be there, with the chain to ask', sum.includes(`${B} is on the Robinhood Chain issuer list, not Base's: ask again with chain robinhood.`), sum)
  check('...and the rest are pointed to find_stock_token', /find_stock_token gives the issuer's own address on Base/.test(sum))
  const nx = r.result.structuredContent.next || []
  check('...and next verifies that address on the chain that lists it, one address', nx.some((s) => s.action === 'verify_on_other_chain' && s.tool === 'verify_stock_tokens' && s.args?.chain === 'robinhood' && JSON.stringify(s.args?.addresses) === JSON.stringify([B])), JSON.stringify(nx))
  check('...never a buy decision on a chain the caller did not name', !nx.some((s) => s.tool === 'check_before_buy' && s.args?.chain === 'robinhood'), JSON.stringify(nx))
  check('the batch code is unchanged: not_listed', r.result.structuredContent.code === 'not_listed')
  const only = await call('verify_stock_tokens', { chain: 'base', addresses: [A] })
  check('an all-listed batch says nothing of the kind', !/find_stock_token gives|ask again with chain/.test(only.result.structuredContent.summary))
}

console.log('what was forgiven is said, in our names only')
{
  const r = await call('check_before_buy', { contract: A, chain: 'BASE', usd: 10 })
  const m = metaOf(r)
  check('_meta names the alias and the field to send next time', m?.renamed?.[0]?.from === 'contract' && m.renamed[0].to === 'token' && /next time send token/.test(m.note), JSON.stringify(m))
  check('...and a call with nothing forgiven carries none', metaOf(await call('check_before_buy', { chain: 'base', token: A, usd: 10 })) === undefined)
  check('forgivenMeta of nothing is null', forgivenMeta({ renamed: [], changed: [], chain_inferred: null }) === null)
}

console.log('the analytics row')
{
  const names = ['check_before_buy', 'verify_stock_tokens']
  const w = mcpWhyOf({ error: { data: { rule: 'missing', field: 'chain', did_you_mean: 'check_before_buy' } } }, names)
  check('a refusal is counted by its rule, field and nearest tool', w.arg_rule === 'missing' && w.arg_field === 'chain' && w.near_tool === 'check_before_buy')
  const forged = mcpWhyOf({ error: { data: { rule: 'stolen', field: 'my secret value', did_you_mean: 'evil_tool' } } }, names)
  check('...anything off the closed lists is dropped', Object.keys(forged).length === 0, JSON.stringify(forged))
  const fg = mcpWhyOf({ result: { _meta: { [FORGIVEN_META_KEY]: { renamed: [{ from: 'address', to: 'token' }, { from: 'xX secret', to: 'token' }], chain_inferred: 'base' } }, structuredContent: { results: [{ listed: false, listed_on_other_chain: { chain: 'robinhood' } }, { listed: true }] } } }, names)
  const same = mcpWhyOf({ result: { structuredContent: { chain: 'base', results: [{ listed: false, listed_on_other_chain: { chain: 'base' } }, { listed: false, listed_on_other_chain: { chain: 'ethereum' } }] } } }, names)
  check('other_chain never counts the chain asked, nor a chain not ours', !('other_chain' in same), JSON.stringify(same))
  check('aliases as alias>field from our list only, the chain inference as a flag, other-chain addresses as a count', JSON.stringify(fg.forgiven) === '["address>token"]' && fg.chain_inferred === true && fg.other_chain === 1, JSON.stringify(fg))
  check('every alias of every tool is on the row\'s list', Object.values(ALIASES).every((a) => Object.keys(a).every((k) => ALIAS_NAMES.includes(k))))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
