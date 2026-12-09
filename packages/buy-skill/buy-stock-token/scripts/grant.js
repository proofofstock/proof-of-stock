// The grant page of grant.mjs: connect the browser's wallet, show the limit the agent asks for, and let the person sign it
// (a spend permission) or approve it (a USDC allowance) in the wallet's own window.
//
// ⚠ The wallet signs; this page only asks it to, and only for the limit the server named in `info`: USDC on Base, to the
//   agent's address, the amount, and for a permission a day's period and the number of days. Anything else in the
//   server's answer and nothing is asked. Text from anywhere is set as text, never as markup.
// ⚠ With several wallets in the browser the person picks one (wallets.js), and the page asks that one only. Picking
//   another drops whatever the last one connected or was shown.
import { watchWallets, renderWallets } from './wallets.js'
import { soundGrant } from './grant-sound.js'

const BASE_HEX = '0x2105'
const $ = (id) => document.getElementById(id)
const root = location.pathname.endsWith('/') ? location.pathname : location.pathname + '/'
const post = async (p, body) => {
  const r = await fetch(root + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
  const j = await r.json().catch(() => null)
  if (!r.ok || !j) throw new Error((j && j.error) || 'server_' + r.status)
  return j
}
let eth = null, chosen = null, wallets = []
let info = null, from = null, asked = null, sending = false
const listened = new WeakSet()
let gen = 0 // goes up when the wallet or its account changes: an answer asked for before is dropped

const show = (id, on) => { $(id).hidden = !on }
const say = (id, text, cls) => { const e = $(id); e.textContent = text; e.className = cls || '' }
const fail = (text) => { say('error', text, 'error'); show('error', true) }
const usd = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const lower = (x) => String(x || '').toLowerCase()
const report = (kind, o = {}) => post('event', { kind, ...o }).catch(() => {})
const declined = (e) => e && (e.code === 4001 || e.code === 'ACTION_REJECTED')
const WHY = {
  not_smart_wallet: 'This wallet cannot give a daily limit: that needs a Coinbase Smart Wallet or Base Account. Ask the agent for an allowance instead (a total, any wallet).',
  signature_not_accepted: 'Base did not accept this signature for the limit. Nothing was granted.',
  unavailable: 'Base could not be read just now. Nothing was granted; try again in a minute.',
  already_granted: 'This limit is already granted.',
  allowance_larger: 'Your wallet already lets this agent take more USDC than this limit. Approve 0 USDC to the agent in your wallet first, then start again.',
}

async function onBase () {
  if (lower(await eth.request({ method: 'eth_chainId' })) === BASE_HEX) return true
  try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: BASE_HEX }] }) } catch (e) {
    fail(declined(e) ? 'Your wallet stayed on another network. Switch it to Base and connect again.' : 'Your wallet could not switch to Base. Add Base in your wallet, switch to it, and connect again.')
    return false
  }
  return lower(await eth.request({ method: 'eth_chainId' })) === BASE_HEX
}

/** A wallet's events count only while it is the one picked. */
function listen (p) {
  if (listened.has(p) || typeof p.on !== 'function') return
  listened.add(p)
  p.on('accountsChanged', (a) => { if (p === eth && from && lower(a && a[0]) !== lower(from)) { gen++; asked = null; $('sign').disabled = true; fail('The wallet account changed. Connect again.') } })
  p.on('chainChanged', (c) => { if (p === eth && asked && lower(c) !== BASE_HEX) { $('sign').disabled = true; fail('The wallet left Base. Connect again.') } })
}

/** Talk to this wallet from now on: whatever the last one connected or was shown is dropped. */
function use (w) {
  if (w === chosen) return
  chosen = w; eth = w.provider; from = null; asked = null; gen++
  $('sign').disabled = true; show('step-limit', false); say('sign-state', ''); show('error', false)
  say('wallet-state', 'Not connected.')
  listen(eth)
}

function showWallets (list) {
  wallets = list
  const many = list.length > 1
  show('wallets', many)
  if (many) renderWallets($('wallets'), list, chosen, pick)
  if (!list.length) { say('wallet-state', 'No wallet found in this browser. Open this page in the browser with your wallet extension.'); $('connect').disabled = true; return }
  if (!from) say('wallet-state', many && !chosen ? 'Several wallets are in this browser: pick the one to give the limit from.' : 'Not connected.')
  $('connect').disabled = false
  show('connect', !many || Boolean(chosen))
}

function pick (w) {
  if (sending) return
  use(w)
  renderWallets($('wallets'), wallets, chosen, pick)
  show('connect', true)
  connect()
}

