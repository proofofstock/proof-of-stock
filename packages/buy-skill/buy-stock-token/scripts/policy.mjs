// packages/buy-skill/buy-stock-token/scripts/policy.mjs: the limit mode's own rules on top of the limit the user signed
// (owner, 08.12): a spending policy, the agent's record of what it spent, and the user's approval of a buy above a
// threshold.
//
// ⚠ THE LIMIT ON CHAIN IS THE CAP; THIS IS A STRICTER LAYER UNDER IT. The policy ({ maxPerBuyUsd, maxPerDayUsd,
//   allowTickers?, denyTickers?, approveAboveUsd? }, the guard's own object) lives in `policy.json` in the user's
//   own folder (~/.buy-stock-token, which no flag moves) and, if one is there, beside the grant file: the stricter of
//   the two holds. A flag can only tighten it (tighterPolicy), never loosen it or point elsewhere. Whoever can write
//   those folders can change the policy, or delete the day's record; nobody but the user's wallet can raise what the
//   chain lets the agent take.
// ⚠ AN APPROVAL IS THE USER'S WALLET'S SIGNATURE, NEVER A FLAG. A run above the threshold stops (exit 9) and leaves a
//   request here, with an id. The user approves it on the dashboard, where their own wallet signs a text that names the
//   stock, the dollars, the wallet paid, the agent, the grant, the id and the time it ends. The rerun names the id
//   (--approval <id>); the signature is checked against the grant's wallet (an address's own key, or a smart wallet's
//   ERC-1271), and the id is used up before any USDC is taken. The id is not a secret: printed to the agent, it lets it
//   do nothing it could not ask for anyway. What the agent cannot make is the wallet's signature.
// ⚠ ONE FILE PER STEP, EACH WRITTEN ONCE. `<id>.json` (the request), `<id>.signed.json` (the user's signature) and
//   `<id>.used` (spent) are created with O_EXCL: two runs can never both use one approval, and a signature is never
//   swapped for another once given.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { normalizePolicy, tighterPolicy, POLICY_DAY_MS } from '../../../proofofstock-guard/index.mjs'
import { keccak, fromHex, toHex, word, bytesTail, selector, ethCall } from './chain.mjs'
import { ERC6492_SUFFIX } from './permission.mjs'

/** The policy's file, beside the grant file (or in the dashboard's folder). */
export const POLICY_FILE = 'policy.json'
/** How long a request for approval may be approved and used, from the run that stopped for it. */
export const APPROVAL_TTL_MS = 15 * 60_000
/** Approval requests kept at once per agent: an agent that asks again and again cannot fill the disk. */
export const MAX_PENDING = 20
const ID = /^[0-9a-f]{32}$/
/** The format of an approval request; a file of any other is not a request. */
export const APPROVAL_FORMAT = 'buy-stock-token-approval/1'

/**
 * The policy in force: `policy.json` in each of `dirs` (one folder or several) that has one, the strictest of them,
 * made stricter by `extra` (a flag's), or null for none. Throws a code: a file that exists and cannot be read or
 * checked is never "no policy" (policy_unreadable, policy_unknown_key, ...).
 */
export function loadPolicy (dirs, extra = null) {
  let base = null
  for (const dir of [...new Set((Array.isArray(dirs) ? dirs : [dirs]).map((d) => path.resolve(d)))]) {
    let text = null
    try { text = fs.readFileSync(path.join(dir, POLICY_FILE), 'utf8') } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw new Error('policy_unreadable') } // no file there, or no folder (ENOTDIR on Linux): no policy from it
    if (text == null) continue
    let j
    try { j = JSON.parse(text) } catch (_) { throw new Error('policy_unreadable') }
    base = tighterPolicy(base, normalizePolicy(j))
  }
  return tighterPolicy(base, extra == null ? null : normalizePolicy(extra))
}

/** Write `policy.json` in `dir`, checked first; whole, through a temporary file. Returns the policy as kept. */
export function savePolicy (dir, policy) {
  const p = normalizePolicy(policy)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, POLICY_FILE), tmp = file + '.' + process.pid + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(p, null, 1) + '\n')
  fs.renameSync(tmp, file)
  return p
}

