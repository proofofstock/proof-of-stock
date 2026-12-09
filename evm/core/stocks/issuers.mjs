// evm/core/stocks/issuers.mjs: which issuers this site reads, what they issue, and how a second issuer on one chain is
// answered. Pure: it reads nothing and holds no state.
//
// Each chain has ONE primary issuer (scripts/stocks/stock-peg.mjs CHAINS): its list is the one the price recorder
// follows, the list locks guard, the archive hashes and /tokenlist.json publishes. Nothing about that changes here.
// A chain may also have CO-ISSUERS: other issuers whose own list names tokens on the same chain (Ondo on Robinhood Chain,
// 01.12.2026). A co-issuer's list is read on its own, slower clock, and only widens the yes: an address on a fresh
// co-issuer list is listed, by that issuer. Dinari on Base (08.12): its dShares, read from its own factory on chain.
//
// ⚠ A CO-ISSUER LIST WE COULD NOT READ IS LEFT OUT, NOT GUESSED. registries_checked names exactly the lists the answer was
//   decided against. When a co-issuer list is not fresh, "not listed" is said against the lists that were, which name
//   themselves; it never makes the primary answer unavailable (an outage at one issuer must not silence the chain).
// ⚠ THE ADDRESS DECIDES (evm/core/stocks/verify.mjs). A co-issuer record is matched by exact address only.
// ⚠ asset_class says what the issuer issues, not what the token is worth: 'stock' for every issuer read today. A token
//   that is listed nowhere has asset_class null, never a guess from its name.

export const ASSET_CLASSES = Object.freeze(['stock'])

export const ISSUERS = Object.freeze({
  coinbase: Object.freeze({ label: 'Coinbase', asset_class: 'stock' }),
  robinhood: Object.freeze({ label: 'Robinhood', asset_class: 'stock' }),
  ondo: Object.freeze({ label: 'Ondo', asset_class: 'stock' }),
  dinari: Object.freeze({ label: 'Dinari', asset_class: 'stock' }),
})

/** What an issuer issues, or null for an issuer this site does not read (and for null). */
export const assetClassOf = (issuer) => (issuer && Object.prototype.hasOwnProperty.call(ISSUERS, issuer) ? ISSUERS[issuer].asset_class : null)

/** How long a co-issuer list counts as fresh, and how often it is read. Its file changes by hand, a few times a month. */
// One hour (outside review, 01.12): no factory check backs a co-issuer listing yet, so a wrong row in its list is
// believed for at most this long after the last good read.
export const CO_LIST_FRESH_S = 3600
export const CO_LIST_EVERY_MS = 15 * 60e3

/** The co-issuers per chain, by name. The reader is the app's to wire (apps/stocks-web.mjs), so this stays pure. */
export const CO_ISSUERS = Object.freeze(Object.assign(Object.create(null), { robinhood: Object.freeze(['ondo']), base: Object.freeze(['dinari']) }))

/**
 * The co-issuer lists of one chain that may decide an answer now.
 * @param {Array<{issuer:string, records:object[]|null, at:number|null}>} lists
 * @returns {{ fresh: Array<{issuer, records, at}>, stale: string[] }}  stale: issuers whose list is old or never read
 */
export function freshCoLists (lists, now, freshS = CO_LIST_FRESH_S) {
  const fresh = [], stale = []
  for (const l of lists || []) {
    if (l && Array.isArray(l.records) && Number.isFinite(l.at) && now - l.at <= freshS * 1000) fresh.push(l)
    else if (l && l.issuer) stale.push(l.issuer)
  }
  return { fresh, stale }
}

/** The co-issuer record for an address, from fresh lists only: { issuer, record, at } or null. */
export function coListingOf (address, fresh) {
  const a = String(address || '').toLowerCase()
  for (const l of fresh || []) {
    const r = l.records.find((x) => x.address === a)
    if (r) return { issuer: l.issuer, record: r, at: l.at }
  }
  return null
}

/**
 * A verify body (evm/core/stocks/verify.mjs verifyToken, status ok) widened by the chain's co-issuer lists. Returns a new
 * body; the primary answer is never changed when the primary list has the address.
 * - every fresh co-issuer list is added to registries_checked as "<issuer>:<chain>";
 * - an address on a fresh co-issuer list is listed, by that issuer: the look-alike labels the primary answer may carry
 *   (impostor, issuer_like_address) are dropped, since the issuer's own list names the address;
 * - co_registries_unavailable names the co-issuer lists that were not fresh, so a "not listed" says what it did not see.
 */
export function withCoListing (body, { chain, fresh = [], stale = [], now }) {
  const checked = [...(body.registries_checked || []), ...fresh.map((l) => `${l.issuer}:${chain}`)]
  const out = { ...body, registries_checked: checked, co_registries_unavailable: stale.map((i) => `${i}:${chain}`) }
  if (body.listed) return out
  // A co-issuer list not fresh could list this very address: no "impostor" claim then (post-deploy audit, 08.12).
  if (stale.length) out.impostor = null
  const hit = coListingOf(body.address, fresh)
  if (!hit) return out
  const r = hit.record
  const { listed_on_other_chain_held: _held, ...rest } = out
  return {
    ...rest,
    listed: true,
    issuer: hit.issuer,
    asset_class: assetClassOf(hit.issuer),
    symbol: r.symbol ?? null,
    name: r.name ?? null,
    isin: r.isin ?? null,
    minted: null,
    listed_on_other_chain: null,
    impostor: null,
    delisted_at: null,
    issuer_like_address: null,
    // The age of the co-issuer list that listed it; registry_age_s stays the primary list's.
    co_registry_age_s: Number.isFinite(now) ? Math.max(0, Math.round((now - hit.at) / 1000)) : null,
  }
}
