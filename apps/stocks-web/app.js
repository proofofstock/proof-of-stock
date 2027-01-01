// apps/stocks-web/app.js: what the home page does besides its terminal (terminal-next.js): the hero card's exam figure and
// shield, the copy buttons, the footer's Status dot, jumps to a section, the bar's Connect button, the counts' roll and
// the comparison's proof chips. Every value goes into the page as TEXT (textContent), never as HTML.

'use strict'
;(function () {
  const $ = (s) => document.querySelector(s)
  async function api (path) {
    const r = await fetch(path, { headers: { accept: 'application/json' } })
    // A refusal's body is read too: left unread, the browser holds the request open.
    if (!r.ok) { await r.text().catch(() => ''); throw new Error('not read') }
    return r.json()
  }

  const EXAM_MAX_AGE_S = 36 * 3600
  const shortDay = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const fresh = (e) => e && typeof e.age_s === 'number' && e.age_s <= EXAM_MAX_AGE_S
  // The exam's figure in the hero card's Proof (the home cut, owner 24.12: it was a chip in the footer). The card carries
  // the link and a hidden place for the figure (apps/stocks-hero-card.mjs); it shows only while a report is fresh. A card
  // motion.js puts in later carries the figure over from the one it replaces; a card that had no place for it (the
  // fallback before the first answer) is asked again when motion.js says a new card is in (the pos:card event).
  /**
   * Fills the exam's figure into the hero card's Proof from our own api/exam, or keeps it hidden when no report is fresh.
   * @returns {Promise<void>}
   */
  async function examProof () {
    const el = $('#hero-ev .ev-exam')
    if (!el) return
    let e = null
    try { e = await api('api/exam') } catch (_) { /* hidden below */ }
    // The card may have been renewed while the exam was asked for: write into the one on the page now.
    const now = $('#hero-ev .ev-exam') || el
    if (!fresh(e)) { now.hidden = true; return }
    // Plain when nothing failed and every token got an answer; refusals of new listings the site holds until checked on
    // chain are the site answering as designed, so they are named ("· 11 held") and do not mark it amber (miss).
    const ok = e.clean === true || (e.failures_total === 0 && e.passed === e.total)
    now.querySelector('.ev-exam-n').textContent = e.passed + '/' + e.total + (e.held > 0 ? ' \u00b7 ' + e.held + ' held' : '')
    now.classList.toggle('miss', !ok)
    now.title = `Daily public exam, ${shortDay(e.day)} (${e.day}): ${e.total} tokens with answers known from the issuers, ${e.failures_total} failure${e.failures_total === 1 ? '' : 's'}${e.metrics.refused ? `, ${e.metrics.refused} refused` : ''}. Opens the reports on GitHub.`
    now.hidden = false
  }
  // The footer's Status dot: green when every part is on schedule, amber when one is late, red when one stopped.
  async function statusDot () {
    const dot = $('#foot-status .foot-dot')
    if (!dot) return
    let st
    try { st = await api('api/status') } catch (_) { return /* the dot is decoration */ }
    // A chain's entry is the object that carries registry_records; anything else is not a chain (20.11).
    const chains = Object.values(st || {}).filter((v) => v && typeof v === 'object' && 'registry_records' in v)
    const late = chains.some((c) => c.newest_reading_age_s == null || c.newest_reading_age_s > 1800 || c.registry_age_s == null || c.registry_age_s > 600)
    const down = chains.some((c) => c.newest_reading_age_s == null || c.newest_reading_age_s > 3600 || c.registry_records == null)
    dot.classList.add(down ? 'down' : late ? 'late' : 'ok')
  }

  // ---------- wiring ----------
  document.addEventListener('DOMContentLoaded', () => {
    for (const copy of document.querySelectorAll('[data-copy]')) {
      const label = copy.textContent
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText($('#' + copy.dataset.copy).textContent); copy.textContent = 'copied' } catch (_) { copy.textContent = 'select & copy' }
        setTimeout(() => { copy.textContent = label }, 1600)
      })
    }
    statusDot()
    examProof()
    setInterval(() => { if (!document.hidden) examProof() }, 30 * 60e3)
    // A fresh card (motion.js) with a hidden exam line, as the first live card after the fallback is: fill it now, not at
    // the next half hour.
    document.addEventListener('pos:card', () => { const x = $('#hero-ev .ev-exam'); if (x && x.hidden) examProof() })
  })
})()

