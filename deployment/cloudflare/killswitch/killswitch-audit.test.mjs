// deployment/cloudflare/killswitch/killswitch-audit.test.mjs: two blind spots of the kill switch the security audit of
// 08.12 found, on synthetic lists.
//   A4: it read only Coinbase's and Robinhood's lists, so our server saying "listed by Ondo" for an address Ondo does
//       not list never tripped it. It now reads Ondo's own list on Robinhood Chain and compares the Ondo list_proof our
//       server answers with, like any issuer's.
//   A5: it never read a look-alike output, so our denylist naming the issuer's own contract never tripped it. It now
//       reads /denylist.json, and an entry on any issuer's current list for GRACE_MS or longer is a problem; a new
//       listing within the grace, or a denylist our server refuses (503), is not.
//
// Run: node deployment/cloudflare/killswitch/killswitch-audit.test.mjs
import { observe, decide, addressesSha256, CONFIG, GRACE_MS, WARMUP_MS, PERSIST_EVERY_MS } from './logic.mjs'
import { ONDO_ADDRESSES_URL } from '../../../evm/core/stocks/registries.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const B = (n) => CONFIG.chains.base.prefix + n.toString(16).padStart(18, '0')
const R = (n) => '0x' + n.toString(16).padStart(40, '0')
const O = (n) => '0x' + 'ab' + n.toString(16).padStart(38, '0')
const PROBE_B = CONFIG.chains.base.probe, PROBE_R = CONFIG.chains.robinhood.probe
const SITE = CONFIG.site, COM = 'https://proofofstock.com'
const CSV_URL = 'https://www.dropbox.com/scl/fi/abc/EXTERNAL-Ondo-GM-Tokens.csv?rlkey=k1&st=s1&dl=1'
const res = (status, body) => ({ status, ok: status === 200, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) })
const T0 = Date.parse('2026-12-08T12:00:00Z'), MIN = 60e3

async function world ({ coinbase = [PROBE_B, B(1)], robinhood = [PROBE_R, R(1)], ondo = [O(1), O(2)], oursOndo = null, denylist = [], denylistStatus = 200, ondoDown = false } = {}) {
  const ourOndo = oursOndo || ondo
  const sha = { b: await addressesSha256(coinbase), c: await addressesSha256(robinhood), d: await addressesSha256(ourOndo) }
  const csv = ['Name,Symbol,Robinhood Chain Deployed Address,Stock Ticker,ISIN', ...ondo.map((a, i) => `T${i} (Ondo),T${i}on,${a},T${i},US000000000${i}`)].join('\n') + '\n'
  const fetchImpl = async (url, init = {}) => {
    const s = String(url), u = new URL(s)
    if (u.host === 'api.coinbase.com') return res(200, { tokens: coinbase.map((a) => ({ contract_address: a })) })
    if (u.host === 'api.robinhood.com') return res(200, { assets: robinhood.map((a) => ({ deployments: [{ chainId: 4663, contractAddress: a }] })) })
    if (s === ONDO_ADDRESSES_URL) return ondoDown ? res(503, '') : res(200, `# Addresses\n[the list](${CSV_URL.replace('&dl=1', '&dl=0').replace(/&/g, '\\&')})\n`)
    if (u.host === 'www.dropbox.com') return res(200, csv)
    if (u.origin !== SITE && u.origin !== COM) return res(404, {})
    if (u.pathname === '/verify') {
      const chain = u.searchParams.get('chain'), a = u.searchParams.get('address')
      const proof = (k) => ({ stale: false, addresses_sha256: sha[k], addresses_url: `${u.origin}/api/list/${'a'.repeat(63)}${k}/addresses` })
      if (chain === 'base') return res(200, { listed: coinbase.includes(a), issuer: 'coinbase', address: a, list_proof: proof('b') })
      // The primary list answers first, as on our server: an address on both lists is answered as Robinhood's.
      if (robinhood.includes(a)) return res(200, { listed: true, issuer: 'robinhood', address: a, list_proof: proof('c') })
      if (ourOndo.includes(a)) return res(200, { listed: true, issuer: 'ondo', address: a, list_proof: proof('d') })
      return res(200, { listed: robinhood.includes(a), issuer: 'robinhood', address: a, list_proof: proof('c') })
    }
    const lists = { b: coinbase, c: robinhood, d: ourOndo }
    const m = u.pathname.match(/([bcd])\/addresses$/)
    if (m) return res(200, lists[m[1]].map((a) => a + '\n').join(''))
    if (u.pathname === '/denylist.json') return denylistStatus === 200 ? res(200, { format: 'x', entries: denylist }) : res(denylistStatus, { error: 'could not be checked' })
    return res(404, {})
  }
  return { fetchImpl }
}
const warm = (extra = {}) => ({ strikes: {}, first_run_at: T0 - WARMUP_MS - 10 * MIN, ...extra })
async function runs (prev, w, times) {
  let s = prev, tripped = false
  const out = []
  for (const t of times) { const r = decide(s, await observe({ fetchImpl: w.fetchImpl, random: () => 0 }), t, undefined, { tripped }); s = r.state; tripped = tripped || Boolean(r.trip); out.push(r) }
  return out
}
const kinds = (r) => r.state.last_problems.map((p) => `${p.chain} ${p.kind} ${p.address || ''}`.trim())

