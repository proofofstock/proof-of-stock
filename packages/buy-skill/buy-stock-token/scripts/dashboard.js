// The dashboard page of dashboard.mjs: the wallet (pick, connect, change account), the agent, the limits with what is
// left on Base, a new limit, a revoke, and a buy by the agent within a limit or one the person signs.
//
// ⚠ The wallet signs in its own window, and only what this page checked: a new limit is held to what the form says
//   (grant-sound.js), and the revoke of an allowance is an approve of 0 to the agent that the page builds itself.
// ⚠ With several wallets the person picks one (wallets.js) and the page asks that one only. The page follows that
//   wallet by itself: another account chosen in it, a wallet disconnected, another wallet already connected to this
//   page; it never asks the wallet to connect without a click.
// ⚠ An approval is the wallet's personal_sign of the text the stopped run wrote, shown here as it is: the page signs
//   nothing itself, and the dashboard keeps the signature only if that wallet made it over that text.
// ⚠ Text from anywhere is set as text, never as markup; a link is followed only to basescan.org/tx/<hash>, or to the
//   local signing page on 127.0.0.1.
import { watchWallets, renderWallets } from './wallets.js'
import { soundGrant } from './grant-sound.js'

const BASE_HEX = '0x2105'
const $ = (id) => document.getElementById(id)
const root = location.pathname.endsWith('/') ? location.pathname : location.pathname + '/'
const post = async (p, body) => {
  const r = await fetch(root + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(60000) })
  const j = await r.json().catch(() => null)
  if (!r.ok || !j) { const e = new Error((j && j.error) || 'server_' + r.status); e.status = r.status; throw e }
  return j
}
let info = null, eth = null, chosen = null, wallets = [], from = null, busy = false, grants = [], allowed = null
const listened = new WeakSet()
const HASH = /^0x[0-9a-fA-F]{64}$/
const QUIET = 8000, PROMPT = 5 * 60000

/** A wallet request that gives up after `ms`: a wallet that never answers cannot hold the page. */
function ask (p, args, ms = QUIET) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('wallet_timeout'), { code: 'TIMEOUT' })), ms)
    Promise.resolve().then(() => p.request(args)).then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })
}
const timedOut = (e) => e && e.code === 'TIMEOUT'

const show = (id, on) => { $(id).hidden = !on }
const say = (id, text, cls) => { const e = $(id); e.textContent = text; e.className = cls || '' }
const fail = (text) => { say('error', text, 'error'); show('error', true) }
const clearFail = () => show('error', false)
const lower = (x) => String(x || '').toLowerCase()
const money = (n) => (n == null ? '-' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '-')
const word = (hex) => lower(hex).replace(/^0x/, '').padStart(64, '0')
const declined = (e) => e && (e.code === 4001 || e.code === 'ACTION_REJECTED')
const balanceText = (b) => (!b ? '-' : b.unread ? 'could not be read just now' : `${Number(b.usdc).toFixed(2)} USDC · ${Number(b.eth).toFixed(5)} ETH`)
const STATE = {
  active: 'active', not_used_yet: 'active, not used yet', revoked: 'revoked', used_up_or_revoked: 'used up or revoked',
  grant_ended: 'ended', grant_not_started: 'not started', grant_for_another_agent: 'for another agent', grant_not_usdc: 'not USDC',
  grant_not_base: 'not on Base', grant_malformed: 'unreadable file', unread: 'could not be read just now',
}
const WHY = {
  not_smart_wallet: 'A daily limit needs a Coinbase Smart Wallet or Base Account. Give a limit "in total" instead: any wallet can.',
  signature_not_accepted: 'Base did not accept this signature for the limit. Nothing was granted.',
  unavailable: 'Base could not be read just now. Nothing was granted; try again in a minute.',
  allowance_larger: 'Your wallet already lets this agent take more USDC than this limit. Revoke the old one first (approve 0), then give this one.',
  agent_wallet: 'This is the agent\'s own address. Give the limit from your wallet.',
  bad_limit: 'That limit is not one the dashboard gives: $1 to $50 a day for 1 to 30 days, and at most $250 in all (a day\'s limit times its days, or a total).',
  busy: 'A buy or a revoke is running. Wait for it to finish.',
  swap_pending: 'The swap on the page you opened is still waiting for its outcome on Base. No second buy until it is confirmed or reverted: watch it on that page, or on Basescan.',
  wallet_timeout: 'The wallet did not answer in time. Check its window: if it sent anyway, the wallet card shows what the agent may take.',
}

/** A Basescan link, only for a real transaction hash. */
function txLink (hash) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(hash || ''))) return null
  const a = document.createElement('a'); a.href = 'https://basescan.org/tx/' + hash; a.textContent = 'Basescan'; a.rel = 'noreferrer noopener'; a.target = '_blank'
  return a
}

