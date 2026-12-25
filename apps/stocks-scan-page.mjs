// apps/stocks-scan-page.mjs: /scan, the wallet scan for people (owner, 17.12: "a scan that checks whether there are
// fakes in the wallet"). A visitor pastes a wallet address; scan.js sends it to POST /api/scan
// (apps/stocks-wallet-scan.mjs) and draws the answer as it streams in: the contracts read, each holding found, each
// compared with the issuer's list, then the verdict. Pure: it returns HTML.
//
// ⚠ THE ADDRESS NEVER ENTERS A URL. The form has no action and no method; the script sends a JSON body and keeps the
//   page's address as it is, so the wallet is not in the history, a referrer, a shared link or the visit counter.
// ⚠ NEVER "CHECKER" (owner rule), and no advice: the page says what is on which list, never what to do with a token.

import { siteBar, siteFoot } from './stocks-nav.mjs'

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/**
 * @param {object} p
 * @param {object} p.assets  { css, docsCss, scanCss, scanJs, beacon }
 */
export function scanPage ({ assets } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Scan a wallet: are its stock tokens the real ones? · Proof of Stock</title>
  <meta name="description" content="Paste a wallet address on Base or Robinhood Chain and see whether the tokenized stocks it holds are the issuers' own tokens or look-alikes. Read-only, nothing to connect or sign, the full address kept nowhere.">
  <meta name="theme-color" content="#050608">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <link rel="stylesheet" href="${esc(assets.css)}">
  <link rel="stylesheet" href="${esc(assets.docsCss)}">
  <link rel="stylesheet" href="${esc(assets.scanCss)}">
  <script src="${esc(assets.scanJs)}" defer></script>
  ${assets.beacon ? `<script src="${esc(assets.beacon)}" defer></script>` : ''}
</head>
<body class="dx sc-body">
  ${siteBar({ current: 'scan' })}
  <main class="sc-main" id="sc">
    <header class="sc-head">
      <p class="sc-kick"><span class="sc-kick-mark" aria-hidden="true"></span>Wallet scan</p>
      <h1 class="sc-title">Are the stock tokens in your wallet the real ones?</h1>
      <p class="sc-lede">Paste a wallet address. We read on the chain which tokenized stocks it holds, and check each one against the issuer's own list and our list of look-alikes.</p>
    </header>
    <form class="sc-form" id="sc-form" autocomplete="off" novalidate>
      <label class="sc-label" for="sc-wallet">Wallet address</label>
      <div class="sc-field">
        <input id="sc-wallet" class="sc-input" type="text" inputmode="text" spellcheck="false" autocapitalize="off" autocorrect="off" placeholder="Paste a wallet address (0x…)" maxlength="80" aria-describedby="sc-err sc-hint">
        <button class="sc-go" id="sc-go" type="submit"><span class="sc-go-ring" aria-hidden="true"></span><span class="sc-go-text">Scan</span></button>
      </div>
      <fieldset class="sc-chains">
        <legend class="sc-legend">Chain</legend>
        <label class="sc-chain"><input type="radio" name="chain" value="both" checked><span>Both chains</span></label>
        <label class="sc-chain"><input type="radio" name="chain" value="base"><span>Base</span></label>
        <label class="sc-chain"><input type="radio" name="chain" value="robinhood"><span>Robinhood Chain</span></label>
      </fieldset>
      <p class="sc-err" id="sc-err" role="alert" hidden></p>
      <p class="sc-hint" id="sc-hint"><span class="sc-lock" aria-hidden="true"></span>Only the address, read-only: nothing to connect, nothing to sign. Full address not stored, not logged, not shown.</p>
    </form>
    <section class="sc-stage" id="sc-stage" hidden aria-labelledby="sc-phase">
      <div class="sc-status">
        <p class="sc-phase" id="sc-phase" aria-live="polite"></p>
        <p class="sc-count" id="sc-count" aria-hidden="true"></p>
      </div>
      <div class="sc-scope" id="sc-scope" aria-hidden="true"></div>
      <div class="sc-verdict" id="sc-verdict" hidden tabindex="-1"></div>
      <ol class="sc-rows" id="sc-rows" aria-label="Stock tokens in this wallet"></ol>
      <p class="sc-foot" id="sc-foot"></p>
      <p class="sc-again" id="sc-again" hidden><button class="sc-again-btn" type="button" id="sc-again-btn">Scan another wallet</button></p>
    </section>
    <noscript><p class="sc-noscript">The scan runs in the page and needs JavaScript. A program can send the same request: <code>POST /api/scan</code> with <code>{"wallet":"0x…","chain":"base"}</code>.</p></noscript>
    <section class="sc-how" aria-label="How the scan works">
      <div class="sc-how-i"><h2>What is read</h2><p>Your wallet's balance of every token we know on the chain: each issuer's own stock tokens, and every look-alike on our published list. One read of the chain, at one block.</p></div>
      <div class="sc-how-i"><h2>What it means</h2><p><b class="ok">Original</b>: the exact contract is on the issuer's own list. <b class="bad">Look-alike</b>: it copies a listed stock's symbol or name and is not the issuer's. A token we have never seen is not read, and is never called clean.</p></div>
      <div class="sc-how-i"><h2>Your address</h2><p>Sent once, in the body of one request, to read the balances; the full address is then dropped. It is not in the page's address or our logs. Only the chain's node sees it, as it sees any wallet's read.</p></div>
    </section>
  </main>
  ${siteFoot({ here: 'scan' })}
</body>
</html>`
}
