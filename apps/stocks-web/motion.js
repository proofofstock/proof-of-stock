// @ts-check
// apps/stocks-web/motion.js: the landing's motion (owner, 16.12), one utility for all of it.
// Every top-level section (.sec) fades and rises into place once, as it enters view: 14 px, transform and opacity only.
// A section already on screen when the page opens, or already passed, stands as it is; nothing is ever held unseen for
// long, or at all for a program, a printed page or a page opened scrolled (once() below).
// The "$100 of NVDAc on Base" comparison has a story of its own. The block is whole without this file:
// apps/stocks-dry-run.mjs ledgerHtml writes every figure into the page as text, and that text is what a screen reader, a
// crawler and a reader without script get. This only plays the table once, when it scrolls into view: the rows come in
// one after another, the scanner's marks with them, then our marks pop in one by one. (The pay / get / sell-back row it
// once played is the hero's card since 23.12, shown once on the page; owner.)
// And while the page is open it asks for the block again now and then: when the answer's time has changed, the new block
// takes the old one's place, and the hero's card from the same answer takes the card's.
//
// ⚠ NO FIGURE IS EVER COUNTED UP OR TICKED (outside review, 23.12). Until then the tokens and the dollars back counted up
//   from 0 in digits laid over the figure, and a reader caught mid-way saw the dollars back well under the final
//   figure: a loss that was never there. A figure here is always the answer's own text, whole, from the first frame
//   it is seen; the motion moves the step it stands in, never its digits.
// ⚠ TRANSFORM AND OPACITY ONLY, AND NOTHING MOVES THE LAYOUT. Every animation is the browser's own (Web Animations) on
//   transform and opacity. CLS stays 0.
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
   * The table: the rows one after another, the scanner's marks with them; then ours pop in, one by one.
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
    var table = /** @type {HTMLElement | null} */ (b.querySelector('.cmp-vs'))
    if (table) once(table, b, 'cmp-wait-table', [{ rootMargin: '0px 0px -' + SHOWN_PX + 'px 0px' }, { threshold: 0.15 }], true, function () { playTable(b) })
  }

  // ── a fresh answer ────────────────────────────────────────────────────────────────────────────────────────────────
  /** @param {HTMLElement} b @returns {string} */
  function stamp (b) { var t = b.querySelector('.cmp-when time'); return t ? t.getAttribute('datetime') || '' : '' }

  /**
   * Puts the new block in the old one's place and keeps the proof open if it was.
   * @param {HTMLElement} next
   */
  function swap (next) {
    var old = block
    if (!old || !old.parentNode) return
    var open = old.querySelector('details.cmp-more')
    var nextOpen = next.querySelector('details.cmp-more')
    if (open && nextOpen && /** @type {HTMLDetailsElement} */ (open).open) nextOpen.setAttribute('open', '')
    old.parentNode.replaceChild(next, old)
    block = next
  }

  /**
   * The hero's card past the time the server would stop calling its answer live (its data-stale): no longer "Live
   * answer", and dimmed, until a fresh answer brings a fresh card. A class only; no text is written. Judged by the
   * visitor's clock: one set far off marks the card early or late, while the server, on its own clock, still drops an
   * answer past that age from every page it sends.
   */
  function staleCard () {
    var card = document.getElementById('hero-ev')
    var until = card ? Date.parse(card.getAttribute('data-stale') || '') : NaN
    if (card && Number.isFinite(until)) card.classList.toggle('ev-stale', Date.now() >= until)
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
      if (stamp(next) && stamp(next) !== stamp(block)) {
        fresh = true; swap(next)
        // The hero's card from the same answer, if the server sent one: aside#hero-ev.ev, parsed inert like the block.
        var card = doc.getElementById('hero-ev'), here = document.getElementById('hero-ev')
        if (card && here && here.parentNode && card.tagName === 'ASIDE' && card.classList.contains('ev')) here.parentNode.replaceChild(document.importNode(card, true), here)
        staleCard()
      }
    }).catch(function () {}).then(function () { asking = false; wait = fresh ? POLL_MS : Math.min(wait * 2, POLL_MAX_MS) })
  }

  revealSections()
  staleCard()
  setInterval(staleCard, 15e3)
  if (!block) return
  arm(block)
  lastAsk = Date.now()
  setInterval(refresh, 15e3)
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh() })
})()
