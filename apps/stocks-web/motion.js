// @ts-check
// apps/stocks-web/motion.js: the landing's motion (owner, 16.12), one utility for all of it.
// Every top-level section (.sec) fades and rises into place once, as it enters view: 14 px, transform and opacity only.
// A section already on screen when the page opens, or already passed, stands as it is; nothing is ever held unseen for
// long, or at all for a program, a printed page or a page opened scrolled (once() below).
// The hero's "$100 of NVDAc on Base" card has a story of its own (the home cut, owner 24.12: it took over the motion of
// the comparison table that left the page). The card is whole without this file: apps/stocks-hero-card.mjs writes every
// figure into the page as text, and that text is what a screen reader, a crawler and a reader without script get. This
// only plays the card once, as the page opens: its rows come in one after another (ROW_GAP_MS apart), then its ticks pop
// in one by one, the timings the table had. style.css pulses its "Live answer" dot, as it did the table's "Live".
// And while the page is open it asks for the card again now and then: when the answer's time has changed, the new card
// takes the old one's place.
//
// ⚠ NO FIGURE IS EVER COUNTED UP OR TICKED (outside review, 23.12). Until then the tokens and the dollars back counted up
//   from 0 in digits laid over the figure, and a reader caught mid-way saw the dollars back well under the final
//   figure: a loss that was never there. A figure here is always the answer's own text, whole, from the first frame
//   it is seen; the motion moves the step it stands in, never its digits.
// ⚠ TRANSFORM AND OPACITY ONLY, AND NOTHING MOVES THE LAYOUT. Every animation is the browser's own (Web Animations) on
//   transform and opacity. CLS stays 0.
// ⚠ NOTHING MOVES FOR prefers-reduced-motion: the card then stands as written, and a fresh answer is put in at once.
// ⚠ IT ASKS ONLY OUR OWN SERVER, FOR OUR OWN BLOCK: /live-example, only while the tab is shown, at most every POLL_MS,
//   and less often each time nothing has changed (up to POLL_MAX_MS).
//   What comes back is used only when it is that card (aside#hero-ev.ev), parsed inert, never run.
(function () {
  'use strict'
  /** How often an open, shown page asks for the card again at first. The server holds one answer for ten minutes. */
  var POLL_MS = 120e3
  /** Each ask that brings nothing new, or fails, doubles the wait, up to this; a new answer brings it back to POLL_MS. */
  var POLL_MAX_MS = 15 * 60e3
  /** The gap between one card row and the next (the comparison table's, before the home cut). */
  var ROW_GAP_MS = 60
  /** The oldest a page may be, in ms from its navigation, for the card's rows to be held for their entrance. */
  var HOLD_MAX_MS = 400
  /** How long after the page opens the card's first row comes in: the shield's intro has begun by then. */
  var CARD_DELAY_MS = 250

  if (!window.matchMedia) return
  /** @returns {HTMLElement | null} the hero's card as it stands now (a fresh answer replaces the element) */
  var cardNow = function () { return document.getElementById('hero-ev') }
  var still = window.matchMedia('(prefers-reduced-motion: reduce)')
  var canMove = typeof document.documentElement.animate === 'function' && typeof window.IntersectionObserver === 'function'
  /**
   * Whether the browser may have painted the page before this script ran (it is deferred, so it may have): then nothing
   * on the first screen is held unseen. A paint already noted counts, and so does a page more than HOLD_MAX_MS old (a
   * paint is noted a frame or two after it is drawn); a browser that keeps no paint timings counts as painted.
   */
  var paintedBefore = !(window.performance && typeof window.performance.getEntriesByType === 'function') ||
    window.performance.getEntriesByType('paint').length > 0 || window.performance.now() > HOLD_MAX_MS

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
   * The card: its rows one after another (the question, each line of the answer, the verdict), then its ticks pop in,
   * one by one: the table's motion, on the card.
   * @param {HTMLElement} card
   */
  function playCard (card) {
    // The card is above the fold. Its rows are held (fill: backwards) only when this runs before the page's first paint;
    // a card already painted is never blanked to fade back in (outside review of #777): it keeps its rows as they stand,
    // and only its ticks pop and its dot pulses.
    var ticksAt = 0
    if (!paintedBefore) ticksAt = playRows(card)
    all(card, '.ev-ok').forEach(function (m, i) {
      play(m, [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'scale(1.2)', offset: 0.6 }, { opacity: 1, transform: 'none' }], ticksAt + i * 90, 300, 'ease-out')
    })
  }

  /**
   * The card's rows one after another, the table's timings.
   * @param {HTMLElement} card
   * @returns {number} when the last row has come in, ms from now: the ticks pop after it
   */
  function playRows (card) {
    /** @type {Element[][]} */
    var rows = []
    var q = card.querySelector('.ev-q'); if (q) rows.push([q])
    all(card, 'dl > dt').forEach(function (dt) { rows.push(dt.nextElementSibling ? [dt, dt.nextElementSibling] : [dt]) })
    var v = card.querySelector('.ev-verdict'); if (v) rows.push([v])
    rows.forEach(function (pair, i) {
      pair.forEach(function (el) { play(el, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], CARD_DELAY_MS + i * ROW_GAP_MS, 260) })
    })
    return CARD_DELAY_MS + rows.length * ROW_GAP_MS + 260
  }

  /** The longest anything held stays unseen while some of it shows and the reader is not scrolling: then it stands. */
  var HOLD_MAX_MS = 1500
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

  // ── a fresh answer ────────────────────────────────────────────────────────────────────────────────────────────────
  /** @param {Element} c @returns {string} the time of the card's answer, '' for the card with none */
  function stamp (c) { var t = c.querySelector('.ev-top time'); return t ? t.getAttribute('datetime') || '' : '' }

  /**
   * Puts the new card in the old one's place, keeping its Proof open if it was, and the exam's figure app.js wrote in.
   * @param {HTMLElement} old
   * @param {HTMLElement} next
   */
  function swap (old, next) {
    if (!old.parentNode) return
    var open = old.querySelector('details.ev-proof'), nextOpen = next.querySelector('details.ev-proof')
    if (open && nextOpen && /** @type {HTMLDetailsElement} */ (open).open) nextOpen.setAttribute('open', '')
    var exam = old.querySelector('.ev-exam'), nextExam = next.querySelector('.ev-exam')
    if (exam && nextExam && !/** @type {HTMLElement} */ (exam).hidden) nextExam.replaceWith(exam.cloneNode(true))
    old.parentNode.replaceChild(next, old)
    // app.js fills the exam line of a card that replaces one with none to carry over (the fallback before the first
    // answer); between live cards the line is carried, and the half-hourly ask in app.js keeps it, so none is asked.
    if (!exam) document.dispatchEvent(new CustomEvent('pos:card'))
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
   * Asks for the card again when the tab is shown and the wait has passed; takes it only if its time is new. The wait
   * starts at POLL_MS and doubles after each ask that brings nothing new, up to POLL_MAX_MS. The browser revalidates its
   * copy (the server sends an ETag and a minute's public cache), so an unchanged answer costs a 304. /live-example sends
   * the side-by-side's block and then the card from the same answer; only the card is read here.
   */
  function refresh () {
    var card = cardNow()
    if (asking || document.hidden || !card || typeof window.fetch !== 'function' || typeof window.DOMParser !== 'function') return
    if (Date.now() - lastAsk < wait) return
    // A reader in the card (its Proof's summary or a link focused) is not pulled out of it: try at the next turn.
    if (card.contains(document.activeElement) && document.activeElement !== document.body) return
    asking = true; lastAsk = Date.now()
    var here = new URL('live-example', document.baseURI).href
    var fresh = false
    window.fetch(here, { headers: { accept: 'text/html' }, credentials: 'same-origin', cache: 'no-cache' }).then(function (r) {
      return r.status === 200 && /^text\/html/.test(r.headers.get('content-type') || '') ? r.text() : ''
    }).then(function (html) {
      var old = cardNow()
      if (!html || !old) return
      var doc = new DOMParser().parseFromString(html, 'text/html')
      var got = doc.getElementById('hero-ev')
      if (!got || got.tagName !== 'ASIDE' || !got.classList.contains('ev')) return
      var next = /** @type {HTMLElement} */ (document.importNode(got, true))
      if (stamp(next) && stamp(next) !== stamp(old)) { fresh = true; swap(old, next); staleCard() }
    }).catch(function () {}).then(function () { asking = false; wait = fresh ? POLL_MS : Math.min(wait * 2, POLL_MAX_MS) })
  }

  revealSections()
  staleCard()
  setInterval(staleCard, 15e3)
  var first = cardNow()
  if (!first) return
  // The card plays only for a reader the page opens to at its top: never with reduced motion, for a program, or for a
  // page opened scrolled or at a link to a place on it (mayHold), and only a card with an answer in it.
  if (mayHold && stamp(first)) playCard(first)
  lastAsk = Date.now()
  setInterval(refresh, 15e3)
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh() })
})()
