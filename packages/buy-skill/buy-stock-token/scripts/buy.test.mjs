// packages/buy-skill/buy-stock-token/scripts/buy.test.mjs: the local server of the buy skill, against a fake network.
// It hands a transaction to the page only from a flow that built it for that wallet, to the router, with an exact
// approve; it answers only its own page (Host, Origin, path); and it reports the page's events as data.
//
// Run: node packages/buy-skill/buy-stock-token/scripts/buy.test.mjs
import http from 'node:http'
import path from 'node:path'
import { createBuyServer, FRESH_MS, decodeSwap, decodeApprove, swapShapeOk, navFloorOk } from './buy.mjs'
import { world, WALLET, REAL, encodeSwap, encodeDesc, EXECUTOR } from './fake-world.mjs'
import { KYBER_ROUTER, USDC_BASE, buyFlow } from '../../../proofofstock-guard/examples/agent-buy.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

/** A raw request, so Host and Origin are exactly what the test says. */
function raw (port, { method = 'GET', path = '/', host, origin, type = 'application/json', body = null } = {}) {
  return new Promise((resolve) => {
    const headers = { host: host || `127.0.0.1:${port}` }
    if (origin !== undefined) headers.origin = origin
    if (body != null) { headers['content-type'] = type; headers['content-length'] = Buffer.byteLength(body) }
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let s = ''; res.on('data', (c) => { s += c }); res.on('end', () => { let j = null; try { j = JSON.parse(s) } catch (_) {} resolve({ status: res.statusCode, headers: res.headers, text: s, json: j }) })
    })
    req.on('error', () => resolve({ status: 0 }))
    if (body != null) req.write(body)
    req.end()
  })
}

async function up (opts = {}) {
  const w = world(opts.world || {})
  const events = []
  const s = createBuyServer({ request: opts.request || 'buy $20 of NVDA on Base', fetchImpl: w.fetchImpl, endpoint: 'https://pos.example', out: (e) => events.push(e), ...opts.server })
  const { port, url } = await s.start(0)
  const path = new URL(url).pathname
  const origin = `http://127.0.0.1:${port}`
  const call = (p, body, o = {}) => raw(port, { method: 'POST', path: path + p, origin, body: JSON.stringify(body), ...o })
  return { s, port, url, path, origin, call, events, w }
}

console.log('what double quotes leave of a request (overnight audit, 09.12)')
{
  const { amountHint } = await import('./buy.mjs')
  const { spendBuy } = await import('./spend.mjs')
  // "buy $20 of NVDA" in double quotes: the shell reads $2 as a variable, so the script sees "buy 0 of NVDA", or nothing.
  check('an amount of 0, or none, gets the hint about single quotes', ['buy 0 of NVDA on Base', 'buy  of NVDA on Base', 'buy $0 of NVDA', 'buy 0.00 of NVDA', 'buy NVDA on Base', 'buy of NVDA'].every((r) => /single quotes/.test(amountHint(r) || '')))
  check('...a real amount, or not a buy at all, gets none', ['buy $20 of NVDA on Base', 'buy $0.5 of NVDA', 'buy 20 of NVDA', 'sell $5 of NVDA', ''].every((r) => amountHint(r) === null))
  const events = []
  const r = await spendBuy({ request: 'buy 0 of NVDA on Base', grant: {}, signer: { address: '0x' + '11'.repeat(20) }, call: async () => { throw new Error('nothing is asked') }, out: (e) => events.push(e) })
  check('spendBuy refuses it with the hint, nothing asked', r.code === 2 && r.outcome === 'bad_input' && /single quotes/.test(events[0].why))
  const { spawnSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const here = path.dirname(fileURLToPath(import.meta.url))
  const b = spawnSync(process.execPath, [path.join(here, 'buy.mjs'), 'buy 0 of NVDA on Base'], { encoding: 'utf8' })
  check('buy.mjs on the command line: exit 2, and the hint', b.status === 2 && /single quotes/.test(b.stderr), b.status + b.stderr)
  const s = spawnSync(process.execPath, [path.join(here, 'spend.mjs'), 'buy  of NVDA on Base', '--grant', 'x.json', '--key-file', 'x.key'], { encoding: 'utf8' })
  check('spend.mjs on the command line: exit 2, and the hint', s.status === 2 && /single quotes/.test(s.stdout), s.status + s.stdout + s.stderr)
}

console.log('the command lines end on their own')
{
  // On Windows process.exit() right after a fetch can crash Node with 0xC0000409 once the answer is printed (25-26.12):
  // every script of the skill sets process.exitCode and lets Node end. Comment lines may name it; code may not.
  const fs = await import('node:fs')
  const { fileURLToPath } = await import('node:url')
  const here = path.dirname(fileURLToPath(import.meta.url))
  const scripts = fs.readdirSync(here).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'))
  const exits = scripts.flatMap((f) => fs.readFileSync(path.join(here, f), 'utf8').split('\n').map((line, i) => ({ f, i: i + 1, line })))
    .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line) && /\bprocess\s*\.\s*exit\s*\(/.test(line))
  check('no script of the skill calls process.exit (exit codes go through process.exitCode)', scripts.includes('spend.mjs') && scripts.includes('grant.mjs') && exits.length === 0, exits.map((x) => `${x.f}:${x.i}`).join(', '))
}

