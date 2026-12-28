// apps/landing-terminal.test.mjs: the terminal block of the front page (owner, 08.12).
//
// 1. Until it is used the terminal is short: the title bar with the chain tabs, one line and the prompt. A focus, a
//    press, the first command or a chip opens it to its full height, and it stays open. The window grows under the
//    prompt's old place, so the page follows the growth for as long as the window's top stays clear of the site bar:
//    the prompt, or the chip that was pressed, stays under the pointer. A reader who asked for less motion gets the
//    open window at once.
// 2. The running strip stands above the terminal and has no label of its own; its name is on the strip itself, and
//    each item says its chain in full.
// 3. The "try" chips stand right under the terminal, not in the hero.
//
// Run: node apps/landing-terminal.test.mjs
import fs from 'node:fs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('./stocks-web/index.html'), js = read('./stocks-web/app.js'), css = read('./stocks-web/style.css'), beacon = read('./stocks-web/beacon.js')

console.log('the short terminal, as it is served')
{
  const term = (html.match(/\n {2}<main class="term[^"]*" id="terminal"[\s\S]*?\n {2}<\/main>\n/) || [''])[0]
  check('the terminal is served short, before any script runs', /^\n {2}<main class="term idle" id="terminal" tabindex="-1"/.test(term))
  const order = ['<header class="titlebar">', '<div class="tabs" role="group" aria-label="Chain">', '<p class="term-intro">', '<section id="log" class="log"', '<form id="prompt" class="prompt"', '<footer class="statusbar">'].map((m) => term.indexOf(m))
  check('it holds the title bar with the chain tabs, one line, the answers, the prompt and the status bar, in that order', order.every((p, i) => p > 0 && (i === 0 || p > order[i - 1])), order.join(' '))
  const intro = (term.match(/<p class="term-intro">([^<]*)<\/p>/) || [])[1] || ''
  check('the one line is a plain sentence, short enough for a phone', intro.length > 20 && intro.length <= 90 && html.split('class="term-intro"').length === 2, intro)
  check('short: no fixed height, and the answers and the status bar are not drawn', /\n\.term\.idle \{ height: auto; min-height: 0; \}\n\.term\.idle \.log, \.term\.idle \.status(bar) \{ display: none; \}\n/.test(css))
  check('open: the one line gives way to the greeting', /\n\.term:not\(\.idle\) \.term-intro \{ display: none; \}\n/.test(css))
  check('a card\'s fields stay as wide as the card, and a long value wraps', /\nmain\.term \.fields \{ grid-template-columns: minmax\(0, 1fr\); \}\nmain\.term \.field \.v \{ min-width: 0; white-space: normal; \}\n/.test(css))
  // every rule that sizes the window itself: its selector is the bare window, the large one or the short one, alone
  const heights = [...css.matchAll(/^ *([^{}\n]+) \{[^}]*\bheight:/gm)].map((m) => m[1]).filter((sel) => /(^|, )\.term(\.[a-z-]+)*(,|$)/.test(sel))
  check('no other rule for the window outweighs the short one', heights.length >= 5 && heights.every((sel) => sel === '.term' || sel === '.term.large' || sel === '.term.idle') && heights.filter((sel) => sel === '.term.idle').length === 1, heights.join(' | '))
  check('nothing ever makes the window short again', !/classList\.(add|toggle)\('idle'/.test(js) && js.split("classList.remove('idle')").length === 2)
}

console.log('opening it')
{
  const src = (js.match(/\n {2}const OPEN_MS = \d+\n[^\n]*\n {2}function openTerminal \(hold = false\) \{\n[\s\S]*?\n {2}\}\n/) || [''])[0]
  check('there is one way to open it', src && js.split('function openTerminal').length === 2)
  // A window that is 166 px short and 600 px open, drawn frame by frame as the animation would.
  const world = ({ reduced = false, top = 500, pad = '72px', animated = true, idle = true } = {}) => {
    const w = { scrolls: [], anims: [], frames: [], now: 0, shown: 166, classes: new Set(idle ? ['term', 'idle'] : ['term']) }
    const el = {
      classList: { contains: (c) => w.classes.has(c), remove: (c) => w.classes.delete(c) },
      getBoundingClientRect: () => ({ top, height: w.classes.has('idle') ? 166 : (w.anims.length ? w.shown : 600) }),
    }
    if (animated) el.animate = (frames, opts) => { w.anims.push({ frames, opts }) }
    const open = new Function('$', 'REDUCED', 'getComputedStyle', 'document', 'window', 'performance', 'requestAnimationFrame', src + '\nreturn openTerminal')(
      (sel) => (sel === '#terminal' ? el : null), reduced, () => ({ scrollPaddingTop: pad }), { documentElement: {} },
      { scrollBy: (o) => w.scrolls.push(o) }, { now: () => w.now }, (f) => w.frames.push(f))
    // the animation's frames: the height it shows at each moment, then every waiting frame callback
    w.play = (ms) => { for (const t of ms) { w.now = t; w.shown = 166 + Math.min(1, t / 260) * 434; const fs = w.frames.splice(0); for (const f of fs) f() } }
    w.open = open
    return w
  }
  const sum = (w) => w.scrolls.reduce((n, o) => n + o.top, 0)
  if (src) {
    const a = world(); const first = a.open(false), again = a.open(false)
    check('a short window opens, once: a second call does nothing', first === true && again === false && !a.classes.has('idle') && a.anims.length === 1)
    const k = a.anims[0] || { frames: [{}, {}], opts: {} }
    check('the growth is drawn from the short height to the full one, by the browser', k.frames.length === 2 && k.frames[0].height === '166px' && k.frames[1].height === '600px' && k.opts.duration > 100 && k.opts.duration <= 400)
    check('with no hold the page is left where it is', a.scrolls.length === 0 && a.frames.length === 0)

    const b = world({ top: 500 }); b.open(true)
    const steps = []
    for (const t of [16, 65, 130, 195, 260, 300, 345, 400]) { b.play([t]); steps.push([b.shown - 166, sum(b)]) }
    check('with a hold the page follows the growth, so the prompt stays under the pointer', steps.every(([grown, moved]) => moved <= grown + 0.01) && steps[1][1] > 0 && steps[2][1] > steps[1][1], JSON.stringify(steps.map(([g, m]) => [Math.round(g), Math.round(m)])))
    check('...but only until the window\'s top is clear of the site bar', Math.abs(sum(b) - 420) < 0.01 && b.scrolls.every((o) => o.behavior === 'instant' && o.top > 0), String(sum(b)))
    check('...and then it stops asking for frames', b.frames.length === 0)

    const c = world({ top: 300 }); c.open(true); c.play([130, 260, 400])
    check('a window near the top of the screen takes only the room it has', Math.abs(sum(c) - 220) < 0.01, String(sum(c)))
    const d = world({ top: 80 }); d.open(true)
    check('a window already at the site bar does not move the page at all', d.scrolls.length === 0 && d.frames.length === 0 && d.anims.length === 1)

    const e = world({ reduced: true, top: 500 }); e.open(true)
    check('less motion asked for: the window is open at once, the page set once, nothing animated', !e.classes.has('idle') && e.anims.length === 0 && e.frames.length === 0 && e.scrolls.length === 1 && e.scrolls[0].top === 420 && e.scrolls[0].behavior === 'instant')
    const f = world({ animated: false, top: 500 }); f.open(true)
    check('a browser that cannot animate an element opens it the same way', !f.classes.has('idle') && f.scrolls.length === 1 && f.scrolls[0].top === 420)
    const g = world({ idle: false }); const no = g.open(true)
    check('an open window is left alone', no === false && g.anims.length === 0 && g.scrolls.length === 0)
  }
}

console.log('what opens it')
{
  check('a focus inside it, a press on it, or typing in it', /for \(const ev of \['focusin', 'pointerdown', 'input'\]\) term\.addEventListener\(ev, \(\) => \{ if \(!loading\) openTerminal\(true\) \}\)/.test(js))
  check('...but not the focus the page itself puts on the prompt at load', /\n {4}loading = true\n {4}if \(!\('ontouchstart' in window\)\) input\.focus\(\{ preventScroll: true \}\)\n {4}loading = false\n/.test(js) && /\n {2}let loading = false /.test(js) && js.split('loading = true').length === 2)
  check('the first command, wherever it came from', /function run \(raw, typed = false\) \{[^\n]*\n {4}const input = String\(raw \|\| ''\)\.trim\(\)\n {4}if \(!input\) return\n {4}openTerminal\(\)/.test(js))
  const src = (js.match(/\n {2}function toTerminal \(jump = false, near = false\) \{\n[\s\S]*?\n {2}\}\n/) || [''])[0]
  const go = (near, wasShort) => {
    const calls = []
    const el = { scrollIntoView: (o) => calls.push(['scroll', o]), focus: (o) => calls.push(['focus', o]) }
    new Function('$', 'REDUCED', 'openTerminal', src + '\nreturn toTerminal')(() => el, false, (hold) => { calls.push(['open', hold]); return wasShort })(false, near)
    return calls
  }
  const chipShort = src ? go(true, true) : [], chipOpen = src ? go(true, false) : [], far = src ? go(false, true) : []
  check('a chip under a short terminal opens it with a hold, and nothing else moves the page', chipShort.length === 2 && chipShort[0][0] === 'open' && chipShort[0][1] === true && chipShort[1][0] === 'focus' && chipShort[1][1].preventScroll === true, JSON.stringify(chipShort))
  check('a chip under an open terminal moves the page only as far as it takes to see the window', chipOpen.length === 3 && chipOpen[1][0] === 'scroll' && chipOpen[1][1].block === 'nearest' && chipOpen[2][0] === 'focus')
  check('a control elsewhere on the page opens it without a hold and brings it to the top', far.length === 3 && far[0][1] === false && far[1][1].block === 'start' && far[2][0] === 'focus')
  check('the chips and the terminal\'s own keys are the near ones', /toTerminal\(false, Boolean\(b\.closest\('\.term-try, \.term'\)\)\); run\(b\.dataset\.run\)/.test(js))
}

console.log('the running strip')
{
  // The home cut (owner, 24.12) took the strip; the owner brought it back as a thin band on 25.12 ("bring them back and
  // refresh the motion"). The server writes it (apps/stocks-home-blocks.mjs), motion.js loops it, app.js opens a
  // passport from it; apps/landing-return.test.mjs holds it whole.
  const motion = read('./stocks-web/motion.js')
  check('it is back, one band above the terminal, styled, looped by motion.js, not by app.js', html.split('<!--tape-->').length === 2 && /\n\.tape \{[^}]*height: 40px;/.test(css) && /function tape \(\)/.test(motion) && !/function tape \(|tapeKey/.test(js))
  check('its #tape is on the band\'s run, once, above the terminal and under the hero', html.split(' id="tape"').length === 2 && /<div class="tape-track"><div id="tape" class="tape-run">/.test(html) && html.indexOf('id="tape"') < html.indexOf('id="terminal"') && html.indexOf('id="tape"') > html.indexOf('</header>'))
  check('the label is gone, from the page and from the styles', !/tape-label/.test(html + css + js) && !/on-chain vs issuer<\/span>/i.test(html))
  check('the gaps it ran are one link away, under the terminal', /<p class="term-line" id="gaps">[^<]*<a class="inline-link" href="now">See the gaps now<\/a>/.test(html))
}

console.log('the chips')
{
  const at = (s) => html.indexOf(s)
  const block = html.slice(at('<div class="term-try">'), at('<p class="term-line" id="gaps">'))
  const runs = [...block.matchAll(/<button type="button" class="chip( wide-only)?" data-run="([^"]+)">([^<]+)<\/button>/g)].map((m) => m[2])
  check('they stand right under the terminal: the same eight, in the same order', /\n {2}<\/main>\n\n {2}<div class="term-try">\n/.test(html) && runs.join() === 'NVDA,TSLA,AAPL,MSTR,CRCL,now,impostors,help', runs.join())
  // Since 23.12 the hero's card is the live example; since the home cut (owner, 24.12) its one link is a dry run, on /demo.
  check('the hero has none, and its card runs nothing: its one link goes to a dry run on /demo', !/data-run|class="chip/.test(html.slice(at('<header class="hero">'), at('</header>'))) && /<aside class="ev ev-none" id="hero-ev"/.test(html) && [...html.slice(at('<aside class="ev'), at('</aside>')).matchAll(/href="([^"]+)"/g)].map((m) => m[1]).join() === 'demo')
  check('they line up with the terminal', /\n\.term-try \{ display: flex; [^}]*max-width: var\(--w-text\); margin: 14px auto 0;[^}]*\}/.test(css) && !/hero-try/.test(html + css + js + beacon))
  check('a pressed chip is still counted as a chip', /el\.closest\('\.term-try \[data-run\]'\); if \(run\) return act\('chip', run\.dataset\.run\)/.test(beacon))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
