// @ts-check
// apps/verify-only-nodes.test.mjs: a list of free nodes with a bad one in it, in each position, under the service that
// reads by them (apps/stocks-verify-only.mjs), for both of its chains and with their own readers: the news of the good
// nodes is told, the bad one's is not, nobody's word counts twice, and a node that stands still renews nothing.
// Synthetic fixtures only.
//
// Run: node apps/verify-only-nodes.test.mjs
import { stopAtExpect } from '../scripts/lib/stop-at-expect.mjs'
import { mintBytes, keyOf } from '../scripts/lib/test-mint.mjs'

process.env.STP_CHAIN_SOLANA = '1' // read once, when the chain table is loaded: before any import of it
process.env.STP_CHAIN_BSC = '1'
const { createVerifyOnly, VERIFY_ONLY_CONFIG } = await import('./stocks-verify-only.mjs')
const { readMints } = await import('./solana-mint-reader.mjs')
const { readTokenFacts } = await import('./evm-token-reader.mjs')
const { TOKEN_2022_PROGRAM, MINT_FACTS_FRESH_MS } = await import('../evm/core/stocks/token-2022.mjs')
const { LOCK_FRESH_MS, LOCK_RETRY_MS } = await import('../evm/core/stocks/chain-lock.mjs')
const { newListingHoldMs } = await import('../evm/core/stocks/listing-hold.mjs')

let passed = 0, failed = 0
const check = (/** @type {string} */ label, /** @type {unknown} */ cond, /** @type {unknown} */ detail = '') => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail).slice(0, 500) : '')
  console.log(line); stopAtExpect(line)
}

const OLD = keyOf(7), NEW = keyOf(8), STRANGE = keyOf(33), MIN = 60e3
/** What a node says of a token. @typedef {{ mintAuthority?: string, paused?: boolean, symbol?: string }} Said */
const word = (/** @type {string} */ s) => '0x' + '20'.padStart(64, '0') + s.length.toString(16).padStart(64, '0') + Buffer.from(s).toString('hex').padEnd(64, '0')

/**
 * A service over `n` nodes. `says` is asked for each answer: what node `i` says of the token `k` of the list, null for a
 * node that does not answer. `slotOf` gives the slot a node names.
 * @param {object} o
 * @param {'solana' | 'bsc'} o.chain
 * @param {number} o.n
 * @param {(i: number, k: number) => Said | null} o.says
 * @param {(i: number, next: number) => number} [o.slotOf]
 * @param {number} [o.tokens]
 * @param {number} [o.max]  how many tokens a Solana node takes in a call
 */
function world ({ chain, n, says, slotOf = (_i, next) => next, tokens = 1, max = 100 }) {
  let t = Date.parse('2026-12-01T12:00:00Z'), slot = 1000, first = 0
  /** Node and token of each word given since the last look. @type {string[]} */
  let given = []
  let calls = 0
  /** @type {() => number} */
  let random = () => (first + 0.5) / 0x7fffffff
  let wallets = [OLD, NEW]
  const list = Array.from({ length: tokens }, (_, k) => (chain === 'solana' ? keyOf(60 + k) : '0x' + (0x1000 + k).toString(16).padStart(40, '0')))
  const nodes = Array.from({ length: n }, (_, i) => ({ url: `https://n${i}.example`, paceMs: 0, max }))
  const net = async (/** @type {unknown} */ url, /** @type {any} */ o) => {
    calls++
    const i = nodes.findIndex((x) => x.url === String(url)), q = JSON.parse(o.body)
    const asked = /** @type {string[]} */ (chain === 'solana' ? q.params[0] : q.filter((/** @type {any} */ c) => c.method === 'eth_getCode').map((/** @type {any} */ c) => c.params[0]))
    const said = new Map(asked.map((a) => [a, says(i, list.indexOf(a))]))
    if ([...said.values()].some((s) => s === null)) return new Response('busy', { status: 503 })
    for (const a of asked) given.push(`${i}:${list.indexOf(a)}`)
    const of = (/** @type {string} */ a) => ({ symbol: 'Xx', mintAuthority: OLD, paused: false, ...said.get(a) })
    const body = chain === 'solana'
      ? { jsonrpc: '2.0', id: 1, result: { context: { slot: slotOf(i, ++slot) }, value: asked.map((a) => ({ owner: TOKEN_2022_PROGRAM, data: [mintBytes(a, of(a)).toString('base64'), 'base64'] })) } }
      : q.map((/** @type {any} */ c) => ({ jsonrpc: '2.0', id: c.id, result: c.method === 'eth_chainId' ? '0x38' : c.method === 'eth_getCode' ? '0x60' : word(of(c.params[0].to).symbol) }))
    return new Response(JSON.stringify(body))
  }
  const quiet = { nodes, sleep: async () => {} }
  const config = {
    solana: { ...VERIFY_ONLY_CONFIG.solana, readTokens: (/** @type {any} */ o) => readMints({ ...o, ...quiet }), readWallets: async () => new Set(wallets) },
    bsc: { chainId: 56, rereadMs: 30 * MIN, readTokens: (/** @type {any} */ o) => readTokenFacts({ ...o, ...quiet, chainId: 56 }) },
  }
  const vo = /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({
    fetchImpl: net, now: () => t, chains: [chain], config, random: () => random(),
    readers: () => ({ ondo: async () => [], xstocks: async () => list.map((address) => ({ address, symbol: 'Xx', trading_halted: null, trading_halted_basis: 'not_reported' })) }),
  })))
  return {
    /** One run, begun with node `from`. @param {number} ms @param {number} [from] */
    run: async (ms, from = 0) => { first = from; given = []; calls = 0; t += ms; await vo.refresh() },
    body: (k = 0) => /** @type {any} */ (vo.verifyOf(chain, list[k]).body),
    given: () => given, calls: () => calls, now: () => t,
    byChance: (/** @type {() => number} */ r) => { random = r },
    published: (/** @type {string[]} */ w) => { wallets = w },
  }
}
/** A service whose token has been listed for a while, every node good. @param {Parameters<typeof world>[0]} o */
const settled = async (o) => { const w = world(o); await w.run(0); await w.run(newListingHoldMs() + MIN); await w.run(31 * MIN); return w }

