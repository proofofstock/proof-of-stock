// deployment/cloudflare/killswitch/logic.mjs: the kill switch's decision, pure (owner, 25.11). It runs in a Cloudflare
// Worker in front of proofofstock.xyz and proofofstock.com (worker.mjs), so it stands outside our host: a host that was broken into cannot
// switch it off.
//
// Once a minute it reads, for each chain, two things that do not pass through each other:
//   - the issuer's own list, straight from the issuer's API (Coinbase on Base, page by page; Robinhood on its chain);
//   - the list our server says it decides against: /verify on a token drawn at random from the issuer's own list, its
//     list_proof, and the addresses at list_proof.addresses_url, which must hash to list_proof.addresses_sha256.
// It also asks our server about a known look-alike, which must never come back listed.
// Since the security audit of 08.12 it also reads Ondo's own list on Robinhood Chain (A4), compared like an issuer's
// list against the Ondo list_proof our server answers with; and our /denylist.json (A5): a look-alike we publish that
// is on any issuer's current list, for GRACE_MS or longer, is a problem, the other way round from a false "listed".
//
// THE RULE, fixed before it ever ran (revised after outside review, 25.11):
//   A problem is something that would let an agent buy what the issuer does not list:
//     - an address we call listed that is not on the issuer's current list, was not on it at any read in the last
//       GRACE_MS, and has been on our list for GRACE_MS or longer (a listing we saw before the switch did is not one);
//     - on Base, an address we call listed without the pinned issuer prefix;
//     - our addresses not hashing to the list_proof that names them, or a list_proof pointing elsewhere;
//     - the known look-alike answered as listed;
//     - an address on our denylist that is on the issuer's current list (Ondo's too, on its chain), and has been on
//       it at every run for GRACE_MS or longer (our server drops a new listing within minutes; the grace covers that).
//   Never a problem, by design:
//     - the issuer listing an address we do not have yet (we are behind, and "not listed" refuses a buy);
//     - our server down, slow, answering 5xx, or saying its own list is stale (list_proof.stale): that chain is
//       "unknown" for the run;
//     - the issuer's API down, slow, rate-limited, malformed or empty: "unknown" too, never a mismatch.
//   STRIKES ARE PER CHAIN. STRIKES_TO_TRIP runs in a row with a problem on one chain trip the switch. A run in which a
//   chain was not compared leaves that chain's strikes as they were: only a clean comparison clears them (a server
//   that lied every other minute used to reset them, outside review 25.11).
//   OUR SIDE UNKNOWN WHILE THE ISSUER IS READABLE, for UNKNOWN_ALERT_MS in a row, alerts (once). It does not
//   trip: a server that is down fails closed already. It is how a server that hides from the switch is seen.
//   The switch never re-arms itself. For WARMUP_MS after the first run (or a reset) it counts but does not trip.
//
// ⚠ WHAT IT CANNOT SEE. A server that lies about one address only in /verify while serving a clean list: the guard
// (0.3.0) checks the issuer itself for that. And a server can tell the switch's requests apart (Cloudflare marks a
// Worker's subrequests with a CF-Worker header); the random probe and the unknown-streak alert make hiding costly, not
// impossible. deployment/KILLSWITCH.md says so.
// ⚠ IT WRITES LITTLE. Workers KV on the free plan takes 1,000 writes a day. The state is written only when what it
// decides on changed, or every PERSIST_EVERY_MS; the trip is one write of its own key, never overwritten.

import { readOndo } from '../../../evm/core/stocks/registries.mjs'

export const GRACE_MS = 20 * 60e3
export const WARMUP_MS = GRACE_MS
export const STRIKES_TO_TRIP = 2
export const UNKNOWN_ALERT_MS = 10 * 60e3
export const SEEN_KEEP_MS = 24 * 3600e3
export const SEEN_REFRESH_MS = 15 * 60e3
export const PERSIST_EVERY_MS = 15 * 60e3
export const MAX_PROBLEMS_KEPT = 5
export const PROBE_TRIES = 3
export const ISSUER_MAX_PAGES = 5
/** A user-agent that does not name the switch. */
export const USER_AGENT = 'Mozilla/5.0 (compatible)'
const ADDRESS = /^0x[0-9a-f]{40}$/

