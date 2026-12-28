// @ts-check
// scripts/stocks/verify-only-alerts.test.mjs: what the owner is told about the chains served for verify alone, from the
// service itself to the message: the site's refresh every five minutes, a pass of stp-health every fifteen, the file
// between them and the alert's own throttle. Synthetic fixtures only, no network.
//
// Run: node scripts/stocks/verify-only-alerts.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../lib/test-tmp.mjs'
import { stopAtExpect } from '../lib/stop-at-expect.mjs'
import { keyOf } from '../lib/test-mint.mjs'

process.env.STP_CHAIN_SOLANA = '1' // read once, when the chain table is loaded: before any import of it
process.env.STP_CHAIN_BSC = '1'
const { createVerifyOnly, VERIFY_ONLY_CONFIG } = await import('../../apps/stocks-verify-only.mjs')
const { HEALTH_FILE_NAME, healthFile, readHealth, CLEAR_MS } = await import('../../apps/verify-only-health.mjs')
const { readVerifyOnlyChecks, verifyOnlyChecks, verifyOnlyHealthFile, SILENT_MS } = await import('./verify-only-alerts.mjs')
const { alert } = await import('../lib/alert.mjs')
const { levelOf } = await import('../lib/severity.mjs')
const { digestKind } = await import('./alert-digest.mjs')

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 900) : '')
  console.log(line); stopAtExpect(line)
}
const tmp = tempDir('verify-only-alerts-')
const MIN = 60e3, H = 60 * MIN, MINTER = keyOf(7)
const FACTS = { paused: false, default_account_state: 'initialized', transfer_hook: null, permanent_delegate: null, multiplier: 1, next_multiplier: 1, next_at: 0 }

/**
 * A server with one chain on, and the owner's telephone. Everything the world does is in `w`, to be changed as time goes.
 * @param {'bsc' | 'solana'} chain
 * @param {number} [size]
 * @param {{ ondo?: number, both?: boolean }} [o]  how many tokens Ondo lists; both chains on, `chain` the one asked
 */
function server (chain, size = 8, { ondo = 1, both = false } = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, 'co-')), state = path.join(dir, 'alerts', 'state.json')
  const on = both ? ['bsc', 'solana'] : [chain]
  const address = (/** @type {number} */ k, /** @type {string} */ c = chain) => (c === 'solana' ? keyOf(60 + k) : '0x' + (0x1000 + k).toString(16).padStart(40, '0'))
  const ondoAt = (/** @type {number} */ j) => '0x' + (0x9000 + j).toString(16).padStart(40, '0')
  let t = Date.parse('2026-12-01T12:00:00Z'), slot = 1000, turn = 0
  /** @type {string[]} */
  const told = []
  const w = {
    /** The one chain whose xStocks list is down, while listUp. */
    downOn: '',
    listUp: true, ondoUp: true, listed: size, walletsUp: true, siteUp: true,
    /** What a node says of the token k (1000 and on: Ondo's); null for a node that does not answer. @type {(node: number, k: number) => { symbol?: string, paused?: boolean } | null} */
    says: () => ({}),
  }
  const NODES = 3
  const readTokensOf = (/** @type {string} */ c) => async (/** @type {any} */ { addresses, start, without = [], onFacts = () => {} }) => {
    /** @type {Map<string, any>} */
    const all = new Map()
    const known = new Map([...Array.from({ length: size }, (_, k) => /** @type {[string, number]} */ ([address(k, c), k])), ...Array.from({ length: ondo }, (_, j) => /** @type {[string, number]} */ ([ondoAt(j), 1000 + j]))])
    for (let i = 0; i < NODES; i++) {
      const node = (start + i) % NODES
      if (without.includes(`n${node}`) || w.says(node, 0) === null) continue
      slot++
      for (const a of addresses) { const s = w.says(node, known.get(a) ?? 0); all.set(a, { exists: true, symbol: s?.symbol ?? 'Xx', by: `n${node}`, ...(c === 'solana' ? { mintAuthority: MINTER, slot, facts: { ...FACTS, paused: s?.paused ?? false } } : {}) }) }
      break
    }
    onFacts(all)
    return all
  }
  const row = (/** @type {string} */ a) => ({ address: a, symbol: 'Xx', trading_halted: null, trading_halted_basis: 'not_reported' })
  const make = () => /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({
    fetchImpl: fetch, now: () => t, dir, chains: on, random: () => (turn++ % NODES + 0.5) / 0x7fffffff,
    config: Object.fromEntries(on.map((c) => [c, { ...VERIFY_ONLY_CONFIG[c], readTokens: readTokensOf(c), ...(c === 'solana' ? { readWallets: async () => { if (!w.walletsUp) throw new Error('down'); return new Set([MINTER]) } } : {}) }])),
    readers: () => ({
      xstocks: async (/** @type {unknown} */ _f, /** @type {{ chain: string }} */ { chain: c }) => { if (!w.listUp || w.downOn === c) throw new Error('down'); return Array.from({ length: w.listed }, (_, k) => row(address(k, c))) },
      ondo: async () => { if (!w.ondoUp) throw new Error('down'); return Array.from({ length: ondo }, (_, j) => row(ondoAt(j))) },
    }),
  })))
  let vo = make(), ticks = 0
  const env = { STP_ALERT_STATE: state, STP_ALERT_TELEGRAM_TOKEN: 'none', STP_ALERT_TELEGRAM_CHAT: '1' }
  const fetchImpl = /** @type {any} */ (async (/** @type {unknown} */ _u, /** @type {any} */ o) => { told.push(JSON.parse(o.body).text); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })) })
  const pass = async () => { for (const c of readVerifyOnlyChecks({ now: t, siteUp: w.siteUp, file: healthFile(dir) })) await alert({ key: c.key, text: c.text, ok: !c.bad }, { env, fetchImpl, now: () => t, log: () => true, ...(c.everyMs ? { everyMs: c.everyMs } : {}) }) }
  return {
    w, dir, address,
    now: () => t,
    /** Time goes by: the site's refresh every five minutes, stp-health every fifteen. @param {number} ms @param {(at: number) => void} [each] */
    async go (ms, each = () => {}) {
      for (let at = 0; at < ms; at += 5 * MIN) { t += 5 * MIN; each(at); if (w.siteUp) await vo.refresh(); if (++ticks % 3 === 0) await pass() }
    },
    /** Only stp-health runs. @param {number} ms */
    async wait (ms) { for (let at = 0; at < ms; at += 15 * MIN) { t += 15 * MIN; await pass() } },
    restart () { vo = make() },
    ask: (k = 0) => /** @type {any} */ (vo.verifyOf(chain, address(k)).body),
    /** The messages since the last look, the reminders apart. */
    told () { const m = told.splice(0); return m.filter((x) => !/STILL/.test(x)) },
    /** The reminders alone, since the last look. */
    still () { const m = told.splice(0); return m.filter((x) => /STILL/.test(x)) },
  }
}
/** A server whose chain has been on since the waiting window ended, the messages of that taken. */
/** @param {'bsc' | 'solana'} chain @param {number} [size] @param {{ ondo?: number, both?: boolean }} [o] */
async function settled (chain, size, o) { const s = server(chain, size, o); await s.go(8 * H); const first = s.told(); return { ...s, first } }
const short = (/** @type {string[]} */ m) => m.map((x) => x.slice(0, 90)).join(' | ')