// ---------- the hero's shield ----------
// Alive (owner, 24.11): the shield turns a few degrees toward the pointer and eases back when it leaves; with no pointer
// it sways very slowly. On a phone it follows the tilt of the device only where the browser gives that without asking
// (an iPhone would ask for a permission, so there it only sways). With reduced motion nothing here runs at all and the
// shield stays still. The script only writes --nx and --ny on the shield; style.css turns them into the tilt, the
// glare, the edge and the shadow; the shield turns as one piece. It runs only while the shield is on screen.
;(function () {
  function shieldMotion(el, win) {
    const mq = el && win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null
    if (!mq || mq.matches) return null
    const clamp = (v) => (v < -1 ? -1 : v > 1 ? 1 : v)
    const area = (el.closest && el.closest('.hero')) || el
    let x = 0, y = 0, aim = null, tilt = null, base = null, raf = 0, last = 0, onScreen = true, running = false
    // Every write of --nx/--ny restyles and repaints the shield's filtered shadow. Following a pointer or a tilt needs
    // every frame; the idle sway moves a fraction of a degree per frame, so it writes at most every SWAY_MS: a quarter
    // of the work, and the eye sees the same slow turn (measured 08.12, site speed: the sway alone kept the page busy).
    const SWAY_MS = 66
    const frame = (t) => {
      raf = 0
      if (!running) return
      if (!aim && !tilt && last && t - last < SWAY_MS) { if (onScreen && !win.document.hidden) raf = win.requestAnimationFrame(frame); return }
      const dt = last ? Math.min(t - last, 64) : 16
      last = t
      // The sway: about nine seconds side to side, a slower nod, three degrees at most. A pointer or the device wins.
      const sway = { x: Math.sin(t / 1450) * 0.38, y: Math.sin(t / 2300) * 0.16 }
      const goal = aim || (tilt ? { x: tilt.x + sway.x * 0.3, y: tilt.y + sway.y * 0.3 } : sway)
      const k = 1 - Math.exp(-dt / (aim ? 140 : 420))
      x += (goal.x - x) * k
      y += (goal.y - y) * k
      el.style.setProperty('--nx', x.toFixed(4))
      el.style.setProperty('--ny', y.toFixed(4))
      if (onScreen && !win.document.hidden) raf = win.requestAnimationFrame(frame)
    }
    const wake = () => { if (running && !raf && onScreen && !win.document.hidden) { last = 0; raf = win.requestAnimationFrame(frame) } }
    const move = (e) => {
      if (e.pointerType === 'touch') return
      const r = el.getBoundingClientRect()
      aim = { x: clamp((e.clientX - (r.left + r.width / 2)) / 380), y: clamp((e.clientY - (r.top + r.height / 2)) / 260) }
      wake()
    }
    const leave = () => { aim = null }
    // Device tilt, measured from how the phone is held: the rest angle follows it slowly, so a new grip recentres.
    const orient = (e) => {
      if (e.beta == null || e.gamma == null) return
      if (!base) base = { b: e.beta, g: e.gamma }
      base.b += (e.beta - base.b) * 0.01
      base.g += (e.gamma - base.g) * 0.01
      tilt = { x: clamp((e.gamma - base.g) / 18), y: clamp((e.beta - base.b) / 18) }
    }
    const DO = win.DeviceOrientationEvent
    const sensor = !!DO && typeof DO.requestPermission !== 'function' && win.matchMedia('(pointer: coarse)').matches
    const io = win.IntersectionObserver ? new win.IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; wake() }) : null
    const start = () => {
      if (running) return
      running = true
      area.addEventListener('pointermove', move)
      area.addEventListener('pointerleave', leave)
      if (sensor) win.addEventListener('deviceorientation', orient)
      if (io) io.observe(el)
      win.document.addEventListener('visibilitychange', wake)
      wake()
    }
    const stop = () => {
      running = false
      area.removeEventListener('pointermove', move)
      area.removeEventListener('pointerleave', leave)
      win.removeEventListener('deviceorientation', orient)
      if (io) io.disconnect()
      win.document.removeEventListener('visibilitychange', wake)
      if (raf) win.cancelAnimationFrame(raf)
      raf = 0; aim = tilt = base = null; x = y = 0
      el.style.removeProperty('--nx')
      el.style.removeProperty('--ny')
    }
    // The setting can change while the page is open: turning reduced motion on stops the shield at once.
    if (mq.addEventListener) mq.addEventListener('change', (e) => (e.matches ? stop() : start()))
    start()
    return { stop }
  }
  // The intro (owner, 07.12): the shield runs its check, a beam, a tick, the band again. Once in a visit (the tab's
  // session), on this page only, and never with reduced motion. style.css does the drawing under the class pos-intro;
  // this only names the moment. The mark is in the markup and stays on screen throughout: the intro adds motion over
  // it and never hides it, so whenever this script arrives the reader has had the whole mark since the first paint
  // (owner, 08.12).
  function shieldIntro(el, win) {
    const svg = el && el.querySelector ? el.querySelector('.shield-3d') : null
    const mq = svg && win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null
    if (!mq || mq.matches) return false
    let store = null
    try { store = win.sessionStorage; if (store.getItem('pos-intro')) return false } catch (e) { return false }
    const play = () => {
      try { store.setItem('pos-intro', '1') } catch (e) { return }
      svg.classList.add('pos-intro')
      win.setTimeout(() => svg.classList.remove('pos-intro'), 2000)
    }
    const doc = win.document
    if (!doc.hidden) play()
    else {
      const seen = () => { if (!doc.hidden) { doc.removeEventListener('visibilitychange', seen); play() } }
      doc.addEventListener('visibilitychange', seen)
    }
    return true
  }
  shieldMotion(document.querySelector('.hero-shield'), window)
  shieldIntro(document.querySelector('.hero-shield'), window)
})()

