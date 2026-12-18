// scripts/stocks/b20-salts.mjs: build, or check, the salt table evm/core/stocks/b20-salts.json: for every token on
// Coinbase's list, the salt s with getB20Address(ASSET, Coinbase's factory, s) == token on Base's B20 factory precompile
// (evm/core/stocks/b20-derivation.mjs). The answers' `base_precompile` recomputes each listed token's address from it.
//
// Coinbase's salts are small integers (the factory's deploy event, data word 3; evm/guard/scripts/live-check.mjs found
// them the same way), so they are found by asking the precompile for s = 0..--max-salt, in aggregate3 batches, on the
// B20 reader's two RPCs (apps/b20-reader.mjs rpcPairOf: two operators) at one block whose hash both give. A salt is kept
// only where both RPCs gave the same address, and only for a token both say isB20Initialized.
//
// ⚠ READ-ONLY. eth_getBlockByNumber and eth_call to Multicall3, through the public pair the reader already reads (or the
//   host's own, by the same variables). No paid call unless the host's variables name a paid node.
// ⚠ PRINTS COUNTS ONLY. Never a node address, never the table's rows.
// ⚠ A TABLE THAT CHANGES IS A PR. --write rewrites the file; the test (b20-derivation.test.mjs) and the mutation lock
//   (tests/locks/b20-derivation.mutations.json) hold it, and a reviewer reads the diff.
//
// Run:  node scripts/stocks/b20-salts.mjs --check            every pinned salt still recomputes to its token
//       node scripts/stocks/b20-salts.mjs --write [--max-salt 4000]   find every listed token's salt and write the table
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { COINBASE_URL, cappedJson } from '../../evm/core/stocks/registries.mjs'
import { rpcPairOf, pinTag, multicallAt } from '../../apps/b20-reader.mjs'
import { B20_FACTORY, VARIANT_ASSET, ISSUER_FACTORY, deriveCalldata, addressOf, boolWord, validSalts } from '../../evm/core/stocks/b20-derivation.mjs'

export const TABLE = new URL('../../evm/core/stocks/b20-salts.json', import.meta.url)
const BATCH = 1000

/** One common block on both RPCs: the first's `safe` head, fetched by number on the second, the same hash. */
export async function commonBlock (fetchImpl, urls) {
  const a = await pinTag(fetchImpl, urls[0], 'safe')
  const b = await pinTag(fetchImpl, urls[1], a.number)
  if (a.hash !== b.hash) throw new Error('the two RPCs gave two hashes for one block')
  return a
}

/** The same calls on both RPCs at one hash; throws unless both gave the same answers. */
export async function bothAt (fetchImpl, urls, calls, hash) {
  const [x, y] = await Promise.all(urls.map((u) => multicallAt(fetchImpl, u, calls, hash)))
  if (JSON.stringify(x) !== JSON.stringify(y)) throw new Error('the two RPCs disagree')
  return x
}

/** Find the salts of `want` (lowercase addresses) up to maxSalt. Returns { salts: Map, initialized: Set, block }. */
export async function findSalts ({ fetchImpl = fetch, urls, want, maxSalt = 4000 }) {
  const head = await commonBlock(fetchImpl, urls)
  const left = new Set(want), salts = new Map()
  for (let s = 0; s <= maxSalt && left.size; s += BATCH) {
    const range = Array.from({ length: Math.min(BATCH, maxSalt - s + 1) }, (_, i) => s + i)
    const res = await bothAt(fetchImpl, urls, range.map((x) => ({ to: B20_FACTORY, data: deriveCalldata.getB20Address(x) })), head.hash)
    res.forEach((r, i) => { const a = addressOf(r); if (a && left.has(a)) { salts.set(a, range[i]); left.delete(a) } })
  }
  const found = [...salts.keys()]
  const init = found.length ? await bothAt(fetchImpl, urls, found.map((a) => ({ to: B20_FACTORY, data: deriveCalldata.isB20Initialized(a) })), head.hash) : []
  const initialized = new Set(found.filter((a, i) => boolWord(init[i]) === true))
  for (const a of found) if (!initialized.has(a)) salts.delete(a)
  return { salts, initialized, block: head.number }
}