console.log('off')
{
  const dir = fs.mkdtempSync(path.join(tmp, 'off-')), file = path.join(dir, HEALTH_FILE_NAME)
  const off = createVerifyOnly({ fetchImpl: fetch, now: () => 1, chains: [], dir })
  check('no chain on: nothing is written, and no check is made', off === null && fs.readdirSync(dir).length === 0 && readVerifyOnlyChecks({ now: 1, siteUp: true, file }).length === 0)
  fs.writeFileSync(file, '{}')
  createVerifyOnly({ fetchImpl: fetch, now: () => 1, chains: [], dir })
  check('a file left by a chain that was on is removed at the next start', !fs.existsSync(file))
  check('the file is on the host, beside the lists of these chains', verifyOnlyHealthFile({}) === `/var/lib/stp-co-issuers/${HEALTH_FILE_NAME}`)
}

console.log('nothing to tell')
{
  for (const chain of /** @type {const} */ (['bsc', 'solana'])) {
    const s = await settled(chain)
    const issuers = chain === 'bsc' ? ['xStocks', 'Ondo'] : ['xStocks']
    check(`the first hours (${chain}): one word on each issuer's waiting window, and one when it is over`, s.first.length === 2 * issuers.length && issuers.every((who) => s.first.filter((x) => new RegExp(`ALERT .* listed ${who} tokens are in the waiting window of a new listing, the last until 2026-12-01 18:0`).test(x)).length === 1 && s.first.filter((x) => new RegExp(`RESOLVED .*waiting window of most new ${who} listings is over`).test(x)).length === 1), short(s.first))
    // A slow night: every node silent for two hours, then one of three at a time, and the list missed twice in a row.
    s.w.says = () => null
    await s.go(2 * H)
    s.w.says = (node) => (node === 0 ? {} : null)
    await s.go(6 * H)
    s.w.says = () => ({})
    s.w.listUp = s.w.ondoUp = s.w.walletsUp = false
    await s.go(40 * MIN)
    s.w.listUp = s.w.ondoUp = s.w.walletsUp = true
    await s.go(3 * H)
    const night = s.told()
    check(`a slow night of free nodes and a list missed twice (${chain}): nothing`, night.length === 0, short(night))
    // A change that the nodes take in one after the other.
    let at = 0
    s.w.says = (node) => (s.now() >= at + node * 10 * MIN ? { symbol: 'Xx', paused: true } : {})
    at = s.now()
    await s.go(4 * H)
    s.restart()
    await s.go(4 * H)
    const calm = s.told()
    check(`a change on its way through the nodes, and a restart (${chain}): nothing`, calm.length === 0, short(calm))
  }
}

