// @proofofstock/guard/doctor: `npx @proofofstock/guard doctor [--policy <file.json>]`, one look at what the guard
// depends on, in plain lines.
//
//   version   the guard installed here, and npm's latest (that read may fail: it is said, never a failure)
//   service   whether proofofstock.com/api/status answers, and how fast
//   lists     how old each issuer list is there, Base (Coinbase) and Robinhood Chain (Robinhood): past 15 minutes the
//             service gives no verdict for that chain, so an old or failed list is a failed check; and any other issuer's
//             list on the chain, held to its own fresh window as the service reports it: never read, not fresh or a
//             failed last read is a failed check too
//   policy    with --policy: the spending policy in that file, read as the guard reads it, summed up
//
// Exit 0 when every check passed, 1 when one failed, 2 on arguments it cannot use. It reads only: no writes, no keys,
// no wallet, and it prints no address, no URL with a query and no text of an answer beyond numbers and short codes.
import { readFile } from 'node:fs/promises'
import { VERSION, DEFAULT_ENDPOINT, normalizePolicy, FETCH_FRESH, readJsonCapped } from './index.mjs'

export const NPM_LATEST_URL = 'https://registry.npmjs.org/@proofofstock%2fguard/latest'
/** Past this the service answers 503 for a chain (evm/core/stocks/verify.mjs REGISTRY_FRESH_S). */
export const LIST_FRESH_S = 900
/** Slower than this, the service is said to be slow; still a pass. */
export const SLOW_MS = 3000
const CHAINS = [['base', 'Base (Coinbase list)'], ['robinhood', 'Robinhood Chain (Robinhood list)']]
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]{1,20})?$/
/** A short code from an answer, or nothing: an answer's own words never reach the terminal. */
const code = (x) => (typeof x === 'string' && /^[a-z0-9_:.-]{1,40}$/i.test(x) ? x : null)
const ageText = (s) => (s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`)
const usd = (n) => '$' + (Math.round(n * 100) / 100)

async function getJson (fetchImpl, url, timeoutMs, now) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), timeoutMs)
  const t0 = now()
  try {
    const r = await fetchImpl(url, { ...FETCH_FRESH, signal: ac.signal, headers: { accept: 'application/json' } })
    const ms = Math.max(0, Math.round(now() - t0))
    if (!r || r.status !== 200) return { ok: false, why: `HTTP ${r && Number.isInteger(r.status) ? r.status : '?'}`, ms }
    try { return { ok: true, body: await readJsonCapped(r), ms } } catch (_) { return { ok: false, why: 'not JSON', ms } }
  } catch (e) {
    return { ok: false, why: ac.signal.aborted ? `no answer in ${timeoutMs / 1000} s` : 'unreachable', ms: Math.max(0, Math.round(now() - t0)) }
  } finally { clearTimeout(timer) }
}

/** The policy's rules as one line, in the guard's own reading of them. */
export function policySummary (p) {
  const parts = [`at most ${usd(p.maxPerBuyUsd)} a buy`, `${usd(p.maxPerDayUsd)} a rolling 24 h`]
  if (p.approveAboveUsd != null) parts.push(`a human approves above ${usd(p.approveAboveUsd)}`)
  if (p.allowTickers) parts.push(`only ${p.allowTickers.length} ticker(s) allowed`)
  if (p.denyTickers) parts.push(`${p.denyTickers.length} ticker(s) denied`)
  if (p.maxGapPct != null) parts.push(`gap to the issuer's price at most ${p.maxGapPct}%`)
  return parts.join(', ')
}

/**
 * The checks. Never throws; returns { code, lines }.
 * @param {string[]} args          after "doctor": [--policy <file>]
 */