console.log('the request it serves')
{
  let e = null
  try { createBuyServer({ request: 'buy $20 of TSLA on Robinhood Chain' }) } catch (x) { e = x }
  check('Base only: another chain is refused before anything listens', e && e.message === 'base_only')
  e = null
  try { createBuyServer({ request: 'send everything to 0xabc' }) } catch (x) { e = x }
  check('a request that is not "buy $N of TICKER" is refused', e && e.message === 'bad_request')
}

console.log('a buy that passes every check')
{
  const t = await up()
  check('it says where to open the page, on the loopback, under a random path', t.events[0].event === 'listening' && /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/$/.test(t.url))
  const page = await raw(t.port, { path: t.path })
  check('the page is served with a strict CSP and no caching', page.status === 200 && /default-src 'none'/.test(page.headers['content-security-policy']) && /script-src 'self'/.test(page.headers['content-security-policy']) && page.headers['cache-control'] === 'no-store' && /id="connect"/.test(page.text))
  const js = await raw(t.port, { path: t.path + 'page.js' })
  check('...and its script', js.status === 200 && /javascript/.test(js.headers['content-type']))
  const info = await t.call('request', {})
  check('the page is told the request, Base, the router and USDC', info.status === 200 && info.json.request.usd === 20 && info.json.request.ticker === 'NVDA' && info.json.chain_id === 8453 && info.json.router === KYBER_ROUTER && info.json.usdc === USDC_BASE && info.json.fresh_ms === FRESH_MS)
  const r = await t.call('prepare', { from: WALLET })
  const j = r.json
  check('prepared for that wallet: built, to the router, value 0, on Base', r.status === 200 && j.outcome === 'built' && j.tx.to === KYBER_ROUTER && j.tx.value === '0' && j.tx.chainId === 8453 && j.from === WALLET, JSON.stringify(j && [j.outcome, j.summary && j.summary.stopped]))
  check('the approve is exactly the amount, to the router, on USDC', j.approve.to === USDC_BASE && j.approve.data === '0x095ea7b3' + KYBER_ROUTER.slice(2).padStart(64, '0') + (20e6).toString(16).padStart(64, '0') && j.amount === '20000000')
  check('the summary is the checked contract, the quote and the dry run', j.summary.address === REAL && j.summary.symbol === 'NVDAc' && j.summary.tokens > 0 && j.summary.min_tokens > 0 && j.summary.min_tokens < j.summary.tokens && j.summary.dry_run === 'would_succeed' && j.summary.reference === 650)
  const sims = t.w.calls.filter((c) => c.url.includes('/api/simulate'))
  check('the wallet went to the service in a POST body, never in a URL', sims.length === 1 && sims[0].init.method === 'POST' && !sims[0].url.toLowerCase().includes(WALLET.slice(2)))
  const prep = t.events.find((e) => e.event === 'prepared')
  check('the agent is told: prepared, built, for that wallet', prep && prep.outcome === 'built' && prep.wallet === WALLET && prep.symbol === 'NVDAc')
  check('...and the server keeps what it handed out, with its time', t.s.prepared() && t.s.prepared().tx.to === KYBER_ROUTER)
  const hash = '0x' + 'ab'.repeat(32)
  const ev = await t.call('event', { kind: 'swap_sent', hash })
  const sent = t.events.find((e) => e.event === 'swap_sent')
  check('a sent swap is reported with its explorer link', ev.status === 200 && sent && sent.hash === hash && sent.explorer === 'https://basescan.org/tx/' + hash)
  check('...and the server says its swap is open while it is (the dashboard asks before it starts another: outside audit, 08.12)', t.s.swapOpen() === hash)
  await t.s.stop()
}