console.log('one bad node, in each position')
{
  /** What the good nodes say from a time on, how it shows, and what a bad node says instead. */
  const cases = /** @type {const} */ ([
    { chain: 'solana', name: 'a pause', news: { paused: true }, bad: { late: {}, wrong: { paused: true, mintAuthority: STRANGE } } },
    { chain: 'solana', name: 'a new minting key', news: { mintAuthority: NEW }, bad: { late: {}, wrong: { mintAuthority: STRANGE } } },
    { chain: 'bsc', name: 'another symbol', news: { symbol: 'Zz' }, bad: { late: {}, wrong: { symbol: 'Qq' } } },
  ])
  for (const { chain, name, news, bad } of cases) {
    /** @type {string[]} */
    const late = [], taken = [], twice = [], dear = []
    for (const [kind, lie] of Object.entries(bad)) {
      for (const n of [3, 4, 5]) for (let at = 0; at < n; at++) for (let from = 0; from < n; from++) {
        let on = false, down = false, turned = false
        const w = await settled({ chain, n, says: (i) => (down ? null : i === at && turned ? { ...lie } : on ? { ...news } : {}) })
        const id = `${kind} ${at}/${n} from ${from}`
        /** Whether what is kept is the news: a new key shows once the issuer no longer publishes the old one. */
        const told = async () => {
          if (name === 'a pause') return w.body().chain_facts?.paused === true && w.body().listed === true
          if (chain === 'bsc') return w.body().reason === 'chain_mismatch'
          down = true; w.published([NEW])
          await w.run(11 * MIN); await w.run(11 * MIN)
          return w.body().listed === true
        }
        // Nothing has changed yet, and a run begins with the bad node: its word alone changes nothing.
        turned = true
        await w.run(31 * MIN, at)
        if (w.body().listed !== true || (chain === 'solana' && w.body().chain_facts.paused !== false)) taken.push(id)
        on = true
        await w.run(31 * MIN, from)
        if (new Set(w.given()).size !== w.given().length) twice.push(`${id}: ${w.given().join()}`)
        if (w.given().length > 3) dear.push(`${id}: ${w.given().length}`)
        if (from !== at && !(await told())) late.push(id)
      }
    }
    check(`${name} (${chain}): told by the first run that begins with a good node, wherever the bad one is`, !late.length, late.join('; '))
    check(`${name} (${chain}): the bad node's own word changes nothing`, !taken.length, taken.join('; '))
    check(`${name} (${chain}): no node gives its word twice in a run, and no more than two others are asked`, !twice.length && !dear.length, [...twice, ...dear].join('; '))
  }
}

console.log('few nodes, and an ordinary run')
{
  for (const chain of /** @type {const} */ (['solana', 'bsc'])) {
    let split = false
    const w = await settled({ chain, n: 2, says: (i) => (split && i === 0 ? { symbol: 'Zz' } : {}) })
    split = true
    await w.run(31 * MIN, 0)
    check(`two nodes that disagree (${chain}): what was kept stands, and each is asked once`, w.body().listed === true && w.given().join() === '0:0,1:0', w.given().join())
    split = false
    const one = await settled({ chain, n: 1, says: () => (split ? { symbol: 'Zz' } : {}) })
    split = true
    await one.run(31 * MIN)
    check(`one node (${chain}): nobody else to ask, and it is not asked again`, one.body().listed === true && one.calls() === 1, one.calls())
    const five = await settled({ chain, n: 5, says: () => ({}) })
    await five.run(31 * MIN, 3)
    check(`nodes that agree (${chain}): one call, as if there were no second opinion`, five.calls() === 1 && five.given().join() === '3:0', five.given().join())
  }
}

