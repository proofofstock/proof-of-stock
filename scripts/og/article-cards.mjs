// @ts-check
// scripts/og/article-cards.mjs: the link-preview picture of each article (apps/stocks-article-cards.mjs), made in a
// headless Chrome or Edge and kept in the repository: apps/stocks-web/og/articles/<slug>.png and cards.json beside them.
//
//   node scripts/og/article-cards.mjs [slug ...]     all of them, or the ones named (CHROME=/path/to/chrome)
//
// The words come from CARD_TEXT, the drawing from MOTIFS below: one plain picture of the thing, no code, no figures that
// can go stale. apps/article-cards.test.mjs fails when a picture is older than its words or its drawing.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { NO_OS_PASSWORD_PROBE } from '../../apps/demo-browser-launch.mjs'
import { W, H, SAFE_BOTTOM, CARD_DIR, CARD_TEXT } from '../../apps/stocks-article-cards.mjs'

const WEB = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), 'apps', 'stocks-web')
/** @type {Readonly<Record<'ink'|'mid'|'low'|'line'|'blue'|'red'|'green'|'panel', string>>} */
const C = Object.freeze({ ink: '#d5def2', mid: '#7d8aa8', low: '#38445f', line: '#232c40', blue: '#5b93ff', red: '#e8636f', green: '#58c493', panel: '#0c1019' })
/** The engraving's own light: a gradient across the drawing's side of the picture (defined in cardHtml). */
const INK = 'url(#ink)'

export const esc = (/** @type {string} */ s) => String(s).replace(/[&<>"]/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const sha = (/** @type {string|Buffer} */ b) => crypto.createHash('sha256').update(b).digest('hex')

// ── the parts the drawings are made of ─────────────────────────────────────────────────────────────────────────────
const f = (/** @type {number} */ n) => n.toFixed(1)
/** @typedef {[number, number]} Point */
const poly = (/** @type {Point[]} */ pts, close = false) => 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + (close ? 'Z' : '')
/**
 * A security-print rosette: m curves, each a circle whose radius waves n times, turned a little from the one before.
 * @param {number} x @param {number} y @param {number} R
 * @param {{ n?: number, m?: number, a?: number, b?: number, c?: string, w?: number, o?: number }} [opts]
 */
const rosette = (x, y, R, { n = 12, m = 14, a = 0.72, b = 0.26, c = INK, w = 1.3, o = 1 } = {}) => {
  const curves = Array.from({ length: m }, (_, i) => {
    /** @type {Point[]} */
    const p = []
    // Twice the points when the radius waves fast, so the curve stays round.
    for (let d = 0; d < 360; d += n > 16 ? 1.5 : 3) {
      const t = d * Math.PI / 180, r = R * (a + b * Math.cos(n * t + i * 2 * Math.PI / m))
      p.push([x + r * Math.cos(t), y + r * Math.sin(t)])
    }
    return `<path d="${poly(p, true)}"/>`
  })
  return `<g fill="none" stroke="${c}" stroke-width="${w}" opacity="${o}">${curves.join('')}</g>`
}
const rings = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number[]} */ radii, color = C.mid, w = 1.5) => radii.map((r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${color}" stroke-width="${w}"/>`).join('')
/** The rising line at the heart of a seal. */
const chart = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r, /** @type {string} */ color) => `<path d="M${f(x - r * 0.55)} ${f(y + r * 0.3)}L${f(x - r * 0.12)} ${f(y - r * 0.12)}L${f(x + r * 0.12)} ${f(y + r * 0.12)}L${f(x + r * 0.55)} ${f(y - r * 0.36)}" fill="none" stroke="${color}" stroke-width="${f(Math.max(3, r * 0.11))}" stroke-linecap="square"/>`
/** The engraved seal: a rosette between two rings, with the chart on a disc in the middle. */
const seal = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ R, /** @type {{ n: number, m: number, c?: string }} */ opts) => rosette(x, y, R * 0.93, opts) +
  rings(x, y, [R, R * 0.95], opts.c || INK, 2) + `<circle cx="${x}" cy="${y}" r="${R * 0.36}" fill="${C.panel}" stroke="${opts.c || INK}" stroke-width="2"/>` + chart(x, y, R * 0.36, opts.c || C.blue)
