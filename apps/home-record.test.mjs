// @ts-check
// apps/home-record.test.mjs: the track record on the front page (apps/stocks-home-blocks.mjs recordHtml). Every figure
// comes from the case archive and the anchor directory, as /record's do; one that cannot be read is left out; no
// address or wallet is in the block. Synthetic data.
//
// Run: node apps/home-record.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { recordFactsOf, recordHtml, withSlot, RECORD_SLOT } from './stocks-home-blocks.mjs'
import { createStocksWeb } from './stocks-web.mjs'

let passed = 0, failed = 0
/** @param {string} label @param {unknown} cond @param {string} [detail] */
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const archive = (/** @type {string} */ chain, /** @type {Partial<import('./stocks-home-blocks.mjs').Archive>} */ o = {}) => ({ chain, error: null, startedAt: '2026-12-03T10:00:00.000Z', record: { opened: 7, closed_listed: 2, closed_issuers_own: 1 }, ...o })
const days = ['2026-12-06', '2026-12-04', '2026-12-05']

console.log('the figures')
{
  const f = recordFactsOf({ archives: [archive('base'), archive('robinhood', { startedAt: '2026-12-01T00:00:00.000Z', record: { opened: 1, closed_listed: 1, closed_issuers_own: 0 } })], anchorDays: days })
  check('cases and errors are summed, since the earliest archive', f.cases?.opened === 8 && f.cases.errors === 4 && f.cases.since === '2026-12-01', JSON.stringify(f))
  check('the anchors are counted, since the oldest manifest', f.anchors?.days === 3 && f.anchors.since === '2026-12-04', JSON.stringify(f))
  const unread = recordFactsOf({ archives: [archive('base'), archive('robinhood', { error: 'not loaded yet' })], anchorDays: days })
  check('one archive unread: no case figure at all, the anchors stay', unread.cases === null && unread.anchors?.days === 3, JSON.stringify(unread))
  check('an archive not started is no figure, never a zero', recordFactsOf({ archives: [archive('base', { startedAt: null })], anchorDays: [] }).cases === null)
  check('no chain given is no figure', recordFactsOf({ archives: [], anchorDays: days }).cases === null)
  check('no manifest is no anchor figure', recordFactsOf({ archives: [archive('base')], anchorDays: [] }).anchors === null)
}

console.log('the block')
{
  const facts = recordFactsOf({ archives: [archive('base')], anchorDays: days })
  const h = String(recordHtml(facts, { chains: ['base'], allChains: false }))
  check('it says the cases with their first day, our errors, and the anchors', /<b>7<\/b><span>look-alike cases opened on Base, counting since 3 December 2026</.test(h) && /<b>3<\/b><span>false flags: marked by us/.test(h) && /<b>3<\/b><span>daily anchors in Bitcoin since 4 December 2026/.test(h), h)
  check('one line says how to check it, linking the record and the chain\'s own page', h.includes('href="record"') && h.includes('href="history?chain=base#track-record"'))
  check('with every chain counted, the record alone is linked', !String(recordHtml(facts, { chains: ['base', 'robinhood'], allChains: true })).includes('href="history'))
  check('a figure that was not read is left out, not zeroed', !String(recordHtml({ cases: null, anchors: facts.anchors }, { chains: ['base'], allChains: false })).includes('look-alike'))
  check('nothing read: no block', recordHtml({ cases: null, anchors: null }, { chains: ['base'], allChains: false }) === null)
  check('plain words: never "checker"', !/checker/i.test(h))
  /** @param {number} errors */
  const withErrors = (errors) => String(recordHtml({ cases: { opened: 9, errors, since: '2026-12-03' }, anchors: facts.anchors }, { chains: ['base'], allChains: false }))
  check('no error: the zero is said as false flags, none of these tokens', withErrors(0).includes('<b>0</b><span>false flags: none of these tokens later turned out'))
  check('one error: one false flag, and the words "none of these" are gone', withErrors(1).includes('<b>1</b><span>false flag: marked by us') && !withErrors(1).includes('none of these'))
  check('several errors: false flags, and the words "none of these" are gone', withErrors(2).includes('<b>2</b><span>false flags: marked by us') && !withErrors(2).includes('none of these'))
  const blind = String(recordHtml(recordFactsOf({ archives: [archive('base', { error: 'not loaded yet' })], anchorDays: days }), { chains: ['base'], allChains: false }))
  check('the count not read: no false-flag card and no zero anywhere', !blind.includes('false flag') && !blind.includes('<b>0</b>') && blind.includes('daily anchor'), blind)
}

console.log('the page, served')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-record-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
const anchorDir = path.join(tmp, 'anchors')
fs.mkdirSync(path.join(roots.base, 'stock-peg', 'history'), { recursive: true })
fs.mkdirSync(anchorDir, { recursive: true })
for (const d of days) fs.writeFileSync(path.join(anchorDir, `manifest-${d}.json`), '{}')
const DEPLOYER = '0x' + 'de'.repeat(20), LOOK = '0x' + '11'.repeat(20)
const row = { _schema_version: '1.0', chain_id: 8453, event: 'opened', at: '2026-12-03T10:00:00.000Z', source: 'observed', address: LOOK, symbol: 'NVDAc', name: 'NVIDIA', deployer: DEPLOYER }
fs.writeFileSync(path.join(roots.base, 'stock-peg', 'history', 'cases-2026-12-03.jsonl'), JSON.stringify(row) + '\n')
const savedAnchors = process.env.STP_ANCHOR_DIR
process.env.STP_ANCHOR_DIR = anchorDir
let clock = Date.parse('2026-12-18T12:00:00Z')
const app = createStocksWeb({ listingHold: { enabled: false }, listLocks: false, roots, fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 404, json: async () => ({}) })), now: () => clock, log: () => {}, analytics: { enabled: false }, exam: { url: null }, x402Module: null, coIssuers: { enabled: false } })
const { port } = /** @type {import('node:net').AddressInfo} */ (await app.start(0, '127.0.0.1'))
const home = async () => (await fetch(`http://127.0.0.1:${port}/stocks/`)).text()
const blockOf = (/** @type {string} */ html) => (html.match(RECORD_SLOT) || [''])[0]
try {
  await app.refreshAll()
  const b = blockOf(await home())
  check('the front page carries the block, worked out from the archive and the manifests', /<b>1<\/b><span>look-alike case opened on Base, counting since 3 December 2026/.test(b) && /<b>0<\/b><span>false flags: none of these/.test(b) && /<b>3<\/b><span>daily anchors/.test(b), b)
  check('no address and no wallet in it', !/0x[0-9a-fA-F]{4}/.test(b))
  for (const d of days) fs.unlinkSync(path.join(anchorDir, `manifest-${d}.json`))
  clock += 10 * 60e3
  await app.refreshAll()
  const gone = blockOf(await home())
  check('the manifests gone: the anchor figure is left out of the next page', gone.includes('look-alike case') && !gone.includes('daily anchor'), gone)
} finally {
  await app.stop()
  if (savedAnchors === undefined) delete process.env.STP_ANCHOR_DIR; else process.env.STP_ANCHOR_DIR = savedAnchors
  fs.rmSync(tmp, { recursive: true, force: true })
}
const source = fs.readFileSync(new URL('./stocks-web/index.html', import.meta.url), 'utf8')
check('the page as written holds an empty slot: no figure without the server', source.includes('<!--record--><!--/record-->') && withSlot(source, RECORD_SLOT, null) === source)

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