// ── the wallet ────────────────────────────────────────────────────────────────────────────────────────────────────
function listen (p) {
  if (listened.has(p) || typeof p.on !== 'function') return
  listened.add(p)
  try {
    p.on('accountsChanged', () => { if (p === eth) follow() })
    p.on('chainChanged', () => { if (p === eth) follow() })
  } catch (_) { /* the page still follows it every two seconds */ }
}

/** The account a wallet has given this page already, asked quietly (no window): null if none. */
async function accountOf (p) {
  try { const a = await ask(p, { method: 'eth_accounts' }); return /^0x[0-9a-fA-F]{40}$/.test(String((a && a[0]) || '')) ? lower(a[0]) : null } catch (_) { return null }
}

/**
 * Follow the picked wallet: its account and network, read quietly. Another account: the page moves to it. None (the
 * wallet disconnected this page): the page moves to another wallet that is connected to it, if there is one. Not during
 * a flow: the flow checks the account itself before every request (stillGood), and the page follows once it ends.
 */
let following = false
async function follow () {
  if (!eth || busy || following) return
  following = true
  try {
    const p = eth
    const now = await accountOf(p)
    let chain = null
    try { chain = lower(await ask(p, { method: 'eth_chainId' })) } catch (_) {}
    if (p !== eth || busy) return
    if (now !== from) {
      if (now) { setFrom(now); say('wallet-note', `Switched to ${now} in ${chosen.name}.`, 'hint') }
      else {
        for (const w of wallets) {
          if (w === chosen) continue
          const a = await accountOf(w.provider)
          if (a && p === eth && !busy) { use(w); renderWallets($('wallets'), wallets, chosen, pick); show('connect', true); setFrom(a); say('wallet-note', `${w.name} is connected to this page: switched to it, ${a}.`, 'hint'); return }
        }
        setFrom(null); say('wallet-note', `${chosen.name} is no longer connected to this page. Connect again.`, 'hint')
      }
    }
    if (from) say('w-network', chain === BASE_HEX ? 'Base' : 'another network: switch the wallet to Base', chain === BASE_HEX ? '' : 'error')
  } finally { following = false }
}

/** At load: the first wallet that has already given this page an account is picked, without asking anything. */
async function autoPick () {
  if (from) return
  const was = chosen
  for (const w of wallets) {
    const a = await accountOf(w.provider)
    if (from || busy || chosen !== was) return // connected or picked meanwhile: that choice stands
    if (a) { use(w); if (wallets.length > 1) { renderWallets($('wallets'), wallets, chosen, pick); show('connect', true) } setFrom(a); follow(); return }
  }
}

function setFrom (a) {
  from = /^0x[0-9a-fA-F]{40}$/.test(String(a || '')) ? lower(a) : null
  show('wallet-box', Boolean(from)); show('switch-account', Boolean(from))
  say('wallet-state', from ? 'Connected in ' + chosen.name + '.' : 'Not connected.', 'muted')
  say('w-address', from || '', 'mono')
  say('w-balance', from ? 'reading…' : ''); allowed = null; showAllowance() // never the last wallet's numbers
  connectButton()
  $('g-give').disabled = !from
  refresh()
}

/** While a flow runs, nothing else that asks the wallet or moves the page to another account can start. */
/** Connected: the button says so and rests (the page follows the wallet by itself). Not connected: it connects. */
function connectButton () {
  const b = $('connect')
  b.textContent = from ? 'Connected' : 'Connect wallet'
  b.classList.toggle('connected', Boolean(from))
  b.disabled = busy || !wallets.length || Boolean(from)
}

function setBusy (on) {
  busy = on
  connectButton()
  $('switch-account').disabled = on
  $('g-give').disabled = on || !from
  $('b-self').disabled = on || rows().length > 1
  $('b-add').disabled = on || rows().length >= 3
  $('w-revoke').disabled = on
  for (const id of ['g-kind', 'g-usd', 'g-days', 'b-grant']) $(id).disabled = on // what the wallet is asked is what the form shows
  for (const e of $('b-rows').querySelectorAll('input, button')) e.disabled = on
  for (const b of $('wallets').querySelectorAll('button')) b.disabled = on
  renderGrants()
}

function use (w) {
  if (w === chosen) return
  chosen = w; eth = w.provider; from = null
  listen(eth)
  setFrom(null)
}

function showWallets (list) {
  wallets = list
  const many = list.length > 1
  show('wallets', many)
  if (many) renderWallets($('wallets'), list, chosen, pick)
  if (!list.length) { say('wallet-state', 'No wallet found in this browser. Open this page in the browser with your wallet extension.'); $('connect').disabled = true; return }
  if (!from) say('wallet-state', many && !chosen ? 'Several wallets are in this browser: pick one.' : 'Not connected.')
  connectButton()
  show('connect', !many || Boolean(chosen))
}

