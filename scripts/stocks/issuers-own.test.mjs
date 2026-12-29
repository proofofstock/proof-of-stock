// @ts-check
// scripts/stocks/issuers-own.test.mjs: the guard of the issuer's own tokens, in the hourly list and in the case archive.
// The shape is the one production had on 29.12: a contract the issuer's factory made, named the issuer's way, on no list
// of the issuer's, with an open case. Synthetic addresses only.
//
// Run: node scripts/stocks/issuers-own.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from '../lib/test-tmp.mjs'
import { ownGuard, factoryCompleteTo } from './issuers-own.mjs'
import { MIRRORS, validMirror } from './issuer-mirror.mjs'
import { buildImpostorList } from './impostor-list.mjs'
import { recordCases, pendingCaseAddresses, replayCases, ownRecorded, ownRecordedOf, caseEvents } from '../../evm/core/stocks/history.mjs'
import { validateV2 } from '../../schemas/v2/validate.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; process.exitCode = 1; console.log('  FAIL ' + label + (detail === undefined ? '' : ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))))
}
const NOW = Date.parse('2026-11-08T12:00:00Z'), iso = (/** @type {number} */ t) => new Date(t).toISOString()
const LISTED = '0x' + 'c1'.repeat(20), MADE = '0x' + 'c2'.repeat(20), LEFT = '0x' + 'c3'.repeat(20), COPY = '0x' + 'c4'.repeat(20)
const REG = [{ address: LISTED, symbol: 'EXM', name: 'Example Machines  Robinhood Token', issuer: 'robinhood' }]
const naming = 'issuer_name_suffix'
/** @param {number} blockTime */
const mirrorAt = (blockTime) => /** @type {any} */ (validMirror({ schema: 2, chain: 'robinhood', factory: MIRRORS.robinhood.factory, topic0: MIRRORS.robinhood.topic0, from_block: 0, scanned_to: 900,
  last_ok: { at: iso(blockTime + 60e3), started_at: iso(blockTime + 30e3), target_block: 900, target_block_time: iso(blockTime) }, reconcile: { at: null, finished_at: iso(blockTime - 864e5) },
  tokens: [LISTED, MADE].map((address, i) => ({ address, block: 10 + i, block_hash: '0x' + 'cd'.repeat(32), tx: '0x' + 'ab'.repeat(32), log_index: 1 })) }, 'robinhood', NOW))
const good = mirrorAt(NOW - 1800e3), old = mirrorAt(NOW - 5 * 864e5)
const BEFORE = iso(NOW - 6 * 864e5), AFTER = iso(NOW - 864e5)
const recorded = () => null

console.log('the guard')
{
  const g = ownGuard({ chain: 'robinhood', mirror: good, recorded })
  check('made by the factory: the issuer\'s own, whatever kind matched and however it is written', [naming, 'registry_name', 'ticker', null].every((k) => g(MADE.toUpperCase().replace('0X', '0x'), k) === 'issuer_made'))
  check('named the issuer\'s way and not from the factory: nothing speaks for it', g(COPY, naming, AFTER) === null)
  for (const [what, m, seen] of /** @type {Array<[string, any, string | null]>} */ ([['missing', null, BEFORE], ['still being built', { ...good, last_ok: null }, BEFORE], ['never walked again in full', { ...old, reconcile: { at: 5, finished_at: null } }, BEFORE], ['older than the token', old, AFTER], ['read, the token never dated', good, null], ['read, the date no date', good, 'soon']])) {
    const d = ownGuard({ chain: 'robinhood', mirror: m })
    check(`the factory's record ${what}: the naming alone accuses nobody`, d(COPY, naming, seen) === 'factory_undecided')
    check(`...the record ${what}: another kind still does`, d(COPY, 'registry_symbol', seen) === null)
  }
  check('an old record still accuses a copy that was there before it was read', factoryCompleteTo(old) !== null && ownGuard({ chain: 'robinhood', mirror: old })(COPY, naming, BEFORE) === null)
  check('an old record still says what the factory made', ownGuard({ chain: 'robinhood', mirror: old })(MADE, naming) === 'issuer_made')
  // A doubt holds only a case that rests on the issuer's naming (review 29.12): a registry_name case whose token now
  // matches only by naming, in doubt, makes a claim it no longer makes, and closes.
  const doubtCase = (/** @type {string} */ kind) => caseEvents(new Map([[COPY, { address: COPY, kind, flagged_at: BEFORE }]]), { items: [], undecided_addresses: [COPY] }, { registry: new Set(), at: NOW, chainId: 4663, firstArchive: false })
  check('a doubt keeps a naming case open as it was', doubtCase(naming).length === 0)
  check('...but a case of another kind closes', doubtCase('registry_name').map((e) => e.event).join() === 'gone', doubtCase('registry_name'))
  const rec = ownRecordedOf([{ event: 'gone', gone_reason: 'issuer_made', address: MADE }, { event: 'gone', gone_reason: 'no_longer_matches', address: COPY }])
  check('with the record missing, the archive\'s own close stands', ownGuard({ chain: 'robinhood', mirror: null, recorded: (a) => rec.get(a) })(MADE, naming, BEFORE) === 'issuer_made' && !rec.has(COPY))
  check('...unless the record says the creation was no creation', ownGuard({ chain: 'robinhood', mirror: { ...good, tokens: [], revoked: [{ address: MADE }] }, recorded: (a) => rec.get(a) })(MADE, naming, BEFORE) === null)
  check('a chain with no factory record as a source has nothing unread', ownGuard({ chain: 'bsc', mirror: null })(COPY, naming) === null)
}

