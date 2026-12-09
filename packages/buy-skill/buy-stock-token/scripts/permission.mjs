// packages/buy-skill/buy-stock-token/scripts/permission.mjs: the limit a user gives the agent, in one of two forms, and the
// calls that read and use it.
//
//   spend_permission  Coinbase's SpendPermissionManager (a Coinbase Smart Wallet or Base Account only): the user signs
//                     once "this agent may take up to $N USDC per day, until <date>". The manager enforces it on chain:
//                     no more per period, nothing after the end, nothing once revoked, and only the agent may take it.
//   allowance         any wallet: a plain USDC approve of $N to the agent's address. A total, not per day, with no end;
//                     revoked by approving 0.
//
// Either way the USDC the agent takes goes to the agent's own address first (that is how both work), and the swap it
// then sends pays the bought tokens to the user's wallet, never to the agent.
//
// Checked 06.12 against Base: the manager's code is at SPEND_PERMISSION_MANAGER and its ERC-5267 domain is
// ("Spend Permission Manager", "1", 8453, that address); the selectors below match viem's; the source is
// github.com/coinbase/spend-permissions (src/SpendPermissionManager.sol), audited by Cantina/Spearbit in 2024.
import { selector, word, addressWord, bytesTail, BASE_CHAIN_ID } from './chain.mjs'

export const SPEND_PERMISSION_MANAGER = '0xf85210b21cc50302f477ba56686d2019dc9b67ad'
export const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
/** A day, the only period the grant page offers. */
export const DAY_S = 86400
// THE CEILING. Base holds only the amount, the end and the spender: whoever holds the agent's key can take the whole
// limit to the agent's address and keep it (SKILL.md). So the most one grant can ever let leave the user's wallet is
// kept small on purpose, and a larger need is a new grant the user signs again, not a bigger one.
/** The longest a grant may last: past this, give a new one. */
export const MAX_GRANT_DAYS = 30
/** The largest daily limit the grant page will ask for, in dollars. */
export const MAX_GRANT_USD = 50
/** The most one grant can ever let leave the user's wallet: a day's limit times its days, or an allowance's total. */
export const MAX_GRANT_TOTAL_USD = 250

/**
 * Is this a limit the grant page may ask for? A spend permission: $1e-6 to MAX_GRANT_USD a day, 1 to MAX_GRANT_DAYS
 * whole days, and the day's limit times the days within MAX_GRANT_TOTAL_USD. An allowance: within MAX_GRANT_TOTAL_USD.
 * Counted in USDC's own units (micro-dollars), so no float rounding lets a limit past the ceiling.
 */
export function limitAllowed ({ kind, usd, days = null }) {
  const micro = Math.round(Number(usd) * 1e6)
  if (!Number.isFinite(Number(usd)) || !(micro >= 1)) return false
  if (kind === 'allowance') return days == null && micro <= MAX_GRANT_TOTAL_USD * 1e6
  if (kind !== 'spend_permission') return false
  if (!Number.isInteger(days) || days < 1 || days > MAX_GRANT_DAYS) return false
  return micro <= MAX_GRANT_USD * 1e6 && micro * days <= MAX_GRANT_TOTAL_USD * 1e6
}
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const TUPLE = '(address,address,address,uint160,uint48,uint48,uint48,uint256,bytes)'
export const SEL = {
  approveWithSignature: selector(`approveWithSignature(${TUPLE},bytes)`),
  spend: selector(`spend(${TUPLE},uint160)`),
  isValid: selector(`isValid(${TUPLE})`),
  isRevoked: selector(`isRevoked(${TUPLE})`),
  revokeAsSpender: selector(`revokeAsSpender(${TUPLE})`),
  getCurrentPeriod: selector(`getCurrentPeriod(${TUPLE})`),
  isOwnerAddress: selector('isOwnerAddress(address)'),
  transferFrom: selector('transferFrom(address,address,uint256)'),
  transfer: selector('transfer(address,uint256)'),
  allowance: selector('allowance(address,address)'),
  balanceOf: selector('balanceOf(address)'),
  approve: selector('approve(address,uint256)'),
}
/** ERC-6492's magic suffix: a signature from a smart wallet not deployed yet, carrying its own deployment. */
export const ERC6492_SUFFIX = '6492649264926492649264926492649264926492649264926492649264926492'

/** The permission the grant page asks the wallet to sign. Every field is chosen here, never by the page. */
export function newPermission ({ account, spender, usdPerDay, days, now = Date.now(), salt }) {
  if (!ADDRESS.test(String(account)) || !ADDRESS.test(String(spender))) throw new Error('bad_address')
  if (!limitAllowed({ kind: 'spend_permission', usd: usdPerDay, days })) throw new Error('bad_limit')
  if (!/^\d{1,77}$/.test(String(salt))) throw new Error('bad_salt')
  const start = Math.floor(now / 1000)
  return {
    account: account.toLowerCase(), spender: spender.toLowerCase(), token: USDC_BASE,
    allowance: String(Math.round(usdPerDay * 1e6)), period: DAY_S, start, end: start + days * DAY_S, salt: String(salt), extraData: '0x',
  }
}