function pick (w) {
  if (busy) return
  use(w)
  renderWallets($('wallets'), wallets, chosen, pick)
  show('connect', true)
  connect()
}

async function onBase (p = eth) {
  if (lower(await ask(p, { method: 'eth_chainId' })) === BASE_HEX) return true
  try { await ask(p, { method: 'wallet_switchEthereumChain', params: [{ chainId: BASE_HEX }] }, PROMPT) } catch (e) {
    fail(declined(e) ? 'Your wallet stayed on another network. Switch it to Base.' : 'Your wallet could not switch to Base. Add Base in your wallet and switch to it.')
    return false
  }
  return lower(await ask(p, { method: 'eth_chainId' })) === BASE_HEX
}

async function connect () {
  clearFail()
  const p = eth
  try {
    const accounts = await ask(p, { method: 'eth_requestAccounts' }, PROMPT)
    if (p !== eth || busy) return // a flow began meanwhile: it keeps its account, the page follows once it ends
    if (!(await onBase(p)) || p !== eth || busy) return
    setFrom(accounts && accounts[0])
    if (!from) fail('The wallet gave no account.')
    else { say('wallet-note', ''); follow() }
  } catch (e) { if (p === eth) fail(declined(e) ? 'The wallet declined to connect.' : timedOut(e) ? 'The wallet did not answer. Open it and try again.' : 'The wallet could not connect.') }
}

async function switchAccount () {
  if (busy) return
  clearFail()
  const p = eth
  try { await ask(p, { method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] }, PROMPT) } catch (e) { if (declined(e) || timedOut(e)) return }
  try { const a = await ask(p, { method: 'eth_requestAccounts' }, PROMPT); if (p === eth && !busy) setFrom(a && a[0]) } catch (_) { /* the wallet keeps its account */ }
}

/**
 * Before anything is asked of the wallet: the same wallet and the same account the flow began with, on Base. A flow
 * keeps that account for every request and every answer to the server; another one ends the flow, never moves it.
 */
async function stillGood (p, account) {
  const a = await ask(p, { method: 'eth_accounts' })
  if (p !== eth || account !== from || lower(a && a[0]) !== account) { fail('The wallet account changed. Nothing more is asked; check the address and try again.'); return false }
  return onBase(p)
}

/**
 * A transaction's outcome as Base has it, read by the dashboard itself: true, false, 'other' when the hash the wallet gave
 * is not a transaction from this account to this contract, or null if not seen in time.
 */
async function receipt (hash, want, ms = 180000) {
  const t = Date.now()
  while (Date.now() - t < ms) {
    const r = await post('receipt', { hash }).catch(() => null)
    if (r && (r.status === 'ok' || r.status === 'failed') && (lower(r.from) !== lower(want.from) || lower(r.to) !== lower(want.to))) return 'other' // not the transaction asked for
    if (r && r.status === 'ok') return true
    if (r && r.status === 'failed') return false
    await new Promise((res) => setTimeout(res, 2000))
  }
  return null
}

// ── what the chain says ───────────────────────────────────────────────────────────────────────────────────────────
let refreshing = null, again = false
/** Read the state again. One read at a time; a call during one makes one more after it, for the wallet of now. */
async function refresh () {
  if (refreshing) { again = true; return refreshing }
  refreshing = (async () => {
    let s
    const who = from
    try { s = await post('state', { wallet: who }) } catch (_) { say('limits-state', 'The dashboard did not answer. Start it again.', 'error'); return }
    say('a-balance', balanceText(s.agent))
    if (who === from) { // an answer for a wallet the page has left is dropped
      say('w-balance', balanceText(s.wallet))
      allowed = s.wallet && !s.wallet.unread ? s.wallet.allowance_usd : null
      showAllowance()
    }
    grants = s.grants || []
    renderGrants()
  })().finally(() => { refreshing = null; if (again) { again = false; refresh() } })
  return refreshing
}

/** What the connected wallet lets the agent take on Base, listed limit or not, with a Revoke whenever it is above 0. */
function showAllowance () {
  say('w-allowance', !from ? '' : allowed == null ? '-' : allowed > 0 ? money(allowed) + ' USDC' : 'nothing')
  show('w-revoke', Boolean(from) && allowed > 0)
}

