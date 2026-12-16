// scripts/exam.mjs: the public exam. Once a day (.github/workflows/exam.yml) proofofstock.com is asked about every token
// whose right answer can be known WITHOUT it, and the report says how it did, with the inputs' hashes so anyone can
// rerun it: `node scripts/exam.mjs --out=exam`.
//
// The truth comes from the issuers' own APIs, read here, never from us. What "listed" means is the issuer's list, so
// agreeing with it is expected; the exam's weight is elsewhere: no false "listed" for a look-alike or a stranger, no
// real token called a fake, honest refusals, and evidence that reproduces.
//
// The set (README of the report says the same):
//   A  every token on each issuer's list                           -> listed: true (and minted false where Coinbase says no supply)
//   B  the look-alikes we flag this week (/api/impostors, 7-day window) -> listed: false, impostor set
//   C  strangers: the chains' own dollar and ETH tokens our pools pair with, and addresses derived from the date that
//      were never deployed                                          -> listed: false, impostor null
//   D  Base listed tokens asked on Robinhood Chain                  -> listed: false
// Asked 50 at a time through GET /verify?addresses=, paced under the public rate limit by the units the site charges.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { isEntryPoint } from './lib/invoked-directly.mjs'
import { addressesSha256 } from '../evm/core/stocks/list-proof.mjs'
import { readCoinbase } from '../evm/core/stocks/registries.mjs'

export const EXAM_VERSION = 1
// Coinbase's list is read the way the site reads it (evm/core/stocks/registries.mjs readCoinbase): every page, cursor by
// cursor, all or nothing; a full last page with no cursor is read again at a smaller page and kept only when both agree.
// Read as one page, a list of 500 or more could not be told from a cut one, so the exam refused it and stopped (15.12).
// The truth is the same set either way: its hash (addresses_sha256, sorted) does not depend on the pages.
const ISSUERS = Object.freeze({
  base: { issuer: 'coinbase', readAll: async (fetchImpl) => (await readCoinbase(fetchImpl, { chainId: 8453 })).map((r) => ({ address: r.address, minted: r.supplied })) },
  robinhood: { issuer: 'robinhood', url: 'https://api.robinhood.com/rhj/assets', read: (b) => (Array.isArray(b?.assets) ? b.assets.map((a) => (Array.isArray(a.deployments) ? a.deployments : []).find((d) => String(d.chainId) === '4663')?.contractAddress).filter((x) => x != null).map((x) => ({ address: String(x).toLowerCase(), minted: null })) : null) },
})
const PAIRED_FROM = { base: '0xb20000000000000000000078ee7ce2fe4908108c', robinhood: '0x322f0929c4625ed5bad873c95208d54e1c003b2d' }
// What the site charges a free client (apps/stocks-web.mjs limitGate): a call 1 unit, a passport 3, a batch of n addresses
// ⌈n/10⌉, at most FREE_MINUTE_DEFAULT units in any 60 seconds unless /api says the free minute is raised. Past it the site
// answers 402 (the pass's offer) or 429; a refused call costs nothing, so waiting the window out always lets it in again.
export const UNITS = Object.freeze({ call: 1, passport: 3, batch: (n) => Math.max(1, Math.ceil(n / 10)) })
export const FREE_MINUTE_DEFAULT = 60
// The exam spends at most this share of the free minute, so a slow clock or a call it did not count never tips it over.
export const MINUTE_SHARE = 0.8
// A call refused for the rate is asked again after the site's Retry-After (60 s without one), this many times in all.
export const RATE_TRIES = 3
// ...and the whole run waits at most this long for the rate, so a site that stays over the minute fails the run well
// inside the workflow's 20 minutes instead of being cut by its timeout with nothing said.
export const RATE_WAIT_MAX_MS = 8 * 60_000
// A run where more than half the set got no answer at all is no exam: it fails, and no report replaces the last one.
export const UNASKED_MAX_SHARE = 0.5

/** The free minute /api states (its "Free" tier), or null when the page does not say it plainly. */
export function freeMinuteOf (html) {
  const m = /class="ap-tier free"><span class="ap-tier-k">Free<\/span><b>(\d{1,4}) units<\/b>/.exec(String(html || ''))
  const n = m ? Number(m[1]) : NaN
  return Number.isInteger(n) && n >= 1 && n <= 600 ? n : null
}

