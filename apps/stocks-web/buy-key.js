// apps/stocks-web/buy-key.js: the Buy button of the 30-day key on /impostors (owner, 18.12: "x402 + Buy button").
// It buys the key the way an agent does, through the same x402 route and the same settlement: it asks /api/key30 for
// its 402, checks the offer is exactly the price, the payee and the USDC contract this page printed, asks the person's
// own wallet (window.ethereum, EIP-1193) to sign one USDC transferWithAuthorization (EIP-3009, EIP-712 typed data), and
// sends that signature to /api/key30 as an x402 v2 PAYMENT-SIGNATURE header. The server settles it and answers with the key.
//
// ⚠ NOTHING OF THE WALLET LEAVES IT BUT THE SIGNATURE. No private key, seed or account is ever asked for or held: the
//   wallet signs, the person sees the amount and the payee in the wallet before signing. No email, no account.
// ⚠ THE KEY IS SHOWN ONCE, here, and kept nowhere by this script (no storage, no log, no URL). It is in the page until
//   the page is closed.
// ⚠ ONCE SIGNED, THE PAYMENT IS NEVER DROPPED (coordinator audit, 18.12). The signed header and the buyer's claim (32
//   random bytes, X-POS-Claim, so the payment is answered to this buyer from any address) are kept in this tab's
//   sessionStorage until the server gives a definite answer: the key, "already shown", or a refusal that says nothing
//   was taken. Anything else (a 5xx, a page that is not JSON, no connection, pending, not written yet) is "still
//   settling": the same header is sent again, never a new signature, so it is never charged twice. A reload of this
//   tab picks the same payment up where it was. The key itself is never stored.
;(function () {
  'use strict'
  var box = document.querySelector('[data-buy-key]')
  if (!box) return
  var go = box.querySelector('[data-buy]')
  var status = box.querySelector('[data-buy-status]')
  var out = box.querySelector('[data-buy-out]')
  var keyEl = box.querySelector('[data-key]')
  var copyBtn = box.querySelector('[data-copy-key]')
  var sessionBtn = box.querySelector('[data-start-session]')
  var sessionOut = box.querySelector('[data-session-out]')
  var sessionEl = box.querySelector('[data-session]')
  var copySessionBtn = box.querySelector('[data-copy-session]')
  var route = box.getAttribute('data-buy-key')
  var payTo = String(box.getAttribute('data-pay-to') || '').toLowerCase()
  var wantAtomic = String(box.getAttribute('data-atomic') || '')
  var wantChain = Number(box.getAttribute('data-chain') || 0)
  var wantAsset = String(box.getAttribute('data-asset') || '').toLowerCase()
  var ADDRESS = /^0x[0-9a-f]{40}$/
  // The partner key's form, as apps/partner-keys.mjs mints it (KEY_RE there; apps/key-sale.test.mjs holds them equal).
  var KEY = /^pos_pk_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/
  // A session of that key (apps/stocks-key-session.mjs): the key alone opens nothing, a session from the paying wallet does.
  var SESSION = /^pos_ps_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/
  var STORE = 'pos-key30-payment'
  var MAX_TRIES = 40 // about half an hour of asking in one go; the payment stays kept after that
  if (!go || !status || !out || !keyEl || !ADDRESS.test(payTo) || !ADDRESS.test(wantAsset) || !/^[0-9]+$/.test(wantAtomic) || !wantChain) return

  // The card is folded until asked for (owner, 20.12): the link #key30 (the phone QR's), a payment already signed here,
  // and anything the purchase says or shows open it, so a status or a key is never hidden in a folded card.
  var fold = typeof box.closest === 'function' ? box.closest('details[data-key-offer]') : null
  function unfold () { if (fold && !fold.open) fold.open = true }
  function asked () { return /^#key(30)?$/.test((window.location && window.location.hash) || '') }

  function say (text, bad, quiet) {
    if (!quiet) unfold()
    status.hidden = false
    status.textContent = text
    status.classList.toggle('bad', Boolean(bad))
  }
  function hex (bytes) { var s = '0x'; for (var i = 0; i < bytes.length; i++) s += ('0' + bytes[i].toString(16)).slice(-2); return s }
  function b64 (obj) {
    var bytes = new TextEncoder().encode(JSON.stringify(obj)), bin = ''
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
    return btoa(bin)
  }
  function wait (ms) { return new Promise(function (r) { setTimeout(r, ms) }) }
  function wallet () { return window.ethereum && typeof window.ethereum.request === 'function' ? window.ethereum : null }

  // The payment kept in this tab: { route, header, claim, ref? }. Never the key.
  function kept () {
    try {
      var p = JSON.parse(window.sessionStorage.getItem(STORE) || 'null')
      return p && p.route === route && typeof p.header === 'string' && /^[0-9a-f]{64}$/.test(String(p.claim)) ? p : null
    } catch (_) { return null }
  }
  function keep (p) { try { window.sessionStorage.setItem(STORE, JSON.stringify(p)) } catch (_) {} }
  function drop () { try { window.sessionStorage.removeItem(STORE) } catch (_) {} }

  /** The 402 of the route: the one offer, checked against what this page printed before anything is signed. */
  async function offer () {
    var r = await fetch(route, { method: 'GET', cache: 'no-store', credentials: 'omit' })
    if (r.status !== 402) throw new Error(r.status === 404 ? 'the 30-day key is not on sale right now' : 'the server did not answer with the price (' + r.status + ')')
    var body = await r.json()
    var a = body && body.accepts && body.accepts[0]
    if (!a || a.scheme !== 'exact' || String(a.amount) !== wantAtomic || String(a.payTo).toLowerCase() !== payTo) throw new Error('the price or the payee the server asked for is not the one on this page; nothing was signed')
    var chain = Number(String(a.network || '').replace(/^eip155:/, ''))
    if (chain !== wantChain || String(a.asset).toLowerCase() !== wantAsset || !a.extra || !a.extra.name || !a.extra.version) throw new Error('the offer is not USDC on the network this page names; nothing was signed')
    return a
  }

  async function onChain (w, chainId) {
    var want = '0x' + chainId.toString(16)
    var now = await w.request({ method: 'eth_chainId' })
    if (String(now).toLowerCase() === want) return
    try {
      await w.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: want }] })
    } catch (e) {
      if (e && e.code === 4902) {
        var base = chainId === 8453
        await w.request({ method: 'wallet_addEthereumChain', params: [{ chainId: want, chainName: base ? 'Base' : 'Base Sepolia', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [base ? 'https://mainnet.base.org' : 'https://sepolia.base.org'], blockExplorerUrls: [base ? 'https://basescan.org' : 'https://sepolia.basescan.org'] }] })
      } else throw e
    }
  }

  function showKey (j, p) {
    keyEl.textContent = j.key
    unfold()
    out.hidden = false
    say('Paid. Here is your key, shown once: copy it now.' + (j.reissued ? ' It replaces a key for this payment that never reached this tab; that one does not work.' : '') + (j.ref ? ' Payment ref ' + j.ref + '.' : ''))
    go.hidden = true
    received(p, j.key)
  }

  /**
   * Tells the server this tab has the key (sent back once, with the same payment and claim). Until it is noted, the
   * payment stays in this tab: a reload asks again and gets a new key in place of this one, never nothing.
   */
  async function received (p, key) {
    for (var i = 0; i < MAX_TRIES; i++) {
      var r = null, j = null
      try {
        r = await fetch(route, { method: 'GET', cache: 'no-store', credentials: 'omit', headers: { 'payment-signature': p.header, 'x-pos-claim': p.claim, 'x-pos-key-received': key } })
        try { j = await r.json() } catch (_) { j = null }
      } catch (_) { r = null }
      if (r && r.status === 200 && j && j.received === true) return drop()
      if (r && r.status === 409 && j && j.key_status === 'not_this_key') return drop()
      await wait(Math.min(30, 2 + i * 2) * 1000)
    }
  }

  /**
   * One signed payment, asked until a definite answer, always with the same header and claim.
   * Definite: the key; "already shown" (409); or a refusal that says nothing was taken (a 4xx with an answer code that is
   * not payment_unknown, not pending, and no key status). Everything else is asked again.
   */
  var wantReissue = false

  async function settle (p, reissue) {
    var proof = null
    for (var i = 0; i < MAX_TRIES; i++) {
      var r = null, j = null
      var h = { 'payment-signature': p.header, 'x-pos-claim': p.claim }
      if (reissue) h['x-pos-reissue'] = '1'
      if (reissue && proof) { h['x-pos-reissue-nonce'] = proof.nonce; h['x-pos-reissue-signature'] = proof.signature }
      try {
        r = await fetch(route, { method: 'GET', cache: 'no-store', credentials: 'omit', headers: h })
        try { j = await r.json() } catch (_) { j = null }
      } catch (_) { r = null }
      if (r && r.status === 200 && j && KEY.test(String(j.key))) return showKey(j, p)
      if (j && /^[0-9a-f]{32}$/.test(String(j.ref || ''))) { p.ref = j.ref; keep(p) }
      // A new key is signed for by the wallet that paid (it kills the earlier key): the server's message, personal_sign,
      // then the same request again with the proof. It moves no funds.
      if (reissue && r && r.status === 401 && j && j.key_status === 'reissue_signature_required' && typeof j.message === 'string' && !proof) {
        var w = wallet()
        if (!w) { say('A new key needs a signature from the wallet that paid, in this browser.', true); wantReissue = true; go.disabled = false; return }
        try {
          say('Opening your wallet: sign the message to replace the key. It moves no funds.')
          var acc = await w.request({ method: 'eth_requestAccounts' })
          var who = String(acc && acc[0] || '').toLowerCase()
          if (!ADDRESS.test(who)) throw new Error('the wallet gave no account')
          proof = { nonce: String(j.nonce), signature: String(await w.request({ method: 'personal_sign', params: [utf8Hex(j.message), who] })) }
        } catch (e) {
          say(e && e.code === 4001 ? 'You declined in the wallet; no new key was made.' : (e && e.message) || 'no new key was made', true)
          wantReissue = true; go.disabled = false
          return
        }
        i--
        continue
      }
      if (reissue && r && r.status === 401 && j && (j.key_status === 'not_the_payer' || j.key_status === 'bad_nonce' || j.key_status === 'bad_signature')) {
        say((j.error || 'the signature was refused') + '. No new key was made; the key issued before still works if you have it.', true)
        wantReissue = true; go.disabled = false
        return
      }
      if (r && r.status === 409 && j && j.key_status === 'already_shown') {
        drop()
        say('This payment\'s key was already shown once and is not shown again. If you did not get it, write to hello@proofofstock.com with the payment ref ' + j.ref + '.', true)
        go.hidden = true
        return
      }
      // Issued before and not received in this tab (a reload): it may be in the buyer's hands, so a new one is only on the
      // buyer's word, said first, never automatic.
      if (r && r.status === 409 && j && j.key_status === 'not_received') {
        say('Paid. This payment\'s key was issued, and this tab did not confirm it reached you. If you copied it, it works: there is nothing to do. If you do not have it, get a new key; the one issued before then stops working.' + (j.ref ? ' Payment ref ' + j.ref + '.' : ''), true)
        wantReissue = true
        go.textContent = 'Get a new key'
        go.hidden = false
        go.disabled = false
        return
      }
      // A 429 is "wait", never "nothing was taken": the same header and claim are asked again after Retry-After.
      var refused = r && (r.status === 400 || r.status === 402 || r.status === 403) && j && typeof j.code === 'string' && j.code !== 'payment_unknown' && j.pending !== true && !j.key_status
      if (refused) {
        drop()
        say((j.error || 'the payment was refused') + '. Nothing was taken; you can buy again.', true)
        go.disabled = false
        return
      }
      say('Settling on chain… keep this page open; do not sign again.' + (p.ref ? ' Payment ref ' + p.ref + '.' : ''))
      var ra = (j && Number(j.retry_after_s)) || (r && Number(r.headers.get('retry-after'))) || 0
      await wait(Math.min(60, Math.max(5, ra || Math.min(60, 5 + i * 5))) * 1000)
    }
    say('Not settled yet. Your signed payment is kept in this tab: reload this page to ask again. Do not sign a new one. Help: hello@proofofstock.com' + (p.ref ? ' (payment ref ' + p.ref + ')' : '') + '.', true)
  }

  go.addEventListener('click', async function () {
    go.disabled = true
    out.hidden = true
    var p = kept()
    if (p) { var again = wantReissue; wantReissue = false; say(again ? 'Asking for a new key for the payment you signed in this tab…' : 'Asking about the payment you signed in this tab…'); await settle(p, again); return }
    var w = wallet()
    if (!w) {
      say('No wallet found in this browser. Open this page in a browser with a wallet (MetaMask, Rabby, Coinbase Wallet), or buy the key over x402 at /api/key30.', true)
      go.disabled = false
      return
    }
    try {
      say('Reading the price from the server…')
      var a = await offer()
      say('Opening your wallet: check that it asks ' + (Number(wantAtomic) / 1e6) + ' USDC to ' + payTo.slice(0, 6) + '…' + payTo.slice(-4) + '.')
      var accounts = await w.request({ method: 'eth_requestAccounts' })
      var from = String(accounts && accounts[0] || '').toLowerCase()
      if (!ADDRESS.test(from)) throw new Error('the wallet gave no account')
      await onChain(w, wantChain)
      var t = Math.floor(Date.now() / 1000)
      var nonce = new Uint8Array(32); crypto.getRandomValues(nonce)
      var claim = new Uint8Array(32); crypto.getRandomValues(claim)
      var auth = { from: from, to: payTo, value: wantAtomic, validAfter: String(t - 5), validBefore: String(t + 240), nonce: hex(nonce) }
      var typed = {
        types: {
          EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
          TransferWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }],
        },
        primaryType: 'TransferWithAuthorization',
        domain: { name: a.extra.name, version: a.extra.version, chainId: wantChain, verifyingContract: a.asset },
        message: auth,
      }
      var signature = await w.request({ method: 'eth_signTypedData_v4', params: [from, JSON.stringify(typed)] })
      if (!/^0x[0-9a-fA-F]{130}$/.test(String(signature))) throw new Error('the wallet did not return a signature')
      var header = b64({ x402Version: 2, accepted: { scheme: a.scheme, network: a.network, amount: String(a.amount), asset: a.asset, payTo: a.payTo, maxTimeoutSeconds: a.maxTimeoutSeconds, extra: a.extra }, payload: { signature: signature, authorization: auth } })
      p = { route: route, header: header, claim: hex(claim).slice(2) }
      keep(p)
    } catch (e) {
      var m = e && (e.code === 4001 ? 'You declined in the wallet; nothing was paid.' : e.message) || 'something went wrong; nothing was signed'
      say(m, true)
      go.disabled = false
      return
    }
    say('Signed. Settling the payment on chain…')
    await settle(p)
  })

  function utf8Hex (text) { return hex(new TextEncoder().encode(text)) }

  // A session for the key shown here (owner, 19.12: one consumer per key): the server's challenge, signed by this same
  // wallet with personal_sign (it moves no funds), and the session token shown. The key and the token stay in the page.
  // Renewed by itself while this tab is open: RENEW_BEFORE_MS before the hour is out, the same wallet is asked to sign
  // the next challenge. A wallet always shows a personal_sign request, so the renewal opens the wallet's window; it
  // cannot be signed silently. Declined or closed, the session simply ends at its hour.
  var RENEW_BEFORE_MS = 5 * 60e3
  var renewTimer = null
  // This tab's own name in the signed challenge: its renewals are the same consumer even if its address changes. Random,
  // kept only in this page, never stored.
  var clientId = null
  function clientOf () {
    if (!clientId) { var b = new Uint8Array(16); crypto.getRandomValues(b); clientId = hex(b).slice(2) }
    return clientId
  }
  function scheduleRenew (expiresAt) {
    if (renewTimer) clearTimeout(renewTimer)
    var ms = Date.parse(expiresAt) - Date.now() - RENEW_BEFORE_MS
    if (!(ms > 0)) return
    renewTimer = setTimeout(function () { return startSession(true) }, ms)
  }
  async function startSession (auto) {
      var k = keyEl.textContent
      var w = wallet()
      if (!KEY.test(k) || !w) { say('A session needs the key shown here and the wallet that paid for it, in this browser.', true); return }
      sessionBtn.disabled = true
      try {
        var at = route + '/session'
        var r = await fetch(at, { method: 'POST', cache: 'no-store', credentials: 'omit', headers: { 'x-pos-key': k, 'content-type': 'application/json' }, body: JSON.stringify({ client: clientOf() }) })
        var c = await r.json()
        if (!r.ok || !c || typeof c.message !== 'string' || !/^[0-9a-f]{60}$/.test(String(c.nonce))) throw new Error((c && c.error) || 'the server gave no message to sign')
        var accounts = await w.request({ method: 'eth_requestAccounts' })
        var from = String(accounts && accounts[0] || '').toLowerCase()
        if (!ADDRESS.test(from)) throw new Error('the wallet gave no account')
        say('Opening your wallet: sign the message to start a session. It moves no funds.')
        var signature = await w.request({ method: 'personal_sign', params: [utf8Hex(c.message), from] })
        var s = await fetch(at, { method: 'POST', cache: 'no-store', credentials: 'omit', headers: { 'x-pos-key': k, 'content-type': 'application/json' }, body: JSON.stringify({ nonce: c.nonce, signature: String(signature), client: clientOf() }) })
        var j = await s.json()
        if (!s.ok || !j || !SESSION.test(String(j.session))) throw new Error((j && j.error) || 'no session was started')
        sessionEl.textContent = j.session
        sessionOut.hidden = false
        say((auto ? 'Session renewed until ' : 'Session started until ') + j.expires_at + (auto ? '; copy the new token, the old one has ended.' : j.replaced ? '. It ended the session that was open for this key.' : '.') + ' It renews by itself while this tab is open; your wallet asks you to sign each time.')
        scheduleRenew(j.expires_at)
      } catch (e) {
        say(e && e.code === 4001 ? 'You declined in the wallet; no session was started.' : (e && e.message) || 'no session was started', true)
      }
      sessionBtn.disabled = false
  }
  if (sessionBtn && sessionOut && sessionEl) {
    sessionBtn.addEventListener('click', function () { return startSession(false) })
  }
  if (copySessionBtn && sessionEl) {
    copySessionBtn.addEventListener('click', function () {
      var t = sessionEl.textContent
      if (!SESSION.test(t) || !navigator.clipboard) return
      navigator.clipboard.writeText(t).then(function () { copySessionBtn.textContent = 'Copied'; setTimeout(function () { copySessionBtn.textContent = 'Copy session' }, 1600) }, function () {})
    })
  }

  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var k = keyEl.textContent
      if (!KEY.test(k) || !navigator.clipboard) return
      navigator.clipboard.writeText(k).then(function () { copyBtn.textContent = 'Copied'; setTimeout(function () { copyBtn.textContent = 'Copy key' }, 1600) }, function () {})
    })
  }

  // A payment signed in this tab before a reload: picked up at once, with no wallet needed.
  if (asked()) unfold()
  if (typeof window.addEventListener === 'function') window.addEventListener('hashchange', function () { if (asked()) unfold() })
  var resumed = kept()
  if (resumed) {
    go.disabled = true
    say('Picking up the payment you signed in this tab…')
    settle(resumed)
  } else if (!wallet()) {
    say('No wallet found in this browser yet. Open this page in a browser with a wallet (MetaMask, Rabby, Coinbase Wallet), or buy the key over x402 at /api/key30.', false, true)
  }

  var phone = document.querySelector('[data-key-qr]')
  if (phone && typeof drawKeyQr === 'function') {
    // The QR opens the order card so the wallet can complete the purchase here.
    var page = null
    try { page = new URL(phone.getAttribute('data-key-qr')) } catch (_) {}
    if (page && page.protocol === 'https:' && page.pathname.endsWith('/impostors') && page.hash === '#key30' &&
      !page.username && !page.password && !page.search && !/ethereum:/i.test(page.href) && !page.href.toLowerCase().includes(payTo) &&
      drawKeyQr(phone.querySelector('canvas'), page.href)) {
      phone.hidden = false
    }
  }
})()
