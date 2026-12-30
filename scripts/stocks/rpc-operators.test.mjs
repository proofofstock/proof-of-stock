// scripts/stocks/rpc-operators.test.mjs: one operator is one vote, the log range a host may set, and no keyless
// Tenderly gateway anywhere (owner, 09.12). Synthetic URLs only; nothing is asked of any node.
//
// Run: node scripts/stocks/rpc-operators.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { operatorOf as dinariOperatorOf } from '../../evm/core/stocks/registries.mjs'
import { operatorOf, sameOperator, oneByOperator, logsRangeOf, redactUrls, LOGS_RANGE_MIN, LOGS_RANGE_MAX, isRangeRefusal, logsFitting } from './rpc-operators.mjs'
import { pinTag } from '../../apps/b20-reader.mjs'
import { witnessMirror } from './anchor-mirror.mjs'
import { MIRRORS, updateMirror, mirrorRangeOf } from './issuer-mirror.mjs'
import { BUYS_CHAINS, buysLogsRange } from './impostor-buyers.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

console.log('one operator is one vote')
{
  check('an operator is the registrable domain, lower case', operatorOf('https://Base-RPC.publicnode.com/') === 'publicnode.com' && operatorOf('https://mainnet.base.org') === 'base.org' && operatorOf('https://rpc-a.test') === 'rpc-a.test')
  check('a keyed dRPC node and the keyless dRPC endpoint are one operator, whatever the domain', operatorOf('https://lb.drpc.live/base/KEY') === operatorOf('https://base.drpc.org') && sameOperator('https://lb.drpc.org/ogrpc?network=base&dkey=KEY', 'https://base.drpc.org'))
  check('the Dinari reader counts operators as this module does: dRPC keyed and keyless are one, a country domain keeps three labels', dinariOperatorOf('lb.drpc.live') === 'drpc.org' && dinariOperatorOf('base.drpc.org') === 'drpc.org' && ['https://lb.drpc.live/base/KEY', 'https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://node.example.co.uk'].every((u) => operatorOf(u) === dinariOperatorOf(new URL(u).hostname)))
  check('...and the key is never part of the name', !String(operatorOf('https://lb.drpc.live/base/SECRETKEY')).includes('SECRET') && !String(operatorOf('https://lb.drpc.org/ogrpc?dkey=SECRETKEY')).includes('SECRET'))
  check('two operators are two', !sameOperator('https://base.drpc.org', 'https://base-rpc.publicnode.com') && !sameOperator('https://x', null))
  check('oneByOperator keeps the first of each operator, in order', JSON.stringify(oneByOperator(['https://lb.drpc.live/k', 'https://base.drpc.org', 'https://base-rpc.publicnode.com', null, 'not a url'])) === JSON.stringify(['https://lb.drpc.live/k', 'https://base-rpc.publicnode.com']))
}

console.log('the log range a host may set')
{
  check('unset: the caller\'s safe default', logsRangeOf('base', 1000, {}) === 1000 && logsRangeOf('base', 1000, { STP_LOGS_RANGE_BASE: '' }) === 1000)
  check('set: STP_LOGS_RANGE_<CHAIN>, per chain', logsRangeOf('base', 1000, { STP_LOGS_RANGE_BASE: '10000' }) === 10000 && logsRangeOf('robinhood', 10_000_000, { STP_LOGS_RANGE_BASE: '50', STP_LOGS_RANGE_ROBINHOOD: '100000' }) === 100000)
  check('a value that is not a whole number inside the bounds is ignored: the default stays', [String(LOGS_RANGE_MIN - 1), String(LOGS_RANGE_MAX + 1), '1e3x', '-5', '2.5', 'all', '0', '-1000', '1000.5', '1e4', '0x2710', ' -50 ', 'Infinity', 'NaN'].every((v) => logsRangeOf('base', 1000, { STP_LOGS_RANGE_BASE: v }) === 1000))
  check('the defaults are unchanged: Base 1,000 blocks a call, Robinhood 10,000,000', MIRRORS.base.range === 1000 && MIRRORS.robinhood.range === 10_000_000 && BUYS_CHAINS.base.logsRange === 1000 && BUYS_CHAINS.robinhood.logsRange === 10_000_000)
  check('the look-alike buyers take the same variable', buysLogsRange('base', {}) === 1000 && buysLogsRange('base', { STP_LOGS_RANGE_BASE: '5000' }) === 5000 && buysLogsRange('robinhood', { STP_LOGS_RANGE_ROBINHOOD: '200000' }) === 200000)
  // The issuer mirror's scan, asked with a narrower range than its default: every eth_getLogs keeps to it.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-ops-'))
  const spans = []
  const fetchImpl = async (_url, init) => {
    const b = JSON.parse(init.body)
    if (b.method === 'eth_getBlockByNumber') return new Response(JSON.stringify({ result: { number: '0x' + (300_000).toString(16), timestamp: '0x' + (1_764_000_000).toString(16) } }))
    if (b.method === 'eth_blockNumber') return new Response(JSON.stringify({ result: '0x' + (300_999).toString(16) }))
    const p = b.params[0]; spans.push(parseInt(p.toBlock, 16) - parseInt(p.fromBlock, 16) + 1)
    return new Response(JSON.stringify({ result: [] }))
  }
  const r = await updateMirror({ chain: 'robinhood', dir: tmp, fetchImpl, env: { STP_LOGS_RPC_ROBINHOOD: 'https://own.example/KEY', STP_LOGS_RANGE_ROBINHOOD: '100000' }, paceMs: 0, clock: () => Date.parse('2026-11-25T12:00:00Z') })
  check('the issuer mirror keeps every log query to STP_LOGS_RANGE_<CHAIN>', r.ok && spans.length >= 3 && spans.every((n) => n <= 100000) && spans[0] === 100000, JSON.stringify(spans.slice(0, 4)))
  fs.rmSync(tmp, { recursive: true, force: true })
  // Outside review, 09.12: the host's range is its own node's. With no STP_LOGS_RPC_<CHAIN>, the built-in keyless node is
  // asked at the mirror's own range, never the host's.
  check("...only on the host's own node: the built-in keyless node keeps the mirror's range", mirrorRangeOf('base', { STP_LOGS_RANGE_BASE: '50000' }) === MIRRORS.base.range && mirrorRangeOf('base', { STP_LOGS_RPC_BASE: 'https://own.example/KEY', STP_LOGS_RANGE_BASE: '50000' }) === 50000)
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-ops-'))
  spans.length = 0
  await updateMirror({ chain: 'robinhood', dir: tmp2, fetchImpl, env: { STP_LOGS_RANGE_ROBINHOOD: '100000' }, paceMs: 0, clock: () => Date.parse('2026-11-25T12:00:00Z') })
  check("...a mirror run with no node of the host's asks the built-in node at the mirror's range, not the host's", spans.length > 0 && spans[0] > 100000 && spans.every((n) => n <= MIRRORS.robinhood.range), JSON.stringify(spans.slice(0, 4)))
  fs.rmSync(tmp2, { recursive: true, force: true })
}

