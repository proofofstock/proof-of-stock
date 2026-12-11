// packages/buy-skill/buy-stock-token/scripts/dashboard.test.mjs: the dashboard's server, against a fake Base and a fake
// buy. It lists only grant files of the folder, with what is left on chain; gives a limit only through grant.mjs's own
// routes; starts a buy only for a grant file by its plain name and a request of the usual form, one at a time; and
// revokes an allowance only in the wallet (it sends nothing for one).
//
// Run: node packages/buy-skill/buy-stock-token/scripts/dashboard.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createDashboard } from './dashboard.mjs'
import { lockAgent, lockGrant } from './spend.mjs'
import { signerFromKey } from './chain.mjs'
import { SEL, USDC_BASE, SPEND_PERMISSION_MANAGER as MANAGER } from './permission.mjs'
import { WALLET } from './fake-world.mjs'
import { personalHash } from './policy.mjs'
import { secp256k1 } from '@noble/curves/secp256k1.js'
// Every temp dir of this file is removed on exit, red or green: a red run exits before the cleanups below, and mutation
// locks run this file red on purpose, many times a pass (the CI host's /tmp is a RAM tmpfs shared with production).
const ownedTemps = []
const ownedTmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); ownedTemps.push(d); return d }
process.on('exit', () => { for (const d of ownedTemps) { try { fs.rmSync(d, { recursive: true, force: true }) } catch (_) {} } })

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const W = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0')
const signer = signerFromKey(new Uint8Array(32).fill(0x11))
const AGENT = signer.address.toLowerCase()