console.log('a list')
{
  const s = await settled('bsc')
  s.w.listUp = false
  await s.go(90 * MIN)
  const m = s.told()
  check('the chain\'s own list not read for over an hour: one message', m.length === 1 && /^🔴 .*ALERT BNB Chain: the xStocks list has not been read since 2026-/.test(m[0]) && s.ask().reason === 'registry_unavailable', short(m))
  check('...that says what a person sees, and what to do', /no address on this chain gets a verdict: \/verify is a 503/.test(m[0] || '') && /Open the issuer's list from the host/.test(m[0] || ''), m[0])
  await s.go(5 * H)
  check('...and no second one while it lasts', s.told().length === 0)
  s.w.listUp = true
  await s.go(2 * H)
  const over = s.told()
  check('...then one line when it is read again', over.length === 1 && /^🟢 .*RESOLVED BNB Chain: the xStocks list is read again\.$/.test(over[0]), short(over))
  s.w.ondoUp = false
  await s.go(90 * MIN)
  const o = s.told()
  check('the second issuer\'s list: its own message, with what that means', o.length === 1 && /a genuine Ondo token there is not said to be listed/.test(o[0]) && s.ask().listed === true, short(o))

  const n = server('bsc')
  n.w.listUp = false
  await n.go(20 * MIN)
  const early = n.told()
  await n.go(40 * MIN)
  const late = n.told()
  check('a list never read since the start: told after the grace, not before', early.length === 0 && late.some((x) => /xStocks list has not been read since the site started/.test(x)), short([...early, ...late]))
}
{
  const s = await settled('solana', 20)
  s.w.listed = 6
  await s.go(50 * MIN)
  const m = s.told(), before = s.ask().listed
  check('a list that lost more than half: told while the answers still stand', before === true && m.length === 1 && /^🔴 .*Solana: the xStocks list now names 6 tokens where 20 were held, less than half, and is refused/.test(m[0]), short(m))
  check('...with what will be seen, and the restart', /gets a verdict \(503\), and it stays so until a restart/.test(m[0] || '') && /restart stp-web once that hour is over/.test(m[0] || ''), m[0])
  await s.go(5 * H)
  const more = s.told()
  check('...and not again as a list that is not read', more.length === 0 && s.ask().reason === 'registry_unavailable', short(more))
  s.w.listed = 20
  await s.go(2 * H)
  const over = s.told()
  check('...then one line when a whole list is back', over.length === 1 && /RESOLVED Solana: the xStocks list is taken again/.test(over[0]), short(over))

  // More gone than one read may drop at all: after the restart the list waits an hour more.
  const g = await settled('solana', 60)
  g.w.listed = 20
  await g.go(2 * H)
  g.told(); g.restart()
  await g.go(50 * MIN)
  const wait = g.told()
  check('...after the restart it is told as read and refused, and not yet as taken', wait.length === 1 && /is read and refused: it names 20 tokens, and too many of those known before are gone\. No list has been taken since the site started\..*the same list, read again an hour later, is taken/.test(wait[0]) && g.ask().reason === 'registry_unavailable', short(wait))
  await g.go(90 * MIN)
  const taken = g.told()
  check('...then both are closed, and the tokens left are listed', taken.length === 2 && taken.every((x) => /RESOLVED/.test(x)) && g.ask().listed === true, short(taken))
}

{
  // More gone than one read may drop, and less than half: read each time, and never the same twice.
  const s = await settled('solana', 60)
  await s.go(2 * H, (at) => { s.w.listed = 36 + Math.floor(at / (15 * MIN)) % 3 })
  const m = s.told()
  check('a list refused for a smaller drop: told as read and refused, never as not read', m.length === 1 && /the xStocks list is read and refused: it names 3\d tokens, and too many of the 60 held are gone\. No list has been taken since 2026-/.test(m[0]) && !/has not been read/.test(m[0]) && /there is nothing to do: the same list, read again an hour later, is taken/.test(m[0]), m.join(' | '))
  s.w.listUp = false
  await s.go(H)
  check('...one alert, whatever the next read says', s.told().length === 0)
}
{
  const s = await settled('bsc', 8, { both: true })
  s.w.listUp = false
  await s.go(5 * H)
  const m = s.told()
  check('one list that two chains stopped reading: a message for each', m.length === 2 && [['BNB Chain', 'bsc'], ['Solana', 'solana']].every(([n, c]) => m.filter((x) => new RegExp(`ALERT ${n}: the xStocks list has not been read since 2026-.*no address on this chain gets a verdict.*\\(\\[co-issuer\\] ${c}:xstocks\\)`).test(x)).length === 1), m.join(' | '))
  s.w.listUp = true
  await s.go(2 * H)
  const over = s.told()
  check('...and a line for each when it is read again', over.length === 2 && ['BNB Chain', 'Solana'].every((n) => over.some((x) => x.includes(`RESOLVED ${n}: the xStocks list is read again`))), short(over))

  // One chain's list is told; the site stops for two hours and starts with the lists of both chains down.
  s.w.downOn = 'bsc'
  await s.go(2 * H)
  const first = s.told()
  s.w.siteUp = false
  await s.wait(2 * H)
  s.w.listUp = false; s.w.siteUp = true; s.restart()
  await s.go(30 * MIN)
  const second = s.told().filter((x) => /ALERT/.test(x))
  check('a list down on one chain and told, then a restart with both down: the second chain is told after the grace of a start', first.length === 1 && /ALERT BNB Chain: the xStocks list/.test(first[0]) && second.length === 1 && /ALERT Solana: the xStocks list has not been read since the site started/.test(second[0]), short([...first, ...second]))
  s.w.downOn = ''; s.w.listUp = true
  await s.go(2 * H)
  const both = s.told()
  check('...and each has its own end', both.length === 2 && both.every((x) => /RESOLVED (BNB Chain|Solana): the xStocks list is read again/.test(x)), short(both))
}
{
  // The same with the two issuers of one chain.
  const s = await settled('bsc')
  s.w.listUp = false
  await s.go(2 * H)
  const first = s.told()
  s.w.siteUp = false
  await s.wait(2 * H)
  s.w.ondoUp = false; s.w.siteUp = true; s.restart()
  await s.go(30 * MIN)
  const second = s.told().filter((x) => /ALERT/.test(x))
  check('one issuer\'s list down and told, then a restart with both down: the second issuer is told after the grace of a start', first.length === 1 && /the xStocks list/.test(first[0]) && second.length === 1 && /ALERT BNB Chain: the Ondo list has not been read since the site started/.test(second[0]), short([...first, ...second]))
}

console.log('the listings')
{
  const s = await settled('bsc', 40, { ondo: 60 })
  s.w.says = (_node, k) => (k < 1000 ? { symbol: 'Zz' } : {})
  await s.go(15 * H)
  const m = s.told()
  check('every token of one issuer held beside a longer good list: told, of that issuer alone', m.length === 1 && /BNB Chain: 40 of 40 listed xStocks tokens are held\./.test(m[0]) && !/Ondo/.test(m[0]), m.join(' | '))
}
{
  // The switch turned on over nodes that do not answer.
  const s = server('bsc')
  s.w.says = () => null
  await s.go(5 * H)
  const m = s.told()
  check('switched on with no node answering: said to be a 503, never that the answers hold', ['8 of 8 listed xStocks', '1 of 1 listed Ondo'].every((x) => m.some((y) => y.includes(`the contracts of ${x} tokens have not been read lately. Meanwhile every one of their addresses is a 503 with no verdict`))) && !m.some((x) => /answers still hold|say "listed"/.test(x)) && s.ask().reason !== undefined, m.join(' | '))
  await s.go(3 * H)
  const held = s.told().filter((x) => /are held/.test(x))
  check('...and after the window one message of the hold for each issuer', held.length === 2 && ['8 of 8 listed xStocks tokens are held', '1 of 1 listed Ondo tokens are held'].every((x) => held.some((y) => y.includes(x))), held.join(' | '))
}
{
  // One issuer held and told; then a restart, and no node answers: both are held from the same minute, for one reason.
  const s = await settled('bsc')
  s.w.says = (_node, k) => (k < 1000 ? { symbol: 'Zz' } : {})
  await s.go(15 * H) // BNB Chain's contracts are read again after half a day
  const first = s.told()
  s.w.says = () => null
  s.restart()
  await s.go(50 * MIN)
  const early = s.told()
  await s.go(30 * MIN)
  const second = s.told()
  check('one issuer held and told, then a restart with no node answering: the second issuer is told at its own limit', first.length === 1 && /xStocks tokens are held/.test(first[0]) && early.length === 0 && second.length === 1 && /ALERT BNB Chain: 1 of 1 listed Ondo tokens are held\..*no free node has given their contracts lately/.test(second[0]), short([...first, ...early, ...second]))
  s.w.says = (_node, k) => (k < 1000 ? { symbol: 'Zz' } : {})
  await s.go(2 * H)
  const over = s.told()
  check('...and has its own end while the first is still held', over.length === 1 && /RESOLVED BNB Chain: most listed Ondo tokens have a verdict again/.test(over[0]), short(over))
}
{
  const s = await settled('solana')
  s.w.walletsUp = false
  await s.go(12 * H)
  s.told()
  s.w.listUp = false
  await s.go(2 * H)
  const w = s.told().find((x) => /own wallets have not been read/.test(x)) || ''
  check('the wallets and the list both unread: said that nothing gets a verdict, never that the answers hold', /Meanwhile no address on this chain gets a verdict/.test(w) && !/answers still hold/.test(w) && s.ask().reason === 'registry_unavailable', w)
}
{
  const s = await settled('solana')
  s.w.says = () => ({ symbol: 'Zz' })
  await s.go(55 * MIN)
  const early = s.told()
  await s.go(H)
  const m = s.told()
  check('most listings held: told after an hour, not before', early.length === 0 && m.length === 1 && /^🔴 .*Solana: 8 of 8 listed xStocks tokens are held\. Meanwhile each of them is a 503/.test(m[0]) && s.ask().reason === 'chain_mismatch', short([...early, ...m]))
  check('...with the reason and what to do', /do not carry the symbols of the issuer's list\. Compare one token by hand/.test(m[0] || ''), m[0])
  s.w.says = () => ({})
  await s.go(2 * H)
  const over = s.told()
  check('...and one line when they have a verdict again', over.length === 1 && /RESOLVED Solana: most listed xStocks tokens have a verdict again/.test(over[0]), short(over))
  s.w.says = (_node, k) => (k < 4 ? { symbol: 'Zz' } : {})
  await s.go(6 * H)
  const half = s.told()
  check('half of them held is not most: nothing', half.length === 0, short(half))
}
{
  const s = await settled('solana')
  s.w.says = () => null
  await s.go(2 * H + 30 * MIN)
  const early = s.told()
  await s.go(2 * H)
  const m = s.told()
  check('Solana\'s mints unread: told an hour after the facts went null', early.length === 0 && m.length === 1 && /^🟡 .*Solana: the contracts of 8 of 8 listed xStocks tokens have not been read lately.*every field of chain_facts null/.test(m[0]) && s.ask().listed === true && s.ask().chain_facts.paused === null, short([...early, ...m]))
  await s.go(24 * H)
  const held = s.told()
  check('...and held a day later: one message more, of the hold', held.length === 1 && /listed xStocks tokens are held.*no free node has given their contracts lately/.test(held[0]) && s.ask().reason === 'chain_unread', short(held))
  s.w.says = () => ({})
  await s.go(2 * H)
  const over = s.told()
  check('...each closed by one line', over.length === 2 && over.every((x) => /RESOLVED/.test(x)), short(over))

  // After a restart with silent nodes nothing was read: most are held and unread at once.
  const r = await settled('solana')
  r.w.says = () => null
  r.restart()
  await r.go(2 * H)
  const one = r.told()
  check('held and unread at once is one message, of the hold', one.length === 1 && /listed xStocks tokens are held.*no free node has given their contracts lately/.test(one[0]), short(one))

  // The same with the wallets page: never read since the start, so every listing is held for it.
  const p = await settled('solana')
  p.w.walletsUp = false
  p.restart()
  await p.go(2 * H)
  const page = p.told()
  check('the wallets unread and every listing held for it is one message, of the hold', page.length === 1 && /listed xStocks tokens are held.*wallets page has not been read for a day/.test(page[0]), short(page))

  const b = await settled('bsc')
  b.w.says = () => null
  await b.go(10 * H)
  const calm = b.told()
  await b.go(4 * H)
  const o = b.told()
  check('BNB Chain\'s contracts unread: told before the day is over, while the answers hold', calm.length === 0 && o.length === 2 && ['xStocks', 'Ondo'].every((who) => o.some((x) => new RegExp(`BNB Chain: the contracts of \\d+ of \\d+ listed ${who} tokens have not been read lately\\. Meanwhile the answers still hold`).test(x))) && b.ask().listed === true, short([...calm, ...o]))
}
{
  const s = await settled('solana')
  s.w.walletsUp = false
  await s.go(12 * H)
  const early = s.told()
  await s.go(3 * H)
  const m = s.told()
  check('the issuer\'s wallets unread: told half a day before every listing is held', early.length === 0 && m.length === 1 && /Solana: the issuer's own wallets have not been read since 2026-.*Meanwhile the answers still hold/.test(m[0]) && s.ask().listed === true, short([...early, ...m]))
  await s.go(12 * H)
  const held = s.told()
  check('...then the hold, with its reason', held.length === 1 && /listed xStocks tokens are held.*wallets page has not been read for a day/.test(held[0]) && s.ask().reason === 'issuer_wallets_unread', short(held))
}

console.log('nodes that do not agree')
{
  for (const chain of /** @type {const} */ (['solana', 'bsc'])) {
    // One node silent, one late, one with the news of a single token.
    const s = await settled(chain)
    s.w.says = (node, k) => (node === 2 ? null : node === 1 && k === 3 ? { symbol: 'Zz' } : {})
    await s.go(2 * H)
    const early = s.told()
    await s.go(28 * H)
    const m = s.told()
    check(`no two nodes alike for hours (${chain}): one message, with the token`, early.length === 0 && m.length === 1 && /^🟡 .*for hours no two nodes have said the same of 1 listed token\(s\) \(Xx\)/.test(m[0]) && s.ask(3).listed === true, short([...early, ...m]))
    if (chain === 'bsc') {
      await s.go(49 * H)
      check('a disagreement that lasts is said again once a day', s.still().length === 2)
    }
    s.w.says = () => ({})
    // On Solana well within the day after which a disagreement not heard again is forgotten: the node came back.
    await s.go(chain === 'solana' ? 12 * H : 48 * H)
    const over = s.told()
    check(`...and one line when they agree (${chain})`, over.length === 1 && /RESOLVED .*no disagreement between the nodes is open/.test(over[0]), short(over))
  }
  const f = await settled('solana')
  f.w.says = (node, k) => (node === 2 ? null : node === 1 && k === 3 ? { symbol: 'Zz' } : {})
  await f.go(12 * H)
  const open = f.told()
  f.w.says = () => null
  await f.go(23 * H)
  const day = f.told().filter((x) => /disagree/.test(x))
  await f.go(3 * H)
  const gone = f.told().filter((x) => /disagree/.test(x))
  check('a disagreement not heard again for a day is forgotten, and not said to be an agreement', open.length === 1 && day.length === 0 && gone.length === 1 && /RESOLVED Solana: no disagreement between the nodes is open any more/.test(gone[0]), short([...open, ...day, ...gone]))
  const s = await settled('solana')
  s.w.says = (node) => (node === 1 ? { symbol: 'Zz' } : {})
  await s.go(30 * H)
  const lone = s.told()
  check('one wrong node against two that agree: nothing', lone.length === 0, short(lone))
}

console.log('the worst hour')
{
  // Three pairs of a chain and an issuer: xStocks and Ondo on BNB Chain, xStocks on Solana.
  const alerts = (/** @type {string[]} */ m) => m.filter((x) => /ALERT/.test(x))
  const out = await settled('bsc', 8, { both: true })
  out.w.listUp = out.w.ondoUp = out.w.walletsUp = false; out.w.says = () => null
  await out.go(3 * H)
  const plain = alerts(out.told())
  check('the host cut off from everything: a message for each list, three', plain.length === 3 && plain.every((x) => /list has not been read since/.test(x)), short(plain))
  const re = await settled('bsc', 8, { both: true })
  re.w.listUp = re.w.ondoUp = re.w.walletsUp = false; re.w.says = () => null
  re.restart()
  await re.go(3 * H)
  const again = alerts(re.told())
  check('...and restarted as well: the wallets too, four', again.length === 4 && again.filter((x) => /own wallets/.test(x)).length === 1, short(again))
  const on = server('bsc', 8, { both: true })
  on.w.walletsUp = false; on.w.says = () => null
  await on.go(2 * H)
  const start = alerts(on.told())
  check('both chains switched on with no node and no wallets page: the window and the readings of each, and the wallets, seven', start.length === 7, short(start))
  // Everything that can be bad at once, whatever the causes. A listing is either held or waiting, so most of them are one.
  const now = 1e12, s = (/** @type {Record<string, unknown>} */ detail = {}) => ({ bad_since: 1, good_since: null, detail }), of = (/** @type {string} */ i) => ({ [`list:${i}`]: s(), [`shrunk:${i}`]: s(), [`waiting:${i}`]: s(), [`old:${i}`]: s() })
  const all = verifyOnlyChecks({ read: { health: { at: now, started_at: 1, chains: { bsc: { ...of('xstocks'), ...of('ondo'), split: s() }, solana: { ...of('xstocks'), wallets: s({ issuer: 'xstocks' }), split: s() } } } }, now, siteUp: true }).filter((c) => c.bad)
  check('everything bad at once: twelve, each under a key of its own', all.length === 12 && new Set(all.map((c) => c.key)).size === 12, all.map((c) => c.key).join())
}

console.log('no flapping')
{
  const { createStandings, writeHealth } = await import('../../apps/verify-only-health.mjs')
  // Bad for ten minutes of every thirty, so that a pass of stp-health meets it bad and the next one good, over and over.
  let t = Math.ceil(Date.parse('2026-12-01T12:00:00Z') / (30 * MIN)) * 30 * MIN
  const file = path.join(fs.mkdtempSync(path.join(tmp, 'flap-')), HEALTH_FILE_NAME), st1 = createStandings(() => t)
  /** @type {string[]} */
  const told = []
  const env = { STP_ALERT_STATE: path.join(path.dirname(file), 'state.json'), STP_ALERT_TELEGRAM_TOKEN: 'none', STP_ALERT_TELEGRAM_CHAT: '1' }
  const fetchImpl = /** @type {any} */ (async (/** @type {unknown} */ _u, /** @type {any} */ o) => { told.push(JSON.parse(o.body).text); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })) })
  const go = async (/** @type {number} */ ms, /** @type {() => boolean} */ bad) => {
    for (let at = 0; at < ms; at += 5 * MIN) {
      t += 5 * MIN
      st1.note('solana', { 'held:xstocks': { bad: bad(), detail: { held: 5, listed: 8, reason: 'chain_unread' } } }); writeHealth(file, st1.health())
      if (t % (15 * MIN) === 0) for (const c of readVerifyOnlyChecks({ now: t, siteUp: true, file })) await alert({ key: c.key, text: c.text, ok: !c.bad }, { env, fetchImpl, now: () => t, log: () => true })
    }
    return told.splice(0).filter((x) => !/STILL/.test(x))
  }
  const m = await go(12 * H, () => t % (30 * MIN) < 10 * MIN)
  check('a state that comes and goes is one alert, not one each time', m.length === 1 && /ALERT Solana: 5 of 8 listed xStocks tokens are held/.test(m[0]), short(m))
  const over = await go(2 * H, () => false)
  check('...and one line when it is really over', over.length === 1 && /RESOLVED/.test(over[0]), short(over))

  // The states themselves: a good look does not begin the time again, a bad one does not either.
  t = 1000
  const st = createStandings(() => t), look = (/** @type {boolean} */ bad) => { st.note('c', { x: { bad, detail: {} } }); return st.health().chains.c.x }
  look(true); t += CLEAR_MS - 1; look(false); t += CLEAR_MS - 1
  const kept = look(false), back = look(true); t += 5; look(false); t += CLEAR_MS; look(false)
  const anew = look(true)
  check('a state good for less than its time keeps the time it began; good for all of it, it begins anew', kept.bad_since === 1000 && back.bad_since === 1000 && anew.bad_since === t, JSON.stringify([kept, back, anew]))
}

