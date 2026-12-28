// scripts/lib/trade-evidence/trade.ts: what one transaction did with one token, read from its logs. Pure.
//
// ⚠ ONLY THE TOKEN'S OWN LOGS MOVE THE TOKEN. Any contract can emit a Transfer event naming anybody, so a log counts by
//   the address that wrote it. A proxy writes under its own address, which is the address on the issuer's list; a log
//   under its implementation's address is another contract's.
// ⚠ NET, NOT GROSS. A router or a pool the token passes through ends with nothing. What counts is what an address had
//   more of at the end.
// ⚠ A SALE IS A BUY SEEN FROM THE POOL. In both the token goes one way and money the other, so the receiver is taken as
//   the wallet only when the transaction itself says so: it sent it, or it is the smart account a known EntryPoint ran
//   the operation for, or the token was moved by a direct call to it. Otherwise whoever runs the tool names the wallet.
// ⚠ "GAVE MONEY FOR IT" IS NEVER READ, ONLY "GAVE MONEY". Money leaving a wallet that receives a token can be a fee, a tip or
//   the price of something else. It counts only when an address that gave this token up ended with more known money
//   (the chain's dollar stables or its wrapped native token), the wallet's own money can be followed there, nobody else
//   shows as the payer, and nothing else came to the wallet. A loan repaid with the token handed back still looks the same, so the report says what was seen and
//   never "bought".
// ⚠ A WALLET THAT DID NOT ACT NEVER PAID, whoever names it: the pool in somebody's sale receives the token and gives money.
import { keccak256 } from '../../../evm/core/stocks/evm-tx.mjs'
import { BASE_DESCRIPTOR } from '../../../evm/chains/base/descriptor.mjs'
import { ROBINHOOD_DESCRIPTOR } from '../../../evm/chains/robinhood/descriptor.mjs'
import type { ChainName, Finding, Log, TxFacts } from './types.ts'

const topicOf = (signature: string): string => '0x' + keccak256(Buffer.from(signature, 'utf8')).toString('hex')
export const TRANSFER = topicOf('Transfer(address,address,uint256)')
const DEPOSIT = topicOf('Deposit(address,uint256)'), WITHDRAWAL = topicOf('Withdrawal(address,uint256)')
/** Other ways to write that something changed hands: ERC-1155's two, and ERC-6909's (a pool contract's claims). */
export const TRANSFER_SINGLE = topicOf('TransferSingle(address,address,address,uint256,uint256)'), TRANSFER_BATCH = topicOf('TransferBatch(address,address,address,uint256[],uint256[])'), TRANSFER_CLAIM = topicOf('Transfer(address,address,address,uint256,uint256)')
export const USER_OPERATION = topicOf('UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)')

/** ERC-4337's EntryPoint contracts, v0.6 to v0.9: only their word names a smart account as the one that acted. */
export const ENTRY_POINTS: readonly string[] = Object.freeze([
  '0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789', '0x0000000071727de22e5e9d8baf0edac6f37da032', '0x4337084d9e255ff0702461cf8895ce9e3b5ff108',
  '0x433709009b8330fda32311df1c2afa402ed8d009',
])

interface Asset { address: string, symbol: string, decimals: number }
/** What counts as money, per chain: the descriptors' stable and wrapped-native addresses, with how each is written. */
export const PAYMENT_ASSETS: Readonly<Record<ChainName, readonly Asset[]>> = Object.freeze({
  base: Object.freeze([
    { address: BASE_DESCRIPTOR.stableAssets[0], symbol: 'USDC', decimals: 6 },
    { address: BASE_DESCRIPTOR.stableAssets[1], symbol: 'USDbC', decimals: 6 },
    { address: BASE_DESCRIPTOR.stableAssets[2], symbol: 'DAI', decimals: 18 },
    { address: BASE_DESCRIPTOR.wrappedNative, symbol: 'WETH', decimals: 18 },
  ]),
  robinhood: Object.freeze([
    { address: ROBINHOOD_DESCRIPTOR.stableAssets[0], symbol: 'USDG', decimals: 6 },
    { address: ROBINHOOD_DESCRIPTOR.wrappedNative, symbol: 'WETH', decimals: 18 },
  ]),
})

