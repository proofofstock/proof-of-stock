// scripts/lib/trade-evidence/render.ts: one report as text for a terminal, as JSON, and as one HTML page. Pure.
//
// ⚠ EVERY STRING IS MADE PLAIN HERE AS WELL. The report is built from our own words and values that passed a strict
//   form; this is the second lock. Only printable ASCII goes out, so no terminal command, line break or direction mark
//   can, whatever a file or a node held. In the page it is escaped too.
// ⚠ THE PAGE ASKS FOR NOTHING. No script, no link, no picture, no font from elsewhere, and a policy in the page that
//   refuses them if one ever got in. It is laid out to print on one A4 sheet.
import type { Word } from './types.ts'
import type { Report } from './report.ts'

export const plain = (s: string): string => s.replace(/[^\x20-\x7e]/g, '?')
const WORDS: Readonly<Record<Word, string>> = Object.freeze({ yes: 'YES', no: 'NO', cannot_tell: 'CANNOT TELL' })

function wrap (s: string, width: number, indent: string): string {
  const out: string[] = []
  let line = ''
  for (const w of plain(s).split(' ')) {
    if (line && line.length + 1 + w.length > width) { out.push(line); line = w } else line = line ? `${line} ${w}` : w
  }
  return [...out, line].map((l) => indent + l).join('\n')
}

export function toText (r: Report): string {
  const W = 96
  const out = ['PROOF OF STOCK: WAS THERE AN ANSWER BEFORE THIS TRADE?', '', wrap(r.conclusion, W, ''), wrap(r.whose_request, W, '')]
  for (const s of [r.standing, r.nodes_note]) if (s) out.push(wrap(s, W, ''))
  out.push('', `Outcome      ${r.outcome} (exit ${r.exit})`, `Transaction  ${r.transaction}`)
  if (r.answer) out.push(`Token        ${r.answer.token} on ${r.answer.chain}`, `Answer       ${r.answer.kind} ${r.answer.id}`)
  out.push('')
  r.lines.forEach((l, i) => { out.push(`${i + 1}. ${l.question} ${WORDS[l.word]}`, ...l.evidence.map((e) => wrap(e, W - 3, '   '))) })
  if (r.said.length) out.push('', 'What the answer said', ...r.said.map((s) => wrap(s, W - 3, '   ')))
  out.push('', 'What this does not show', ...r.limits.map((s) => wrap(s, W - 3, '   ')))
  out.push('', wrap(`Made ${r.made_at} by this computer's clock. ${r.note}`, W, ''))
  return out.map((s) => s.split('\n').map(plain).join('\n')).join('\n') + '\n'
}

export const toJson = (r: Report): string => JSON.stringify(r, (_, v) => (typeof v === 'string' ? plain(v) : v), 2) + '\n'

const esc = (s: string): string => plain(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const CSS = `@page{size:A4;margin:11mm}*{box-sizing:border-box}body{margin:0 auto;padding:16px;max-width:190mm;font:9.5pt/1.32 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;color:#16181d;background:#fff}
h1{font-size:10pt;margin:0 0 6px;color:#555b66;font-weight:600}h2{font-size:9.5pt;margin:9px 0 2px}p{margin:0}
.top{border:1.5px solid #16181d;border-radius:6px;padding:8px 11px}.top .c{font-size:13pt;line-height:1.25;font-weight:650}.top .w{font-size:11pt;font-weight:650;margin-top:5px}.top .s{margin-top:4px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:0 10px;margin:8px 0;font-size:8.5pt}dt{color:#555b66}dd{margin:0;overflow-wrap:anywhere;font-family:ui-monospace,Consolas,monospace}
table{width:100%;border-collapse:collapse}td{border-top:1px solid #d5d8de;padding:3px 0;vertical-align:top;overflow-wrap:anywhere}td.a{width:27mm;font-weight:700}
td b{font-weight:600}td p{font-size:8.5pt;color:#363b45}ul{margin:0;padding-left:15px;font-size:8.5pt}li{overflow-wrap:anywhere}
.yes{color:#0b6b3a}.no{color:#a3161a}.cannot_tell{color:#7a4b00}footer{margin-top:8px;font-size:8pt;color:#555b66}@media print{body{padding:0;max-width:none}}`

export function toHtml (r: Report): string {
  const row = (k: string, v: string): string => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`
  const list = (a: string[]): string => `<ul>${a.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<title>Was there an answer before this trade?</title>
<style>${CSS}</style></head><body>
<h1>Proof of Stock: was there an answer before this trade?</h1>
<div class="top"><p class="c">${esc(r.conclusion)}</p><p class="w">${esc(r.whose_request)}</p>${[r.standing, r.nodes_note].map((s) => (s ? `<p class="s">${esc(s)}</p>` : '')).join('')}</div>
<dl>${row('Outcome', `${r.outcome} (exit ${r.exit})`)}${row('Transaction', r.transaction)}${r.answer ? row('Token', `${r.answer.token} on ${r.answer.chain}`) + row('Answer', `${r.answer.kind} ${r.answer.id}`) : ''}</dl>
<table>${r.lines.map((l) => `<tr><td class="a ${l.word}">${WORDS[l.word]}</td><td><b>${esc(l.question)}</b>${l.evidence.map((e) => `<p>${esc(e)}</p>`).join('')}</td></tr>`).join('\n')}</table>
${r.said.length ? `<h2>What the answer said</h2>${list(r.said)}` : ''}
<h2>What this does not show</h2>${list(r.limits)}
<footer>Made ${esc(r.made_at)} by this computer's clock. ${esc(r.note)}</footer>
</body></html>
`
}
