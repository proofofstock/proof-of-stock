// apps/eas-attestation-web.test.mjs: /verify?receipt=1 with the EAS attestation on and off, and the key's hygiene.
//
// On (a signer over the test-only key 0x07..07, published in evm/core/stocks/eas-attestation.test.mjs), the receipt
// carries an attestation that verifies against that very receipt; off, the answer is the one it always was, with no
// new field. The key itself must appear in no answer, no log line and nothing the visit counter writes. The fixture
// (a Coinbase list, a node for the code reader) is the one apps/code-fingerprint-web.test.mjs uses.
//
// Run: node apps/eas-attestation-web.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStocksWeb } from './stocks-web.mjs'
import { loadEasSigner, createEasSigner, withAttestation, EAS_KEY_CREDENTIAL, OFF_REASONS } from './eas-signer.mjs'
import { COINBASE_URL, ROBINHOOD_ASSETS_URL, ROBINHOOD_PRICES_URL } from '../evm/core/stocks/registries.mjs'
import { EIP1967_IMPLEMENTATION_SLOT } from '../evm/core/stocks/code-fingerprint.mjs'
import { receiptHash, makeReceipt } from '../evm/core/stocks/receipt.mjs'
import { verifyAttestation, attestersDocument, STATUS, EAS_ATTESTERS } from '../evm/core/stocks/eas-attestation.mjs'
import { holdKey } from '../evm/core/stocks/verdict-key.mjs'
import { createHash } from 'node:crypto'
import { addressOfKey, checksumAddress } from '../evm/core/stocks/evm-tx.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const TEST_KEY = Buffer.alloc(32, 7)
const KEY_HEX = TEST_KEY.toString('hex')
const TEST_ADDR = checksumAddress(addressOfKey(TEST_KEY))
const KEYS = [{ network: 'base-sepolia', address: TEST_ADDR, status: 'active', not_before: null, not_after: null }]

const LISTED = '0xb200000000000000000000' + 'ab'.repeat(9)
const R = '0x' + 'cc'.repeat(20)
const IMP = '0x' + '44'.repeat(20)
const I1 = '0x' + 'b1'.repeat(20), I2 = '0x' + 'b2'.repeat(20)
const ONDO = '0x' + 'd0'.repeat(20) // on Ondo's own list on Robinhood Chain (a co-issuer, fresh for an hour)
const NODE = 'https://node.test/base', RH_NODE = 'https://node.test/rh'
const word = (a) => '0x' + (a ? a.slice(2) : '').padStart(64, '0')
const chainState = { head: 5000, code: { [LISTED]: '0x363d3d373d3d3d363d73' + 'aa'.repeat(20) + '5af43d82803e903d91602b57fd5bf3', [I1]: '0x6080' + '01'.repeat(30), [I2]: '0x6080' + '02'.repeat(30), [R]: '0x6080' + 'cc'.repeat(30), [ONDO]: '0x6080' + 'd0'.repeat(30) }, slot: { [LISTED]: word(I1) }, events: [] }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-web-'))
const roots = { base: path.join(tmp, 'base'), robinhood: path.join(tmp, 'rh') }
for (const [c, items] of [['base', [{ address: IMP, symbol: 'NVDAc', name: 'x', kind: 'registry_symbol', ticker: 'NVDA', registry_symbol: 'NVDAc', registry_address: LISTED, first_seen_at: '2026-12-09T00:00:00Z' }]], ['robinhood', []]]) {
  fs.mkdirSync(path.join(roots[c], 'stock-peg'), { recursive: true })
  fs.writeFileSync(path.join(roots[c], 'stock-peg', 'impostors.json'), JSON.stringify({ generated_at: '2026-12-10T06:00:00Z', chain: c, counts: {}, items }))
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
let nodeCalls = 0, nodeDown = false
const asked = {} // method -> calls, every node
const node = (init) => {
  nodeCalls++
  if (nodeDown) throw new Error('down')
  const body = JSON.parse(init.body)
  const one = (m) => {
    asked[m.method] = (asked[m.method] || 0) + 1
    if (m.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: m.id, result: '0x' + chainState.head.toString(16) }
    if (m.method === 'eth_getStorageAt') return { jsonrpc: '2.0', id: m.id, result: m.params[1] === EIP1967_IMPLEMENTATION_SLOT ? (chainState.slot[m.params[0]] ?? word(null)) : word(null) }
    if (m.method === 'eth_getCode') return { jsonrpc: '2.0', id: m.id, result: chainState.code[m.params[0]] ?? '0x' }
    if (m.method === 'eth_getBlockByNumber') return { jsonrpc: '2.0', id: m.id, result: { number: m.params[0] } }
    if (m.method === 'eth_getLogs') {
      if (chainState.logsRefused) return { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'internal error' } }
      const q = m.params[0], from = Number(BigInt(q.fromBlock)), to = Number(BigInt(q.toBlock))
      return { jsonrpc: '2.0', id: m.id, result: chainState.events.filter((e) => q.address.includes(e.address) && e.block >= from && e.block <= to).map((e) => ({ address: e.address, topics: [e.topic], removed: false })) }
    }
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } }
  }
  return ok(Array.isArray(body) ? body.map(one) : one(body))
}
const fetchImpl = async (url, init) => {
  const u = String(url)
  if (u === NODE || u === RH_NODE) return node(init)
  if (u.startsWith(COINBASE_URL)) return ok({ tokens: [{ contract_address: LISTED, symbol: 'NVDAc', name: 'NVIDIA', isin: 'US67066G1040', multiplier: '1', nav_price: '180', nav_price_updated_at: '2026-12-10T11:00:00Z', total_supply: '5' }] })
  if (u.startsWith(ROBINHOOD_ASSETS_URL)) return ok({ assets: [{ tokenSymbol: 'TSLA', tokenName: 'Tesla • Robinhood Token', isin: 'US88160R1014', currentMultiplier: '1', status: 'ASSET_STATUS_ACTIVE', deployments: [{ chainId: 4663, contractAddress: R }] }] })
  if (u.startsWith(ROBINHOOD_PRICES_URL)) return ok({ quotes: [] })
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
}
let t = Date.parse('2026-12-10T12:00:00Z')
// Two node answers a minute: one refresh's two cycles (Base, Robinhood Chain) spend them.
const env = { STP_RPC_BASE: NODE, STP_RPC_ROBINHOOD: RH_NODE, STP_NODE_ANSWERS_PER_MIN: '2' }
const ondoRecord = { issuer: 'ondo', chain_id: 4663, address: ONDO, symbol: 'EXAon', name: 'Example (Ondo Tokenized)', isin: null, underlying_symbol: 'EXA', multiplier: null, multiplier_pending: null, multiplier_pending_at: null, supplied: true, supply_known: false, paused: [], reference: null }
const coReaders = { ondo: async () => [ondoRecord], dinari: async () => { throw new Error('not read here') } }

