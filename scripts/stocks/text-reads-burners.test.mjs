// @ts-check
// scripts/stocks/text-reads-burners.test.mjs: tokens whose symbol(), name() or decimals() burns all its gas do not void what
// the others said (28.12), in whole runs of the readers of text-read-all.mjs: the symbol sweep, the evidence of new cases and
// the look-alikes' decimals. What was not read is said, asked again, and never written as "it has none". The real readers, a
// small EVM behind a made-up node (test-fake-evm.mjs), no network.
//
// Run: node scripts/stocks/text-reads-burners.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readAll, readAllTexts, READ_REQUESTS, READ_ALONE, READ_MS } from './text-read-all.mjs'
import { runSweep, readSweep, sweptForList } from './symbol-sweep.mjs'
import { caseTexts } from './impostor-list.mjs'
import { fillDecimals, readDecimalsFile, RETRY_AFTER_MS } from './impostor-decimals.mjs'
import { recordCases, pendingCaseAddresses } from '../../evm/core/stocks/history.mjs'
import { validateV2 } from '../../schemas/v2/validate.mjs'
import { decodeText } from './text-evidence.mjs'
import { evmNode, says, burns, reverts } from './test-fake-evm.mjs'

/** @typedef {import('./test-fake-evm.mjs').Token} Token */
let pass = 0, fail = 0
/** @param {string} label @param {unknown} ok @param {unknown} [detail] */
const check = (label, ok, detail) => { if (ok) pass++; else { fail++; console.log(`  FAIL ${label}${detail === undefined ? '' : ': ' + String(JSON.stringify(detail)).slice(0, 500)}`) } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'text-reads-'))
const REAL = '0x' + 'd0'.repeat(20), NAME = 'NVIDIA • Robinhood Token'
/** @param {number} n */
const addr = (n) => '0x' + (0x10000000 + n).toString(16).padStart(40, '0')
const pause = async () => {}
/** Burns its gas for one question only. @param {string} selector @param {Token} token @returns {Token} */
const breaksOn = (selector, token) => (gas, sel) => (sel === selector ? burns(gas, sel) : token(gas, sel))
const SYMBOL = '0x95d89b41', DECIMALS = '0x313ce567'
/** Text only when it is asked with a good deal of gas. @type {Token} */
const shy = (gas, sel) => (gas < 1_000_000 ? reverts(gas, sel) : says('NVDA', NAME)(gas, sel))

/** A node with these tokens after the listed one, and what it was asked.
 * @param {Token[]} list @param {{ programs?: boolean, latency?: number, gas?: number }} [opts] */
function nodeOf (list, { programs = true, latency = 0, gas } = {}) {
  const tokens = new Map([[REAL, says('NVDA', NAME)], ...list.map((t, i) => /** @type {[string, Token]} */ ([addr(i), t]))])
  const answer = evmNode({ tokens, programs, gas }), node = { tokens, sent: 0, now: 1.8e12, clock: () => node.now, fetchImpl }
  /** @param {any} _url @param {any} init @returns {Promise<any>} */
  async function fetchImpl (_url, init) {
    node.sent++; node.now += latency
    const { method, params } = JSON.parse(init.body)
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, ...answer(method, params) }) }
  }
  return node
}
/** @param {number} n */
const addrs = (n) => Array.from({ length: n }, (_, i) => addr(i))

