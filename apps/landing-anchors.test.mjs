// apps/landing-anchors.test.mjs: a link to a section of the landing (/#mcp, /#faq, ...) lands with that section right
// under the site bar (owner, 30.11: "#mcp does not take you where it should"). Three causes, three locks:
//   - one scroller: body gets no overflow of its own (overflow-x: hidden made its overflow-y compute to auto);
//   - no animated jump on arrival: html is smooth only once the page has loaded (docs.js sets .smooth-jumps);
//   - the blocks above the section are drawn by script after the browser's own jump: app.js (landingAnchors) puts the
//     section back under the bar while the page is still changing, and handles a click on a link to a section itself.
// The script is run against a small fake window: a page of sections at known heights that grow after the jump.
//
// Run: node apps/landing-anchors.test.mjs
import fs from 'node:fs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const css = read('./stocks-web/style.css'), docsCss = read('./stocks-web/docs.css'), docsJs = read('./stocks-web/docs.js'), app = read('./stocks-web/app.js')

console.log('one scroller, no animated arrival')
{
  const body = [...css.matchAll(/(?:^|\n)body \{([^}]*)\}/g)].map((m) => m[1]).join(' ')
  check('body is styled in style.css', body.length > 0)
  check('body has no scroll box of its own: overflow-x is clip, nothing else touches overflow', /overflow-x: clip;/.test(body) && !/overflow(-y)?:|overflow-x: (hidden|auto|scroll)/.test(body.replace('overflow-x: clip;', '')), body)
  check('no other rule gives body or html an overflow', ![...css.matchAll(/(?:^|[\n}])\s*((?:html|body)(?:, (?:html|body))*) \{([^}]*)\}/g)].some((m) => /overflow/.test(m[2]) && !/^body$/.test(m[1])))
  check('html is never smooth from the start: only html.smooth-jumps, set after load', !/(^|[\n}{ ])html \{[^}]*scroll-behavior: smooth/.test(css) && /html\.smooth-jumps \{ scroll-behavior: smooth; \}/.test(css))
  check('docs.js sets .smooth-jumps once the page has loaded', /addEventListener\('load'[^\n]*classList\.add\('smooth-jumps'\)/.test(docsJs))
  check('a hand-set anchor in the docs (<a id="route-verify">) stops below the sticky bar like a heading', /\.prose a\[id\] \{ scroll-margin-top: 80px; \}/.test(docsCss))
  check('the landing runs the jumps script', /\n  landingAnchors\(window\)\n/.test(app))
}

// ---------- the script against a fake page ----------
const src = (app.match(/\n  function landingAnchors\(win, opts\) \{[\s\S]*?\n  \}\n/) || [''])[0]
const landingAnchors = src ? new Function(src + '\nreturn landingAnchors')() : null
check('landingAnchors is found in app.js', typeof landingAnchors === 'function')

