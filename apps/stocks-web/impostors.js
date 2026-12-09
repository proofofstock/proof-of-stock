// apps/stocks-web/impostors.js: the buttons of the Impostor Report (/impostors, apps/stocks-impostors-page.mjs). It asks
// nothing of the network. "Copy link" copies the page's own link the server wrote into the button (http or https only); "Copy" beside a
// contract copies that address, and only an address; "Share…" opens the device's own share sheet where there is one,
// and stays hidden where there is not. Without this script the page still reads, and the X and Telegram links work.
;(function () {
  var ADDRESS = /^0x[0-9a-f]{40}$/
  function flash (el, label, done) {
    var span = el.querySelector('span:last-child') || el
    var was = span.textContent
    el.classList.add('done'); span.textContent = done
    setTimeout(function () { el.classList.remove('done'); span.textContent = label || was }, 1600)
  }
  function ownLink (u) {
    // The server writes the canonical link (the site's own host, which may differ from the host this page came from).
    try { var x = new URL(u, location.href); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null } catch (_) { return null }
  }
  document.querySelectorAll('button[data-copy-link]').forEach(function (b) {
    b.addEventListener('click', function () {
      var u = ownLink(b.getAttribute('data-copy-link'))
      if (!u || !navigator.clipboard) return
      navigator.clipboard.writeText(u).then(function () { flash(b, 'Copy link', 'Copied') }, function () {})
    })
  })
  document.querySelectorAll('button[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var a = String(b.getAttribute('data-copy') || '').toLowerCase()
      if (!ADDRESS.test(a) || !navigator.clipboard) return
      navigator.clipboard.writeText(a).then(function () { flash(b, 'Copy', 'Copied') }, function () {})
    })
  })
  if (typeof navigator.share === 'function') {
    document.querySelectorAll('button[data-share-url]').forEach(function (b) {
      var u = ownLink(b.getAttribute('data-share-url'))
      if (!u) return
      b.hidden = false
      b.addEventListener('click', function () {
        navigator.share({ title: document.title, text: b.getAttribute('data-share-text') || '', url: u }).catch(function () {})
      })
    })
  }
})()
