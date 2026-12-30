#!/usr/bin/env node
// @ts-check
// scripts/check-us.mjs: test Proof of Stock in bulk, without trusting it. One file, no dependencies, Node 20 or newer,
// nothing imported from our server: read it before you run it, and take it from GitHub, not from the site under test.
//
//   1. It reads the issuers' own lists from the issuers, and asks public chain nodes (or yours).
//   2. It draws a random sample: listed tokens, and addresses that must not be listed.
//   3. It works out the right answer for every address, for the whole sample, before it asks us anything.
//   4. It asks our public /api/verify, one address at a time, and compares.
//
// Nothing in our answer is ever used as evidence for our answer. From us it takes only addresses to ask about (the
// public look-alike file), and each of those is judged by the issuers' lists like any other. No later answer of ours
// clears an earlier one: a difference is dropped only when the issuer or the chain, read again, shows we were right.
//
// Run: node scripts/check-us.mjs --help
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

export const VERSION = '1.0.0'
export const SITE = 'https://proofofstock.com'
export const EXIT = Object.freeze({ AGREE: 0, DISAGREE: 1, NOT_ENOUGH: 2, USAGE: 3 })
/** Exit 0 needs this share of the sample compared, something in every group, and every address of the user's own. */
export const ENOUGH = 0.8
/** One request at a time, this far apart: 40 a minute, and one verify costs 1 of the 60 free units a minute. */
export const PACE_MS = 1500
/** Calls to a chain node are this far apart. */
export const NODE_PACE_MS = 250
const TIMEOUT_MS = 20_000
/** The most bytes read of one answer: many times any of these lists. Past it the answer is refused, not held. */
export const MAX_BYTES = 16 * 1024 * 1024

const COINBASE = 'https://api.coinbase.com/v1/tokenized-stocks'
const ROBINHOOD = 'https://api.robinhood.com/rhj/assets'
const ONDO_PAGE = 'https://docs.ondo.finance/addresses.md'
const ONDO_COLUMN = 'Robinhood Chain Deployed Address'
// Dinari's factory on Base, from Dinari's own release file (github.com/dinaricrypto/sbt-contracts, releases/v0.4.0).
const DINARI_FACTORY = '0xbce6410a175a1c9b1a25d38d7e1a900f8393bc4d'
const IS_DSHARE = '0x25f28f16' // isTokenDShare(address)
const ASSET = '0x38d52e0f' // asset()

/** @typedef {'base' | 'robinhood'} Chain */
/** @typedef {{ issuer: string, source: string, addresses: string[], sha256: string, read_at: string }} List */
/** @typedef {{ issuer: string, source: string, error: string, read_at: string }} Unread */
/**
 * What the script worked out by itself. `off` names the lists it read that do not hold the address.
 * @typedef {{ state: 'listed' | 'not_listed' | 'no_contract' | 'unknown', issuer: string | null, off: string[], why: string }} Expected
 */
/** @typedef {{ asked_at: string, status: number, listed: boolean | null, issuer: string | null, definite: boolean, digest_of: string | null, digest: string | null, reason: string | null }} Answer */
/** @typedef {'agrees' | 'disagrees' | 'no_verdict' | 'could_not_check'} Outcome */
/** @typedef {{ outcome: Outcome, why: string }} Judged */
/** @typedef {{ chain: Chain, address: string, group: string, own?: boolean }} Pick */
/** `own` marks an address the user gave, also where the sample drew it too. */
/** @typedef {Pick & Judged & { expected: Expected, answer: Answer | null, first?: Judged & { expected: Expected } }} Row */
/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Fetch */
/** @typedef {{ sample: number, seed: string, own: Pick[], nodes: Record<Chain, string>, json: string | null, userAgent: string }} Options */
/** @typedef {{ fetch: Fetch, wait: (ms: number) => Promise<unknown> }} Io */
/** One call to a chain's node: its answer, or null when the contract itself refused. @typedef {(chain: Chain, method: string, params: unknown[]) => Promise<string | null>} Nodes */