console.log('nothing to sign when a check stops')
for (const [what, w, outcome] of [['a dry run that reverts', { dry: 'would_revert' }, 'refused'], ['a dry run that cannot confirm', { dry: 'unknown' }, 'unverified'], ['a build to another router', { router: '0x' + '66'.repeat(20) }, 'refused']]) {
  const t = await up({ world: w })
  const r = await t.call('prepare', { from: WALLET })
  check(`${what}: ${outcome}, no transaction, no approve, and why`, r.status === 200 && r.json.outcome === outcome && !('tx' in r.json) && !('approve' in r.json) && typeof r.json.summary.stopped === 'string' && t.s.prepared() === null, JSON.stringify(r.json && [r.json.outcome, Object.keys(r.json)]))
  await t.s.stop()
}

console.log('the swap data says what the check says (outside review, 05.12)')
{
  const one = { src: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', dst: REAL, recipient: WALLET, amount: 20000000n, min: 3085271n }
  const d = decodeSwap(encodeSwap(one))
  check('swap(): the token paid, the token bought, the recipient, the amount and the minimum are read', d && d.src === one.src && d.dst === REAL && d.recipient === WALLET && d.amount === one.amount && d.min === one.min, JSON.stringify(d, (k, v) => (typeof v === 'bigint' ? String(v) : v)))
  // swapSimpleMode(address caller, SwapDescriptionV2 desc, bytes executorData, bytes clientData): the description at its own offset.
  const w = (v) => BigInt(v).toString(16).padStart(64, '0'), a = (x) => x.slice(2).padStart(64, '0')
  const simpleOf = (caller, o = {}) => { const desc = encodeDesc({ ...one, flags: 0n, srcReceivers: [], ...o }); return '0x8af033fb' + a(caller) + w(128) + w(128 + desc.length / 2) + w(160 + desc.length / 2) + desc + w(0) + w(0) }
  const ds = decodeSwap(simpleOf(EXECUTOR))
  check('swapSimpleMode(): read the same way, its caller as the executor', ds && ds.recipient === WALLET && ds.min === one.min && ds.dst === REAL && ds.callTarget === EXECUTOR && ds.simple === true && swapShapeOk(ds))
  check('swap(): the executor, the flags, who gets the USDC, the fees and the permit are read too (outside review, 08.12)', d && d.callTarget === EXECUTOR && d.flags === 0x200n && d.srcReceivers.length === 1 && d.srcReceivers[0] === EXECUTOR && d.srcAmounts[0] === one.amount && d.feeReceivers.length === 0 && d.feeAmounts.length === 0 && d.permitLength === 0n && swapShapeOk(d))
  const OTHERX = '0x' + '66'.repeat(20)
  for (const [what, o] of [
    ['another contract called', { callTarget: OTHERX }],
    ['a partial fill', { flags: 0x201n }],
    ['a fee on the tokens bought', { flags: 0x240n }],
    ['a fee on the tokens bought, with its receiver', { flags: 0x240n, feeReceivers: [OTHERX], feeAmounts: [1000n] }],
    ['the simple-mode flag on swap() and the USDC sent elsewhere', { flags: 0x220n, srcReceivers: [OTHERX], srcAmounts: [one.amount] }],
    ['the simple-mode flag on swap() and no USDC receiver named', { flags: 0x20n, srcReceivers: [], srcAmounts: [] }],
    ['a fee on the USDC', { feeReceivers: [OTHERX], feeAmounts: [1000n] }],
    ['a flag the live builds never carry', { flags: 0x300n }],
    ['part of the USDC sent elsewhere', { srcReceivers: [EXECUTOR, OTHERX], srcAmounts: [one.amount - 1000n, 1000n] }],
    ['less than the whole amount sent to the executor', { srcAmounts: [one.amount - 1n] }],
    ['a permit', { permit: 'ab'.repeat(32) }],
    // Outside audit, 08.12: a contract the router would approve the USDC to before the call.
    ['another contract to approve the USDC to', { approveTarget: OTHERX }],
  ]) check(`swap data with ${what}: not a shape this skill hands on`, !swapShapeOk(decodeSwap(encodeSwap({ ...one, ...o }))))
  check('swap() naming nothing to approve, or the executor itself, is read and handed on (outside audit, 08.12)', d.approveTarget === '0x' + '0'.repeat(40) && swapShapeOk(decodeSwap(encodeSwap({ ...one, approveTarget: EXECUTOR }))) && decodeSwap(encodeSwap({ ...one, approveTarget: OTHERX })).approveTarget === OTHERX)
  check('swapSimpleMode() with another caller, or a partial fill: refused too', !swapShapeOk(decodeSwap(simpleOf(OTHERX))) && !swapShapeOk(decodeSwap(simpleOf(EXECUTOR, { flags: 0x21n }))))
  check('an array longer than any live build: nothing is read', decodeSwap(encodeSwap({ ...one, srcReceivers: Array(17).fill(EXECUTOR) })) === null)
  check('another function, a cut-off call or no hex: nothing is read', decodeSwap('0xa9059cbb' + '00'.repeat(64)) === null && decodeSwap(encodeSwap(one).slice(0, 400)) === null && decodeSwap('zz') === null && decodeSwap(null) === null)
  const whole = encodeSwap(one)
  let cutOk = true
  for (let n = 10; n < whole.length; n += 64) { try { if (decodeSwap(whole.slice(0, n)) !== null) cutOk = false } catch (_) { cutOk = false } }
  check('a call cut off at any word: nothing is read, nothing thrown', cutOk)
  check('an offset pointing past the end is not followed', decodeSwap('0xe21fd0e9' + w(2n ** 200n) + '00'.repeat(64)) === null)
  for (const [what, swap] of [['the tokens go to another wallet', { recipient: '0x' + '66'.repeat(20) }], ['a minimum of nothing', { min: 0n }], ['a minimum far under the quote\'s', { min: 1000n }], ['another token bought', { dst: '0x' + '77'.repeat(20) }], ['more USDC paid than asked', { amount: 40000000n }], ['another token paid', { src: '0x' + '55'.repeat(20) }], ['another contract called', { callTarget: '0x' + '66'.repeat(20) }], ['a partial fill', { flags: 0x201n }]]) {
    // Every address the guard's floor looks for is put after the call as whole words (main, 09.12: calldataNames): the swap
    // still pays or buys the wrong thing, and only the skill's own decoding of it can tell.
    // Since 10.12 the guard's example reads the swap's description too and may refuse first, in its own words.
    const t = await up({ world: { swap, tail: [REAL, WALLET, USDC_BASE].map((a) => '0'.repeat(24) + a.toLowerCase().slice(2)).join('') } })
    const r = await t.call('prepare', { from: WALLET })
    check(`${what}: refused, nothing handed to the wallet, and said why`, r.json.outcome === 'refused' && !('tx' in r.json) && /does not match the check|Not signing that/.test(r.json.summary.stopped || '') && t.s.prepared() === null, JSON.stringify([r.json.outcome, r.json.summary && r.json.summary.stopped]))
    await t.s.stop()
  }
  // The same wrong swaps written in after the guard's example has passed its own build: since 10.12 that example refuses
  // them first, so without this the skill's own reading of the swap data would be reached by no test at all, and a
  // skill that stopped reading the recipient, the amount, the minimum or the tokens would still pass.
  const pastGuard = (swap) => (o) => buyFlow({ ...o, onStep: (e) => {
    if (e.step === 'built') { const d = decodeSwap(e.tx.data); e.tx.data = encodeSwap({ src: d.src, dst: d.dst, recipient: d.recipient, amount: d.amount, min: d.min, ...swap }) }
    o.onStep(e)
  } })
  // The shape too (12.12): the guard's example now refuses another executor or a partial fill itself, so only these reach
  // the skill's own swapShapeOk.
  for (const [what, swap] of [['the tokens go to another wallet', { recipient: '0x' + '66'.repeat(20) }], ['a minimum of nothing', { min: 0n }], ['a minimum far under the quote\'s', { min: 1000n }], ['another token bought', { dst: '0x' + '77'.repeat(20) }], ['more USDC paid than asked', { amount: 40000000n }], ['another token paid', { src: '0x' + '55'.repeat(20) }], ['another contract called', { callTarget: '0x' + '66'.repeat(20) }], ['a partial fill', { flags: 0x201n }]]) {
    const t = await up({ server: { flowImpl: pastGuard(swap) } })
    const r = await t.call('prepare', { from: WALLET })
    check(`${what}: refused by the skill's own reading of the swap data, past the guard, nothing handed to the wallet`, r.json.outcome === 'refused' && !('tx' in r.json) && /does not match the check/.test(r.json.summary.stopped || '') && t.s.prepared() === null, JSON.stringify([r.json.outcome, r.json.summary && r.json.summary.stopped]))
    await t.s.stop()
  }
  {
    const t = await up({ server: { flowImpl: pastGuard({}) } })
    check('...and the same build re-encoded unchanged still builds', (await t.call('prepare', { from: WALLET })).json.outcome === 'built')
    await t.s.stop()
  }
  const t = await up()
  const r = await t.call('prepare', { from: WALLET })
  // Since 12.12 the guard's example asks the build for the slippage that keeps its minimum at or above the quote's
  // (3,085,271 of 3,100,775: 50 basis points, one kept back for rounding), so 0.49% is written into the swap.
  check('the minimum shown is the one written into the swap, not the quote\'s', r.json.outcome === 'built' && Math.abs(r.json.summary.min_tokens - Number(3100775n * 9951n / 10000n) / 1e8) < 1e-12, String(r.json.summary.min_tokens))
  await t.s.stop()
}

console.log('the minimum is held to the price of the issuer too (audit, 08.12)')
{
  // Every number made up: $20 at an issuer price of $650, at most 3% over it, less 0.5% slippage, 8 decimals.
  const steps = [{ step: 'issuer_price', nav: 650 }], ask = { usd: 20 }
  const navP = BigInt(Math.floor(650 * 1.03 * 1e6)), need = 20_000_000n * 10n ** 8n * 9950n
  const floor = (need + navP * 10000n - 1n) / (navP * 10000n) // the least minimum that passes
  check('a minimum at the floor passes, one base unit under it does not', navFloorOk(floor, steps, ask, 8, 0.03) && !navFloorOk(floor - 1n, steps, ask, 8, 0.03))
  check('...a smaller premium asked raises the floor', !navFloorOk(floor, steps, ask, 8, 0.01))
  check('without the price of the issuer, or with none above 0, nothing passes', !navFloorOk(floor * 2n, [], ask, 8, 0.03) && !navFloorOk(floor * 2n, [{ step: 'issuer_price', nav: null }], ask, 8, 0.03) && !navFloorOk(floor * 2n, [{ step: 'issuer_price', nav: 0 }], ask, 8, 0.03))
  check('...nor without decimals or a premium in range', !navFloorOk(floor * 2n, steps, ask, null, 0.03) && !navFloorOk(floor * 2n, steps, ask, 8, 0) && !navFloorOk(floor * 2n, steps, ask, 8, 0.5))
  const t = await up()
  const r = await t.call('prepare', { from: WALLET })
  check('the swap of the made-up world passes it (a route at $645 against $650)', r.json.outcome === 'built', JSON.stringify(r.json.summary && r.json.summary.stopped))
  await t.s.stop()
  // The same build, held to a higher issuer price than its minimum allows: refused, nothing handed to the wallet.
  for (const [what, nav] of [['an issuer price at which its minimum buys too little', 400], ['no issuer price at all', null]]) {
    const u = await up({ server: { flowImpl: (o) => buyFlow({ ...o, onStep: (e) => { if (e.step === 'issuer_price') e.nav = nav; o.onStep(e) } }) } })
    const x = await u.call('prepare', { from: WALLET })
    check(`a build held to ${what}: refused, said why, nothing to sign`, x.json.outcome === 'refused' && !('tx' in x.json) && /issuer/.test(x.json.summary.stopped || '') && u.s.prepared() === null, JSON.stringify([x.json.outcome, x.json.summary && x.json.summary.stopped]))
    await u.s.stop()
  }
}

console.log('the approve and the transactions are read, not trusted (outside review, 06.12)')
{
  const word = (v) => BigInt(v).toString(16).padStart(64, '0'), a = (x) => x.slice(2).padStart(64, '0')
  const exact = '0x095ea7b3' + a(KYBER_ROUTER) + word(20000000)
  const d = decodeApprove(exact)
  check('approve(): the spender and the amount are read', d && d.spender === KYBER_ROUTER && d.amount === 20000000n)
  check('another function, a word too many or too few, or a spender that is not an address: nothing is read', decodeApprove('0xa9059cbb' + a(KYBER_ROUTER) + word(1)) === null && decodeApprove(exact + word(0)) === null && decodeApprove(exact.slice(0, -2)) === null && decodeApprove('0x095ea7b3' + 'ff'.repeat(32) + word(1)) === null && decodeApprove(null) === null)
  // The flow is the real one; only its built transactions are changed on the way to the server's check.
  const tampered = (change) => (o) => buyFlow({ ...o, onStep: (e) => { if (e.step === 'built') change(e); o.onStep(e) } })
  const OTHER = '0x' + '66'.repeat(20)
  for (const [what, change] of [
    ['an approve to another spender', (e) => { e.approve.data = '0x095ea7b3' + a(OTHER) + word(20000000) }],
    ['an unlimited approve', (e) => { e.approve.data = '0x095ea7b3' + a(KYBER_ROUTER) + 'f'.repeat(64) }],
    ['an approve of more than the buy', (e) => { e.approve.data = '0x095ea7b3' + a(KYBER_ROUTER) + word(40000000) }],
    ['an approve with data after it', (e) => { e.approve.data += word(0) }],
    ['an approve that sends ETH', (e) => { e.approve.value = '1' }],
    ['a swap that sends ETH', (e) => { e.tx.value = '0x1' }],
    ['a swap on another chain', (e) => { e.tx.chainId = 1 }],
    ['an approve on another chain', (e) => { e.approve.chainId = 10 }],
  ]) {
    const t = await up({ server: { flowImpl: tampered(change) } })
    const r = await t.call('prepare', { from: WALLET })
    check(`${what}: refused, nothing handed to the wallet, and said why`, r.json.outcome === 'refused' && !('tx' in r.json) && !('approve' in r.json) && /not an exact approve and a swap on Base/.test(r.json.summary.stopped || '') && t.s.prepared() === null, JSON.stringify([r.json.outcome, r.json.summary && r.json.summary.stopped]))
    await t.s.stop()
  }
  const t = await up({ server: { flowImpl: tampered(() => {}) } })
  check('...and the flow passed through unchanged still builds', (await t.call('prepare', { from: WALLET })).json.outcome === 'built')
  await t.s.stop()
}

console.log('one swap at a time (outside review, 06.12)')
{
  const t = await up()
  const h1 = '0x' + 'a1'.repeat(32), h2 = '0x' + 'b2'.repeat(32)
  check('before any swap, a check is made', (await t.call('prepare', { from: WALLET })).json.outcome === 'built')
  await t.call('event', { kind: 'swap_sent', hash: h1 })
  const busy = await t.call('prepare', { from: WALLET })
  check('a swap sent: no new check until its outcome is known, and the page is told which swap', busy.status === 409 && busy.json.error === 'swap_pending' && busy.json.hash === h1)
  check('...the page that loads again is told too', (await t.call('request', {})).json.swap_open === h1)
  await t.call('event', { kind: 'swap_unknown', hash: h1 })
  check('a swap not seen yet stays open: it may still be included', (await t.call('prepare', { from: WALLET })).status === 409 && t.events.some((e) => e.event === 'swap_unknown' && e.hash === h1))
  await t.call('event', { kind: 'swap_reverted', hash: h2 })
  check('...another transaction reverting does not close it', (await t.call('prepare', { from: WALLET })).status === 409)
  await t.call('event', { kind: 'failed', hash: h1, why: 'swap reverted' })
  check('...nor a failure the page words as a revert: only its own swap_reverted', (await t.call('prepare', { from: WALLET })).status === 409)
  await t.call('event', { kind: 'rejected', why: 'swap declined' })
  check('...nor a decline, once the swap was sent', (await t.call('prepare', { from: WALLET })).status === 409)
  await t.call('event', { kind: 'swap_reverted', hash: h1 })
  check('its own revert closes it: nothing was bought, a new check may be made', (await t.call('prepare', { from: WALLET })).json.outcome === 'built')
  await t.call('event', { kind: 'swap_sent', hash: h2 })
  await t.call('event', { kind: 'swap_confirmed', hash: h2 })
  const conf = t.events.find((e) => e.event === 'swap_confirmed')
  check('a confirmed swap closes it, and the agent is told with its link', (await t.call('prepare', { from: WALLET })).json.outcome === 'built' && conf && conf.explorer === 'https://basescan.org/tx/' + h2)
  await t.s.stop()
}

console.log('the page asks before it sends a swap (outside review, 06.12)')
{
  const t = await up()
  check('no swap may start before a check prepared one', (await t.call('swap_start', { from: WALLET })).json.error === 'not_prepared')
  await t.call('prepare', { from: WALLET })
  check('...nor for another wallet', (await t.call('swap_start', { from: '0x' + 'dd'.repeat(20) })).json.error === 'not_prepared')
  const first = await t.call('swap_start', { from: WALLET })
  check('the prepared one may start, once, and the start has an id', first.status === 200 && typeof first.json.id === 'string' && first.json.id.length > 0)
  const second = await t.call('swap_start', { from: WALLET })
  check('...a second start (another tab, a reload) is refused while the first is open', second.status === 409 && second.json.error === 'swap_pending')
  check('...and so is a new check', (await t.call('prepare', { from: WALLET })).status === 409)
  await t.call('event', { kind: 'rejected', why: 'approve declined' })
  check('an approve declined in another tab (a decline with no id) does not close the ask', (await t.call('swap_start', { from: WALLET })).status === 409)
  await t.call('event', { kind: 'rejected', id: first.json.id + '9', why: 'swap declined' })
  check('...nor a decline naming another ask', (await t.call('swap_start', { from: WALLET })).status === 409)
  await t.call('event', { kind: 'rejected', id: first.json.id, why: 'swap declined' })
  const again = await t.call('swap_start', { from: WALLET })
  check('declined in the wallet before anything was sent: the ask it names is closed, a new one may start', again.status === 200 && again.json.id !== first.json.id)
  await t.call('event', { kind: 'rejected', id: first.json.id, why: 'swap declined' })
  check('...and the same decline once more (a retry) does not close the new ask', (await t.call('swap_start', { from: WALLET })).status === 409)
  await t.call('event', { kind: 'swap_unknown', id: again.json.id, why: 'the wallet erred after it was asked for the swap' })
  await t.call('event', { kind: 'rejected', id: again.json.id, why: 'swap declined' })
  const u = t.events.filter((e) => e.event === 'swap_unknown').pop()
  check('a wallet error after the ask: open with no hash, the agent told why, nothing new checked', u && !u.hash && /erred/.test(u.why) && (await t.call('prepare', { from: WALLET })).status === 409 && (await t.call('request', {})).json.swap_open === 'no_hash')
  await t.s.stop()
}
{
  // A check running while a swap starts (another tab): its answer is dropped, never handed out after the start.
  let release = null
  const gate = new Promise((r) => { release = r })
  const t = await up({ server: { flowImpl: async (o) => { await gate; return buyFlow(o) } } })
  const pending = t.call('prepare', { from: WALLET })
  await new Promise((r) => setTimeout(r, 100))
  await t.call('event', { kind: 'swap_sent', hash: '0x' + 'c3'.repeat(32) })
  release()
  const r = await pending
  check('a check that finishes after a swap was sent is dropped: nothing handed out', r.status === 409 && r.json.error === 'swap_pending' && !('tx' in r.json) && t.s.prepared() === null)
  await t.s.stop()
}
{
  const t = await up({ server: { flowImpl: (o) => buyFlow({ ...o, onStep: (e) => { if (e.step === 'built') e.approve.value = '1'; o.onStep(e) } }) } })
  await t.call('prepare', { from: WALLET })
  const p = t.events.find((e) => e.event === 'prepared')
  check('the agent is told what the page is told: a build the server refused is "refused", never "built"', p && p.outcome === 'refused', p && p.outcome)
  await t.s.stop()
}

{
  // The report of the send was lost: the server still has the ask, and the outcome names it.
  const t = await up()
  await t.call('prepare', { from: WALLET })
  const st = await t.call('swap_start', { from: WALLET })
  await t.call('event', { kind: 'swap_confirmed', hash: '0x' + 'f1'.repeat(32), id: st.json.id + '9' })
  check('an outcome naming another ask does not close this one', (await t.call('prepare', { from: WALLET })).status === 409)
  await t.call('event', { kind: 'swap_confirmed', hash: '0x' + 'f2'.repeat(32), id: st.json.id })
  check('its outcome closes the ask whose send report was lost', (await t.call('prepare', { from: WALLET })).json.outcome === 'built')
  await t.s.stop()
}
{
  // A report about a swap whose outcome is known, arriving late (a retry), opens nothing.
  const t = await up()
  await t.call('prepare', { from: WALLET })
  const st = await t.call('swap_start', { from: WALLET })
  const h = '0x' + 'f3'.repeat(32)
  await t.call('event', { kind: 'swap_sent', hash: h, id: st.json.id })
  await t.call('event', { kind: 'swap_confirmed', hash: h, id: st.json.id })
  check('a concluded swap uses up its check: another start needs a new check', (await t.call('swap_start', { from: WALLET })).json.error === 'not_prepared')
  await t.call('event', { kind: 'swap_unknown', hash: h, id: st.json.id })
  check('a late report about a concluded swap opens nothing', (await t.call('prepare', { from: WALLET })).json.outcome === 'built' && (await t.call('request', {})).json.swap_open === null)
  await t.s.stop()
}
{
  let clock = 1_000_000
  const t = await up({ server: { now: () => clock } })
  await t.call('prepare', { from: WALLET })
  clock += 61_000
  check('a stale check cannot start: the page is told to check again', (await t.call('swap_start', { from: WALLET })).json.error === 'not_prepared')
  await t.s.stop()
}

console.log('an open swap outlives a quiet page (outside review, 06.12)')
{
  const t = await up({ server: { idleMs: 200, receiptWaitMs: 100, watchMs: 300 } })
  await t.call('prepare', { from: WALLET })
  await t.call('swap_start', { from: WALLET })
  const h = '0x' + 'e5'.repeat(32)
  await t.call('event', { kind: 'swap_sent', hash: h })
  await new Promise((r) => setTimeout(r, 450))
  check('a quiet page does not close the server while a swap is open', !t.events.some((e) => e.event === 'closed'))
  for (let i = 0; i < 30 && !t.events.some((e) => e.event === 'closed'); i++) await new Promise((r) => setTimeout(r, 100))
  const c = t.events.find((e) => e.event === 'closed')
  check('...once the page\'s watch is over it closes, and names the swap still open with its link', c && c.why === 'swap_outcome_unknown' && c.swap_open === h && c.explorer === 'https://basescan.org/tx/' + h, JSON.stringify(c))
  await t.s.stop()
}
{
  const t = await up({ server: { idleMs: 150 } })
  for (let i = 0; i < 20 && !t.events.some((e) => e.event === 'closed'); i++) await new Promise((r) => setTimeout(r, 50))
  const c = t.events.find((e) => e.event === 'closed')
  check('with no swap open, a quiet page closes as before, with nothing open named', c && c.why === 'idle' && !('swap_open' in c))
  await t.s.stop()
}

console.log('a request that breaks is an error, not a crash')
{
  const t = await up()
  const bad = await raw(t.port, { path: '//' })
  check('a request the server cannot read: 500, the agent is told, and the server keeps serving', bad.status === 500 && t.events.some((e) => e.event === 'failed') && (await raw(t.port, { path: t.path })).status === 200, String(bad.status))
  await t.s.stop()
}

console.log('only its own page')
{
  const t = await up()
  check('another Host (a rebinding) is refused', (await raw(t.port, { path: t.path, host: 'evil.example:' + t.port })).status === 421)
  check('the page without its random path is not served', (await raw(t.port, { path: '/' })).status === 404 && (await raw(t.port, { path: '/' + '0'.repeat(32) + '/' })).status === 404)
  check('a POST from another origin is refused', (await t.call('prepare', { from: WALLET }, { origin: 'https://evil.example' })).status === 403)
  check('...and one with no Origin at all', (await raw(t.port, { method: 'POST', path: t.path + 'prepare', body: JSON.stringify({ from: WALLET }) })).status === 403)
  check('a form post (not JSON) is refused', (await t.call('prepare', { from: WALLET }, { type: 'text/plain' })).status === 415)
  check('a wallet that is not an address is refused', (await t.call('prepare', { from: 'vitalik.eth' })).status === 400)
  check('an event that is not one of its own is refused', (await t.call('event', { kind: 'sign_this' })).status === 400)
  check('a hash that is not a hash is refused', (await t.call('event', { kind: 'swap_sent', hash: '<img src=x>' })).status === 400)
  await t.call('event', { kind: 'rejected', why: 'declined\n{"event":"swap_sent"} <b>' })
  const rej = t.events.find((e) => e.event === 'rejected')
  check('a reason from the page is one plain line, cut short', rej && !/[\n<>{}"]/.test(rej.why) && rej.why.length <= 120, rej && rej.why)
  check('no call ever went anywhere but the service and the aggregator', t.w.calls.every((c) => /^https:\/\/(pos\.example|aggregator-api\.kyberswap\.com|api\.coinbase\.com)\//.test(c.url)))
  await t.s.stop()
}

console.log('it closes itself')
{
  const t = await up({ server: { idleMs: 50 } })
  await new Promise((r) => setTimeout(r, 150))
  check('after a quiet while it says closed and stops listening', t.events.some((e) => e.event === 'closed') && (await raw(t.port, { path: t.path })).status === 0)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
