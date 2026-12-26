// evm/guard/scripts/live-check.mjs: the issuer reads PosGuard depends on, asked of live mainnet nodes, read-only.
//
// Why a script and not a fork test: Base's B20 factory and policy registry are precompiles in Base's node, so a local
// fork cannot run them. This asks a live node the very calls the contract makes and prints counts only, never rows.
//
//   Base       every Coinbase token on Coinbase's own list: isB20(token) on the precompile, and a salt s with
//              getB20Address(ASSET, COINBASE_FACTORY, s) == token. Coinbase's salts are small integers (the deploy
//              event's data word 3), so they are found by asking the precompile for s = 1..MAX_SALT.
//   Robinhood  tokenAddress(id) of Robinhood's factory for the ids given with --rh-id (none by default).
//
// ⚠ READ-ONLY. eth_call and eth_blockNumber only, through public nodes (the defaults below are the ones the repository
//   already reads; --base-rpc / --rh-rpc override). Never prints a node address.
//
// Run: node evm/guard/scripts/live-check.mjs [--max-salt 600] [--rh-id 0x...]
import { pathToFileURL } from 'node:url'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { COINBASE_URL, cappedJson } from '../../core/stocks/registries.mjs'

export const PINS = Object.freeze({
  b20Factory: '0xb20f000000000000000000000000000000000000',
  b20PolicyRegistry: '0x8453000000000000000000000000000000000002',
  cbFactory: '0x4ba3e29e254f25e94e61c4c9d67b37027331534d',
  rhFactory: '0x4783c67b63de2b358ac5951a7d41f47a38f3c046',
  rhBeacon: '0xe10b6f6b275de231345c20d14ab812db62151b00',
  dshareFactory: '0xbce6410a175a1c9b1a25d38d7e1a900f8393bc4d',
  // Dinari's dShare beacon: the factory's own dShareBeacon storage and every dShare's ERC-1967 beacon slot (read 25.12;
  // test/fork/BaseFork.t.sol checks both).
  dshareBeacon: '0x6aa1bda7e764bc62589e64f371a4022b80b3c72a',
})

const sel = (sig) => Buffer.from(keccak_256(Buffer.from(sig))).toString('hex').slice(0, 8)
const word = (hex) => hex.replace(/^0x/, '').padStart(64, '0')
const addrOf = (w) => (typeof w === 'string' && w.length >= 42 ? ('0x' + w.slice(-40)).toLowerCase() : null)

export const callData = {
  isB20: (t) => '0x' + sel('isB20(address)') + word(t),
  getB20Address: (salt) => '0x' + sel('getB20Address(uint8,address,bytes32)') + word('0') + word(PINS.cbFactory) + word(salt.toString(16)),
  tokenAddress: (id) => '0x' + sel('tokenAddress(bytes32)') + word(id),
}

async function batch (url, calls) {
  const body = calls.map(([to, data], id) => ({ jsonrpc: '2.0', id, method: 'eth_call', params: [{ to, data }, 'latest'] }))
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error('node answered ' + r.status)
  const out = await r.json()
  if (!Array.isArray(out)) throw new Error('node refused the batch')
  return calls.map((_, i) => { const x = out.find((o) => o.id === i); return x && !x.error ? x.result : null })
}

export async function checkCoinbase ({ url, maxSalt = 600, fetchList = null } = {}) {
  const list = fetchList ? await fetchList() : await coinbaseList()
  const want = new Set(list.map((a) => a.toLowerCase()))
  const saltOf = new Map()
  for (let s = 1; s <= maxSalt; s += 100) {
    const salts = Array.from({ length: Math.min(100, maxSalt - s + 1) }, (_, i) => s + i)
    const res = await batch(url, salts.map((x) => [PINS.b20Factory, callData.getB20Address(x)]))
    res.forEach((r, i) => { const a = addrOf(r); if (a && want.has(a)) saltOf.set(a, salts[i]) })
  }
  const found = [...saltOf.keys()]
  let b20 = 0
  for (let i = 0; i < found.length; i += 100) {
    const res = await batch(url, found.slice(i, i + 100).map((t) => [PINS.b20Factory, callData.isB20(t)]))
    b20 += res.filter((r) => r && BigInt(r) === 1n).length
  }
  return { listed: want.size, salt_found: found.length, is_b20: b20, max_salt_used: found.length ? Math.max(...saltOf.values()) : 0, max_salt_tried: maxSalt }
}

async function coinbaseList () {
  const out = []
  let token = null
  for (let page = 0; page < 20; page++) {
    const u = COINBASE_URL + '?limit=100' + (token ? '&page_token=' + encodeURIComponent(token) : '')
    const r = await fetch(u, { signal: AbortSignal.timeout(20_000) })
    const j = await cappedJson(r, 8 * 1024 * 1024, 'coinbase')
    for (const t of j.tokens || []) if (/^0x[0-9a-fA-F]{40}$/.test(t.contract_address || '')) out.push(t.contract_address)
    token = j.next_page_token
    if (!token) break
  }
  return out
}

export async function checkRobinhood ({ url, ids }) {
  if (!ids.length) return { ids: 0 }
  const res = await batch(url, ids.map((id) => [PINS.rhFactory, callData.tokenAddress(id)]))
  return { ids: ids.length, mapped: res.filter((r) => addrOf(r) && !/^0x0{40}$/.test(addrOf(r))).length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
  const ids = process.argv.flatMap((v, i) => (process.argv[i - 1] === '--rh-id' ? [v] : []))
  const base = await checkCoinbase({ url: arg('--base-rpc', 'https://base-rpc.publicnode.com'), maxSalt: Number(arg('--max-salt', 600)) })
  console.log('coinbase', JSON.stringify(base))
  const rh = await checkRobinhood({ url: arg('--rh-rpc', 'https://rpc.mainnet.chain.robinhood.com'), ids })
  console.log('robinhood', JSON.stringify(rh))
}