console.log('doubts of several nodes in one run')
{
  let on = false
  const told = (/** @type {Awaited<ReturnType<typeof settled>>} */ w, /** @type {number[]} */ ks) => ks.filter((k) => w.body(k).reason === 'chain_mismatch').length
  // Two batches, so two nodes begin the doubt.
  const two = await settled({ chain: 'bsc', n: 3, tokens: 40, says: () => (on ? { symbol: 'Zz' } : {}) })
  on = true
  await two.run(31 * MIN)
  check('doubts that began with two nodes are all settled in the run', told(two, Array.from({ length: 40 }, (_, k) => k)) === 40, told(two, Array.from({ length: 40 }, (_, k) => k)))
  // Five batches over four nodes: the first and the last are one node's. Of the next two nodes each is late with one of them.
  on = false
  const news = (/** @type {number} */ k) => k < 20 || k >= 80, late = (/** @type {number} */ i, /** @type {number} */ k) => (i === 1 && k < 20) || (i === 2 && k >= 80)
  const split = await settled({ chain: 'bsc', n: 4, tokens: 100, says: (i, k) => (on && news(k) && !late(i, k) ? { symbol: 'Zz' } : {}) })
  on = true
  await split.run(31 * MIN)
  check('...and so are those that two other nodes contradicted', told(split, [0, 19]) === 2 && told(split, [80, 99]) === 2, JSON.stringify([told(split, [0, 19]), told(split, [80, 99])]))
  on = false
  const next = await settled({ chain: 'solana', n: 4, says: () => (on ? { paused: true } : {}) })
  on = true
  await next.run(31 * MIN, 2)
  check('the second opinion is the next node\'s, not the first one\'s of the list', next.given().join() === '2:0,3:0', next.given().join())
}

console.log('the node a run begins with')
{
  // One listing is held for good, so a run is made every ten minutes, and the rest is read in every third of them.
  for (const chain of /** @type {const} */ (['solana', 'bsc'])) {
    const slow = []
    for (let at = 0; at < 3; at++) {
      let on = false, seed = 7
      const w = await settled({ chain, n: 3, tokens: 2, says: (i, k) => (k === 1 ? { symbol: 'Other' } : on && i !== at ? { symbol: 'Zz' } : {}) })
      w.byChance(() => { seed = (seed * 48271) % 0x7fffffff; return seed / 0x7fffffff })
      for (let i = 0; i < 6; i++) await w.run(10 * MIN)
      on = true
      let runs = 0
      while (w.body().listed === true && runs < 6 * 24) { await w.run(10 * MIN); runs++ }
      if (runs > 6 * 5) slow.push(`${at}: ${runs}`)
    }
    check(`a late node is not the first asked every time a token is read (${chain})`, !slow.length, slow.join())
  }
}

