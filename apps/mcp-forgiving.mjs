// apps/mcp-forgiving.mjs: the arguments an agent means, taken as it sends them, before a tool's schema is checked (owner,
// 22.12, "make the tools forgiving and self-explaining"). Agents call check_before_buy with address instead of token,
// network instead of chain, "Base" instead of base, a list of one address as a string. Each of those used to be
// refused as bad_arguments, and most callers never came back. Here they are renamed to the field the tool takes, and the
// answer says so in _meta (FORGIVEN_META_KEY), so the caller learns the real name.
//
// ⚠ ONLY WHAT IS UNAMBIGUOUS. An alias is moved only when the tool's own field is absent and the alias is not itself one
//   of the tool's fields. A value is changed only into one the schema already takes (a chain into its enum, "100" into
//   100). Two names for one field (token and address) are left for the schema to refuse: we never pick one of two.
// ⚠ NOTHING OF THE CALLER'S IS SAID BACK. _meta names only the aliases in ALIASES and the tool's own fields: an argument
//   we do not know is never repeated, here or in the error.
// ⚠ THE CHAIN IS NEVER GUESSED. A missing chain is filled only by inferChain, which the server gives: the one chain whose
//   issuer list has that token. A token on both lists, or on neither, leaves it missing, and the error says so.

export const FORGIVEN_META_KEY = 'com.proofofstock/arguments'

const HEX40 = /^0x[0-9a-fA-F]{40}$/
// A ticker as issuers and posts write it (TSLA, TSLAc, BRK.B): capitals first. A lower-case word in the address field
// is a mistake to refuse, not a ticker to look up.
const TICKERISH = /^[A-Z][A-Z0-9.]{0,9}[a-z]?$/

/** Other names agents use for a field, per tool: alias → the tool's own field. Only these are ever renamed. */
const TOKEN_NAMES = ['address', 'contract', 'contract_address', 'token_address', 'ticker', 'symbol', 'asset', 'stock']
const CHAIN_NAMES = ['network', 'blockchain', 'chain_name', 'chain_id', 'chainId']
const fromList = (names, to) => Object.fromEntries(names.map((n) => [n, to]))
export const ALIASES = Object.freeze({
  check_before_buy: Object.freeze({ ...fromList(TOKEN_NAMES, 'token'), ...fromList(['amount_usd', 'usd_amount', 'value_usd', 'amount_in_usd'], 'usd'), ...fromList(['wallet_address', 'buyer'], 'wallet') }),
  simulate_buy: Object.freeze({ ...fromList(TOKEN_NAMES, 'token'), ...fromList(['amount_usd', 'usd_amount', 'value_usd', 'amount_in_usd'], 'usd'), ...fromList(['wallet_address', 'buyer'], 'wallet') }),
  // A passport takes an address or a ticker: a token-like name goes to whichever its value is (passportTarget).
  get_stock_passport: Object.freeze({ ...fromList(['token', 'contract', 'contract_address', 'token_address'], 'address'), ...fromList(['symbol', 'asset', 'stock'], 'ticker') }),
  get_address_on_date: Object.freeze({ ...fromList(['token', 'contract', 'contract_address', 'token_address'], 'address'), ...fromList(['day', 'on', 'at'], 'date') }),
  verify_stock_tokens: Object.freeze(fromList(['address', 'token', 'contract', 'contract_address', 'token_address', 'tokens', 'contracts', 'token_addresses'], 'addresses')),
  find_stock_token: Object.freeze(fromList(['q', 'search', 'name', 'ticker', 'symbol', 'company', 'text'], 'query')),
  scan_wallet: Object.freeze(fromList(['address', 'wallet_address', 'owner', 'account', 'holder'], 'wallet')),
  compare_venues: Object.freeze(fromList(['ticker', 'stock'], 'symbol')),
})
/** Every alias this module takes, for the analytics row's closed list. */
export const ALIAS_NAMES = Object.freeze([...new Set([...Object.values(ALIASES).flatMap((a) => Object.keys(a)), ...CHAIN_NAMES])])
/** The chain's own names, as agents write them: lower-cased, spaces, dashes and underscores as one space. */
const CHAIN_WORDS = Object.freeze({ base: 'base', 'base mainnet': 'base', 'coinbase base': 'base', 8453: 'base', robinhood: 'robinhood', 'robinhood chain': 'robinhood', 'robinhood mainnet': 'robinhood', solana: 'solana', 'solana mainnet': 'solana', both: 'both', all: 'both' })

/** A chain as the schema's enum spells it, or null. */
export function chainWord (v, allowed) {
  const w = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_-]+/g, ' ') : null
  const c = w != null && Object.hasOwn(CHAIN_WORDS, w) ? CHAIN_WORDS[w] : null
  return c && allowed.includes(c) ? c : null
}

