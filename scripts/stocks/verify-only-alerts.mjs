// @ts-check
// scripts/stocks/verify-only-alerts.mjs: what stp-health tells the owner about the chains served for verify alone (BNB
// Chain and Solana, apps/stocks-verify-only.mjs). It reads one file the site writes on the host
// (apps/verify-only-health.mjs) and turns its states into checks for scripts/lib/alert.mjs: one message when a state
// begins, a reminder while it lasts, one line when it has ended.
//
// ⚠ NO FILE, NO CHECK. With both switches off the site writes none: no line here, no key, no request.
// ⚠ NEITHER AN ALERT NOR AN END while a state is younger than its limit, or not yet good for CLEAR_MS: the check is left
//   out, as for a co-issuer's list right after a start (health-check.mjs).
// ⚠ ONE CAUSE, ONE MESSAGE. A list refused for shrinking is not told as unread too, an issuer's listings that are held are
//   not told as having old readings.
// ⚠ EACH CHAIN AND ISSUER HAS ITS OWN KEY, its own message and its own end, also when one cause has stopped several of them:
//   scripts/lib/alert.mjs is silent under a key that is already open, so a message that spoke for two would hide the
//   second when the first was told before. A message more is fine, a missed one is not.
// ⚠ EACH ISSUER BY ITSELF. "Most" is most of one issuer's tokens on a chain, never of all of them together.
// ⚠ WHAT A PERSON SEES is said of the state as it is (meanwhile): "the answers hold" is never said of a 503.
//
// The limits, and why none of them is met on an ordinary slow night of free nodes:
//   list      none of its own: a list stops being fresh after an hour, three or four failed reads, and answers stop with it.
//             One never read since a start gets CO_LIST_START_GRACE_MS, as the other issuers' lists do.
//   shrunk    HALF of that hour: the refusal has been repeated, and there is time before the answers stop.
//   held      an hour. After a restart every listing is held until its contract is read: one read of the nodes is given up
//             after ten minutes and tried again ten minutes later, so an hour is several tries. Later on a reading backs a
//             listing for a day, so slow nodes alone hold nothing.
//   old       an hour, on top of the age that makes a reading old: two hours on Solana (four sweeps, or a try every ten
//             minutes), eighteen on BNB Chain (six hours of tries after the reread was due). Six hours are left then
//             before BNB Chain's listings are held.
//   wallets   an hour, on top of half a day unread. They are read every ten to fifteen minutes.
//   split     none of its own: the site counts three hours in which nodes went on disagreeing and no two were alike. A
//             change on its way through the nodes takes minutes, and nodes that are silent disagree with nobody. Answers
//             still go out for these tokens, so one more of them is told at once, each once while the state lasts; one
//             fewer is not told, and the end is one line for all.
//   waiting   an hour: long enough that a restart is not told. It ends by itself, so it is information.
//   silent    45 minutes: the site writes the file every five. A file dated more than AHEAD_MS ahead is one that a clock set
//             back has left, and its states would look young for as long.
import { readHealth, HEALTH_FILE_NAME, CLEAR_MS } from '../../apps/verify-only-health.mjs'

/** @typedef {import('../../apps/verify-only-health.mjs').Standing} Standing */
/** `parts`: what the state consists of; one not told yet is told at once (scripts/lib/alert.mjs). @typedef {{ key: string, bad: boolean, text: string, everyMs?: number, parts?: string[] }} Check */

const MIN = 60e3
/** As CO_LIST_START_GRACE_S in health-check.mjs. */
export const START_GRACE_MS = 20 * MIN
export const LIMITS_MS = Object.freeze({ list: 0, shrunk: 30 * MIN, held: 60 * MIN, old: 60 * MIN, wallets: 60 * MIN, split: 0, waiting: 60 * MIN })
export const SILENT_MS = 45 * MIN
export const AHEAD_MS = 5 * MIN
/** What needs nobody's hand within the hour is said again once a day, not every six hours. */
const DAILY_MS = 24 * 3600e3