/**
 * A small spaced caption. `halo` draws a band of that colour behind the letters, so lines under them do not cut through.
 * @param {number} x @param {number} y @param {string} t
 * @param {{ color?: string, anchor?: 'start'|'middle'|'end', size?: number, halo?: [string, number] }} [opts]
 */
const cap = (x, y, t, { color = C.mid, anchor = 'start', size = 17, halo } = {}) => `<text ${halo ? `paint-order="stroke" stroke="${halo[0]}" stroke-width="${halo[1]}" ` : ''}x="${x}" y="${y}" text-anchor="${anchor}" fill="${color}" style="font:500 ${size}px 'Martian Mono';letter-spacing:1.5px">${esc(t)}</text>`
/**
 * A band of interleaved waves, `length` long and `depth` wide; upright when `vertical`.
 * @param {number} x @param {number} y @param {number} length @param {number} depth
 * @param {{ n: number, m?: number, c?: string, vertical?: boolean }} opts
 */
const wave = (x, y, length, depth, { n, m = 7, c = INK, vertical = false }) => {
  const lines = Array.from({ length: m }, (_, i) => {
    /** @type {Point[]} */
    const p = []
    for (let k = 0; k <= length; k += 3) {
      const v = depth / 2 * Math.sin(2 * Math.PI * n * k / length + i * 2 * Math.PI / m)
      p.push(vertical ? [x + depth / 2 + v, y + k] : [x + k, y + depth / 2 + v])
    }
    return `<path d="${poly(p)}"/>`
  })
  return `<g fill="none" stroke="${c}" stroke-width="1.2">${lines.join('')}</g>`
}
/** The faint horizontal rules behind a graph. */
const rules = () => [124, 223, 322, 421, 520].map((y) => `<path d="M660 ${y}H1150" stroke="${C.line}" stroke-width="1.5"/>`).join('')