console.log('a node that stands still')
{
  // Two of three stop at one slot, with the state of that time. The third tells the news.
  let still = false
  /** @type {Map<number, number>} */
  const stopped = new Map()
  const slotOf = (/** @type {number} */ i, /** @type {number} */ next) => { if (!still || i === 2) return next; if (!stopped.has(i)) stopped.set(i, next); return /** @type {number} */ (stopped.get(i)) }
  const w = await settled({ chain: 'solana', n: 3, slotOf, says: (i) => (still && i === 2 ? { paused: true, mintAuthority: NEW } : {}) })
  still = true
  const since = w.now()
  let newest = 0, late = ''
  /** @type {Set<string>} */
  const seen = new Set()
  for (let i = 0; i < 12 * 30; i++) {
    await w.run(5 * MIN, i % 3)
    const b = w.body(), f = b.chain_facts
    seen.add(b.listed === true ? `listed ${f.paused}` : b.reason)
    if (f?.read_at && f.paused === false) newest = Math.max(newest, Date.parse(f.read_at))
    if (b.listed === true && f.paused === false && w.now() - since > MINT_FACTS_FRESH_MS + 60 * MIN) late = `${(w.now() - since) / MIN} min`
  }
  check('two nodes of three that stand still renew nothing: the old state is not given as read now', newest - since <= 40 * MIN && late === '', `${(newest - since) / MIN} ${late}`)
  check('...and the third is believed once nothing fresh stands against it', w.body().listed === true && w.body().chain_facts.paused === true && seen.has('listed null'), [...seen].join())

  // A late node says a pause that is over, and one that stands still says it too.
  let over = false, stop = 0
  const p = await settled({ chain: 'solana', n: 3, slotOf: (i, next) => (i === 1 ? stop ||= next : next), says: (i) => (over && i !== 2 ? { paused: true } : {}) })
  await p.run(31 * MIN, 1); over = true
  await p.run(31 * MIN, 0)
  check('a second opinion of a node that stands still is none', p.body().chain_facts.paused === false && p.given().join() === '0:0,1:0,2:0', JSON.stringify([p.body().chain_facts.paused, p.given()]))

  // The chain itself stands still: every node at one slot.
  let halted = false, end = 0
  const h = await settled({ chain: 'solana', n: 3, slotOf: (_i, next) => (halted ? end ||= next : next), says: () => ({}) })
  halted = true
  for (let i = 0; i < 3; i++) await h.run(31 * MIN, i)
  const soon = h.body()
  for (let t = 0; t <= MINT_FACTS_FRESH_MS; t += 10 * MIN) await h.run(10 * MIN, (t / MIN / 10) % 3)
  const facts = h.body()
  for (let t = 0; t < LOCK_FRESH_MS; t += 30 * MIN) await h.run(30 * MIN, (t / MIN / 30) % 3)
  check('a chain that stands still: the facts run out first, then the listing is held as unread', soon.chain_facts.paused === false && facts.listed === true && facts.chain_facts.paused === null && h.body().reason === 'chain_unread', JSON.stringify([soon.chain_facts, facts.chain_facts, h.body().reason]))
  halted = false
  await h.run(LOCK_RETRY_MS + MIN)
  check('...and is listed again when it goes on', h.body().listed === true && h.body().chain_facts.paused === false, JSON.stringify(h.body()))

  // One node, once, with a slot from nowhere.
  let far = false
  const g = await settled({ chain: 'solana', n: 1, slotOf: (_i, next) => (far ? 9e15 : next), says: () => ({}) })
  far = true; await g.run(31 * MIN); far = false
  await g.run(31 * MIN); await g.run(31 * MIN)
  const back = g.body().chain_facts.read_at
  check('a node that once gave a slot far ahead is heard again after one answer', Date.parse(back) === g.now(), back)
  // Two calls of one run to a node that stands still.
  let stuck = 0, stands = false
  const calls = await settled({ chain: 'solana', n: 1, tokens: 2, max: 1, slotOf: (_i, next) => (stands ? stuck ||= next : next), says: () => ({}) })
  stands = true
  await calls.run(31 * MIN); const last = calls.now()
  await calls.run(31 * MIN)
  check('a node that stands still is not heard at its second call either', [0, 1].every((k) => Date.parse(calls.body(k).chain_facts?.read_at) === last), JSON.stringify([0, 1].map((k) => calls.body(k).chain_facts?.read_at)))
  // One operator serves two chains, each with its own height.
  let height = 0, t = Date.parse('2026-12-01T12:00:00Z')
  const plain = { paused: false, default_account_state: 'initialized', transfer_hook: null, permanent_delegate: null, multiplier: 1, next_multiplier: 1, next_at: 0 }
  const at = (/** @type {number} */ base) => async (/** @type {any} */ { addresses, onFacts = () => {} }) => { const all = new Map(addresses.map((/** @type {string} */ x) => [x, { exists: true, symbol: 'Xx', mintAuthority: OLD, facts: plain, slot: base + ++height, by: 'n' }])); onFacts(all); return all }
  const both = /** @type {NonNullable<ReturnType<typeof createVerifyOnly>>} */ (createVerifyOnly(/** @type {any} */ ({ fetchImpl: fetch, now: () => t, chains: ['bsc', 'solana'],
    config: { bsc: { chainId: 56, readTokens: at(1e6) }, solana: { ...VERIFY_ONLY_CONFIG.solana, readTokens: at(1000), readWallets: async () => new Set([OLD]) } },
    readers: () => ({ ondo: async () => [], xstocks: async (/** @type {unknown} */ _f, /** @type {any} */ { chain }) => [{ address: chain === 'solana' ? keyOf(60) : '0x' + '1'.padStart(40, '0'), symbol: 'Xx', trading_halted: null, trading_halted_basis: 'not_reported' }] }) })))
  await both.refresh(); t += newListingHoldMs() + MIN; await both.refresh()
  check('a node of two chains is held against its own slot on each', Date.parse(/** @type {any} */ (both.verifyOf('solana', keyOf(60)).body).chain_facts?.read_at) === t, JSON.stringify(both.verifyOf('solana', keyOf(60)).body))
  const many = await settled({ chain: 'solana', n: 1, tokens: 3, says: () => ({}) })
  await many.run(31 * MIN)
  check('every token of one answer counts, though all are of one slot', [0, 1, 2].every((k) => Date.parse(many.body(k).chain_facts?.read_at) === many.now()))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