console.log('A4: Ondo\'s own list on Robinhood Chain')
{
  const clean = await runs(warm(), await world(), [T0, T0 + MIN])
  check('a clean world: Ondo\'s list is read and compared, no problem, no trip', clean.every((r) => !r.trip && r.state.last_problems.length === 0) && clean[1].state.strikes['robinhood:ondo'] === 0 && !clean[1].state.last_unknown.some((x) => x.startsWith('robinhood:ondo:')), JSON.stringify(clean[1].state.last_unknown))
  // Our server's Ondo list holds a foreign address Ondo does not list, on our list for longer than the grace.
  const F = O(0xf00)
  const oursSeen = { 'robinhood:ondo': { [O(1)]: T0 - 2 * GRACE_MS, [O(2)]: T0 - 2 * GRACE_MS, [F]: T0 - 2 * GRACE_MS } }
  const lie = await runs(warm({ ours_seen: oursSeen }), await world({ oursOndo: [O(1), O(2), F] }), [T0, T0 + MIN])
  check('our server calling a foreign address listed by Ondo trips the switch', lie[1].trip !== null && kinds(lie[1]).includes(`robinhood:ondo not_on_issuer_list ${F}`), JSON.stringify(kinds(lie[1])))
  const down = await runs(warm({ ours_seen: oursSeen }), await world({ oursOndo: [O(1), O(2), F], ondoDown: true }), [T0, T0 + MIN])
  check('Ondo\'s list unreadable: that unit is unknown, never a mismatch', down.every((r) => !r.trip) && down[1].state.last_unknown.some((x) => x.startsWith("robinhood:ondo: ")) && !down[1].state.last_problems.length, JSON.stringify(down[1].state.last_unknown))
  check('a Robinhood probe answered by Ondo\'s list is not taken for Robinhood\'s list', clean[1].state.strikes.robinhood === 0)
  // An address on both lists is answered as Robinhood's, with Robinhood's list_proof. Compared against Ondo's list, that
  // whole list would read as "not on Ondo's list" and trip the switch on a clean server.
  const both = await runs(warm({ ours_seen: { 'robinhood:ondo': { [R(1)]: T0 - 2 * GRACE_MS, [PROBE_R]: T0 - 2 * GRACE_MS } } }), await world({ ondo: [R(1), O(2)] }), [T0, T0 + MIN])
  check('an Ondo probe answered with another issuer\'s list is skipped, never compared with Ondo\'s list', both.every((r) => !r.trip && !r.state.last_problems.some((p) => p.chain.startsWith('robinhood:ondo'))), JSON.stringify(kinds(both[1])))
}

