// evm/core/stocks/chainlink.test.mjs: the pinned table of Chainlink's feeds for Coinbase's tokens on Base, the strict
// decoding of what the reader read, Base's sequencer (up only after its grace hour, anything unread is unknown), and the
// passport's `oracles` block: each feed labelled by kind and unit, and a per-token price never multiplied again.
//
// Every number below is made up. Run: node evm/core/stocks/chainlink.test.mjs
import fs from 'node:fs'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import {
  ORACLE_FEEDS, FEED_KINDS, PRICES, SEQUENCER_FEED, SEQUENCER_GRACE_S, FEED_REFUSALS, SEQUENCER_STATES, SEQUENCER_REASONS, SEL_FEED, FEED_MAX_AGE_S,
  feedsOf, oracleCalls, decodeString, decodeRound, decodeFeed, decodeSequencer, decodeOracles, sequencerOf, versusReference, oraclesBlock, currentOf,
} from './chainlink.mjs'
import { STALE_S } from './b20.mjs'
import { buildPassport } from './passport.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const NOW = Date.parse('2026-12-08T15:00:00Z')
const w = (n) => BigInt.asUintN(256, BigInt(n)).toString(16).padStart(64, '0')
const str = (t) => { const hex = Buffer.from(t, 'utf8').toString('hex'); return '0x' + w(32) + w(t.length) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0') }
const round = ({ roundId = 5, answer, startedAt = 1, updatedAt = 1, answeredInRound = roundId }) => '0x' + [roundId, answer, startedAt, updatedAt, answeredInRound].map(w).join('')
const ok = (data) => ({ success: true, data })
const NVDA = '0xb20000000000000000000078ee7ce2fe4908108c'
const SNDK = '0xb200000000000000000000397293cb8cda9a10c5'
const nvdaNav = ORACLE_FEEDS.find((f) => f.token === NVDA && f.kind === 'nav')
const triple = (f, { answer = 12345_00000000n, updatedAt = NOW / 1000 - 600, description = f.description, decimals = f.decimals, roundId = 7, answeredInRound = roundId } = {}) => [ok(str(description)), ok('0x' + w(decimals)), ok(round({ roundId, answer, updatedAt, answeredInRound }))]

console.log('the pinned table')
{
  check('every token address has the Coinbase form and every address is lower case', ORACLE_FEEDS.every((f) => f.token.startsWith('0xb200000000000000000000') && f.token === f.token.toLowerCase() && f.proxy === f.proxy.toLowerCase() && /^0x[0-9a-f]{40}$/.test(f.proxy)))
  check('every proxy appears once', new Set(ORACLE_FEEDS.map((f) => f.proxy)).size === ORACLE_FEEDS.length)
  check('every kind is a known one, with its unit said', ORACLE_FEEDS.every((f) => FEED_KINDS.includes(f.kind) && ['token', 'unsettled'].includes(PRICES[f.kind])))
  check('a token has at most one feed of each kind', new Set(ORACLE_FEEDS.map((f) => f.token + f.kind)).size === ORACLE_FEEDS.length)
  check('the three kinds: 13 nav, 5 ref_price, 3 smoothed_24_7 (08.12 directory, COIN left out)', ORACLE_FEEDS.filter((f) => f.kind === 'nav').length === 13 && ORACLE_FEEDS.filter((f) => f.kind === 'ref_price').length === 5 && ORACLE_FEEDS.filter((f) => f.kind === 'smoothed_24_7').length === 3)
  check('a feed never lists a token: no COIN in the table', !ORACLE_FEEDS.some((f) => /COIN/.test(f.symbol)))
  check('the feeds the owner named are in it: NVDA, AAPL, TSLA regular, and NVDA\'s 24/7', ['0x04689a41629776563e6822f76f2e57d148d28513', '0x787f13dea48db0897cbcdd985de77809d837f988', '0xfaf869185383a24f8cb00e27bda6b63b9905dcb4'].every((p) => ORACLE_FEEDS.find((f) => f.proxy === p)?.kind === 'nav') && ORACLE_FEEDS.find((f) => f.proxy === '0x48d9731af6cc55b879fe76a4bd1a6c2c0bdaf944')?.kind === 'smoothed_24_7')
  check('the sequencer feed is Base\'s, with 0 decimals', SEQUENCER_FEED.proxy === '0xbcf85224fc0756b9fa45aa7892530b47e10b6433' && SEQUENCER_FEED.decimals === 0)
  check('the grace is an hour', SEQUENCER_GRACE_S === 3600)
  check('NVDAc: a nav feed and a 24/7 feed, in the table\'s order', JSON.stringify(feedsOf(NVDA).map((f) => f.kind)) === '["nav","smoothed_24_7"]' && feedsOf(NVDA.toUpperCase().replace('0X', '0x')).length === 2)
  const calls = oracleCalls()
  check('three calls a feed, then the sequencer\'s latestRoundData', calls.length === ORACLE_FEEDS.length * 3 + 1 && calls[0].data === '0x' + SEL_FEED.description && calls[2].data === '0x' + SEL_FEED.latestRoundData && calls.at(-1).to === SEQUENCER_FEED.proxy)
}

console.log('decoding, strictly')
{
  check('a string decodes; a wrong offset, a short body or trailing bytes do not', decodeString(str('Coinbase NVDA')) === 'Coinbase NVDA' && decodeString('0x' + w(64) + w(1) + w(0)) === null && decodeString(str('Coinbase NVDA').slice(0, -2)) === null && decodeString(str('x') + '00'.repeat(32)) === null)
  const r = decodeRound(round({ answer: -5n }))
  check('a round decodes its five words, the answer signed', r && r.answer === '-5' && r.round_id === '5')
  check('a round of four or six words is refused', decodeRound('0x' + w(1).repeat(4)) === null && decodeRound('0x' + w(1).repeat(6)) === null)
  const good = decodeFeed(nvdaNav, triple(nvdaNav))
  check('a good feed: a price of answer / 10^8, its round and time', good.refused === null && good.price_usd === 12345 && good.round_id === '7' && good.updated_at_s === NOW / 1000 - 600)
  const cases = [
    ['a failed call', [triple(nvdaNav)[0], { success: false, data: '0x' }, triple(nvdaNav)[2]], 'call_failed'],
    ['another description', triple(nvdaNav, { description: 'Coinbase NVDA (24/7)' }), 'description_mismatch'],
    ['other decimals', triple(nvdaNav, { decimals: 18 }), 'decimals_mismatch'],
    ['an answer of zero', triple(nvdaNav, { answer: 0n }), 'no_answer'],
    ['a negative answer', triple(nvdaNav, { answer: -1n }), 'no_answer'],
    ['an updatedAt of zero', triple(nvdaNav, { updatedAt: 0 }), 'round_incomplete'],
    ['answeredInRound below roundId', triple(nvdaNav, { roundId: 9, answeredInRound: 8 }), 'round_incomplete'],
    ['an updatedAt past any date (outside review, 08.12)', triple(nvdaNav, { updatedAt: 10n ** 15n }), 'round_incomplete'],
    ['a truncated round', [triple(nvdaNav)[0], triple(nvdaNav)[1], ok(round({ answer: 1n }).slice(0, -64))], 'undecodable'],
  ]
  for (const [what, rs, why] of cases) { const d = decodeFeed(nvdaNav, rs); check(`${what}: no price, ${why}`, d.price_usd === null && d.refused === why, JSON.stringify(d)) }
  check('every refusal is in the enum', cases.every(([, , why]) => FEED_REFUSALS.includes(why)))
  check('sequencer 0: up, with when it started', JSON.stringify(decodeSequencer(ok(round({ answer: 0n, startedAt: 1000 })))) === JSON.stringify({ answer: 0, started_at_s: 1000, refused: null }))
  check('sequencer 1: down', decodeSequencer(ok(round({ answer: 1n, startedAt: 1000 }))).answer === 1)
  check('a sequencer round not complete (updatedAt 0, or answeredInRound below roundId): no status (outside review, 08.12)', decodeSequencer(ok(round({ answer: 0n, startedAt: 1000, updatedAt: 0 }))).refused === 'undecodable' && decodeSequencer(ok(round({ answer: 0n, startedAt: 1000, roundId: 9, answeredInRound: 8 }))).refused === 'undecodable')
  let threw = null
  try { threw = decodeSequencer(ok(round({ answer: 0n, startedAt: 10n ** 15n }))) } catch (e) { threw = e }
  check('a startedAt past any date: refused, never thrown on', threw && !(threw instanceof Error) && threw.refused === 'undecodable', String(threw && threw.message))
  check('sequencer 2, or a startedAt of 0, or a failed call: no status', decodeSequencer(ok(round({ answer: 2n, startedAt: 1000 }))).answer === null && decodeSequencer(ok(round({ answer: 0n, startedAt: 0 }))).refused === 'undecodable' && decodeSequencer({ success: false, data: '0x' }).refused === 'call_failed')
  const all = decodeOracles([...ORACLE_FEEDS.flatMap((f) => triple(f)), ok(round({ answer: 0n, startedAt: 1000 }))])
  check('a whole reading decodes into every feed by proxy and the sequencer', Object.keys(all.feeds).length === ORACLE_FEEDS.length && Object.values(all.feeds).every((d) => d.refused === null) && all.sequencer.answer === 0)
}

console.log('the sequencer: up only after its grace hour, and unknown when not read')
{
  const reading = (seq, o = {}) => ({ block: 50, block_hash: '0x' + 'aa'.repeat(32), read_at: NOW - 30e3, error: null, source_state: null, oracles: { feeds: {}, sequencer: seq }, ...o })
  const at = (seq, o = {}, x = {}) => sequencerOf(reading(seq, o), { now: NOW, ...x })
  const longUp = { answer: 0, started_at_s: NOW / 1000 - 86400, refused: null }
  check('up for a day: up', at(longUp).state === 'up' && at(longUp).reason === null && at(longUp).block === 50)
  check('up for 59 minutes: grace, with when it ends', at({ ...longUp, started_at_s: NOW / 1000 - 3540 }).state === 'grace' && at({ ...longUp, started_at_s: NOW / 1000 - 3540 }).grace_until === new Date(NOW + 60e3).toISOString())
  check('up for exactly an hour: up', at({ ...longUp, started_at_s: NOW / 1000 - 3600 }).state === 'up')
  check('down: down, since when', at({ answer: 1, started_at_s: NOW / 1000 - 120, refused: null }).state === 'down' && at({ answer: 1, started_at_s: NOW / 1000 - 120, refused: null }).status_since === new Date(NOW - 120e3).toISOString())
  check('a status that would start ten minutes from now: unknown, never up', at({ ...longUp, started_at_s: NOW / 1000 + 600 }).state === 'unknown' && at({ ...longUp, started_at_s: NOW / 1000 + 600 }).reason === 'started_in_future')
  check('an undecodable status: unknown', at({ answer: null, started_at_s: null, refused: 'undecodable' }).state === 'unknown' && at({ answer: null, started_at_s: null, refused: 'undecodable' }).reason === 'undecodable')
  check('no reading at all: unknown, not_read', sequencerOf(null, { now: NOW }).state === 'unknown' && sequencerOf(null, { now: NOW }).reason === 'not_read')
  check('a reading older than the B20 staleness: unknown, stale', at(longUp, { read_at: NOW - STALE_S * 1000 - 1 }).reason === 'stale' && at(longUp, { read_at: NOW - STALE_S * 1000 }).state === 'up')
  check('a wall clock moved back cannot revive a reading the monotonic clock expired', at(longUp, { expires_mono: 10 }, { mono: 11 }).reason === 'stale' && at(longUp, { expires_mono: 10 }, { mono: 9 }).state === 'up')
  check('no clock handed in: unknown, stale, never up (outside review, 08.12: a missing now made every age NaN)', sequencerOf({ block: 50, read_at: NOW, error: null, source_state: null, oracles: { feeds: {}, sequencer: longUp } }, {}).state === 'unknown' && sequencerOf({ block: 50, read_at: NOW, error: null, source_state: null, oracles: { feeds: {}, sequencer: longUp } }, {}).reason === 'stale')
  for (const s of ['rpc_disagree', 'single_source']) check(`a reading the two RPCs did not agree on (${s}): unknown`, at(longUp, { source_state: s, oracles: null }).state === 'unknown' && at(longUp, { source_state: s }).reason === s)
  check('a failed read: unknown, read_failed', at(longUp, { error: 'read_failed' }).reason === 'read_failed')
  check('the states and reasons are the enums', SEQUENCER_STATES.includes(at(longUp).state) && SEQUENCER_REASONS.includes(at(longUp, { error: 'x' }).reason))
}

console.log('per token or per share: the multiplier is never applied twice')
{
  const nav = (price) => ({ kind: 'nav_total_return', price_usd: price })
  const sndk = ORACLE_FEEDS.find((f) => f.token === SNDK)
  // SNDKc: multiplier 8. The nav feed stands at eight shares' price, as Coinbase's nav_price does: equal, not 8 apart.
  const v = versusReference(sndk, 800, nav(800))
  check('a nav feed against a nav_total_return reference: compared as it is, the diff 0 at equal prices, multiplier_applied false', v.compared === true && v.diff === 0 && v.multiplier_applied === false)
  check('...a 1% gap reads as 1%, whatever the token\'s multiplier', Math.abs(versusReference(sndk, 808, nav(800)).diff - 0.01) < 1e-12)
  check('a nav feed against a market mid (another kind of price): not compared', versusReference(nvdaNav, 100, { kind: 'token_bid_ask_mid', price_usd: 100 }).compared === false && versusReference(nvdaNav, 100, { kind: 'token_bid_ask_mid', price_usd: 100 }).not_compared === 'no_reference_of_this_kind')
  const ref = ORACLE_FEEDS.find((f) => f.kind === 'ref_price')
  check('a ref_price feed: per token, and nothing of its kind to compare with', PRICES.ref_price === 'token' && versusReference(ref, 100, nav(100)).compared === false && versusReference(ref, 100, nav(100)).not_compared === 'no_reference_of_this_kind')
  const c = ORACLE_FEEDS.find((f) => f.kind === 'smoothed_24_7')
  check('a 24/7 feed: unsettled, never compared', PRICES.smoothed_24_7 === 'unsettled' && versusReference(c, 100, nav(100)).compared === false && versusReference(c, 100, nav(100)).not_compared === 'unit_unsettled' && versusReference(c, 100, nav(100)).diff === null)
  check('no feed price, or no reference: not compared', versusReference(nvdaNav, null, nav(100)).not_compared === 'no_feed_price' && versusReference(nvdaNav, 100, null).not_compared === 'no_reference_of_this_kind')
  // The repository's other comparisons of a token price with an issuer price (audited 08.12): peg.mjs compares the
  // DEX price per token with Coinbase's per-token NAV unmultiplied, and the market quote multiplies a per-share quote
  // once. Both are held by their own suites (peg.test.mjs, market-quote.test.mjs); this holds the warning in the code.
  const peg = fs.readFileSync(new URL('./peg.mjs', import.meta.url), 'utf8')
  check('peg.mjs still says never multiply the reference, and multiplies nothing by `multiplier`', /NEVER MULTIPLY BY THE MULTIPLIER/.test(peg) && !/\*\s*[\w.]*multiplier\b/i.test(peg.replace(/\/\/.*$/gm, '')))
}

console.log('the passport\'s oracles block')
{
  const feeds = {}
  for (const f of ORACLE_FEEDS) feeds[f.proxy] = decodeFeed(f, triple(f, { answer: 100_50000000n, updatedAt: NOW / 1000 - 300 }))
  const reading = { block: 77, block_hash: '0x' + 'cc'.repeat(32), read_at: NOW - 10e3, error: null, source_state: null, oracles: { feeds, sequencer: { answer: 0, started_at_s: NOW / 1000 - 86400, refused: null } } }
  const b = oraclesBlock(reading, { token: NVDA, reference: { kind: 'nav_total_return', price_usd: 100 }, now: NOW })
  const navRow = b.feeds.find((x) => x.kind === 'nav'), c = b.feeds.find((x) => x.kind === 'smoothed_24_7')
  check('NVDAc: its two feeds, each with its kind, words, unit, price and age', b.current && b.block === 77 && b.feeds.length === 2 && navRow.price_usd === 100.5 && navRow.age_s === 300 && navRow.prices === 'token' && /per token/.test(navRow.kind_words) && c.prices === 'unsettled')
  check('...the nav feed against the NAV reference: +0.5%, multiplier not applied', Math.abs(navRow.vs_reference.diff - 0.005) < 1e-12 && navRow.vs_reference.multiplier_applied === false)
  check('...the 24/7 feed: shown, compared with nothing', c.price_usd === 100.5 && c.vs_reference.compared === false && /no rule/.test(c.used_by))
  check('...the sequencer up', b.sequencer.state === 'up')
  const stale = oraclesBlock({ ...reading, read_at: NOW - 3600e3 }, { token: NVDA, reference: null, now: NOW })
  check('a reading that is not current: no price, no age, not_current, the sequencer unknown', !stale.current && stale.reason === 'stale' && stale.feeds.every((x) => x.price_usd === null && x.age_s === null && x.refused === 'not_current') && stale.sequencer.state === 'unknown')
  const bad = oraclesBlock({ ...reading, oracles: { ...reading.oracles, feeds: { ...feeds, [nvdaNav.proxy]: decodeFeed(nvdaNav, triple(nvdaNav, { description: 'Coinbase AAPL' })) } } }, { token: NVDA, reference: null, now: NOW })
  check('a feed whose description changed: no price, description_mismatch, the other feed still shown', bad.feeds[0].price_usd === null && bad.feeds[0].refused === 'description_mismatch' && bad.feeds[1].price_usd === 100.5)
  // The feed's own round, against its kind's limit (pre-merge audit, 09.12): an old round is no price, its age still shown.
  const aged = (kind, ageS) => { const f = ORACLE_FEEDS.find((x) => x.token === NVDA && x.kind === kind); return oraclesBlock({ ...reading, oracles: { ...reading.oracles, feeds: { ...feeds, [f.proxy]: decodeFeed(f, triple(f, { answer: 100_50000000n, updatedAt: NOW / 1000 - ageS })) } } }, { token: NVDA, reference: { kind: 'nav_total_return', price_usd: 100 }, now: NOW }).feeds.find((x) => x.kind === kind) }
  const navOld = aged('nav', 4 * 86400 + 60)
  check('a nav round older than its kind allows: feed_stale, no price, no comparison, its age still shown', navOld.refused === 'feed_stale' && navOld.price_usd === null && navOld.vs_reference.compared === false && navOld.vs_reference.not_compared === 'no_feed_price' && navOld.age_s === 4 * 86400 + 60 && navOld.updated_at !== null, JSON.stringify(navOld))
  const navWeekend = aged('nav', 3 * 86400)
  check('...a nav round three days old (a weekend and a holiday) is still a price', navWeekend.refused === null && navWeekend.price_usd === 100.5)
  // Literal ages, not the constant's: a mutated limit must not move the test with it.
  const c24Old = aged('smoothed_24_7', 25 * 3600 + 60)
  check('a 24/7 round past a day and an hour: feed_stale', c24Old.refused === 'feed_stale' && c24Old.price_usd === null, JSON.stringify(c24Old))
  const ahead = aged('nav', -600)
  check('a round dated ten minutes ahead of our clock: feed_stale, never a price', ahead.refused === 'feed_stale' && ahead.price_usd === null, JSON.stringify(ahead))
  check('feed_stale is a known refusal, in the schema too; the limits are four days (24/5) and a day and an hour (24/7)', FEED_REFUSALS.includes('feed_stale') && FEED_MAX_AGE_S.nav === 4 * 86400 && FEED_MAX_AGE_S.ref_price === 4 * 86400 && FEED_MAX_AGE_S.smoothed_24_7 === 25 * 3600)
  const none = oraclesBlock(reading, { token: '0xb2' + '00'.repeat(19), now: NOW })
  check('a token with no feed: an empty list, and the sequencer still said', none.feeds.length === 0 && none.sequencer.state === 'up')
  // The block in a whole passport, held to the schema.
  const schema = JSON.parse(fs.readFileSync(new URL('../../../docs/reference/passport.schema.json', import.meta.url), 'utf8'))
  const ajv = new Ajv({ allErrors: true, strict: false }); addFormats(ajv)
  const validate = ajv.compile({ ...schema.definitions.oracles, definitions: schema.definitions })
  const staleFeed = aged('nav', 4 * 86400 + 60)
  check('the block is the schema\'s, current and not', validate(b) && validate(stale) && validate(none) && validate({ ...b, feeds: [staleFeed] }), JSON.stringify(validate.errors))
  const reg = [{ issuer: 'coinbase', address: NVDA, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: 1.0005, multiplier_pending: null, supplied: true, paused: [], reference: { kind: 'nav_total_return', price_usd: 100, updated_at: new Date(NOW - 600e3).toISOString(), halted: null } }]
  const p = buildPassport({ address: NVDA, chainId: 8453, registry: reg, now: NOW, oracles: { reading, mono: null } })
  check('buildPassport carries it as `oracles`, against its own reference', p.oracles && p.oracles.feeds.find((x) => x.kind === 'nav').vs_reference.compared === true && !p.notes.includes('sequencer_not_up'))
  const pDown = buildPassport({ address: NVDA, chainId: 8453, registry: reg, now: NOW, oracles: { reading: { ...reading, oracles: { ...reading.oracles, sequencer: { answer: 1, started_at_s: NOW / 1000 - 60, refused: null } } }, mono: null } })
  check('...a sequencer that is down: the note sequencer_not_up', pDown.notes.includes('sequencer_not_up') && pDown.oracles.sequencer.state === 'down')
  const pRh = buildPassport({ address: NVDA, chainId: 8453, registry: reg, now: NOW })
  check('...no reader handed in: oracles null, and no note', pRh.oracles === null && !pRh.notes.includes('sequencer_not_up'))
  check('currentOf: an agreed reading of the right age is current', currentOf(reading, { now: NOW }).current === true)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