/** @type {Record<Chain, { id: number, node: string, primary: string, second: string, ordinary: string[] }>} */
const CHAINS = {
  base: {
    id: 8453, node: 'https://base-rpc.publicnode.com', primary: 'coinbase', second: 'dinari',
    // USDC, WETH, cbBTC, DAI, AERO
    ordinary: ['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0x4200000000000000000000000000000000000006', '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', '0x50c5725949a6f0c72e6c4a641f24049a917db0cb', '0x940181a94a35a4569e4529a3cdfb74e38fd98631'],
  },
  robinhood: {
    id: 4663, node: 'https://rpc.mainnet.chain.robinhood.com', primary: 'robinhood', second: 'ondo',
    // USDG, WETH
    ordinary: ['0x5fc5360d0400a0fd4f2af552add042d716f1d168', '0x0bd7d308f8e1639fab988df18a8011f41eacad73'],
  },
}
const CHAIN_NAMES = /** @type {Chain[]} */ (Object.keys(CHAINS))
/** @param {Chain} chain */
const otherOf = (chain) => (chain === 'base' ? 'robinhood' : 'base')
/** What every run plans to draw, and the right answer each group is there to test. @type {{ chain: Chain, group: string, state: 'listed' | 'not_listed' }[]} */
export const PLANNED = [
  { chain: 'base', group: 'listed by coinbase', state: 'listed' },
  { chain: 'robinhood', group: 'listed by robinhood', state: 'listed' },
  { chain: 'robinhood', group: 'listed by ondo', state: 'listed' },
  ...CHAIN_NAMES.flatMap((chain) => ['one character changed', 'the other chain\'s token', 'ordinary token', 'look-alike'].map((group) => ({ chain, group, state: /** @type {const} */ ('not_listed') }))),
]

export const HELP = `check-us ${VERSION}: test Proof of Stock in bulk, without trusting it.

  node scripts/check-us.mjs [options]

  --sample=N            addresses per group and chain, 1 to 50 (default 3). The groups: listed by the chain's issuer,
                        listed by Ondo (Robinhood Chain), a listed address with one character changed, an address
                        listed on the other chain, ordinary tokens, and look-alikes from our public /denylist.json
  --seed=TEXT           repeat a sample: the same seed and the same lists give the same addresses (default: random)
  --address=CHAIN:0x..  an address of your own, base or robinhood; may be given many times
  --file=PATH           your own addresses, one CHAIN:0x.. a line, # starts a comment
  --base-rpc=URL        your own node for Base
  --robinhood-rpc=URL   your own node for Robinhood Chain
  --json=PATH           write the full record: seed, times, list digests, every address and both answers
  --user-agent=TEXT     the User-Agent sent to everybody asked (default check-us/${VERSION})
  --help

Results, one for each address
  agrees            our answer is the one the script worked out, and names the same list by the same digest
  disagrees         false_listed (the worst), missed_listing, wrong_issuer or wrong_digest
  no verdict        we gave none: a 503, a listing we hold (a new one is held for 6 hours), a stale list
  could not check   the script could not work out the answer: an issuer or a node did not answer. Never "agrees"

The last line says, for every group, how many were asked, compared, left without a verdict by us, and not checked.

A list can change during a run. When something differs, the script reads the issuers and the chain again, and drops the
difference only if they now show that our answer was right. We are not asked again: a second answer of ours clears
nothing. If an issuer changed its list shortly before the run, we may still have answered from the older one, and that
stands as a disagreement too: false_listed, missed_listing or wrong_digest. To tell, ask the same address again half an
hour later with --address=CHAIN:0x.. (the command is printed under each disagreement); a plain new run draws other
addresses and shows nothing about this one. If the answer is still wrong, it is our mistake: please report it to
hello@proofofstock.com. If it now agrees, that does not prove the first answer was only timing.

Exit codes
  0  everything compared agrees, and enough was compared: at least ${ENOUGH * 100}% of the sample, some of every group,
     and every address of your own
  1  at least one disagreement
  2  not enough could be compared
  3  bad usage, or the --json file cannot be written

Limits
  - It tests one thing: is this address on the issuer's list. Not price, liquidity, halts or backing.
  - It tests the answers given to you, now. A service could answer a tester differently from others. Your own network,
    your own addresses, your own --user-agent and comparing records with other people make that harder, not impossible.
  - For a listed address it asks the chain only whether a contract is there, not who created it.
  - Dinari has no public list, so none of its tokens are drawn. An address of yours is asked of Dinari's own factory on
    Base. Its wrapped tokens cannot be told that way and come out as "could not check".
  - Nobody independent stands behind this script: we wrote it. Read it first.
`