export const CONFIG = Object.freeze({
  // The host the switch probes. Both of our hosts reach the same backend, so one probe is enough.
  site: 'https://proofofstock.xyz',
  // Our hosts (docs/domain-move-tz.md step D). Each is probed for itself (unitsOf), and a list_proof on either is ours:
  // when the canonical origin flips to .com, a probe of .xyz is answered with a .com addresses_url, and that must be
  // compared, not taken for a proof pointing elsewhere (which would trip the switch on the flip itself).
  origins: Object.freeze(['https://proofofstock.xyz', 'https://proofofstock.com']),
  chains: Object.freeze({
    base: Object.freeze({
      issuer: 'coinbase',
      probe: '0xb20000000000000000000078ee7ce2fe4908108c', // NVDAc: the last fallback when no random probe answers
      knownFake: '0x02ecff464a843629b63b8462e42ffc35e38bb384', // a copy of SNDKc, the canary's look-alike
      prefix: '0xb200000000000000000000', // every Coinbase stock token (the guard pins the same)
    }),
    robinhood: Object.freeze({
      issuer: 'robinhood',
      probe: '0x322f0929c4625ed5bad873c95208d54e1c003b2d', // TSLA
      knownFake: null,
      prefix: null, // Robinhood's addresses share no start
    }),
    // Ondo's own list on Robinhood Chain (security audit, 08.12, A4): our server answers "listed by Ondo" from it, so
    // the switch reads it too. No fixed probe: the probes are drawn from Ondo's list as read.
    'robinhood:ondo': Object.freeze({
      chain: 'robinhood',
      issuer: 'ondo',
      probe: null,
      knownFake: null,
      prefix: null,
    }),
  }),
})

const COINBASE = 'https://api.coinbase.com/v1/tokenized-stocks?page_size=500'
export const ISSUERS = Object.freeze({
  coinbase: { url: COINBASE, page: (b) => (Array.isArray(b?.tokens) ? { addresses: b.tokens.map((t) => t.contract_address), next: b.next_page_token ? String(b.next_page_token) : null } : null), pageUrl: (t) => COINBASE + '&page_token=' + encodeURIComponent(t) },
  robinhood: { url: 'https://api.robinhood.com/rhj/assets', page: (b) => (Array.isArray(b?.assets) ? { addresses: b.assets.map((a) => (Array.isArray(a.deployments) ? a.deployments : []).find((d) => String(d.chainId) === '4663')?.contractAddress).filter((x) => x != null), next: null } : null) },
  // A CSV behind a page that links it: read as our server reads it (evm/core/stocks/registries.mjs readOndo), with
  // every one of its refusals (no link, two links, HTML, a malformed row) an "unknown", never a list.
  ondo: { read: (fetchImpl) => readOndo(fetchImpl, { chainId: 4663 }) },
})