const ZERO = '0x' + '0'.repeat(40)

/** An amount in whole units, exactly: no rounding, no exponent. */
export function units (raw: bigint, decimals: number): string {
  const s = raw.toString().padStart(decimals + 1, '0')
  const whole = s.slice(0, s.length - decimals), rest = s.slice(s.length - decimals).replace(/0+$/, '')
  return rest ? `${whole}.${rest}` : whole
}

const addressIn = (topic: string): string | null => (/^0x0{24}[0-9a-f]{40}$/.test(topic) ? '0x' + topic.slice(26) : null)

interface Move { from: string, to: string, amount: bigint }
/** An ERC-20 Transfer log, or null for one of another shape. */
function moveOf (l: Log): Move | null {
  if (l.topics.length !== 3 || !/^0x[0-9a-f]{64}$/.test(l.data)) return null
  const from = addressIn(l.topics[1]), to = addressIn(l.topics[2])
  return from === null || to === null ? null : { from, to, amount: BigInt(l.data) }
}

type Net = Map<string, bigint>
const add = (net: Net, a: string, n: bigint): void => { net.set(a, (net.get(a) ?? 0n) + n) }

/** Every address's balance change in one asset, from that asset's own logs; null when one of them does not parse. */
function netOf (logs: Log[], asset: string): Net | null {
  const net: Net = new Map()
  for (const l of logs) {
    if (l.address !== asset || l.topics[0] !== TRANSFER) continue
    const m = moveOf(l)
    if (!m) return null
    add(net, m.from, -m.amount)
    add(net, m.to, m.amount)
  }
  return net
}

interface Money extends Asset {
  /** What passed from one address to another. ETH turned into its wrapped token, or back, is the same money: not here. */
  net: Net
  /** That turning, by itself: more of the wrapped token (ETH was put in) or less of it. */
  wrapped: Net
  /** All the ETH that was put in, whoever did it. */
  wrappedIn: bigint
}

/** The money that moved, per asset; null when a payment token wrote a Transfer log that does not parse. */
function moneyOf (chain: ChainName, token: string, logs: Log[]): Money[] | null {
  const out: Money[] = []
  for (const a of PAYMENT_ASSETS[chain]) {
    if (a.address === token) continue
    const net = netOf(logs, a.address), wrapped: Net = new Map()
    let wrappedIn = 0n
    const put = (who: string, n: bigint): void => { add(wrapped, who, n); if (n > 0n) wrappedIn += n }
    if (!net) return null
    if (a.symbol === 'WETH') {
      // One chain's wrapped ETH writes Deposit and Withdrawal; the other's writes a Transfer from or to the zero address.
      for (const l of logs) {
        if (l.address !== a.address) continue
        const m = l.topics[0] === TRANSFER ? moveOf(l) : null
        if (m && m.from === ZERO) { add(net, m.to, -m.amount); put(m.to, m.amount) }
        if (m && m.to === ZERO) { add(net, m.from, m.amount); put(m.from, -m.amount) }
        if (l.topics[0] !== DEPOSIT && l.topics[0] !== WITHDRAWAL) continue
        const who = l.topics.length === 2 ? addressIn(l.topics[1]) : null
        if (!who || !/^0x[0-9a-f]{64}$/.test(l.data)) return null
        put(who, l.topics[0] === DEPOSIT ? BigInt(l.data) : -BigInt(l.data))
      }
    }
    out.push({ ...a, net, wrapped, wrappedIn })
  }
  return out
}

/** Who ended with more of what, over every contract but this token, read once. */
interface Book {
  /** Address, then contract: the change, from logs that parse as an ERC-20 Transfer. */
  net: Map<string, Map<string, bigint>>
  /** Address, then contract: something came whose amount is not read. An NFT, a claim, or a log of an unknown shape. */
  other: Map<string, Set<string>>
}

