// scripts/lib/rpc-usage.test.mjs: every JSON-RPC call a service makes is counted by method, under paid (a node the host
// names in its environment) or free; a batch counts per item; a request that is not JSON-RPC is not counted; no URL is
// ever written; a collector prints one line when it exits, stp-web one an hour; every service's entry point installs it.
//
// Run: node scripts/lib/rpc-usage.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRpcUsage, countingFetch, paidNodesOf, methodsOf, usageLine, installRpcUsage, FREE_NODES, asService, serviceNow, RPC_USAGE_EVERY_MS } from './rpc-usage.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }

const KEYED = 'https://lb.drpc.live/base/SECRETKEY123'
const KEYED_RH = 'https://lb.drpc.live/robinhood/SECRETKEY123'
const env = { STP_RPC_BASE: KEYED, STP_LOGS_RPC_ROBINHOOD: KEYED_RH, STP_RPC_ROBINHOOD: 'https://rpc.mainnet.chain.robinhood.com', STP_RPC_BASE_FALLBACK: 'https://fallback.test/x, https://base-rpc.publicnode.com', STP_CODE_RPC_FREE_BASE: 'https://free.test/base', STP_ANALYTICS_DIR: 'https://not-a-node.test' }
const body = (method, params = []) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
const batch = (...methods) => JSON.stringify(methods.map((method, id) => ({ jsonrpc: '2.0', id, method, params: [] })))

console.log('which node is paid')
{
  const paid = paidNodesOf(env)
  check('a node the host names in an STP_*RPC* variable is paid, a fallback list item too', paid.has(KEYED) && paid.has(KEYED_RH) && paid.has('https://fallback.test/x'))
  check('...a built-in keyless node is free, even when the host names it', !paid.has('https://rpc.mainnet.chain.robinhood.com') && !paid.has('https://base-rpc.publicnode.com') && FREE_NODES.includes('https://mainnet.base.org'))
  check('...the code reader\'s free list and a variable that is not a node are not paid', !paid.has('https://free.test/base') && !paid.has('https://not-a-node.test'))
}

console.log('what is counted')
{
  check('a JSON-RPC body: its method; a batch: one per item; anything else: nothing', methodsOf(body('eth_call')).join() === 'eth_call' && methodsOf(batch('eth_getStorageAt', 'eth_getStorageAt', 'eth_getCode')).length === 3 && methodsOf('{"q":1}').length === 0 && methodsOf(undefined).length === 0 && methodsOf('not json "jsonrpc"').length === 0)
  check('...a method name that is not one is counted as other, never as its text', methodsOf(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'https://x.test/KEY' })).join() === 'other')
  const usage = createRpcUsage({ env })
  const sent = []
  const f = countingFetch(async (u, i) => { sent.push([u, i]); return { ok: true } }, usage)
  const init = { method: 'POST', body: body('eth_call') }
  await f(KEYED, init)
  await f(KEYED, { method: 'POST', body: batch('eth_getStorageAt', 'eth_getStorageAt') })
  await f('https://mainnet.base.org', { method: 'POST', body: body('eth_blockNumber') })
  await f('https://api.example.test/tokens', { method: 'GET' })
  const t = usage.totals()
  await f(KEYED + '/', { method: 'POST', body: body('eth_chainId') })
  check('...the same node written with a trailing slash is the same paid node', usage.totals().paid.eth_chainId === 1 && paidNodesOf({ STP_RPC_BASE: 'https://mainnet.base.org/' }).size === 0)
  check('a paid call is counted under paid by its method, a batch per item', t.paid.eth_call === 1 && t.paid.eth_getStorageAt === 2, JSON.stringify(t))
  check('...a free node\'s call under free, a request that is not JSON-RPC not at all', t.free.eth_blockNumber === 1 && Object.keys(t.free).length === 1 && Object.values(t.paid).reduce((s, n) => s + n, 0) === 3)
  check('the call goes on as it came, same URL and same init', sent.length === 5 && sent[0][0] === KEYED && sent[0][1] === init)
  const back = await countingFetch(async () => 'the answer', createRpcUsage({ env }))(KEYED, init)
  check('...and its answer comes back as the inner fetch gave it', back === 'the answer')
  check('take() gives the window and starts again; totals() keep everything', usage.take().paid.eth_call === 1 && Object.keys(usage.take().paid).length === 0 && usage.totals().paid.eth_call === 1)
  const broken = { count () { throw new Error('x') } }
  let answered = null
  try { answered = await countingFetch(async () => 'answered', broken)(KEYED, init) } catch (_) {}
  check('a counter that throws never fails the call', answered === 'answered')
  const line = usageLine({ service: 'stp-peg', chain: 'base', counts: t })
  check('the line names the service, the chain and the counts, and never a URL or a key', /^\[rpc-usage\] \{"service":"stp-peg","chain":"base","paid":\{/.test(line) && !/https?:|SECRETKEY|drpc/.test(line), line)
}

console.log('a collector: one line when it exits')
{
  const lib = new URL('./rpc-usage.mjs', import.meta.url).href
  const code = `globalThis.fetch = async () => ({ ok: true }); const { installRpcUsage } = await import(${JSON.stringify(lib)}); installRpcUsage({ service: 'stp-peg', script: 'stock-peg' }); await fetch(process.env.STP_RPC_BASE, { method: 'POST', body: ${JSON.stringify(batch('eth_call', 'eth_call'))} }); await fetch('https://mainnet.base.org', { method: 'POST', body: ${JSON.stringify(body('eth_blockNumber'))} }); console.log('report on stdout')`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, '--', '--chain=robinhood'], { env: { ...process.env, STP_RPC_BASE: KEYED }, encoding: 'utf8' })
  const got = (r.stderr || '').split('\n').filter((l) => l.startsWith('[rpc-usage] '))
  const j = got.length === 1 ? JSON.parse(got[0].slice(12)) : null
  check('one [rpc-usage] line on stderr at exit: the paid calls by method, the free ones, the chain from --chain', j && j.service === 'stp-peg' && j.script === 'stock-peg' && j.chain === 'robinhood' && j.paid.eth_call === 2 && j.free.eth_blockNumber === 1, JSON.stringify({ err: r.stderr, out: r.stdout }))
  check('...stdout stays the run\'s own, and no URL is written', r.stdout.trim() === 'report on stdout' && !/SECRETKEY|https?:/.test(r.stderr))
}

