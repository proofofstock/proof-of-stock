// apps/landing-flow.test.mjs: the landing's "How it works" picture (owner, 08.12). Sample requests go from who asks,
// along a rail through our four checks, to one of three answers. The drawing is static markup and whole on its own;
// apps/stocks-web/flow.js only adds moving dots. This holds: nothing is fetched and no figure from a run is shown; every
// sample reason is a real one of check-before-buy.mjs, at the check that can give it; the script moves transform and
// opacity only, never with prefers-reduced-motion, a hidden tab or the picture off screen, and every dot removes itself;
// each sample is drawn where it belongs, on both drawings as marked up: from the asker it names, along the rail, to
// the answer it names, lighting each check on its own circle, its reason named at its answer (17.12, outside review);
// a phone gets the upright drawing; the colours are the theme's. Cut on 16.12 (home cuts) and brought back the same day
// (owner): the drawing only. The three cards that stood under it (Passport, Guard, Buy) did not come back; their words
// live on docs/explanation/how-it-works.md, held by apps/how-it-works-doc.test.mjs.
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
check('the drawing only: no cards under it, no link out of it (their words live on how it works, in docs)', !/<a |href=/.test(block) && !/flow-card/.test(block) && fs.existsSync(new URL('../docs/explanation/how-it-works.md', import.meta.url)))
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
check('a phone gets the upright drawing instead of the wide one', /\.flow-fln \{ display: none;/.test(css) && /@media \(max-width: 700px\) \{[^\n]*\.flow-flw \{ display: none; \} \.flow-fln \{ display: block; \}/.test(css))
{
  const own = css.split('\n').filter((l) => /^\.fl|^@media[^{]*\{ \.fl/.test(l)).join('\n')
  check('light and dark: its colours are the theme\'s, never a colour of its own', own.length > 1000 && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(own) && !/\s(?:fill|stroke|color)="/.test(block) && !/#[0-9a-f]{3,8}\b|rgba?\(/i.test(js))
  check('the stylesheet animates nothing in it, and eases opacity only', !/@keyframes fl-/.test(css) && !/animation/.test(own) && [...own.matchAll(/transition: ([^;]+);/g)].every((m) => m[1] === 'none' || /^opacity /.test(m[1])))
  check('with prefers-reduced-motion whatever the script drew is hidden', /@media \(prefers-reduced-motion: reduce\) \{ \.fl-live \{ display: none; \} \.fl-a, \.fl-b \{ transition: none; \} \}/.test(css))
}

console.log('the script')
check('served as its own file, versioned in the page, kept by the worker, never inline', /'\/flow\.js': \['flow\.js'/.test(server) && server.includes("replace('src=\"flow.js\"'") && html.includes('<script src="flow.js" defer></script>') && worker.includes('|flow\\.js|'))
check('it asks nothing of anyone: no request, no storage, no markup from text', !/fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\(|localStorage|sessionStorage|cookie|innerHTML|outerHTML|insertAdjacent|eval\(|new Function|https?:/.test(js.replace(/^\s*\/\/.*$/gm, '').replace("'http://www.w3.org/2000/svg'", '')))

/** The element `sel` ('#id', '.class' or a tag name) first met in `within`, as drawn: its attributes and what it holds. */
function drawn (within, sel) {
  const re = sel[0] === '#' ? new RegExp(`<(\\w+) [^>]*?id="${sel.slice(1)}"`) : sel[0] === '.' ? new RegExp(`<(\\w+) [^>]*?class="(?:[^"]* )?${sel.slice(1)}(?: [^"]*)?"`) : new RegExp(`<(${sel})[ >]`)
  const m = re.exec(within)
  if (!m) return null
  const open = within.slice(m.index, within.indexOf('>', m.index) + 1)
  const attrs = Object.fromEntries([...open.matchAll(/ ([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]))
  return { attrs, inner: open.endsWith('/>') ? '' : within.slice(m.index + open.length, within.indexOf(`</${m[1]}>`, m.index)) }
}
/** A path of the drawing (absolute M, C, H and V, all it uses) as its length and its point at a length along it. */
function geometry (d) {
  const segs = []
  let x = 0, y = 0
  for (const [, op, args] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = (args.match(/-?\d*\.?\d+/g) || []).map(Number), x0 = x, y0 = y
    if (op === 'M') { [x, y] = n; continue }
    if (op === 'H') x = n[0]
    else if (op === 'V') y = n[0]
    else if (op === 'C') { const [ax, ay, bx, by] = n; [x, y] = n.slice(4); const x1 = x, y1 = y; segs.push((t) => ({ x: (1 - t) ** 3 * x0 + 3 * (1 - t) ** 2 * t * ax + 3 * (1 - t) * t * t * bx + t ** 3 * x1, y: (1 - t) ** 3 * y0 + 3 * (1 - t) ** 2 * t * ay + 3 * (1 - t) * t * t * by + t ** 3 * y1 })); continue }
    else throw new Error('a path the test cannot follow: ' + d)
    const x1 = x, y1 = y
    segs.push((t) => ({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t }))
  }
  const pts = segs.flatMap((g, i) => Array.from({ length: i ? 200 : 201 }, (_, k) => g((k + (i ? 1 : 0)) / 200)))
  const run = pts.map((p, i) => (i ? Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0)).map(((s) => (v) => (s += v))(0))
  const length = run[run.length - 1]
  return { length, at (l) { const i = Math.max(1, run.findIndex((r) => r >= l)); const a = pts[i - 1], b = pts[i], u = run[i] > run[i - 1] ? (Math.min(l, length) - run[i - 1]) / (run[i] - run[i - 1]) : 0; return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u } } }
}

/** Runs flow.js in a fake page with a clock of its own, on one of the two drawings as marked up; returns what it did. */
function page ({ reduce = false, hidden = false, flow = (block.match(/data-flow="([^"]*)"/) || [])[1], id = 'flw' } = {}) {
  const frames = [], timers = [], listeners = {}, said = []
  let clock = 0, io = null
  const make = (tag, mark = null) => {
    const kids = new Map(), path = mark && mark.attrs.d ? geometry(mark.attrs.d) : null
    let words = ''
    const e = {
      tag, attrs: { ...(mark ? mark.attrs : {}) }, children: [], ever: [], anims: [], parentNode: null, owner: null, handlers: {},
      get textContent () { return words }, set textContent (v) { words = v; said.push({ el: e, v }) },
      setAttribute (k, v) { this.attrs[k] = String(v) }, getAttribute (k) { return k in this.attrs ? this.attrs[k] : '10' },
      appendChild (c) { c.parentNode = this; this.children.push(c); this.ever.push(c); return c },
      removeChild (c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null },
      querySelector (s) { if (!kids.has(s)) { const k = make(s, mark && drawn(mark.inner, s)); k.owner = this; kids.set(s, k) } return kids.get(s) },
      addEventListener (k, f) { this.handlers[k] = f },
      animate (kf, opt) { frames.push({ on: tag, el: this, kf, opt }); this.anims.push(kf); return {} },
      getTotalLength: () => (path ? path.length : 100), getPointAtLength: (l) => (path ? path.at(l) : { x: l, y: 0 }), getBoundingClientRect: () => ({ width: 300 }),
    }
    return e
  }
  const svg = make('svg', drawn(block, '#' + id)); svg.id = id
  const fig = make('figure'); fig.attrs['data-flow'] = flow
  const cls = new Set(); fig.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c) }
  fig.querySelectorAll = () => [svg]
  const doc = { hidden, querySelector: (s) => (s === '.flow-fig' ? fig : null), createElementNS: (_, t) => make(t), addEventListener: (k, f) => { listeners[k] = f } }
  const media = { matches: reduce, addEventListener () {} }
  const win = { matchMedia: () => media, IntersectionObserver: function (f) { io = f; this.observe = () => {} } }
  const ctx = { document: doc, window: win, matchMedia: win.matchMedia, IntersectionObserver: win.IntersectionObserver, Math, Date: { now: () => clock },
    setTimeout: (f, ms) => { timers.push({ f, at: clock + (ms || 0) }); return timers.length }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].f = null } }
  vm.runInNewContext(js, ctx)
  const live = svg.querySelector(`#${id}-live`)
  return {
    frames, live, svg, doc, said, lit: () => cls.has('fl-on'),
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
console.log('where each sample is drawn, on the wide drawing and on the upright one')
for (const id of ['flw', 'fln']) {
  // the samples the script drew, read back from the picture alone: where each dot starts and ends, where each check lit
  // and in what colour, which wires showed a moment, which asker blinked, which answer pulsed and what reason it named
  const p = page({ id }); p.see(true); p.run(30000)
  const part = (n) => p.svg.querySelector(`#${id}-${n}`)
  const rect = (a) => ({ x: +a.x, y: +a.y, w: +a.width, h: +a.height })
  const inside = (pt, b) => pt.x >= b.x - 0.5 && pt.x <= b.x + b.w + 0.5 && pt.y >= b.y - 0.5 && pt.y <= b.y + b.h + 0.5
  const point = (f) => { const m = /^translate\((-?[\d.]+)px,(-?[\d.]+)px\)$/.exec(f.transform); return m ? { x: +m[1], y: +m[2] } : null }
  const near = (a, b) => a && b && Math.abs(a.x - b.x) < 0.2 && Math.abs(a.y - b.y) < 0.2
  const which = (pt, boxes) => { const hit = boxes.map((b, i) => (inside(pt, b) ? i : -1)).filter((i) => i >= 0); return hit.length === 1 ? hit[0] : -1 }
  const askers = [0, 1, 2].map((i) => rect(part('q' + i).querySelector('rect').attrs)), answers = [0, 1, 2].map((i) => rect(part('v' + i).querySelector('rect').attrs))
  const ours = rect(p.svg.querySelector('.fl-box').attrs), stops = [0, 1, 2, 3].map((j) => part('s' + j).querySelector('.fl-st').attrs)
  // a wire as points a quarter pixel apart, and whether a point lies on it
  const tracks = {}, track = (n) => (tracks[n] = tracks[n] || ((w) => Array.from({ length: Math.ceil(w.getTotalLength() * 4) + 1 }, (_, k) => w.getPointAtLength(Math.min(k / 4, w.getTotalLength()))))(part(n)))
  const lies = (q, n, by = 1) => track(n).some((t) => Math.hypot(t.x - q.x, t.y - q.y) < by)
  // every keyframe on its asker's wire, then on the rail, then on its answer's wire, never back, each stretch used
  const onWires = (way, src, out) => {
    const legs = ['i' + src, 'r', 'o' + out], used = [0, 0, 0]
    let leg = 0
    for (const q of way) { while (leg < 3 && !lies(q, legs[leg])) leg++; if (leg === 3) return false; used[leg]++ }
    return used.every(Boolean)
  }
  const taken = (i, share) => { const w = part('o' + i); return w.getPointAtLength(share * w.getTotalLength()) }
  const kinds = ['ok', 'bad', 'warn']
  const seen = []
  for (let k = 0; k + 1 < p.live.ever.length; k += 2) {
    const dots = p.live.ever[k], fx = p.live.ever[k + 1], trail = dots.children.map((m) => m.anims[0]), way = trail[0].map(point)
    const src = which(way[0], askers), out = which(way[way.length - 1], answers)
    const lit = fx.children.filter((c) => /^fl-f /.test(c.attrs.class)), shade = lit.map((c) => c.attrs.class.split(' ')[1].slice(3))
    const ghosts = fx.children.filter((c) => c.attrs.class === 'fl-ghost'), pulse = fx.children.find((c) => /^fl-pulse /.test(c.attrs.class))
    const first = shade.findIndex((x) => x !== 'ok')
    seen.push({
      src, out, said: out === 0 ? `${src}:allow` : `${src}:${DECISIONS[out]}:${first}`,
      keeps: trail.every((t) => t === trail[0]) && way.every(Boolean) && way.every((q, i) => !i || Math.hypot(q.x - way[i - 1].x, q.y - way[i - 1].y) < 40) && way.some((q) => inside(q, ours) && which(q, askers) < 0 && which(q, answers) < 0) && src >= 0 && out >= 0 && onWires(way, src, out),
      stops: lit.length === 4 && lit.every((c, j) => c.attrs.transform === `translate(${stops[j].cx} ${stops[j].cy})`) &&
        (out === 0 ? shade.every((x) => x === 'ok') : first >= 0 && shade[first] === kinds[out] && shade.slice(first + 1).every((x) => x === 'mute')),
      ghosts: ghosts.length === 2 && [0, 1, 2].filter((i) => i !== out).every((i) => ghosts.some((g) => near(point(g.anims[0][0]), taken(i, 0)) && near(point(g.anims[0][8]), taken(i, 0.34)))),
      pulse: !!pulse && out >= 0 && pulse.attrs.class === 'fl-pulse fl-' + kinds[out] && ['x', 'y', 'width', 'height'].every((a) => pulse.attrs[a] === part('v' + out).querySelector('rect').attrs[a]),
    })
  }
  // the stream in its order, round and round; a sample may be skipped while the picture already holds its most dots
  const name = (w) => w.slice(0, w[1] === 'allow' ? 2 : 3).join(':')
  let cursor = 0
  const want = seen.map((x) => { for (let n = 0; n < plan.length; n++) { const w = plan[cursor++ % plan.length]; if (name(w) === x.said) return w } return ['-', '-'] })
  const names = want.map(name)
  const owner = (el) => +/(\d)$/.exec(el.owner.tag)[1]
  check(`${id}: each sample leaves from the asker it names and arrives at the answer it names, in the stream's order`, plan.every((w) => want.includes(w)) && seen.every((x, i) => x.src === +want[i][0] && x.out === DECISIONS.indexOf(want[i][1])), seen.map((x) => x.src + '>' + x.out).join(' '))
  check(`${id}: its dot keeps to the wires: every keyframe on its asker\'s wire, the rail, then its answer\'s wire, one way for the whole trail, no jump`, seen.every((x) => x.keeps))
  check(`${id}: each check lights on its own circle, in order: held before the one that decided, that one in the answer's colour, the rest passed over`, seen.every((x) => x.stops) && seen.every((x, i) => x.said === names[i]), seen.map((x) => x.said).join(' '))
  const on = (c) => lies({ x: +c.cx, y: +c.cy }, 'r', 0.5)
  check(`${id}: every check stands on the rail the dots run along`, stops.every(on))
  check(`${id}: the two answers not given show a moment on their own wires, the one given on none`, seen.every((x) => x.ghosts))
  check(`${id}: the asker that sent it blinks, and the answer it reached glows and pulses on its own box`, seen.every((x) => x.pulse) &&
    p.frames.filter((f) => f.on === '.fl-ping').map((f) => owner(f.el)).join() === seen.map((x) => x.src).join() &&
    p.frames.filter((f) => f.on === '.fl-glow').map((f) => owner(f.el)).join() === seen.map((x) => x.out).join())
  const why = p.said.filter((w) => w.el.tag === '.fl-why'), owed = want.filter((w) => w[1] !== 'allow')
  check(`${id}: each reason is named at the answer it belongs to`, why.length >= plan.filter((w) => w[1] !== 'allow').length && why.every((w, i) => w.v === owed[i][3] && owner(w.el) === DECISIONS.indexOf(owed[i][1])), why.map((w) => owner(w.el) + ':' + w.v).join(' '))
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