/**
 * Spends units under a sliding minute: take(u) waits until the units of the last 61 s plus u fit the budget. Its clock
 * moves on by what it slept even when `now` does not (the tests' sleep returns at once), so it never spins.
 */
export function createPacer ({ perMinute = FREE_MINUTE_DEFAULT, now = Date.now, sleep, share = MINUTE_SHARE, windowMs = 61_000 } = {}) {
  const budget = Math.max(1, Math.floor(perMinute * share)), spent = []
  let ahead = -Infinity
  const clock = () => Math.max(now(), ahead)
  const wait = async (ms) => { const t = clock(); await sleep(ms); ahead = Math.max(ahead, t + ms) }
  return {
    budget,
    wait,
    async take (units) {
      for (;;) {
        while (spent.length && spent[0].at <= clock() - windowMs) spent.shift()
        const used = spent.reduce((a, x) => a + x.u, 0)
        if (!spent.length || used + units <= budget) { spent.push({ at: clock(), u: units }); return }
        await wait(Math.max(1, spent[0].at + windowMs - clock()))
      }
    },
  }
}
const retryAfterMs = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 1 && n <= 600 ? n * 1000 : 60_000 }

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const pct = (n, d) => (d ? Math.round((n / d) * 10000) / 100 : null)

/** Addresses no one deployed, derived from the day, so the set is reproducible and different each day. */
export function strangers (day, n = 10) {
  return Array.from({ length: n }, (_, i) => '0x' + sha(`proofofstock-exam-${day}-${i}`).slice(0, 40))
}

/**
 * @returns {Promise<object>} the report: { version, day, site, set: {...hashes, counts}, metrics, failures, timings }
 */