// ---- small helpers

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const now = () => new Date().toISOString()
const sha256 = (/** @type {string} */ s) => createHash('sha256').update(s).digest('hex')
/** One line, safe to print: no control, C1, direction or line-breaking characters, whoever sent them. @param {string} s */
export const clean = (s) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, '?').slice(0, 2000)
/** An error in our own words. Any other error is told by its code alone: its text may quote a URL or an answer. */
class Said extends Error {}
/** @param {unknown} e */
const said = (e) => {
  if (e instanceof Said) return e.message
  const x = obj(e), code = obj(x.cause).code ?? x.code
  return x.name === 'TimeoutError' ? 'no answer in time' : typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? code : 'no usable answer'
}
/** @param {unknown} v @returns {string | null} */
const short = (v) => (typeof v === 'string' ? v.slice(0, 100) : null)
/** @param {unknown} v @returns {any} */
const obj = (v) => (v && typeof v === 'object' ? v : {})
/** @param {unknown} v @returns {string | null} */
const addressOf = (v) => (typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v) ? v.toLowerCase() : null)
/** The digest our answers name a list by: lower case, sorted, one address a line. @param {string[]} addresses */
export const digestOf = (addresses) => sha256([...addresses].sort().map((a) => a + '\n').join(''))

/**
 * n of the addresses, by the hash of the seed and the address: anyone with the seed and the list draws the same ones.
 * @param {string[]} addresses @param {number} n @param {string} label
 */
export const draw = (addresses, n, label) =>
  [...new Set(addresses)].map((a) => ({ a, k: sha256(`${label}|${a}`) })).sort((x, y) => (x.k < y.k ? -1 : 1)).slice(0, n).map((x) => x.a)

/** The address with one hex character changed, chosen by the label. @param {string} address @param {string} label */
export function oneCharacterOff (address, label) {
  const h = createHash('sha256').update(`${label}|${address}`).digest()
  const at = 2 + (h[0] % 40)
  const digit = (parseInt(address[at], 16) + 1 + (h[1] % 15)) % 16
  return address.slice(0, at) + digit.toString(16) + address.slice(at + 1)
}

// ---- the issuers and the chain, read by the script itself

/** A body as text, counted as it arrives and dropped past MAX_BYTES. @param {Response} r */
async function textOf (r) {
  const parts = []
  let size = 0
  for await (const part of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (r.body ?? []))) {
    size += part.byteLength
    if (size > MAX_BYTES) throw new Said(`an answer of more than ${MAX_BYTES} bytes`) // leaving the loop cancels the rest
    parts.push(part)
  }
  return Buffer.concat(parts).toString('utf8')
}
/** @param {string} text @returns {any} */
function json (text) { try { return obj(JSON.parse(text)) } catch { throw new Said('the answer is not JSON') } }

/** A page's text, tried twice. @param {Io} io @param {string} url @param {RequestInit} [init] @returns {Promise<string>} */
async function read (io, url, init = {}) {
  for (let tries = 1; ; tries++) {
    try {
      const r = await io.fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
      if (!r.ok) throw new Said(`${new URL(url).host} answered ${r.status}`)
      return await textOf(r)
    } catch (e) { if (tries === 2) throw e; await io.wait(1000) }
  }
}

/** Every address on Coinbase's list, page by page. All of it or an error. @param {Io} io */
async function readCoinbase (io) {
  // A full last page may be a list cut short, so it is read again at a page size the same count cannot also fill.
  for (const size of [500, 99]) {
    const out = []
    let cursor = ''
    for (let page = 0; page < 100; page++) {
      const body = json(await read(io, `${COINBASE}?page_size=${size}${cursor && `&page_token=${encodeURIComponent(cursor)}`}`))
      if (!Array.isArray(body.tokens)) throw new Said('no tokens in the answer')
      out.push(...body.tokens.map((/** @type {any} */ t) => t?.contract_address))
      cursor = typeof body.next_page_token === 'string' ? body.next_page_token : ''
      if (!cursor && body.tokens.length < size) return out
      if (!cursor) break
    }
  }
  throw new Said('the list may be cut short')
}

/** @param {Io} io */
async function readRobinhood (io) {
  const body = json(await read(io, ROBINHOOD))
  if (!Array.isArray(body.assets)) throw new Said('no assets in the answer')
  return body.assets
    .map((/** @type {any} */ a) => (Array.isArray(a?.deployments) ? a.deployments : []).find((/** @type {any} */ d) => String(d?.chainId) === String(CHAINS.robinhood.id)))
    .filter(Boolean).map((/** @type {any} */ d) => d.contractAddress)
}