console.log('the signer, as the host loads it')
const credDir = path.join(tmp, 'cred')
fs.mkdirSync(credDir)
const lines = []
const logTo = (m) => lines.push(String(m))
fs.writeFileSync(path.join(credDir, EAS_KEY_CREDENTIAL), KEY_HEX + '\n')
check('not asked: off, and nothing said', loadEasSigner({ env: {}, log: logTo }).reason === 'not_asked' && lines.length === 0)
check('a network it does not sign for (mainnet): off', loadEasSigner({ env: { STP_EAS_ATTEST: 'base', CREDENTIALS_DIRECTORY: credDir }, log: logTo, attesters: KEYS }).reason === 'unknown_network')
check('no credential: off', loadEasSigner({ env: { STP_EAS_ATTEST: 'base-sepolia' }, log: logTo, attesters: KEYS }).reason === 'no_key' && loadEasSigner({ env: { STP_EAS_ATTEST: 'base-sepolia', CREDENTIALS_DIRECTORY: path.join(tmp, 'none') }, log: logTo, attesters: KEYS }).reason === 'no_key')
check('the key in the environment is never read: only the credential file', loadEasSigner({ env: { STP_EAS_ATTEST: 'base-sepolia', STP_EAS_KEY: KEY_HEX, EAS_TESTNET_KEY: KEY_HEX }, log: logTo, attesters: KEYS }).on === false)
const badDir = path.join(tmp, 'bad'); fs.mkdirSync(badDir)
const BAD = 'not-a-key-' + 'ab'.repeat(20)
fs.writeFileSync(path.join(badDir, EAS_KEY_CREDENTIAL), BAD)
check('a file that is not a key: off, and its bytes are not repeated', loadEasSigner({ env: { STP_EAS_ATTEST: 'base-sepolia', CREDENTIALS_DIRECTORY: badDir }, log: logTo, attesters: KEYS }).reason === 'bad_key' && !lines.join('\n').includes(BAD))
check('a real key that is not the published attester: off (the module\'s own list holds another address)', loadEasSigner({ env: { STP_EAS_ATTEST: 'base-sepolia', CREDENTIALS_DIRECTORY: credDir }, log: logTo }).reason === 'key_not_published' && EAS_ATTESTERS[0].address !== TEST_ADDR)
const signer = loadEasSigner({ env: { STP_EAS_ATTEST: 'base-sepolia', CREDENTIALS_DIRECTORY: credDir }, log: logTo, attesters: KEYS })
check('the published key: on, and the one line says the network and the address', signer.on === true && signer.attester === TEST_ADDR && lines.some((l) => l === `[eas] attestations on: base-sepolia, attester ${TEST_ADDR}`))
check('every reason it gives is from its closed list', lines.filter((l) => l.startsWith('[eas] attestations off: ')).every((l) => OFF_REASONS.includes(l.slice('[eas] attestations off: '.length))))
check('the signer object holds no readable key', !JSON.stringify(signer).includes(KEY_HEX) && Object.keys(signer).sort().join() === 'attest,attester,network,on')
const r0 = { format: 'x' }
check('off: the receipt is the same object, and the answer gains no field', withAttestation(null, r0, 0).receipt === r0 && Object.keys(withAttestation(null, r0, 0).extra).length === 0 && withAttestation({ on: false }, r0, 0).receipt === r0)
check('a refusal says its closed reason and nothing else', JSON.stringify(withAttestation(signer, r0, 0, '', { coverage: 'definite' }).extra) === '{"attestation_status":"refused","attestation_refused":"malformed"}')
// A receipt the signer accepts (a fresh Coinbase list, a block, a definite verdict), for the share test.
const goodReceipt = () => makeReceipt({ body: { chain: 'base', address: '0xb20000000000000000000078ee7ce2fe4908108c', listed: true, symbol: 'NVDAc', valid_until: new Date(Date.parse('2026-12-17T15:06:33Z')).toISOString(), checked_block: 71646376 }, proof: { issuer: 'coinbase', addresses: 529, addresses_sha256: '2aa5be5fcd8fb932b21085d4c06827a11519808407241a461809084f8998041d', addresses_url: 'https://proofofstock.com/api/list/' + 'a'.repeat(64) + '/addresses', read_at: '2026-12-17T15:00:53Z', stale: false }, appVersion: '0.11.0', at: Date.parse('2026-12-17T15:01:33Z') })
{
  const capped = createEasSigner({ signer: holdKey(TEST_KEY), network: 'base-sepolia', attester: TEST_ADDR, attesters: KEYS, perMin: 0 })
  check('past the per-minute cap: unsigned, said as busy', capped.attest({}, 0).refused === 'busy')
  // Each caller its own share: one caller past it is refused, another still signs, and a new minute starts again.
  const shared = createEasSigner({ signer: holdKey(TEST_KEY), network: 'base-sepolia', attester: TEST_ADDR, attesters: KEYS, perMin: 5, perCaller: 2 })
  const rc = goodReceipt()
  const a1 = shared.attest(rc, 0, 'a'), a2 = shared.attest(rc, 0, 'a'), a3 = shared.attest(rc, 0, 'a')
  check('one caller past its share is refused (busy)', !!a1.attestation && !!a2.attestation && a3.refused === 'busy')
  check('...while another caller still signs, until the cap over all', !!shared.attest(rc, 0, 'b').attestation && !!shared.attest(rc, 0, 'b').attestation && !!shared.attest(rc, 0, 'c').attestation && shared.attest(rc, 0, 'd').refused === 'busy')
  check('...and a new minute starts every share again', !!shared.attest(rc, 60_000, 'a').attestation)
}