export async function runExam ({ site = 'https://proofofstock.com', fetchImpl = globalThis.fetch, now = Date.now, replays = 10, perMinute = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const S = site.replace(/\/+$/, '')
  const started = now(), day = new Date(started).toISOString().slice(0, 10)
  const get = async (url, init = {}) => {
    const t = now()
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(30_000), headers: { accept: 'application/json', 'user-agent': 'proofofstock-exam' }, ...init })
    return { status: r.status, body: await r.json().catch(() => null), ms: now() - t, retryAfter: r.headers?.get?.('retry-after') ?? null }
  }
  // The site, asked within the free minute: every call paced by its units, and a 402 or 429 (the minute is spent) waited
  // out and asked again, never scored. `rate: true` when it stayed refused.
  let pacer = null, rateRefusals = 0, rateWaited = 0
  const ask = async (url, units = UNITS.call) => {
    for (let k = 1; ; k++) {
      await pacer.take(units)
      const r = await get(url)
      if (r.status !== 402 && r.status !== 429) return r
      rateRefusals++
      const ms = retryAfterMs(r.retryAfter)
      if (k >= RATE_TRIES || rateWaited + ms > RATE_WAIT_MAX_MS) return { ...r, rate: true }
      rateWaited += ms
      await pacer.wait(ms)
    }
  }
  const failures = [], latencies = []
  const fail = (group, address, why) => failures.push({ group, address, why })

  // 1. The truth, from the issuers.
  const truth = {}
  // The exam names itself to the issuers too, whichever reader asks.
  const named = (url, init = {}) => fetchImpl(url, { ...init, headers: { ...(init.headers || {}), 'user-agent': 'proofofstock-exam' } })
  for (const [c, I] of Object.entries(ISSUERS)) {
    let list = null, why
    if (I.readAll) {
      try { list = await I.readAll(named) } catch (e) { why = String(e && e.message || e).slice(0, 200) }
    } else {
      const r = await get(I.url)
      list = r.status === 200 ? I.read(r.body) : null
      why = `HTTP ${r.status}`
    }
    if (!list) throw new Error(`${I.issuer} list could not be read (${why}); no exam without the truth`)
    truth[c] = { list, sha: addressesSha256(list) }
  }
  // The free minute, as /api states it (a page, not metered); the default when it does not say.
  let minute = Number.isInteger(perMinute) && perMinute > 0 ? perMinute : null
  if (minute == null) {
    try {
      const r = await fetchImpl(S + '/api', { signal: AbortSignal.timeout(30_000), headers: { accept: 'text/html', 'user-agent': 'proofofstock-exam' } })
      minute = r.status === 200 && typeof r.text === 'function' ? freeMinuteOf(await r.text()) : null
    } catch (_) { minute = null }
  }
  pacer = createPacer({ perMinute: minute ?? FREE_MINUTE_DEFAULT, now, sleep })
  // 2. The look-alikes we flag (B) and the paired tokens (C).
  const imp = (await ask(S + '/api/impostors')).body?.chains || {}
  const paired = {}
  for (const c of Object.keys(ISSUERS)) {
    const p = await ask(`${S}/api/passport?chain=${c}&address=${PAIRED_FROM[c]}`, UNITS.passport)
    paired[c] = p.body?.sources?.pools_counted?.paired_with_addresses || []
  }
  // 3. The set.
  const set = []
  for (const c of Object.keys(ISSUERS)) {
    for (const t of truth[c].list) set.push({ group: 'A', chain: c, address: t.address, expect: { listed: true, minted: t.minted } })
    for (const i of imp[c]?.items || []) set.push({ group: 'B', chain: c, address: String(i.address).toLowerCase(), expect: { listed: false, impostor: true } })
    for (const a of [...paired[c], ...strangers(day + c)]) set.push({ group: 'C', chain: c, address: String(a).toLowerCase(), expect: { listed: false, impostor: false } })
  }
  for (const t of truth.base.list.slice(0, 20)) set.push({ group: 'D', chain: 'robinhood', address: t.address, expect: { listed: false } })
  const setText = set.map((x) => `${x.group} ${x.chain} ${x.address}`).join('\n') + '\n'

  // 4. Ask, 50 at a time per chain, paced by units.
  // A batch is refused whole (503) when one address in it gets no verdict: a new listing held (listing-hold.mjs) names
  // itself in the body. That address is the refusal; the rest are asked again in batches of 10, which cost what the 50
  // did, so one held listing never refuses its 49 neighbours (16.12: they were, and the unpaced retries spent the minute).
  // The hold reasons of evm/core/stocks/listing-hold.mjs HOLD_REASONS, pinned here: a reason added later is not held.
  const HELD_BY_DESIGN = ['newly_listed', 'listing_burst', 'chain_unconfirmed']
  // ...and only for a token the issuer lists (group A): a held look-alike is a refusal the site should not have made.
  const issuerListed = new Set(set.filter((x) => x.group === 'A').map((x) => x.chain + x.address))
  // ...and only while the hold is young: one that names no start, starts in the future, or began over a week ago, is stuck, not by design.
  const heldRecently = (since) => { const t = Date.parse(since); return Number.isFinite(t) && t <= started + 10 * 60e3 && started - t <= 7 * 86400e3 }
  const answers = new Map(), proofs = {}
  let refusals = 0, heldRefusals = 0
  for (const c of Object.keys(ISSUERS)) {
    const addrs = [...new Set(set.filter((x) => x.chain === c).map((x) => x.address))]
    const queue = []
    for (let i = 0; i < addrs.length; i += 50) queue.push(addrs.slice(i, i + 50))
    while (queue.length) {
      const part = queue.shift()
      const r = await ask(`${S}/verify?chain=${c}&addresses=${part.join(',')}`, UNITS.batch(part.length))
      if (r.rate) continue
      latencies.push(r.ms)
      if (r.status === 503) {
        const named = typeof r.body?.address === 'string' && r.body.reason !== 'registry_unavailable' ? part.indexOf(r.body.address.toLowerCase()) : -1
        if (named >= 0) {
          // Held by design only when the site says so (held: true, evm/core/stocks/verify.mjs): a new listing waiting out its
          // window or its chain check. Any other named refusal (our mirror outage, a reason added later) is not held.
          refusals++; if (r.body.held === true && HELD_BY_DESIGN.includes(r.body.reason) && issuerListed.has(c + part[named]) && heldRecently(r.body.held_since)) heldRefusals++
          answers.set(c + part[named], { refused: true })
          const rest = part.filter((_, j) => j !== named)
          const tens = []
          for (let j = 0; j < rest.length; j += 10) tens.push(rest.slice(j, j + 10))
          queue.unshift(...tens)
          continue
        }
        refusals += part.length; for (const a of part) answers.set(c + a, { refused: true }); continue
      }
      if (r.status !== 200 || !Array.isArray(r.body?.results)) { for (const a of part) fail('?', a, `HTTP ${r.status}`); continue }
      proofs[c] = r.body.list_proof
      for (const x of r.body.results) answers.set(c + x.address, x)
    }
  }
  // 5. Score.
  const m = { false_listed: 0, false_not_listed: 0, real_called_fake: 0, lookalikes: 0, lookalikes_caught: 0, minted_wrong: 0, refused: refusals, refused_held: heldRefusals, not_listed_while_refusing: 0, asked: 0, unasked: 0, rate_refused: 0 }
  for (const x of set) {
    const a = answers.get(x.chain + x.address)
    // No answer at all: the free minute stayed spent, or the site failed (that one is a failure too, above).
    if (!a) { m.unasked++; continue }
    if (a.refused) continue
    m.asked++
    if (x.expect.listed && a.listed !== true) { m.false_not_listed++; fail(x.group, x.address, 'on the issuer list, answered not listed') }
    if (!x.expect.listed && a.listed === true) { m.false_listed++; fail(x.group, x.address, 'not on the issuer list, answered listed') }
    if (x.group === 'A' && a.impostor) { m.real_called_fake++; fail('A', x.address, 'issuer-listed, flagged as an impostor') }
    if (x.group === 'B') { m.lookalikes++; if (a.impostor) m.lookalikes_caught++; else fail('B', x.address, 'a flagged look-alike answered without impostor') }
    if (x.group === 'C' && a.impostor) fail('C', x.address, 'a stranger flagged as an impostor')
    if (x.group === 'A' && x.chain === 'base' && x.expect.minted != null && a.minted !== x.expect.minted) { m.minted_wrong++; fail('A', x.address, `minted ${a.minted}, the issuer says ${x.expect.minted}`) }
    if (x.group === 'D' && !a.listed_on_other_chain) fail('D', x.address, 'listed on Base, not said when asked on Robinhood Chain')
  }
  // 6. Evidence: the list proofs against the truth, and price evidence replayed.
  const listProof = Object.fromEntries(Object.keys(ISSUERS).map((c) => [c, { ours: proofs[c]?.addresses_sha256 ?? null, issuer: truth[c].sha, match: proofs[c]?.addresses_sha256 === truth[c].sha }]))
  const replay = { tried: 0, onchain: 0, same_bytes: 0, none: 0 }
  for (const t of truth.base.list.filter((x) => x.minted).slice(0, replays)) {
    const p = await ask(`${S}/api/passport?chain=base&address=${t.address}`, UNITS.passport)
    const e = p.body?.latest?.price_evidence
    if (!e) continue
    replay.tried++
    if (e.evidence !== 'onchain') { replay.none++; continue }
    replay.onchain++
    const call = await get(e.rpc, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'proofofstock-exam' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: e.multicall, data: e.calldata }, '0x' + Number(e.block_number).toString(16)] }) })
    if (call.body?.result === e.return_data) replay.same_bytes++; else fail('price', t.address, `evidence at block ${e.block_number} did not replay`)
  }
  m.rate_refused = rateRefusals
  const sorted = [...latencies].sort((a, b) => a - b)
  const q = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null)
  const counts = Object.fromEntries(['A', 'B', 'C', 'D'].map((g) => [g, set.filter((x) => x.group === g).length]))
  return {
    version: EXAM_VERSION, day, site: S, started_at: new Date(started).toISOString(), finished_at: new Date(now()).toISOString(),
    set: { counts, sha256: sha(setText), issuer_list_sha256: Object.fromEntries(Object.entries(truth).map(([c, t]) => [c, t.sha])) },
    metrics: { ...m, lookalikes_caught_pct: pct(m.lookalikes_caught, m.lookalikes), list_proof: listProof, price_evidence: replay, verify_ms: { p50: q(0.5), p95: q(0.95), batches: latencies.length } },
    failures: failures.slice(0, 200), failures_total: failures.length,
    _set: setText,
  }
}