// A page: the bar (60px, sticky or not) and sections at document heights; window scroll in scrollY.
function page({ hash = '', sticky = true, nav = 'navigate', sections }) {
  const listeners = {}, docListeners = {}, timers = [], calls = []
  let now = 0, timerId = 0, ro = null
  const els = {}
  const mk = (id, y, extra) => ({ id, y, hidden: false, parentElement: null, ...extra })
  for (const [id, y, extra] of sections) els[id] = mk(id, y, extra)
  const win = {
    scrollY: 0,
    location: { hash, href: 'https://site.test/' + hash, origin: 'https://site.test', pathname: '/', search: '', replace: (u) => calls.push('replace:' + u) },
    performance: { getEntriesByType: () => [{ type: nav }] },
    matchMedia: () => ({ matches: false }),
    getComputedStyle: (el) => ({ position: el === bar ? (sticky ? 'sticky' : 'static') : 'static' }),
    scrollTo (a, b) {
      if (typeof a === 'object') { calls.push('smooth:' + a.top); win.pendingSmooth = a.top } else { calls.push('jump:' + b); win.scrollY = b }
    },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f) },
    setTimeout: (f, ms) => { timers.push({ f, at: now + ms, id: ++timerId }); return timerId },
    setInterval: (f, ms) => { timers.push({ f, at: now + ms, every: ms, id: ++timerId }); return timerId },
    clearInterval: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1) },
    history: { pushState: (s, t, h) => { calls.push('push:' + h); win.location.hash = h; win.location.href = 'https://site.test/' + h } },
    ResizeObserver: class { constructor (f) { ro = f } observe () {} }
  }
  const rect = (el) => ({ top: el.y - win.scrollY, height: 60 })
  const bar = { getBoundingClientRect: () => ({ top: 0, height: 60 }) }
  for (const el of Object.values(els)) {
    el.getBoundingClientRect = () => rect(el)
    el.closest = (sel) => {
      for (let e = el; e; e = e.parentElement) {
        if (sel === '[hidden]' && e.hidden) return e
        if (sel === 'section[id]:not([hidden])' && e.section && !e.hidden) return e
      }
      return null
    }
  }
  const doc = {
    baseURI: 'https://site.test/',
    documentElement: { style: {} },
    body: {},
    querySelector: (s) => (s === '.site-bar' ? bar : null),
    getElementById: (id) => (Object.hasOwn(els, id) ? els[id] : null),
    addEventListener: (t, f) => { (docListeners[t] ||= []).push(f) }
  }
  win.document = doc
  const run = (ms) => { // advance the fake clock, firing timers in order
    const end = now + ms
    for (;;) {
      const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!t) break
      now = t.at
      if (t.every) t.at += t.every; else timers.splice(timers.indexOf(t), 1)
      t.f()
    }
    now = end
  }
  const realNow = Date.now
  const at = () => now
  return {
    win, els, calls,
    start: (opts) => { Date.now = () => 1e12 + at(); try { return landingAnchors(win, opts) } finally { Date.now = realNow } },
    run: (ms) => { Date.now = () => 1e12 + at(); try { run(ms) } finally { Date.now = realNow } },
    grow: (dy, from) => { for (const el of Object.values(els)) if (el.y >= from) el.y += dy; Date.now = () => 1e12 + at(); try { ro && ro() } finally { Date.now = realNow } },
    fire: (t) => { for (const f of listeners[t] || []) f({}) },
    click: (href) => {
      let prevented = false
      const a = { target: '', getAttribute: () => href }
      const e = { button: 0, target: { closest: () => a }, preventDefault: () => { prevented = true }, defaultPrevented: false }
      Date.now = () => 1e12 + at()
      try { for (const f of docListeners.click || []) f(e) } finally { Date.now = realNow }
      return prevented
    },
    top: (id) => els[id].y - win.scrollY
  }
}
const SECTIONS = () => [['terminal', 300], ['findings', 2400], ['mcp', 3200, { section: true }], ['pay', 4000, { section: true }], ['faq', 4700, { section: true }]]