const analyticsDir = path.join(tmp, 'counter')
const mkApp = (eas, sv) => createStocksWeb({ listingHold: { enabled: false }, listLocks: false, coIssuers: { readers: coReaders }, b20: { enabled: false }, roots, fetchImpl, now: () => t, log: logTo, analytics: { dir: analyticsDir, interfaces: () => ({}) }, exam: { url: null }, x402Module: null, agentTestDir: path.join(tmp, 'at-' + (eas ? 'on' : 'off')), simulate: { fetchImpl, env }, code: { enabled: true, fetchImpl, env }, eas, ...(sv ? { signedVerdicts: sv } : {}) })
const on = mkApp(signer)
const off = mkApp(null)
// Both signers on (audit of main, 23.12): a signed verdict asked with a receipt got a receipt with no attestation and
// no lists_read. A test-only verdict key, made here from a fixed phrase; it signs nothing outside this test.
const VERDICT_SECRET = createHash('sha256').update('eas web test verdict key').digest()
const both = mkApp(signer, { key: holdKey(VERDICT_SECRET), enabled: true, blockHashOf: async () => '0x' + 'be'.repeat(32), engine: 'fedcba9876543210fedcba9876543210fedcba98' })
const pOn = (await on.start(0, '127.0.0.1')).port
const pOff = (await off.start(0, '127.0.0.1')).port
const pBoth = (await both.start(0, '127.0.0.1')).port
const texts = []
const get = async (port, p) => { const res = await fetch(`http://127.0.0.1:${port}/stocks${p}`); const text = await res.text(); texts.push(text); return JSON.parse(text) }