const setSize = (r) => Object.values(r.set.counts).reduce((a, b) => a + b, 0)
/** Whether most of the set got no answer: then the run is no exam and publishes nothing. */
export function tooFewAsked (r) {
  const n = setSize(r)
  return !n || r.metrics.unasked > n * UNASKED_MAX_SHARE
}

/** The report in words, for people: what was asked, what came back, what failed. */
export function reportMarkdown (r) {
  const m = r.metrics, lp = m.list_proof, pe = m.price_evidence
  const yes = (b) => (b ? 'yes' : '**no**')
  return [
    `# Proof of Stock exam, ${r.day}`, '',
    `Asked ${r.site} about ${Object.values(r.set.counts).reduce((a, b) => a + b, 0)} tokens whose right answer comes from the issuers, not from us. Set SHA-256 \`${r.set.sha256}\`; rerun with \`node scripts/exam.mjs\`.`, '',
    '| Check | Result | Target |', '|---|---|---|',
    `| False "listed" (look-alikes, strangers, wrong chain) | ${m.false_listed} | 0 |`,
    `| False "not listed" (tokens on the issuer list) | ${m.false_not_listed} | 0 |`,
    `| A real token called a fake | ${m.real_called_fake} | 0 |`,
    `| Look-alikes of the week flagged | ${m.lookalikes_caught} of ${m.lookalikes} | all |`,
    `| Coinbase "minted" agrees with total_supply | ${m.minted_wrong ? m.minted_wrong + ' wrong' : 'all'} | all |`,
    `| Refused ("registry unavailable", or a new listing held) | ${m.refused} | honest when it happens |`,
    ...(m.unasked ? [`| Not asked (the free minute stayed spent, or the site failed) | ${m.unasked} | 0 |`] : []),
    `| Base list_proof equals the hash of Coinbase's list | ${yes(lp.base?.match)} | yes |`,
    `| Robinhood list_proof equals the hash of Robinhood's list | ${yes(lp.robinhood?.match)} | yes |`,
    `| Price evidence replayed on chain, same bytes | ${pe.same_bytes} of ${pe.onchain} on-chain (${pe.none} aggregator-only) | all on-chain |`,
    `| /verify batch latency p50 / p95 | ${m.verify_ms.p50} / ${m.verify_ms.p95} ms | reported as is |`, '',
    `Set: A ${r.set.counts.A} issuer-listed, B ${r.set.counts.B} look-alikes flagged this week, C ${r.set.counts.C} strangers, D ${r.set.counts.D} asked on the other chain.`, '',
    r.failures_total ? `## Failures (${r.failures_total})\n\n` + r.failures.map((f) => `- ${f.group} \`${f.address}\`: ${f.why}`).join('\n') : 'No failures.', '',
    'Listed agrees with the issuer by definition; the weight of this exam is in the look-alikes, the honest refusals and the evidence. Found a wrong verdict? hello@proofofstock.com', '',
  ].join('\n')
}

if (isEntryPoint(import.meta.url)) {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const out = arg('out') || 'exam'
  const r = await runExam({ site: arg('site') || 'https://proofofstock.com' })
  if (tooFewAsked(r)) {
    // No report: the last good one stays the site's, the run fails, and stp-health's exam:failed says so.
    console.error(`the exam got no answer for ${r.metrics.unasked} of ${setSize(r)} tokens (${r.metrics.rate_refused} call(s) refused for the rate): no report`)
    process.exit(1)
  }
  fs.mkdirSync(out, { recursive: true })
  const { _set, ...report } = r
  fs.writeFileSync(path.join(out, `${r.day}.json`), JSON.stringify(report, null, 1) + '\n')
  fs.writeFileSync(path.join(out, `${r.day}.set.txt`), _set)
  fs.writeFileSync(path.join(out, `${r.day}.md`), reportMarkdown(r))
  fs.writeFileSync(path.join(out, 'latest.json'), JSON.stringify(report, null, 1) + '\n')
  fs.writeFileSync(path.join(out, 'README.md'), reportMarkdown(r))
  console.log(reportMarkdown(r))
  const hard = r.metrics.false_listed + r.metrics.false_not_listed + r.metrics.real_called_fake
  if (hard) process.exit(1)
}