/**
 * What the agent's swaps spent, kept per agent address: { format, sent: [{ hash, at, usd, ticker, reverted? }] }. A swap
 * is added before it is sent (spendBuy), and counts unless it is seen reverted: one whose outcome is not known counts.
 * A file that cannot be read throws: never "nothing spent".
 */
export function sentStore (dir, address) {
  const file = path.join(dir, String(address).toLowerCase() + '.sent.json')
  const read = () => {
    let text
    try { text = fs.readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT') return []; throw new Error('sent_unreadable') }
    let j
    try { j = JSON.parse(text) } catch (_) { throw new Error('sent_unreadable') }
    if (!j || j.format !== 'buy-stock-token-sent/1' || !Array.isArray(j.sent)) throw new Error('sent_unreadable')
    // An entry that cannot be read is counted at the most it could be, never skipped (outside the window only if its
    // time is readable).
    return j.sent.map((e) => ({ ...e, usd: typeof e.usd === 'number' && Number.isFinite(e.usd) && e.usd >= 0 ? e.usd : Infinity }))
  }
  const write = (list, now) => {
    fs.mkdirSync(dir, { recursive: true })
    const keep = list.filter((e) => !(Date.parse(e.at) < now - 2 * POLICY_DAY_MS)) // two days kept, one counted
    const tmp = file + '.' + process.pid + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ format: 'buy-stock-token-sent/1', sent: keep }, null, 1) + '\n')
    fs.renameSync(tmp, file)
  }
  return {
    file,
    /** Dollars spent in the 24 hours before `now`. */
    spentSince: (now) => read().filter((e) => e.reverted !== true && !(Date.parse(e.at) <= now - POLICY_DAY_MS)).reduce((t, e) => t + e.usd, 0),
    add: (e, now) => write([...read().filter((x) => x.hash !== e.hash), { hash: e.hash, at: new Date(now).toISOString(), usd: Number(e.usd), ticker: String(e.ticker) }], now),
    reverted: (hash, now) => write(read().map((x) => (x.hash === hash ? { ...x, reverted: true } : x)), now),
    list: read,
  }
}

/** A grant's id for an approval: the same file signed for the same wallet, agent and limit gives the same id. */
export function grantId (g) {
  const body = g.kind === 'spend_permission'
    ? ['spend_permission', ...['account', 'spender', 'token', 'allowance', 'period', 'start', 'end', 'salt', 'extraData'].map((k) => String(g.permission[k]).toLowerCase())]
    : ['allowance', g.account, g.spender, String(g.cap)]
  return '0x' + crypto.createHash('sha256').update(body.join('|')).digest('hex').slice(0, 32)
}

/** The text the user's wallet signs (EIP-191 personal_sign) to approve exactly this, and nothing else. */
export function approvalText ({ id, legs, total, account, agent, grant, expires }) {
  const what = legs.length === 1 ? `$${legs[0].usd} of ${legs[0].ticker} on Base` : `${legs.map((l) => `$${l.usd} of ${l.ticker}`).join(', ')} on Base (one basket, $${total} in all)`
  return [
    'Proof of Stock Buy skill: approve one buy by your agent.',
    `Buy: ${what}`,
    `Paid to: ${String(account).toLowerCase()}`,
    `Agent: ${String(agent).toLowerCase()}`,
    `Grant: ${grant}`,
    `Approval: ${id}`,
    `Valid until: ${new Date(expires).toISOString()}`,
    'It is used once. The agent cannot take more than the limit you signed for it.',
  ].join('\n')
}

/** The EIP-191 hash of a text, as a wallet's personal_sign signs it. */
export function personalHash (text) {
  const b = new TextEncoder().encode(text)
  return keccak_256(new Uint8Array([...new TextEncoder().encode(`\x19Ethereum Signed Message:\n${b.length}`), ...b]))
}

/** The address whose key made a 65-byte signature (r, s, v) of `text`, or null. */
export function recoverSigner (text, signature) {
  try {
    const s = fromHex(signature)
    if (s.length !== 65) return null
    let v = s[64]
    if (v >= 27) v -= 27
    if (v !== 0 && v !== 1) return null
    const sig = secp256k1.Signature.fromBytes(new Uint8Array([v, ...s.slice(0, 64)]), 'recovered')
    if (sig.hasHighS && sig.hasHighS()) return null // a malleated copy: wallets never sign one
    const pub = sig.recoverPublicKey(personalHash(text)).toBytes(false)
    return '0x' + keccak(pub.slice(1)).slice(-40)
  } catch (_) { return null }
}