function bookOf (token: string, logs: Log[]): Book {
  const net: Book['net'] = new Map(), other: Book['other'] = new Map()
  const change = (who: string, asset: string, n: bigint): void => { const m = net.get(who) ?? new Map<string, bigint>(); add(m, asset, n); net.set(who, m) }
  const came = (who: string | null, asset: string): void => {
    // What is given up to the zero address is given back to the contract that made it: a share or a claim it pays out on.
    const by = who === ZERO ? asset : who
    if (by) other.set(by, (other.get(by) ?? new Set<string>()).add(asset))
  }
  for (const { address, topics, data } of logs) {
    if (address === token || ![TRANSFER, TRANSFER_SINGLE, TRANSFER_BATCH, TRANSFER_CLAIM].includes(topics[0])) continue
    const m = topics[0] === TRANSFER ? moveOf({ address, topics, data }) : null
    if (m) {
      change(m.from, address, -m.amount)
      change(m.to, address, m.amount)
      if (m.to === ZERO && m.amount > 0n) came(ZERO, address)
      continue
    }
    if (topics.length === 4) came(addressIn(topics[topics[0] === TRANSFER || topics[0] === TRANSFER_CLAIM ? 2 : 3]), address)
    // A shape of its own: whoever it names may be the one that got something.
    else for (const w of [...topics.slice(1), ...(data.slice(2).match(/.{64}/g) ?? []).map((x) => '0x' + x)]) came(addressIn(w), address)
  }
  return { net, other }
}

/** An address's change in a known money, with the ETH it put into the wrapped token or took out of it. */
const changeIn = (m: Money, who: string): bigint => (m.net.get(who) ?? 0n) + (m.wrapped.get(who) ?? 0n)

/** Whether an address ended with more of anything other than this token, one money aside when it is given. */
function alsoGot (who: string, book: Book, money: Money[], but = ''): boolean {
  if (money.some((m) => m.address !== but && ((m.net.get(who) ?? 0n) > 0n || changeIn(m, who) > 0n))) return true
  const known = (asset: string): boolean => money.some((m) => m.address === asset)
  return [...(book.net.get(who) ?? [])].some(([asset, n]) => n > 0n && !known(asset)) || [...(book.other.get(who) ?? [])].some((asset) => !known(asset))
}

/** How many transfers the money is followed over: two for each pool of a route, and some to spare. */
export const MAX_STEPS = 16

interface Edge { asset: string, to: string }
/** The transfers of some assets, by who sent them; by who got them when `back`. Making and burning are not transfers. */
function edgesOf (logs: Log[], assets: readonly string[], back = false): Map<string, Edge[]> {
  const out = new Map<string, Edge[]>()
  for (const l of logs) {
    const m = l.topics[0] === TRANSFER && assets.includes(l.address) ? moveOf(l) : null
    if (!m || m.from === ZERO || m.to === ZERO || m.amount === 0n) continue
    const [at, to] = back ? [m.to, m.from] : [m.from, m.to], known = out.get(at)
    if (known) known.push({ asset: l.address, to }); else out.set(at, [{ asset: l.address, to }])
  }
  return out
}

/** Every address from which this token came to the wallet, straight or through others. */
function sourcesOf (wallet: string, token: string, logs: Log[]): Set<string> {
  const back = edgesOf(logs, [token], true), been = new Set([wallet])
  let now = [wallet]
  for (let step = 0; step < MAX_STEPS && now.length; step++) {
    const next: string[] = []
    for (const who of now) for (const { to } of back.get(who) ?? []) if (!been.has(to)) { been.add(to); next.push(to) }
    now = next
  }
  return been
}

/**
 * Whether the money a wallet gave can be followed, transfer by transfer, to one of `sellers`.
 *
 * An address passes on the money it got. It turns one kind into another only as a pool does: it kept what it got and gave
 * the other from its own stock. A router that wraps somebody else's ETH did not turn a fee into it. Only known money is
 * followed: a token anyone can make would lead from a fee to whoever was given that token. It never turns back into a
 * money the wallet gave: no route does that, and a friend's dollars would look like one.
 *
 * Two things say that somebody else paid there too. An address ended with more of a money than the wallet gave, or than
 * the pools on its way gave for it. Or an address that would sell, or turn the money into another, also got something
 * else, of any contract: a payment in a token this tool does not list. The order of the logs is not looked at: a pool
 * often pays out before it is paid.
 */
