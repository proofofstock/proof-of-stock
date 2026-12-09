// The signing page of buy.mjs: connect the browser's wallet, ask the local server to check the buy for that wallet, show
// what the wallet will be asked, and let the person sign an approve of exactly the amount, then the swap.
//
// ⚠ The wallet signs; this page only asks it to, and only for a transaction the check built in the last FRESH_MS, for the
//   connected account, on Base, to the router the server names. Anything changed in between (account, network, time)
//   sends the person back to a fresh check. Text from anywhere is set as text, never as markup.
// ⚠ With several wallets in the browser the person picks one (wallets.js), and the page asks that one only. Picking
//   another throws the check away: it was made for the last one's account.
import { watchWallets, renderWallets } from './wallets.js'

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
let info = null, from = null, prep = null, sending = false
const listened = new WeakSet()
let gen = 0 // goes up when the wallet or its account changes: an answer asked for before is dropped

const show = (id, on) => { $(id).hidden = !on }
const say = (id, text, cls) => { const e = $(id); e.textContent = text; e.className = cls || '' }
const fail = (text) => { say('error', text, 'error'); show('error', true) }
const clearFail = () => show('error', false)
const usd = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const amount = (n, sym) => (n == null ? 'not known' : `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${sym || ''}`.trim())
const word = (hex) => hex.toLowerCase().replace(/^0x/, '').padStart(64, '0')
const lower = (x) => String(x || '').toLowerCase()
const report = (kind, o = {}) => post('event', { kind, ...o }).catch(() => {})
/** An event the server must not miss (it opens or names the open swap): tried again for a few seconds. */
async function reportSure (kind, o = {}) {
  for (let i = 0; i < 5; i++) { try { await post('event', { kind, ...o }); return true } catch (_) { await new Promise((r) => setTimeout(r, 1000)) } }
  return false
}
// A decline: EIP-1193's 4001 (as a number or a string), ethers' ACTION_REJECTED, or a wallet that only says so in words.
const declined = (e) => Boolean(e) && (String(e.code) === '4001' || e.code === 'ACTION_REJECTED' || /\buser (rejected|denied|cancell?ed)\b/i.test(String(e.message || '')))

function lockButtons () { $('approve').disabled = true; $('buy').disabled = true }

async function onBase () {
  let c
  try { c = lower(await eth.request({ method: 'eth_chainId' })) } catch (_) { fail('Your wallet did not say which network it is on. Switch it to Base and connect again.'); return false }
  if (c === BASE_HEX) return true
  try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: BASE_HEX }] }) } catch (e) {
    fail(declined(e) ? 'Your wallet stayed on another network. Switch it to Base and connect again.' : 'Your wallet could not switch to Base. Add Base in your wallet, switch to it, and connect again.')
    return false
  }
  try { return lower(await eth.request({ method: 'eth_chainId' })) === BASE_HEX } catch (_) {
    fail('Your wallet did not say which network it is on. Switch it to Base and connect again.')
    return false
  }
}

async function allowance () {
  const data = '0xdd62ed3e' + word(from) + word(info.router)
  const r = await eth.request({ method: 'eth_call', params: [{ to: info.usdc, data }, 'latest'] })
  return /^0x[0-9a-f]*$/i.test(String(r)) && r.length > 2 ? BigInt(r) : 0n
}

async function receipt (hash, ms = info.receipt_wait_ms || 180000) {
  const t = Date.now()
  while (Date.now() - t < ms) {
    const r = await eth.request({ method: 'eth_getTransactionReceipt', params: [hash] }).catch(() => null)
    if (r && r.status) return lower(r.status) === '0x1'
    await new Promise((res) => setTimeout(res, 2000))
  }
  return null
}

