// apps/stocks-web/flow.js: the moving part of the landing's "How it works" picture (owner, 08.12.2026). The picture
// itself is static markup in index.html and is whole without this file; this only sends sample dots through it.
//
// ⚠ A SAMPLE, NEVER DATA. The stream is the fixed list in the figure's data-flow: who asks, the answer, the check that
//   decided it and its reason code. Nothing is fetched, counted or measured, and nothing here knows a real request.
// ⚠ IT MUST COST NOTHING. Every animation is the browser's own (Web Animations) on transform and opacity only, with no
//   per-frame script. At most MAX_ALIVE dots exist; each removes itself. Nothing runs with prefers-reduced-motion,
//   while the tab is hidden or while the picture is off screen: the reader then sees the static picture as drawn.
(function () {
  'use strict'
  var fig = document.querySelector('.flow-fig')
  if (!fig || !window.matchMedia || !fig.animate || !window.IntersectionObserver) return
  var NS = 'http://www.w3.org/2000/svg'
  var KIND = { allow: 'ok', deny: 'bad', unknown: 'warn' }, ORDER = ['allow', 'deny', 'unknown']
  var T_IN = 900, T_RAIL = 1500, T_OUT = 800, T = T_IN + T_RAIL + T_OUT
  var FRAMES = 64, TRAIL = 7, TRAIL_MS = 14, MAX_ALIVE = 4, GAPS = [1700, 1200, 2300, 1400, 2000, 1100, 1600]
  var GLYPH = { ok: 'M-3.6.2-1.2 2.7 3.8-2.6', bad: 'M-2.8-2.8 2.8 2.8M2.8-2.8-2.8 2.8', warn: 'M-2.2-1.8a2.3 2.3 0 1 1 3.4 2c-.8.5-1.2 1-1.2 1.8M0 4.7v.1' }
  var plan = (fig.getAttribute('data-flow') || '').split(' ').map(function (s) {
    var a = s.split(':')
    return { src: +a[0], verdict: a[1], at: a[2] === undefined ? 3 : +a[2], why: a[3] || '' }
  }).filter(function (e) { return e.src >= 0 && e.src < 3 && KIND[e.verdict] && e.at >= 0 && e.at < 4 && /^[a-z_]*$/.test(e.why) })
  var svgs = [].slice.call(fig.querySelectorAll('svg.flow-art'))
  if (!plan.length || !svgs.length) return
  var still = matchMedia('(prefers-reduced-motion: reduce)')
  var alive = 0, on = false, seen = false, timer = 0, next = 0, gap = 0, turn = [0, 0, 0], last = [0, 0, 0]

  function el (tag, cls, attrs) {
    var e = document.createElementNS(NS, tag)
    if (cls) e.setAttribute('class', cls)
    for (var k in attrs || {}) e.setAttribute(k, attrs[k])
    return e
  }
  var at = function (p) { return 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px)' }
  var part = function (svg, name) { return svg.querySelector('#' + svg.id + '-' + name) }

  /** One trip's positions, evenly spaced in time: out of the source gathering speed, along the rail, slowing into the answer. */
  function route (svg, s, o) {
    svg.flRoutes = svg.flRoutes || {}
    var key = s + '>' + o
    if (svg.flRoutes[key]) return svg.flRoutes[key]
    var a = part(svg, 'i' + s), r = part(svg, 'r'), b = part(svg, 'o' + o)
    var la = a.getTotalLength(), lr = r.getTotalLength(), lb = b.getTotalLength(), frames = []
    for (var f = 0; f <= FRAMES; f++) {
      var t = f / FRAMES * T, u
      if (t < T_IN) { u = t / T_IN; frames.push({ transform: at(a.getPointAtLength(u * u * la)) }) }
      else if (t < T_IN + T_RAIL) frames.push({ transform: at(r.getPointAtLength((t - T_IN) / T_RAIL * lr)) })
      else { u = 1 - (t - T_IN - T_RAIL) / T_OUT; frames.push({ transform: at(b.getPointAtLength((1 - u * u) * lb)) }) }
    }
    var p0 = r.getPointAtLength(0), stations = []
    for (var j = 0; j < 4; j++) {
      var c = part(svg, 's' + j).querySelector('.fl-st'), x = +c.getAttribute('cx'), y = +c.getAttribute('cy')
      stations.push({ x: x, y: y, t: T_IN + Math.hypot(x - p0.x, y - p0.y) / lr * T_RAIL })
    }
    return (svg.flRoutes[key] = { frames: frames, stations: stations, port: r.getPointAtLength(lr) })
  }
  /** The first stretch of a wire not taken: where the answer could have gone, fading as it leaves the block. */
  function ghost (svg, o) {
    var b = part(svg, 'o' + o), lb = b.getTotalLength(), frames = []
    for (var f = 0; f <= 8; f++) frames.push({ transform: at(b.getPointAtLength(f / 8 * 0.34 * lb)), opacity: 0.5 * (1 - f / 8) })
    return frames
  }

  function spawn (e, asked) {
    var svg = svgs.filter(function (s) { return s.getBoundingClientRect().width > 0 })[0]
    if (!svg || alive >= MAX_ALIVE + (asked ? 2 : 0)) return
    var kind = KIND[e.verdict], out = ORDER.indexOf(e.verdict), rt = route(svg, e.src, out), live = part(svg, 'live')
    var dots = el('g', 'fl-p'), fx = el('g', 'fl-x'), i, m
    // the dot: a halo, a head and a tail of smaller ones a few milliseconds behind, each in two colours laid over one
    // another; the answer's colour takes over at the check that decided it
    for (i = -1; i <= TRAIL; i++) {
      var r = i < 0 ? 10 : i ? 3.7 - i * 0.26 : 4.3
      m = el('g', 'fl-m', { opacity: i < 0 ? 0.16 : i ? (0.55 * (1 - i / (TRAIL + 1))).toFixed(2) : 1 })
      m.appendChild(el('circle', 'fl-a', { r: r }))
      m.appendChild(el('circle', 'fl-b fl-' + kind, { r: r }))
      m.animate(rt.frames, { duration: T, delay: Math.max(i, 0) * TRAIL_MS, fill: 'both' })
      dots.appendChild(m)
    }
    dots.animate([{ opacity: 0 }, { opacity: 1, offset: 0.03 }, { opacity: 1, offset: T / (T + 220) }, { opacity: 0 }], { duration: T + 220, fill: 'both' })
    // each check lights as the dot reaches it: held, or the one that decided the answer, or passed over after it
    rt.stations.forEach(function (st, j) {
      var k = j < e.at || kind === 'ok' ? 'ok' : j === e.at ? kind : 'mute'
      var g = el('g', 'fl-f fl-' + k, { transform: 'translate(' + st.x + ' ' + st.y + ')' })
      var ring = g.appendChild(el('circle', 'fl-f-ring', { r: 7, opacity: 0 })), body = g.appendChild(el('g', 'fl-f-b', { opacity: 0 }))
      body.appendChild(el('circle', 'fl-f-disc', { r: 8.5 }))
      if (k !== 'mute') body.appendChild(el('path', 'fl-f-g', { d: GLYPH[k] }))
      ring.animate([{ transform: 'scale(1)', opacity: 0.8 }, { transform: 'scale(2.7)', opacity: 0 }], { duration: 720, delay: st.t, easing: 'cubic-bezier(.2,.7,.2,1)' })
      var top = k === 'mute' ? 0.4 : 1
      body.animate([{ opacity: 0, transform: 'scale(.4)' }, { opacity: top, transform: 'scale(1.16)', offset: 0.16 }, { opacity: top, transform: 'scale(1)', offset: 0.28 }, { opacity: top, transform: 'scale(1)', offset: 0.74 }, { opacity: 0, transform: 'scale(1)' }], { duration: k === 'mute' ? 520 : 1000, delay: st.t })
      part(svg, 's' + j).querySelector('.fl-check').animate([{ opacity: 0.68 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.7 }, { opacity: 0.68 }], { duration: 1100, delay: st.t })
      fx.appendChild(g)
    })
    // leaving the block the answer picks its wire; the two it did not take show for a moment and fade
    var leave = T_IN + T_RAIL
    for (i = 0; i < 3; i++) {
      if (i === out) continue
      m = fx.appendChild(el('circle', 'fl-ghost', { r: 3.2, opacity: 0 }))
      m.animate(ghost(svg, i), { duration: 460, delay: leave, easing: 'ease-out' })
    }
    m = fx.appendChild(el('g', 'fl-f fl-' + kind, { transform: 'translate(' + rt.port.x + ' ' + rt.port.y + ')' })).appendChild(el('circle', 'fl-f-ring', { r: 5, opacity: 0 }))
    m.animate([{ transform: 'scale(1)', opacity: 0.9 }, { transform: 'scale(3)', opacity: 0 }], { duration: 560, delay: leave, easing: 'ease-out' })
    // sent, and arrived: the asker blinks, the answer pulses once and names its reason
    part(svg, 'q' + e.src).querySelector('.fl-ping').animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], { duration: 620 })
    var node = part(svg, 'v' + out), box = node.querySelector('rect')
    node.querySelector('.fl-glow').animate([{ opacity: 0 }, { opacity: 1, offset: 0.22 }, { opacity: 0 }], { duration: 1200, delay: T })
    node.querySelector('.fl-verdict').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)', offset: 0.3 }, { transform: 'scale(1)' }], { duration: 520, delay: T, easing: 'ease-out' })
    m = fx.appendChild(el('rect', 'fl-pulse fl-' + kind, { x: box.getAttribute('x'), y: box.getAttribute('y'), width: box.getAttribute('width'), height: box.getAttribute('height'), rx: 10, opacity: 0 }))
    m.animate([{ transform: 'scale(1)', opacity: 0.9 }, { transform: 'scale(1.09,1.22)', opacity: 0 }], { duration: 820, delay: T, easing: 'cubic-bezier(.2,.7,.2,1)' })
    live.appendChild(dots); live.appendChild(fx); alive++
    setTimeout(function () { dots.setAttribute('class', 'fl-p fl-dec') }, rt.stations[kind === 'ok' ? 3 : e.at].t)
    if (e.why) {
      setTimeout(function () {
        var why = node.querySelector('.fl-why')
        why.textContent = e.why
        node.querySelector('.fl-sub').animate([{ opacity: 1 }, { opacity: 0, offset: 0.05 }, { opacity: 0, offset: 0.94 }, { opacity: 1 }], { duration: 2400 })
        why.animate([{ opacity: 0 }, { opacity: 0, offset: 0.05 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.88 }, { opacity: 0, offset: 0.94 }, { opacity: 0 }], { duration: 2400 })
      }, T)
    }
    setTimeout(function () { if (dots.parentNode) live.removeChild(dots); if (fx.parentNode) live.removeChild(fx); alive-- }, T + 2500)
  }

  function tick () {
    timer = 0
    if (!on) return
    spawn(plan[next++ % plan.length])
    timer = setTimeout(tick, GAPS[gap++ % GAPS.length])
  }
  function sync () {
    var want = seen && !document.hidden && !still.matches
    if (want === on) return
    on = want
    fig.classList[on ? 'add' : 'remove']('fl-on')
    if (on) { if (!timer) timer = setTimeout(tick, 250) } else { clearTimeout(timer); timer = 0 }
  }
  // a pointer on an answer, or a tap, sends one more sample to it and lights its wire
  svgs.forEach(function (svg) {
    ORDER.forEach(function (verdict, k) {
      var node = part(svg, 'v' + k)
      var replay = function (ev) {
        if (!on || (ev.type === 'pointerenter' && ev.pointerType !== 'mouse')) return
        var now = Date.now()
        if (now - last[k] < 600) return
        last[k] = now
        var mine = plan.filter(function (e) { return e.verdict === verdict })
        if (!mine.length) return
        spawn(mine[turn[k]++ % mine.length], true)
        part(svg, 'o' + k).animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0.5 }], { duration: T })
      }
      node.addEventListener('pointerenter', replay)
      node.addEventListener('click', replay)
    })
  })
  new IntersectionObserver(function (es) { seen = es[es.length - 1].isIntersecting; sync() }).observe(fig)
  document.addEventListener('visibilitychange', sync)
  if (still.addEventListener) still.addEventListener('change', sync)
})()
