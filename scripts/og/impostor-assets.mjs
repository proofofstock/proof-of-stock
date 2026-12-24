// scripts/og/impostor-assets.mjs: the fixed half of the Impostor Report's link-preview pictures
// (apps/stocks-impostor-card.mjs), made once in a headless Chrome or Edge and kept in the repository:
//
//   apps/stocks-web/og/impostor-case.png    the case card's background: frames, labels, the logo, the stamp
//   apps/stocks-web/og/impostor-report.png  the report card's background
//   apps/stocks-web/og/glyphs.png + .json   every character the server may write, in the site's own typefaces
//
// Neither background holds a figure, a ticker or a date: the server writes those. Both are drawn from LAYOUT and STYLES
// in apps/stocks-impostor-card.mjs, so a change there is a run of this script, not two edits that can drift apart.
//
//   node scripts/og/impostor-assets.mjs            (CHROME=/path/to/chrome to choose the browser)
//
// The HTML it photographs is written to a temporary folder and removed; the fonts go in as data: URLs, so the browser
// reads nothing but those files.

import { NO_OS_PASSWORD_PROBE } from '../../apps/demo-browser-launch.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { W, H, COLOURS, STYLES, LAYOUT, panelBoxes, statBoxes, CASE_LABELS, STAT_LABELS, ASSET_DIR } from '../../apps/stocks-impostor-card.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const WEB = path.join(ROOT, 'apps', 'stocks-web')

function chromePath () {
  if (process.env.CHROME) return process.env.CHROME
  const known = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome']
  return known.find((p) => fs.existsSync(p)) || 'chrome'
}

const font = (file) => `data:font/woff2;base64,${fs.readFileSync(path.join(WEB, 'fonts', file)).toString('base64')}`
const FACES = `
@font-face { font-family: 'Onest'; font-weight: 400 700; src: url('${font('onest-latin.woff2')}') format('woff2'); }
@font-face { font-family: 'Martian Mono'; font-weight: 300 600; src: url('${font('martian-mono-latin.woff2')}') format('woff2'); }`
const LOGO = `data:image/svg+xml;base64,${fs.readFileSync(path.join(WEB, 'favicon.svg')).toString('base64')}`
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const C = COLOURS
const caps = STYLES.caps
const px = (n) => `${n}px`

/**
 * The background both cards share: the field, the red rule, the header and the footer. `texts` are the static words,
 * drawn as SVG text so that y is the baseline exactly, as it is for the text the server writes.
 */
function frame (boxes, texts) {
  const { pad, header: h, footer: f } = LAYOUT
  const all = [
    { x: pad + 44, y: h.baseline, style: 'caps', fill: C.text, spans: [['PROOF OF STOCK', C.text], ['  /  ', C.faint], ['IMPOSTOR REPORT', C.bad]] },
    { x: pad, y: f.baseline, text: 'Check the contract, not the name.', css: '400 21px Onest', fill: C.dim },
    ...texts,
  ]
  const svgText = (t) => `<text x="${t.x}" y="${t.y}"${t.anchor ? ` text-anchor="${t.anchor}"` : ''}${t.rotate ? ` transform="rotate(${t.rotate} ${t.x} ${t.y})"` : ''} fill="${t.fill}" style="font: ${(t.style === 'caps' ? caps.font : t.css).replace(/"/g, "'")}; letter-spacing: ${t.style === 'caps' ? caps.spacing : t.spacing || '0px'}; white-space: pre">${t.spans ? t.spans.map(([x, c]) => `<tspan fill="${c}">${esc(x)}</tspan>`).join('') : esc(t.text)}</text>`
  return `<!doctype html><html><head><meta charset="utf-8"><style>${FACES}
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { position: relative; background: ${C.bg}; }
  .grid { position: absolute; inset: 0; background-image: linear-gradient(#ffffff07 1px, transparent 1px), linear-gradient(90deg, #ffffff07 1px, transparent 1px); background-size: 40px 40px; background-position: -1px -1px; }
  .glow { position: absolute; border-radius: 50%; filter: blur(100px); }
  .glow.r { width: 560px; height: 360px; right: -160px; top: -170px; background: ${C.bad}30; }
  .glow.b { width: 620px; height: 380px; left: -220px; bottom: -240px; background: #0052ff38; }
  .abs { position: absolute; box-sizing: border-box; }
  .rule { position: absolute; left: 0; right: 0; height: 1px; background: ${C.line}; }
  svg { position: absolute; left: 0; top: 0; }
</style></head><body>
<div class="grid"></div><div class="glow r"></div><div class="glow b"></div>
<div class="abs" style="left:0;right:0;top:0;height:4px;background:${C.bad}"></div>
<img class="abs" src="${LOGO}" alt="" style="left:${pad}px;top:${h.baseline - 26}px;width:30px;height:35px">
<div class="rule" style="top:${h.h}px"></div>
${boxes}
<div class="rule" style="top:${f.rule}px"></div>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${all.map(svgText).join('')}</svg>
</body></html>`
}