/** The prepared answer is the one to sign only if every part of it is what this page expects. */
function sound (p) {
  if (!p || p.outcome !== 'built' || !p.tx || !p.approve) return false
  if (lower(p.from) !== lower(from)) return false
  // The amount is the one the request asked, in dollars and in USDC's base units: never a number the answer chose.
  const want6 = BigInt(Math.round(Number(info.request.usd) * 1e6))
  if (!/^\d{1,30}$/.test(String(p.amount)) || BigInt(p.amount) !== want6 || !p.summary || Number(p.summary.usd) !== Number(info.request.usd)) return false
  if (lower(p.tx.to) !== lower(info.router) || !/^0x[0-9a-f]+$/i.test(p.tx.data || '') || String(p.tx.value) !== '0') return false
  if (lower(p.approve.to) !== lower(info.usdc) || String(p.approve.value) !== '0') return false
  // approve(router, exactly the amount): the selector, the spender, the amount, nothing else.
  const want = '0x095ea7b3' + word(info.router) + BigInt(p.amount).toString(16).padStart(64, '0')
  if (lower(p.approve.data) !== want) return false
  return Number(p.tx.chainId) === 8453 && Number(p.approve.chainId) === 8453
}

function render (p) {
  const s = p.summary || {}
  $('title').textContent = `Buy ${usd(s.usd)} of ${s.symbol || s.ticker} on Base`
  say('log', (p.lines || []).join('\n'))
  if (s.symbol) {
    show('summary', true)
    say('s-pay', `${usd(s.usd)} USDC, plus the network fee in ETH on Base`)
    say('s-get', amount(s.tokens, s.symbol))
    // How far under the quote the minimum written into the swap is, as it is: it may be more than the slippage asked.
    const under = s.tokens > 0 && s.min_tokens > 0 ? (1 - s.min_tokens / s.tokens) * 100 : null
    say('s-min', amount(s.min_tokens, s.symbol) + (under != null ? ` (${under.toFixed(1)}% under the quote at most, written into the swap)` : ''))
    say('s-address', s.address || 'not known', 'mono')
    say('s-price', s.price == null ? 'not known' : `${usd(s.price)} per token; the issuer's reference ${s.reference == null ? 'not known' : usd(s.reference)}${s.premium == null ? '' : ` (${(s.premium * 100).toFixed(2)}%)`}`)
    say('s-dry', s.dry_run === 'would_succeed' ? 'would succeed' : `${s.dry_run || 'not run'}${s.dry_run_reason ? ` (${s.dry_run_reason})` : ''}`)
  }
}

async function prepare () {
  lockButtons(); clearFail(); prep = null
  show('step-check', true); show('step-sign', false)
  say('check-state', 'Checking the token, the price and a dry run from your wallet…')
  let p
  const asker = from, g = gen
  try { p = await post('prepare', { from }) } catch (e) { if (from !== asker || g !== gen) return; say('check-state', '')
    if (e.message === 'swap_pending') { fail('A swap from this page was sent and its outcome is not known yet. Do not buy again until Basescan shows it succeeded or failed. Nothing new to sign.'); return }
    fail('The check could not be made (' + e.message + '). Nothing to sign.'); return
  }
  if (from !== asker || g !== gen) return // another wallet or account meanwhile: this check was for the last one
  render(p)
  if (p.outcome !== 'built') {
    say('check-state', 'Stopped: ' + ((p.summary && p.summary.stopped) || p.outcome) + ' Nothing to sign.', 'error')
    return
  }
  if (!sound(p)) { say('check-state', 'The prepared transaction is not what this page expects. Nothing to sign.', 'error'); return }
  prep = p
  say('check-state', 'Checked. Ready for your wallet.', 'ok')
  say('router', info.router, 'mono')
  show('step-sign', true)
  let have = 0n
  try { have = await allowance() } catch (_) { have = 0n }
  if (have >= BigInt(prep.amount)) { say('sign-state', 'USDC is already approved for this amount. Press Buy.'); $('buy').disabled = false }
  else { say('sign-state', 'First approve exactly this amount of USDC, then buy.'); $('approve').disabled = false }
}

/** Before any request to sign: the same account, Base, and a check younger than FRESH_MS; else a fresh check. */
async function stillGood () {
  const accounts = await eth.request({ method: 'eth_accounts' })
  if (lower(accounts && accounts[0]) !== lower(from)) { fail('The wallet account changed. Connect again.'); prep = null; lockButtons(); return false }
  if (!(await onBase())) { lockButtons(); return false }
  if (!prep || Date.now() - prep.prepared_at > prep.fresh_ms) {
    say('sign-state', 'That check is older than a minute. Checking again; press the button again when it is ready.')
    await prepare()
    return false
  }
  return true
}

async function send (tx) {
  // The chain goes with the request too: a wallet moved off Base inside its own window refuses it.
  return eth.request({ method: 'eth_sendTransaction', params: [{ from, to: tx.to, data: tx.data, value: '0x0', chainId: BASE_HEX }] })
}

