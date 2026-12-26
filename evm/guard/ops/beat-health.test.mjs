// evm/guard/ops/beat-health.test.mjs: the two health checks of the PosGuard testnet beat. Pure; no network.
// Run: node evm/guard/ops/beat-health.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { guardBeatChecks, beaterOf, beatersOf, readGuardBeat, BEAT_ALERT_MIN, anchorsWatchedOf, guardAnchorChecks, readAnchors, readAnchoredTokens, guardHealthChecks, readScanState, writeScanState, anchorScanFile, ANCHORED_TOPIC, LOG_CHUNK, MAX_RANGES_PER_PASS, PASS_BUDGET_MS } from './beat-health.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const NOW = 1_800_000_000
const B = '0x' + 'ab'.repeat(20)
const rec = (beater) => ({ testnet: true, chain_id: 84532, contracts: { PosGuard: { address: '0x' + 'cd'.repeat(20) } }, roles: { beater } })
const gwei = 1_000_000_000n

check('no beater named: nothing checked, nothing said', guardBeatChecks({ record: rec(null), read: null, nowS: NOW }).length === 0 && beaterOf({ ...rec(B), testnet: false }) === null)
const fresh = guardBeatChecks({ record: rec(B), read: { lastBeat: NOW - 300, balanceWei: String(10n ** 16n), gasPriceWei: String(gwei / 100n) }, nowS: NOW })
check('a beat 5 min old and a full balance: both clear', fresh.length === 2 && fresh.every((c) => !c.bad))
const old = guardBeatChecks({ record: rec(B), read: { lastBeat: NOW - (BEAT_ALERT_MIN + 1) * 60, balanceWei: '1', gasPriceWei: String(gwei / 100n) }, nowS: NOW })
check('a beat older than the limit: posguard:beat is bad and names the unit', old[0].key === 'posguard:beat' && old[0].bad && /pos-guard-beat/.test(old[0].text))
check('a balance for under 3 days of beats: posguard:balance is bad', old[1].key === 'posguard:balance' && old[1].bad)
check('no beat ever: bad', guardBeatChecks({ record: rec(B), read: { lastBeat: 0, balanceWei: String(10n ** 18n), gasPriceWei: '1' }, nowS: NOW })[0].bad)
check('an unreadable chain: bad, one line', (() => { const c = guardBeatChecks({ record: rec(B), read: { error: 'x: down' }, nowS: NOW }); return c.length === 1 && c[0].bad })())
// 3 days at 0.01 gwei: 3 * 288 * 50000 * 1e7 = 4.32e14 wei.
check('the line is three days at the current price', !guardBeatChecks({ record: rec(B), read: { lastBeat: NOW, balanceWei: String(433n * 10n ** 12n), gasPriceWei: String(gwei / 100n) }, nowS: NOW })[1].bad &&
  guardBeatChecks({ record: rec(B), read: { lastBeat: NOW, balanceWei: String(431n * 10n ** 12n), gasPriceWei: String(gwei / 100n) }, nowS: NOW })[1].bad)