const IS_VALID_SIG = selector('isValidSignature(bytes32,bytes)')
const MAGIC_WORD = '0x1626ba7e' + '0'.repeat(56)
/**
 * Whether the grant's wallet signed `text`: its own key (an ordinary address), or, for a smart wallet, its
 * isValidSignature (ERC-1271) asked on Base. Returns 'ok', or a reason: 'bad_signature', 'wallet_not_deployed' (a
 * smart wallet not on chain yet: its signature carries ERC-6492's wrapper, which is not taken), 'unread'.
 */
export async function checkSignature ({ text, signature, account, call }) {
  if (!/^0x([0-9a-fA-F]{2})+$/.test(String(signature || '')) || signature.length > 2 + 2 * 4096) return 'bad_signature'
  if (String(signature).toLowerCase().endsWith(ERC6492_SUFFIX)) return 'wallet_not_deployed'
  if (recoverSigner(text, signature) === String(account).toLowerCase()) return 'ok'
  if (!call) return 'bad_signature'
  try {
    const code = await call('eth_getCode', [account, 'latest'])
    if (!code || code === '0x') return 'bad_signature'
    const data = IS_VALID_SIG + toHex(personalHash(text)).slice(2) + word(64) + bytesTail(signature)
    let r
    try { r = await ethCall(call, account, data) } catch (e) { if (e.message === 'reverted') return 'bad_signature'; throw e }
    // The whole 32-byte word: a contract that returns the magic bytes and anything after them has not said yes.
    return String(r).toLowerCase() === MAGIC_WORD ? 'ok' : 'bad_signature'
  } catch (_) { return 'unread' }
}

/** The legs of a request as an approval names them: [{ ticker, usd }], and their total in cents-exact dollars. */
export const legsOf = (legs) => {
  const l = legs.map((x) => ({ ticker: String(x.ticker).toUpperCase(), usd: Number(x.usd) }))
  return { legs: l, total: Math.round(l.reduce((t, x) => t + x.usd * 100, 0)) / 100 }
}

/**
 * The approvals of one agent: a folder of requests, each with at most one signature and one use.
 *   ask(...)      a new request: { id, text, expires }
 *   get(id)       { request, signature|null, used } or null
 *   sign(id, sig) keep the user's signature, once (the caller checks it first): true, or false if one is there
 *   use(id)       mark it used, once: true, or false if it was
 *   pending()     the requests not used, not ended
 */
export function approvalStore (dir, address, { now = Date.now } = {}) {
  const folder = path.join(dir, 'approvals', String(address).toLowerCase())
  const f = (id, ext) => { if (!ID.test(String(id))) throw new Error('bad_approval_id'); return path.join(folder, id + ext) }
  const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { if (e.code === 'ENOENT') return null; throw new Error('approval_unreadable') } }
  const once = (file, text) => {
    fs.mkdirSync(folder, { recursive: true })
    try { fs.writeFileSync(file, text, { flag: 'wx' }); return true } catch (e) { if (e.code === 'EEXIST') return false; throw new Error('approval_unwritable') }
  }
  const ids = () => { try { return fs.readdirSync(folder).map((n) => /^([0-9a-f]{32})\.json$/.exec(n)).filter(Boolean).map((m) => m[1]) } catch (_) { return [] } }
  function get (id) {
    const request = readJson(f(id, '.json'))
    // A file copied to another name, or of another format, is no request: each id is the one inside its own words.
    if (!request || request.format !== APPROVAL_FORMAT || request.id !== id) return null
    const s = readJson(f(id, '.signed.json'))
    return { request, signature: s && typeof s.signature === 'string' ? s.signature : null, used: fs.existsSync(f(id, '.used')) }
  }
  // Old requests go, used or not, a day after they ended: the folder never grows without end.
  function prune () {
    for (const id of ids()) {
      let r = null
      try { r = readJson(f(id, '.json')) } catch (_) {}
      if (r && Number.isFinite(r.expires) && r.expires > now() - POLICY_DAY_MS) continue
      for (const ext of ['.json', '.signed.json', '.used']) { try { fs.rmSync(f(id, ext), { force: true }) } catch (_) {} }
    }
  }
  return {
    folder,
    get,
    ask ({ legs, account, agent, grant }) {
      prune()
      const open = ids().map((id) => { try { return get(id) } catch (_) { return null } }).filter((x) => x && !x.used && x.request.expires > now())
      if (open.length >= MAX_PENDING) throw new Error('approval_too_many')
      const id = crypto.randomBytes(16).toString('hex')
      const l = legsOf(legs), expires = now() + APPROVAL_TTL_MS
      const request = { format: APPROVAL_FORMAT, id, legs: l.legs, total: l.total, account: String(account).toLowerCase(), agent: String(agent).toLowerCase(), grant, created: now(), expires }
      // The text is not kept: whoever shows or checks it makes it again from these fields.
      if (!once(f(id, '.json'), JSON.stringify(request, null, 1) + '\n')) throw new Error('approval_unwritable')
      return { id, text: approvalText(request), expires }
    },
    sign: (id, signature) => once(f(id, '.signed.json'), JSON.stringify({ signature, at: new Date(now()).toISOString() }) + '\n'),
    use: (id) => once(f(id, '.used'), new Date(now()).toISOString() + '\n'),
    pending: () => ids().map((id) => { try { return get(id) } catch (_) { return null } }).filter((x) => x && !x.used && x.request.expires > now()).map((x) => ({ ...x.request, signed: Boolean(x.signature) })),
  }
}