async function approve () {
  if (sending) return
  sending = true; lockButtons(); clearFail()
  try {
    if (!(await stillGood())) return
    say('sign-state', 'Confirm the approve in your wallet…')
    let hash
    try { hash = await send(prep.approve) } catch (e) {
      if (declined(e)) { report('rejected', { why: 'approve declined' }); say('sign-state', 'You declined the approve. Nothing was sent.'); $('approve').disabled = false; return }
      throw e
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(hash))) { await report('failed', { why: 'approve: the wallet returned no hash' }); fail('The wallet returned no transaction hash. Check your wallet before trying again.'); return }
    await report('approve_sent', { hash })
    say('sign-state', 'Approve sent. Waiting for Base to include it…')
    const ok = await receipt(hash)
    if (ok !== true) { report('failed', { hash, why: ok === false ? 'approve reverted' : 'approve not seen' }); fail(ok === false ? 'The approve failed on chain. Nothing was bought.' : 'The approve was not seen on chain in 3 minutes. Check your wallet before trying again.'); return }
    say('sign-state', 'Approved. Now press Buy.')
    $('buy').disabled = false
  } catch (e) { report('failed', { why: 'approve error' }); fail('The wallet returned an error. Nothing was bought.'); $('approve').disabled = false } finally { sending = false }
}

async function buy () {
  if (sending) return
  sending = true; lockButtons(); clearFail()
  let asked = false, id = null
  const g = gen
  try {
    if (!(await stillGood())) return
    if ((await allowance()) < BigInt(prep.amount)) { say('sign-state', 'USDC is not approved for this amount yet. Approve first.'); $('approve').disabled = false; return }
    // The server first: one swap at a time, also across tabs and reloads (outside review, 06.12).
    try { id = (await post('swap_start', { from })).id } catch (e) {
      if (e.message === 'swap_pending') fail('A swap from this page was sent and its outcome is not known yet. Do not buy again until Basescan shows it succeeded or failed.')
      else if (e.message === 'not_prepared') { say('sign-state', 'That check is no longer the one to sign. Press Check again.'); $('connect').disabled = false }
      else fail('The page could not reach its server. Nothing was sent.')
      return
    }
    // The wallet, account or network changed while the server was asked: nothing goes to the wallet, and the ask is
    // withdrawn.
    if (!prep || g !== gen) { await reportSure('rejected', { id, why: 'the check was dropped before the wallet was asked' }); return }
    asked = true
    say('sign-state', 'Confirm the swap in your wallet…')
    let hash
    try { hash = await send(prep.tx) } catch (e) {
      if (declined(e)) { await reportSure('rejected', { id, why: 'swap declined' }); say('sign-state', 'You declined the swap. Nothing was bought.'); $('buy').disabled = false; return }
      throw e
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(hash))) throw new Error('no hash')
    await reportSure('swap_sent', { hash, id })
    prep = null
    say('sign-state', 'Swap sent. Waiting for Base to include it…')
    const ok = await receipt(hash)
    const link = () => { const a = document.createElement('a'); a.href = 'https://basescan.org/tx/' + hash; a.textContent = 'See it on Basescan'; a.rel = 'noreferrer noopener'; a.target = '_blank'; $('sign-state').append(' ', a) }
    const settled = (ok) => {
      if (ok === true) { reportSure('swap_confirmed', { hash, id }); clearFail(); say('sign-state', 'Bought. The tokens are in your wallet.', 'ok') }
      else { reportSure('swap_reverted', { hash, id }); fail('The swap failed on chain (the price may have moved). Your USDC stayed in your wallet.'); say('sign-state', 'Not bought.') }
      link()
    }
    if (ok !== null) { settled(ok); return }
    // Not seen yet is not failed: it may still be included. The agent is told so, the server makes no new check while
    // it is open, and the page keeps watching (outside review, 06.12: "not seen" was reported as a failure).
    reportSure('swap_unknown', { hash, id })
    fail('The swap was not seen on chain yet. It may still be included: do not buy again until Basescan shows it succeeded or failed. This page keeps watching.')
    say('sign-state', 'Swap sent, not seen on chain yet.'); link()
    const later = await receipt(hash, info.watch_ms || 30 * 60000)
    if (later !== null) settled(later)
    else { await reportSure('swap_unknown', { hash, id, why: 'still not seen when the watch ended' }); say('sign-state', 'Swap sent, still not seen on chain. Check it on Basescan before any other buy.'); link() }
  } catch (e) {
    // After the wallet was asked for the swap, an error is not "nothing happened": the swap may have been sent. It stays
    // open, Buy stays off, and the agent is told the outcome is not known (outside review, 06.12).
    if (asked) { await reportSure('swap_unknown', { id, why: 'the wallet erred after it was asked for the swap' }); fail('The wallet returned an error after it was asked for the swap: it may have been sent. Check your wallet\'s activity and Basescan before any other buy.'); return }
    report('failed', { why: 'swap error' }); fail('The wallet returned an error. Nothing was sent. Check your wallet before trying again.'); $('buy').disabled = false
  } finally { sending = false }
}