/** Ondo's list: the CSV its own page links, the column for Robinhood Chain. @param {Io} io */
async function readOndo (io) {
  const links = [...(await read(io, ONDO_PAGE)).matchAll(/https:\/\/www\.dropbox\.com\/[^\s)"'<>\]]+?\.csv\?[^\s)"'<>\]]*/g)].map((m) => new URL(m[0].replace(/\\/g, '')))
  if (new Set(links.map((u) => u.pathname)).size !== 1) throw new Said('the page does not link one CSV')
  links[0].searchParams.set('dl', '1')
  /** @type {string[][]} */
  const rows = [[]]
  for (const [, cell, end] of (await read(io, links[0].href)).matchAll(/("(?:[^"]|"")*"|[^",\r\n]*)(,|\r?\n|$)/g)) {
    rows[rows.length - 1].push(cell.replace(/^"|"$/g, ''))
    if (end !== ',') rows.push([])
  }
  const [head, ...rest] = rows.filter((r) => r.some(Boolean))
  const at = head ? head.indexOf(ONDO_COLUMN) : -1
  if (at < 0) throw new Said('the CSV has no column for Robinhood Chain')
  if (rest.some((r) => r.length !== head.length)) throw new Said('a row of the CSV has another width')
  return rest.map((r) => r[at].trim()).filter(Boolean)
}

/** @type {Record<string, { source: string, read: (io: Io) => Promise<unknown[]> }>} */
const LISTS = {
  coinbase: { source: COINBASE, read: readCoinbase },
  robinhood: { source: ROBINHOOD, read: readRobinhood },
  ondo: { source: ONDO_PAGE, read: readOndo },
}

/** Every issuer's list, each read whole or marked unread. @param {Io} io @returns {Promise<Record<string, List | Unread>>} */
async function readLists (io) {
  /** @type {Record<string, List | Unread>} */
  const out = {}
  for (const [issuer, l] of Object.entries(LISTS)) {
    const at = { issuer, source: l.source, read_at: now() }
    try {
      const addresses = (await l.read(io)).map(addressOf)
      if (!addresses.length) throw new Said('the list is empty')
      if (addresses.includes(null)) throw new Said('an entry has no address')
      const good = /** @type {string[]} */ (addresses)
      out[issuer] = { ...at, addresses: good, sha256: digestOf(good) }
    } catch (e) { out[issuer] = { ...at, error: said(e) } }
  }
  return out
}

/**
 * The chain nodes: one call at a time, paced, and each asked once which chain it is on before anything it says counts.
 * No error here may carry the URL: it can hold the user's key.
 * @param {Io} io @param {Record<Chain, string>} urls @returns {Nodes}
 */
export function nodesOf (io, urls) {
  /** @type {Nodes} */
  const call = async (chain, method, params) => {
    await io.wait(NODE_PACE_MS)
    const body = json(await read(io, urls[chain], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }))
    if (body.error && (body.error.code === 3 || /revert/i.test(String(body.error.message)))) return null
    if (typeof body.result !== 'string' || !/^0x[0-9a-fA-F]*$/.test(body.result)) throw new Said('the node gave no answer')
    return body.result
  }
  /** @type {Partial<Record<Chain, Promise<string | null>>>} */
  const ids = {}
  return async (chain, method, params) => {
    if (Number(await (ids[chain] ??= call(chain, 'eth_chainId', []))) !== CHAINS[chain].id) throw new Said('the node is on another chain')
    return call(chain, method, params)
  }
}

/** Does Dinari's factory call it a dShare? @param {Nodes} nodes @param {string} address */
async function isDShare (nodes, address) {
  const r = await nodes('base', 'eth_call', [{ to: DINARI_FACTORY, data: IS_DSHARE + address.slice(2).padStart(64, '0') }, 'latest'])
  if (!r || !/^0x0{63}[01]$/.test(r)) throw new Said('Dinari\'s factory gave no answer')
  return r.endsWith('1')
}

/**
 * The right answer for one address, from the issuers and the chain alone. An unread source is `unknown`, never a guess.
 * @param {Nodes} nodes @param {Pick} p @param {Record<string, List | Unread>} lists
 * @returns {Promise<Expected>}
 */
export async function expectedOf (nodes, p, lists) {
  const c = CHAINS[p.chain]
  /** @type {string[]} */
  const off = []
  const unread = []
  let issuer = null
  for (const name of [c.primary, c.second]) {
    const l = lists[name]
    if (!l) continue // Dinari: asked of the chain below
    if ('error' in l) unread.push(`${name}'s list was not read: ${l.error}`)
    else if (l.addresses.includes(p.address)) issuer = issuer ?? name
    else off.push(name)
  }
  try {
    if (!issuer && p.chain === 'base') {
      if (await isDShare(nodes, p.address)) issuer = 'dinari'
      else {
        // A wrapped dShare names the dShare inside it, but so can anyone's contract: only Dinari could say.
        const inner = await nodes('base', 'eth_call', [{ to: p.address, data: ASSET }, 'latest'])
        if (inner && /^0x0{24}[0-9a-fA-F]{40}$/.test(inner) && await isDShare(nodes, '0x' + inner.slice(26).toLowerCase())) unread.push('it wraps a Dinari token, and Dinari has no public way to ask about those')
        else off.push('dinari')
      }
    }
    if (issuer) {
      if (await nodes(p.chain, 'eth_getCode', [p.address, 'latest']) === '0x') return { state: 'no_contract', issuer, off, why: `on ${issuer}'s list, but the chain has no contract there` }
      return { state: 'listed', issuer, off, why: `on ${issuer}'s own ${issuer === 'dinari' ? 'factory' : 'list'}, and a contract is there` }
    }
  } catch (e) { unread.push(`the ${p.chain} node: ${said(e)}`) }
  if (unread.length) return { state: 'unknown', issuer, off, why: unread.join('; ') }
  return { state: 'not_listed', issuer: null, off, why: `on none of: ${off.join(', ')}` }
}