function reaches (wallet: string, value: bigint, sellers: ReadonlySet<string>, logs: Log[], money: Money[], book: Book): boolean {
  const from = edgesOf(logs, money.map((m) => m.address)), of = new Map(money.map((m) => [m.address, m] as const))
  /** Per money: how much of it is the wallet's own, or was given for the wallet's own. */
  const ours = new Map<string, bigint>()
  interface At { who: string, asset: string }
  let now: At[] = []
  for (const m of money) {
    const out = -(m.net.get(wallet) ?? 0n)
    if (out > 0n) { add(ours, m.address, out); now.push({ who: wallet, asset: m.address }) }
    // ETH sent with the transaction shows again where it is wrapped, if no more was wrapped than was sent.
    if (value > 0n && m.wrappedIn > 0n && m.wrappedIn <= value) {
      add(ours, m.address, m.wrappedIn)
      for (const [who, n] of m.wrapped) if (n > 0n) now.push({ who, asset: m.address })
    }
  }
  const been = new Set<string>(), turned = new Set<string>(), first = new Set(ours.keys())
  for (let step = 0; step <= MAX_STEPS && now.length; step++) {
    const next: At[] = []
    for (const at of now) {
      const key = `${at.who} ${at.asset}`, m = of.get(at.asset)
      if (been.has(key) || !m) continue
      const kept = changeIn(m, at.who)
      // More than is known to be ours so far. Another leg of the route may still bring the rest: looked at again.
      if (at.who !== wallet && kept > (ours.get(at.asset) ?? 0n)) { next.push(at); continue }
      been.add(key)
      const alone = at.who !== wallet && kept > 0n && !alsoGot(at.who, book, money, at.asset)
      if (alone && sellers.has(at.who)) return true
      for (const o of from.get(at.who) ?? []) {
        if (o.to === wallet) continue
        const other = of.get(o.asset)
        if (o.asset === at.asset) next.push({ who: o.to, asset: o.asset })
        else if (alone && other && !first.has(o.asset) && changeIn(other, at.who) < 0n) {
          if (!turned.has(`${at.who} ${o.asset}`)) { turned.add(`${at.who} ${o.asset}`); add(ours, o.asset, -changeIn(other, at.who)) }
          next.push({ who: o.to, asset: o.asset })
        }
      }
    }
    now = next
  }
  return false
}

/** The smart accounts a known EntryPoint says it ran an operation for in this transaction. */
function smartAccounts (logs: Log[]): string[] {
  const out = new Set<string>()
  for (const l of logs) {
    if (!ENTRY_POINTS.includes(l.address) || l.topics[0] !== USER_OPERATION || l.topics.length !== 4) continue
    const a = addressIn(l.topics[2])
    if (a) out.add(a)
  }
  return [...out]
}

export type ReceivedReason = 'received' | 'tx_failed' | 'no_transfer' | 'only_other_contracts' | 'burned_or_nothing_kept' | 'sold' | 'named_wallet_got_none' | 'several_receivers' | 'wallet_not_shown' | 'malformed_logs' | 'not_read'
export type PaidReason = 'gave_money' | 'nothing_left' | 'eth_would_not_show' | 'unknown_asset_left' | 'nft_left' | 'wallet_did_not_act' | 'sender_gave_token' | 'several_acted' | 'no_seller_paid' | 'somebody_else_paid' | 'not_followed_to_seller' | 'eth_taken_out' | 'other_things_received' | 'malformed_logs' | 'not_read'
export interface Trade { received: Finding<ReceivedReason>, paid: Finding<PaidReason>, wallet: string | null, amount: bigint | null }

const got = (word: Finding['word'], reason: ReceivedReason, ...evidence: string[]): Finding<ReceivedReason> => ({ word, reason, evidence })
const pay = (word: Finding['word'], reason: PaidReason, ...evidence: string[]): Finding<PaidReason> => ({ word, reason, evidence })
const NAME_IT = 'Name the wallet you mean with --wallet.'