/** @type {Readonly<Record<string, string>>} */
const NAMES = Object.freeze({ bsc: 'BNB Chain', solana: 'Solana' })
/** @type {Readonly<Record<string, string>>} */
const ISSUERS = Object.freeze({ xstocks: 'xStocks', ondo: 'Ondo' })
/** Where each chain's page for the operator is. @type {Readonly<Record<string, string>>} */
const PAGES = Object.freeze({ bsc: 'deployment/BNB-CHAIN.md', solana: 'deployment/SOLANA.md' })

/** The file, beside the lists of these chains; stp-health reads past its mode (deployment/systemd/stp-health.service). @param {Record<string, string | undefined>} [env] */
export const verifyOnlyHealthFile = (env = process.env) => env.STP_VERIFY_ONLY_HEALTH || `/var/lib/stp-co-issuers/${HEALTH_FILE_NAME}`

/** @param {unknown} v */
const count = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? String(v) : '?')
/** @param {unknown} v */
const utc = (v) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : null }
/** @param {unknown} v */
const word = (v) => String(v ?? '').replace(/[^A-Za-z0-9 ._-]/g, ' ').trim().slice(0, 40)

/** What holds most listings, and what to do about it. @type {Readonly<Record<string, string>>} */
const HELD = Object.freeze({
  chain_unread: 'no free node has given their contracts lately. Run the node check from the host; if the nodes answer, look for [verify-only] in the journal of stp-web',
  chain_mismatch: 'the contracts on the chain do not carry the symbols of the issuer\'s list. Compare one token by hand: the issuer renamed its tokens, or its list is wrong',
  mint_authority_mismatch: 'the key that may mint the tokens is not among those the issuer publishes. The issuer may have changed its key and not published it yet: look at its wallets page and its own channels, and do not work around the hold',
  issuer_wallets_unread: 'the issuer\'s wallets page has not been read for a day. Open it from the host: it moved, changed its form, or refuses the host',
})

/** Whether a state is bad at this look, whatever its limit. @param {Standing | undefined} s */
const badNow = (s) => Boolean(s && s.good_since === null)
const DEAD = 'Meanwhile no address on this chain gets a verdict: /verify is a 503 (registry_unavailable), because the chain\'s own list is not read.'
/** The chain's own list is not fresh, so nothing there is answered. @param {Record<string, Standing>} states */
const isDead = (states) => Object.entries(states).some(([name, s]) => name.startsWith('list:') && s.detail.primary === true && badNow(s))
/**
 * What a person sees of the issuer's listed tokens now, where `else_` is what they see of one that is not held.
 * @param {Record<string, Standing>} states @param {string} issuer @param {string} else_
 */
function meanwhile (states, issuer, else_) {
  if (isDead(states)) return DEAD
  const of = (/** @type {string} */ state, /** @type {string} */ field) => { const v = states[`${state}:${issuer}`]?.detail[field]; return typeof v === 'number' ? v : 0 }
  const listed = of('held', 'listed'), no = of('held', 'held') + of('waiting', 'waiting')
  if (no && no >= listed) return 'Meanwhile every one of their addresses is a 503 with no verdict: they are held.'
  return no ? `Meanwhile ${no} of the ${listed} listed there are held, a 503 with no verdict; for the others ${else_}` : `Meanwhile ${else_}`
}

/**
 * @typedef {object} Told
 * @property {string} key
 * @property {(d: Record<string, unknown>) => string} bad
 * @property {string} good
 * @property {number} [everyMs]
 * @property {(d: Record<string, unknown>) => string[]} [parts]
 */
/**
 * One state of one chain in words, or null for a state this release does not know.
 * @param {string} chain @param {string} state @param {Record<string, Standing>} states
 * @returns {Told | null}
 */