try {
  for (const a of [on, off, both]) {
    await a.coRefresh()
    for (let i = 0; i < 200 && !(a.codeStatus()?.chains?.base && a.codeStatus()?.chains?.robinhood); i++) await new Promise((r) => setTimeout(r, 10))
  }
  console.log('/verify?receipt=1, on')
  const sOn = await get(pOn, `/verify?chain=base&address=${LISTED}&receipt=1`)
  const att = sOn.receipt?.attestation
  const res = att ? verifyAttestation(att, { receipt: sOn.receipt, attesters: KEYS, now: t }) : null
  check('a signed receipt: the attestation verifies against the receipt it rides in', sOn.attestation_status === 'signed' && res?.status === STATUS.valid && res.statement.token === LISTED.toLowerCase() && res.statement.block === 5000, JSON.stringify({ st: sOn.attestation_status, why: sOn.attestation_refused, res }))
  check('...and the receipt\'s own hash still holds, without the attestation in it', receiptHash(sOn.receipt) === sOn.receipt.sha256)
  check('...a receipt whose attestation was stripped is still a valid unsigned receipt', (() => { const { attestation: _, ...rest } = sOn.receipt; return receiptHash(rest) === sOn.receipt.sha256 })())
  check('...its validity is the answer\'s own valid_until', Boolean(att) && Number(att.sig.message.expirationTime) === Math.floor(Date.parse(sOn.valid_until) / 1000))
  const nl = await get(pOn, `/verify?chain=base&address=${IMP}&receipt=1`)
  check('a look-alike while Dinari\'s list is unread goes out unsigned and says why (no impostor claim then)', !nl.receipt?.attestation && nl.attestation_status === 'refused' && nl.attestation_refused === 'coverage_not_definite', JSON.stringify({ s: nl.attestation_status, r: nl.attestation_refused }))
  // Dinari's reader throws in this fixture, so its list on Base was never read: /verify says "cannot tell" for an
  // address not on Coinbase's list, and the receipt must not turn that into a signed, definite "not listed".
  const unread = await get(pOn, `/verify?chain=base&address=${I1}&receipt=1`)
  check('not listed while a co-issuer list is unreadable: unsigned, said as coverage_not_definite (the answer says none)', !unread.receipt?.attestation && unread.attestation_status === 'refused' && unread.attestation_refused === 'coverage_not_definite' && unread.coverage_verdict === 'none' && unread.receipt?.verdict === 'not_listed' && (unread.co_registries_unavailable || []).includes('dinari:base'), JSON.stringify({ s: unread.attestation_status, r: unread.attestation_refused, cv: unread.coverage_verdict, v: unread.receipt?.verdict, co: unread.co_registries_unavailable }))
  check('...while a token on the list that was read is still signed listed: the answer /verify gives too (definite)', sOn.attestation_status === 'signed' && sOn.listed === true && sOn.coverage_verdict === 'definite' && (sOn.co_registries_unavailable || []).includes('dinari:base'))
  // A receipt that would otherwise be signed (a block read, a definite verdict): only the coverage decides here.
  const okReceipt = sOn.receipt && (() => { const { attestation: _, ...r } = sOn.receipt; return r })()
  check('...and the rule itself: a signable receipt is refused unless the answer\'s coverage is definite, a missing one included', !!withAttestation(signer, okReceipt, t, 'x', { coverage: 'definite' }).receipt.attestation && ['none', undefined, null, 'DEFINITE'].every((coverage) => withAttestation(signer, okReceipt, t, 'y', { coverage }).extra.attestation_refused === 'coverage_not_definite') && withAttestation(signer, okReceipt, t, 'z').extra.attestation_refused === 'coverage_not_definite')
  const rh = await get(pOn, `/verify?chain=robinhood&address=${I2}&receipt=1`)
  // A negative verdict on Robinhood Chain rests on Robinhood's list and Ondo's: the receipt names both, with when each was read.
  const lr = rh.receipt?.lists_read || []
  check('a not-listed receipt names every list read on the chain, with its read time', rh.receipt?.verdict === 'not_listed' && lr.length === 2 && ['robinhood', 'ondo'].every((i) => lr.some((l) => l.issuer === i && Number.isFinite(Date.parse(l.read_at)))) && lr.some((l) => l.issuer === rh.receipt.list.issuer && l.read_at === rh.receipt.list.read_at), JSON.stringify({ lr, rc: rh.registries_checked }))
  check('...and a listed one names none beside its own list, nor does any receipt with signing off', !('lists_read' in sOn.receipt) && !('lists_read' in (await get(pOff, `/verify?chain=robinhood&address=${I2}&receipt=1`)).receipt))
  const plain = await get(pOn, `/verify?chain=base&address=${LISTED}`)
  check('no receipt asked: no attestation and no new field', !('attestation_status' in plain) && !('receipt' in plain))

  console.log('/verify?signed=1&receipt=1, both signers on')
  const sb = await get(pBoth, `/verify?chain=base&address=${LISTED}&receipt=1&signed=1`)
  const sbRes = sb.receipt?.attestation ? verifyAttestation(sb.receipt.attestation, { receipt: sb.receipt, attesters: KEYS, now: t }) : null
  // The signed branch answered: its field is there, a verdict or the reason it was refused (here coverage_not_definite).
  check('a signed verdict with a receipt: the receipt carries its attestation, which verifies', 'signed_verdict' in sb && sb.attestation_status === 'signed' && sbRes?.status === STATUS.valid, JSON.stringify({ sv: 'signed_verdict' in sb, st: sb.attestation_status, why: sb.attestation_refused, res: sbRes?.status }))
  const rb = await get(pBoth, `/verify?chain=robinhood&address=${I2}&receipt=1&signed=1`)
  const lrb = rb.receipt?.lists_read || []
  check('...and a not-listed one names every list read on the chain, as the plain receipt does', 'signed_verdict' in rb && rb.receipt?.verdict === 'not_listed' && lrb.length === 2 && ['robinhood', 'ondo'].every((i) => lrb.some((l) => l.issuer === i)), JSON.stringify({ sv: 'signed_verdict' in rb, v: rb.receipt?.verdict, lr: lrb }))
  check('...the signed answer keeps its own fields after the receipt\'s', 'signed_verdict' in sb && Object.keys(sb).indexOf('receipt') < Object.keys(sb).indexOf('signed_verdict'))

  console.log('/verify?receipt=1, off')
  const sOff = await get(pOff, `/verify?chain=base&address=${LISTED}&receipt=1`)
  check('attestation off: no signature anywhere in the answer, and no new field', !('attestation' in sOff.receipt) && !('attestation_status' in sOff) && !('attestation_refused' in sOff) && !JSON.stringify(sOff).includes('"sig"'))
  check('...the receipt is the old one: the same bytes as the signed one without its attestation', (() => { const { attestation: _, ...rest } = sOn.receipt; return JSON.stringify(rest) === JSON.stringify(sOff.receipt) && sOff.receipt.sha256 === sOn.receipt.sha256 })())
  check('...and the rest of the answer too', (() => { const { receipt: a, attestation_status: _s, ...restOn } = sOn; const { receipt: b, ...restOff } = sOff; return JSON.stringify(restOn) === JSON.stringify(restOff) })())

  console.log('the published keys')
  const wk = await get(pOff, '/.well-known/pos-eas-attesters.json')
  check('/.well-known/pos-eas-attesters.json is served, on or off, and is the module\'s document', JSON.stringify(wk) === JSON.stringify(attestersDocument()))

  console.log('the key, nowhere')
  await new Promise((r) => setTimeout(r, 50))
  const counted = []
  const walk = (d) => { if (!fs.existsSync(d)) return; for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else counted.push(fs.readFileSync(p)) } }
  walk(analyticsDir)
  const keyIn = (s) => String(s).toLowerCase().includes(KEY_HEX)
  check('not in any answer the site gave', texts.length >= 5 && !texts.some(keyIn))
  check('not in any line it logged', lines.length > 0 && !lines.some(keyIn))
  check('not in anything the visit counter wrote', !counted.some((b) => b.toString('hex').includes(KEY_HEX) || keyIn(b.toString('utf8'))))
} finally {
  await on.stop()
  await off.stop()
  await both.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
