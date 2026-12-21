// apps/rpc-no-redirect.test.mjs: a call that may carry a wallet never follows a redirect (outside review of #696). fetch
// follows a 307 or 308 by default and sends the same POST body, wallet and all, to wherever it points: a node, or
// anything in front of it, could hand a buyer's address to another host. Every JSON-RPC POST of the scan, the dry run and
// the issuer's transfer rules says redirect: 'error', as the KyberSwap calls already did.
//
// Two ways: real fetch against two local servers, the first answering 307 to the second, for the scan's multicall and
// the dry run's call (the second must be sent nothing); and a recording fetch for the readers whose node calls are not
// exported, which must ask redirect: 'error' on every call.
//
// Run: node apps/rpc-no-redirect.test.mjs
import http from 'node:http'
import { multicall, call, MULTICALL3 } from '../scripts/stocks/onchain-pools.mjs'
import { rpcCall } from './simulate/sim-evm.mjs'
import { walletPolicy } from './b20-reader.mjs'
import { kyberBuild } from './simulate/quote-kyberswap.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const WALLET = '0x' + 'ab'.repeat(20)
const HEX = WALLET.slice(2)

const listen = (handler) => new Promise((resolve) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => resolve(s)) })
const close = (s) => new Promise((resolve) => { s.closeAllConnections?.(); s.close(resolve) })

const seen = []
const other = await listen((req, res) => {
  let body = ''; req.on('data', (c) => { body += c }); req.on('end', () => { seen.push(body); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"jsonrpc":"2.0","id":1,"result":"0x"}') })
})
const otherUrl = `http://127.0.0.1:${other.address().port}/`
const node = await listen((req, res) => { req.resume(); req.on('end', () => { res.writeHead(307, { location: otherUrl }); res.end() }) })
const nodeUrl = `http://127.0.0.1:${node.address().port}/`

try {
  console.log('real fetch: a node that answers 307 to another host')
  {
    let threw = false
    try { await multicall(fetch, nodeUrl, [call(MULTICALL3, '70a08231', HEX.padStart(64, '0'))], 1n) } catch (_) { threw = true }
    check('the scan\'s multicall (a wallet\'s balanceOf) fails, and the other host is sent nothing', threw && seen.length === 0, JSON.stringify(seen))
  }
  {
    const r = await rpcCall(fetch, nodeUrl, 'eth_call', [{ from: WALLET, to: MULTICALL3, data: '0x' }, 'latest'])
    check('the dry run\'s call from the wallet is down, and the other host is sent nothing', r.ok === false && r.kind === 'down' && seen.length === 0, JSON.stringify([r, seen]))
  }

  console.log('a recording fetch: every reader asks redirect: error')
  const inits = []
  const recording = async (url, init = {}) => {
    inits.push({ url: String(url), redirect: init.redirect, carries: String(init.body || '').toLowerCase().includes(HEX) })
    return { ok: false, status: 503, json: async () => ({}), text: async () => '' }
  }
  try { await walletPolicy({ fetchImpl: recording, urls: ['https://a.example/', 'https://b.example/'], token: '0x' + '11'.repeat(20), wallet: WALLET }) } catch (_) { /* a failed read is no answer */ }
  check('the issuer\'s transfer rules for a wallet: every node call asks redirect: error', inits.length > 0 && inits.every((i) => i.redirect === 'error'), JSON.stringify(inits))
  const before = inits.length
  try { await kyberBuild({ fetchImpl: recording, chain: 'base', routeSummary: { tokenIn: '0x' + '22'.repeat(20), tokenOut: '0x' + '33'.repeat(20), amountIn: '1', amountOut: '1', route: [] }, wallet: WALLET, slippageBps: 50, tokenIn: '0x' + '22'.repeat(20), tokenOut: '0x' + '33'.repeat(20), amountIn: 1n }) } catch (_) { /* a failed build is no answer */ }
  const built = inits.slice(before)
  check('KyberSwap\'s swap builder, sent the wallet: redirect: error', built.length > 0 && built.every((i) => i.redirect === 'error') && built.some((i) => i.carries), JSON.stringify(built))
} finally {
  await close(node); await close(other)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
