// apps/landing-flow.test.mjs: the landing's "How it works" picture (owner, 08.12). Sample requests go from who asks,
// along a rail through our four checks, to one of three answers. The drawing is static markup and whole on its own;
// apps/stocks-web/flow.js only adds moving dots. This holds: nothing is fetched and no figure from a run is shown; every
// sample reason is a real one of check-before-buy.mjs, at the check that can give it; the script moves transform and
// opacity only, never with prefers-reduced-motion, a hidden tab or the picture off screen, and every dot removes itself;
// a phone gets the upright drawing; the colours are the theme's; the cards promise nothing the service does not do.
//
// Run: node apps/landing-flow.test.mjs
import fs from 'node:fs'
import vm from 'node:vm'
import { DECISIONS, RULE_NAMES, FAIL_REASONS, UNKNOWN_REASONS } from '../evm/core/stocks/check-before-buy.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), css = read('./stocks-web/style.css'), js = read('./stocks-web/flow.js'), server = read('./stocks-web.mjs'), worker = read('./stocks-web/sw.js'), rules = read('../evm/core/stocks/check-before-buy.mjs')
const block = (html.match(/ {2}<section class="flow sec" id="how"[\s\S]*?\n {2}<\/section>\n/) || [''])[0]
const drawings = [...block.matchAll(/<svg class="flow-art flow-(flw|fln)"[\s\S]*?<\/svg>/g)].map((m) => m[0])
const text = (s) => s.replace(/<desc[\s\S]*?<\/desc>|<title[\s\S]*?<\/title>|<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, '\'').replace(/\s+/g, ' ')
const plan = ((block.match(/data-flow="([^"]*)"/) || [])[1] || '').split(' ').map((s) => s.split(':'))

// The checks as drawn, in order, and the rules of check-before-buy.mjs each one stands for.
const STATIONS = [
  ['Issuer registry', ['issuer_listed']],
  ['Price vs the issuer\'s price', ['max_premium', 'max_reference_age']],
  ['Liquidity and sell-back', ['min_liquidity', 'simulated_buy']],
  ['Look-alikes and pauses', ['not_lookalike', 'trading_not_halted', 'transfers_allow_buyer']],
]

console.log('the section on the page')
check('there is one, right under the hero and right before the terminal and its ticker', block && html.split('<section class="flow sec"').length === 2 && html.slice(0, html.indexOf(block)).endsWith('\n  </header>\n\n') && /^\n(?: {2}<div class="sec sec-head">\n {4}<p class="sec-eye" aria-hidden="true">[^<\n]+<\/p>\n {4}<h3>[^<\n]+<\/h3>\n {4}<p class="sec-lead">[^<\n]+<\/p>\n {2}<\/div>\n\n)?(?: {2}<!--[\s\S]*?-->\n)? {2}<div class="tape" [^\n]*\n[^\n]*\n {2}<\/div>\n\n(?: {2}<!--[\s\S]*?-->\n)? {2}<main class="term idle" id="terminal"/.test(html.slice(html.indexOf(block) + block.length)))
check('it needs nothing the CSP forbids: no script, no inline style, no handler', !/<script|<style|\sstyle=|\son[a-z]+=/.test(block))
check('it fetches nothing: no address of another site, no image, no font', !/https?:|\/\/|<image|<img|url\(|@import|xlink|<use/i.test(block))
check('its one link stays on this site, and the page it names exists', [...block.matchAll(/href="([^"]*)"/g)].length === 1 && [...block.matchAll(/href="([^"]*)"/g)].every((m) => /^docs\/[a-z0-9/-]+\.md$/.test(m[1]) && fs.existsSync(new URL('../' + m[1], import.meta.url))))
check('every class it uses is styled', [...new Set([...block.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)))].filter((c) => /^fl/.test(c)).every((c) => css.includes('.' + c)))
check('no id of its own is used twice on the page', [...block.matchAll(/\sid="([^"]+)"/g)].every((m) => html.split(` id="${m[1]}"`).length === 2))
check('it stays small: under 14 KB of markup and 12 KB of script', Buffer.byteLength(block) < 14000 && Buffer.byteLength(js) < 12000, `${Buffer.byteLength(block)} ${Buffer.byteLength(js)}`)

console.log('what it says')
check('it is labelled a sample, not live data, on the page and in each drawing\'s description', /<p class="flow-tag">Sample flow · not live data<\/p>/.test(block) && drawings.length === 2 && drawings.every((d) => /<desc id="fl[wn]-d">A sample, not live data\./.test(d)))
check('no figure in it at all: nothing that could be read as a measurement', !/\d/.test(text(block)), (text(block).match(/\S*\d\S*/) || [''])[0])
check('each drawing names the three who ask and our four checks, in order', drawings.every((d) => ['AI agent', 'Trading bot', 'Wallet app'].every((s) => text(d).includes(s)) && [...d.matchAll(/class="fl-check"[^>]*>([^<]+)</g)].map((m) => m[1].replace(/&#39;/g, '\'')).join('|') === STATIONS.map((s) => s[0]).join('|')))
check('every check drawn stands for rules the service enforces', STATIONS.every((s) => s[1].every((r) => RULE_NAMES.includes(r))))
check('the answers are the service\'s own three, in its order, each in its colour', drawings.every((d) => [...d.matchAll(/<g class="fl-node fl-out fl-(ok|bad|warn)" id="fl[wn]-v\d">(?:(?!<\/g>)[\s\S])*?class="fl-verdict"[^>]*>([^<]+)</g)].map((m) => m[1] + ':' + m[2]).join() === DECISIONS.map((v, i) => ['ok', 'bad', 'warn'][i] + ':' + v).join()))
check('allow is never called safe, and nothing is called advice or guaranteed', !/\bsafe\b|guarantee|recommend|should buy/i.test(text(block)))
check('the Buy card says who buys and signs: the reader, in their own wallet, and nothing here buys or signs', block.includes('<h4>You buy, in your own wallet</h4>') && /You pick the amount and sign in your own wallet; nothing here buys or signs for you\./.test(block))
check('the Guard card says a rule that could not be checked is never an allow', block.includes('A rule that could not be checked is never an allow.'))

console.log('the sample stream is made of real answers')
check('there is a stream, and every sample names who asks and one of the three answers', plan.length >= 6 && plan.every((p) => /^[012]$/.test(p[0]) && DECISIONS.includes(p[1])), JSON.stringify(plan))
check('every asker and every answer appears in it', [0, 1, 2].every((i) => plan.some((p) => +p[0] === i)) && DECISIONS.every((v) => plan.some((p) => p[1] === v)))
check('an allow carries no reason: every rule held', plan.filter((p) => p[1] === 'allow').every((p) => p.length === 2))
{
  // a deny is one rule that failed, an unknown one rule that could not be checked: the reason must be one that rule
  // really gives, in check-before-buy.mjs, with that outcome, at the check drawn for that rule
  const real = (p) => {
    const [, verdict, at, why] = p
    const station = STATIONS[+at]
    if (!station || !(verdict === 'deny' ? FAIL_REASONS : UNKNOWN_REASONS).includes(why)) return false
    return station[1].some((rule) => new RegExp(`r\\('${rule}', ${verdict === 'deny' ? 'false' : 'null'}, \\{[^\\n]*reason: '${why}'`).test(rules))
  }
  const bad = plan.filter((p) => p[1] !== 'allow' && !(p.length === 4 && real(p)))
  check('every sample reason is one that check really gives for that answer', plan.some((p) => p[1] === 'deny') && plan.some((p) => p[1] === 'unknown') && bad.length === 0, bad.map((p) => p.join(':')).join(' '))
}

console.log('a picture, for everyone')
check('each drawing is one image with a title and a description it points at', drawings.every((d) => { const p = /flow-(fl[wn])/.exec(d)[1]; return d.includes(`id="${p}" `) && d.includes(`role="img" aria-labelledby="${p}-t ${p}-d"`) && d.includes(`<title id="${p}-t">`) && d.includes(`<desc id="${p}-d">`) }))
check('the section is named by its heading', /<section class="flow sec" id="how" aria-labelledby="flow-title">/.test(block) && block.includes('<h3 id="flow-title">How it works</h3>'))
check('the drawing is whole without the script: nothing in it moves by itself, and what the script lights starts unseen', drawings.every((d) => !/<animate|<set /.test(d) && [...d.matchAll(/<(?:rect class="fl-(?:ping|glow)"|text class="fl-why") [^>]*>/g)].length === 9 && [...d.matchAll(/<(?:rect class="fl-(?:ping|glow)"|text class="fl-why") [^>]*>/g)].every((m) => m[0].includes('opacity="0"'))))
check('a phone gets the upright drawing instead of the wide one', /\.flow-fln \{ display: none;/.test(css) && /@media \(max-width: 700px\) \{[^\n]*\.flow-flw \{ display: none; \} \.flow-fln \{ display: block; \}/.test(css) && /@media \(max-width: 860px\) \{ \.flow-cards \{ grid-template-columns: 1fr; \} \}/.test(css))
{
  const own = css.split('\n').filter((l) => /^\.fl|^@media[^{]*\{ \.fl/.test(l)).join('\n')
  check('light and dark: its colours are the theme\'s, never a colour of its own', own.length > 1000 && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(own) && !/\s(?:fill|stroke|color)="/.test(block) && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(js))
  check('the stylesheet animates nothing in it, and eases opacity only', !/@keyframes fl-/.test(css) && !/animation/.test(own) && [...own.matchAll(/transition: ([^;]+);/g)].every((m) => m[1] === 'none' || /^opacity /.test(m[1])))
  check('with prefers-reduced-motion whatever the script drew is hidden', /@media \(prefers-reduced-motion: reduce\) \{ \.fl-live \{ display: none; \} \.fl-a, \.fl-b \{ transition: none; \} \}/.test(css))
}

console.log('the script')
check('served as its own file, versioned in the page, kept by the worker, never inline', /'\/flow\.js': \['flow\.js'/.test(server) && server.includes("replace('src=\"flow.js\"'") && html.includes('<script src="flow.js" defer></script>') && worker.includes('|flow\\.js|'))
check('it asks nothing of anyone: no request, no storage, no markup from text', !/fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\(|localStorage|sessionStorage|cookie|innerHTML|outerHTML|insertAdjacent|eval\(|new Function|https?:/.test(js.replace(/^\s*\/\/.*$/gm, '').replace("'http://www.w3.org/2000/svg'", '')))

/** Runs flow.js in a fake page with a clock of its own; returns what it did. */
function page ({ reduce = false, hidden = false, flow = (block.match(/data-flow="([^"]*)"/) || [])[1] } = {}) {
  const frames = [], timers = [], listeners = {}
  let clock = 0, io = null
  const make = (tag) => {
    const kids = new Map(), e = {
      tag, attrs: {}, children: [], parentNode: null, handlers: {}, textContent: '',
      setAttribute (k, v) { this.attrs[k] = String(v) }, getAttribute (k) { return k in this.attrs ? this.attrs[k] : '10' },
      appendChild (c) { c.parentNode = this; this.children.push(c); return c },
      removeChild (c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null },
      querySelector (s) { if (!kids.has(s)) kids.set(s, make(s)); return kids.get(s) },
      addEventListener (k, f) { this.handlers[k] = f },
      animate (kf, opt) { frames.push({ on: tag, kf, opt }); return {} },
      getTotalLength: () => 100, getPointAtLength: (l) => ({ x: l, y: 0 }), getBoundingClientRect: () => ({ width: 300 }),
    }
    return e
  }
  const svg = make('svg'); svg.id = 'flw'
  const fig = make('figure'); fig.attrs['data-flow'] = flow
  const cls = new Set(); fig.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c) }
  fig.querySelectorAll = () => [svg]
  const doc = { hidden, querySelector: (s) => (s === '.flow-fig' ? fig : null), createElementNS: (_, t) => make(t), addEventListener: (k, f) => { listeners[k] = f } }
  const media = { matches: reduce, addEventListener () {} }
  const win = { matchMedia: () => media, IntersectionObserver: function (f) { io = f; this.observe = () => {} } }
  const ctx = { document: doc, window: win, matchMedia: win.matchMedia, IntersectionObserver: win.IntersectionObserver, Math, Date: { now: () => clock },
    setTimeout: (f, ms) => { timers.push({ f, at: clock + (ms || 0) }); return timers.length }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].f = null } }
  vm.runInNewContext(js, ctx)
  const live = svg.querySelector('#flw-live')
  return {
    frames, live, svg, doc, lit: () => cls.has('fl-on'),
    see (v) { if (io) io([{ isIntersecting: v }]) },
    hide (v) { doc.hidden = v; if (listeners.visibilitychange) listeners.visibilitychange() },
    run (ms) { const end = clock + ms; for (;;) { const due = timers.filter((t) => t.f && t.at <= end).sort((a, b) => a.at - b.at)[0]; if (!due) break; clock = due.at; const f = due.f; due.f = null; f() } clock = end },
    pending: () => timers.filter((t) => t.f).length,
  }
}
{
  const p = page(); p.see(true); p.run(30000)
  check('on screen, it sends dots through the picture', p.lit() && p.frames.length > 100 && p.live.children.length > 0, String(p.frames.length))
  const keys = [...new Set(p.frames.flatMap((f) => f.kf.flatMap((k) => Object.keys(k))))].sort()
  check('only transform and opacity ever move', keys.join() === 'offset,opacity,transform', keys.join())
  check('never more than a few dots at once', p.live.children.length <= 2 * 6, String(p.live.children.length))
  const before = p.frames.length
  p.svg.querySelector('#flw-v1').handlers.click({ type: 'click' })
  check('a tap on an answer sends one more sample to it and lights its wire', p.frames.length > before && p.frames.some((f) => f.on === '#flw-o1'))
  p.see(false); p.run(8000); const then = p.frames.length; p.run(30000)
  check('nothing moves while the picture is off screen', !p.lit() && p.frames.length === then)
  check('every dot removes itself', p.live.children.length === 0 && p.pending() === 0, `${p.live.children.length} ${p.pending()}`)
  p.svg.querySelector('#flw-v0').handlers.click({ type: 'click' })
  check('and a tap then sends nothing', p.frames.length === then)
}
{
  const r = page({ reduce: true }); r.see(true); r.run(30000)
  check('nothing moves with prefers-reduced-motion', !r.lit() && r.frames.length === 0 && r.live.children.length === 0 && r.pending() === 0)
  const h = page({ hidden: true }); h.see(true); h.run(30000)
  check('nothing moves while the tab is hidden', !h.lit() && h.frames.length === 0)
  h.hide(false); h.run(5000)
  check('and it starts when the tab is shown', h.lit() && h.frames.length > 0)
  const e = page({ flow: '7:allow 0:maybe 1:deny:9:x 2:deny:0:<b>' }); e.see(true); e.run(30000)
  check('a sample it cannot read is dropped, never drawn', e.frames.length === 0 && e.live.children.length === 0)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