/** Which wallet ended with more of the token, how much, and whether that wallet gave money in the same transaction. */
export function readTrade (chain: ChainName, token: string, tx: TxFacts, named: string | null = null): Trade {
  const none = (f: Finding<ReceivedReason>): Trade => ({ received: f, paid: pay('cannot_tell', 'not_read', 'Not looked at: no receiving wallet was found.'), wallet: null, amount: null })
  if (!tx.succeeded) return none(got('no', 'tx_failed', 'The transaction failed, so it moved nothing.'))
  const net = netOf(tx.logs, token)
  if (!net) return none(got('cannot_tell', 'malformed_logs', 'The token wrote a Transfer log of a shape this tool does not read.'))
  if (net.size === 0) {
    const others = tx.logs.filter((l) => l.address !== token && l.topics[0] === TRANSFER).length
    return none(others
      ? got('no', 'only_other_contracts', `This token wrote no Transfer log. ${others} came from other contracts, and only the token's own count.`)
      : got('no', 'no_transfer', 'This token wrote no Transfer log in this transaction.'))
  }
  const receivers = [...net].filter(([a, n]) => n > 0n && a !== ZERO).map(([a]) => a)
  // Who acted: the account that sent the transaction, and the smart accounts an EntryPoint ran it for.
  const accounts = smartAccounts(tx.logs), actors = [...new Set([tx.from, ...accounts])]
  const givers = actors.filter((a) => (net.get(a) ?? 0n) < 0n)
  const money = moneyOf(chain, token, tx.logs)
  const gained = (a: string): boolean => (money ?? []).some((m) => (m.net.get(a) ?? 0n) > 0n)
  // Whoever ended with less of the token and with more money: a seller, or the pool on the other side of a buy.
  const paidGivers = [...net].filter(([a, n]) => n < 0n && a !== ZERO && gained(a))

  let wallet: string, how: string
  if (named !== null) {
    if ((net.get(named) ?? 0n) <= 0n) return none(got('no', 'named_wallet_got_none', `The wallet you named, ${named}, did not end with more of this token.`))
    wallet = named; how = 'It is the wallet named by whoever ran this tool.'
  } else {
    if (receivers.length === 0) return none(got('no', 'burned_or_nothing_kept', 'No address ended with more of this token: it was burned, or it went back where it came from.'))
    const acting = actors.filter((a) => receivers.includes(a))
    if (acting.length > 1) return none(got('cannot_tell', 'several_receivers', `${acting.length} accounts that acted in this transaction received the token. ${NAME_IT}`))
    if (acting.length === 1) {
      wallet = acting[0]
      how = wallet === tx.from ? 'It is the account that sent the transaction.' : 'It is the smart account the transaction was run for (an ERC-4337 EntryPoint says so).'
    } else {
      if (givers.some(gained)) return none(got('no', 'sold', 'The account behind the transaction gave this token up and got money: a sale, seen from the seller.'))
      // A call to the token itself: a transfer or a mint with nothing in between. Anything else could be a pool.
      if (tx.to !== token || receivers.length > 1) return none(got('cannot_tell', receivers.length > 1 ? 'several_receivers' : 'wallet_not_shown', `The token went to ${receivers.length > 1 ? `${receivers.length} addresses` : 'an address'} that did not act in this transaction. It could be a wallet or a pool. ${NAME_IT}`))
      wallet = receivers[0]; how = 'It was sent there by a direct call to the token. Whether it is a person\'s wallet or a contract is not shown.'
    }
  }
  const amount = net.get(wallet) as bigint
  const into = tx.logs.filter((l) => l.address === token && l.topics[0] === TRANSFER && moveOf(l)?.to === wallet)
  const minted = into.some((l) => moveOf(l)?.from === ZERO)
  const received = got('yes', 'received',
    `Wallet ${wallet}. ${how}`,
    `Amount: ${amount} of the token's smallest units${into.length > 1 ? `, net of ${into.length} transfers in` : ''} (its decimals were not read).${minted ? ' Some or all of it was newly created (minted).' : ''}`)
  return { received, paid: paymentBy(), wallet, amount }

  function paymentBy (): Finding<PaidReason> {
    if (!money) return pay('cannot_tell', 'malformed_logs', 'A payment token wrote a log of a shape this tool does not read.')
    const gave = money.map((m) => ({ ...m, out: -(m.net.get(wallet) ?? 0n) })).filter((m) => m.out > 0n).map((m) => `${units(m.out, m.decimals)} ${m.symbol}`)
    // Only the sender's own ETH, and only when it left: a smart account's does not show in the transaction's value.
    const sent = tx.from === wallet && tx.to !== wallet ? tx.value : 0n
    if (sent > 0n) gave.push(`up to ${units(sent, 18)} ETH (a refund would not show)`)
    if (!gave.length) {
      const left = tx.logs.filter((l) => l.address !== token && l.topics[0] === TRANSFER && l.topics.length >= 3 && addressIn(l.topics[1]) === wallet && !money.some((m) => m.address === l.address))
      if (left.some((l) => l.topics.length === 4)) return pay('cannot_tell', 'nft_left', 'An NFT left the wallet. A liquidity position is one, and closing it brings back tokens that were already the wallet\'s. It is not taken as money.')
      if (left.length) return pay('cannot_tell', 'unknown_asset_left', 'Another token left the wallet, but not one this tool counts as money. Anyone can make such a token, so it is not taken as money.')
      if (tx.to === wallet || (tx.from !== wallet && tx.to !== token)) return pay('cannot_tell', 'eth_would_not_show', 'No money this tool reads left the wallet. ETH that a contract sends does not show, so it may have given some.')
      return pay('no', 'nothing_left', 'Nothing that counts as money left the wallet in this transaction.')
    }
    const sum = gave.join(' and ')
    if (!actors.includes(wallet)) return pay('cannot_tell', 'wallet_did_not_act', `${sum} left this wallet, but the transaction does not show that the wallet acted. A pool in somebody else's sale looks the same.`)
    if (givers.length) return pay('cannot_tell', 'sender_gave_token', `${sum} left this wallet, but an account behind the transaction gave the token up: from its side this is a sale.`)
    if (accounts.some((a) => a !== wallet)) return pay('cannot_tell', 'several_acted', `${sum} left this wallet, but other accounts acted in the same transaction, so whose money went where is not shown.`)
    if (!paidGivers.length) return pay('cannot_tell', 'no_seller_paid', `${sum} left this wallet, but no address that gave this token up is seen to end with more money. It can be a fee, or the price of something else.`)
    // Somebody who gave money and got nothing for it, or got this very token, is a payer too. A pool on the way got something.
    const book = bookOf(token, tx.logs), payers = new Set(money.flatMap((m) => [...m.net.keys()].filter((a) => a !== ZERO && a !== wallet && changeIn(m, a) < 0n)))
    if ([...payers].some((a) => !alsoGot(a, book, money))) return pay('cannot_tell', 'somebody_else_paid', `${sum} left this wallet, but another address gave money too, so who paid for the token is not shown.`)
    // ETH out of its wrapped token goes on as plain ETH, and may be what paid. The wallet's own is still its own.
    if (money.some((m) => [...m.wrapped].some(([a, n]) => n < 0n && a !== wallet))) return pay('cannot_tell', 'eth_taken_out', `${sum} left this wallet, but somebody also turned wrapped ETH into plain ETH, and where that went does not show. It may have paid for the token.`)
    const sources = sourcesOf(wallet, token, tx.logs)
    if (!reaches(wallet, sent, new Set(paidGivers.map(([a]) => a).filter((a) => sources.has(a))), tx.logs, money, book)) return pay('cannot_tell', 'not_followed_to_seller', `${sum} left this wallet, but it cannot be followed, unmixed, to an address this token came from. It can be a fee, with somebody else's money paying for the token.`)
    if (alsoGot(wallet, book, money)) return pay('cannot_tell', 'other_things_received', `${sum} left this wallet, but the same transaction also brought it something else, so what the money was for is not shown.`)
    return pay('yes', 'gave_money', `The same wallet gave ${sum}, and it can be followed to an address this token came from. A loan repaid with the token handed back looks the same, and one person can hold both sides, so this does not say "bought".`)
  }
}