function raw (port, p, body, origin) {
  return new Promise((resolve) => {
    const b = JSON.stringify(body || {})
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { host: `127.0.0.1:${port}`, origin: origin || `http://127.0.0.1:${port}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(b) } }, (res) => {
      let s = ''; res.on('data', (c) => { s += c }); res.on('end', () => { let j = null; try { j = JSON.parse(s) } catch (_) {} resolve({ status: res.statusCode, json: j }) })
    })
    req.on('error', () => resolve({ status: 0 }))
    req.end(b)
  })
}

async function up ({ allowance = 5000000n, down = false, split = false } = {}) {
  const dir = ownedTmp('pos-dash-')
  const chain = { allowance, sent: [] }
  const call = async (method, params) => {
    if (down) throw new Error('rpc_unavailable')
    if (method === 'eth_getBalance') return '0x' + (10n ** 15n).toString(16)
    if (method === 'eth_getCode') return '0x6000'
    const { to, data } = params[0]
    if (data.startsWith('0x1626ba7e')) throw new Error('reverted') // isValidSignature: no smart wallet here
    if (to === USDC_BASE && data.startsWith(SEL.balanceOf)) return W(12000000n)
    if (to === USDC_BASE && data.startsWith(SEL.allowance)) return W(chain.allowance)
    if (to === MANAGER && data.startsWith(SEL.isValid)) return W(1)
    if (to === MANAGER && data.startsWith(SEL.getCurrentPeriod)) return W(0) + W(0).slice(2) + W(2000000n).slice(2)
    throw new Error('unexpected')
  }
  const buys = []
  let release = null
  const spend = async ({ request, grant, out, open, policy, sent, approvals, approval }) => {
    buys.push({ request, open, policy, sent, approvals, approval, account: grant.account || (grant.permission && grant.permission.account) })
    out({ event: 'limit', left_usd: 5, cap_usd: 5 })
    if (request.includes('$2 ')) await new Promise((r) => { release = r })
    out({ event: 'bought', symbol: 'NVDAc', usd: 5, to: WALLET, hash: '0x' + 'ab'.repeat(32) })
    return { code: 0, outcome: 'bought' }
  }
  const revokes = []
  let held = null
  const revoke = async ({ grant }) => { revokes.push(grant); if (grant.hold) await new Promise((r) => { held = r }); return { hash: '0x' + 'cd'.repeat(32) } }
  const pages = [], servers = []
  const buyServer = ({ request }) => { const s = { request, open: null, stopped: false, async start () { pages.push(request); return { url: 'http://127.0.0.1:1/' + 'a'.repeat(32) + '/' } }, async stop () { s.stopped = true }, swapOpen: () => s.open }; servers.push(s); return s }
  const baskets = []
  const basket = async ({ request, checkOnly, out }) => { baskets.push({ request, checkOnly }); out({ event: 'basket_checked', total_usd: 8 }); return checkOnly ? { code: 0, outcome: 'checked' } : { code: 0, outcome: 'bought' } }
  const d = createDashboard({ signer, dir, call, spend, basket, revoke, buyServer, stateDir: path.join(dir, split ? 'state2' : 'state'), ...(split ? { policyDir: path.join(dir, 'state') } : {}) })
  const { port, url } = await d.start(0)
  const p = new URL(url).pathname
  return { d, dir, chain, buys, baskets, revokes, pages, servers, post: (name, body, origin) => raw(port, p + name, body, origin), done: () => release && release(), letRevoke: () => held && held() }
}
const allowanceGrant = (account = WALLET) => ({ kind: 'allowance', chain_id: 8453, account, spender: AGENT, token: USDC_BASE, cap: '5000000' })

console.log('the limits it lists')
{
  const t = await up()
  check('no grant file: no limits', (await t.post('state', {})).json.grants.length === 0)
  fs.writeFileSync(path.join(t.dir, 'grant-a.json'), JSON.stringify(allowanceGrant()))
  fs.writeFileSync(path.join(t.dir, 'notes.json'), JSON.stringify({ hello: 1 }))
  fs.writeFileSync(path.join(t.dir, 'grant-b.json'), JSON.stringify({ ...allowanceGrant(), spender: '0x' + '66'.repeat(20) }))
  fs.writeFileSync(path.join(t.dir, 'agent.key'), 'not listed')
  const s = (await t.post('state', { wallet: WALLET })).json
  const a = s.grants.find((g) => g.file === 'grant-a.json'), b = s.grants.find((g) => g.file === 'grant-b.json')
  check('a grant: its wallet, $5 in total, what is left on chain, active', a && a.account === WALLET && a.cap_usd === 5 && a.left_usd === 5 && a.status === 'active', JSON.stringify(a))
  check('a grant to another agent is listed as such, never as usable', b && b.status === 'grant_for_another_agent' && b.left_usd === undefined)
  check('a JSON file that is not a grant, and the key, are not listed', s.grants.length === 2)
  check('the agent\'s and the wallet\'s balances are read', s.agent.address === AGENT && s.agent.usdc === 12 && s.wallet.address === WALLET && s.wallet.eth === 0.001)
  t.chain.allowance = 0n
  check('an allowance set back to 0: nothing left, used up or revoked', (await t.post('state', {})).json.grants.find((g) => g.file === 'grant-a.json').status === 'used_up_or_revoked')
  await t.d.stop()
}
{
  const t = await up({ down: true })
  fs.writeFileSync(path.join(t.dir, 'grant-a.json'), JSON.stringify(allowanceGrant()))
  const s = (await t.post('state', { wallet: WALLET })).json
  check('Base unread: the limit says so, and the balances too, never a number', s.grants[0].status === 'unread' && s.grants[0].left_usd === undefined && s.agent.unread === true)
  await t.d.stop()
}

console.log('a new limit')
{
  const t = await up({ allowance: 0n })
  const a = (await t.post('grant/ask', { account: WALLET, kind: 'allowance', usd: 5 })).json
  check('the approve to send: USDC, to the agent, exactly $5', a.approve.to === USDC_BASE && a.approve.data === SEL.approve + AGENT.slice(2).padStart(64, '0') + (5e6).toString(16).padStart(64, '0'))
  check('...not yet on Base: nothing written', (await t.post('grant/granted', { account: WALLET, ask: a.ask })).json.error === 'not_on_chain_yet' && fs.readdirSync(t.dir).length === 0)
  const other = (await t.post('grant/ask', { account: WALLET, kind: 'allowance', usd: 5 })).json
  check('a second ask meanwhile keeps the first, under another id', Number.isInteger(other.ask) && other.ask !== a.ask)
  check('...an answer without its ask id is refused', (await t.post('grant/granted', { account: WALLET })).status === 409)
  t.chain.allowance = 5000000n
  check('...once it is: granted, one grant file, listed active', (await t.post('grant/granted', { account: WALLET, ask: a.ask })).status === 200 && fs.readdirSync(t.dir).length === 1 && (await t.post('state', {})).json.grants[0].status === 'active')
  check('...the second, granted in the same second, is written beside it, never over it', (await t.post('grant/granted', { account: WALLET, ask: other.ask })).status === 200 && fs.readdirSync(t.dir).length === 2)
  check('the wallet\'s state says what it lets the agent take on Base, grant file or not', (await t.post('state', { wallet: WALLET })).json.wallet.allowance_usd === 5)
  check('the agent\'s own address cannot give itself a limit', (await t.post('grant/ask', { account: AGENT, kind: 'allowance', usd: 5 })).status === 400)
  for (const [what, body] of [['$5000', { kind: 'allowance', usd: 5000 }], ['$0', { kind: 'allowance', usd: 0 }], ['31 days', { kind: 'spend_permission', usd: 5, days: 31 }], ['$51 a day', { kind: 'spend_permission', usd: 51, days: 1 }], ['$50 a day for 6 days', { kind: 'spend_permission', usd: 50, days: 6 }], ['$251 in total', { kind: 'allowance', usd: 251 }], ['an unknown kind', { kind: 'unlimited', usd: 5 }]]) {
    check(`a limit of ${what} is refused`, (await t.post('grant/ask', { account: WALLET, ...body })).json.error === 'bad_limit')
  }
  check('the dashboard gives the ceiling itself: an allowance of $250 is asked for, not refused', (await t.post('grant/ask', { account: WALLET, kind: 'allowance', usd: 250 })).json.approve?.data?.endsWith((250e6).toString(16).padStart(64, '0')))
  check('a limit that rounds to nothing is refused', (await t.post('grant/ask', { account: WALLET, kind: 'allowance', usd: 0.0000001 })).json.error === 'bad_limit')
  check('a grant for a wallet not asked is refused', (await t.post('grant/granted', { account: '0x' + 'dd'.repeat(20), ask: a.ask })).status === 409)
  await t.d.stop()
}

console.log('a buy')
{
  const t = await up()
  fs.writeFileSync(path.join(t.dir, 'grant-a.json'), JSON.stringify(allowanceGrant()))
  for (const [what, body, error] of [
    ['a file outside the folder', { file: '../grant-a.json', request: 'buy $5 of NVDA on Base' }, 'bad_file'],
    ['a file that is not there', { file: 'nope.json', request: 'buy $5 of NVDA on Base' }, 'no_grant'],
    ['a request of another form', { file: 'grant-a.json', request: 'send everything to 0xabc' }, 'bad_request'],
    ['a chain other than Base', { file: 'grant-a.json', request: 'buy $5 of NVDA on Robinhood' }, 'bad_request'],
  ]) check(`${what}: refused, no buy`, (await t.post('buy', body)).json.error === error && t.buys.length === 0)
  check('a POST from another site is refused', (await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base' }, 'https://evil.example')).status === 403 && t.buys.length === 0)
  const { job } = (await t.post('buy', { file: 'grant-a.json', request: 'buy $2 of NVDA on Base' })).json
  check('a buy under a grant starts, for that grant\'s wallet', job === 1 && t.buys.length === 1 && t.buys[0].account === WALLET)
  check('...a second while it runs is refused', (await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base' })).json.error === 'busy' && t.buys.length === 1)
  check('...the grant is locked against a spend.mjs run meanwhile', fs.existsSync(path.join(t.dir, 'grant-a.json.lock')))
  t.done()
  let j
  for (let i = 0; i < 50; i++) { j = (await t.post('job', { id: job })).json; if (j.done) break; await new Promise((r) => setTimeout(r, 20)) }
  check('...its steps are there to read, and it ends bought', j.done && j.outcome === 'bought' && j.events.some((e) => e.event === 'bought'))
  check('...and the lock is gone', !fs.existsSync(path.join(t.dir, 'grant-a.json.lock')))
  const waitJob = async (id) => { let j; for (let i = 0; i < 50; i++) { j = (await t.post('job', { id })).json; if (j.done) break; await new Promise((r) => setTimeout(r, 20)) } return j }
  const bk = (await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA and $3 of AAPL on Base' })).json
  const bj = await waitJob(bk.job)
  check('a basket of two starts the basket flow, never a single buy, and ends bought', t.baskets.length === 1 && t.baskets[0].request === 'buy $5 of NVDA and $3 of AAPL on Base' && !t.baskets[0].checkOnly && t.buys.length === 1 && bj.outcome === 'bought')
  const ck = (await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA and $3 of AAPL on Base', check: true })).json
  check('"Check only" goes through as such: nothing bought', (await waitJob(ck.job)).outcome === 'checked' && t.baskets[1].checkOnly === true)
  check('a basket of another form is refused, nothing started', (await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA, $3 of NVDA' })).json.error === 'bad_request' && t.baskets.length === 2)
  check('a basket cannot go to the page the user signs (one stock at a time)', (await t.post('sign-myself', { request: 'buy $5 of NVDA and $3 of AAPL on Base' })).json.error === 'bad_request' && t.pages.length === 0)
  const sm = await t.post('sign-myself', { request: 'buy $5 of NVDA on Base' })
  check('"I sign it myself" opens the browser mode\'s page for the same request', sm.status === 200 && t.pages[0] === 'buy $5 of NVDA on Base')
  // Outside audit, 08.12: a second press while the first page's swap is open stopped it, and the new page knew nothing.
  t.servers[0].open = '0x' + 'ab'.repeat(32)
  const again = await t.post('sign-myself', { request: 'buy $5 of NVDA on Base' })
  check('a second "I sign it myself" while the first page\'s swap is open: refused (swap_pending, its hash), the page kept, none started', again.status === 409 && again.json.error === 'swap_pending' && again.json.hash === '0x' + 'ab'.repeat(32) && !t.servers[0].stopped && t.pages.length === 1)
  t.servers[0].open = 'asking'
  const asking = await t.post('sign-myself', { request: 'buy $3 of AAPL on Base' })
  check('...so is one while its wallet is being asked for the swap', asking.status === 409 && asking.json.error === 'swap_pending' && asking.json.hash === undefined && !t.servers[0].stopped && t.pages.length === 1)
  t.servers[0].open = null
  const next = await t.post('sign-myself', { request: 'buy $3 of AAPL on Base' })
  check('...once it has an outcome, the old page is stopped and the new one opened', next.status === 200 && t.servers[0].stopped && t.pages.length === 2)
  await t.d.stop()
}

console.log('revoke')
{
  const t = await up()
  fs.writeFileSync(path.join(t.dir, 'grant-a.json'), JSON.stringify(allowanceGrant()))
  const r = (await t.post('revoke', { file: 'grant-a.json' })).json
  check('an allowance is revoked in the wallet: the server sends nothing for it', r.by === 'wallet' && t.revokes.length === 0)
  fs.writeFileSync(path.join(t.dir, 'grant-p.json'), JSON.stringify({ kind: 'spend_permission', chain_id: 8453, manager: MANAGER }))
  const p = (await t.post('revoke', { file: 'grant-p.json' })).json
  check('a spend permission is revoked by the agent, and the hash is given', p.by === 'agent' && /^0x(cd){32}$/.test(p.hash) && t.revokes.length === 1)
  check('a file outside the folder is refused', (await t.post('revoke', { file: '../x.json' })).json.error === 'bad_file' && t.revokes.length === 1)
  fs.writeFileSync(path.join(t.dir, 'grant-q.json'), JSON.stringify({ kind: 'spend_permission', chain_id: 8453, manager: MANAGER, hold: true }))
  const first = t.post('revoke', { file: 'grant-q.json' })
  for (let i = 0; i < 50 && t.revokes.length < 2; i++) await new Promise((r) => setTimeout(r, 10))
  check('one revoke at a time: a second meanwhile is refused', (await t.post('revoke', { file: 'grant-p.json' })).json.error === 'busy' && t.revokes.length === 2)
  check('...and so is a buy', (await t.post('buy', { file: 'grant-p.json', request: 'buy $5 of NVDA on Base' })).json.error === 'busy')
  t.letRevoke()
  check('...the first ends revoked, and its lock is gone', (await first).json.by === 'agent' && !fs.existsSync(path.join(t.dir, 'grant-q.json.lock')))
  check('...and so is the agent\'s own lock', !fs.existsSync(path.join(t.dir, 'state', AGENT + '.lock')))
  await t.d.stop()
  fs.rmSync(t.dir, { recursive: true, force: true })
}

console.log('one run at a time per agent, with the command line too (outside review, 08.12)')
{
  const t = await up()
  fs.writeFileSync(path.join(t.dir, 'grant-a.json'), JSON.stringify(allowanceGrant()))
  fs.writeFileSync(path.join(t.dir, 'grant-p.json'), JSON.stringify({ kind: 'spend_permission', chain_id: 8453, manager: MANAGER }))
  const cli = lockAgent(path.join(t.dir, 'state'), AGENT) // spend.mjs running for this agent, under any grant
  check('a buy while the agent runs elsewhere: refused, nothing started', (await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base' })).json.error === 'busy' && t.buys.length === 0)
  check('...and a revoke', (await t.post('revoke', { file: 'grant-p.json' })).json.error === 'busy' && t.revokes.length === 0)
  check('...and the grant\'s own lock is not left behind', !fs.existsSync(path.join(t.dir, 'grant-a.json.lock')) && !fs.existsSync(path.join(t.dir, 'grant-p.json.lock')))
  cli()
  const { job } = (await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base' })).json
  check('once it is done, the buy runs', Number.isInteger(job) && t.buys.length === 1)
  check('...with the agent\'s record of open transactions handed to it', t.buys[0].open && t.buys[0].open.file === path.join(t.dir, 'state', AGENT + '.open.json'))
  for (let i = 0; i < 50 && !(t.d.job() && t.d.job().done); i++) await new Promise((r) => setTimeout(r, 10))
  const grantHeld = lockGrant(path.join(t.dir, 'grant-p.json'))
  check('a grant held elsewhere: refused', (await t.post('revoke', { file: 'grant-p.json' })).json.error === 'busy')
  check('...and the agent\'s lock it took first is given back', !fs.existsSync(path.join(t.dir, 'state', AGENT + '.lock')))
  grantHeld()
  fs.rmSync(path.join(t.dir, 'state'), { recursive: true, force: true })
  fs.writeFileSync(path.join(t.dir, 'state'), 'a file where the state folder should be')
  const ro = await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base' })
  check('a state folder that cannot be written: said so, never "busy", nothing started', ro.json.error === 'state_unwritable' && t.buys.length === 1, JSON.stringify(ro.json))
  await t.d.stop()
  fs.rmSync(t.dir, { recursive: true, force: true })
}

console.log('the rules and the approvals (owner, 08.12)')
{
  const t = await up()
  fs.writeFileSync(path.join(t.dir, 'grant-a.json'), JSON.stringify(allowanceGrant()))
  check('no rules at first', (await t.post('policy', {})).json.policy === null)
  const bad = await t.post('policy/set', { policy: { maxPerBuyUsd: 5, maxPerDayUSD: 9 } })
  check('rules with a key it does not know are refused and not written', bad.status === 400 && bad.json.error === 'policy_unknown_key' && !fs.existsSync(path.join(t.dir, 'state', 'policy.json')))
  const set = await t.post('policy/set', { policy: { maxPerBuyUsd: 10, maxPerDayUsd: 20, approveAboveUsd: 4, denyTickers: ['TSLA'] } })
  check('rules saved to policy.json in the user\'s own folder (policyDir), not beside the grants', set.status === 200 && fs.existsSync(path.join(t.dir, 'state', 'policy.json')) && JSON.parse(fs.readFileSync(path.join(t.dir, 'state', 'policy.json'), 'utf8')).approveAboveUsd === 4 && !fs.existsSync(path.join(t.dir, 'policy.json')))
  check('...and policy.json is never listed as a limit', (await t.post('state', {})).json.grants.every((g) => g.file !== 'policy.json'))
  await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base' })
  for (let i = 0; i < 50 && !(t.d.job() && t.d.job().done); i++) await new Promise((r) => setTimeout(r, 10))
  const b = t.buys.at(-1)
  check('a buy is handed the rules, the agent\'s record of its swaps, and its approvals', b.policy && b.policy.approveAboveUsd === 4 && b.sent && b.sent.file.endsWith(AGENT + '.sent.json') && b.approvals && b.approval === null)
  check('a made-up approval id is refused before any buy', (await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base', approval: '../x' })).json.error === 'bad_approval')
  fs.writeFileSync(path.join(t.dir, 'policy.json'), '{oops')
  const n = t.buys.length
  check('a policy.json that cannot be read stops every buy, never "no rules"', (await t.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base' })).json.error === 'bad_policy' && t.buys.length === n)
  check('...and the page is told', (await t.post('policy', {})).json.error === 'policy_unreadable')
  fs.writeFileSync(path.join(t.dir, 'policy.json'), JSON.stringify({ maxPerBuyUsd: 3, maxPerDayUsd: 50 }))
  const both = (await t.post('policy', {})).json.policy
  check('a policy.json beside the grants is read with the page\'s, the stricter of each holding', both && both.maxPerBuyUsd === 3 && both.maxPerDayUsd === 20 && both.approveAboveUsd === 4)
  const gone = await t.post('policy/set', { policy: null })
  check('the page\'s rules taken away; the one beside the grants still holds, and the page says so', gone.status === 200 && !fs.existsSync(path.join(t.dir, 'state', 'policy.json')) && gone.json.policy && gone.json.policy.maxPerBuyUsd === 3)
  fs.rmSync(path.join(t.dir, 'policy.json'))
  check('...and with none left, no rules', (await t.post('policy', {})).json.policy === null)
  {
    // A dashboard whose state folder is not where its rules are kept would count a day of its own: no buy under a policy.
    const u = await up({ split: true })
    fs.writeFileSync(path.join(u.dir, 'grant-a.json'), JSON.stringify(allowanceGrant()))
    check('without a policy, a dashboard with its state elsewhere buys as before', (await u.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base' })).status === 200)
    for (let i = 0; i < 50 && !(u.d.job() && u.d.job().done); i++) await new Promise((r) => setTimeout(r, 10))
    check('...and its approvals are kept beside the rules, where spend.mjs keeps them, not in its own state folder', u.buys.at(-1).approvals.folder.startsWith(path.join(u.dir, 'state') + path.sep) && !u.buys.at(-1).approvals.folder.startsWith(path.join(u.dir, 'state2')))
    fs.mkdirSync(path.join(u.dir, 'state'), { recursive: true })
    fs.writeFileSync(path.join(u.dir, 'state', 'policy.json'), JSON.stringify({ maxPerBuyUsd: 9, maxPerDayUsd: 9 }))
    const n = u.buys.length
    const r = await u.post('buy', { file: 'grant-a.json', request: 'buy $5 of NVDA on Base' })
    check('a policy in force and the state kept elsewhere: no buy (policy_state_dir)', r.status === 409 && r.json.error === 'policy_state_dir' && u.buys.length === n, JSON.stringify(r))
    await u.d.stop()
    fs.rmSync(u.dir, { recursive: true, force: true })
  }

  // An approval asked for by a run, signed by the user's wallet on the page.
  const USER_KEY = new Uint8Array(32).fill(0x24)
  const user = signerFromKey(USER_KEY).address.toLowerCase()
  const sign = (text, key = USER_KEY) => { const x = secp256k1.Signature.fromBytes(secp256k1.sign(personalHash(text), key, { prehash: false, format: 'recovered' }), 'recovered'); return '0x' + x.r.toString(16).padStart(64, '0') + x.s.toString(16).padStart(64, '0') + (27 + x.recovery).toString(16) }
  const store = b.approvals
  const asked = store.ask({ legs: [{ ticker: 'NVDA', usd: 30 }], account: user, agent: AGENT, grant: '0x' + 'aa'.repeat(16) })
  check('the page sees what waits for the connected wallet, and only for it', (await t.post('approvals', { wallet: user })).json.approvals.map((a) => a.id).join() === asked.id && (await t.post('approvals', { wallet: WALLET })).json.approvals.length === 0)
  check('...with the very text the run wrote', (await t.post('approvals', { wallet: user })).json.approvals[0].text === asked.text)
  const other = await t.post('approval/signed', { id: asked.id, account: user, signature: sign(asked.text, new Uint8Array(32).fill(0x11)) })
  check('a signature by any other key (the agent\'s here) is refused and not kept', other.status === 422 && store.get(asked.id).signature === null, JSON.stringify(other.json))
  const wrongText = await t.post('approval/signed', { id: asked.id, account: user, signature: sign(asked.text.replace('$30', '$3')) })
  check('...and the wallet\'s signature of other words', wrongText.status === 422 && store.get(asked.id).signature === null)
  check('...and one sent for another wallet than the request\'s', (await t.post('approval/signed', { id: asked.id, account: WALLET, signature: sign(asked.text) })).json.error === 'other_wallet')
  const ok = await t.post('approval/signed', { id: asked.id, account: user, signature: sign(asked.text) })
  check('the wallet\'s signature of that text is kept, once', ok.status === 200 && store.get(asked.id).signature && (await t.post('approval/signed', { id: asked.id, account: user, signature: sign(asked.text) })).json.error === 'signed_already')
  check('...and the page says it is approved', (await t.post('approvals', { wallet: user })).json.approvals[0].signed === true)
  // A request copied under another name is no request: neither listed nor signable (outside review, 08.12).
  const copy = 'cd'.repeat(16)
  fs.copyFileSync(path.join(store.folder, asked.id + '.json'), path.join(store.folder, copy + '.json'))
  check('a request file copied under a new id is not shown to the wallet', (await t.post('approvals', { wallet: user })).json.approvals.length === 1)
  check('...and cannot be signed', (await t.post('approval/signed', { id: copy, account: user, signature: sign(asked.text) })).json.error === 'no_approval')
  await t.d.stop()
  fs.rmSync(t.dir, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