/** EIP-712 typed data for eth_signTypedData_v4, exactly as the manager hashes it. */
export function typedData (p) {
  return {
    domain: { name: 'Spend Permission Manager', version: '1', chainId: BASE_CHAIN_ID, verifyingContract: SPEND_PERMISSION_MANAGER },
    types: {
      EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
      SpendPermission: [
        { name: 'account', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'token', type: 'address' },
        { name: 'allowance', type: 'uint160' }, { name: 'period', type: 'uint48' }, { name: 'start', type: 'uint48' },
        { name: 'end', type: 'uint48' }, { name: 'salt', type: 'uint256' }, { name: 'extraData', type: 'bytes' },
      ],
    },
    primaryType: 'SpendPermission',
    message: { ...p },
  }
}

/** The permission as an ABI tuple (dynamic: it holds bytes), no 0x. */
export function encodePermission (p) {
  const head = [addressWord(p.account), addressWord(p.spender), addressWord(p.token), word(p.allowance), word(p.period), word(p.start), word(p.end), word(p.salt), word(9 * 32)]
  return head.join('') + bytesTail(p.extraData || '0x')
}
const call1 = (sel, p) => sel + word(32) + encodePermission(p)
export const isValidData = (p) => call1(SEL.isValid, p)
export const isRevokedData = (p) => call1(SEL.isRevoked, p)
/** The agent giving its permission up itself: after this, the manager refuses every spend under it. */
export const revokeAsSpenderData = (p) => call1(SEL.revokeAsSpender, p)
export const currentPeriodData = (p) => call1(SEL.getCurrentPeriod, p)
export const spendData = (p, value) => SEL.spend + word(64) + word(value) + encodePermission(p)
export function approveWithSignatureData (p, signature) {
  const t = encodePermission(p)
  return SEL.approveWithSignature + word(64) + word(64 + t.length / 2) + t + bytesTail(signature)
}
/** getCurrentPeriod's answer: (uint48 start, uint48 end, uint160 spend). */
export function decodePeriod (hex) {
  const s = String(hex || '').replace(/^0x/, '')
  if (!/^[0-9a-f]{192}$/i.test(s)) return null
  return { start: Number(BigInt('0x' + s.slice(0, 64))), end: Number(BigInt('0x' + s.slice(64, 128))), spend: BigInt('0x' + s.slice(128, 192)) }
}
export const decodeBool = (hex) => { const s = String(hex || '').replace(/^0x/, ''); return /^0{63}[01]$/.test(s) ? s.endsWith('1') : null }
export const decodeUint = (hex) => { const s = String(hex || '').replace(/^0x/, ''); return /^[0-9a-f]{64}$/i.test(s) ? BigInt('0x' + s) : null }

export const usdcTransferFromData = (from, to, amount) => SEL.transferFrom + addressWord(from) + addressWord(to) + word(amount)
export const usdcTransferData = (to, amount) => SEL.transfer + addressWord(to) + word(amount)
export const usdcApproveData = (spender, amount) => SEL.approve + addressWord(spender) + word(amount)
export const usdcAllowanceData = (owner, spender) => SEL.allowance + addressWord(owner) + addressWord(spender)
export const balanceOfData = (who) => SEL.balanceOf + addressWord(who)
export const isOwnerAddressData = (who) => SEL.isOwnerAddress + addressWord(who)

/**
 * A grant file, checked: { kind, account, spender, cap (base units), permission?, signature? } or throws a code.
 * The agent refuses any grant not for USDC on Base, not to its own address, or (a permission) outside its window.
 */
export function readGrant (g, { spender, now = Date.now() } = {}) {
  if (!g || typeof g !== 'object' || g.chain_id !== BASE_CHAIN_ID) throw new Error('grant_not_base')
  if (g.kind === 'spend_permission') {
    const p = g.permission
    if (!p || typeof p !== 'object' || g.manager !== SPEND_PERMISSION_MANAGER) throw new Error('grant_malformed')
    const fields = ['account', 'spender', 'token', 'allowance', 'period', 'start', 'end', 'salt', 'extraData']
    if (Object.keys(p).sort().join() !== [...fields].sort().join()) throw new Error('grant_malformed')
    if (!ADDRESS.test(p.account) || !ADDRESS.test(p.spender) || !/^\d{1,48}$/.test(p.allowance) || !/^\d{1,77}$/.test(p.salt) || !/^0x([0-9a-f]{2})*$/i.test(p.extraData)) throw new Error('grant_malformed')
    if (![p.period, p.start, p.end].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new Error('grant_malformed')
    if (!/^0x([0-9a-f]{2})+$/i.test(String(g.signature || ''))) throw new Error('grant_malformed')
    if (p.token.toLowerCase() !== USDC_BASE) throw new Error('grant_not_usdc')
    if (spender && p.spender.toLowerCase() !== spender.toLowerCase()) throw new Error('grant_for_another_agent')
    const t = Math.floor(now / 1000)
    if (t < p.start) throw new Error('grant_not_started')
    if (t >= p.end) throw new Error('grant_ended')
    return { kind: g.kind, account: p.account.toLowerCase(), spender: p.spender.toLowerCase(), cap: BigInt(p.allowance), permission: p, signature: g.signature }
  }
  if (g.kind === 'allowance') {
    if (!ADDRESS.test(String(g.account)) || !ADDRESS.test(String(g.spender)) || !/^\d{1,30}$/.test(String(g.cap))) throw new Error('grant_malformed')
    if (String(g.token).toLowerCase() !== USDC_BASE) throw new Error('grant_not_usdc')
    if (spender && g.spender.toLowerCase() !== spender.toLowerCase()) throw new Error('grant_for_another_agent')
    return { kind: g.kind, account: g.account.toLowerCase(), spender: g.spender.toLowerCase(), cap: BigInt(g.cap) }
  }
  throw new Error('grant_malformed')
}
