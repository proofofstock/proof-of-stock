// scripts/loadtest/fake-upstreams.mjs: every outside service the site calls, on one local port, for a capacity run
// (scripts/loadtest/README.md). The site under test sends https://<host><path> here as http://127.0.0.1:<port>/<host><path>.
//   the issuers' lists       made-up lists from scripts/loadtest/synthetic.mjs
//   Base / Robinhood nodes   apps/simulate/fake-world.mjs, one world per chain, holding the first made-up token
//   KyberSwap                the same fake worlds
//   anything else            404
// Each answer waits a latency drawn around a median per kind (--rpc-ms, --kyber-ms, --issuer-ms; log-normal, --jitter
// its spread), so the site holds its sockets and promises as long as it would against the real services.
// GET /__stats answers the calls counted per kind since the last /__stats/reset.
//
// Run: node scripts/loadtest/fake-upstreams.mjs --port 4900 [--rpc-ms 200] [--kyber-ms 300] [--issuer-ms 500] [--jitter 0.35]
//        [--no-aerodrome]
import http from 'node:http'
import { parseArgs } from 'node:util'
import { world, at, strip } from '../../apps/simulate/fake-world.mjs'
import { decodeAggregate3Calldata, MULTICALL3 } from '../stocks/onchain-pools.mjs'
import { SELECTORS as AERO, SLIPSTREAM } from '../../apps/simulate/quote-aerodrome.mjs'
import { addresses, registries } from './synthetic.mjs'

const { values: o } = parseArgs({ options: {
  port: { type: 'string', default: '4900' }, 'rpc-ms': { type: 'string', default: '200' }, 'kyber-ms': { type: 'string', default: '300' },
  'issuer-ms': { type: 'string', default: '500' }, jitter: { type: 'string', default: '0.35' },
  base: { type: 'string', default: '450' }, robinhood: { type: 'string', default: '170' },
  // No Aerodrome pool for the token: KyberSwap is the only venue, so every quote takes the aggregator's cap.
  'no-aerodrome': { type: 'boolean', default: false },
} })
const addr = addresses({ base: Number(o.base), robinhood: Number(o.robinhood) })
const lists = registries(addr)
// Quotes in proportion to the size, so any size fits the token's reference price (100 USD, 8 decimals, against a
// 6-decimal stable: one base unit in buys one out), less 0.4% on a buy and 0.2% on a sell; the fake worlds' own fixed
// amounts would fit only their tests' 25 USD and make every other size an early no_fit_quote.
const buyOut = (a) => a * 996n / 1000n, sellOut = (a) => a * 998n / 1000n
const kyberOut = (amt, sell) => (sell ? sellOut(amt) : buyOut(amt))
const venue = o['no-aerodrome'] ? { pools: {} } : {}
const worlds = { base: world('base', { token: addr.base[0], kyberOut, ...venue }), robinhood: world('robinhood', { token: addr.robinhood[0], kyberOut, ...venue }) }
const built = new Map() // KyberSwap calldata → amountIn, so the dry run of a built swap credits what its quote said
const QUOTER = new Set(SLIPSTREAM.map((d) => String(d.quoter).toLowerCase()))
/** Set the world's amounts for this one RPC request (the fake world answers synchronously, so nothing interleaves). */
function tune (wd, body) {
  let b; try { b = JSON.parse(body) } catch (_) { return }
  const p = b.params || [], calls = []
  if (b.method === 'eth_call' || b.method === 'eth_estimateGas') calls.push(p[0] || {})
  if (b.method === 'eth_simulateV1') calls.push(...(p[0]?.blockStateCalls?.[0]?.calls || []))
  for (const c of calls) {
    const d = String(c.data || '').toLowerCase(), to = String(c.to || '').toLowerCase()
    if (built.has(d)) wd.amountOut = buyOut(built.get(d))
    else if (strip(d).startsWith(AERO.exactInputSingle)) wd.amountOut = buyOut(at(d, 5))
    if (to === MULTICALL3) {
      let inner = []; try { inner = decodeAggregate3Calldata(d) } catch (_) {}
      for (const q of inner) {
        if (!QUOTER.has(String(q.to).toLowerCase()) || !strip(q.data).startsWith(AERO.quoteExactInputSingle)) continue
        const tokenIn = '0x' + strip(q.data).slice(8 + 24, 8 + 64), amt = at(q.data, 2)
        if (tokenIn === wd.st.address) for (const k of Object.keys(wd.quotes)) { if (typeof wd.quotes[k] === 'bigint') wd.quotes[k] = buyOut(amt) }
        else if (tokenIn === String(wd.token).toLowerCase()) wd.sellOut = sellOut(amt)
      }
    }
  }
}
// The fake worlds record every request and every build for their tests; a long run would grow them without end.
setInterval(() => { for (const wd of Object.values(worlds)) { wd.requests.length = 0; wd.overrides.length = 0 } }, 2000).unref()