function renderGrants () {
  show('limits', grants.length > 0); show('limits-empty', grants.length === 0)
  const rows = grants.map((g) => {
    const tr = document.createElement('tr')
    const cell = (t, cls) => { const td = document.createElement('td'); td.textContent = t; if (cls) td.className = cls; tr.append(td); return td }
    cell(short(g.account), 'mono').title = g.account || ''
    const lim = cell(g.cap_usd == null ? '-' : money(g.cap_usd) + (g.kind === 'spend_permission' ? ' a day' : ' in total'))
    const until = document.createElement('div'); until.className = 'sub'
    until.textContent = g.until ? 'until ' + new Date(g.until).toLocaleDateString() : g.kind === 'allowance' ? 'until revoked' : ''
    lim.append(until)
    cell(g.left_usd == null ? '-' : money(g.left_usd) + (g.kind === 'spend_permission' ? ' today' : ''))
    cell(STATE[g.status] || g.status, 'state ' + (g.status === 'active' || g.status === 'not_used_yet' ? 'on' : 'off'))
    const act = cell('')
    if (g.status === 'active' || g.status === 'not_used_yet') {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'quiet small'; b.textContent = 'Revoke'
      b.addEventListener('click', () => revokeGrant(g))
      act.append(b)
    }
    return tr
  })
  $('limits-body').replaceChildren(...rows)
  const sel = $('b-grant'), was = sel.value
  const usable = grants.filter((g) => g.status === 'active' || g.status === 'not_used_yet')
  sel.replaceChildren(...usable.map((g) => { const o = document.createElement('option'); o.value = g.file; o.textContent = `${money(g.cap_usd)}${g.kind === 'spend_permission' ? ' a day' : ''} from ${short(g.account)}, ${money(g.left_usd)} left`; return o }))
  if (usable.some((g) => g.file === was)) sel.value = was
  $('b-agent').disabled = busy || usable.length === 0
  $('b-check').disabled = busy || usable.length === 0
  for (const b of $('limits-body').querySelectorAll('button')) b.disabled = busy
}

// ── a new limit ───────────────────────────────────────────────────────────────────────────────────────────────────
function grantForm () {
  const kind = $('g-kind').value === 'spend_permission' ? 'spend_permission' : 'allowance'
  show('g-days-box', kind === 'spend_permission')
  say('g-note', kind === 'allowance' ? 'One approve of exactly this USDC to the agent. Any wallet; revoke any time.' : 'A signed permission: at most this USDC a day, until the date. Coinbase Smart Wallet only; moves nothing now.', 'hint')
  return { kind, usd: Number($('g-usd').value), days: kind === 'spend_permission' ? Number($('g-days').value) : null }
}

async function giveLimit () {
  if (busy || !from) return
  const f = grantForm()
  const most = f.kind === 'spend_permission' ? f.usd * f.days : f.usd // the most this grant can ever let leave the wallet
  if (!(f.usd >= 1 && most <= info.max_total_usd) || (f.kind === 'spend_permission' && !(f.usd <= info.max_usd && Number.isInteger(f.days) && f.days >= 1 && f.days <= info.max_days))) { fail(WHY.bad_limit); return }
  const p = eth, account = from // the flow's wallet and account, for every request and every answer
  setBusy(true); clearFail()
  const want = { kind: f.kind, usd: f.usd, days: f.days, spender: info.agent, usdc: info.usdc, manager: info.manager }
  try {
    if (!(await stillGood(p, account))) return
    const a = await post('grant/ask', { account, kind: f.kind, usd: f.usd, days: f.days })
    if (!soundGrant(a, want, account)) { fail('The limit the dashboard sent is not the one in the form. Nothing to sign.'); return }
    if (!(await stillGood(p, account))) return
    if (f.kind === 'allowance') {
      say('g-state', `Confirm the approve of ${money(f.usd)} USDC from ${short(account)} in your wallet…`)
      const hash = await ask(p, { method: 'eth_sendTransaction', params: [{ from: account, to: a.approve.to, data: a.approve.data, value: '0x0', chainId: BASE_HEX }] }, PROMPT)
      if (!HASH.test(String(hash))) { fail('The wallet gave no transaction hash.'); return }
      say('g-state', 'Sent. Waiting for Base…')
      const ok = await receipt(hash, { from: account, to: a.approve.to })
      if (ok !== true) { say('g-state', ''); fail(ok === 'other' ? 'The wallet gave the hash of another transaction, not this approve. Nothing was recorded: check your wallet.' : ok === false ? 'The approve failed on Base. Nothing was granted.' : 'The approve was not seen on Base in time. If it goes through, the wallet card shows it under "Agent may take", with a Revoke.'); return }
      await post('grant/granted', { account, ask: a.ask })
    } else {
      say('g-state', `Sign the limit of ${money(f.usd)} a day for ${f.days} days from ${short(account)} in your wallet…`)
      const signature = await ask(p, { method: 'eth_signTypedData_v4', params: [account, JSON.stringify(a.typed)] }, PROMPT)
      say('g-state', 'Signed. Checking it on Base…')
      await post('grant/granted', { account, ask: a.ask, signature })
    }
    say('g-state', 'Granted. The agent can buy within it now.', 'ok')
  } catch (e) {
    if (declined(e)) say('g-state', 'Declined in the wallet. Nothing was granted.')
    else if (timedOut(e)) say('g-state', `The wallet did not answer in time. A prompt for ${money(f.usd)} from ${short(account)} may still be open in it: decline it there. If you confirm it, the wallet card shows it under "Agent may take" within 20 seconds, with a Revoke.`, 'error')
    else { say('g-state', ''); fail(WHY[e.message] || 'Something went wrong: ' + String(e.message || e).slice(0, 120)) }
  } finally { setBusy(false); refresh(); follow() }
}