console.log('a node failure never carries its URL (audit, 09.12)')
{
  check('redactUrls: every URL in a text replaced, the rest kept', redactUrls('Failed to parse URL from https://lb.drpc.live/base/KEY?dkey=K2 (x)') === 'Failed to parse URL from <node> (x)')
  // The issuer mirror stores a failed run's error in its file and journal: a node that throws with its URL in the text.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-redact-'))
  const keyed = 'https://key-SECRETSUB.example/base/SECRETPATH?dkey=SECRETQ'
  const r = await updateMirror({ chain: 'robinhood', dir: tmp, fetchImpl: async (u) => { throw new Error('Failed to parse URL from ' + u) }, env: { STP_LOGS_RPC_ROBINHOOD: keyed }, paceMs: 0, clock: () => Date.parse('2026-11-25T12:00:00Z') })
  const kept = fs.existsSync(path.join(tmp, 'mirror.json')) ? fs.readFileSync(path.join(tmp, 'mirror.json'), 'utf8') : ''
  check('the issuer mirror keeps a failed run\x27s error without the node URL, in its answer and in its file', !r.ok && /<node>/.test(String(r.error)) && !/SECRET/.test(String(r.error)) && !/SECRET/.test(kept), String(r.error))
  fs.rmSync(tmp, { recursive: true, force: true })
  // The B20 reader and an anchor witness name a node by its operator: a provider may key by subdomain.
  let detail = null
  try { await pinTag(async () => ({ ok: false, status: 429 }), 'https://SECRETSUB.lb.drpc.live/base/SECRETPATH') } catch (e) { detail = e.detail }
  check('a B20 read failure names the operator only, never a subdomain, a path or a key', detail === 'drpc.org:429', String(detail))
  const w = await witnessMirror({ chain: 'base', tx: '0x' + 'ab'.repeat(32), day: '2026-12-09', sha256: 'ab'.repeat(32), from: '0x' + '11'.repeat(20), urls: ['https://SECRETSUB.publicnode.com/SECRETPATH'], fetchImpl: async (u) => { throw new Error('fetch failed at ' + u) } })
  check('an anchor witness that failed is named by its operator, and its error carries no URL', !/SECRET/.test(JSON.stringify(w)) && JSON.stringify(w).includes('publicnode.com'), JSON.stringify(w))
}

console.log('no keyless Tenderly gateway anywhere (owner, 09.12)')
{
  // Every source file outside tests: the gateway is named nowhere as a node to ask.
  const hits = []
  const walk = (dir) => {
    for (const n of fs.readdirSync(dir, { withFileTypes: true })) {
      if (n.name.startsWith('.') || n.name === 'node_modules') continue
      const p = path.join(dir, n.name)
      if (n.isDirectory()) walk(p)
      else if (/\.(mjs|js|json|service|timer|sh)$/.test(n.name) && !/\.test\.mjs$|mutations\.json$/.test(n.name) && n.name !== 'x402.mjs' && fs.readFileSync(p, 'utf8').includes('gateway.tenderly.co')) hits.push(path.relative(ROOT, p))
    }
  }
  for (const d of ['apps', 'scripts', 'evm', 'packages', 'deployment']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d))
  check('no source file, unit or script names the Tenderly gateway', hits.length === 0, hits.join(', '))
}

console.log("a node's refusal of a log window, in both of dRPC's wordings (10.12, 28.12)")
{
  const SPAN = 'eth_getLogs range over 100000 blocks is not supported on robinhood', AREA = 'eth_getLogs on robinhood is limited to 200000 addresses x blocks and this request needs 399604, narrow the fromBlock/toBlock range or filter on fewer addresses'
  check('both are a refusal of the width; another error is not', [SPAN, 'answered 500: ' + AREA].every((m) => isRangeRefusal(new Error(m))) && !isRangeRefusal(new Error('internal error')) && !isRangeRefusal(new Error('limited to 100 requests a second')))
  const asked = []
  const got = await logsFitting(async (a, b) => { asked.push(b - a + 1); if (b - a + 1 > 2_000) throw new Error(AREA); return ['x'] }, 1, 5_000)
  check('a window refused for its addresses times blocks is halved until it is served', got.to === 1_250 && got.logs.length === 1 && asked.join() === '5000,2500,1250', JSON.stringify([asked, got]))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