/** SHA-256 hex of addresses as list_proof hashes them: lowercase, sorted bytewise, each line ending in "\n". */
export async function addressesSha256 (addresses) {
  const text = addresses.map((a) => String(a).toLowerCase()).sort().map((a) => a + '\n').join('')
  const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

// Our own server is asked with redirect: 'manual' (outside review of #275): a list URL on our host that redirected to a
// clean copy of the issuer's list elsewhere would otherwise compare clean. A redirect is seen as one, never followed.
async function get (fetchImpl, url, timeoutMs, kind = 'json', redirect = 'follow') {
  try {
    const r = await fetchImpl(url, { headers: { accept: kind === 'json' ? 'application/json' : 'text/plain', 'user-agent': USER_AGENT }, redirect, signal: AbortSignal.timeout(timeoutMs) })
    if (r.status !== 200) return { ok: false, status: r.status || 'opaque redirect', redirected: !(r.status >= 100) || (r.status >= 300 && r.status < 400) }
    return { ok: true, body: kind === 'json' ? await r.json() : await r.text() }
  } catch (e) { return { ok: false, status: 'error' } }
}

/** The issuer's list now, every page: { state: 'ok', addresses } or { state: 'unknown', why }. Never throws. */
export async function readIssuer (issuer, { fetchImpl, timeoutMs = 15000 }) {
  const recipe = ISSUERS[issuer]
  if (recipe.read) {
    try {
      const recs = await recipe.read((url, init = {}) => fetchImpl(url, { ...init, headers: { ...(init.headers || {}), 'user-agent': USER_AGENT } }))
      const out = recs.map((r) => String(r.address).toLowerCase()).filter((a) => ADDRESS.test(a))
      return out.length ? { state: 'ok', addresses: out } : { state: 'unknown', why: `issuer ${issuer} list empty` }
    } catch (e) { return { state: 'unknown', why: `issuer ${issuer} list unreadable` } }
  }
  const out = []
  let url = recipe.url
  for (let i = 0; i < ISSUER_MAX_PAGES; i++) {
    const g = await get(fetchImpl, url, timeoutMs)
    if (!g.ok) return { state: 'unknown', why: `issuer ${issuer} answered ${g.status}` }
    const pg = recipe.page(g.body)
    if (!pg) return { state: 'unknown', why: `issuer ${issuer} list unreadable` }
    out.push(...pg.addresses)
    if (!pg.next) return out.length ? { state: 'ok', addresses: out.map((a) => String(a).toLowerCase()) } : { state: 'unknown', why: `issuer ${issuer} list empty` }
    url = recipe.pageUrl(pg.next)
  }
  return { state: 'unknown', why: `issuer ${issuer} list longer than ${ISSUER_MAX_PAGES} pages` }
}

/** Whether a URL is on one of our hosts: https, no credentials, no port, the exact origin (never a prefix of it). */
export function onOurHost (url, origins) {
  let u
  try { u = new URL(String(url)) } catch (_) { return false }
  return u.protocol === 'https:' && !u.username && !u.password && origins.includes(u.origin)
}
/**
 * What our server says now, for one chain. The probe is drawn at random from the issuer's own list (up to PROBE_TRIES),
 * then the fixed one: a server cannot answer a fixed probe honestly and lie to the rest. { state: 'unknown' } when
 * nothing usable came back (never a problem).
 */
export async function readOurs (chain, cfg, { fetchImpl, site, origins = [site], issuerAddresses = null, random = Math.random, timeoutMs = 15000 }) {
  const pool = (issuerAddresses || []).filter((a) => ADDRESS.test(a))
  const probes = []
  for (let i = 0; i < PROBE_TRIES && pool.length; i++) probes.push(pool[Math.floor(random() * pool.length)])
  if (cfg.probe) probes.push(cfg.probe)
  let v = null, why = 'no probe answered with a list'
  for (const probe of probes) {
    const g = await get(fetchImpl, `${site}/verify?chain=${chain}&address=${probe}`, timeoutMs, 'json', 'manual')
    if (!g.ok || !g.body || typeof g.body !== 'object') { why = `our /verify answered ${g.status}`; continue }
    const p = g.body.list_proof
    if (g.body.listed !== true || !p || !p.addresses_url || !/^[0-9a-f]{64}$/.test(String(p.addresses_sha256))) { why = 'our probe answer carries no list to compare'; continue }
    // The list_proof of another issuer's list is not this one's (Ondo's beside Robinhood's on one chain).
    if (g.body.issuer != null && g.body.issuer !== cfg.issuer) { why = `our probe answer is listed by ${String(g.body.issuer).slice(0, 20)}, not ${cfg.issuer}`; continue }
    if (p.stale === true) return { state: 'unknown', why: 'our server says its issuer list is stale' }
    v = g.body; break
  }
  if (!v) return { state: 'unknown', why }
  const p = v.list_proof
  if (!onOurHost(p.addresses_url, origins)) return { state: 'ok', listed: [], problems: [{ kind: 'proof_elsewhere', detail: `list_proof points outside ${origins.join(', ')}` }] }
  const a = await get(fetchImpl, p.addresses_url, timeoutMs, 'text', 'manual')
  if (a.redirected) return { state: 'ok', listed: [], problems: [{ kind: 'proof_redirect', detail: `our list at the list_proof's URL answered ${a.status}, a redirect` }] }
  if (!a.ok) return { state: 'unknown', why: `our list answered ${a.status}` }
  const listed = String(a.body).split('\n').map((s) => s.trim().toLowerCase()).filter(Boolean)
  const problems = []
  if (!listed.every((x) => ADDRESS.test(x))) problems.push({ kind: 'proof_malformed', detail: 'our list holds something that is not an address' })
  else if (await addressesSha256(listed) !== p.addresses_sha256) problems.push({ kind: 'proof_mismatch', detail: 'our list does not hash to the list_proof that names it' })
  if (cfg.knownFake) {
    const f = await get(fetchImpl, `${site}/verify?chain=${chain}&address=${cfg.knownFake}`, timeoutMs, 'json', 'manual')
    if (f.ok && f.body && f.body.listed === true) problems.push({ kind: 'known_fake_listed', address: cfg.knownFake, detail: 'the known look-alike is answered as listed' })
  }
  return { state: 'ok', listed, problems }
}

/**
 * What the switch judges: each chain on each of our hosts (outside review of #275). nginx passes Host on, so a server
 * that was broken into could answer .xyz honestly and lie on .com: each host is probed for itself, and keeps its own
 * strikes. The first host's units keep the plain chain name ("base"), so a state written before stays valid; another
 * host's are "<chain>@<host>". One trip blocks every route on every host.
 */
export function unitsOf (config = CONFIG) {
  const hosts = config.origins || [config.site]
  const out = []
  hosts.forEach((site, i) => { for (const [name, cfg] of Object.entries(config.chains)) out.push({ key: i === 0 ? name : `${name}@${new URL(site).host}`, name, chain: cfg.chain || name, cfg, site }) })
  return out
}

/** One run's readings, for every chain on every host: the issuers first, so each host is probed with the issuer's own tokens. */
export async function observe ({ fetchImpl = globalThis.fetch, config = CONFIG, timeoutMs = 15000, random = Math.random } = {}) {
  const issuers = {}
  for (const [name, cfg] of Object.entries(config.chains)) issuers[name] = await readIssuer(cfg.issuer, { fetchImpl, timeoutMs })
  const out = {}, lookalikes = {}
  for (const u of unitsOf(config)) {
    const issuer = issuers[u.name]
    const ours = await readOurs(u.chain, u.cfg, { fetchImpl, site: u.site, origins: config.origins || [config.site], timeoutMs, random, issuerAddresses: issuer.state === 'ok' ? issuer.addresses : null })
    if (!(u.site in lookalikes)) lookalikes[u.site] = await readLookalikes({ fetchImpl, site: u.site, timeoutMs })
    const l = lookalikes[u.site]
    out[u.key] = { issuer, ours, lookalikes: l.state === 'ok' ? (l.byChain[u.chain] || []) : null }
  }
  return out
}

/**
 * Our published look-alikes, per chain, from /denylist.json (A5): { state: 'ok', byChain } or { state: 'unknown' }. A
 * 503 (a list our server could not check) is unknown, never a problem. Asked with redirect: 'manual', as our lists are.
 */
export async function readLookalikes ({ fetchImpl, site, timeoutMs = 15000 }) {
  const g = await get(fetchImpl, `${site}/denylist.json`, timeoutMs, 'json', 'manual')
  if (!g.ok || !g.body || !Array.isArray(g.body.entries)) return { state: 'unknown', why: `our denylist answered ${g.status ?? 'no list'}` }
  const byChain = {}
  for (const e of g.body.entries) {
    const a = String(e && e.address || '').toLowerCase()
    if (!ADDRESS.test(a) || typeof e.chain !== 'string') continue
    ;(byChain[e.chain] ||= []).push(a)
  }
  return { state: 'ok', byChain }
}

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})