/**
 * A run's approval, held to what it is about to buy. Returns { ok: true } or { ok: false, code, outcome, why }; the
 * caller uses it (store.use) only right before the USDC is taken.
 */
export async function checkApproval ({ store, id, legs, account, agent, grant, call, now = Date.now }) {
  const no = (code, outcome, why) => ({ ok: false, code, outcome, why })
  if (!ID.test(String(id || ''))) return no(2, 'approval_unknown', '--approval needs the id a stopped run printed (32 hex characters). Nothing taken.')
  let a
  try { a = store.get(id) } catch (_) { return no(3, 'unavailable', `The approval ${id} cannot be read. Nothing taken.`) }
  if (!a) return no(2, 'approval_unknown', `No approval ${id} is waiting for this agent. Nothing taken.`)
  const r = a.request, want = legsOf(legs)
  // A request copied to a new name is not that request: its id is inside the words the user signed.
  if (!r || r.format !== APPROVAL_FORMAT || r.id !== id) return no(2, 'approval_mismatch', `The approval ${id} is not the request it claims to be. Nothing taken.`)
  const same = Array.isArray(r.legs) && r.legs.length === want.legs.length && r.legs.every((l, i) => l.ticker === want.legs[i].ticker && l.usd === want.legs[i].usd) &&
    r.total === want.total && r.account === String(account).toLowerCase() && r.agent === String(agent).toLowerCase() && r.grant === grant
  if (!same) return no(2, 'approval_mismatch', `The approval ${id} is for another buy, wallet, agent or grant. Nothing taken: an approval is for exactly the buy it names.`)
  if (a.used) return no(2, 'approval_used', `The approval ${id} was used already. Nothing taken: each approval buys once.`)
  if (!(r.expires > now())) return no(9, 'approval_expired', `The approval ${id} ended at ${new Date(r.expires).toISOString()}. Nothing taken: run without --approval to ask the user again.`)
  if (!a.signature) return no(9, 'approval_waiting', `The user has not approved ${id} yet. Nothing taken: they approve it on the dashboard, with their wallet; then run this again.`)
  // The text is made again from the request, never read from the file: the signature must be over these words.
  const text = approvalText(r)
  const s = await checkSignature({ text, signature: a.signature, account: r.account, call })
  if (s === 'unread') return no(3, 'unavailable', 'The wallet\'s approval could not be checked on Base. Nothing taken.')
  if (s === 'wallet_not_deployed') return no(2, 'approval_bad_signature', 'The approval was signed by a smart wallet that is not on chain yet, so its signature cannot be checked. Nothing taken.')
  if (s !== 'ok') return no(2, 'approval_bad_signature', `The approval ${id} is not signed by the wallet ${r.account}. Nothing taken.`)
  return { ok: true, expires: r.expires }
}

export { ID as APPROVAL_ID_RE }