// ── revoke ────────────────────────────────────────────────────────────────────────────────────────────────────────
async function revokeGrant (g) {
  if (busy) return
  clearFail()
  if (g.kind === 'allowance') {
    if (lower(g.account) !== lower(from)) { fail(`This limit was given by ${g.account}. Connect that wallet to revoke it.`); return }
    return revokeAllowance()
  }
  if (!window.confirm('The agent gives this daily limit up on Base (it pays the network fee). After that it can take nothing under it. Go on?')) return
  setBusy(true)
  say('limits-state', 'The agent is revoking it on Base…')
  try {
    const r = await post('revoke', { file: g.file })
    say('limits-state', 'Revoked.', 'ok')
    const a = txLink(r.hash); if (a) $('limits-state').append(' ', a)
  } catch (e) { say('limits-state', 'Not revoked (' + e.message + '). Revoke it in your Coinbase wallet settings instead.', 'error') } finally { setBusy(false); refresh() }
}

/**
 * The connected wallet's allowance to the agent set to 0: an approve of 0, built here (nothing from the server goes into
 * it), sent from the account the click was made with. "Revoked" only once Base, read again, shows nothing left.
 */
async function revokeAllowance () {
  if (busy || !from) return
  clearFail()
  const p = eth, account = from
  setBusy(true)
  try {
    if (!(await stillGood(p, account))) return
    const data = '0x095ea7b3' + word(info.agent) + '0'.repeat(64)
    say('limits-state', `Confirm the approve of 0 from ${short(account)} in your wallet…`)
    const hash = await ask(p, { method: 'eth_sendTransaction', params: [{ from: account, to: info.usdc, data, value: '0x0', chainId: BASE_HEX }] }, PROMPT)
    if (!HASH.test(String(hash))) { say('limits-state', 'The wallet gave no transaction hash. Check your wallet.', 'error'); return }
    say('limits-state', 'Sent. Waiting for Base…')
    const ok = await receipt(hash, { from: account, to: info.usdc })
    if (ok !== true) { say('limits-state', ok === 'other' ? 'The wallet gave the hash of another transaction, not this revoke. Check your wallet.' : ok === false ? 'The revoke failed on Base. The limit stays.' : 'The revoke was not seen on Base in time. Check your wallet.', 'error'); return }
    const s = await post('state', { wallet: account }).catch(() => null)
    const left = s && s.wallet && !s.wallet.unread ? s.wallet.allowance_usd : null
    if (left === 0) say('limits-state', 'Revoked: the agent can take nothing more from this wallet.', 'ok')
    else say('limits-state', left == null ? 'Sent and mined, but Base could not be read again just now: look at the wallet card in a minute.' : `Mined, but Base still shows ${money(left)} the agent may take. Check your wallet.`, 'error')
    const a = txLink(hash); if (a) $('limits-state').append(' ', a)
  } catch (e) {
    say('limits-state', declined(e) ? 'Declined in the wallet. The limit stays.' : timedOut(e) ? `The wallet did not answer in time. An approve of 0 from ${short(account)} may still be open in it. Any older prompt still open there could set the allowance again: decline those.` : 'The wallet returned an error. The limit stays.', declined(e) ? '' : 'error')
  } finally { setBusy(false); refresh(); follow() }
}

// ── buy ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const rows = () => [...$('b-rows').querySelectorAll('.b-row')]

/** The form as a request: one stock, or a basket of 2 or 3 ("buy $5 of NVDA, $3 of AAPL and $2 of TSLA on Base"). */
function request () {
  // The dollars as typed (whole dollars or cents, at most 6 digits: what the agent reads), never a float's rounding.
  const legs = rows().map((r) => ({ text: String(r.querySelector('.b-usd').value || '').trim(), ticker: String(r.querySelector('.b-ticker').value || '').trim().toUpperCase() }))
  for (const l of legs) l.usd = /^\d{1,6}(\.\d{1,2})?$/.test(l.text) ? Number(l.text) : NaN
  // "OF" is the word, never a stock: the server refuses it, so the form says so instead of a failed start.
  if (legs.some((l) => !(l.usd >= 1) || !/^[A-Z][A-Z0-9.]{0,9}$/.test(l.ticker) || l.ticker === 'OF')) return null
  if (new Set(legs.map((l) => l.ticker)).size !== legs.length) return null
  const part = (l) => `$${l.text} of ${l.ticker}`
  if (legs.length === 1) return `buy ${part(legs[0])} on Base`
  return `buy ${legs.slice(0, -1).map(part).join(', ')} and ${part(legs.at(-1))} on Base`
}