/**
 * The arguments as the tool takes them, with what was changed: { args, renamed: [[alias, field]], changed: [field],
 * chain_inferred: chain|null }. `args` is a new object; anything not handled here is passed on untouched, for the schema
 * to judge. `inferChain(tool, args)` → a chain or null, asked only when the tool needs a chain and none was given.
 */
export function forgive (tool, args, { schema, inferChain = null } = {}) {
  const none = { args, renamed: [], changed: [], chain_inferred: null }
  if (!schema || !args || typeof args !== 'object' || Array.isArray(args)) return none
  const props = schema.properties || {}
  const has = (k) => Object.hasOwn(props, k)
  const given = (o, k) => Object.hasOwn(o, k) && o[k] !== undefined && o[k] !== null && o[k] !== ''
  const out = { ...args }
  const renamed = [], changed = []
  // Unused fields sent empty: clients fill a form's every field ('' or null). An optional field so sent is not sent.
  for (const k of Object.keys(out)) if (has(k) && !(schema.required || []).includes(k) && (out[k] === '' || out[k] === null)) { delete out[k]; changed.push(k) }
  // Aliases: only to a field the tool has, only when that field is not given, only from a name the tool does not have.
  const al = Object.hasOwn(ALIASES, tool) ? ALIASES[tool] : {}
  for (const k of [...Object.keys(out), ...CHAIN_NAMES.filter((n) => Object.hasOwn(out, n))].filter((x, i, a) => a.indexOf(x) === i)) {
    if (has(k)) continue
    let to = Object.hasOwn(al, k) ? al[k] : CHAIN_NAMES.includes(k) && has('chain') ? 'chain' : null
    if (!to || !has(to)) continue
    // A passport's token-like name goes where its value belongs: an address to address, anything else to ticker.
    if (tool === 'get_stock_passport' && (to === 'address' || to === 'ticker')) to = typeof out[k] === 'string' && HEX40.test(out[k].trim()) ? 'address' : has('ticker') ? 'ticker' : to
    // Given already, by the caller or by an earlier alias: this one is left for the schema to refuse (never one of two
    // picked).
    if (given(out, to)) continue
    out[to] = out[k]
    delete out[k]
    renamed.push([k, to])
  }
  // Values the schema takes, written the way agents write them.
  if (has('chain') && given(out, 'chain') && Array.isArray(props.chain.enum) && !props.chain.enum.includes(out.chain)) {
    const c = chainWord(out.chain, props.chain.enum)
    if (c) { out.chain = c; changed.push('chain') }
  }
  for (const k of ['token', 'ticker', 'query', 'symbol', 'address', 'wallet']) {
    if (!has(k) || typeof out[k] !== 'string') continue
    let v = out[k].trim()
    // $TSLA, as a ticker is written in a post: the dollar sign is not part of it.
    if (k !== 'address' && k !== 'wallet' && /^\$[A-Za-z]/.test(v)) v = v.slice(1)
    if (v !== out[k]) { out[k] = v; changed.push(k) }
  }
  if (has('addresses') && props.addresses.type === 'array') {
    const v = out.addresses
    // One address as a string, or several in one string separated by commas or spaces: a list.
    if (typeof v === 'string' && v.trim()) { out.addresses = v.split(/[\s,;]+/).filter(Boolean); changed.push('addresses') } else if (Array.isArray(v) && v.some((x) => typeof x === 'string' && x !== x.trim())) { out.addresses = v.map((x) => (typeof x === 'string' ? x.trim() : x)); changed.push('addresses') }
  }
  // A dollar amount sent as text ("100", "25.50"): the number, when it has the form of one.
  if (has('usd') && typeof out.usd === 'string' && /^\s*\d{1,9}(\.\d{1,2})?\s*$/.test(out.usd)) { out.usd = Number(out.usd.trim()); changed.push('usd') }
  // A passport asked by ticker in the address field (address: "TSLA"): it is the ticker. Only a ticker's form.
  if (tool === 'get_stock_passport' && has('ticker') && typeof out.address === 'string' && !HEX40.test(out.address) && TICKERISH.test(out.address) && !given(out, 'ticker')) { out.ticker = out.address; delete out.address; renamed.push(['address', 'ticker']) }
  // The chain, when it was not given and exactly one chain's issuer list has the token.
  let chainInferred = null
  if (has('chain') && (schema.required || []).includes('chain') && !given(out, 'chain') && typeof inferChain === 'function') {
    let c = null
    try { c = inferChain(tool, out) } catch (_) { c = null }
    if (c && (!props.chain.enum || props.chain.enum.includes(c))) { out.chain = c; chainInferred = c }
  }
  return { args: out, renamed, changed: [...new Set(changed)], chain_inferred: chainInferred }
}