// ── the drawings: each inside x 660..1150, y 120..SAFE_BOTTOM ──────────────────────────────────────────────────────
/** @type {Readonly<Record<string, () => string>>} */
export const MOTIFS = Object.freeze({
  // Two seals laid over each other: our answer, and the reader's own.
  overlap: () => `${seal(822, 322, 150, { n: 12, m: 14 })}${seal(1000, 322, 150, { n: 12, m: 14, c: C.blue })}`,
  // A share certificate with an engraved border and an empty line where the holder's name would be.
  certificate: () => `<rect x="668" y="124" width="476" height="396" fill="${C.panel}" stroke="${INK}" stroke-width="2"/>${wave(680, 134, 452, 22, { n: 16 })}${wave(680, 488, 452, 22, { n: 16 })}${wave(678, 146, 352, 22, { n: 12, vertical: true })}${wave(1112, 146, 352, 22, { n: 12, vertical: true })}<rect x="708" y="164" width="396" height="316" fill="${C.panel}" stroke="${C.low}" stroke-width="1.5"/>${rosette(906, 262, 74, { n: 10, m: 12 })}${rings(906, 262, [78])}<circle cx="906" cy="262" r="26" fill="${C.panel}" stroke="${INK}" stroke-width="2"/>${chart(906, 262, 26, C.blue)}${cap(906, 384, 'REGISTERED HOLDER', { anchor: 'middle', size: 18 })}<path d="M756 438H1056" stroke="${C.red}" stroke-width="3" stroke-dasharray="10 8"/>`,
  // A list of nine rows, one of them lit and ticked.
  list: () => Array.from({ length: 9 }, (_, i) => {
    const y = 146 + i * 44
    return i === 4
      ? `<rect x="660" y="${y - 24}" width="490" height="48" fill="#12203f" stroke="${C.blue}" stroke-width="2.5"/><path d="M684 ${y}l9 9 17-19" fill="none" stroke="${C.green}" stroke-width="5"/><path d="M732 ${y}H1010" stroke="${C.ink}" stroke-width="8"/><path d="M1050 ${y}H1126" stroke="${C.blue}" stroke-width="8"/>`
      : `<path d="M660 ${y + 22}H1150" stroke="${C.line}" stroke-width="1.5"/><path d="M732 ${y}H${[960, 1000, 930, 985, 0, 970, 1010, 945, 990][i]}" stroke="${C.low}" stroke-width="7"/><path d="M1050 ${y}H1126" stroke="${C.low}" stroke-width="7"/><path d="M688 ${y}h16" stroke="${C.low}" stroke-width="7"/>`
  }).join(''),
  // One engraved seal and, beside it, three smaller red ones in broken rings.
  lookalikes: () => [[1086, 196, 60], [1100, 330, 60], [1072, 462, 56]].map(([x, y, r]) => `${rosette(x, y, r * 0.92, { n: 7, m: 5, c: C.red, o: 0.75, w: 1.4 })}<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${C.red}" stroke-width="2" stroke-dasharray="7 6"/>`).join('') + seal(826, 326, 174, { n: 14, m: 16 }),
  // Above, thirty separate strokes, one per call; below, one unbroken engraved band.
  ways: () => `${cap(664, 166, 'PER CALL', { color: C.ink, size: 18 })}${Array.from({ length: 30 }, (_, i) => `<rect x="${664 + i * 16.3}" y="186" width="6" height="96" fill="${C.ink}"/>`).join('')}<path d="M660 322H1150" stroke="${C.line}" stroke-width="2"/>${cap(664, 372, '30-DAY KEY', { color: C.blue, size: 18 })}<rect x="664" y="392" width="484" height="96" fill="#12203f" stroke="${C.blue}" stroke-width="3"/>${wave(672, 400, 468, 80, { n: 7, m: 12, c: C.blue })}`,
  // Nine gates in a row and a bolt that has passed the first three.
  gates: () => Array.from({ length: 9 }, (_, i) => {
    const x = 684 + i * 54, on = i < 3, next = i === 3
    const edge = on ? C.green : next ? C.blue : C.low
    return `<rect x="${x - 9}" y="150" width="18" height="344" fill="${C.panel}" stroke="${edge}" stroke-width="${on || next ? 3 : 2}"/><rect x="${x - 9}" y="306" width="18" height="32" fill="${on ? '#0d2a20' : C.panel}" stroke="${edge}" stroke-width="2"/>`
  }).join('') + `<path d="M640 322H834" stroke="${C.ink}" stroke-width="5"/><path d="M834 306v32" stroke="${C.ink}" stroke-width="5"/>${cap(684, 136, '1', { color: C.green, anchor: 'middle' })}${cap(1116, 136, '9', { anchor: 'middle' })}`,
  // A staircase: the shares one token stands for, stepping up. No scale, so no figure to read off it.
  steps: () => {
    const xs = [664, 772, 880, 988, 1096, 1146], ys = [470, 418, 360, 296, 226]
    let d = `M${xs[0]} ${ys[0]}`
    ys.forEach((_, i) => { d += `H${xs[i + 1]}`; if (i < 4) d += `V${ys[i + 1]}` })
    return `${rules()}<path d="${d}V520H664Z" fill="url(#fade)"/>${ys.slice(1).map((y, i) => `<path d="M${xs[i + 1]} ${ys[i]}V520" stroke="${C.low}" stroke-width="2" stroke-dasharray="5 7"/>`).join('')}<path d="${d}" fill="none" stroke="${C.blue}" stroke-width="5"/>${ys.slice(1).map((y, i) => `<circle cx="${xs[i + 1]}" cy="${y}" r="9" fill="${C.panel}" stroke="${C.ink}" stroke-width="4"/>`).join('')}${cap(664, 158, 'SHARES PER TOKEN', { color: C.ink, size: 18 })}`
  },
  // Three plates one above another: the token, the issuer (a broken red outline) and the shares.
  layers: () => {
    const outline = (/** @type {number} */ y) => /** @type {Point[]} */ ([[900, y - 62], [1136, y], [900, y + 62], [664, y]])
    const plate = (/** @type {number} */ y) => `<path d="${poly([[664, y], [900, y + 62], [1136, y], [1136, y + 26], [900, y + 88], [664, y + 26]], true)}" fill="#0a0e17" stroke="${INK}" stroke-width="2"/><path d="${poly(outline(y), true)}" fill="${C.panel}" stroke="${INK}" stroke-width="2"/>`
    // A rosette lying on the plate: drawn round, then pressed to the plate's slant.
    const lying = (/** @type {number} */ y, /** @type {string} */ drawing) => `<g transform="translate(900 ${y}) scale(1 .264)">${drawing}</g>`
    const label = (/** @type {number} */ y, /** @type {string} */ t) => cap(900, y, t, { color: C.ink, anchor: 'middle', size: 20, halo: [C.panel, 12] })
    return `${plate(424)}${lying(424, rosette(0, 0, 120, { n: 16, m: 9, w: 1.6 }))}<path d="${poly(outline(306), true)}" fill="none" stroke="${C.red}" stroke-width="3" stroke-dasharray="11 9"/>${cap(900, 313, 'ISSUER', { color: C.red, anchor: 'middle', size: 20 })}${plate(188)}${lying(188, rosette(0, 0, 150, { n: 12, m: 12, w: 1.6 }))}<path d="M664 214V424M1136 214V424" stroke="${C.low}" stroke-width="2" stroke-dasharray="4 8"/>${label(195, 'TOKEN')}${label(431, 'SHARES')}`
  },
  // Two price lines that part while the market is closed: the share's holds flat, the token's goes on. An invented
  // wave, not a price.
  hours: () => {
    const p = /** @type {Point[]} */ ([])
    for (let x = 664; x <= 1146; x += 6) {
      const u = (x - 664) / 6, v = 38 * Math.sin(u * 0.31) + 22 * Math.sin(u * 0.83 + 1) + 12 * Math.sin(u * 1.9)
      p.push([x, 330 - v * 1.1])
    }
    const before = p.filter(([x]) => x < 812), after = p.filter(([x]) => x > 1010)
    const held = before[before.length - 1][1]
    // While closed the token's line swings to both sides of the share's: neither side is the rule.
    const token = p.map(([x, y]) => /** @type {Point} */ ([x, x < 812 || x > 1010 ? y : y + (held - 330) * 1.2 * Math.sin(Math.PI * (x - 812) / 198)]))
    const line = (/** @type {Point[]} */ pts, /** @type {string} */ color) => `<path d="${poly(pts)}" fill="none" stroke="${color}" stroke-width="4" stroke-linejoin="round"/>`
    return `<rect x="812" y="124" width="198" height="396" fill="#101a30"/>${rules()}<path d="M812 124V520M1010 124V520" stroke="${C.low}" stroke-width="2" stroke-dasharray="6 6"/>${cap(911, 158, 'MARKET CLOSED', { anchor: 'middle', size: 16 })}${line(token, C.blue)}${line([...before, [812, held], [1010, held]], C.ink)}${line(after.map(([x, y], i) => [x, y + (i < 3 ? 0 : 9)]), C.ink)}${cap(666, 158, 'SHARE', { color: C.ink, size: 18 })}${cap(1146, 158, 'TOKEN', { color: C.blue, anchor: 'end', size: 18 })}`
  },
  // A 24-hour dial: a full ring for the agents, a short arc for the exchange's regular session.
  dial: () => {
    const x = 904, y = 322
    /** An arc of the dial, from hour a to hour b of 24. */
    const arc = (/** @type {number} */ r, /** @type {number} */ a, /** @type {number} */ b) => {
      const at = (/** @type {number} */ t) => `${f(x + r * Math.sin(t * Math.PI / 12))} ${f(y - r * Math.cos(t * Math.PI / 12))}`
      return `M${at(a)}A${r} ${r} 0 ${b - a > 12 ? 1 : 0} 1 ${at(b)}`
    }
    const marks = Array.from({ length: 24 }, (_, i) => {
      const t = i * Math.PI / 12, s = Math.sin(t), c = Math.cos(t), inner = i % 6 ? 176 : 166
      return `<path d="M${f(x + s * 184)} ${f(y - c * 184)}L${f(x + s * inner)} ${f(y - c * inner)}" stroke="${i % 6 ? C.low : C.mid}" stroke-width="3"/>`
    }).join('')
    const label = (/** @type {number} */ ly, /** @type {string} */ t, /** @type {string} */ color, /** @type {number} */ size) => cap(x, ly, t, { color, anchor: 'middle', size, halo: ['#07090e', 16] })
    return `${rosette(x, y, 112, { n: 24, m: 8, a: 0.8, b: 0.18, w: 1.1, o: 0.8 })}${rings(x, y, [196, 122], C.low, 2)}${marks}<path d="${arc(196, 0.02, 23.98)}" fill="none" stroke="${C.blue}" stroke-width="7"/><path d="${arc(147, 9.5, 16)}" fill="none" stroke="${C.ink}" stroke-width="16"/>${label(316, 'AGENTS 24 H', C.blue, 17)}${label(344, 'SESSION 6.5 H', C.ink, 15)}`
  },
  // Two addresses as rows of 42 characters; one character of the second differs.
  characters: () => {
    const cells = (/** @type {0|1} */ row) => Array.from({ length: 42 }, (_, i) => {
      const x = 662 + (i % 14) * 35, y = (row ? 346 : 150) + Math.floor(i / 14) * 46, h = 10 + ((i * 37 + 11) % 23)
      const bad = row === 1 && i === 24, tall = (bad ? 39 - h : h) * 0.82
      return `<rect x="${x}" y="${y}" width="27" height="36" fill="${C.panel}" stroke="${bad ? C.red : C.line}" stroke-width="${bad ? 3 : 1.5}"/><rect x="${x + 5}" y="${f(y + 31 - tall)}" width="17" height="${f(tall)}" fill="${bad ? C.red : row ? C.mid : C.blue}"/>`
    }).join('')
    return cap(662, 136, 'ISSUER', { color: C.blue }) + cells(0) + cap(662, 332, 'THIS ONE') + cells(1)
  },
  // A ledger: entries in order, one struck out in red with its correction under it. No count to read as a rate.
  ledger: () => Array.from({ length: 8 }, (_, i) => {
    const y = 150 + i * 50, struck = i === 3
    const entry = i === 4
      ? `<path d="M776 ${y}h300" stroke="${C.ink}" stroke-width="7"/><path d="M1108 ${y}l9 9 17-19" fill="none" stroke="${C.green}" stroke-width="5"/>`
      : `<path d="M776 ${y}h${[280, 320, 250, 310, 0, 270, 330, 240][i]}" stroke="${struck ? '#5a2b36' : C.low}" stroke-width="${struck ? 20 : 7}"/>${struck ? `<path d="M764 ${y}H1098" stroke="${C.red}" stroke-width="4"/>` : ''}`
    return `<path d="M660 ${y + 24}H1150" stroke="${C.line}" stroke-width="1.5"/><path d="M664 ${y}h74" stroke="${struck ? C.red : C.low}" stroke-width="7"/>${entry}`
  }).join('') + `<path d="M756 126V526" stroke="${C.low}" stroke-width="2"/>`,
  // Growth rings, a layer at a time; one of them red, a bad year that stays in the wood.
  growth: () => {
    const ring = (/** @type {number} */ r, /** @type {number} */ i) => {
      const p = /** @type {Point[]} */ ([])
      for (let d = 0; d < 360; d += 3) {
        const t = d * Math.PI / 180, k = 1 + 0.018 * Math.sin(3 * t + i * 0.5) + 0.012 * Math.sin(5 * t + i * 0.9)
        p.push([906 + r * k * Math.cos(t) * 1.12, 324 + r * k * Math.sin(t) * 0.98])
      }
      return p
    }
    return Array.from({ length: 19 }, (_, i) => `<path d="${poly(ring(14 + i * 9.7 + ((i * 5) % 4), i), true)}" fill="none" stroke="${i === 11 ? C.red : i === 18 ? C.blue : INK}" stroke-width="${i === 11 ? 4 : i === 18 ? 5 : [1.4, 2.2, 3.2][(i * 7) % 3]}"/>`).join('')
  },
  // The status code of a payment request, filled with the engraving.
  status402: () => {
    const digits = 'x="904" y="404" text-anchor="middle"', style = 'style="font:700 270px Onest;letter-spacing:-8px"'
    return `<defs><clipPath id="n"><text ${digits} ${style}>402</text></clipPath></defs><g clip-path="url(#n)">${rosette(904, 310, 330, { n: 18, m: 26, a: 0.55, b: 0.42, w: 1.8 })}${rosette(904, 310, 150, { n: 12, m: 16, a: 0.55, b: 0.42, w: 1.8 })}</g><text ${digits} fill="none" stroke="${INK}" stroke-width="3" ${style}>402</text>${cap(904, 462, 'PAYMENT REQUIRED', { color: C.blue, anchor: 'middle', size: 22 })}`
  },
})

