// @ts-check
// scripts/og/token-assets.mjs: the fixed half of a share's link-preview picture (apps/stocks-token-card.mjs), made once in
// a headless Chrome or Edge and kept in the repository:
//
//   apps/stocks-web/og/token.png   the background: field, header, logo, the versions' panel and its column labels
//
// It holds no ticker, verdict, figure or date: the server writes those. The glyph atlas is the Impostor Report's
// (scripts/og/impostor-assets.mjs makes it). Drawn from LAYOUT and COLUMN_LABELS in apps/stocks-token-card.mjs.
//
//   node scripts/og/token-assets.mjs            (CHROME=/path/to/chrome to choose the browser)

import { NO_OS_PASSWORD_PROBE } from '../../apps/demo-browser-launch.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { W, H, COLOURS, LAYOUT, COLUMN_LABELS, ASSET_DIR } from '../../apps/stocks-token-card.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const WEB = path.join(ROOT, 'apps', 'stocks-web')

/** @returns {string} */
function chromePath () {
  if (process.env.CHROME) return process.env.CHROME
  const known = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome']
  return known.find((p) => fs.existsSync(p)) || 'chrome'
}

const font = (/** @type {string} */ file) => `data:font/woff2;base64,${fs.readFileSync(path.join(WEB, 'fonts', file)).toString('base64')}`
const esc = (/** @type {string} */ s) => String(s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const CAPS = `600 16px 'Martian Mono'`, CAPS_SPACING = '1.6px'

/** @typedef {{ x: number, y: number, text?: string, spans?: [string, string][], css?: string, fill: string, anchor?: string }} Text */

/** The background as a page: every frame and static word, the text as SVG so that y is the baseline exactly. */
export function tokenHtml () {
  const C = COLOURS, L = LAYOUT, { pad } = L, h = L.header, f = L.footer, p = L.panel
  const logo = `data:image/svg+xml;base64,${fs.readFileSync(path.join(WEB, 'favicon.svg')).toString('base64')}`
  /** @type {Text[]} */
  const texts = [
    { x: pad + 44, y: h.baseline, css: CAPS, fill: C.text, spans: [['PROOF OF STOCK', C.text], ['  /  ', C.faint], ['STOCK TOKEN', C.ok]] },
    { x: pad, y: f.baseline, text: 'Check the contract, not the name.', css: '400 21px Onest', fill: C.dim },
    ...Object.entries(COLUMN_LABELS).map(([k, label]) => ({ x: /** @type {Record<string, number>} */ (L.cols)[k], y: p.labels, text: label.toUpperCase(), css: CAPS, fill: C.faint, anchor: k === 'statusRight' ? 'end' : undefined })),
  ]
  const svgText = (/** @type {Text} */ t) => `<text x="${t.x}" y="${t.y}"${t.anchor ? ` text-anchor="${t.anchor}"` : ''} fill="${t.fill}" style="font: ${t.css}; letter-spacing: ${t.css === CAPS ? CAPS_SPACING : '0px'}; white-space: pre">${t.spans ? t.spans.map(([x, c]) => `<tspan fill="${c}">${esc(x)}</tspan>`).join('') : esc(t.text || '')}</text>`
  const rules = p.rows.slice(1).map((y) => `<div class="rule" style="left:${pad + 30}px;right:${pad + 30}px;top:${y - 30}px"></div>`).join('\n')
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Onest'; font-weight: 400 700; src: url('${font('onest-latin.woff2')}') format('woff2'); }
@font-face { font-family: 'Martian Mono'; font-weight: 300 600; src: url('${font('martian-mono-latin.woff2')}') format('woff2'); }
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { position: relative; background: ${C.bg}; }
  .grid { position: absolute; inset: 0; background-image: linear-gradient(#ffffff07 1px, transparent 1px), linear-gradient(90deg, #ffffff07 1px, transparent 1px); background-size: 40px 40px; background-position: -1px -1px; }
  .glow { position: absolute; border-radius: 50%; filter: blur(100px); }
  .glow.g { width: 560px; height: 360px; right: -160px; top: -170px; background: ${C.ok}26; }
  .glow.b { width: 620px; height: 380px; left: -220px; bottom: -240px; background: #0052ff38; }
  .abs { position: absolute; box-sizing: border-box; }
  .rule { position: absolute; left: 0; right: 0; height: 1px; background: ${C.line}; }
  svg { position: absolute; left: 0; top: 0; }
</style></head><body>
<div class="grid"></div><div class="glow g"></div><div class="glow b"></div>
<div class="abs" style="left:0;right:0;top:0;height:4px;background:${C.ok}"></div>
<img class="abs" src="${logo}" alt="" style="left:${pad}px;top:${h.baseline - 26}px;width:30px;height:35px">
<div class="rule" style="top:${h.h}px"></div>
<div class="abs" style="left:${pad}px;top:${p.top}px;width:${W - pad * 2}px;height:${p.h}px;border:1px solid ${C.line};border-radius:14px;background:${C.panel}e6"></div>
<div class="rule" style="left:${pad + 30}px;right:${pad + 30}px;top:${p.labels + 14}px"></div>
${rules}
<div class="rule" style="top:${f.rule}px"></div>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${texts.map(svgText).join('')}</svg>
</body></html>`
}

function main () {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-og-'))
  try {
    fs.mkdirSync(ASSET_DIR, { recursive: true })
    const file = path.join(tmp, 'token.html')
    fs.writeFileSync(file, tokenHtml())
    const out = path.join(ASSET_DIR, 'token.png'), shot = path.join(tmp, 'token.png')
    // A profile of its own under tmp, so the call never hands the URL to a browser already open, and a time limit.
    execFileSync(chromePath(), ['--headless=new', NO_OS_PASSWORD_PROBE, '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--virtual-time-budget=8000', `--user-data-dir=${path.join(tmp, 'profile')}`, `--window-size=${W},${H}`, `--screenshot=${shot}`, pathToFileURL(file).href], { stdio: 'ignore', timeout: 60e3 })
    // "Wrote" only once the file is there and new: a browser can exit 0 without a screenshot (outside audit, 17.12).
    // Photographed into tmp, checked, then moved over the asset: a partial picture never replaces a good one.
    const st = fs.existsSync(shot) ? fs.statSync(shot) : null
    if (!st || st.size < 1000) throw new Error('the browser wrote no token.png; the asset is unchanged')
    fs.copyFileSync(shot, out)
    console.log('wrote apps/stocks-web/og/token.png')
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