console.log('a list of any length')
{
  const list = Array.from({ length: 700 }, (_, i) => (i % 10 === 0 ? burns : i % 10 === 5 ? reverts : says('T' + i))), node = nodeOf(list)
  const got = await readAllTexts({ chain: 'robinhood', addresses: addrs(700), known: [REAL], fetchImpl: node.fetchImpl, env: {}, sleep: pause })
  const others = addrs(700).filter((_, i) => i % 5), broken = [...got].filter(([, x]) => x.unread)
  check('every other token is read, in all three lists', others.every((a) => got.get(a)?.symbol_return && !got.get(a)?.unread), got.size)
  check('...a token that broke is asked alone, so many a run and no more; the rest stay marked', [...got.values()].filter((x) => x.alone).length === READ_ALONE && broken.length > 0 && broken.every(([, x]) => x.symbol_return === null), broken.length)
  // The turn alone goes by when a token last had one.
  const first = new Set([...got].filter(([, x]) => x.alone).map(([a]) => a))
  const next = await readAllTexts({ chain: 'robinhood', addresses: addrs(700), known: [REAL], last: (a) => (first.has(a) ? 5 : 0), fetchImpl: node.fetchImpl, env: {}, sleep: pause })
  check('...and the next read asks those that had no turn', [...next].filter(([, x]) => x.alone).every(([a]) => !first.has(a)))
}
{
  const list = Array.from({ length: 300 }, (_, i) => (i % 100 === 7 ? burns : says('T' + i))), node = nodeOf(list, { programs: false })
  const got = await readAllTexts({ chain: 'robinhood', addresses: addrs(300), known: [REAL], fetchImpl: node.fetchImpl, env: {}, sleep: pause })
  check('a node that refuses the program: Multicall3 in halves, and a token that burns its gas still voids nobody', addrs(300).every((a, i) => (i % 100 === 7 ? got.get(a)?.unread : got.get(a)?.symbol_return)) && node.sent <= READ_REQUESTS, [got.size, node.sent])
  const crowd = nodeOf(Array.from({ length: 900 }, (_, i) => (i % 3 ? says('T' + i) : burns)), { programs: false }), had = new Set(), read = new Set()
  /** @type {Map<string, number>} */
  const turns = new Map()
  let most = 0
  for (let run = 1; run <= 12; run++) {
    const at = crowd.sent, r = await readAllTexts({ chain: 'robinhood', addresses: addrs(900).filter((a) => !read.has(a)), known: [REAL], last: (a) => turns.get(a) ?? 0, fetchImpl: crowd.fetchImpl, env: {}, sleep: pause })
    most = Math.max(most, crowd.sent - at)
    for (const [a, x] of r) { if (!x.unread) read.add(a); if (x.alone) { had.add(a); turns.set(a, run) } }
  }
  check('...even a crowd of them costs a read no more than its cap', most <= READ_REQUESTS, most)
  const slow = nodeOf(list, { latency: 20_000 }), start = slow.now
  await readAll({ chain: 'robinhood', asks: ['symbol'], addresses: addrs(300), known: [REAL], fetchImpl: slow.fetchImpl, env: {}, sleep: pause, clock: slow.clock })
  check('a slow node: nothing is asked after the read\'s time', slow.now - start <= READ_MS + 60_000, slow.now - start)
  const down = await readAll({ chain: 'robinhood', asks: ['symbol'], addresses: addrs(300), known: [REAL], fetchImpl: async () => ({ ok: false, status: 503 }), env: {}, sleep: pause })
  check('a node that is down: no token is said to have broken', down.size === 0)
}

{
  // Its symbol() burns its gas; its name() needs more than what that leaves when they are asked alone.
  /** @type {Token} */
  const thirsty = (gas, sel) => (sel === SYMBOL ? burns(gas, sel) : says('', NAME, 190_000)(gas, sel))
  const node = nodeOf([thirsty], { gas: 9_000_000 }), x = (await readAllTexts({ chain: 'robinhood', addresses: [addr(0)], known: [REAL], fetchImpl: node.fetchImpl, env: {}, sleep: pause })).get(addr(0))
  check('what a token said among the others stays when it says less alone', x?.alone && x.unread && x.symbol_return === null && decodeText(x.name_return) === NAME, x)
}