const font = (/** @type {string} */ file) => `data:font/woff2;base64,${fs.readFileSync(path.join(WEB, 'fonts', file)).toString('base64')}`

/**
 * One picture as a page.
 * @param {string} slug
 * @returns {string}
 */
export function cardHtml (slug) {
  const card = CARD_TEXT[slug]
  if (!card) throw new Error(`no words for ${slug} in CARD_TEXT (apps/stocks-article-cards.mjs)`)
  const logo = `data:image/svg+xml;base64,${fs.readFileSync(path.join(WEB, 'favicon.svg'), 'utf8').replace(/\r\n/g, '\n').replace(/^[\s\S]*$/, (s) => Buffer.from(s).toString('base64'))}`
  // The words stand in the middle of the room under the header and above SAFE_BOTTOM.
  const step = 74, top = 142 + (SAFE_BOTTOM - 142 - card.lines.length * step) / 2 + 54
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Onest'; font-weight: 400 700; src: url('${font('onest-latin.woff2')}') format('woff2'); }
@font-face { font-family: 'Martian Mono'; font-weight: 300 600; src: url('${font('martian-mono-latin.woff2')}') format('woff2'); }
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { background: linear-gradient(115deg, #0b0f18 0%, #07090e 60%, #080b13 100%); }
  img, svg { position: absolute; }
</style></head><body>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="660" y1="110" x2="1150" y2="530"><stop offset="0" stop-color="#eef3ff"/><stop offset=".5" stop-color="#8fa6d6"/><stop offset="1" stop-color="#4f6aa8"/></linearGradient><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b5fd0" stop-opacity=".38"/><stop offset="1" stop-color="#2b5fd0" stop-opacity="0"/></linearGradient></defs>
  <path d="M64 104H1150" stroke="${C.line}" stroke-width="1.5"/>
  <text x="112" y="76" fill="${C.ink}" style="font:600 23px Onest">Proof of Stock</text>
  ${cap(1150, 75, card.label.toUpperCase(), { anchor: 'end' })}
  ${card.lines.map((l, i) => `<text x="62" y="${top + i * step}" fill="${i < card.quiet ? '#f3f6fc' : '#8ea3cf'}" style="font:600 66px Onest;letter-spacing:-1.8px">${esc(l)}</text>`).join('\n  ')}
  ${MOTIFS[card.motif]()}
</svg>
<img src="${logo}" alt="" style="left:64px;top:46px;width:34px;height:40px">
</body></html>`
}

/** What a picture was made from, as one hash: its whole page. */
export const madeFrom = (/** @type {string} */ slug) => sha(cardHtml(slug))

/** @returns {string} */
function chromePath () {
  if (process.env.CHROME) return process.env.CHROME
  const known = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome']
  return known.find((p) => fs.existsSync(p)) || 'chrome'
}

function main () {
  const slugs = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CARD_TEXT)
  const list = path.join(CARD_DIR, 'cards.json')
  /** @type {Record<string, { from: string, sha256: string }>} */
  const made = fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, 'utf8')) : {}
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-og-'))
  try {
    fs.mkdirSync(CARD_DIR, { recursive: true })
    for (const slug of slugs) {
      const html = cardHtml(slug), page = path.join(tmp, `${slug}.html`), shot = path.join(tmp, `${slug}.png`)
      fs.writeFileSync(page, html)
      // One profile under tmp for the whole run, so the call never hands the URL to a browser already open.
      execFileSync(chromePath(), ['--headless=new', NO_OS_PASSWORD_PROBE, '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--virtual-time-budget=8000', `--user-data-dir=${path.join(tmp, 'profile')}`, `--window-size=${W},${H}`, `--screenshot=${shot}`, pathToFileURL(page).href], { stdio: 'ignore', timeout: 180e3 })
      const st = fs.existsSync(shot) ? fs.statSync(shot) : null
      if (!st || st.size < 1000) throw new Error(`the browser wrote no picture for ${slug}; nothing changed for it`)
      fs.copyFileSync(shot, path.join(CARD_DIR, `${slug}.png`))
      made[slug] = { from: sha(html), sha256: sha(fs.readFileSync(shot)) }
      fs.writeFileSync(list, JSON.stringify(Object.fromEntries(Object.keys(made).sort().map((k) => [k, made[k]])), null, 2) + '\n')
      console.log(`wrote og/articles/${slug}.png`)
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
