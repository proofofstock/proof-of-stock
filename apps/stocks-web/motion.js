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
// The three blocks the page took back on 25.12 (owner: "bring them back and refresh the motion") each play once, as
// they come into view: the comparison under the hero resolves our column row by row beside a scanner's that stands
// still; the price tape above the terminal becomes a seamless loop; this week's look-alikes slide in and their counts
// roll up. Each is whole as the server writes it, and stands so under reduced motion, for a program and without
// script.
//
// ⚠ NO FIGURE OF AN ANSWER IS EVER COUNTED UP OR TICKED (outside review, 23.12). Until then the tokens and the
//   dollars back counted up from 0 in digits laid over the figure, and a reader caught mid-way saw the dollars back
//   well under the final figure: a loss that was never there. A figure here is always the answer's own text, whole,
//   from the first frame it is seen; the motion moves the step it stands in, never its digits. The look-alike block's
//   counts are not an answer's figures: they roll as the strip's counters do (owner, 25.12), from 88% of the number
//   to it in 650 ms, in a copy laid over the count's own text, which stays in the page whole.
// ⚠ TRANSFORM AND OPACITY ONLY, AND NOTHING MOVES THE LAYOUT. Every animation is the browser's own (Web Animations) on
//   transform and opacity. CLS stays 0.
// ⚠ NOTHING MOVES FOR prefers-reduced-motion: the card then stands as written, and a fresh answer is put in at once.
// ⚠ IT ASKS ONLY OUR OWN SERVER, FOR OUR OWN BLOCK: /live-example, only while the tab is shown, at most every POLL_MS,
//   and less often each time nothing has changed (up to POLL_MAX_MS).
//   What comes back is used only when it is that card (aside#hero-ev.ev) and that comparison (div#dry-live.cmp-short),
//   parsed inert, never run. The tape reads /api/overview every minute and the look-alikes /api/impostors every five,
//   both only while the tab is shown, and every value from them is written as text.
(function () {
  'use strict'
  /** How often an open, shown page asks for the card again at first. The server holds one answer for ten minutes. */
  var POLL_MS = 120e3
  /** Each ask that brings nothing new, or fails, doubles the wait, up to this; a new answer brings it back to POLL_MS. */
  var POLL_MAX_MS = 15 * 60e3
  /** The gap between one card row and the next (the comparison table's, before the home cut). */
  var ROW_GAP_MS = 60
  /** The oldest a page may be, in ms from its navigation, for the card's rows to be held for their entrance. */
  var PAINT_HOLD_MS = 400
  /**
   * Where a replay starts on something already drawn (a card painted before this script ran, a block on screen then):
   * dimmed, never blank, so a reader who has seen it is never shown it gone (outside review of #777: a painted card is
   * never blanked). Only what was not yet drawn, or comes into view, is revealed from nothing.
   */
  var REPLAY_FROM = 0.4
  /** How long after the page opens the card's first row comes in: the shield's intro has begun by then. */
  var CARD_DELAY_MS = 250

  if (!window.matchMedia) return
  /** @returns {HTMLElement | null} the hero's card as it stands now (a fresh answer replaces the element) */
  var cardNow = function () { return document.getElementById('hero-ev') }
  var still = window.matchMedia('(prefers-reduced-motion: reduce)')
  var canMove = typeof document.documentElement.animate === 'function' && typeof window.IntersectionObserver === 'function'
  /**
   * Whether the browser may have painted the page before this script ran (it is deferred, so it may have): then the
   * card's rows replay at once instead of after the intro's lead. A paint already noted counts, and so does a page more
   * than PAINT_HOLD_MS old (a paint is noted a frame or two after it is drawn); a browser that keeps no paint timings
   * counts as painted.
   */
  var paintedBefore = !(window.performance && typeof window.performance.getEntriesByType === 'function') ||
    window.performance.getEntriesByType('paint').length > 0 || window.performance.now() > PAINT_HOLD_MS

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
    // The card is above the fold, and it plays for every reader the page opens to at its top, whenever this script ran
    // (25.12: on a cold browser, or a slow phone or line, the deferred script ran after the first paint, and a card that
    // then kept its rows still showed no motion at all, only its ticks). Run before the first paint, its rows wait
    // CARD_DELAY_MS for the shield's intro; run after it, they replay at once, from the first row and from REPLAY_FROM,
    // never blank: the card is already drawn whole (the server wrote it), and the replay moves each row's opacity and
    // transform only, inside the box the layout gave it, so nothing beside it moves.
    var from = paintedBefore ? REPLAY_FROM : 0
    var ticksAt = playRows(card, paintedBefore ? 0 : CARD_DELAY_MS, from)
    all(card, '.ev-ok').forEach(function (m, i) {
      play(m, [{ opacity: from, transform: 'scale(.4)' }, { opacity: 1, transform: 'scale(1.2)', offset: 0.6 }, { opacity: 1, transform: 'none' }], ticksAt + i * 90, 300, 'ease-out')
    })
  }

  /**
   * The card's rows one after another, the table's timings.
   * @param {HTMLElement} card
   * @param {number} lead  when the first row comes in, ms from now
   * @param {number} from  the opacity a row starts at: 0 before the first paint, REPLAY_FROM after it
   * @returns {number} when the last row has come in, ms from now: the ticks pop after it
   */
  function playRows (card, lead, from) {
    /** @type {Element[][]} */
    var rows = []
    var q = card.querySelector('.ev-q'); if (q) rows.push([q])
    all(card, 'dl > dt').forEach(function (dt) { rows.push(dt.nextElementSibling ? [dt, dt.nextElementSibling] : [dt]) })
    var v = card.querySelector('.ev-verdict'); if (v) rows.push([v])
    rows.forEach(function (pair, i) {
      pair.forEach(function (el) { play(el, [{ opacity: from, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], lead + i * ROW_GAP_MS, 260) })
    })
    return lead + rows.length * ROW_GAP_MS + 260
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

  // ── the three blocks the page took back on 25.12 (owner: "bring them back and refresh the motion") ─────────────────
  /** The comparison: the gap between one of our rows resolving and the next, slower than the card's so it reads apart. */
  var CMP_STEP_MS = 320
  /** The pop of a mark, the card's. */
  /** @param {number} from @returns {Keyframe[]} */
  var pop = function (from) { return [{ opacity: from, transform: 'scale(.4)' }, { opacity: 1, transform: 'scale(1.2)', offset: 0.6 }, { opacity: 1, transform: 'none' }] }

  /**
   * The comparison, once, as it comes into view: the scanner's column stands as written, flat; ours resolves row by row
   * (its words slide in from the left, its mark pops), a highlight moving down the table to the row resolving; then the
   * closing line rises. Every element ends where the layout put it, and the figures are the answer's text throughout.
   * @param {HTMLElement} b  div#dry-live
   * @param {number} from  the opacity our column starts at: REPLAY_FROM for a block already drawn on screen, else 0
   * @returns {number} when it has all played, ms from now
   */
  function playCompare (b, from) {
    var frame = /** @type {HTMLElement | null} */ (b.querySelector('.cmp-frame'))
    var rows = /** @type {HTMLElement[]} */ (all(b, '.cmp-vs tbody tr'))
    if (!frame || !rows.length) return 0
    rows.forEach(function (tr, i) {
      var at = i * CMP_STEP_MS
      all(tr, '.cmp-us > :not(.cmp-m)').forEach(function (el) { play(el, [{ opacity: from, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'none' }], at + 90, 300) })
      all(tr, '.cmp-us .cmp-m').forEach(function (m) { play(m, pop(from), at + 200, 320, 'ease-out') })
    })
    var beam = /** @type {HTMLElement | null} */ (frame.querySelector('.cmp-beam'))
    if (beam) {
      var top = frame.getBoundingClientRect().top
      var n = rows.length
      /** @param {HTMLElement} tr */
      var at = function (tr) { var r = tr.getBoundingClientRect(); return 'translateY(' + (r.top - top).toFixed(1) + 'px) scaleY(' + r.height.toFixed(1) + ')' }
      /** @type {Keyframe[]} */
      var frames = [{ opacity: 0, transform: at(rows[0]), offset: 0 }, { opacity: 1, transform: at(rows[0]), offset: 0.25 / n }]
      rows.forEach(function (tr, i) { if (i > 0) frames.push({ opacity: 1, transform: at(tr), offset: i / n, easing: 'cubic-bezier(.3,.7,.3,1)' }) })
      frames.push({ opacity: 1, transform: at(rows[n - 1]), offset: (n - 0.4) / n }, { opacity: 0, transform: at(rows[n - 1]), offset: 1 })
      // Its easing is per step (in the frames), so the whole runs linear in time and each row is reached on its beat.
      play(beam, frames, 0, n * CMP_STEP_MS + 200, 'linear')
    }
    var end = rows.length * CMP_STEP_MS + 200
    play(b.querySelector('.cmp-take'), [{ opacity: from, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], end, 420)
    return end + 420
  }

  /**
   * A count rolls up to its own number once, from 88% of it within 650 ms, as the strip's counters do (owner, 25.12:
   * "numbers roll like the counters"). The count's own text stays in the page, whole, for a screen reader, and keeps its
   * box: only its ink is hidden while a copy laid over it (aria-hidden, out of the flow) rolls, so nothing beside it
   * moves, not by a fraction of a pixel. Under 10 it simply stands.
   * @param {HTMLElement} el  a .look-n with data-n (and data-pre for a prefix such as "$")
   */
  function roll (el) {
    var to = Number(el.getAttribute('data-n'))
    if (!Number.isSafeInteger(to) || to < 10 || typeof window.requestAnimationFrame !== 'function' || el.querySelector('.look-roll')) return
    var pre = el.getAttribute('data-pre') || ''
    var from = Math.round(to * 0.88)
    var over = document.createElement('span')
    over.className = 'look-roll'
    over.setAttribute('aria-hidden', 'true')
    over.textContent = pre + from.toLocaleString('en-US')
    el.appendChild(over)
    el.classList.add('look-rolling')
    var t0 = window.performance.now()
    /** @param {number} t */
    var step = function (t) {
      var p = Math.max(0, Math.min(1, (t - t0) / 650))
      if (p < 1) { over.textContent = pre + Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))).toLocaleString('en-US'); window.requestAnimationFrame(step); return }
      // Done: the copy goes and the count's own ink comes back.
      over.remove()
      el.classList.remove('look-rolling')
    }
    window.requestAnimationFrame(step)
  }

  /**
   * This week's look-alikes, once, as they come into view: the rows slide in from the right one after another and the
   * counts roll up.
   * @param {HTMLElement} look  div#look
   * @param {number} from  the opacity the rows start at: REPLAY_FROM for a block already drawn on screen, else 0
   */
  function playLook (look, from) {
    all(look, '.look-row').forEach(function (li, i) { play(li, [{ opacity: from, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }], i * 90, 380) })
    all(look, '.look-n[data-n]').forEach(function (el) { roll(/** @type {HTMLElement} */ (el)) })
  }

  /**
   * Arms the comparison and the look-alikes: each plays once when enough of it shows (once() above). One already on
   * screen when this runs plays at once, painted or not (25.12: a script that ran after the first paint must not leave
   * the reader with no motion); its boxes are the layout's, so a replay moves nothing beside them.
   */
  function armBlocks () {
    if (!mayHold) return
    var b = document.getElementById('dry-live')
    var table = b ? b.querySelector('.cmp-vs') : null
    // Where each starts is judged now, as the script runs, not when it plays.
    var cmpFrom = table ? drawnFrom(table) : 0
    if (b && table) once(table, b, 'cmp-wait', [{ rootMargin: '0px 0px -120px 0px' }, { threshold: 0.25 }], true, function () { playCompare(/** @type {HTMLElement} */ (b), cmpFrom) })
    var look = document.getElementById('look')
    var lookFrom = look ? drawnFrom(look) : 0
    if (look && look.querySelector('.look-row')) once(look, look, 'look-wait', [{ rootMargin: '0px 0px -80px 0px' }, { threshold: 0.3 }], true, function () { playLook(/** @type {HTMLElement} */ (look), lookFrom) })
  }
  /**
   * Where a block's replay starts, judged as this script runs: one on screen on a page already painted has been seen
   * whole, so it is replayed from REPLAY_FROM; one still below, or on a page not yet painted, is revealed from nothing.
   * @param {Element} el
   */
  function drawnFrom (el) {
    var r = el.getBoundingClientRect()
    return paintedBefore && r.top < window.innerHeight && r.bottom > 0 ? REPLAY_FROM : 0
  }

  // ── the price tape ────────────────────────────────────────────────────────────────────────────────────────────────
  /** The tape's speed: the same pixels per second whatever it carries. */
  var TAPE_PX_PER_S = 40
  /** How often an open, shown page reads the prices again; the values change in place, the motion never restarts. */
  var TAPE_POLL_MS = 60e3
  var GAP_SMALL = 0.005, GAP_WIDE = 0.02

  /** @param {number} x */
  function gapText (x) { var s = (x * 100).toFixed(2); return Number(s) === 0 ? '0.00%' : (x > 0 ? '+' : '') + s + '%' }
  /** @param {number} x */
  function gapClass (x) { var a = Math.abs(x); return a >= GAP_WIDE ? 'gap-l' : a >= GAP_SMALL ? 'gap-m' : 'gap-s' }
  /** @returns {string[]} the chains the page shows: Base alone while the body carries no-rh */
  function shownChains () { return document.body.classList.contains('no-rh') ? ['base'] : ['base', 'robinhood'] }

  /**
   * @typedef {{ chain: string, symbol: string, address: string, premium: number, old: boolean }} TapeItem
   */
  /**
   * The items from /api/overview, by the server's rule (apps/stocks-home-blocks.mjs tapeItemsOf): the chains shown, Base
   * first, each furthest first with those against a too old issuer price after the rest, at most 16.
   * @param {any} o
   * @returns {TapeItem[]}
   */
  function tapeItemsOf (o) {
    /** @type {TapeItem[]} */
    var items = []
    shownChains().forEach(function (c) {
      var rows = o && o.chains && o.chains[c] && Array.isArray(o.chains[c].rows) ? o.chains[c].rows : []
      rows.forEach(function (/** @type {any} */ r) {
        if (!r || typeof r.symbol !== 'string' || !/^[A-Za-z0-9.]{1,16}$/.test(r.symbol) || typeof r.address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(r.address)) return
        if (typeof r.premium !== 'number' || !isFinite(r.premium)) return
        items.push({ chain: c, symbol: r.symbol, address: r.address.toLowerCase(), premium: r.premium, old: r.reference_held === true })
      })
    })
    items.sort(function (a, b) { return (a.chain === 'base' ? 0 : 1) - (b.chain === 'base' ? 0 : 1) || Number(a.old) - Number(b.old) || Math.abs(b.premium) - Math.abs(a.premium) })
    return items.slice(0, 16)
  }

  /**
   * One item, as the server writes it (tapeItemHtml), its text set as text.
   * @param {TapeItem} it
   */
  function tapeItem (it) {
    var a = document.createElement('a')
    var name = it.chain === 'base' ? 'Base' : 'Robinhood Chain'
    a.className = 'tape-item ' + gapClass(it.premium) + (it.old ? ' is-old' : '')
    a.href = '?' + it.chain + '=' + encodeURIComponent(it.symbol)
    a.setAttribute('data-passport', it.chain); a.setAttribute('data-address', it.address); a.setAttribute('data-key', it.chain + ':' + it.address)
    a.title = it.symbol + ' on ' + name + ': on-chain price vs the issuer\'s.' + (it.old ? ' The issuer\'s price is too old to rely on.' : '') + ' Opens its passport.'
    var b = document.createElement('b'); b.textContent = it.symbol
    var v = document.createElement('span'); v.className = 'v'; v.textContent = gapText(it.premium)
    var ch = document.createElement('span'); ch.className = 'tape-ch rh-only'; ch.textContent = it.chain === 'base' ? 'base' : 'rh'
    a.append(b, v)
    if (it.old) { var o = document.createElement('span'); o.className = 'tape-old'; o.textContent = 'old price'; a.append(o) }
    a.append(ch)
    return a
  }

  /**
   * Makes the tape a seamless loop: its group repeated until it is at least as wide as the band (a repeat hidden from
   * readers and the keyboard), then doubled, and the pair moved left by exactly one group's width, at TAPE_PX_PER_S.
   * The loop runs only while the band is on screen and pauses under the pointer (style.css). The keyboard stops it: with
   * the keyboard's focus on an item (:focus-visible, so a click or a tap never moves it) the band is the still row again, scrolled to that item, so its focus ring is in view. A button
   * at the band's end pauses and resumes it, for a reader on a touch screen (WCAG 2.2.2). Under reduced motion, or
   * without the browser's animations, the band stays the still row the server wrote, which scrolls sideways.
   * @param {HTMLElement} band
   * @param {HTMLElement} run
   * @param {number} [at]  where the loop was, 0 to 1, when the group is rebuilt
   */
  function tapeLoop (band, run, at) {
    var group = /** @type {HTMLElement | null} */ (run.querySelector('.tape-group'))
    if (!group || !canMove || still.matches) return
    var track = run.parentElement
    tapePause(band)
    var one = group.getBoundingClientRect().width
    var wide = track ? track.getBoundingClientRect().width : 0
    var items = all(group, '.tape-item')
    for (var k = 0; one > 0 && one < wide + 40 && k < 8; k++) {
      items.forEach(function (it) { var c = /** @type {HTMLElement} */ (it.cloneNode(true)); c.setAttribute('aria-hidden', 'true'); c.tabIndex = -1; group && group.append(c) })
      one = group.getBoundingClientRect().width
    }
    var copy = /** @type {HTMLElement} */ (group.cloneNode(true))
    copy.setAttribute('aria-hidden', 'true'); copy.setAttribute('inert', '')
    all(copy, 'a').forEach(function (a) { /** @type {HTMLElement} */ (a).tabIndex = -1 })
    run.append(copy)
    var dur = Math.max(12, one / TAPE_PX_PER_S)
    run.style.setProperty('--tape-dur', dur.toFixed(1) + 's')
    band.classList.add('is-loop')
    if (at) { var a = run.getAnimations ? run.getAnimations()[0] : null; if (a) a.currentTime = (at % 1) * dur * 1000 }
  }

  /**
   * The band's pause button, put in once, before the loop is measured (it takes its width from the track, not the page):
   * aria-pressed says whether the tape is paused. Hidden under reduced motion, where nothing runs (style.css).
   * @param {HTMLElement} band
   */
  function tapePause (band) {
    if (band.querySelector('.tape-pause')) return
    var btn = document.createElement('button')
    btn.type = 'button'; btn.className = 'tape-pause'
    btn.setAttribute('aria-pressed', 'false'); btn.setAttribute('aria-label', 'Pause the price tape'); btn.title = 'Pause the price tape'
    btn.addEventListener('click', function () {
      var paused = !band.classList.contains('is-paused')
      band.classList.toggle('is-paused', paused)
      btn.setAttribute('aria-pressed', paused ? 'true' : 'false')
    })
    band.append(btn)
  }

  /**
   * Reads the prices again: the same tokens change only their numbers and colours, in place (a changed number flashes
   * once); a different set rebuilds the group where the loop stands, so the tape never jumps back to its start.
   * @param {HTMLElement} band
   * @param {HTMLElement} run
   */
  function tapeRefresh (band, run) {
    if (document.hidden || typeof window.fetch !== 'function') return
    // The chains the page shows only: Base alone under no-rh, as /api/impostors is asked below.
    var chains = shownChains()
    window.fetch(new URL('api/overview' + (chains.length === 1 ? '?chain=' + chains[0] : ''), document.baseURI).href, { headers: { accept: 'application/json' }, credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null }).then(function (o) {
      var items = o ? tapeItemsOf(o) : []
      if (!items.length) return
      var keys = items.map(function (i) { return i.chain + ':' + i.address + (i.old ? ':old' : '') }).sort().join('|')
      var have = all(run, '.tape-group:first-child > .tape-item:not([aria-hidden])').map(function (a) { return (a.getAttribute('data-key') || '') + (a.classList.contains('is-old') ? ':old' : '') }).sort().join('|')
      if (keys === have) {
        items.forEach(function (it) {
          all(run, '[data-key="' + it.chain + ':' + it.address + '"]').forEach(function (a) {
            var v = a.querySelector('.v'), text = gapText(it.premium)
            a.className = 'tape-item ' + gapClass(it.premium) + (it.old ? ' is-old' : '')
            if (v && v.textContent !== text) {
              v.textContent = text
              if (canMove && !still.matches) { v.classList.add('tick'); v.addEventListener('animationend', function () { v && v.classList.remove('tick') }, { once: true }) }
            }
          })
        })
        return
      }
      var anim = run.getAnimations ? run.getAnimations()[0] : null
      var timing = anim && anim.effect ? anim.effect.getComputedTiming() : null
      var at = anim && timing && typeof anim.currentTime === 'number' && typeof timing.duration === 'number' && timing.duration > 0 ? anim.currentTime / timing.duration : 0
      var group = document.createElement('div'); group.className = 'tape-group'
      items.forEach(function (it) { group.append(tapeItem(it)) })
      band.classList.remove('is-loop', 'tape-none')
      run.replaceChildren(group)
      tapeLoop(band, run, at)
    }).catch(function () {})
  }

  /** The tape: looped once it first comes into view, its prices read again every TAPE_POLL_MS while the tab is shown. */
  function tape () {
    var band = /** @type {HTMLElement | null} */ (document.querySelector('.tape'))
    var run = document.getElementById('tape')
    if (!band || !run) return
    var b = band, r = run
    if (typeof window.IntersectionObserver === 'function') {
      var looped = false
      new IntersectionObserver(function (es) {
        var on = es.some(function (e) { return e.isIntersecting })
        if (on && !looped) { looped = true; tapeLoop(b, r) }
        b.classList.toggle('is-on', on)
      }).observe(b)
    }
    // The focus leaving the track (to the band's pause button, or off the band) gives the loop back its start: the track
    // the keyboard scrolled goes back to 0, so the loop resumes with no gap where the scroll stood. Judged a frame later,
    // on where the focus is then: a switch to another window fires focusout with the item still focused, and its scroll
    // must stay, or the item would sit outside the band on return.
    b.addEventListener('focusout', function (e) {
      var to = /** @type {Node | null} */ (e.relatedTarget)
      var track = r.parentElement
      if (!track || (to && track.contains(to))) return
      var tr = track
      window.requestAnimationFrame(function () { if (!tr.contains(document.activeElement)) tr.scrollLeft = 0 })
    })
    setInterval(function () { tapeRefresh(b, r) }, TAPE_POLL_MS)
  }

  // ── this week's look-alikes, read again ───────────────────────────────────────────────────────────────────────────
  /** How often an open, shown page reads the look-alike list again. The list is rebuilt every hour. */
  var LOOK_POLL_MS = 5 * 60e3

  /**
   * @typedef {{ chain: string, address: string, copies: string | null, kind: string | null, at: number }} LookRow
   */
  /** @param {string | null} kind */
  function howWords (kind) {
    return kind === 'registry_name' ? 'by name' : kind === 'ticker' ? 'by ticker' : kind === 'registry_symbol' ? 'by symbol' : kind === 'issuer_name_suffix' ? 'by naming' : kind === 'name_and_symbol' ? 'by name and symbol' : 'by resemblance'
  }
  /** @param {number} s */
  function ageText (s) { return s < 90 ? 'just now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago' }

  /**
   * Writes one row's content, as the server writes it (apps/stocks-home-blocks.mjs lookRowHtml), every word as text.
   * @param {HTMLElement} li
   * @param {LookRow} r
   */
  function lookRowFill (li, r) {
    var a = document.createElement('a')
    a.href = '?chain=' + r.chain + '&address=' + r.address
    a.setAttribute('data-passport', r.chain); a.setAttribute('data-address', r.address)
    var what = document.createElement('span'); what.className = 'look-what'
    var b = document.createElement('b'); b.textContent = r.copies || 'the issuer\'s naming'
    var how = document.createElement('span'); how.className = 'look-how'; how.textContent = howWords(r.kind)
    what.append('copies ', b, ' ', how)
    var code = document.createElement('code'); code.className = 'look-addr'; code.textContent = r.address.slice(0, 6) + '\u2026' + r.address.slice(-4)
    var when = document.createElement('span'); when.className = 'look-when'
    var ch = document.createElement('span'); ch.className = 'rh-only look-ch'; ch.textContent = (r.chain === 'base' ? 'Base' : 'Robinhood Chain') + ' \u00b7 '
    var t = document.createElement('time'); t.dateTime = new Date(r.at).toISOString(); t.textContent = ageText(Math.max(0, Math.round((Date.now() - r.at) / 1000)))
    when.append(ch, t)
    a.append(what, code, when)
    li.setAttribute('data-key', r.chain + ':' + r.address)
    li.replaceChildren(a)
  }

  /**
   * Reads the list again. Rows first seen since the newest shown come in at the top and push the others down, the count
   * of rows unchanged, so the list keeps its height: each row's box stays and its content moves (a new one slides in
   * from the right, the others drop in from the row above). The week's count follows. Nothing is added to a block that
   * showed no rows, and nothing else of it is rewritten.
   * @param {HTMLElement} look
   */
  function lookRefresh (look) {
    var list = look.querySelector('.look-rows')
    if (!list || document.hidden || typeof window.fetch !== 'function') return
    var chains = shownChains()
    var q = chains.length === 1 ? '?chain=' + chains[0] + '&limit=50' : '?limit=50'
    window.fetch(new URL('api/impostors' + q, document.baseURI).href, { headers: { accept: 'application/json' }, credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null }).then(function (o) {
      if (!o || !o.chains || !list) return
      var from = Date.now() - 7 * 86400e3
      /** @type {LookRow[]} */
      var got = []
      var week = 0, ok = true
      chains.forEach(function (c) {
        var ch = o.chains[c]
        if (!ch || ch.error || !Array.isArray(ch.items)) { ok = false; return }
        if (typeof ch.new_last_7_days === 'number') week += ch.new_last_7_days
        ch.items.forEach(function (/** @type {any} */ i) {
          var at = typeof i.first_seen_at === 'string' ? Date.parse(i.first_seen_at) : NaN
          if (!isFinite(at) || at < from || typeof i.address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(i.address)) return
          var sym = /** @param {unknown} s */ function (s) { return typeof s === 'string' && /^[A-Za-z0-9.]{1,16}$/.test(s) ? s : null }
          got.push({ chain: c, address: i.address.toLowerCase(), copies: sym(i.registry_symbol) || sym(i.ticker), kind: typeof i.kind === 'string' ? i.kind : null, at: at })
        })
      })
      if (!ok) return
      got.sort(function (a, b) { return b.at - a.at })
      var lis = /** @type {HTMLElement[]} */ (all(list, '.look-row'))
      var shown = lis.map(function (li) { return li.getAttribute('data-key') || '' })
      var newest = lis.length ? Date.parse((lis[0].querySelector('time') || { getAttribute: function () { return '' } }).getAttribute('datetime') || '') : NaN
      var fresh = got.filter(function (r) { return shown.indexOf(r.chain + ':' + r.address) < 0 && (!isFinite(newest) || r.at > newest) })
      if (!fresh.length) return
      var next = got.slice(0, lis.length)
      var moves = canMove && !still.matches
      lis.forEach(function (li, i) {
        var r = next[i]
        if (!r) return
        var isNew = shown.indexOf(r.chain + ':' + r.address) < 0
        lookRowFill(li, r)
        if (moves) play(li, isNew ? [{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }] : [{ opacity: 0.4, transform: 'translateY(-60%)' }, { opacity: 1, transform: 'none' }], i * 70, 380)
      })
      var wk = /** @type {HTMLElement | null} */ (look.querySelector('.look-sum .look-n:last-of-type'))
      if (wk && week > 0 && String(week) !== wk.getAttribute('data-n')) { wk.setAttribute('data-n', String(week)); wk.textContent = week.toLocaleString('en-US') }
    }).catch(function () {})
  }

  /** The look-alikes, read again every LOOK_POLL_MS while the tab is shown. */
  function lookLive () {
    var look = document.getElementById('look')
    if (!look || !look.querySelector('.look-row')) return
    var l = look
    setInterval(function () { lookRefresh(l) }, LOOK_POLL_MS)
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
   * the comparison and then the card from the same answer: the card is taken when its time is new, and the comparison
   * with it, put in as it stands (it played once already; a fresh answer is not played again).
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
      if (stamp(next) && stamp(next) !== stamp(old)) {
        fresh = true; swap(old, next); staleCard()
        var cmp = doc.getElementById('dry-live'), mine = document.getElementById('dry-live')
        if (cmp && mine && mine.parentNode && cmp.tagName === 'DIV' && cmp.classList.contains('cmp-short')) mine.parentNode.replaceChild(document.importNode(cmp, true), mine)
      }
    }).catch(function () {}).then(function () { asking = false; wait = fresh ? POLL_MS : Math.min(wait * 2, POLL_MAX_MS) })
  }

  revealSections()
  armBlocks()
  tape()
  lookLive()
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