/** Every pinned salt recomputed at one block: { checked, agree }. */
export async function checkSalts ({ fetchImpl = fetch, urls, salts }) {
  const head = await commonBlock(fetchImpl, urls)
  const rows = [...salts.entries()]
  const res = rows.length ? await bothAt(fetchImpl, urls, rows.map(([, s]) => ({ to: B20_FACTORY, data: deriveCalldata.getB20Address(s) })), head.hash) : []
  return { checked: rows.length, agree: rows.filter(([a], i) => addressOf(res[i]) === a).length, block: head.number }
}

/** The table as written: sorted by address, the pins first. */
export function tableOf (salts, block) {
  const sorted = Object.fromEntries([...salts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)))
  const t = { about: 'For each token on Coinbase\'s list, the salt s with getB20Address(ASSET, issuer_factory, s) == token on Base\'s B20 factory precompile. Built by scripts/stocks/b20-salts.mjs on two RPCs at one block; read by evm/core/stocks/b20-derivation.mjs.', precompile: B20_FACTORY, variant: VARIANT_ASSET, issuer_factory: ISSUER_FACTORY, built_at_block: block, salts: sorted }
  validSalts(t)
  return t
}

/** Why a found table must not replace the pinned one, or null: an empty list, a missing token, fewer rows than before. */
export function refuseWrite ({ listed, salts, missing, before }) {
  if (!listed) return 'the issuer list came back empty'
  if (missing > 0) return `${missing} listed token(s) have no salt found`
  if (salts < before) return `the table would shrink (${before} to ${salts})`
  return null
}

async function coinbaseList (fetchImpl = fetch) {
  const out = []
  let token = null
  for (let page = 0; page < 20; page++) {
    const r = await fetchImpl(COINBASE_URL + '?limit=100' + (token ? '&page_token=' + encodeURIComponent(token) : ''), { signal: AbortSignal.timeout(20_000) })
    const j = await cappedJson(r, 8 * 1024 * 1024, 'coinbase')
    for (const t of j.tokens || []) if (/^0x[0-9a-fA-F]{40}$/.test(t.contract_address || '')) out.push(t.contract_address.toLowerCase())
    token = j.next_page_token
    if (!token) break
  }
  return out
}

async function main () {
  const args = process.argv.slice(2)
  const urls = rpcPairOf(process.env)
  if (urls.length < 2) { console.log('FAIL two RPC operators are needed'); process.exit(2) }
  if (args.includes('--write')) {
    const i = args.indexOf('--max-salt')
    const maxSalt = i >= 0 ? Number(args[i + 1]) : 4000
    if (!Number.isSafeInteger(maxSalt) || maxSalt < 1) { console.log('FAIL --max-salt wants a positive integer'); process.exit(2) }
    const want = await coinbaseList()
    const { salts, initialized, block } = await findSalts({ urls, want, maxSalt })
    let before = 0
    try { before = validSalts(JSON.parse(fs.readFileSync(TABLE, 'utf8'))).size } catch (_) { before = 0 }
    const r = { listed: want.length, salts: salts.size, initialized: initialized.size, missing: want.length - salts.size, before, max_salt_tried: maxSalt, block }
    console.log(JSON.stringify(r))
    // A table is never written smaller or with a gap: a token whose calls failed at that block, or whose salt is past
    // --max-salt, would quietly become salt_unknown (outside audit of #642). Ask again, or raise --max-salt.
    const why = refuseWrite(r)
    if (why) { console.log('FAIL ' + why + '; nothing written'); process.exit(1) }
    fs.writeFileSync(TABLE, JSON.stringify(tableOf(salts, block), null, 2) + '\n')
    return
  }
  const salts = validSalts(JSON.parse(fs.readFileSync(TABLE, 'utf8')))
  const r = await checkSalts({ urls, salts })
  console.log(JSON.stringify(r))
  if (r.agree !== r.checked) process.exit(1)
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.log('FAIL ' + String(e?.code || e?.message || e).slice(0, 80) + (e?.detail ? ' ' + e.detail : '')); process.exit(1) })