console.log('the symbol sweep')
{
  const dir = path.join(tmp, 'sweep', 'stock-peg'), N = 500
  // The copies stand after the ones that break, some past the first list of 300.
  const copies = [40, 199, 340, 499], list = Array.from({ length: N }, (_, i) => (copies.includes(i) ? says('NVDA', NAME) : i === 60 ? breaksOn(SYMBOL, says('', NAME)) : i === 61 ? shy : i === 62 ? reverts : i % 25 === 0 ? burns : says('PEPE' + i)))
  const node = nodeOf(list)
  /** @param {any} url @param {any} init @returns {Promise<any>} */
  const fetchImpl = async (url, init) => {
    if (!/dexscreener|geckoterminal/.test(String(url))) return node.fetchImpl(url, init)
    const token = (/** @type {string} */ address) => ({ address, symbol: 'as the provider says', name: 'as the provider says' })
    return { ok: true, status: 200, json: async () => (/dexscreener/.test(String(url)) ? { pairs: addrs(N).map((a) => ({ chainId: 'robinhood', baseToken: token(a), quoteToken: token(REAL) })) } : { data: [], included: [] }) }
  }
  const chainCfg = { slug: 'robinhood', gecko: 'robinhood', chainId: 4663, read: async () => [{ address: REAL, symbol: 'NVDA', name: NAME }] }
  let hour = 0
  const run = async () => /** @type {any} */ (await runSweep)(/** @type {any} */ ({ chain: 'robinhood', chainCfg, dir, fetchImpl, sleep: pause, env: {}, now: () => 1.8e12 + hour++ * 3600e3 }))
  const s = await run(), listed = sweptForList(readSweep(dir), new Set([REAL]))
  check('every look-alike is offered to the list, whoever stands beside it', copies.every((i) => listed.get(addr(i))?.name === NAME && listed.get(addr(i))?.symbol === 'NVDA'), s)
  check('...so is one that says its text only for a good deal of gas', listed.get(addr(61))?.symbol === 'NVDA')
  check('...and one whose symbol breaks and whose name was read, marked as not all read', listed.get(addr(60))?.name === NAME && readSweep(dir).tokens[addr(60)].text_unread === true)
  const broken = addrs(N).filter((_, i) => i % 25 === 0)
  check('one that broke is not listed on the provider\'s word, and the summary counts and names what was not read', broken.every((a) => !listed.has(a) && readSweep(dir).tokens[a].text_from === 'provider') && s.not_read === broken.length + 1 && s.not_read_tokens.length === 10 && s.read_on_chain === N - broken.length - 1, s)
  // Its symbol() answers later: the sweep has kept asking.
  node.tokens.set(addr(60), says('NVDA', NAME)); node.tokens.set(addr(0), says('NVDA', NAME))
  const again = await run(), later = readSweep(dir)
  check('what was not read is asked again, and is whole once it answers', later.tokens[addr(60)].symbol === 'NVDA' && !later.tokens[addr(60)].text_unread && later.tokens[addr(0)].text_from === 'chain' && again.not_read === broken.length - 1, later.tokens[addr(60)])
}

console.log('a look-alike read by half')
{
  // Its symbol alone is a borrowed ticker, which is not listed: the name decides.
  const COMPANY = 'NVIDIA', dir = path.join(tmp, 'half', 'stock-peg')
  /** An answer with so many zero bytes after it. @param {Token} token @returns {Token} */
  const padded = (token) => (gas, sel) => { const r = token(gas, sel); return { ...r, data: r.data + '00'.repeat(2_000) } }
  /** @param {boolean} symbol @param {Token} token @returns {Token} */
  const only = (symbol, token) => (gas, sel) => ((sel === SYMBOL) === symbol ? token : says('NVDA', COMPANY))(gas, sel)
  const ways = /** @type {[string, Token][]} */ ([['long', padded(says('NVDA', COMPANY))], ['costly', says('NVDA', COMPANY, 250_000)], ['shy', (gas, sel) => (gas < 1_000_000 ? reverts(gas, sel) : says('NVDA', COMPANY)(gas, sel))]])
  const kinds = /** @type {[string, Token][]} */ (ways.flatMap(([w, t]) => [[`name ${w}`, only(false, t)], [`symbol ${w}`, only(true, t)], [`both ${w}`, t]]))
  const node = nodeOf([...kinds.map(([, t]) => t), only(false, burns), says('NVDA', COMPANY)]), NEVER = addr(kinds.length), BARE = addr(kinds.length + 1), bare = node.tokens.get(BARE)
  node.tokens.delete(BARE)
  /** @param {any} url @param {any} init @returns {Promise<any>} */
  const fetchImpl = async (url, init) => {
    if (!/dexscreener|geckoterminal/.test(String(url))) return node.fetchImpl(url, init)
    const token = (/** @type {string} */ address) => ({ address, symbol: 'NVDA', name: COMPANY })
    return { ok: true, status: 200, json: async () => (/dexscreener/.test(String(url)) ? { pairs: addrs(kinds.length + 2).map((a) => ({ chainId: 'robinhood', baseToken: token(a), quoteToken: token(REAL) })) } : { data: [], included: [] }) }
  }
  const run = async (/** @type {number} */ hour, chainId = 4663) => /** @type {any} */ (await runSweep)(/** @type {any} */ ({ chain: 'robinhood', chainCfg: { slug: 'robinhood', gecko: 'robinhood', chainId, read: async () => [{ address: REAL, symbol: 'NVDA', name: NAME }] }, dir, fetchImpl, sleep: pause, env: {}, now: () => 1.8e12 + hour * 3600e3 }))
  const other = await run(0, 8453)
  check('a node of another chain has read nothing', other.read_on_chain === 0 && other.not_read === kinds.length + 2 && sweptForList(readSweep(dir), new Set()).size === 0, other)
  await run(1)
  const listed = sweptForList(readSweep(dir), new Set([REAL])), lost = kinds.filter((_, i) => listed.get(addr(i))?.symbol !== 'NVDA' || listed.get(addr(i))?.name !== COMPANY).map(([k]) => k)
  check('every one is whole: too long, too costly or shy of little gas, in its name, its symbol or both', kinds.length === 9 && lost.length === 0, lost)
  check('...and one whose name never answers stays marked, to be asked again', readSweep(dir).tokens[NEVER].text_unread === true)
  const before = readSweep(dir).tokens[BARE]
  if (bare) node.tokens.set(BARE, bare)
  await run(2)
  check('an address with no contract yet is asked again, and is read once it has one', !(before.text_from === 'chain' && !before.text_unread) && readSweep(dir).tokens[BARE].name === COMPANY && !readSweep(dir).tokens[BARE].text_unread, [before, readSweep(dir).tokens[BARE]])
}