console.log('A5: a look-alike we publish that an issuer lists')
{
  const entry = (chain, address) => ({ chain, address, kind: 'registry_symbol' })
  const own = await runs(warm(), await world({ denylist: [entry('base', B(1))] }), [T0, T0 + GRACE_MS + MIN, T0 + GRACE_MS + 2 * MIN])
  check('the issuer\'s own contract on our denylist: no problem within the grace (we drop a new listing within minutes)', !own[0].trip && own[0].state.last_problems.length === 0 && own[0].state.lookalike_seen.base[B(1)] === T0)
  check('...past the grace, run after run, it trips the switch', own[2].trip !== null && kinds(own[2]).includes(`base lookalike_on_issuer_list ${B(1)}`), JSON.stringify(kinds(own[2])))
  const ondoOwn = await runs(warm(), await world({ denylist: [entry('robinhood', O(2))] }), [T0, T0 + GRACE_MS + MIN, T0 + GRACE_MS + 2 * MIN])
  check('an Ondo token on our Robinhood denylist trips it too, through Ondo\'s list', ondoOwn[2].trip !== null && kinds(ondoOwn[2]).includes(`robinhood:ondo lookalike_on_issuer_list ${O(2)}`), JSON.stringify(kinds(ondoOwn[2])))
  const gone = await runs(warm(), await world({ denylist: [entry('base', B(1))] }), [T0])
  const after = decide(gone[0].state, await observe({ fetchImpl: (await world({ denylist: [] })).fetchImpl, random: () => 0 }), T0 + MIN)
  check('an entry our server dropped is forgotten: its grace does not carry over to a later listing', !after.state.lookalike_seen.base[B(1)], JSON.stringify(after.state.lookalike_seen.base))
  const fake = await runs(warm(), await world({ denylist: [entry('base', B(0xbad))] }), [T0, T0 + GRACE_MS + MIN, T0 + GRACE_MS + 2 * MIN])
  check('a look-alike no issuer lists is no problem', fake.every((r) => !r.trip && r.state.last_problems.length === 0))
  const refused = await runs(warm({ lookalike_seen: { base: { [B(1)]: T0 - 2 * GRACE_MS } } }), await world({ denylistStatus: 503 }), [T0, T0 + MIN])
  check('a denylist our server refuses (503) is no problem, and keeps what was known', refused.every((r) => !r.trip) && refused[1].state.lookalike_seen.base[B(1)] === T0 - 2 * GRACE_MS)
  const quiet = await runs(warm(), await world(), [T0, T0 + MIN, T0 + 2 * MIN])
  check('a quiet world writes no more often than before', !quiet[1].persist && !quiet[2].persist && PERSIST_EVERY_MS > 2 * MIN, JSON.stringify(quiet.map((r) => r.persist)))
}

console.log('the subrequest budget')
{
  // Workers allow 50 subrequests a run on the free plan. Ondo's two reads, its unit's probes and the denylist on each
  // host must still fit, the worst case being every random probe failing on every unit.
  const count = async (w, wrap = (f) => f) => { let n = 0; const f = wrap(w.fetchImpl); await observe({ fetchImpl: async (u, i) => { n++; return f(u, i) }, random: Math.random }); return n }
  const quiet = await count(await world())
  const many = await world({ coinbase: Array.from({ length: 10 }, (_, i) => B(i + 1)), robinhood: Array.from({ length: 10 }, (_, i) => R(i + 1)), ondo: Array.from({ length: 10 }, (_, i) => O(i + 1)) })
  const worst = await count(many, (f) => async (u, i) => (new URL(String(u)).pathname === '/verify' ? res(500, {}) : f(u, i)))
  check('a run on both hosts, Ondo and the denylist included, stays under 50 subrequests, even trying every probe', quiet < 50 && worst < 50, quiet + ' / ' + worst)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