const root = tempDir('issuers-own-'), ds = path.join(root, 'dataset')
fs.mkdirSync(path.join(ds, 'static'), { recursive: true })
fs.writeFileSync(path.join(ds, 'static', 'token-static-2026-11-07.jsonl'), [MADE, COPY].map((a, i) => JSON.stringify({ token_address: a, symbol: 'EXM' + i, name: `Example ${i} Robinhood Token`, observed_at: '2026-11-07T10:00:00Z' })).join('\n') + '\n')
const hist = path.join(root, 'stock-peg', 'history')
fs.mkdirSync(hist, { recursive: true })
const openRow = (/** @type {string} */ address) => ({ _schema_version: '1.0', chain_id: 4663, event: 'opened', at: '2026-11-07T10:23:00Z', source: 'observed', rule_version: 'impostor-strong-v5', address, symbol: 'EXM', name: 'Example Robinhood Token', kind: naming, ticker: null, registry_symbol: null, registry_address: null, first_seen_at: '2026-11-07T10:00:00Z', flagged_at: '2026-11-07T10:23:00Z', deployer: null })
const casesFile = path.join(hist, 'cases-2026-11-07.jsonl')
const written = [MADE, COPY].map((a) => JSON.stringify(openRow(a))).join('\n') + '\n'
fs.writeFileSync(casesFile, written)
// LEFT: once on the list (a `listed` close and a raw registry snapshot). Neither is a ground to spare it (review 29.12).
fs.writeFileSync(path.join(hist, 'cases-2026-11-01.jsonl'), [{ ...openRow(LEFT), at: '2026-11-01T09:00:00Z' }, { ...openRow(LEFT), event: 'listed', at: '2026-11-01T10:00:00Z' }].map((r) => JSON.stringify(r)).join('\n') + '\n')
fs.writeFileSync(path.join(hist, 'registry-2026-11-01.jsonl'), JSON.stringify({ chain_id: 4663, fetched_at: '2026-11-01T00:00:00Z', body: [{ address: LISTED }, { address: LEFT }] }) + '\n')
const rows = () => fs.readdirSync(hist).filter((f) => f.startsWith('cases-')).sort().flatMap((f) => fs.readFileSync(path.join(hist, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))

const { CHAINS } = await import('./stock-peg.mjs')
const realRead = CHAINS.robinhood.read
CHAINS.robinhood.read = async () => /** @type {any} */ (REG)
/** @param {any} mirror @param {number} at */
const run = async (mirror, at) => {
  const own = ownGuard({ chain: 'robinhood', mirror, recorded: (a) => ownRecorded(root).get(a) })
  const { registry_addresses: registry, ...list } = /** @type {any} */ (await buildImpostorList(/** @type {any} */ ({ chain: 'robinhood', tokenDataset: ds, now: () => at, own })))
  const p = { root, list, registry, chainId: 4663, at, own }
  return { list, pending: pendingCaseAddresses(/** @type {any} */ (p)), h: recordCases(/** @type {any} */ ({ ...p, validate: validateV2 })) }
}
try {
  console.log('the hourly list and the archive: the record cannot be read')
  const r0 = await run(null, NOW)
  check('having been listed once is no ground: neither the closed case nor the raw snapshot spares it', !ownRecorded(root).has(LEFT))
  check('nothing is listed for its naming alone', r0.list.items.length === 0 && r0.list.counts[naming] === 0, r0.list.items)
  check('...the token that cannot be told apart keeps its case as it was', replayCases(rows()).has(COPY) && !rows().some((r) => r.address === COPY && r.event !== 'opened'))

  console.log('the first run with the record read')
  const r1 = await run(good, NOW + 3600e3)
  check('the copy that is not from the factory is listed, and only it', r1.list.items.map((/** @type {any} */ i) => i.address).join() === COPY, r1.list.items)
  check('the open case of the factory\'s token closes with its own reason', rows().filter((r) => r.address === MADE).map((r) => r.gone_reason || r.event).join() === 'opened,issuer_made', rows().filter((r) => r.address === MADE))
  check('...the rows are valid, and what was written before is as it was', r1.h.invalid === 0 && r0.h.invalid === 0 && fs.readFileSync(casesFile, 'utf8') === written)
  check('...the copy\'s case stays open', [...replayCases(rows()).keys()].join() === COPY)

  console.log('the run after it')
  const r2 = await run(good, NOW + 7200e3)
  check('no new case opens on the issuer\'s own tokens', r2.h.written === 0 && r2.pending.length === 0, r2.h)
  const r3 = await run(null, NOW + 10800e3)
  check('nor with the factory\'s record missing again: the closed cases stay closed, the open one open', r3.h.written === 0 && r3.pending.length === 0 && [...replayCases(rows()).keys()].join() === COPY, r3.h)
  // The archive decides by the guard itself too, not only by what the list left out.
  const raw = { items: [{ address: MADE, kind: naming, symbol: 'EXM', name: 'Example Robinhood Token' }], torn_files: 1 }
  const p = /** @type {any} */ ({ root, list: raw, registry: new Set([LISTED]), chainId: 4663, at: NOW + 7200e3, own: ownGuard({ chain: 'robinhood', mirror: good }) })
  check('...nor when a list still carries one', pendingCaseAddresses(p).length === 0)
  check('without a guard handed in, the list says nothing for the naming alone', (await buildImpostorList(/** @type {any} */ ({ chain: 'robinhood', tokenDataset: ds, now: () => NOW }))).items.length === 0)
} finally { CHAINS.robinhood.read = realRead; fs.rmSync(root, { recursive: true, force: true }) }
console.log(`\n${passed} passed, ${failed} failed`)