function wordsOf (chain, state, states) {
  const n = NAMES[chain] || word(chain), page = PAGES[chain] || 'deployment/', [kind, issuer] = state.split(':'), who = issuer ? ISSUERS[issuer] || word(issuer) : ''
  /** "3 of 4 listed xStocks tokens". @param {Record<string, unknown>} d @param {string} field */
  const counts = (d, field) => `${count(d[field])} of ${count(d.listed)} listed ${who} tokens`
  switch (kind) {
    case 'list': return {
      key: `verify-list:${chain}:${issuer}`,
      bad: (d) => {
        const since = utc(d.read_at) ? `since ${utc(d.read_at)}` : 'since the site started', r = d.refused && typeof d.refused === 'object' ? /** @type {Record<string, unknown>} */ (d.refused) : null
        const half = r && typeof r.from === 'number' && Number(r.to) * 2 < r.from
        const sees = d.primary === true ? `Meanwhile no address on this chain gets a verdict: /verify is a 503 (registry_unavailable), never "not listed".`
          : isDead(states) ? DEAD : `Meanwhile a genuine ${who} token there is not said to be listed, and every answer says that this list was not read.`
        const journal = `in the journal of stp-web ([co-issuer] ${chain}:${issuer})`
        return r ? `${n}: the ${who} list is read and refused: it names ${count(r.to)} tokens, and too many of ${typeof r.from === 'number' ? `the ${r.from} held` : 'those known before'} are gone. No list has been taken ${since}. ${sees} Check with the issuer whether the tokens are gone. If so, ${half ? 'restart stp-web: the list is taken within about an hour' : 'there is nothing to do: the same list, read again an hour later, is taken'}. The reason is ${journal}.`
          : `${n}: the ${who} list has not been read ${since}. ${sees} Open the issuer's list from the host; the reason is ${journal}.`
      },
      good: `${n}: the ${who} list is read again.`,
    }
    case 'shrunk': return {
      key: `verify-shrunk:${chain}:${issuer}`,
      bad: (d) => `${n}: the ${who} list now names ${count(d.to)} tokens where ${count(d.from)} were held, less than half, and is refused. ${d.primary === true ? 'An hour after the last good read no address on this chain gets a verdict (503)' : `An hour after the last good read no ${who} token there is said to be listed`}, and it stays so until a restart. Check with the issuer whether so many tokens are gone. If not, wait: a whole list is taken at once. If so, restart stp-web once that hour is over; it answers within about an hour, and until then the list is told as refused (${page}).`,
      good: `${n}: the ${who} list is taken again.`,
    }
    case 'held': return {
      key: `verify-held:${chain}:${issuer}`,
      bad: (d) => `${n}: ${counts(d, 'held')} are held. ${isDead(states) ? DEAD : 'Meanwhile each of them is a 503 with no verdict, never "listed" and never "not listed"; an address on no list is answered.'} Most of them because ${HELD[String(d.reason)] || `of ${word(d.reason)}`} (${page}).`,
      good: `${n}: most listed ${who} tokens have a verdict again.`,
    }
    case 'waiting': return {
      key: `verify-waiting:${chain}:${issuer}`,
      bad: (d) => `${n}: ${counts(d, 'waiting')} are in the waiting window of a new listing${utc(d.until) ? `, the last until ${utc(d.until)}` : ''}. ${isDead(states) ? DEAD : 'Meanwhile each of them is a 503 with no verdict.'} Expected after the chain is switched on, and nothing to do then. At any other time the issuer's list was replaced: compare it with the issuer's page before the window ends.`,
      good: `${n}: the waiting window of most new ${who} listings is over.`, everyMs: DAILY_MS,
    }
    case 'old': return {
      key: `verify-old:${chain}:${issuer}`,
      bad: (d) => `${n}: the contracts of ${counts(d, 'old')} have not been read lately. ${meanwhile(states, issuer, chain === 'solana' ? 'the answers say "listed" with every field of chain_facts null: whether a token is paused is not known.' : 'the answers still hold.')} A day after its last reading a listing is held (503). Run the node check of ${page} from the host.`,
      good: `${n}: the contracts of most listed ${who} tokens are read again.`, everyMs: DAILY_MS,
    }
    case 'wallets': return {
      key: `verify-wallets:${chain}`,
      bad: (d) => `${n}: the issuer's own wallets have not been read ${utc(d.read_at) ? `since ${utc(d.read_at)}` : 'since the site started'}. ${meanwhile(states, String(d.issuer), utc(d.read_at) ? 'the answers still hold.' : 'nothing is answered.')} A day after the last read of the wallets every listing is held (503). Open the issuer's wallets page from the host (${page}).`,
      good: `${n}: the issuer's wallets are read again.`, everyMs: DAILY_MS,
    }
    case 'split': return {
      key: `verify-split:${chain}`,
      bad: (d) => `${n}: for hours no two nodes have said the same of ${count(d.tokens)} listed token(s)${Array.isArray(d.symbols) && d.symbols.length ? ` (${Number(d.tokens) > 1 ? 'the latest first: ' : ''}${d.symbols.map(word).join(', ')}${Number(d.tokens) > d.symbols.length ? ` and ${Number(d.tokens) - d.symbols.length} more` : ''})` : ''}. ${isDead(states) ? DEAD : `Meanwhile an answer for one of them, where it is not held, rests on what was read before, which may be old${chain === 'solana' ? ', paused included' : ''}.`} Run the node check of ${page} from the host: if fewer than two nodes are up to date, consider switching the chain off until there are.`,
      good: `${n}: no disagreement between the nodes is open any more.`, everyMs: DAILY_MS,
      parts: (d) => (Array.isArray(d.ids) ? d.ids.filter((x) => typeof x === 'string') : []),
    }
    default: return null
  }
}