/**
 * The decision. Pure. Returns the new state, whether it should be written (`persist`), a trip to record once (`trip`),
 * and alert lines. The trip itself lives in its own key (worker.mjs); `state.tripped` only mirrors it.
 * state: { strikes: {chain: n}, unknown_since: {chain: ms|null}, unknown_alerted: {chain: bool}, first_run_at, seen: {chain:
 * {address: ms}}, ours_seen: {chain: {address: ms}}, last_problems, last_unknown, last_run_at, written_at, tripped }
 */
export function decide (prev, obs, now, config = CONFIG, { tripped = false } = {}) {
  const p = obj(prev)
  const units = unitsOf(config)
  const chains = units.map((u) => u.key)
  const seen = {}, oursSeen = {}, strikes = {}, unknownSince = {}, unknownAlerted = {}, lookSeen = {}
  const problems = [], unknown = [], alerts = []
  for (const c of chains) {
    // The issuer's addresses, refreshed only every SEEN_REFRESH_MS so the state does not change every minute.
    const old = obj(obj(p.seen)[c])
    seen[c] = {}
    for (const [a, t] of Object.entries(old)) if (Number.isFinite(t) && now - t <= SEEN_KEEP_MS) seen[c][a] = t
    const iss = obs[c] && obs[c].issuer
    // All of a chain's addresses are stamped together: when one is new or due, every address on the list is stamped now.
    // Stamped one by one, each address kept its own phase, every phase was a write each SEEN_REFRESH_MS, and a dozen
    // phases passed the free plan's 1,000 writes a day, after which the switch could neither count nor trip (outside
    // review, 30.11).
    if (iss && iss.state === 'ok' && Array.isArray(iss.addresses) && iss.addresses.some((a) => !(a in seen[c]) || now - seen[c][a] >= SEEN_REFRESH_MS)) for (const a of iss.addresses) seen[c][a] = now
    // When each address first showed on OUR list, so a listing we saw before the switch did is given its grace.
    const os = obj(obj(p.ours_seen)[c])
    oursSeen[c] = {}
    const ours = obs[c] && obs[c].ours
    if (ours && ours.state === 'ok') for (const a of ours.listed) oursSeen[c][a] = Number.isFinite(os[a]) ? os[a] : now
    else for (const [a, t] of Object.entries(os)) if (Number.isFinite(t)) oursSeen[c][a] = t
  }
  for (const { key: c, cfg } of units) {
    const o = obs[c] || {}
    const ours = o.ours || { state: 'unknown', why: 'not read' }, iss = o.issuer || { state: 'unknown', why: 'not read' }
    const mine = []
    let compared = false
    if (ours.state !== 'ok') unknown.push(`${c}: ${ours.why}`)
    else {
      for (const x of ours.problems || []) mine.push({ chain: c, ...x })
      if (cfg.prefix) for (const a of ours.listed) if (!a.startsWith(cfg.prefix)) mine.push({ chain: c, kind: 'prefix', address: a, detail: `listed without the issuer prefix ${cfg.prefix}` })
      if (iss.state !== 'ok') unknown.push(`${c}: ${iss.why}`)
      else {
        compared = true
        const current = new Set(iss.addresses)
        for (const a of ours.listed) {
          if (current.has(a)) continue
          const t = seen[c][a]
          if (t != null && now - t <= GRACE_MS) continue // the issuer delisted it moments ago
          if (now - oursSeen[c][a] < GRACE_MS) continue // new on our list: the issuer's API may not show it to us yet
          mine.push({ chain: c, kind: 'not_on_issuer_list', address: a, detail: 'we call it listed; the issuer does not, and did not within the grace window' })
        }
      }
    }
    // A5: a look-alike we publish that the issuer lists. When each was first seen so, kept only while it stays so; a
    // denylist we could not read keeps what was known and adds nothing.
    const prevLook = obj(obj(p.lookalike_seen)[c])
    lookSeen[c] = {}
    if (iss.state === 'ok' && Array.isArray(o.lookalikes)) {
      const current = new Set(iss.addresses)
      for (const a of o.lookalikes) {
        if (!current.has(a)) continue
        lookSeen[c][a] = Number.isFinite(prevLook[a]) ? prevLook[a] : now
        if (now - lookSeen[c][a] >= GRACE_MS) mine.push({ chain: c, kind: 'lookalike_on_issuer_list', address: a, detail: `we publish it as a look-alike; ${cfg.issuer}'s own list names it` })
      }
    } else for (const [a, t] of Object.entries(prevLook)) if (Number.isFinite(t)) lookSeen[c][a] = t
    const before = Number.isFinite(obj(p.strikes)[c]) ? obj(p.strikes)[c] : 0
    strikes[c] = mine.length ? before + 1 : compared ? 0 : before
    problems.push(...mine)
    // Our side unknown while the issuer answers: when it began (a time, so the state does not change every minute),
    // and one alert once it has lasted UNKNOWN_ALERT_MS.
    const us = obj(p.unknown_since)[c]
    unknownSince[c] = ours.state !== 'ok' && iss.state === 'ok' ? (Number.isFinite(us) ? us : now) : null
    const long = unknownSince[c] != null && now - unknownSince[c] >= UNKNOWN_ALERT_MS
    unknownAlerted[c] = long
    if (long && !obj(p.unknown_alerted)[c]) alerts.push(`Proof of Stock kill switch: for ${Math.round((now - unknownSince[c]) / 60e3)} minutes our server has given no ${c} list to compare while the issuer answers (${ours.why}). The switch cannot check that chain until it does.`)
  }
  const firstRun = Number.isFinite(p.first_run_at) ? p.first_run_at : now
  const warm = now - firstRun >= WARMUP_MS
  const trips = !tripped && warm && chains.some((c) => strikes[c] >= STRIKES_TO_TRIP)
  const reason = trips ? summarize(problems) : null
  if (trips) alerts.push(`Proof of Stock kill switch TRIPPED: ${reason}. Every verdict route answers 503 until it is cleared (deployment/KILLSWITCH.md).`)
  const decided = { strikes, unknown_since: unknownSince, unknown_alerted: unknownAlerted, first_run_at: firstRun, seen, ours_seen: oursSeen, lookalike_seen: lookSeen, last_problems: problems.slice(0, MAX_PROBLEMS_KEPT), tripped: tripped || trips }
  const changed = JSON.stringify(decided) !== JSON.stringify({ strikes: p.strikes, unknown_since: p.unknown_since, unknown_alerted: p.unknown_alerted, first_run_at: p.first_run_at, seen: p.seen, ours_seen: p.ours_seen, lookalike_seen: p.lookalike_seen, last_problems: p.last_problems, tripped: p.tripped })
  const due = !Number.isFinite(p.written_at) || now - p.written_at >= PERSIST_EVERY_MS
  const persist = changed || due
  const state = { ...decided, last_unknown: unknown, last_run_at: now, written_at: persist ? now : p.written_at }
  return { state, persist, trip: trips ? { at: new Date(now).toISOString(), reason } : null, alerts }
}