async function connect () {
  show('error', false)
  const p = eth
  try {
    const accounts = await p.request({ method: 'eth_requestAccounts' })
    if (p !== eth) return
    from = accounts && accounts[0]
    const g = gen // another account from here on throws this connect away
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(from))) { fail('The wallet gave no account.'); return }
    if (!(await onBase()) || p !== eth || g !== gen) return
    say('wallet-state', 'Connected: ' + from + ' on Base, in ' + chosen.name + '.')
    $('connect').textContent = 'Connect again'
    const a = await post('ask', { account: from })
    if (p !== eth || g !== gen) return
    asked = a
    if (!soundGrant(asked, info, from)) { asked = null; fail('The limit the server sent is not the one this page shows. Nothing to sign.'); return }
    const m = info.kind === 'allowance' ? null : asked.typed.message
    say('l-amount', info.kind === 'allowance' ? `up to ${usd(info.usd)} USDC in total` : `up to ${usd(info.usd)} USDC a day`)
    say('l-agent', info.spender)
    say('l-until', m ? new Date(m.end * 1000).toUTCString() : 'until you set it back to 0')
    say('l-revoke', info.kind === 'allowance' ? 'approve 0 USDC to the agent in your wallet' : 'revoke it in your Coinbase wallet settings (spend permissions)')
    say('l-kind-note', info.kind === 'allowance' ? 'Your wallet will ask you to approve USDC to the agent\'s address. That is the whole limit.' : 'Your wallet will ask you to sign a spend permission. It moves nothing now.')
    $('sign').textContent = info.kind === 'allowance' ? 'Approve the limit' : 'Sign the limit'
    show('step-limit', true)
    $('sign').disabled = false
  } catch (e) {
    if (declined(e)) fail('The wallet declined to connect.')
    else fail(WHY[e.message] || 'Something went wrong: ' + String(e.message || e).slice(0, 120))
  }
}

async function receipt (hash, ms = 180000) {
  const t = Date.now()
  while (Date.now() - t < ms) {
    const r = await eth.request({ method: 'eth_getTransactionReceipt', params: [hash] }).catch(() => null)
    if (r && r.status) return lower(r.status) === '0x1'
    await new Promise((res) => setTimeout(res, 2000))
  }
  return null
}

async function sign () {
  if (sending || !asked) return
  sending = true; $('sign').disabled = true; show('error', false)
  try {
    const now = await eth.request({ method: 'eth_accounts' })
    if (lower(now && now[0]) !== lower(from)) { asked = null; fail('The wallet account changed. Connect again.'); return }
    if (!(await onBase())) return
    if (info.kind === 'allowance') {
      const t = asked.approve
      say('sign-state', 'Confirm the approve in your wallet…')
      const hash = await eth.request({ method: 'eth_sendTransaction', params: [{ from, to: t.to, data: t.data, value: '0x0', chainId: BASE_HEX }] })
      if (!/^0x[0-9a-fA-F]{64}$/.test(String(hash))) { fail('The wallet gave no transaction hash.'); return }
      await report('approve_sent', { hash })
      say('sign-state', 'Sent. Waiting for Base…')
      const ok = await receipt(hash)
      if (ok !== true) { fail(ok === false ? 'The approve failed on Base. Nothing was granted.' : 'The approve was not seen on Base in time. Check your wallet before trying again.'); await report('failed', { why: 'approve not confirmed' }); return }
      await post('granted', { account: from })
    } else {
      say('sign-state', 'Sign the limit in your wallet…')
      const signature = await eth.request({ method: 'eth_signTypedData_v4', params: [from, JSON.stringify(asked.typed)] })
      say('sign-state', 'Signed. Checking it on Base…')
      await post('granted', { account: from, signature })
    }
    asked = null
    say('sign-state', 'Granted. You can close this page; the agent has its limit.', 'ok')
  } catch (e) {
    if (declined(e)) { say('sign-state', 'Declined in the wallet. Nothing was granted.'); await report('rejected', { why: 'grant declined' }); $('sign').disabled = false }
    else { fail(WHY[e.message] || 'Something went wrong: ' + String(e.message || e).slice(0, 120)); await report('failed', { why: String(e.message || 'error').slice(0, 80) }) }
  } finally { sending = false }
}

async function main () {
  try { info = await post('info', {}) } catch (_) { fail('The local server did not answer. Start it again.'); return }
  say('title', info.kind === 'allowance' ? `Let your agent spend up to ${usd(info.usd)} in total` : `Let your agent spend up to ${usd(info.usd)} a day for ${info.days} days, at most ${usd(info.most_usd)} in all`)
  $('connect').addEventListener('click', () => {
    if (sending) return
    if (!wallets.includes(chosen)) { // the picked wallet is gone: one left is taken, several are the person's pick
      if (wallets.length !== 1) { chosen = null; eth = null; from = null; asked = null; gen++; $('sign').disabled = true; show('step-limit', false); say('wallet-state', 'Not connected.'); showWallets(wallets); return }
      use(wallets[0])
    }
    connect()
  })
  $('sign').addEventListener('click', sign)
  watchWallets(showWallets)
}
main()