console.log('the evidence of new cases')
{
  const root = path.join(tmp, 'cases'), registry = new Set([REAL]), at = Date.parse('2026-12-28T10:00:00Z')
  const list = [says('NVDA', NAME), burns, says('NVDA', NAME), shy, breaksOn(SYMBOL, says('NVDA', NAME)), breaksOn(DECIMALS, says('NVDA', NAME)), reverts, burns, says('NVDA', NAME), says('', '')], node = nodeOf(list), BARE = addr(9)
  // A pool can be made before its token: no contract is there yet.
  node.tokens.delete(BARE)
  const record = /** @type {any} */ (recordCases)
  /** @param {string[]} of */
  const listOf = (of) => ({ items: of.map((address) => ({ address, symbol: 'NVDA', name: NAME, kind: 'registry_symbol', registry_symbol: 'NVDA', registry_address: REAL })), torn_files: 0, truncated: false })
  record({ root, list: listOf([addr(99)]), registry, chainId: 4663, at, validate: validateV2, textEvidence: new Map() })
  const pendingOf = /** @type {any} */ (pendingCaseAddresses)
  const now = listOf([addr(99), ...addrs(list.length)]), pending = pendingOf({ root, list: now, registry, chainId: 4663, at: at + 3600e3 })
  const { evidence, lines } = await caseTexts({ chain: 'robinhood', chainId: 4663, pending, items: now.items, registry, fetchImpl: node.fetchImpl, env: {}, sleep: pause })
  const h = record({ root, list: now, registry, chainId: 4663, at: at + 3600e3, validate: validateV2, textEvidence: evidence })
  const dir = path.join(root, 'stock-peg', 'history')
  const rows = new Map(fs.readdirSync(dir).filter((f) => f.startsWith('cases-')).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l))).map((r) => [r.address, r]))
  /** @param {number} i */
  const of = (i) => rows.get(addr(i))?.text_evidence
  check('every case goes in, valid', pending.length === list.length && h.invalid === 0 && rows.size === list.length + 1, h)
  check('the others carry what their contract said, decimals too, whoever stands beside them', [0, 2, 3, 8].every((i) => decodeText(of(i)?.symbol_return) === 'NVDA' && of(i)?.decimals === 18 && of(i)?.matches_collector === true), [0, 2, 3, 8].map(of))
  check('a token whose symbol or name was not read has no evidence, never "it has none"', [1, 4, 7].every((i) => of(i) === null))
  check('...nor has an address with no contract behind it, which gives no bytes', of(9) === null && lines[1]?.text.includes(BARE), of(9))
  check('...decimals not read: left out, never null', of(5)?.symbol_return && !('decimals' in of(5)), of(5))
  check('...while one that refused with all the gas has none, and that is said', of(6) && of(6).symbol_return === null && of(6).decimals === null, of(6))
  check('the journal names every one that was not read', lines.length === 2 && lines[1].level === 'error' && [1, 4, 7].every((i) => lines[1].text.includes(addr(i))) && !lines[1].text.includes(addr(6)), lines)
  // More that break than one run asks alone: the rest wait, and no case is left without evidence for want of a turn.
  const crowd = Array.from({ length: READ_ALONE + 20 }, (_, i) => addr(1_000 + i)), good = addr(2_000), all = [...addrs(list.length), addr(99), ...crowd, good]
  for (const a of crowd) node.tokens.set(a, burns)
  node.tokens.set(good, says('NVDA', NAME))
  /** @param {number} hour */
  const next = async (hour) => {
    const l = listOf(all), p = pendingOf({ root, list: l, registry, chainId: 4663, at: at + hour * 3600e3 })
    const t = await caseTexts({ chain: 'robinhood', chainId: 4663, pending: p, items: l.items, registry, fetchImpl: node.fetchImpl, env: {}, sleep: pause })
    return { p, t, h: record({ root, list: l, registry, chainId: 4663, at: at + hour * 3600e3, validate: validateV2, textEvidence: t.evidence, later: t.later }) }
  }
  const a1 = await next(2)
  // They answer in the meantime.
  for (const a of a1.t.later) node.tokens.set(a, says('NVDA', NAME))
  const a2 = await next(3), a3 = await next(4)
  check('past what one run asks alone, a new case waits for the next run and has its evidence then', a1.t.later.size === 20 && a1.h.written === READ_ALONE + 1 && a1.t.evidence.has(good) && a2.p.length === 20 && a2.h.written === 20 && a2.t.evidence.size === 20 && a3.p.length === 0, [a1.t.later.size, a1.h, a2.h, a3.p.length])
  check('...and the journal names it', a1.t.lines.some((/** @type {{ text: string }} */ l) => /wait for the next run/.test(l.text) && [...a1.t.later].every((a) => l.text.includes(a))), a1.t.lines.length)
  check('nothing pending: nothing asked, nothing said', (await caseTexts({ chain: 'robinhood', chainId: 4663, pending: [], items: [], registry })).lines.length === 0)
}