/** Another stock for a basket (at most 3), or one taken away. */
function addRow () {
  if (busy || rows().length >= 3) return
  const r = rows()[0].cloneNode(true)
  for (const i of r.querySelectorAll('input')) { i.removeAttribute('id'); i.value = i.classList.contains('b-usd') ? '5' : '' }
  const del = document.createElement('button'); del.type = 'button'; del.className = 'quiet small b-del'; del.textContent = '×'; del.title = 'Take this stock out'
  del.addEventListener('click', () => { if (!busy) { r.remove(); basketNote() } })
  r.append(del)
  $('b-rows').append(r)
  r.querySelector('.b-ticker').focus()
  basketNote()
}

function basketNote () {
  const many = rows().length > 1
  say('b-note', many ? 'A basket: every stock is checked first, and none is bought unless all pass. "I sign it myself" takes one stock at a time.' : '', 'hint')
  $('b-self').disabled = busy || many
  $('b-add').disabled = busy || rows().length >= 3
}

function line (text, hash, cls) {
  const li = document.createElement('li'); li.textContent = text; if (cls) li.className = cls
  const a = txLink(hash); if (a) li.append(' ', a)
  $('b-log').append(li)
}

/** One step of the agent's buy, in plain words. */
function said (e) {
  const who = e.ticker ? e.ticker + ': ' : ''
  const [t, h, c] = said1(e)
  return [who && !e.event.startsWith('basket') ? who + t : t, h, c]
}

const EARLIER_WHAT = { swap: 'swap', pull: 'taking of USDC', approve: 'approve', refund: 'refund', reset: 'approve of 0', grant: 'grant', cancel: 'cancel', revoke: 'revoke', return: 'return of USDC' }
const EARLIER_OUTCOME = { landed: 'landed', reverted: 'reverted', replaced: 'was replaced: it can never land', cancelled: 'was cancelled: it can never land' }

function said1 (e) {
  const n = (x) => (x == null ? 'not known' : Number(x).toLocaleString('en-US', { maximumFractionDigits: 6 }))
  switch (e.event) {
    case 'basket': return [`A basket of ${e.legs.length}: ${e.legs.map((l) => `${money(l.usd)} of ${l.ticker}`).join(', ')}, ${money(e.total_usd)} in all. Every stock is checked first.`]
    case 'basket_checked': return [`Every stock of the basket passed the check (${money(e.total_usd)} in all).`, null, 'ok']
    case 'basket_stopped': return [String(e.why || e.outcome), null, 'error']
    case 'basket_bought': return [`Bought the whole basket: ${(e.tickers || []).join(', ')}.`, null, 'ok']
    case 'limit': return [`The limit has ${money(e.left_usd)} left of ${money(e.cap_usd)}.`]
    case 'prepared': return [e.outcome === 'built' ? `Checked ${e.symbol || 'the token'}: the issuer's contract, the price, and a dry run that ${String(e.dry_run || 'was not run').replace(/_/g, ' ')}.` : `The check stopped (${String(e.outcome).replace(/_/g, ' ')}).`, null, e.outcome === 'built' ? '' : 'error']
    case 'pulled': return [`The agent took ${money(e.usd)} USDC from your wallet.`, e.hash]
    case 'approved': return ['It approved exactly that to the swap router.', e.hash]
    case 'bought': return [`Bought ${e.symbol}: at least ${n(e.min_tokens)} tokens, sent to ${short(e.to)}.`, e.hash, 'ok']
    case 'refunded': return [`Gave ${money(e.usd)} back to your wallet (${e.why}).`, e.hash]
    case 'stranded': return [`The outcome is not known (${e.why}): look at the agent's address on Basescan before trying again.`, e.hash, 'error']
    case 'earlier': return [`An earlier ${EARLIER_WHAT[e.what] || 'transaction'} of the agent ${EARLIER_OUTCOME[e.outcome] || 'has an outcome'}.`, e.hash, e.outcome === 'landed' ? 'ok' : '']
    case 'bought_earlier': return [`Already bought: an earlier run's swap of ${money(e.usd)} of ${e.symbol} landed, so nothing was bought again.`, e.hash, 'ok']
    // A landed swap of an earlier run is a buy that is done, not an error (outside review, 08.12).
    case 'approval_needed': return [`This buy is above your rule of ${money(e.threshold_usd)}: it waits for your approval below. Nothing was taken.`]
    case 'approval_used': return ['Your approval was used for this buy.', null, 'ok']
    case 'stopped': return [String(e.why || e.outcome), e.hash || null, e.outcome === 'earlier_landed' ? '' : 'error']
    default: return [String(e.event).replace(/_/g, ' ')]
  }
}