// ---- our answer

/**
 * One address asked of us. On a 402 or 429 it waits as long as Retry-After says, and never pays.
 * @param {Io} io @param {Pick} p
 * @returns {Promise<Answer>}
 */
export async function askUs (io, p) {
  /** @type {Answer} */
  const none = { asked_at: now(), status: 0, listed: null, issuer: null, definite: false, digest_of: null, digest: null, reason: null }
  for (let tries = 1; ; tries++) {
    none.asked_at = now()
    try {
      const r = await io.fetch(`${SITE}/api/verify?chain=${p.chain}&address=${p.address}`, { headers: { accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
      if (r.status === 402 || r.status === 429) {
        const s = Number(r.headers.get('retry-after') ?? 60)
        const seconds = Number.isFinite(s) && s >= 0 ? s : 60
        if (tries === 4 || seconds > 600) return { ...none, status: r.status, reason: 'rate limited' }
        await io.wait(Math.max(1, seconds) * 1000)
        continue
      }
      // A 503 with no readable body is still a 503.
      const b = await textOf(r).then(json).catch((e) => { if (r.status === 200) throw e; return {} }), proof = obj(b.list_proof)
      const reason = short(b.reason)
      if (r.status !== 200) return { ...none, status: r.status, reason: reason ?? `HTTP ${r.status}` }
      if (typeof b.listed !== 'boolean' || addressOf(b.address) !== p.address || b.chain !== p.chain) return { ...none, status: r.status, reason: 'not an answer about this address' }
      return {
        asked_at: none.asked_at, status: 200, listed: b.listed, issuer: short(b.issuer),
        definite: b.coverage_verdict === 'definite' && proof.stale !== true, reason,
        digest_of: short(proof.issuer), digest: short(proof.addresses_sha256),
      }
    } catch (e) { return { ...none, reason: `no answer: ${said(e)}` } }
  }
}

/**
 * Our answer against the script's own. A yes that must not be is judged first: nothing else in the answer excuses it.
 * @param {Pick} p @param {Expected} e @param {Answer | null} a @param {Record<string, List | Unread>} lists
 * @returns {Judged}
 */
export function judge (p, e, a, lists) {
  if (a?.listed === true && (e.state === 'not_listed' || e.state === 'no_contract' || (e.state === 'unknown' && a.issuer !== null && e.off.includes(a.issuer)))) return { outcome: 'disagrees', why: 'false_listed' }
  if (e.state === 'unknown') return { outcome: 'could_not_check', why: e.why }
  if (!a || a.listed === null) return { outcome: 'no_verdict', why: a?.reason ?? 'not asked' }
  if (!a.definite) return { outcome: 'no_verdict', why: 'our answer calls itself stale or not definite' }
  if (!a.listed && e.state !== 'not_listed') return { outcome: 'disagrees', why: 'missed_listing' }
  if (a.listed && a.issuer !== e.issuer) return { outcome: 'disagrees', why: 'wrong_issuer' }
  // The list we say we decided against: the issuer's that lists it, else the chain's first one.
  const name = e.issuer ?? CHAINS[p.chain].primary
  if (name === 'dinari') return { outcome: 'agrees', why: 'the verdict (Dinari publishes no list to hash)' }
  const l = lists[name]
  if (a.digest_of !== name || !a.digest) return { outcome: 'no_verdict', why: `our answer gives no digest of ${name}'s list` }
  if (!l || 'error' in l || l.sha256 !== a.digest) return { outcome: 'disagrees', why: 'wrong_digest' }
  return { outcome: 'agrees', why: 'the verdict and the list digest' }
}

// ---- the run

/** Look-alikes we publish ourselves, as addresses to ask about and nothing more. @param {Io} io @returns {Promise<Pick[]>} */
async function lookAlikes (io) {
  const body = json(await read(io, `${SITE}/denylist.json`))
  if (!Array.isArray(body.entries)) throw new Said('no entries in it')
  return body.entries.flatMap((/** @type {any} */ e) => {
    const address = addressOf(e?.address), chain = CHAIN_NAMES.find((c) => c === e?.chain)
    return address && chain ? [{ chain, address, group: 'look-alike' }] : []
  })
}

/** @param {Options} o @param {Record<string, List | Unread>} lists @param {Pick[]} copies @returns {Pick[]} */
export function sampleOf (o, lists, copies) {
  /** @type {Pick[]} */
  const out = []
  for (const chain of CHAIN_NAMES) {
    const c = CHAINS[chain]
    const add = (/** @type {string} */ group, /** @type {string[]} */ from, change = false) => {
      const label = `${o.seed}|${chain}|${group}`
      for (const a of draw(from, o.sample, label)) out.push({ chain, address: change ? oneCharacterOff(a, label) : a, group })
    }
    const on = (/** @type {string} */ name) => { const l = lists[name]; return l && 'addresses' in l ? l.addresses : [] }
    add(`listed by ${c.primary}`, on(c.primary))
    if (lists[c.second]) add(`listed by ${c.second}`, on(c.second))
    add('one character changed', on(c.primary), true)
    add('the other chain\'s token', on(CHAINS[otherOf(chain)].primary))
    add('ordinary token', c.ordinary)
    add('look-alike', copies.filter((x) => x.chain === chain).map((x) => x.address))
  }
  // Each address once, in an order that does not tell the listed ones from the others.
  /** @type {Map<string, Pick>} */
  const once = new Map()
  for (const p of [...out, ...o.own]) {
    const key = `${p.chain}:${p.address}`, had = once.get(key)
    if (!had) once.set(key, p)
    else if (p.own) had.own = true
  }
  return [...once.values()].map((p) => ({ p, k: sha256(`${o.seed}|order|${p.chain}:${p.address}`) })).sort((x, y) => (x.k < y.k ? -1 : 1)).map((x) => x.p)
}

/** For every planned group, and the user's own addresses: asked, compared, no verdict from us, not checked. @param {Row[]} rows */
export function tallyOf (rows) {
  const names = [...PLANNED.map((g) => `${g.chain}, ${g.group}`), ...CHAIN_NAMES.map((c) => `${c}, your own`)]
  return names.flatMap((name) => {
    const of = rows.filter((r) => `${r.chain}, ${r.group}` === name)
    const n = (/** @type {Outcome[]} */ ...o) => of.filter((r) => o.includes(r.outcome)).length
    return of.length || !name.endsWith('your own') ? [{ group: name, asked: of.length, compared: n('agrees', 'disagrees'), no_verdict: n('no_verdict'), could_not_check: n('could_not_check') }] : []
  })
}

/** Why this is not a full pass, in words; none for exit 0. @param {Row[]} rows @returns {string[]} */
export function missingOf (rows) {
  const agree = rows.filter((r) => r.outcome === 'agrees'), out = []
  for (const g of PLANNED) {
    // Its right answer has to be the one the group is there for: a look-alike the issuer lists tests no refusal.
    if (!agree.some((r) => r.chain === g.chain && r.group === g.group && r.expected.state === g.state)) out.push(`nothing compared for "${g.group}" on ${g.chain}`)
  }
  const own = rows.filter((r) => r.own && r.outcome !== 'agrees').length
  if (own) out.push(`${own} of your own addresses not compared`)
  if (agree.length < rows.length * ENOUGH) out.push(`less than ${ENOUGH * 100}% of the sample compared`)
  return out
}

/** @param {Row[]} rows */
export const exitOf = (rows) => (rows.some((r) => r.outcome === 'disagrees') ? EXIT.DISAGREE : missingOf(rows).length ? EXIT.NOT_ENOUGH : EXIT.AGREE)

/** @param {string} path */
function readFile (path) { try { return fs.readFileSync(path, 'utf8') } catch (e) { throw new Said(`--file could not be read: ${said(e)}`) } }

/** The options, or an error in words. @param {string[]} argv @returns {Options | { help: true } | { error: string }} */
export function optionsOf (argv) {
  /** @type {Options} */
  const o = { sample: 3, seed: '', own: [], nodes: { base: CHAINS.base.node, robinhood: CHAINS.robinhood.node }, json: null, userAgent: `check-us/${VERSION}` }
  const own = (/** @type {string} */ s) => {
    const [name, a, ...more] = s.trim().split(/[\s:,]+/), chain = CHAIN_NAMES.find((c) => c === name), address = addressOf(a)
    if (!chain || !address || more.length) throw new Said(`not CHAIN:0x.. with chain base or robinhood: ${JSON.stringify(s.slice(0, 80))}`)
    o.own.push({ chain, address, group: 'your own', own: true })
  }
  try {
    for (const arg of argv) {
      const [, key, value] = /^--([a-z-]+)(?:=(.*))?$/s.exec(arg) ?? []
      if (key === 'help' && value === undefined) return { help: true }
      if (!key || !value) throw new Said(arg.startsWith('--') ? `unknown option, or one with no value: ${arg.split('=')[0].slice(0, 80)}` : 'an argument that is not an option; write --name=value') // never the value: it may be a key
      if (key === 'sample') { if (!/^[1-9]\d?$/.test(value) || Number(value) > 50) throw new Said('--sample is a whole number from 1 to 50'); o.sample = Number(value) }
      else if (key === 'seed') o.seed = value
      else if (key === 'address') own(value)
      else if (key === 'file') readFile(value).split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean).forEach(own)
      else if (key === 'base-rpc' || key === 'robinhood-rpc') {
        const u = URL.canParse(value) ? new URL(value) : null
        if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password) throw new Said(`--${key} is an http or https URL with no user:password@ in it`)
        o.nodes[key === 'base-rpc' ? 'base' : 'robinhood'] = value
      } else if (key === 'json') o.json = value
      else if (key === 'user-agent') { if (!/^[\x20-\x7e]+$/.test(value)) throw new Said('--user-agent is plain ASCII text'); o.userAgent = value }
      else throw new Said(`unknown option --${key}`)
    }
  } catch (e) { return { error: said(e) } }
  o.seed ||= randomBytes(8).toString('hex')
  return o
}

const inWords = (/** @type {Expected} */ e) => `${e.state.replace('_', ' ')} (${e.why})`
const oursInWords = (/** @type {Answer | null} */ a) => (!a ? 'not asked' : a.listed === null ? `no verdict ${JSON.stringify({ status: a.status, reason: a.reason })}` : JSON.stringify({ listed: a.listed, issuer: a.issuer, digest_of: a.digest_of, digest: a.digest }).slice(0, 300))

/**
 * The whole run. Returns the exit code.
 * @param {string[]} argv
 * @param {{ fetch?: Fetch, wait?: (ms: number) => Promise<unknown>, print?: (line: string) => void }} [deps]  for the tests
 */
export async function main (argv, deps = {}) {
  const wait = deps.wait ?? sleep, print = deps.print ?? console.log
  // Everything printed goes through here, a line at a time.
  const say = (/** @type {string} */ line) => print(clean(line))
  const o = optionsOf(argv)
  if ('help' in o) { HELP.trimEnd().split('\n').forEach(say); return EXIT.AGREE }
  if ('error' in o) { say(`${o.error}. See --help.`); return EXIT.USAGE }
  // Before the run, not after it: a record that cannot be written is bad usage.
  if (o.json) try { fs.closeSync(fs.openSync(o.json, 'a')); if (fs.statSync(o.json).isDirectory()) throw new Said('it is a folder') } catch (e) { say(`--json: the file cannot be written: ${said(e)}. See --help.`); return EXIT.USAGE }
  const base = deps.fetch ?? fetch
  /** @type {Io} */
  const io = { wait, fetch: (url, init = {}) => base(url, { ...init, headers: { ...init.headers, 'user-agent': o.userAgent } }) }
  const nodes = nodesOf(io, o.nodes)
  const started_at = now()
  say(`check-us ${VERSION}, seed ${o.seed}`)

  // 1 and 2. The issuers' lists, then the sample.
  const lists = await readLists(io)
  const listLines = (/** @type {Record<string, List | Unread>} */ ls) => { for (const l of Object.values(ls)) say('error' in l ? `  ${l.issuer}: NOT READ (${l.error})` : `  ${l.issuer}: ${l.addresses.length} addresses, sha256 ${l.sha256}`) }
  say('The issuers\' own lists, read by this script:')
  listLines(lists)
  /** @type {Pick[]} */
  let copies = []
  try { copies = await lookAlikes(io) } catch (e) { say(`  no look-alikes drawn: /denylist.json was not read (${said(e)})`) }
  const picks = sampleOf(o, lists, copies)

  // 3. Every right answer, before the first question to us.
  /** @type {Expected[]} */
  const expected = []
  for (const p of picks) expected.push(await expectedOf(nodes, p, lists))

  // 4. Our answers, one at a time.
  say(`Asking ${SITE} about ${picks.length} addresses, one every ${PACE_MS / 1000} s.`)
  const asking = { ...io, wait: async (/** @type {number} */ ms) => { say(`  rate limited: waiting ${Math.round(ms / 1000)} s, as the answer says`); await wait(ms) } }
  let limited = false
  /** @type {Row[]} */
  const rows = []
  for (const [i, p] of picks.entries()) {
    /** @type {Answer | null} */
    let answer = null
    if (!limited) {
      await wait(PACE_MS)
      answer = await askUs(asking, p)
      if (answer.status === 402 || answer.status === 429) { limited = true; say('  still rate limited: no more questions in this run') }
    }
    rows.push({ ...p, ...judge(p, expected[i], answer, lists), expected: expected[i], answer })
  }

  // 5. Something differs: did a list change during the run? The sources are read again and the SAME answer is judged by
  // them. We are not asked again, so nothing we say later can clear what we said.
  const differ = rows.filter((r) => r.outcome === 'disagrees')
  /** @type {Record<string, List | Unread> | null} */
  let again = null
  if (differ.length) {
    say(`${differ.length} differ. Reading the issuers and the chain again, in case a list changed during the run:`)
    again = await readLists(io)
    listLines(again)
    for (const r of differ) {
      const e = await expectedOf(nodes, r, again), j = judge(r, e, r.answer, again)
      if (j.outcome !== 'agrees') continue
      r.first = { outcome: r.outcome, why: r.why, expected: r.expected }
      Object.assign(r, j, { expected: e })
    }
  }

  // 6. The result.
  for (const r of rows) {
    if (r.outcome === 'agrees' && !r.first) continue
    say(`${r.outcome === 'disagrees' ? 'DISAGREES' : r.outcome.replace(/_/g, ' ')}: ${r.chain} ${r.address} (${r.group}): ${r.first ? `${r.first.why} at first; the source has changed since, and our answer is right by it` : r.why}`)
    if (r.outcome !== 'disagrees' && !r.first) continue
    say(`  at ${r.answer?.asked_at}`)
    if (r.first) say(`    this script, first: ${inWords(r.first.expected)}`)
    say(`    this script: ${inWords(r.expected)}`)
    say(`    our answer:  ${oursInWords(r.answer)}`)
    if (r.outcome === 'disagrees') {
      say(`    Ask the same address again in half an hour: node scripts/check-us.mjs --address=${r.chain}:${r.address}`)
      say('    Still wrong: our mistake, please report it. If it then agrees, that does not prove this answer was only timing.')
    }
  }
  const code = exitOf(rows), missing = missingOf(rows), tally = tallyOf(rows)
  const verdict = [
    'Everything compared agrees.',
    'At least one disagreement. Please send the lines above, or the --json record, to hello@proofofstock.com.',
    'Not a full pass: nothing compared disagrees, but not enough was compared.',
  ][code]
  if (o.json) {
    const brief = (/** @type {Record<string, List | Unread>} */ ls) => Object.values(ls).map((l) => ('error' in l ? l : { ...l, addresses: l.addresses.length }))
    // Only a node's host: its full URL may hold your key.
    const hosts = Object.fromEntries(CHAIN_NAMES.map((c) => [c, new URL(o.nodes[c]).host]))
    const record = JSON.stringify({ script: 'check-us', version: VERSION, site: SITE, seed: o.seed, sample: o.sample, started_at, finished_at: now(), exit: code, missing, groups: tally, nodes: hosts, lists: brief(lists), ...(again ? { lists_again: brief(again) } : {}), rows }, null, 2)
    // Plain ASCII: the file is safe to print too.
    try { fs.writeFileSync(o.json, record.replace(/[^\x20-\x7e\n]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')) + '\n') } catch (e) { say(`The --json record could not be written: ${said(e)}`) }
  }
  if (missing.length) say(`Missing: ${missing.join('; ')}.`)
  const n = (/** @type {'asked' | 'compared' | 'no_verdict' | 'could_not_check'} */ k) => tally.reduce((sum, g) => sum + g[k], 0)
  say(`${verdict} Asked ${n('asked')}, compared ${n('compared')}, no verdict from us ${n('no_verdict')}, could not check ${n('could_not_check')}. By group, in that order: ${tally.map((g) => `${g.group} ${g.asked}/${g.compared}/${g.no_verdict}/${g.could_not_check}`).join('; ')}.`)
  return code
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  // A crash must not read as exit 1, a disagreement.
  try { process.exitCode = await main(process.argv.slice(2)) } catch (e) { console.error(`check-us failed: ${said(e)}`); process.exitCode = EXIT.NOT_ENOUGH }
}