// The hour is turned by hand: a real short timer went off in the middle of the calls on a busy machine (27.12).
const withHour = (install) => {
  const real = globalThis.setInterval
  let hour = null
  const timer = { ms: 0, unrefed: false }
  globalThis.setInterval = (fn, ms) => { hour = fn; timer.ms = ms; return { unref () { timer.unrefed = true } } }
  try { return { usage: install(), hour: () => hour(), timer } } finally { globalThis.setInterval = real }
}

console.log('stp-web: one line an hour')
{
  const before = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true })
  const lines = []
  const { usage, hour, timer } = withHour(() => installRpcUsage({ service: 'stp-web', hourly: true, env, write: (l) => lines.push(l) }))
  check('the line is written once an hour, by a timer that does not keep the process running', timer.ms === RPC_USAGE_EVERY_MS && timer.ms === 3600e3 && timer.unrefed, JSON.stringify(timer))
  await fetch(KEYED, { method: 'POST', body: body('eth_getLogs') })
  hour(); hour()
  globalThis.fetch = before
  const first = lines.length ? JSON.parse(lines[0].slice(12)) : null
  check('the hour\'s counts are logged, then start again; the totals since start are kept', first && first.window === '1h' && first.paid.eth_getLogs === 1 && lines.length === 2 && lines.slice(1).every((l) => JSON.parse(l.slice(12)).paid.eth_getLogs === undefined) && usage.totals().paid.eth_getLogs === 1, JSON.stringify(lines))
}

console.log('a service inside a service: the wallet watch\'s scans in stp-web (22.12)')
{
  const before = globalThis.fetch
  globalThis.fetch = async () => { await new Promise((r) => setTimeout(r, 5)); return { ok: true } }
  const lines = []
  const { usage, hour } = withHour(() => installRpcUsage({ service: 'stp-web', script: 'stocks-web', hourly: true, env, write: (l) => lines.push(l) }))
  await fetch(KEYED, { method: 'POST', body: body('eth_call') })
  // Awaited deep inside, and one call started after an await: both are the watch's.
  await asService('wallet-watch', async () => { await fetch(KEYED, { method: 'POST', body: batch('eth_call', 'eth_call') }); await new Promise((r) => setTimeout(r, 2)); await fetch('https://mainnet.base.org', { method: 'POST', body: body('eth_getBlockByNumber') }) })
  check('...outside it, no service is set', serviceNow() === null)
  hour(); hour()
  globalThis.fetch = before
  const parsed = lines.map((l) => JSON.parse(l.slice(12)))
  const web = parsed.find((x) => x.service === 'stp-web'), watch = parsed.find((x) => x.service === 'wallet-watch')
  check('the calls made inside asService are counted under its name, apart from the process\'s own', web && web.paid.eth_call === 1 && watch && watch.paid.eth_call === 2 && watch.free.eth_getBlockByNumber === 1 && watch.script === 'stocks-web' && watch.window === '1h', JSON.stringify(parsed))
  check('...and not counted twice: the process\'s totals hold only its own', usage.totals().paid.eth_call === 1 && usage.serviceTotals()['wallet-watch'].paid.eth_call === 2)
  check('...a quiet hour of the sub-service writes no line for it', parsed.filter((x) => x.service === 'wallet-watch').length === 1, JSON.stringify(parsed))
  let threw = false
  try { asService('Not A Word!', () => 1) } catch (_) { threw = true }
  check('...and its name is a fixed lower-case word, never a value from a request', threw)
}