async function agentBuy (checkOnly = false, again = null) {
  if (busy) return
  const req = again ? again.request : request(), file = again ? again.file : $('b-grant').value
  if (!req) { fail('Give each stock a dollar amount of at least 1 (cents at most) and a ticker such as NVDA, each ticker once.'); return }
  if (!file) { fail('Pick a limit to buy under.'); return }
  setBusy(true); clearFail()
  $('b-log').replaceChildren(); line(`"${req}"${checkOnly ? ' (check only)' : ''}`)
  try {
    const { job } = await post('buy', { file, request: req, check: checkOnly, ...(again ? { approval: again.approval } : {}) })
    let seen = 0, misses = 0
    const end = Date.now() + 15 * 60000
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500))
      if (Date.now() > end) { line('Stopped watching after 15 minutes. The buy may still be running: look at the agent\'s address on Basescan before trying again.', null, 'error'); break }
      let j
      try { j = await post('job', { id: job }); misses = 0 } catch (e) {
        if (++misses < 5) continue
        line('The dashboard stopped answering. The buy may still be running: look at the agent\'s address on Basescan before trying again.', null, 'error'); break
      }
      for (const e of j.events.slice(seen)) {
        const [t, h, c] = said(e); line(t, h, c)
        if (e.event === 'approval_needed' && /^[0-9a-f]{32}$/.test(String(e.id))) waiting.set(e.id, { request: req, file })
      }
      seen = j.events.length
      if (j.done) { if (j.outcome === 'checked') line('Check only: it passed. Nothing was bought, nothing taken.', null, 'ok'); break }
    }
  } catch (e) { fail(WHY[e.message] || 'The buy could not start (' + e.message + ').') } finally { setBusy(false); refresh() }
}

// ── rules and approvals ───────────────────────────────────────────────────────────────────────────────────────────
let shownApprovals = null
const waiting = new Map() // approval id -> the dashboard buy that stopped for it, to run again once approved
const tickers = (v) => String(v || '').split(/[\s,]+/).map((t) => t.trim()).filter(Boolean)

async function loadPolicy () {
  let r
  try { r = await post('policy', {}) } catch (_) { return }
  if (r.error) { say('p-state', `policy.json cannot be used (${r.error}): no buy runs until it is fixed or saved again.`, 'error'); return }
  const p = r.policy || {}
  $('p-buy').value = p.maxPerBuyUsd ?? ''; $('p-day').value = p.maxPerDayUsd ?? ''; $('p-approve').value = p.approveAboveUsd ?? ''
  $('p-allow').value = (p.allowTickers || []).join(', '); $('p-deny').value = (p.denyTickers || []).join(', ')
  say('p-state', r.policy ? 'These rules hold for every buy by the agent.' : 'No rules: only the limits hold.')
}

async function savePolicy (clear = false) {
  if (busy) return
  if (clear && !window.confirm('Take the rules away? Only the limits you signed will hold.')) return
  clearFail()
  let policy = null
  if (!clear) {
    const n = (id) => ($(id).value === '' ? null : Number($(id).value))
    policy = { maxPerBuyUsd: n('p-buy'), maxPerDayUsd: n('p-day') }
    if (n('p-approve') != null) policy.approveAboveUsd = n('p-approve')
    if (tickers($('p-allow').value).length) policy.allowTickers = tickers($('p-allow').value)
    if (tickers($('p-deny').value).length) policy.denyTickers = tickers($('p-deny').value)
    if (!(policy.maxPerBuyUsd > 0 && policy.maxPerDayUsd > 0)) { fail('Rules need a per-buy and a per-24-hours amount, each above 0.'); return }
  }
  try { await post('policy/set', { policy }); await loadPolicy(); say('p-state', clear ? 'Rules taken away: only the limits hold.' : 'Saved. They hold from the next buy.', 'ok') } catch (e) { fail(e.message === 'busy' ? WHY.busy : 'The rules were not saved (' + e.message + ').') }
}