/** What was changed, for _meta and for the analytics row: our names only. Null when nothing was. */
export function forgivenMeta (f) {
  if (!f || (!f.renamed.length && !f.changed.length && !f.chain_inferred)) return null
  return {
    ...(f.renamed.length ? { renamed: f.renamed.map(([from, to]) => ({ from, to })) } : {}),
    ...(f.changed.length ? { normalized: f.changed } : {}),
    ...(f.chain_inferred ? { chain_inferred: f.chain_inferred } : {}),
    note: [
      f.renamed.length ? `Taken as ${f.renamed.map(([from, to]) => `${to} (sent as ${from})`).join(', ')}: next time send ${f.renamed.map(([, to]) => to).join(', ')}.` : '',
      f.chain_inferred ? `chain was not given; ${f.chain_inferred} is the one chain whose issuer list has this token, so it was checked there. Send chain to be sure.` : '',
    ].filter(Boolean).join(' ') || 'Some values were written the way this server takes them.',
  }
}

/** A result with what was forgiven in its _meta. */
export function withForgiven (result, f) {
  const m = forgivenMeta(f)
  if (!m || !result || typeof result !== 'object') return result
  return { ...result, _meta: { ...(result._meta || {}), [FORGIVEN_META_KEY]: m } }
}

/**
 * Names agents guess for our tools, by what they want done. A guess outside this table is matched by spelling
 * (closestTool). Only our own tool names are ever suggested.
 */
export const TOOL_GUESSES = Object.freeze({
  check: 'check_before_buy', check_token: 'check_before_buy', can_i_buy: 'check_before_buy', should_i_buy: 'check_before_buy', check_buy: 'check_before_buy', pre_trade_check: 'check_before_buy', safe_buy: 'check_before_buy',
  verify: 'verify_stock_tokens', verify_token: 'verify_stock_tokens', verify_address: 'verify_stock_tokens', verify_stock_token: 'verify_stock_tokens', is_real: 'verify_stock_tokens', is_legit: 'verify_stock_tokens',
  find: 'find_stock_token', search: 'find_stock_token', search_stock: 'find_stock_token', find_token: 'find_stock_token', lookup: 'find_stock_token', resolve_ticker: 'find_stock_token', get_address: 'find_stock_token',
  passport: 'get_stock_passport', get_passport: 'get_stock_passport', token_info: 'get_stock_passport', get_token_info: 'get_stock_passport', stock_info: 'get_stock_passport', get_stock_info: 'get_stock_passport', get_token_details: 'get_stock_passport', get_token: 'get_stock_passport', get_stock: 'get_stock_passport', get_price: 'get_stock_passport',
  list: 'list_stock_tokens', list_tokens: 'list_stock_tokens', list_stocks: 'list_stock_tokens', tokens: 'list_stock_tokens',
  scan: 'scan_wallet', check_wallet: 'scan_wallet', wallet: 'scan_wallet',
  quote: 'simulate_buy', simulate: 'simulate_buy', get_quote: 'simulate_buy',
  impostors: 'list_recent_impostors', fakes: 'list_recent_impostors', list_impostors: 'list_recent_impostors',
  freshness: 'get_data_freshness', status: 'get_data_freshness', health: 'get_data_freshness',
  signals: 'list_recent_signals', gaps: 'list_largest_gaps', venues: 'compare_venues', anchor: 'verify_anchor',
})

const lev = (a, b) => {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t }
  }
  return d[b.length]
}
/**
 * The real tool an unknown name most likely meant, or null: the guess table, then a name that differs by a few letters,
 * then the most shared words. `names` is the server's own list.
 */
const GENERIC_WORDS = new Set(['get', 'stock', 'list', 'token'])
export function closestTool (asked, names) {
  if (typeof asked !== 'string' || !/^[A-Za-z0-9_.\-/]{1,60}$/.test(asked) || !Array.isArray(names) || !names.length) return null
  // camelCase, dashes, dots and a server prefix (proofofstock.check_before_buy, pos/verify) as words with underscores.
  const n = asked.replace(/^.*[./]/, '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/-/g, '_').toLowerCase()
  if (names.includes(n)) return n
  if (Object.hasOwn(TOOL_GUESSES, n) && names.includes(TOOL_GUESSES[n])) return TOOL_GUESSES[n]
  let best = null, bestD = Infinity
  for (const t of names) { const dd = lev(n, t); if (dd < bestD) { bestD = dd; best = t } }
  if (best && bestD <= Math.max(2, Math.floor(best.length / 4))) return best
  // Shared words: two, or one that says something (not get, stock, list, token): transfer_stock or get_private_key
  // share only a word every tool has, and get no suggestion (review of #714).
  const words = new Set(n.split('_').filter((w) => w.length > 2).map((w) => w.replace(/s$/, '')))
  let top = null, topN = 0, topSpecific = false
  for (const t of names) {
    const shared = t.split('_').map((w) => w.replace(/s$/, '')).filter((w) => words.has(w))
    if (shared.length > topN) { topN = shared.length; top = t; topSpecific = shared.some((w) => !GENERIC_WORDS.has(w)) }
  }
  return topN >= 2 || (topN === 1 && topSpecific) ? top : null
}
