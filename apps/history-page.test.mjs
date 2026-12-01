// apps/history-page.test.mjs: /history fits a screen and reads for code (owner, 01.12): one chain at a time, the newest
// CASES_SHOWN cases with the rest of the window behind ?show=all (never past BULK_MAX), the newest REGISTRY_SHOWN
// snapshots, and the API named in the page, in <head> and in JSON-LD, with machine fields on every row.
//
// Run: node apps/history-page.test.mjs
import { historyPage, historyIndex, CASES_SHOWN, REGISTRY_SHOWN, BULK_MAX } from './stocks-history.mjs'

let passed = 0, failed = 0
const failures = []
const check = (name, ok, detail = '') => { if (ok) { passed++; console.log('  ok  ', name) } else { failed++; failures.push(`FAIL ${name} ${detail}`); console.log('  FAIL', name, detail) } }

const addr = (i) => '0x' + i.toString(16).padStart(40, '0')
const ev = (i) => ({ event: 'opened', at: `2026-11-${String(10 + (i % 18)).padStart(2, '0')}T10:00:00Z`, source: 'observed', address: addr(i + 1), symbol: `S${i}`, kind: 'registry_symbol', imitates_symbol: 'NVDA' })
const snap = (i) => ({ fetched_at: `2026-11-${String(10 + (i % 18)).padStart(2, '0')}T10:00:00Z`, records: 400 + i, hash: 'sha256:' + String(i).padStart(64, '0'), prev_hash: i ? 'x' : null, changed: 2 })
const store = (nCases, nSnaps) => ({
  cases: (c, { limit }) => { const all = Array.from({ length: nCases }, (_, i) => ev(i)); return { archive_started_at: '2026-11-10T00:00:00Z', counts: { open: 7, listed: 1 }, count: nCases, events: all.slice(0, Math.min(limit, BULK_MAX)) } },
  registry: () => ({ count: nSnaps, snapshots: Array.from({ length: nSnaps }, (_, i) => snap(nSnaps - 1 - i)), error: null }),
})
const opts = { chains: ['base', 'robinhood'], now: Date.parse('2026-12-01T00:00:00Z'), version: '0', assets: { css: 'a', docsCss: 'b' }, origin: 'https://example.test' }
const rows = (html, re) => (html.match(re) || []).length

console.log('one screen')
{
  const html = historyPage({ store: store(80, 30), ...opts })
  check('one chain at a time: the first by default, with a switch to the other', rows(html, /<section class="hs-chain"/g) === 1 && html.includes('data-chain="base"') && html.includes('href="history?chain=robinhood"') && html.includes('aria-current="page">Base<'))
  check(`the newest ${CASES_SHOWN} cases, and the heading says of how many`, rows(html, /data-event="/g) === CASES_SHOWN && html.includes(`newest first: ${CASES_SHOWN} of 80`))
  check(`the newest ${REGISTRY_SHOWN} snapshots`, rows(html, /hs-ev reg"/g) === REGISTRY_SHOWN && html.includes(`the newest ${REGISTRY_SHOWN} of 30`))
  check('the rest is one link away, capped at the window rule', html.includes('href="history?chain=base&amp;show=all"') && html.includes(`Show all ${BULK_MAX} of the last 7 days`) && html.includes(`(the newest ${BULK_MAX} of 80)`))
  const rh = historyPage({ store: store(3, 2), ...opts, chain: 'robinhood' })
  check('?chain=robinhood shows that chain only; few cases: no "show all"', rh.includes('data-chain="robinhood"') && !rh.includes('data-chain="base"') && !rh.includes('show=all') && rows(rh, /data-event="/g) === 3)
  const odd = historyPage({ store: store(3, 2), ...opts, chain: '__proto__' })
  check('an unknown chain falls back to the first', odd.includes('data-chain="base"'))
  const all = historyPage({ store: store(80, 30), ...opts, showAll: true })
  check(`?show=all: at most ${BULK_MAX}, and a way back`, rows(all, /data-event="/g) === BULK_MAX && all.includes('href="history?chain=base"') && all.includes(`Show the newest ${CASES_SHOWN}`))
}

console.log('for code')
{
  const html = historyPage({ store: store(12, 6), ...opts })
  check('<head> links the JSON', html.includes('<link rel="alternate" type="application/json" href="api/history"') && html.includes('href="api/history/cases?chain=base" title="Case events (JSON)"'))
  const ld = (html.match(/<script type="application\/ld\+json">([^<]*)<\/script>/) || [])[1]
  let parsed = null; try { parsed = JSON.parse(ld) } catch (_) {}
  check('JSON-LD is a Dataset whose downloads are absolute URLs of the API', parsed && parsed['@type'] === 'Dataset' && parsed.distribution.every((d) => d.contentUrl.startsWith('https://example.test/api/history')) && parsed.distribution.length === 5)
  check('each case row carries its event, address and kind; each date is a <time datetime>', /<li class="hs-row" data-event="opened" data-address="0x0{39}1" data-kind="registry_symbol"><time class="hs-date" datetime="2026-11-10T10:00:00Z">2026-11-10<\/time>/.test(html))
  check('each snapshot row carries its hash and record count', /<li class="hs-row reg" data-hash="sha256:0{63}5" data-records="405">/.test(html))
  check('the page names the API', html.includes('href="api/history">/api/history</a>') && html.includes('event=opened|kind_changed|listed|gone'))
  const evil = { ...store(1, 1), cases: () => ({ archive_started_at: null, counts: { open: 0, listed: 0 }, count: 1, events: [{ ...ev(0), symbol: '</script><img src=x>' }] }) }
  const bad = historyPage({ store: evil, ...opts, origin: 'https://x.test/</script>' })
  check('nothing from data or origin closes the JSON-LD script', !bad.includes('</script><img') && !/<\/script>"/.test(bad))
}

console.log('/api/history')
{
  const idx = historyIndex({ store: store(12, 6), chains: ['base', 'robinhood'], now: Date.parse('2026-12-01T00:00:00Z') })
  const b = idx.chains.base
  check('per chain: counts, the window, the newest snapshot and where the full lists are', idx.append_only === true && b.issuer === 'Coinbase' && b.cases.in_window === 12 && b.cases.window_days === 7 && b.registry.snapshots === 6 && b.registry.latest.records === 405 && b.cases.list === 'api/history/cases?chain=base' && b.registry.on_a_day.endsWith('date=YYYY-MM-DD'))
  check('...and no case rows: those stay behind the capped route', !JSON.stringify(idx).includes('"events"'))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