async function loadApprovals () {
  const list = $('approvals')
  if (!from) { show('s-approvals', false); return }
  let r
  try { r = await post('approvals', { wallet: from }) } catch (_) { return }
  const rows = (r.approvals || []).filter((a) => /^[0-9a-f]{32}$/.test(String(a.id)))
  show('s-approvals', rows.length > 0)
  // The list is rebuilt only when it changed: a poll never takes away a button the user is about to press.
  const key = JSON.stringify(rows.map((a) => [a.id, a.signed, a.expires, a.text, waiting.has(a.id)]))
  if (key === shownApprovals) return
  shownApprovals = key
  list.replaceChildren(...rows.map((a) => {
    const li = document.createElement('li')
    const what = (a.legs || []).map((l) => `${money(l.usd)} of ${l.ticker}`).join(', ')
    li.dataset.id = a.id
    li.append(document.createTextNode(`${what} · until ${new Date(a.expires).toLocaleTimeString()} `))
    // The very words the wallet will be asked to sign, whole, so the user can hold them against the wallet's prompt.
    const d = document.createElement('details'), sm = document.createElement('summary'), pre = document.createElement('pre')
    sm.textContent = 'the text to sign'; pre.textContent = String(a.text || ''); d.append(sm, pre)
    if (a.signed) {
      li.append(document.createTextNode('· approved'))
      const w = waiting.get(a.id)
      if (w) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'small'; b.textContent = 'Buy now'
        // Once: a second click, or a click while another buy runs, does nothing (the run itself also takes it once).
        b.addEventListener('click', () => { if (busy || !waiting.has(a.id)) return; b.disabled = true; waiting.delete(a.id); agentBuy(false, { ...w, approval: a.id }) })
        li.append(' ', b)
      }
      else li.append(document.createTextNode(' (the agent may run it once)'))
    } else {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'small'; b.textContent = 'Approve with my wallet'
      b.addEventListener('click', () => approve(a)); li.append(b)
    }
    li.append(d)
    return li
  }))
}

async function approve (a) {
  if (busy || !eth || !from) return
  const p = eth, account = from
  setBusy(true); clearFail()
  try {
    if (!(await stillGood(p, account))) return
    say('ap-state', 'Read the text in your wallet: it names the stock, the dollars, your wallet and the time it ends. Sign it only if that is the buy you want.')
    const hex = '0x' + [...new TextEncoder().encode(String(a.text))].map((b) => b.toString(16).padStart(2, '0')).join('')
    const signature = await ask(p, { method: 'personal_sign', params: [hex, account] }, PROMPT)
    await post('approval/signed', { id: a.id, signature, account })
    say('ap-state', 'Approved: the agent can make this buy once.', 'ok')
  } catch (e) {
    if (declined(e)) say('ap-state', 'Declined in the wallet. Nothing was approved.')
    else if (timedOut(e)) say('ap-state', 'The wallet did not answer in time. Nothing was approved.', 'error')
    else { say('ap-state', ''); fail(e.message === 'wallet_not_deployed' ? 'This smart wallet is not on Base yet, so its signature cannot be checked. Nothing was approved.' : 'The approval was not kept (' + e.message + ').') }
  } finally { setBusy(false); loadApprovals() }
}

async function selfBuy () {
  if (busy) return
  if (rows().length > 1) { fail('"I sign it myself" takes one stock at a time. Take the others out, or let the agent buy the basket.'); return }
  const req = request()
  if (!req) { fail('Give a dollar amount of at least 1 and a ticker such as NVDA.'); return }
  clearFail()
  try {
    const { url } = await post('sign-myself', { request: req })
    if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/[0-9a-f]{32}\/$/.test(String(url))) { fail('The dashboard gave an odd address. Not opening it.'); return }
    const a = document.createElement('a'); a.href = url; a.textContent = 'Open the page where you sign this buy'; a.target = '_blank'; a.rel = 'noreferrer noopener'
    $('b-self-link').replaceChildren(a, document.createTextNode(` (${req})`))
  } catch (e) { fail(WHY[e.message] || 'The signing page could not start (' + e.message + ').') }
}

async function main () {
  try { info = await post('info', {}) } catch (_) { fail('The dashboard did not answer. Start it again.'); return }
  say('a-address', info.agent, 'mono')
  $('a-address').title = info.agent
  grantForm()
  $('g-kind').addEventListener('change', grantForm)
  $('connect').addEventListener('click', () => {
    if (busy) return
    if (!wallets.includes(chosen)) { // the picked wallet is gone: one left is taken, several are the person's pick
      if (wallets.length !== 1) { chosen = null; eth = null; setFrom(null); showWallets(wallets); say('wallet-state', 'Pick a wallet.'); return }
      use(wallets[0])
    }
    connect()
  })
  $('switch-account').addEventListener('click', switchAccount)
  $('w-revoke').addEventListener('click', revokeAllowance)
  $('g-give').addEventListener('click', giveLimit)
  $('b-agent').addEventListener('click', () => agentBuy(false))
  $('b-check').addEventListener('click', () => agentBuy(true))
  $('b-add').addEventListener('click', addRow)
  $('b-self').addEventListener('click', selfBuy)
  $('p-save').addEventListener('click', () => savePolicy(false))
  $('p-clear').addEventListener('click', () => savePolicy(true))
  loadPolicy()
  watchWallets(showWallets)
  setTimeout(autoPick, 300) // wallets announce at once; a moment for a slow one
  await refresh()
  setInterval(() => { if (!busy) refresh() }, 20000)
  setInterval(() => { if (!busy) loadApprovals() }, 3000)
  setInterval(follow, 2000)
  window.addEventListener('focus', follow)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) follow() })
}
main()