const median = { rpc: Number(o['rpc-ms']), kyber: Number(o['kyber-ms']), issuer: Number(o['issuer-ms']) }
const sigma = Number(o.jitter)
// Box-Muller: a log-normal delay with the given median.
const delay = (kind) => { const m = median[kind] || 0; if (!m) return 0; const z = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()); return m * Math.exp(sigma * z) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const counts = {}
const count = (k) => { counts[k] = (counts[k] || 0) + 1 }

const RPC_HOSTS = { 'mainnet.base.org': 'base', 'base-rpc.publicnode.com': 'base', 'base.gateway.tenderly.co': 'base', 'rpc.mainnet.chain.robinhood.com': 'robinhood' }

async function answer (host, pathAndQuery, method, body) {
  const url = 'https://' + host + pathAndQuery
  if (host === 'api.coinbase.com' && pathAndQuery.startsWith('/v1/tokenized-stocks')) { count('issuer:coinbase'); await sleep(delay('issuer')); return [200, lists.coinbase] }
  if (host === 'api.robinhood.com' && pathAndQuery.startsWith('/rhj/assets')) { count('issuer:robinhood'); await sleep(delay('issuer')); return [200, lists.robinhoodAssets] }
  if (host === 'api.robinhood.com' && pathAndQuery.startsWith('/rhj/prices')) { count('issuer:robinhood-prices'); await sleep(delay('issuer')); return [200, lists.robinhoodPrices] }
  if (host === 'aggregator-api.kyberswap.com') {
    const chain = pathAndQuery.startsWith('/robinhood') ? 'robinhood' : 'base'
    count('kyber:' + (pathAndQuery.includes('/route/build') ? 'build' : 'route'))
    await sleep(delay('kyber'))
    const r = await worlds[chain].fetchImpl(url, { method, body })
    const j = await r.json()
    if (pathAndQuery.includes('/route/build') && j?.data?.data) {
      try { built.set(String(j.data.data).toLowerCase(), BigInt(JSON.parse(body).routeSummary.amountIn)) } catch (_) {}
      if (built.size > 20000) for (const k of [...built.keys()].slice(0, 5000)) built.delete(k)
    }
    return [r.status, j]
  }
  if (RPC_HOSTS[host]) {
    let m = 'batch'; try { m = JSON.parse(body).method } catch (_) {}
    count('rpc:' + RPC_HOSTS[host] + ':' + m)
    await sleep(delay('rpc'))
    tune(worlds[RPC_HOSTS[host]], body)
    const r = await worlds[RPC_HOSTS[host]].fetchImpl(url, { method, body })
    return [r.status, await r.json()]
  }
  count('other:' + host)
  return [404, { error: 'not in the load-test world' }]
}

http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', async () => {
    try {
      if (req.url === '/__stats') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(counts)) }
      if (req.url === '/__stats/reset') { for (const k of Object.keys(counts)) delete counts[k]; res.writeHead(204); return res.end() }
      const m = req.url.match(/^\/([^/]+)(\/.*)?$/)
      if (!m) { res.writeHead(400); return res.end() }
      const [status, body] = await answer(m[1], m[2] || '/', req.method, Buffer.concat(chunks).toString('utf8') || undefined)
      res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body))
    } catch (e) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: String(e.message) })) }
  })
}).listen(Number(o.port), '127.0.0.1', () => console.log(`[fake-upstreams] on 127.0.0.1:${o.port} medians ${JSON.stringify(median)} jitter ${sigma}`))