if (landingAnchors) {
  console.log('a fresh link to a section')
  {
    const p = page({ hash: '#mcp', sections: SECTIONS() })
    p.start()
    check('lands with the section under the sticky bar: 60px bar + 12px gap', p.top('mcp') === 72, String(p.top('mcp')))
    check('...and tells the browser the same padding for its own jumps', p.win.document.documentElement.style.scrollPaddingTop === '72px')
    p.grow(1000, 500) // the tape, the board and the seal are drawn above it
    check('the blocks above grow by a screen: the section is put back under the bar', p.top('mcp') === 72, String(p.top('mcp')))
    p.run(500); p.grow(300, 500)
    check('...and again while the page is still being drawn', p.top('mcp') === 72, String(p.top('mcp')))
    p.fire('wheel'); p.grow(200, 500)
    check('once the reader scrolls, the page is theirs: no more corrections', p.top('mcp') === 272, String(p.top('mcp')))
  }
  {
    const p = page({ hash: '#mcp', sections: SECTIONS() })
    p.start({ settleMs: 3000 })
    p.run(4000); p.grow(500, 500)
    check('corrections stop after a few seconds', p.top('mcp') === 572, String(p.top('mcp')))
  }
  {
    const p = page({ hash: '#mcp', sticky: false, sections: SECTIONS() })
    p.start()
    check('on a phone the bar scrolls away: the section stops 12px from the top', p.top('mcp') === 12, String(p.top('mcp')))
  }
  {
    const p = page({ hash: '#mcp', nav: 'back_forward', sections: SECTIONS() })
    p.start()
    check('back to the page: the position history kept is left alone', p.win.scrollY === 0 && !p.calls.length, JSON.stringify(p.calls))
  }
  {
    const s = SECTIONS(); s.push(['seal', 1600, { hidden: true }])
    const p = page({ hash: '#seal', sections: s })
    p.start()
    check('a section still hidden (#seal before it is drawn) is not jumped to', p.win.scrollY === 0, String(p.win.scrollY))
    p.els.seal.hidden = false
    p.run(300) // no change of height reported: the timer finds it
    check('...and lands under the bar once it is shown', p.top('seal') === 72, String(p.top('seal')))
  }
  {
    const s = SECTIONS(); s.push(['how', 900, { getAttribute: (a) => (a === 'data-moved' ? 'docs/explanation/how-it-works.md' : null) }])
    const p = page({ hash: '#how', sections: s })
    p.start()
    check('#how, a stub naming the page its section moved to (16.12), opens that page instead', p.calls.join() === 'replace:https://site.test/docs/explanation/how-it-works.md' && p.win.scrollY === 0, JSON.stringify(p.calls))
  }
  {
    const p = page({ hash: '#pay', sections: SECTIONS().filter(([id]) => id !== 'pay') })
    p.start()
    check('#pay on a page with no pass line opens how to pay', p.calls.join() === 'replace:https://site.test/docs/how-to/pay-per-call.md', JSON.stringify(p.calls))
  }
  for (const h of ['#constructor', '#toString', '#__proto__', '#hasOwnProperty', '#valueOf']) {
    const p = page({ hash: h, sections: SECTIONS().filter(([id]) => id !== 'pay') })
    p.start()
    check(`${h}, a name every object inherits, is no moved section: nothing is opened`, !p.calls.some((c) => c.startsWith('replace:')), JSON.stringify(p.calls))
  }
  {
    const p = page({ hash: '#pay', sections: SECTIONS() })
    p.start()
    check('...but where the pass line is on the page, the link lands on it', !p.calls.some((c) => c.startsWith('replace:')) && p.top('pay') === 72, JSON.stringify(p.calls))
  }
  {
    const s = SECTIONS(); s.push(['agent-apps', 3300, { hidden: true }])
    const p = page({ hash: '#agent-apps', sections: s })
    p.els['agent-apps'].parentElement = p.els.mcp
    p.start()
    check('#agent-apps while hidden stands for its section, #mcp', p.top('mcp') === 72, String(p.top('mcp')))
  }

  console.log('a link on the page')
  {
    const p = page({ sections: SECTIONS() })
    p.start()
    const prevented = p.click('#faq')
    check('a click on #faq is handled from the first click: the address records it', prevented && p.calls.includes('push:#faq'), JSON.stringify(p.calls))
    check('...and the page animates toward the section', p.calls.includes('smooth:' + (4700 - 72)), JSON.stringify(p.calls))
    p.grow(800, 500) // drawn above it during the animation
    p.run(1000) // the animation is over (here it never moved: a stalled or interrupted one ends the same way)
    check('...ending with the section under the bar, wherever it has got to', p.top('faq') === 72, String(p.top('faq')))
    check('a link to a place that does not exist is left to the browser', !p.click('#nope') && !p.click('docs/#mcp'))
  }
  {
    const p = page({ sections: SECTIONS() })
    p.start()
    p.win.location.hash = '#pay'; p.fire('hashchange')
    check('an address changed by hand (#pay) lands under the bar too', p.top('pay') === 72, String(p.top('pay')))
  }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