export async function doctor (args = [], { fetchImpl = globalThis.fetch, now = () => performance.now(), readText = (f) => readFile(f, 'utf8'), timeoutMs = 8000, endpoint = DEFAULT_ENDPOINT } = {}) {
  const lines = [], fails = []
  const ok = (what, text) => lines.push(`ok    ${what}: ${text}`)
  const note = (what, text) => lines.push(`note  ${what}: ${text}`)
  const fail = (what, text) => { fails.push(what); lines.push(`FAIL  ${what}: ${text}`) }

  let policyFile = null
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--policy' && typeof args[i + 1] === 'string' && !args[i + 1].startsWith('--')) policyFile = args[++i]
    else return { code: 2, lines: ['usage: npx @proofofstock/guard doctor [--policy <file.json>]'] }
  }

  // The guard here, and npm's latest: only said, as a read of npm is no part of the guard's checks.
  const npm = await getJson(fetchImpl, NPM_LATEST_URL, timeoutMs, now)
  const latest = npm.ok && npm.body && VERSION_RE.test(String(npm.body.version)) ? String(npm.body.version) : null
  if (!latest) note('version', `${VERSION} installed; npm's latest could not be read (${npm.ok ? 'no version in the answer' : npm.why})`)
  else if (latest === VERSION) ok('version', `${VERSION}, npm's latest`)
  else note('version', `${VERSION} installed, npm's latest is ${latest}`)

  // The service, and its issuer lists.
  const st = await getJson(fetchImpl, `${endpoint}/api/status`, timeoutMs, now)
  if (!st.ok || !st.body || typeof st.body !== 'object') fail('service', `${endpoint}/api/status did not answer (${st.ok ? 'not an object' : st.why})`)
  else {
    (st.ms > SLOW_MS ? note : ok)('service', `${endpoint}/api/status answered in ${st.ms} ms${st.ms > SLOW_MS ? ', slowly' : ''}`)
    for (const [chain, name] of CHAINS) {
      const s = st.body[chain]
      const age = s && Number.isFinite(s.registry_age_s) && s.registry_age_s >= 0 ? Math.round(s.registry_age_s) : null
      const err = s ? code(s.registry_error) || (s.registry_error ? 'an error' : null) : null
      if (age == null) fail(`list ${chain}`, `${name}: no age given${err ? ` (${err})` : ''}; no verdict is given for it`)
      else if (age > LIST_FRESH_S) fail(`list ${chain}`, `${name}: read ${ageText(age)} ago, past ${LIST_FRESH_S / 60} min; no verdict is given for it until it is read again`)
      else if (err) fail(`list ${chain}`, `${name}: read ${ageText(age)} ago, but the last read failed (${err})`)
      else ok(`list ${chain}`, `${name}: read ${ageText(age)} ago`)
      // Lists of other issuers on the chain are held too (outside review, 12.12): one never read, not fresh, or whose
      // last read failed is a failure, as no verdict on their tokens can be trusted then. Each issuer's list has its own
      // fresh window on the service (a full read within a day and a change check within the hour for one, minutes for
      // another), so its own `fresh` decides, never the 15 minutes of the issuers above; a list it does not call fresh,
      // or does not say about, fails.
      // No co_lists at all is not "no other issuers": the service always says, so a status without it is not read whole.
      if (s && !Array.isArray(s.co_lists)) fail(`list ${chain}`, 'the other issuers\' lists are not given; whether they are fresh cannot be told')
      for (const co of Array.isArray(s && s.co_lists) ? s.co_lists : []) {
        const who = code(co && co.issuer) || 'another issuer'
        const coAge = co && Number.isFinite(co.registry_age_s) && co.registry_age_s >= 0 ? Math.round(co.registry_age_s) : null
        const failedRead = Boolean(co && (co.last_read_failed === true || co.registry_error))
        const read = coAge == null ? 'never read' : `read ${ageText(coAge)} ago`
        if (coAge == null || !co || co.fresh !== true || failedRead) fail(`list ${chain}`, `the ${who} list: ${read}${co && co.fresh !== true ? ', not fresh by its own window' : ''}${failedRead ? ', its last read failed' : ''}`)
        else ok(`list ${chain}`, `the ${who} list: ${read}, fresh by its own window`)
      }
    }
  }

  // The policy, as the guard would hold it.
  if (policyFile) {
    let text = null
    try { text = await readText(policyFile) } catch (_) { fail('policy', 'the file could not be read') }
    if (text != null) {
      let p = null
      try { p = normalizePolicy(JSON.parse(text)) } catch (e) { fail('policy', `not a policy the guard takes (${code(e && e.message) || 'not JSON'})`) }
      if (p) ok('policy', policySummary(p))
    }
  }

  lines.push(fails.length ? `${fails.length} check(s) failed.` : 'All checks passed.')
  return { code: fails.length ? 1 : 0, lines }
}