// Two beaters from launch (audit 18.12): the record names both; the poorer one decides and is named.
const B2 = '0x' + 'ef'.repeat(20)
const two = { ...rec(null), roles: { beaters: [B, B2] } }
check('two beaters named: both are read', beatersOf(two).join() === [B, B2].join() && beaterOf(two) === B)
const poor = guardBeatChecks({ record: two, read: { lastBeat: NOW - 60, balances: [String(10n ** 16n), '1'], gasPriceWei: String(gwei / 100n) }, nowS: NOW })
check('...one beater short of test ETH: bad, and it is the one named', poor[1].bad && poor[1].text.includes(B2) && !poor[1].text.includes(B))
check('...both funded: clear', !guardBeatChecks({ record: two, read: { lastBeat: NOW - 60, balances: [String(10n ** 16n), String(10n ** 16n)], gasPriceWei: String(gwei / 100n) }, nowS: NOW })[1].bad)
const down = async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }) }
check('reading with every node down gives an error, never a throw', (await readGuardBeat({ record: rec(B), fetchImpl: down })).error != null)
// Anchors (review of #784): a stored anchor the issuer no longer proves is "Anchored token not listed" until cleared.
const DS = '0x' + '11'.repeat(20), CB = '0x' + '22'.repeat(20), X = '0x' + '33'.repeat(20), L1 = '0x' + '44'.repeat(20), L2 = '0x' + '55'.repeat(20)
const GUARD_AT = 1000
const arec = { ...rec(B), contracts: { PosGuard: { address: '0x' + 'cd'.repeat(20), block: GUARD_AT } }, test_tokens: { dinari_standin: { address: DS }, coinbase_standin: { address: CB } }, anchors_watched: [X, DS] }
check('record tokens: the test tokens and anchors_watched, once each', anchorsWatchedOf(arec).join() === [DS, CB, X].join())
check('...none for the previous guard (no clearAnchor there) or a superseded record', anchorsWatchedOf({ ...arec, pre_audit: true }).length === 0 && anchorsWatchedOf({ ...arec, superseded: 'x' }).length === 0)
check('the state file sits beside the alert state (the unit\'s StateDirectory), or where POSGUARD_ANCHOR_SCAN says', anchorScanFile({ STP_ALERT_STATE: '/x/y/state.json' }).replace(/\\/g, '/') === '/x/y/posguard-anchors.json' && anchorScanFile({}).replace(/\\/g, '/') === '/var/lib/stp-alerts/posguard-anchors.json' && anchorScanFile({ POSGUARD_ANCHOR_SCAN: '/z.json' }) === '/z.json')
check('the topic is Anchored(uint8,address,bytes32)', ANCHORED_TOPIC.startsWith('0x63bd5eca') && ANCHORED_TOPIC.length === 66)
const notListed = guardAnchorChecks({ record: arec, read: { notHolding: [DS], watched: [DS] } })
check('a watched anchor clearAnchor would delete: posguard:anchors is bad, says so and names the token and the call', notListed.length === 1 && notListed[0].key === 'posguard:anchors' && notListed[0].bad && /Anchored token not listed/.test(notListed[0].text) && notListed[0].text.includes(DS) && /clearAnchor/.test(notListed[0].text))
check('...every anchor holding: clear', !guardAnchorChecks({ record: arec, read: { notHolding: [], watched: [DS] } })[0].bad)
check('...nodes failing: not checked, no alert either way', guardAnchorChecks({ record: arec, read: { error: 'down' } }).length === 0)
check('...a wrong chain or no contract (definite): bad', guardAnchorChecks({ record: arec, read: { error: 'no contract', definite: true } })[0].bad)

const word = (a) => '0x' + '0'.repeat(24) + a.slice(2)
/** A fake Base Sepolia node: `logs` are [block, token]; `clearable` the tokens whose clearAnchor would succeed;
 *  `failLogsAt`: the eth_getLogs call (counted from 1) that fails. */