function caseHtml () {
  const L = LAYOUT.case, p = L.panels, s = L.stamp
  const [left, right] = panelBoxes()
  const boxes = [], texts = []
  for (const [b, side] of [[left, 'left'], [right, 'right']]) {
    const colour = side === 'left' ? C.bad : C.ok
    boxes.push(`<div class="abs" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;border:1px solid ${C.line};border-top:3px solid ${colour};border-radius:14px;background:${C.panel}e6"></div>`)
    texts.push({ x: b.x + p.labelDx, y: b.y + 44, text: side === 'left' ? '×  LOOK-ALIKE' : '✓  ISSUER’S TOKEN', style: 'caps', fill: colour })
    CASE_LABELS[side].forEach((l, i) => {
      texts.push({ x: b.x + p.labelDx, y: p.rows[i], text: l.toUpperCase(), style: 'caps', fill: C.faint })
      if (i) boxes.push(`<div class="rule" style="left:${b.x + p.labelDx}px;right:${W - b.x - b.w + p.labelDx}px;top:${p.rows[i] - 34}px"></div>`)
    })
  }
  boxes.push(`<div class="abs" style="left:${s.x}px;top:${s.y}px;width:${s.w}px;height:${s.h}px;border:2px solid ${C.bad};border-radius:8px;transform:rotate(-3deg);background:${C.bad}14"></div>`)
  texts.push({ x: s.x + s.w / 2, y: s.y + s.h / 2 + 6, anchor: 'middle', rotate: -3, text: 'NOT THE ISSUER’S TOKEN', css: `600 18px 'Martian Mono'`, spacing: caps.spacing, fill: C.bad })
  return frame(boxes.join('\n'), texts)
}

function reportHtml () {
  const R = LAYOUT.report, { pad } = LAYOUT
  const boxes = statBoxes()
  return frame(boxes.map((b) => `<div class="abs" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;border:1px solid ${C.line};border-radius:14px;background:${C.panel}e6"></div>`).join('\n'), [
    { x: pad - 4, y: R.title, text: 'Impostor Report', css: '700 82px Onest', spacing: '-1.5px', fill: C.text },
    { x: pad, y: R.sub, text: 'Contracts posing as issuer stock tokens on Base and Robinhood Chain', css: '400 26px Onest', fill: C.dim },
    ...boxes.map((b, i) => ({ x: b.x + 28, y: R.stats.label, text: STAT_LABELS[i].toUpperCase(), style: 'caps', fill: C.faint })),
    { x: pad, y: R.top.label, text: 'MOST COPIED STOCKS', style: 'caps', fill: C.faint },
  ])
}

/** The atlas page: draws every glyph of every style on a canvas and writes the picture and the metrics into the page. */
function atlasHtml () {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${FACES}</style></head><body><pre id="out">pending</pre><script>
(async () => {
  const styles = ${JSON.stringify(STYLES)}
  await Promise.all(Object.values(styles).map((s) => document.fonts.load(s.font, s.chars)))
  const PAD = 6, PADY = 4, WIDTH = 2048
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d')
  const meta = { styles: {} }, plan = []
  let x = 0, y = 0, rowH = 0
  for (const [name, s] of Object.entries(styles)) {
    ctx.font = s.font; ctx.letterSpacing = s.spacing || '0px'
    const m = ctx.measureText('Hg')
    const ascent = Math.ceil(m.fontBoundingBoxAscent), height = ascent + Math.ceil(m.fontBoundingBoxDescent) + PADY * 2
    const glyphs = {}
    for (const ch of Array.from(s.chars)) {
      const adv = ctx.measureText(ch).width, w = Math.ceil(adv) + PAD * 2
      if (x + w > WIDTH) { x = 0; y += rowH; rowH = 0 }
      glyphs[ch] = [x, y, w, Math.round(adv * 100) / 100]
      plan.push({ font: s.font, spacing: s.spacing || '0px', ch, x: x + PAD, y: y + PADY + ascent })
      x += w; rowH = Math.max(rowH, height)
    }
    meta.styles[name] = { ascent: ascent + PADY, height, pad: PAD, glyphs }
  }
  cv.width = WIDTH; cv.height = y + rowH
  ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'alphabetic'
  for (const g of plan) { ctx.font = g.font; ctx.letterSpacing = g.spacing; ctx.fillText(g.ch, g.x, g.y) }
  document.getElementById('out').textContent = JSON.stringify({ png: cv.toDataURL('image/png'), meta })
})().catch((e) => { document.getElementById('out').textContent = 'error ' + e })
</script></body></html>`
}

function main () {
  const chrome = chromePath()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-og-'))
  const flags = ['--headless=new', NO_OS_PASSWORD_PROBE, '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--virtual-time-budget=8000', '--blink-settings=preferredColorScheme=0']
  try {
    fs.mkdirSync(ASSET_DIR, { recursive: true })
    for (const [name, html] of [['impostor-case', caseHtml()], ['impostor-report', reportHtml()]]) {
      const file = path.join(tmp, name + '.html')
      fs.writeFileSync(file, html)
      execFileSync(chrome, [...flags, `--window-size=${W},${H}`, `--screenshot=${path.join(ASSET_DIR, name + '.png')}`, pathToFileURL(file).href], { stdio: 'ignore' })
      console.log(`wrote apps/stocks-web/og/${name}.png`)
    }
    const file = path.join(tmp, 'atlas.html')
    fs.writeFileSync(file, atlasHtml())
    const dom = execFileSync(chrome, [...flags, '--dump-dom', pathToFileURL(file).href], { encoding: 'utf8', maxBuffer: 64 << 20 })
    const m = /<pre id="out">([^<]*)<\/pre>/.exec(dom)
    if (!m || !m[1].startsWith('{')) throw new Error('the atlas page did not finish: ' + (m ? m[1].slice(0, 200) : 'no output'))
    const out = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))
    fs.writeFileSync(path.join(ASSET_DIR, 'glyphs.png'), Buffer.from(out.png.split(',')[1], 'base64'))
    fs.writeFileSync(path.join(ASSET_DIR, 'glyphs.json'), JSON.stringify(out.meta) + '\n')
    console.log('wrote apps/stocks-web/og/glyphs.png and glyphs.json')
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

main()