/** A wallet's events count only while it is the one picked. */
function listen (p) {
  if (listened.has(p) || typeof p.on !== 'function') return
  listened.add(p)
  // The switch to Base during connect is ours; only a change after the check throws it away.
  p.on('accountsChanged', (a) => { if (p === eth && from && lower(a && a[0]) !== lower(from)) { gen++; prep = null; lockButtons(); fail('The wallet account changed. Connect again.') } })
  p.on('chainChanged', (c) => { if (p === eth && prep && lower(c) !== BASE_HEX) { prep = null; lockButtons(); fail('The wallet network changed. Connect again on Base.') } })
}

/** Talk to this wallet from now on: the last one's account and check are dropped. */
function use (w) {
  if (w === chosen) return
  chosen = w; eth = w.provider; from = null; prep = null; gen++
  lockButtons(); clearFail(); show('step-check', false); show('step-sign', false)
  say('wallet-state', 'Not connected.')
  listen(eth)
}

function showWallets (list) {
  wallets = list
  const many = list.length > 1
  show('wallets', many)
  if (many) renderWallets($('wallets'), list, chosen, pick)
  if (!list.length) { say('wallet-state', 'No wallet found in this browser. Open this page in a browser with a wallet extension (MetaMask, Coinbase Wallet, Rabby).', 'error'); $('connect').disabled = true; return }
  if (!from) say('wallet-state', many && !chosen ? 'Several wallets are in this browser: pick the one to pay from.' : 'Not connected.')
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
  clearFail()
  const p = eth
  let accounts
  try { accounts = await p.request({ method: 'eth_requestAccounts' }) } catch (e) { if (p === eth) fail(declined(e) ? 'You did not connect the wallet.' : 'The wallet could not connect.'); return }
  if (p !== eth) return
  if (!accounts || !/^0x[0-9a-fA-F]{40}$/.test(String(accounts[0] || ''))) { fail('The wallet gave no account.'); return }
  from = accounts[0]
  const g = gen // another account from here on throws this connect away
  say('wallet-state', 'Connected: ' + from + ' (' + chosen.name + ')', 'mono')
  $('connect').textContent = 'Check again'
  if (!(await onBase()) || p !== eth || g !== gen) return
  await prepare()
}

async function start () {
  try { info = await post('request', {}) } catch (e) { fail('This page has expired. Ask the agent to start the buy again.'); return }
  const r = info.request
  $('title').textContent = `Buy ${usd(r.usd)} of ${r.ticker} on Base`
  if (info.swap_open) fail('A swap from this page was sent and its outcome is not known yet' + (/^0x[0-9a-fA-F]{64}$/.test(String(info.swap_open)) ? ' (' + info.swap_open + ')' : '') + '. Do not buy again until Basescan shows it succeeded or failed.')
  $('connect').addEventListener('click', () => {
    if (sending) return
    if (!wallets.includes(chosen)) { // the picked wallet is gone: one left is taken, several are the person's pick
      if (wallets.length !== 1) { chosen = null; eth = null; from = null; prep = null; gen++; lockButtons(); show('step-check', false); show('step-sign', false); say('wallet-state', 'Not connected.'); showWallets(wallets); return }
      use(wallets[0])
    }
    connect()
  })
  $('approve').addEventListener('click', approve)
  $('buy').addEventListener('click', buy)
  watchWallets(showWallets)
}

start()