const node = ({ chainId = '0x14a34', code = '0x6080', head = 120_000, logs = [], clearable = [], down = [], seen = [], failLogsAt = 0 } = {}) => {
  let logCalls = 0
  return async (url, init) => {
    if (down.some((d) => url.includes(d))) throw Object.assign(new Error('x'), { name: 'TimeoutError' })
    const body = JSON.parse(init.body)
    const res = (result) => ({ ok: true, json: async () => ({ result }) })
    seen.push([url, body.method, body.params])
    if (body.method === 'eth_chainId') return res(chainId)
    if (body.method === 'eth_getCode') return res(code)
    if (body.method === 'eth_blockNumber') return res('0x' + head.toString(16))
    if (body.method === 'eth_getLogs') {
      if (++logCalls === failLogsAt) throw Object.assign(new Error('x'), { name: 'TimeoutError' })
      const { fromBlock, toBlock, topics } = body.params[0]
      if (topics[0] !== ANCHORED_TOPIC) throw new Error('wrong topic')
      if (Number(toBlock) - Number(fromBlock) + 1 > LOG_CHUNK) return { ok: true, json: async () => ({ error: { message: 'exceed maximum block range: 50000' } }) }
      return res(logs.filter(([b]) => b >= Number(fromBlock) && b <= Number(toBlock)).map(([, t]) => ({ topics: [ANCHORED_TOPIC, '0x' + '0'.repeat(63) + '3', word(t)] })))
    }
    if (body.method === 'eth_call') {
      const data = body.params[0].data
      if (!data.startsWith('0x854dc556')) return res('0x' + '0'.repeat(63) + '1' + '0'.repeat(64 * 3)) // global(): a beat
      const token = '0x' + data.slice(-40)
      return { ok: true, json: async () => (clearable.includes(token) ? { result: '0x' } : { error: { code: 3, message: 'execution reverted' } }) }
    }
    if (body.method === 'eth_gasPrice') return res('0x1')
    if (body.method === 'eth_getBalance') return res('0x' + (10n ** 18n).toString(16))
    throw new Error('unexpected ' + body.method)
  }
}
const ranges = (seen) => seen.filter(([, m]) => m === 'eth_getLogs').map(([, , p]) => [Number(p[0].fromBlock), Number(p[0].toBlock)])
const contiguous = (r, from) => r.length > 0 && r[0][0] === from && r.every(([f, t], i) => t - f + 1 <= LOG_CHUNK && (i === 0 || f === r[i - 1][1] + 1))
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'beat-health-'))
let fileN = 0
const stateFile = () => path.join(tmpRoot, `scan-${++fileN}`, 'posguard-anchors.json')
try {
  {
    const seen = [], file = stateFile()
    const r = await readAnchors({ record: arec, stateFile: file, fetchImpl: node({ logs: [[GUARD_AT + 5, L1], [GUARD_AT + 60_000, L2], [GUARD_AT + 60_001, DS]], clearable: [L2, CB], seen }) })
    check('the watch list: the record\'s tokens and every Anchored token from the guard\'s first block', JSON.stringify(r.watched) === JSON.stringify([DS, CB, X, L1, L2]) && !r.catchingUp)
    check('...clearAnchor simulated per token: a success is "not holding", a revert is "keep"', JSON.stringify(r.notHolding) === JSON.stringify([CB, L2]))
    const rg = ranges(seen)
    check('...the logs read in ranges of at most 50 000 blocks, from the guard\'s block to the head, without gaps', rg.length === 3 && contiguous(rg, GUARD_AT) && rg[2][1] === 120_000, JSON.stringify(rg))
    check('...one chain id and one code read per pass', seen.filter(([, m]) => m === 'eth_getCode').length === 1 && seen.filter(([, m]) => m === 'eth_chainId').length === 1)
    const st = readScanState(file)
    check('...the position saved in the state file: the guard, the head, the tokens seen', st && st.to === 120_000 && st.guard === arec.contracts.PosGuard.address && st.tokens.sort().join() === [L1, L2, DS].sort().join())
    const seen2 = []
    await readAnchors({ record: arec, stateFile: file, fetchImpl: node({ head: 130_000, logs: [[125_000, X]], seen: seen2 }) })
    const rg2 = ranges(seen2)
    check('a second pass (a new process) resumes from the file: only the new blocks', rg2.length === 1 && rg2[0][0] === 120_001 && rg2[0][1] === 130_000, JSON.stringify(rg2))
  }
  {
    // A guard far behind the head: 25 ranges, spread over passes of at most MAX_RANGES_PER_PASS.
    const file = stateFile(), head = GUARD_AT + 25 * LOG_CHUNK - 1, all = []
    const logs = [[GUARD_AT + 3 * LOG_CHUNK, L1], [GUARD_AT + 22 * LOG_CHUNK, L2]]
    const passes = []
    for (let i = 0; i < 4; i++) {
      const seen = [], notChecked = []
      const checks = await guardHealthChecks({ record: arec, stateFile: file, notChecked, fetchImpl: node({ head, logs, seen }) })
      passes.push({ n: ranges(seen).length, notChecked, anchors: checks.filter((c) => c.key === 'posguard:anchors') })
      all.push(...ranges(seen))
    }
    check('a large first range is spread over several passes, none over the cap', passes.map((p) => p.n).join() === '10,10,5,0' && passes.every((p) => p.n <= MAX_RANGES_PER_PASS), passes.map((p) => p.n).join())
    check('...the passes together read every block once, in order', contiguous(all, GUARD_AT) && all[all.length - 1][1] === head && all.length === 25)
    check('...while behind: "not checked (catching up: block X of Y)", never "every anchor holds"', passes[0].anchors.length === 0 && passes[0].notChecked.some((t) => t.includes(`catching up: block ${GUARD_AT + 10 * LOG_CHUNK - 1} of ${head}`)) && passes[1].anchors.length === 0)
    check('...caught up: the anchors line comes back', passes[2].anchors.length === 1 && !passes[2].anchors[0].bad && passes[2].notChecked.length === 0)
  }
  {
    const file = stateFile(), head = GUARD_AT + 25 * LOG_CHUNK - 1
    const r = await readAnchors({ record: arec, stateFile: file, fetchImpl: node({ head, logs: [[GUARD_AT + 2, L1]], clearable: [L1] }) })
    check('behind, but an anchor already found is not holding: said at once', r.catchingUp && guardAnchorChecks({ record: arec, read: r })[0].bad && r.notHolding.includes(L1))
  }
  {
    let t = 0
    const seen = []
    const r = await readAnchoredTokens({ guard: X, fromBlock: GUARD_AT, head: GUARD_AT + 25 * LOG_CHUNK, stateFile: stateFile(), clock: () => (t += 20_000), fetchImpl: node({ seen }) })
    check('the time budget stops a pass early, between ranges', !r.done && ranges(seen).length < MAX_RANGES_PER_PASS && ranges(seen).length >= 1 && PASS_BUDGET_MS <= 60_000, String(ranges(seen).length))
  }
  {
    const file = stateFile()
    const r = await readAnchors({ record: arec, stateFile: file, fetchImpl: node({ head: GUARD_AT + 5 * LOG_CHUNK, failLogsAt: 3 }) })
    const st = readScanState(file)
    check('a node failing mid-pass: not checked, and the ranges read before it are kept', r.error && !r.definite && st && st.to === GUARD_AT + 2 * LOG_CHUNK - 1)
  }
  {
    const file = stateFile()
    writeScanState(file, { guard: arec.contracts.PosGuard.address, to: 5000, tokens: [L1] })
    const left = fs.readdirSync(path.dirname(file))
    check('the state file is written atomically: one file, no temporary left', left.length === 1 && left[0] === 'posguard-anchors.json')
    const blocker = path.join(tmpRoot, 'not-a-dir')
    fs.writeFileSync(blocker, 'x')
    check('...a write that cannot land says so and leaves nothing behind', writeScanState(path.join(blocker, 'f.json'), { guard: X, to: 1, tokens: [] }) === false)
    for (const bad of ['{not json', JSON.stringify({ v: 1, guard: 'nope', to: 1, tokens: [] }), JSON.stringify({ v: 1, guard: X, to: -1, tokens: [] }), JSON.stringify({ v: 1, guard: X, to: 1, tokens: ['0x12'] }), JSON.stringify({ v: 2, guard: X, to: 1, tokens: [] })]) {
      fs.writeFileSync(file, bad)
      if (readScanState(file) !== null) check('a corrupt state file is ignored: ' + bad.slice(0, 30), false)
    }
    fs.writeFileSync(file, '{not json')
    const seen = []
    await readAnchors({ record: arec, stateFile: file, fetchImpl: node({ head: GUARD_AT + 10, seen }) })
    check('...a corrupt or foreign state file is ignored: the scan starts at the guard\'s first block', ranges(seen)[0][0] === GUARD_AT && readScanState(file).to === GUARD_AT + 10)
    writeScanState(file, { guard: X, to: 900_000, tokens: [L2] })
    const seen2 = []
    const r = await readAnchors({ record: arec, stateFile: file, fetchImpl: node({ head: GUARD_AT + 10, seen: seen2 }) })
    check('...a position saved for another guard is not used', ranges(seen2)[0][0] === GUARD_AT && !r.watched.includes(L2))
  }
  {
    const r = await readAnchors({ record: arec, stateFile: stateFile(), fetchImpl: node({ code: '0x' }) })
    check('no contract at the record\'s address: a definite error, and no token read as "not listed"', r.definite === true && /no contract/.test(r.error) && !r.notHolding)
    const c = await readAnchors({ record: arec, stateFile: stateFile(), fetchImpl: node({ chainId: '0x2105' }) })
    check('another chain: a definite error', c.definite === true && /chain 8453/.test(c.error))
    const d = await readAnchors({ record: arec, stateFile: stateFile(), fetchImpl: node({ down: ['publicnode'] }) })
    check('the log node down: an error that is not definite', d.error && !d.definite)
    const nb = await readAnchors({ record: { ...arec, deployed_at_block: undefined, contracts: { PosGuard: { address: arec.contracts.PosGuard.address } } }, stateFile: stateFile(), fetchImpl: node() })
    check('a record without the guard\'s first block: a definite error (alert), nothing scanned from 0', nb.definite === true && /first block/.test(nb.error))
    const na = await readAnchors({ record: { ...arec, contracts: {} }, stateFile: stateFile(), fetchImpl: node() })
    check('a record without the guard\'s address: an error, never a throw', !!na.error)
  }
  {
    const notChecked = [], seen = []
    const checks = await guardHealthChecks({ record: arec, notChecked, stateFile: stateFile(), fetchImpl: node({ down: ['publicnode'], seen }) })
    check('a pass with the log node down: no posguard:anchors line, "not checked" said once, the beat still read', !checks.some((c) => c.key === 'posguard:anchors') && notChecked.length === 1 && /anchors/.test(notChecked[0]) && checks.some((c) => c.key === 'posguard:beat'))
    const seen2 = []
    await guardHealthChecks({ record: arec, notChecked: [], stateFile: stateFile(), fetchImpl: node({ seen: seen2 }) })
    const firstLogs = seen2.findIndex(([, m]) => m === 'eth_getLogs'), firstBeat = seen2.findIndex(([, m, p]) => m === 'eth_call' && !p[0].data.startsWith('0x854dc556'))
    check('the beat is read before the anchors scan starts', firstBeat >= 0 && firstLogs > firstBeat)
  }
} finally { fs.rmSync(tmpRoot, { recursive: true, force: true }) }
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