console.log('stp-web: the part of the hour not yet written, when it exits (15.12)')
{
  const lib = new URL('./rpc-usage.mjs', import.meta.url).href
  // As stp-web stops on a deploy's SIGTERM: its handler ends in process.exit, before the hour's line is due.
  const code = `globalThis.fetch = async () => ({ ok: true }); const { installRpcUsage } = await import(${JSON.stringify(lib)}); installRpcUsage({ service: 'stp-web', script: 'stocks-web', hourly: true }); await fetch(process.env.STP_RPC_BASE, { method: 'POST', body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'eth_getStorageAt', params: [] }, { jsonrpc: '2.0', id: 2, method: 'eth_getCode', params: [] }]) }); process.exit(0)`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, STP_RPC_BASE: KEYED }, encoding: 'utf8' })
  const got = (r.stderr || '').split('\n').filter((l) => l.startsWith('[rpc-usage] '))
  const j = got.length === 1 ? JSON.parse(got[0].slice(12)) : null
  check('a service that stops between two hourly lines writes the calls since the last one, window exit, no URL', j && j.service === 'stp-web' && j.window === 'exit' && j.paid.eth_getStorageAt === 1 && j.paid.eth_getCode === 1 && !/SECRETKEY|https?:/.test(r.stderr), JSON.stringify(got))
  const quiet = spawnSync(process.execPath, ['--input-type=module', '-e', `const { installRpcUsage } = await import(${JSON.stringify(lib)}); installRpcUsage({ service: 'stp-web', hourly: true }); process.exit(0)`], { encoding: 'utf8' })
  check('...and nothing when it counted nothing since', !(quiet.stderr || '').includes('[rpc-usage]'))
}

console.log('every service counts')
{
  const root = fileURLToPath(new URL('../../', import.meta.url))
  // The entry points, from the units the host runs: every script an ExecStart line starts, with its unit's name.
  const unitDir = root + 'deployment/systemd/'
  const entries = {}
  for (const u of fs.readdirSync(unitDir).filter((f) => f.endsWith('.service'))) {
    for (const l of fs.readFileSync(unitDir + u, 'utf8').split('\n')) {
      if (!/^ExecStart=/.test(l)) continue
      for (const m of l.matchAll(/node(?:\s+--[\w=-]+)*\s+((?:scripts|apps)\/[\w/.-]+\.mjs)/g)) entries[m[1]] = u.replace(/@?\.service$/, '')
    }
  }
  // What a script runs: itself and every module of this repository it imports, through and through.
  const reach = (f, seen = new Set()) => {
    if (seen.has(f) || !fs.existsSync(root + f)) return seen
    seen.add(f)
    const s = fs.readFileSync(root + f, 'utf8')
    for (const m of s.matchAll(/(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) reach(path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1] || m[2])), seen)
    return seen
  }
  const callsRpc = (f) => [...reach(f)].some((x) => /jsonrpc/.test(fs.readFileSync(root + x, 'utf8')))
  const rpcEntries = Object.fromEntries(Object.entries(entries).filter(([f]) => callsRpc(f)))
  check('the units start the services that call nodes: the recorder, the lists, the mirrors, the checks, the site', ['scripts/stocks/stock-peg.mjs', 'scripts/stocks/impostor-list.mjs', 'scripts/stocks/issuer-mirror.mjs', 'scripts/stocks/health-check.mjs', 'apps/stocks-web.mjs'].every((f) => f in rpcEntries) && Object.keys(entries).length >= 10, JSON.stringify(entries))
  const missing = Object.entries(rpcEntries).filter(([f, svc]) => {
    const s = fs.readFileSync(root + f, 'utf8')
    const at = s.indexOf('if (isEntryPoint(import.meta.url)) {')
    const call = s.indexOf(`installRpcUsage({ service: '${svc}'`)
    // Inside the entry block, before anything else of it runs.
    return at < 0 || call < at || s.slice(at, call).split('\n').filter((l) => l.trim() && !l.trim().startsWith('//')).length > 1
  })
  check('each unit\'s script that can call a node installs the counter first thing, under its unit\'s name', missing.length === 0, missing.map(([f, s]) => `${f} (${s})`).join())
  // Installed first is not enough if a module kept the fetch before it: nothing may take the global fetch at load.
  const capture = /^(?:export\s+)?(?:const|let|var)\s+\w+\s*=\s*(?:globalThis\.)?fetch\b/m
  const captured = [...new Set(Object.keys(rpcEntries).flatMap((f) => [...reach(f)]))].filter((x) => capture.test(fs.readFileSync(root + x, 'utf8')))
  check('...and no module they load takes the global fetch when it loads, before the counter wraps it', captured.length === 0, captured.join())
  const web = fs.readFileSync(root + 'apps/stocks-web.mjs', 'utf8')
  check('...stp-web hourly', web.includes("installRpcUsage({ service: 'stp-web', script: 'stocks-web', hourly: true })"))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
