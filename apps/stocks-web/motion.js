// @ts-check
// apps/stocks-web/motion.js: the landing's motion (owner, 16.12), one utility for all of it.
// Every top-level section (.sec) fades and rises into place once, as it enters view: 14 px, transform and opacity only.
// A section already on screen when the page opens, or already passed, stands as it is; nothing is ever held unseen for
// long, or at all for a program, a printed page or a page opened scrolled (once() below).
// The "$100 of NVDAc on Base" block has a story of its own. The block is
// whole without this file: apps/stocks-dry-run.mjs ledgerHtml writes every figure into the page as text, and that text
// is what a screen reader, a crawler and a reader without script get. This only tells the same story in about two
// seconds, once, when the block scrolls into view:
//   the hero, left to right: $100 appears; the arrow draws to YOU GET and the tokens count up from 0; the arrow draws to
//   SELL STRAIGHT BACK and the dollars count up; each step's line on what its figure means comes in once its count
//   ends, so "You'd lose N¢" comes in last;
//   the table: the rows come in one after another, the checker's marks with them, then our marks pop in one by one.
// And while the page is open it asks for the block again now and then: when the answer's time has changed, the new block
// takes the old one's place, and each figure that changed ticks from its old value to its new one, lit for a moment.
//
// ⚠ THE FIGURES IN THE PAGE ARE NEVER REWRITTEN BY THE COUNT. A count is aria-hidden digits laid over the real text
//   (.cmp-roll), which is only made transparent while they run, and taken away after. The digits are worked out from
//   the real text itself, so the count ends exactly on it.
// ⚠ A LINE THAT SAYS WHAT A COUNTED FIGURE MEANS IS NEVER SHOWN BESIDE A FIGURE STILL COUNTING. "That's X% above the
//   real share price" and "You'd lose N¢" (the step's .cmp-cap) are the server's words for the answer's final figures:
//   while their figure counts they are held unseen (.cmp-settling), and they fade in on the frame the count ends. Their
//   text is never touched or worked out here. Without motion there is no count, so they stand at once.
// ⚠ TRANSFORM AND OPACITY ONLY, AND NOTHING MOVES THE LAYOUT. Every animation is the browser's own (Web Animations) on
//   transform and opacity; the digits sit in a box taken out of the flow. CLS stays 0.
// ⚠ NOTHING MOVES FOR prefers-reduced-motion: the block then stands as written, and a fresh answer is put in at once.
// ⚠ IT ASKS ONLY OUR OWN SERVER, FOR OUR OWN BLOCK: /live-example, only while the tab is shown, at most every POLL_MS,
//   and less often each time nothing has changed (up to POLL_MAX_MS).
//   What comes back is used only when it is that block (div#dry-live.cmp-sim), parsed inert, never run.
(function () {
  'use strict'
  /** How often an open, shown page asks for the block again at first. The server holds one answer for ten minutes. */
  var POLL_MS = 120e3
  /** Each ask that brings nothing new, or fails, doubles the wait, up to this; a new answer brings it back to POLL_MS. */
  var POLL_MAX_MS = 15 * 60e3
  /** How long a count runs. */
  var COUNT_MS = 600
  /** The gap between one table row and the next. */
  var ROW_GAP_MS = 60

  if (!window.matchMedia) return
  var block = document.getElementById('dry-live')
  var still = window.matchMedia('(prefers-reduced-motion: reduce)')
  var canMove = typeof document.documentElement.animate === 'function' && typeof window.IntersectionObserver === 'function'

  /**
   * One element's animation, on transform and opacity only, holding its first frame until its delay is over.
   * @param {Element | null} el
   * @param {Keyframe[]} frames
   * @param {number} delay
   * @param {number} duration
   * @param {string} [easing]
   */
  function play (el, frames, delay, duration, easing) {
    if (!el || typeof el.animate !== 'function') return
    el.animate(frames, { delay: delay, duration: duration, easing: easing || 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' })
  }
  /** @param {ParentNode} root @param {string} sel @returns {Element[]} */
  function all (root, sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)) }

  /**
   * A figure as written, read back: what comes before the number, the number, and how many decimals it shows.
   * Null when the text is not a plain figure (a word, a number in exponent form): it is then not counted.
   * @param {string} text
   * @returns {{ pre: string, value: number, dp: number } | null}
   */
  function parseFigure (text) {
    var m = /^([^\d\s-]*)(\d[\d,]*)(?:\.(\d+))?$/.exec(text.trim())
    if (!m) return null
    var value = Number(m[2].replace(/,/g, '') + (m[3] ? '.' + m[3] : ''))
    return Number.isFinite(value) ? { pre: m[1], value: value, dp: m[3] ? m[3].length : 0 } : null
  }
  /**
   * A value written the way the figure it counts to is written.
   * @param {{ pre: string, dp: number }} f
   * @param {number} v
   */
  function format (f, v) {
    return f.pre + v.toLocaleString('en-US', { minimumFractionDigits: f.dp, maximumFractionDigits: f.dp })
  }

  /**
   * Counts the figure in `val` from `from` to its own text over COUNT_MS, ease-out, in aria-hidden digits laid over it.
   * With `flash`, the figure is lit for a moment as it lands.
   * @param {HTMLElement} val
   * @param {number} from
   * @param {number} delay
   * @param {boolean} flash
   */
  function count (val, from, delay, flash) {
    var f = parseFigure(val.textContent || '')
    if (!f) return
    var fig = f
    var step = val.closest('.cmp-step')
    var cap = step ? step.querySelector('.cmp-cap') : null
    if (cap) cap.classList.add('cmp-settling')
    var roll = document.createElement('span')
    roll.className = 'cmp-roll'
    roll.setAttribute('aria-hidden', 'true')
    roll.textContent = format(fig, from)
    val.appendChild(roll)
    val.classList.add('cmp-rolling')
    if (flash) {
      var glow = document.createElement('span')
      glow.className = 'cmp-glow'
      glow.setAttribute('aria-hidden', 'true')
      val.appendChild(glow)
      play(glow, [{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], delay, COUNT_MS + 500, 'ease-out')
      setTimeout(function () { if (glow.parentNode) glow.parentNode.removeChild(glow) }, delay + COUNT_MS + 600)
    }
    var start = -1
    /** @param {number} t */
    function frame (t) {
      if (start < 0) start = t + delay
      var k = Math.min(1, Math.max(0, (t - start) / COUNT_MS))
      var e = 1 - Math.pow(1 - k, 3)
      roll.textContent = format(fig, from + (fig.value - from) * e)
      if (k < 1) { window.requestAnimationFrame(frame); return }
      if (roll.parentNode) roll.parentNode.removeChild(roll)
      val.classList.remove('cmp-rolling')
      if (cap) {
        cap.classList.remove('cmp-settling')
        play(cap, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], 0, 360)
      }
    }
    window.requestAnimationFrame(frame)
  }

  /** @param {HTMLElement} b @param {string} key @returns {HTMLElement | null} */
  function rollOf (b, key) { return /** @type {HTMLElement | null} */ (b.querySelector('[data-roll="' + key + '"]')) }

  /** Is the arrow drawn across (a wide screen) or down (a phone)? @param {Element | null} el */
  function across (el) { if (!el) return true; var r = el.getBoundingClientRect(); return r.width >= r.height }

  /**
   * The hero, left to right, in about two seconds.
   * @param {HTMLElement} b
   */
  function playHero (b) {
    var rise = [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }]
    var arrows = all(b, '.cmp-flow > .cmp-arrow')
    /** @param {Element | undefined} a @param {number} at */
    var draw = function (a, at) {
      if (!a) return
      var scale = across(a) ? 'scaleX(0)' : 'scaleY(0)'
      play(a, [{ transform: scale, opacity: 0.4 }, { transform: 'none', opacity: 1 }], at, 320)
    }
    play(b.querySelector('.cmp-step-pay'), rise, 0, 320)
    draw(arrows[0], 280)
    play(b.querySelector('.cmp-step-get'), rise, 520, 320)
    var got = rollOf(b, 'get')
    if (got) count(got, 0, 560, false)
    draw(arrows[1], 1080)
    play(b.querySelector('.cmp-step-back'), [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], 1320, 320)
    var back = rollOf(b, 'back')
    if (back) count(back, 0, 1360, false)
  }

  /**
   * The table: the rows one after another, the checker's marks with them; then ours pop in, one by one.
   * @param {HTMLElement} b
   */
  function playTable (b) {
    var rows = all(b, '.cmp-vs tbody tr')
    rows.forEach(function (tr, i) {
      play(tr, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], i * ROW_GAP_MS, 260)
    })
    var ours = all(b, '.cmp-vs tbody .cmp-us .cmp-m')
    var after = rows.length * ROW_GAP_MS + 260
    ours.forEach(function (m, i) {
      play(m, [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'scale(1.2)', offset: 0.6 }, { opacity: 1, transform: 'none' }], after + i * 90, 300, 'ease-out')
    })
  }

  /** The longest anything held stays unseen while some of it shows and the reader is not scrolling: then it stands. */
  var HOLD_MAX_MS = 1500
  /** The $100 block plays once this much of it shows, or its share of it, whichever comes first (owner, 16.12). */
  var SHOWN_PX = 120
  /** A reader that is a program (a crawler, a headless browser, a screenshot or preview tool). */
  var NOT_A_READER = /bot|crawl|spider|slurp|headless|lighthouse|preview|screenshot/i
  /**
   * Whether anything may be held unseen at all (reviewed 16.12: nothing may stay blank for a reader the observer does not
   * serve). Not for prefers-reduced-motion, not without the browser's animations and observer, not for a program, and not
   * for a page opened already scrolled or at a link to a place on it: they all get the page as written.
   */
  var mayHold = canMove && !still.matches && !navigator.webdriver && !NOT_A_READER.test(navigator.userAgent || '') &&
    window.scrollY === 0 && !location.hash
  /** @type {Array<() => void>} what lets each held thing stand, for a page about to be printed */
  var stands = []
  window.addEventListener('beforeprint', function () { stands.forEach(function (f) { f() }) })

  /**
   * Plays `run` once, when enough of `el` is on screen. On screen now it plays now when `onScreen` says so, else stands;
   * above the screen (the reader is past it) it does not play. Below the screen it is held unseen by `cls` on `holder`
   * once it is close (15% of the screen below it). It plays as soon as any one of `when` says enough of it shows: for the
   * $100 block that is 120 px of it or a share of it, whichever comes first, so neither its height nor the reader's pace
   * decides whether it plays (owner, 16.12: on a phone, read at a reading pace, it never played: 40% of a tall block had to
   * show within 1.5 s of it coming close). The wait is counted only while some of it shows: from its first pixel, and
   * again from each scroll after, so a reader who keeps scrolling, however slowly, gets it played, and one who stops with
   * it part-way in sees it stand, as written, HOLD_MAX_MS later. Passed by above, or printed, it stands at once.
   * @param {Element} el
   * @param {Element} holder  the element that carries the class
   * @param {string} cls  the class that holds it hidden until it plays
   * @param {IntersectionObserverInit[]} when  any one of these seeing it plays it
   * @param {boolean} onScreen
   * @param {() => void} run
   */
  function once (el, holder, cls, when, onScreen, run) {
    var r = el.getBoundingClientRect()
    if (r.bottom < 0) return
    if (r.top < window.innerHeight) { if (onScreen) run(); return }
    var done = false, held = false, showing = false, timer = 0
    var wait = function () { window.clearTimeout(timer); timer = window.setTimeout(function () { go(false) }, HOLD_MAX_MS) }
    var moved = function () {
      if (!held) return
      if (el.getBoundingClientRect().bottom < 0) { go(false); return }
      if (showing) wait()
    }
    /** @param {boolean} play */
    var go = function (play) {
      if (done) return; done = true
      seen.forEach(function (o) { o.disconnect() }); near.disconnect(); shown.disconnect()
      window.removeEventListener('scroll', moved)
      window.clearTimeout(timer)
      holder.classList.remove(cls)
      if (play) run()
    }
    var seen = when.map(function (w) {
      return new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting })) go(true) }, w)
    })
    var near = new IntersectionObserver(function (es) {
      if (done || held || !es.some(function (e) { return e.isIntersecting })) return
      held = true
      holder.classList.add(cls)
      window.addEventListener('scroll', moved, { passive: true })
    }, { rootMargin: '0px 0px 15% 0px' })
    // Its first pixel on screen starts the wait, however it got there: a scroll, or the page above it changing height.
    var shown = new IntersectionObserver(function (es) {
      showing = es.some(function (e) { return e.isIntersecting })
      if (held && showing) wait()
    }, { threshold: 0 })
    seen.forEach(function (o) { o.observe(el) }); near.observe(el); shown.observe(el)
    stands.push(function () { go(false) })
  }

  /** Each top-level section fades and rises into place once, as it enters view. */
  function revealSections () {
    if (!mayHold) return
    all(document, '.sec').forEach(function (sec) {
      once(sec, sec, 'sec-wait', [{ rootMargin: '0px 0px -8% 0px' }], false, function () {
        play(sec, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 0, 560)
      })
    })
  }

  /** @param {HTMLElement} b */
  function arm (b) {
    if (!mayHold) return
    var hero = /** @type {HTMLElement | null} */ (b.querySelector('.cmp-hero'))
    var table = /** @type {HTMLElement | null} */ (b.querySelector('.cmp-vs'))
    if (hero) once(hero, b, 'cmp-wait-hero', [{ rootMargin: '0px 0px -' + SHOWN_PX + 'px 0px' }, { threshold: 0.4 }], true, function () { playHero(b) })
    if (table) once(table, b, 'cmp-wait-table', [{ rootMargin: '0px 0px -' + SHOWN_PX + 'px 0px' }, { threshold: 0.15 }], true, function () { playTable(b) })
  }

  // ── a fresh answer ────────────────────────────────────────────────────────────────────────────────────────────────
  /** @param {HTMLElement} b @returns {string} */
  function stamp (b) { var t = b.querySelector('.cmp-when time'); return t ? t.getAttribute('datetime') || '' : '' }

  /**
   * Puts the new block in the old one's place, keeps the proof open if it was, and ticks each figure that changed.
   * @param {HTMLElement} next
   */
  function swap (next) {
    var old = block
    if (!old || !old.parentNode) return
    var was = { get: rollOf(old, 'get'), back: rollOf(old, 'back') }
    var open = old.querySelector('details.cmp-more')
    var nextOpen = next.querySelector('details.cmp-more')
    if (open && nextOpen && /** @type {HTMLDetailsElement} */ (open).open) nextOpen.setAttribute('open', '')
    old.parentNode.replaceChild(next, old)
    block = next
    if (!canMove || still.matches) return
    ;['get', 'back'].forEach(function (key) {
      var before = key === 'get' ? was.get : was.back
      var after = rollOf(next, key)
      if (!before || !after) return
      var a = parseFigure(before.textContent || ''), z = parseFigure(after.textContent || '')
      if (a && z && a.value !== z.value) count(after, a.value, 0, true)
    })
  }

  var asking = false, lastAsk = 0, wait = POLL_MS
  /**
   * Asks for the block again when the tab is shown and the wait has passed; takes it only if its time is new. The wait
   * starts at POLL_MS and doubles after each ask that brings nothing new, up to POLL_MAX_MS. The browser revalidates its
   * copy (the server sends an ETag and a minute's public cache), so an unchanged block costs a 304.
   */
  function refresh () {
    if (asking || document.hidden || !block || typeof window.fetch !== 'function' || typeof window.DOMParser !== 'function') return
    if (Date.now() - lastAsk < wait) return
    // A reader in the block (a chip opened, the proof's summary focused) is not pulled out of it: try at the next turn.
    if (block.contains(document.activeElement) && document.activeElement !== document.body) return
    asking = true; lastAsk = Date.now()
    var here = new URL('live-example', document.baseURI).href
    var fresh = false
    window.fetch(here, { headers: { accept: 'text/html' }, credentials: 'same-origin', cache: 'no-cache' }).then(function (r) {
      return r.status === 200 && /^text\/html/.test(r.headers.get('content-type') || '') ? r.text() : ''
    }).then(function (html) {
      if (!html || !block) return
      var doc = new DOMParser().parseFromString(html, 'text/html')
      var got = doc.getElementById('dry-live')
      if (!got || !got.classList.contains('cmp-sim') || got.tagName !== 'DIV') return
      var next = /** @type {HTMLElement} */ (document.importNode(got, true))
      if (stamp(next) && stamp(next) !== stamp(block)) { fresh = true; swap(next) }
    }).catch(function () {}).then(function () { asking = false; wait = fresh ? POLL_MS : Math.min(wait * 2, POLL_MAX_MS) })
  }

  revealSections()
  if (!block) return
  arm(block)
  lastAsk = Date.now()
  setInterval(refresh, 15e3)
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh() })
})()