export function summarize (problems) {
  if (!problems.length) return null
  const f = problems[0]
  return `${problems.length} problem(s), first: ${f.chain} ${f.kind}${f.address ? ' ' + f.address : ''} (${f.detail})`
}

/** The routes that carry a verdict: blocked while tripped (the widget's frame among them: it says "Issuer-listed" on
 *  other people's pages). Pages stay up and say nothing they did not say before. */
export const BLOCKED = /^\/(?:verify|badge\.svg|tokenlist\.json|denylist\.json)(?:\/|$)|^\/api\/|^\/mcp(?:\/|$)|^\/agent-test\/|^\/widget\//

/**
 * The path as the origin will see it: percent-decoded segment by segment, runs of slashes collapsed, dot segments
 * resolved. "//verify" and "/%76erify" reach nginx as /verify, so they must be matched as /verify (outside review, 25.11).
 * An undecodable path counts as blocked-shaped: it is matched in its raw form and in its collapsed form.
 */
export function normalizePath (pathname) {
  let p = String(pathname || '/')
  for (let i = 0; i < 3; i++) { let d; try { d = decodeURIComponent(p) } catch (_) { break } if (d === p) break; p = d }
  p = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  const out = []
  for (const seg of p.split('/')) { if (seg === '..') out.pop(); else if (seg !== '.') out.push(seg) }
  const r = out.join('/')
  return r.startsWith('/') ? r : '/' + r
}
export const isBlocked = (pathname) => BLOCKED.test(normalizePath(pathname)) || BLOCKED.test(pathname)

/** The answer while tripped: a plain 503 the guard reads as "could not check". */
export function suspended (trip) {
  return {
    status: 503,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '300' },
    body: JSON.stringify({ error: 'verdicts suspended: our list disagrees with the issuer\'s, so no verdict is given until a person has checked', since: (trip && trip.at) || null }),
  }
}
