// apps/landing-motion.test.mjs: the site's endless animations stay on the compositor.
//
// Why (site speed, 08.12): with the page open and nothing touched, the main thread stayed busy.
// A trace showed the whole page repainted every frame: a ping animated on box-shadow and a packet animated on `left`,
// both forever. An animation that only changes transform or opacity is drawn by the compositor and costs the page
// nothing per frame; any other property is a style, layout or paint of the page, sixty times a second, for as long as
// the tab is open. This test reads style.css and refuses an infinite animation whose keyframes touch anything else.
//
// Run: node apps/landing-motion.test.mjs
import fs from 'node:fs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

// Endless animations allowed to touch something else, each with why it is bounded.
const ALLOWED = {
  // The small mark's beam while a check is asked: on for the seconds an answer takes, on a 16px mark (pos-loop).
  'pos-scan-l': 'runs only while an answer is awaited',
}
const COMPOSITED = new Set(['transform', 'opacity'])

/** Every `@keyframes name { ... }` of a stylesheet: name → the properties its frames set. */
export function keyframeProps (css) {
  const out = new Map()
  const re = /@keyframes ([\w-]+) \{/g
  let m
  while ((m = re.exec(css))) {
    let depth = 1, i = re.lastIndex
    while (depth && i < css.length) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++ }
    const body = css.slice(re.lastIndex, i - 1)
    const props = new Set([...body.matchAll(/\{([^{}]*)\}/g)].flatMap((b) => b[1].split(';').map((d) => d.split(':')[0].trim()).filter(Boolean)))
    out.set(m[1], props)
  }
  return out
}

/** The names of the animations a stylesheet runs forever: `animation: <name> ... infinite`. */
export function infiniteAnimations (css) {
  return [...new Set([...css.matchAll(/animation:\s*([\w-]+)[^;}]*\binfinite\b/g)].map((m) => m[1]))]
}

const css = fs.readFileSync(new URL('./stocks-web/style.css', import.meta.url), 'utf8')
const frames = keyframeProps(css)
const endless = infiniteAnimations(css)

console.log('the helpers')
{
  const sample = '@keyframes a { from { opacity: 0; } to { transform: none; opacity: 1; } }\n@keyframes b { 0% { left: 0; } 100% { left: 5px; } }\n.x { animation: a 1s infinite; } .y { animation: b 2s ease-in-out infinite alternate; } .z { animation: c 1s; }'
  const f = keyframeProps(sample)
  check('keyframeProps reads every property a keyframe sets', [...f.get('a')].join() === 'opacity,transform' && [...f.get('b')].join() === 'left')
  check('infiniteAnimations names the endless ones only', infiniteAnimations(sample).join() === 'a,b')
}

console.log('style.css')
check('it runs endless animations, and every one has its keyframes', endless.length >= 4 && endless.every((n) => frames.has(n)), endless.filter((n) => !frames.has(n)).join())
const offenders = endless.filter((n) => !ALLOWED[n] && [...(frames.get(n) || [])].some((p) => !COMPOSITED.has(p)))
check('every endless animation changes only transform and opacity (the compositor draws it, the page is not repainted)', offenders.length === 0, offenders.map((n) => `${n}: ${[...frames.get(n)].join(', ')}`).join('; '))
check('the seal\'s ping and the wire\'s packet are among them (the two that repainted the page)', endless.includes('seal-ping') && endless.includes('wire-packet'))
check('the packet is carried by a box as wide as its cable, so its translate is the cable\'s length', /\.wire-packet \{[^}]*width: 100%;/.test(css) && /\.wire-packet::before \{[^}]*width: 5px;/.test(css))
check('under reduced motion the seal\'s ping and the packet stop', /prefers-reduced-motion: reduce\) \{ \.seal-edit\.beacon::before \{ animation: none;/.test(css) && /prefers-reduced-motion: reduce\) \{ \.wire-l \{ animation: none; opacity: 1; \} \.wire-packet \{ animation: none; \}/.test(css))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
