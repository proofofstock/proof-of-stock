// apps/stocks-web/now.js: sorting for the tables on /now (apps/stocks-now-page.mjs), and each reading's age said again
// against this device's clock, since the page may have been built a minute before it is read (outside review, 07.12).
// It reorders the rows the server sent, by the numbers each row carries in its data- attributes, and asks nothing of
// the network. A second press on the same column turns the order around. Without this script the tables stay in the
// server's order (current issuer prices by the gap, then the old ones), with the ages as they were when the page was built.
// A "Copy address" button (Robinhood Chain, where no exchange documents a link) copies the issuer's address the server
// wrote into it, and only an address: anything else in the attribute is not copied.
;(function () {
  var NUMERIC = { gap: true, depth: true, time: true }
  function ago (s) {
    return s < 90 ? Math.round(s) + ' s ago' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'
  }
  document.querySelectorAll('.nw-time[data-at]').forEach(function (td) {
    var at = Number(td.getAttribute('data-at'))
    if (at > 0 && Date.now() >= at) td.textContent = ago((Date.now() - at) / 1000)
  })
  var ADDRESS = /^0x[0-9a-f]{40}$/
  document.querySelectorAll('button.nw-copy[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var a = String(b.getAttribute('data-copy') || '').toLowerCase()
      if (!ADDRESS.test(a) || !navigator.clipboard) return
      navigator.clipboard.writeText(a).then(function () {
        b.textContent = 'Copied'
        setTimeout(function () { b.textContent = 'Copy address' }, 1600)
      }, function () {})
    })
  })
  document.querySelectorAll('table[data-sortable]').forEach(function (table) {
    var body = table.tBodies[0]
    if (!body) return
    table.querySelectorAll('button[data-sort]').forEach(function (btn) {
      var th = btn.closest('th')
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-sort')
        var down = th.getAttribute('aria-sort') !== 'descending'
        if (key === 'ticker' && !th.hasAttribute('aria-sort')) down = false
        table.querySelectorAll('th[aria-sort]').forEach(function (h) { h.removeAttribute('aria-sort') })
        th.setAttribute('aria-sort', down ? 'descending' : 'ascending')
        // The default order's subheading and its note go with the first click: from here the rows are sorted as one list.
        table.querySelectorAll('.nw-older, .nw-order').forEach(function (x) { x.remove() })
        var rows = Array.prototype.slice.call(body.rows)
        rows.sort(function (a, b) {
          var x = a.getAttribute('data-' + key), y = b.getAttribute('data-' + key)
          var c = NUMERIC[key] ? Number(x) - Number(y) : String(x).localeCompare(String(y))
          return down ? -c : c
        })
        rows.forEach(function (r) { body.appendChild(r) })
      })
    })
  })
})()