console.log('a word that is old, or none')
{
  const s = await settled('solana')
  const file = healthFile(s.dir)
  s.w.siteUp = false
  await s.wait(3 * H)
  check('the site down: its own alert, and none of these', s.told().length === 0)
  s.w.siteUp = true
  await s.wait(15 * MIN)
  const m = s.told()
  check('the site up and its word old: these alerts are blind, said once', m.length === 1 && /has not said for \d+ min how BNB Chain and Solana stand, so nothing about them is watched/.test(m[0]), short(m))
  await s.go(H)
  const over = s.told()
  check('...and one line when it says so again', over.length === 1 && /RESOLVED/.test(over[0]), short(over))
  const text = fs.readFileSync(file, 'utf8')
  check('the file names no address and no node', !text.includes(s.address(0)) && !/https?:|n0/.test(text) && Buffer.byteLength(text) < 8192, text.slice(0, 200))
  fs.writeFileSync(file, '{"schema":1,"at":')
  const bad = readVerifyOnlyChecks({ now: s.now(), siteUp: true, file })
  fs.writeFileSync(file, JSON.stringify({ schema: 1, at: s.now(), started_at: 1, chains: { solana: { held: 7 } } }))
  const odd = readVerifyOnlyChecks({ now: s.now(), siteUp: true, file })
  check('a file that cannot be read, or of another shape, is told, never taken for good news', [bad, odd].every((c) => c.length === 1 && c[0].key === 'verify-only:silent' && c[0].bad), JSON.stringify([bad, odd]))
  const at = s.now(), health = { at, started_at: 1, chains: {} }
  check('...and a word exactly as old as its limit is not old yet', verifyOnlyChecks({ read: { health }, now: at + SILENT_MS, siteUp: true })[0].bad === false && verifyOnlyChecks({ read: { health }, now: at + SILENT_MS + 1, siteUp: true })[0].bad === true)
  const dated = (/** @type {number} */ ahead) => verifyOnlyChecks({ read: { health: { at: at + ahead, started_at: 1, chains: {} } }, now: at, siteUp: true })[0]
  check('a word dated ahead of the clock is bad, not fresh; a few minutes are let pass', dated(6 * MIN).bad === true && /dated 6 min ahead of this host's clock/.test(dated(6 * MIN).text) && dated(4 * MIN).bad === false, dated(6 * MIN).text)
  fs.writeFileSync(file, JSON.stringify({ schema: 1, at, started_at: 1, chains: {}, more: 'x'.repeat(256 * 1024) }))
  const big = readHealth(file)
  check('a file larger than ours can be is not read', 'why' in big && big.why === 'too large', JSON.stringify(big).slice(0, 80))
  const young = (/** @type {string | null} */ read_at) => verifyOnlyChecks({ read: { health: { at, started_at: at - 5 * MIN, chains: { bsc: { 'list:xstocks': { bad_since: at, good_since: null, detail: { primary: true, read_at } } } } } }, now: at, siteUp: true }).length
  check('the time after a start is for a list never read: one that was read and is too old is told at once', young(null) === 1 && young(new Date(at - 2 * H).toISOString()) === 2)
  const part = verifyOnlyChecks({ read: { health: { at, started_at: 1, chains: { solana: { 'held:xstocks': { bad_since: null, good_since: 1, detail: { held: 3, listed: 8 } }, 'waiting:xstocks': { bad_since: null, good_since: 1, detail: { waiting: 1, listed: 8 } }, 'old:xstocks': { bad_since: 1, good_since: null, detail: { old: 8, listed: 8 } } } } } }, now: at, siteUp: true }).find((c) => c.bad)
  check('some held and the others standing: both are said', /Meanwhile 4 of the 8 listed there are held, a 503 with no verdict; for the others the answers say "listed" with every field of chain_facts null/.test(part?.text ?? ''), part?.text)
  check('nothing was read of a file that is not there', 'none' in readHealth(path.join(s.dir, 'nothing.json')))
}

console.log('the word as it is written')
{
  const dir = fs.mkdtempSync(path.join(tmp, 'hang-')), rows = async () => [{ address: '0x' + '1'.padStart(40, '0'), symbol: 'Xx', trading_halted: null, trading_halted_basis: 'not_reported' }]
  let t = 1e12
  /** @type {string[]} */
  const said = []
  const make = (/** @type {string} */ d) => createVerifyOnly(/** @type {any} */ ({ fetchImpl: fetch, now: () => t, dir: d, chains: ['bsc'], log: (/** @type {string} */ x) => said.push(x), config: { bsc: { ...VERIFY_ONLY_CONFIG.bsc, readTokens: () => new Promise(() => {}) } }, readers: () => ({ xstocks: rows, ondo: rows }) }))
  const hung = make(dir)
  hung?.refresh()
  await new Promise((r) => setTimeout(r, 50))
  t += 5 * MIN
  hung?.refresh()
  const r = readHealth(healthFile(dir))
  check('a sweep that never ends does not stop the word: it is written at every call, before the reads', 'health' in r && r.health.at === t && r.health.chains.bsc['list:xstocks'].good_since !== null, JSON.stringify(r).slice(0, 300))
  const blocked = path.join(dir, 'a-file')
  fs.writeFileSync(blocked, '')
  let threw = false
  try { make(blocked)?.refresh() } catch (_) { threw = true }
  check('a word that cannot be written is said in the journal, with what that means, and stops nothing', !threw && said.some((x) => /could not be written.*only if an earlier word is there.*nothing watches these chains/.test(x)) && fs.statSync(blocked).size === 0, said.join(' | '))
  const { writeHealth } = await import('../../apps/verify-only-health.mjs')
  fs.mkdirSync(path.join(dir, 'taken'))
  const over = writeHealth(path.join(dir, 'taken'), { at: 1, started_at: 1, chains: {} })
  // The disk is full half-way through a write.
  const word = path.join(dir, 'word.json'), write = fs.writeFileSync
  writeHealth(word, { at: 1, started_at: 1, chains: {} })
  let half
  try {
    fs.writeFileSync = /** @type {any} */ ((/** @type {string} */ f, /** @type {string} */ d) => { write(f, d.slice(0, 9)); throw new Error('ENOSPC') })
    half = writeHealth(word, { at: 2, started_at: 1, chains: {} })
  } finally { fs.writeFileSync = write }
  const kept = readHealth(word)
  check('a write that fails half-way leaves the word before it whole', half === false && 'health' in kept && kept.health.at === 1, JSON.stringify(kept))
  check('...and leaves no half of a file behind', over === false && fs.readdirSync(dir).every((f) => !f.endsWith('.tmp')), fs.readdirSync(dir).join())
}

console.log('the wiring')
{
  const src = fs.readFileSync(new URL('./health-check.mjs', import.meta.url), 'utf8')
  check('stp-health adds these checks to its own, a site that is down included', /^ {2}checks\.push\(\.\.\.readVerifyOnlyChecks\(\{ siteUp: Boolean\(status\), now: Date\.now\(\) \}\)\)$/m.test(src))
}

console.log('every key')
{
  const states = ['list:xstocks', 'shrunk:xstocks', 'held:xstocks', 'waiting:xstocks', 'old:xstocks', 'wallets', 'split']
  const from = 1e12, now = from + 48 * H
  const each = states.map((name) => verifyOnlyChecks({ read: { health: { at: now, started_at: from, chains: { bsc: { [name]: { bad_since: from, good_since: null, detail: {} } } } } }, now, siteUp: true })[1])
  check('each state has a message, a level, and is told at once', each.every((c) => c && c.bad && levelOf(c.key) !== null && digestKind(c.key) === null && c.text.startsWith('BNB Chain: ') && c.text.length < 900), JSON.stringify(each.map((c) => c?.key)))
  check('...the same key when it is over', states.every((name, i) => { const c = verifyOnlyChecks({ read: { health: { at: now, started_at: from, chains: { bsc: { [name]: { bad_since: null, good_since: from, detail: {} } } } } }, now, siteUp: true })[1]; return c.key === each[i].key && c.bad === false }))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