console.log('the look-alikes\' decimals')
{
  const root = path.join(tmp, 'decimals'), NOW = Date.parse('2026-12-28T12:00:00Z'), N = 200
  const list = Array.from({ length: N }, (_, i) => (i % 2 ? says('NVDA', NAME) : i === 0 ? reverts : i % 20 === 10 || i > 80 ? burns : says('NVDA', NAME))), node = nodeOf(list)
  const items = addrs(N).map((address) => ({ address, symbol: 'NVDA', first_seen_at: new Date(NOW - 86400e3).toISOString(), registry_address: REAL }))
  const good = list.filter((t) => t !== burns && t !== reverts).length, broken = N - good
  const r = await fillDecimals({ root, chain: 'robinhood', items, now: NOW, fetchImpl: node.fetchImpl, sleep: pause })
  check('every other look-alike gets its decimals', r.read === good && !r.error, r)
  check('...one that broke alone too has had a try; one not asked alone yet has not, and waits', r.failed === READ_ALONE && r.not_read === broken - READ_ALONE && r.waiting === broken, r)
  const next = await fillDecimals({ root, chain: 'robinhood', items, now: NOW + 3600e3, fetchImpl: node.fetchImpl, sleep: pause })
  check('...the next run asks those first', next.asked === broken - READ_ALONE && next.failed === broken - READ_ALONE && next.not_read === 0, next)
  // A budget the broken ones fill by themselves: those never asked still have their turn.
  const small = path.join(tmp, 'decimals-small'), order = [...addrs(N).filter((_, i) => list[i] === burns), ...addrs(N).filter((_, i) => list[i] !== burns && list[i] !== reverts)].map((address) => items.find((it) => it.address === address))
  const budget = broken - 1
  await fillDecimals({ root: small, chain: 'robinhood', items: order, now: NOW, budget, fetchImpl: node.fetchImpl, sleep: pause })
  const second = await fillDecimals({ root: small, chain: 'robinhood', items: order, now: NOW + 60e3, budget, fetchImpl: node.fetchImpl, sleep: pause })
  check('...and they do not keep the ones never asked out of the budget', second.read > 0 && second.read >= Math.min(good, budget) - 1, [budget, second])
  const down = await fillDecimals({ root, chain: 'robinhood', items, now: NOW + 2 * RETRY_AFTER_MS, fetchImpl: async () => new Response('', { status: 503 }), sleep: pause })
  check('...and a node that is down is no try of theirs', down.error && down.failed === 0 && Object.values(readDecimalsFile(root).failed).every((f) => f.tries === 1), down)
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