/**
 * @param {object} p
 * @param {ReturnType<typeof readHealth>} p.read
 * @param {number} p.now
 * @param {boolean} p.siteUp  a site that is down is an alert of its own, and its last word on these chains says nothing now
 * @returns {Check[]}
 */
export function verifyOnlyChecks ({ read, now, siteUp }) {
  if ('none' in read || !siteUp) return []
  const age = 'health' in read ? now - read.health.at : null
  /** @type {Check} */
  const silent = { key: 'verify-only:silent', bad: age === null || age > SILENT_MS || age < -AHEAD_MS, everyMs: DAILY_MS, text: age === null || age > SILENT_MS || age < -AHEAD_MS
    ? `the site ${age !== null && age < 0 ? `left a word on BNB Chain and Solana that is dated ${Math.round(-age / MIN)} min ahead of this host's clock` : age === null ? `left a word on BNB Chain and Solana that cannot be read (${'why' in read ? word(read.why) : ''})` : `has not said for ${Math.round(age / MIN)} min how BNB Chain and Solana stand`}, so nothing about them is watched. The answers there may still be good: look at /api/status/verify-only. Look for [verify-only] in the journal of stp-web, and at the disk. After a return to a release without this check, delete ${HEALTH_FILE_NAME} in STP_CO_ISSUERS_DIR.`
    : 'the site says again how BNB Chain and Solana stand.' }
  if (!('health' in read) || silent.bad) return [silent]
  const out = [silent], up = now - read.health.started_at
  /** Long enough to be told. @param {string} name @param {Standing | undefined} s */
  const told = (name, s) => {
    if (!s || s.bad_since === null) return false
    const kind = name.split(':')[0]
    if (kind === 'list' && !s.detail.read_at && up < START_GRACE_MS) return false
    return kind in LIMITS_MS && now - s.bad_since >= LIMITS_MS[/** @type {keyof typeof LIMITS_MS} */ (kind)]
  }
  /** Whether another state of the chain, told already, says it. @param {string} name @param {Record<string, Standing>} states */
  const covered = (name, states) => {
    const [kind, issuer] = name.split(':'), held = `held:${kind === 'wallets' ? states[name].detail.issuer : issuer}`
    if (kind === 'list') return told(`shrunk:${issuer}`, states[`shrunk:${issuer}`])
    if (kind === 'old') return told(held, states[held])
    return kind === 'wallets' && told(held, states[held]) && states[held].detail.reason === 'issuer_wallets_unread'
  }
  for (const [chain, states] of Object.entries(read.health.chains)) {
    for (const [name, s] of Object.entries(states)) {
      const bad = badNow(s)
      if (bad ? !told(name, s) || covered(name, states) : s.bad_since !== null || s.good_since === null || now - s.good_since < CLEAR_MS) continue
      const w = wordsOf(chain, name, states)
      if (w) out.push({ key: w.key, bad, text: bad ? w.bad(s.detail) : w.good, ...(w.everyMs ? { everyMs: w.everyMs } : {}), ...(bad && w.parts ? { parts: w.parts(s.detail) } : {}) })
    }
  }
  return out
}

/** The checks of this pass, from the file on this host. @param {{ now: number, siteUp: boolean, file?: string }} p */
export const readVerifyOnlyChecks = ({ now, siteUp, file = verifyOnlyHealthFile() }) => verifyOnlyChecks({ read: readHealth(file), now, siteUp })