// ---------- jumps to a section ----------
// A link to /#mcp, #faq or any other id on the landing lands with the section right under the site bar (owner, 30.11:
// "#mcp does not take you where it should"). The browser's own jump happens before the script has drawn the blocks
// above (the terminal opening, the fonts), and they can then grow; a smooth scroll aims at
// where the section was when it started. So: every jump is measured against the bar, and while the page is still being
// drawn the target is put back under it each time the page changes height, until the reader scrolls, taps or types
// themselves, or a few seconds pass. A link on the page to a section here is handled the same way, from the first click.
;(function () {
  function landingAnchors(win, opts) {
    // Old links to sections that are now pages of their own (home cuts, 16.12; hero C, 23.12; 24.12). A stub on the page
    // keeps the old id and names the page in data-moved (#pay, and the methodology's old questions since 24.12); an id
    // the page no longer has is sent on from here: #how to how it works, #checks to what we check (the methodology), #pay
    // to how to pay. The blocks the home cut took and 25.12 brought back (#dry-run, #compare, #dry-live, #tape, #findings)
    // carry their old ids again, and land there.
    const MOVED = { how: 'docs/explanation/how-it-works.md', checks: 'docs/explanation/methodology.md', pay: 'docs/how-to/pay-per-call.md' }
    const o = Object.assign({ settleMs: 10000, gap: 12 }, opts)
    const doc = win.document, root = doc.documentElement
    const reduce = Boolean(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches)
    // The bar is sticky on a desktop (one row or two) and scrolls away on a phone: only a sticky bar covers a section.
    const offset = () => {
      const bar = doc.querySelector('.site-bar')
      const pos = bar ? win.getComputedStyle(bar).position : ''
      return (pos === 'sticky' || pos === 'fixed' ? Math.round(bar.getBoundingClientRect().height) : 0) + o.gap
    }
    const pad = () => { root.style.scrollPaddingTop = offset() + 'px' }
    // The element a hash names; a hidden one (#agent-apps before the apps arrive) stands for the section around it.
    const target = (hash) => {
      let id = ''
      try { id = decodeURIComponent(String(hash || '').replace(/^#/, '')) } catch { return null }
      const el = id ? doc.getElementById(id) : null
      if (!el) return null
      return el.closest('[hidden]') ? (el.parentElement && el.parentElement.closest('section[id]:not([hidden])')) || null : el
    }
    const yOf = (el) => Math.max(0, Math.round(win.scrollY + el.getBoundingClientRect().top - offset()))
    // Instant whatever html's scroll-behavior says: a correction must not start an animation of its own.
    const jump = (y) => {
      const was = root.style.scrollBehavior
      root.style.scrollBehavior = 'auto'
      win.scrollTo(0, y)
      root.style.scrollBehavior = was
    }
    let hold = null, tick = 0 // hold: { hash, until, smooth }
    const release = () => { hold = null; if (tick) { win.clearInterval(tick); tick = 0 } }
    const keep = () => {
      if (!hold || hold.smooth) return
      if (Date.now() > hold.until || win.location.hash !== hold.hash) return release()
      const el = target(hold.hash)
      if (el && Math.abs(el.getBoundingClientRect().top - offset()) > 2) jump(yOf(el))
    }
    // Besides every change of height, a look a few times a second: until the page has loaded the browser keeps
    // re-applying its own jump (for a section still hidden, to the top of the page) over ours.
    const holdOn = (hash) => {
      hold = { hash, until: Date.now() + o.settleMs, smooth: false }
      if (!tick) tick = win.setInterval(keep, 250)
    }
    const go = (hash, smooth) => {
      const el = target(hash)
      holdOn(hash)
      if (!el) return false // a section not shown yet: keep() lands it once it is there
      pad()
      if (smooth && !reduce) {
        // The animation aims where the section is now; when it ends, keep() puts it where the section has got to.
        hold.smooth = true
        win.scrollTo({ top: yOf(el), behavior: 'smooth' })
        const done = () => { if (hold && hold.smooth) { hold.smooth = false; keep() } }
        if ('onscrollend' in win) win.addEventListener('scrollend', done, { once: true })
        win.setTimeout(done, 900)
      } else jump(yOf(el))
      return true
    }
    // The reader takes over: no more corrections.
    for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown']) win.addEventListener(ev, release, { passive: true, capture: true })
    // The page changes height while it is drawn: put the target back each time (keep() waits out an animation).
    const changed = () => keep()
    if (win.ResizeObserver && doc.body) new win.ResizeObserver(changed).observe(doc.body)
    win.addEventListener('load', changed)
    win.addEventListener('resize', () => { pad(); changed() })
    win.addEventListener('hashchange', () => go(win.location.hash, false))
    // A link to a section of this very page: the same jump, recorded in the address so it can be shared.
    doc.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = e.target && e.target.closest ? e.target.closest('a[href*="#"]') : null
      if (!a || (a.target && a.target !== '_self')) return
      let u
      try { u = new URL(a.getAttribute('href'), win.location.href) } catch { return }
      const here = win.location
      if (u.origin !== here.origin || u.pathname !== here.pathname || u.search !== here.search || !u.hash || !target(u.hash)) return
      e.preventDefault()
      if (u.hash !== here.hash) win.history.pushState(null, '', u.hash)
      go(u.hash, true)
    })
    pad()
    // A section that left the landing for a page of its own: its old link opens that page.
    const named = target(win.location.hash)
    // Only the list's own keys: #constructor, #toString or #__proto__ must never reach an inherited value (review of #570).
    const key = String(win.location.hash || '').replace(/^#/, '')
    const moved = (named && named.getAttribute && named.getAttribute('data-moved')) || (!named && Object.prototype.hasOwnProperty.call(MOVED, key) && MOVED[key])
    if (moved) { win.location.replace(new URL(moved, doc.baseURI).href); return { go, offset, target } }
    if (win.location.hash) {
      // History restored a position of the reader's own: leave it.
      const nav = win.performance && win.performance.getEntriesByType ? win.performance.getEntriesByType('navigation')[0] : null
      if (!(nav && nav.type === 'back_forward')) go(win.location.hash, false)
    }
    return { go, offset, target }
  }
  landingAnchors(window)
})()

// ---------- the bar's Connect button on the landing ----------
// The hero has its own "Connect your agent" (owner, 24.12: the first screen showed it twice). The bar's (#site-cta,
// apps/stocks-nav.mjs) keeps its place in the bar and is hidden by visibility only, so nothing moves, while the hero's
// (#hero-cta) is on screen or below it; once that one has scrolled up out of view, the bar's shows. Hidden, it is out of
// the tab order and the accessibility tree. Without script, or without IntersectionObserver, it simply shows.
;(function () {
  /**
   * Shows the bar's Connect only once the hero's own has scrolled above the screen.
   * @param {Window} win
   * @returns {boolean} false when the page has no such pair of buttons or no IntersectionObserver (the button then shows)
   */
  function laterCta(win) {
    const doc = win.document
    const top = doc.getElementById('site-cta'), hero = doc.getElementById('hero-cta')
    if (!top || !hero || !win.IntersectionObserver) return false
    const show = (on) => {
      top.classList.toggle('is-off', !on)
      if (on) { top.removeAttribute('aria-hidden'); top.removeAttribute('tabindex') } else { top.setAttribute('aria-hidden', 'true'); top.setAttribute('tabindex', '-1') }
    }
    // Shown only once the hero's button is above the screen: the first answer is read now, not at the observer's first word.
    const passed = (r) => r.bottom <= 0
    show(passed(hero.getBoundingClientRect()))
    new win.IntersectionObserver((es) => { const e = es[es.length - 1]; show(!e.isIntersecting && passed(e.boundingClientRect)) }).observe(hero)
    return true
  }
  laterCta(window)
})()

// ---------- the trust strip's count-up ----------
// The numbers under the hero are in the markup as the server wrote them (apps/stocks-trust-strip.mjs): this only rolls
// each up to its own number once, quickly (owner, 24.12: a roll from zero showed 2,959 for 23,268 for seconds, so a quick
// look or a screenshot read a wrong number). It starts at 88% of the number and lands on it within 650 ms. A count not on
// screen when the page loads is never rolled: the number simply stands, as it does under prefers-reduced-motion, without
// IntersectionObserver and without script. Only the digits change; the width is held at the final number's, so nothing
// around it moves.
;(function () {
  function trustCountUp(win, opts) {
    const o = Object.assign({ ms: 650, from: 0.88 }, opts)
    const doc = win.document
    const els = Array.prototype.slice.call(doc.querySelectorAll('.trust .ts-n[data-n]'))
    if (!els.length || !win.IntersectionObserver || !win.requestAnimationFrame) return false
    if (win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
    const fmt = (n) => n.toLocaleString('en-US')
    // Each number rolls at most once: a second entry for it can never take a partial figure for its final text.
    const done = new WeakSet()
    const run = (el) => {
      if (done.has(el)) return
      done.add(el)
      const to = Number(el.getAttribute('data-n'))
      if (!Number.isSafeInteger(to) || to < 10) return
      const final = el.textContent
      const from = Math.round(to * o.from)
      el.style.minWidth = final.length + 'ch'
      el.textContent = fmt(from)
      // Timed from the first figure shown, not the first frame, so a slow first frame cannot stretch the roll.
      const t0 = win.performance.now()
      const step = (t) => {
        const p = Math.max(0, Math.min(1, (t - t0) / o.ms))
        el.textContent = p < 1 ? fmt(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)))) : final
        if (p < 1) win.requestAnimationFrame(step)
      }
      win.requestAnimationFrame(step)
    }
    // The observer's first word on each number is where it stands at load: on screen, it rolls; off screen, it stands.
    const io = new win.IntersectionObserver((es) => {
      for (const e of es) { io.unobserve(e.target); if (e.isIntersecting) run(e.target) }
    }, { threshold: 0.5 })
    els.forEach((el) => io.observe(el))
    return true
  }
  trustCountUp(window)

  // The side-by-side's proof chips (apps/stocks-dry-run.mjs chip): a hash is shown cut in the middle; a click, Enter or
  // Space opens it whole, closes it again, and on opening copies it. The whole value is in the button's name either way.
  document.addEventListener('click', (ev) => {
    const b = ev.target instanceof Element ? ev.target.closest('.cmp-hash') : null
    if (!b) return
    const open = b.getAttribute('aria-expanded') !== 'true'
    b.setAttribute('aria-expanded', String(open))
    if (!open || !navigator.clipboard) return
    const v = b.querySelector('.cmp-hash-v')
    navigator.clipboard.writeText(v ? v.textContent : '').then(() => {
      b.setAttribute('data-copied', '')
      setTimeout(() => b.removeAttribute('data-copied'), 1200)
    }, () => {})
  })
})()
