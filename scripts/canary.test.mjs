// scripts/canary.test.mjs: the outside check passes a healthy site and fails each way a site can go wrong, including
// a list hash that is not the issuer's and price evidence that does not replay; its workflow runs only in the public
// repository, on hosted runners, with actions named by commit.
//
// Run: node scripts/canary.test.mjs
import fs from 'node:fs'
import { runCanary, KNOWN, MACHINE_PATHS, OLD_HOST, BADGE_MAX_AGE_S, CDN_INJECTED_CHECK } from './canary.mjs'
import { addressesSha256 } from '../evm/core/stocks/list-proof.mjs'
import { toolsFor } from '../apps/stocks-mcp-http.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}
const CB = [KNOWN.listed.address, '0x' + 'cc'.repeat(20)], RH = ['0x' + 'dd'.repeat(20)]
const cbSha = addressesSha256(CB.map((address) => ({ address }))), rhSha = addressesSha256(RH.map((address) => ({ address })))
const json = (status, body) => ({ status, ok: status < 400, json: async () => body, text: async () => JSON.stringify(body) })

/** A fake world: the site, both issuers and the RPC; `broken` names one thing to break. */
function world (broken = null, calls = []) {
  return async (url, init = {}) => {
    const u = String(url)
    calls.push({ url: u, method: init.method || 'GET', redirect: init.redirect })
    // The old host's machine paths: a broken nginx 301s one of them, which a fetch that follows redirects never sees.
    const old = u.startsWith(OLD_HOST + '/') ? new URL(u).pathname : null
    const post = init.method === 'POST'
    const moved = old && ((broken === 'xyz-301' && old === '/denylist.json') || (broken === 'frozen-301' && old.startsWith('/api/list/')) || (broken === 'rh-frozen-301' && old.endsWith('c'.repeat(64) + '/addresses')) || (broken === 'mcp-308' && old === '/mcp' && post) || (broken === 'badge-301' && /^\/agent-test\/at_[0-9a-f]{32}\/badge\.svg$/.test(old)) || (broken === 'simulate-get-301' && old === '/api/simulate' && !post) || (broken === 'answers-308' && old.endsWith('/answers') && post))
    if (moved && init.redirect === 'manual') return { status: old === '/mcp' ? 308 : 301, ok: false, headers: new Headers({ location: 'https://proofofstock.com' + old }), json: async () => null, text: async () => '' }
    if (old && old.startsWith('/api/list/')) return { status: 200, ok: true, text: async () => CB.join('\n') + '\n' }
    if (old === '/tokenlist.json' || old === '/denylist.json' || old === '/badge.svg' || old === '/.well-known/mcp-registry-auth' || old === '/.well-known/security.txt' || old === '/.well-known/mcp/server-card.json' || old === '/.well-known/ai-catalog.json' || old === '/anchors/') return { status: 200, ok: true, text: async () => 'x' }
    if (old === '/api/simulate') return broken === 'simulate-503' && post ? json(503, { error: 'busy' }) : json(400, { error: 'chain is required' })
    if (old === '/api/exam/badge.json') return broken === 'exam-500' ? json(500, {}) : json(200, { label: 'exam' })
    if (old && old.includes('agent-test')) return json(404, { error: 'not found' })
    if (u === 'https://proofofstock.xyz/' || u === 'https://proofofstock.com/') return broken === 'page' ? json(502, {}) : { status: 200, ok: true, text: async () => '<title>Proof of Stock</title>' + (broken === 'cf-beacon' && u.endsWith('.com/') && /text\/html/.test(new Headers(init.headers || {}).get('accept') || '') ? '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon="{}"></script>' : '') }
    if (u.endsWith('/api/status')) { const s = { registry_age_s: broken === 'stale' ? 3600 : 60, newest_reading_age_s: 300 }; return json(200, { base: s, robinhood: s, payments: { enabled: true, paused_until: null } }) } // a non-chain key must not read as a broken chain (20.11)
    // Each host names its own frozen list. 'com-no-proof' breaks only .com's: the old host's check must not notice.
    const host = new URL(u).origin
    if (u.includes('/verify?chain=base&address=' + KNOWN.listed.address)) return json(200, { listed: broken !== 'delisted', symbol: 'NVDAc', list_proof: (broken === 'com-no-proof' && host !== OLD_HOST) ? undefined : { addresses_sha256: broken === 'hash' ? 'f'.repeat(64) : cbSha, addresses_url: (broken === 'no-frozen' && host === OLD_HOST) ? undefined : host + '/api/list/' + 'a'.repeat(64) + '/addresses' } })
    if (u.includes('/verify?chain=base&address=' + KNOWN.lookalike.address)) return json(200, { listed: broken === 'impostor-listed', impostor: {} })
    if (u.includes('/verify?chain=robinhood')) return json(200, { listed: false, list_proof: { addresses_sha256: rhSha, addresses_url: (broken === 'no-rh-frozen' && host === OLD_HOST) ? undefined : host + '/api/list/' + 'c'.repeat(64) + '/addresses' } })
    // The badge on the site itself: the server's private minute, or the CDN's 4 hours (07.12), or another fault.
    if (!old && new URL(u).pathname === '/badge.svg') {
      const listed = u.includes(KNOWN.listed.address)
      const cc = broken === 'badge-cdn-ttl' ? 'public, max-age=14400' : broken === 'badge-no-cc' ? null : broken === 'badge-public' ? 'public, max-age=60' : broken === 'badge-no-max-age' ? 'private' : broken === 'badge-no-private' ? 'max-age=60' : broken === 'badge-both' ? 'public, private, max-age=60' : broken === 'badge-lookalike-300' && !listed ? 'private, max-age=300' : broken === 'badge-listed-300' && listed ? 'private, max-age=300' : 'private, max-age=60'
      return { status: broken === 'badge-503' ? 503 : 200, ok: broken !== 'badge-503', headers: new Headers(cc ? { 'cache-control': cc } : {}), text: async () => '<svg/>' }
    }
    if (u.endsWith('/mcp')) return json(200, { result: { tools: (broken === 'mcp' ? KNOWN.tools.slice(1) : KNOWN.tools).map((name) => ({ name })) } })
    if (u.startsWith('https://api.coinbase.com')) {
      // 'cb-paged': the list over pages of one, each with its cursor; 'cb-unreadable': a record with no address, so the
      // server's reader throws.
      if (broken === 'cb-paged') {
        const from = Number(new URL(u).searchParams.get('page_token') || 0)
        return json(200, { tokens: [{ contract_address: CB[from] }], ...(from + 1 < CB.length ? { next_page_token: String(from + 1) } : {}) })
      }
      if (broken === 'cb-unreadable') return json(200, { tokens: [{ contract_address: CB[0] }, { symbol: 'X' }] })
      return json(200, { tokens: CB.map((contract_address) => ({ contract_address })) })
    }
    if (u.startsWith('https://api.robinhood.com')) return json(200, { assets: RH.map((contractAddress) => ({ deployments: [{ chainId: 4663, contractAddress }] })) })
    if (u.includes('/api/passport')) return json(200, { latest: { price_evidence: { evidence: 'onchain', rpc: 'https://rpc.example', multicall: '0xca11', calldata: '0x1234', block_number: 100, return_data: '0xabcd' } } })
    if (u === 'https://rpc.example') { const b = JSON.parse(init.body); return json(200, { result: broken === 'replay' ? '0xdead' : (b.params[1] === '0x64' ? '0xabcd' : '0x') }) }
    return json(404, {})
  }
}
const run = (broken, o = {}) => runCanary({ fetchImpl: world(broken), retryMs: 0, ...o })
const failing = (rs) => rs.filter((r) => !r.ok).map((r) => r.name)

// 15.12: Coinbase's list passed 500 and the canary's one-page read refused it, so the hash check failed every run. It is
// read now with the server's own reader, every page, all or nothing (its cut-list rule is tested in exam.test.mjs).
{
  const LIST = "base list hash equals the issuer's"
  const paged = await run('cb-paged')
  check('a Coinbase list over more than one page is read whole: the hash check passes', !failing(paged).includes(LIST), JSON.stringify(failing(paged)))
  const bad = await run('cb-unreadable')
  check('a list the reader refuses is no list: the hash check fails, and only it, never the canary', failing(bad).join() === LIST, JSON.stringify(failing(bad)))
  const src = fs.readFileSync(new URL('./canary.mjs', import.meta.url), 'utf8')
  check('...through the server\'s own reader, never a one-page rule of its own', /import \{ readCoinbase \} from '\.\.\/evm\/core\/stocks\/registries\.mjs'/.test(src) && !/page_size=500/.test(src))
}

const ok = await run(null)
const served = toolsFor(1).map((t) => t.name).sort()
check('the canary expects exactly the tools the server code offers', JSON.stringify(served) === JSON.stringify([...KNOWN.tools]), `server: ${served.join(', ')}`)
check('a healthy site passes every check', ok.length >= 9 && failing(ok).length === 0, JSON.stringify(failing(ok)))
for (const [b, name] of [['page', 'page'], ['stale', 'status fresh'], ['delisted', 'a listed token is listed, with its proof'], ['impostor-listed', 'a known look-alike is not listed'], ['mcp', 'the MCP server lists its tools'], ['hash', 'base list hash equals the issuer\'s'], ['replay', 'price evidence replays on chain']]) {
  const rs = await run(b)
  check(`fails, and only there, when: ${name}`, failing(rs).includes(name), JSON.stringify(failing(rs)))
}
// 16.12: Cloudflare's Web Analytics beacon was injected into every page at the edge and refused there by the CSP.
// The fake edge injects it only for a request that asks for HTML, as Cloudflare does (17.12: a fetch without that
// header was never given it, so the check was blind).
{
  const rs = await run('cf-beacon')
  check('the page check for an edge-injected script fails, and only it, when Cloudflare\'s beacon is in the page', failing(rs).join() === CDN_INJECTED_CHECK, JSON.stringify(failing(rs)))
}
// The badge as a browser gets it (07.12, 16.12): private and no longer than the server's minute, listed and look-alike.
const BADGE = 'the badge keeps the cache time the server sets'
for (const b of ['badge-cdn-ttl', 'badge-no-cc', 'badge-public', 'badge-no-max-age', 'badge-no-private', 'badge-both', 'badge-lookalike-300', 'badge-listed-300', 'badge-503']) {
  const rs = await run(b)
  check(`the badge check fails, and only it, when: ${b}`, failing(rs).join() === BADGE, JSON.stringify(failing(rs)))
}
{
  const web = fs.readFileSync(new URL('../apps/stocks-web.mjs', import.meta.url), 'utf8')
  check('...and holds the cache header the server code sets for the badge', web.includes(`lp?.stale ? 'no-store' : 'private, max-age=${BADGE_MAX_AGE_S}'`))
}
// The old host's machine paths (docs/domain-move-tz.md rule 2): asked without following a redirect, every one of them.
const OLDCHECK = 'proofofstock.xyz answers its machine paths without a redirect'
for (const b of ['xyz-301', 'frozen-301', 'rh-frozen-301', 'mcp-308', 'badge-301', 'simulate-get-301', 'answers-308', 'simulate-503', 'exam-500', 'no-frozen', 'no-rh-frozen']) {
  const rs = await run(b)
  check(`the old host check fails, and only it, when: ${b}`, failing(rs).join() === OLDCHECK, JSON.stringify(failing(rs)))
}
{
  const calls = []
  const rs = await runCanary({ site: 'https://proofofstock.com', fetchImpl: world(null, calls), retryMs: 0 })
  const asked = calls.filter((c) => c.url.startsWith(OLD_HOST + '/'))
  check('after the flip the site is asked on .com and every machine path, plus both frozen lists, on .xyz, none following a redirect', failing(rs).length === 0 && asked.length === MACHINE_PATHS.length + 2 && asked.filter((c) => /\/api\/list\/[0-9a-f]{64}\/addresses$/.test(c.url)).length === 2 && asked.every((c) => c.redirect === 'manual') && asked.some((c) => c.url === OLD_HOST + '/mcp' && c.method === 'POST') && asked.some((c) => /\/api\/list\/[0-9a-f]{64}\/addresses$/.test(c.url)) && calls.some((c) => c.url.startsWith('https://proofofstock.com/verify?')), JSON.stringify(failing(rs)))
  // A .com problem on a --site=.com run is the site's failure, never the old host's.
  const comOnly = await runCanary({ site: 'https://proofofstock.com', fetchImpl: world('com-no-proof'), retryMs: 0 })
  check('...a .com proof missing fails the .com checks, not the .xyz one', failing(comOnly).length > 0 && !failing(comOnly).includes(OLDCHECK), JSON.stringify(failing(comOnly)))
  check('...every endpoint has the statuses it gives when it works, never "any answer"', MACHINE_PATHS.every((m) => Array.isArray(m.want) && m.want.length > 0 && m.want.every((s) => s < 300 || (s >= 400 && s < 500))) && MACHINE_PATHS.some((m) => m.path === '/api/simulate' && !m.method) && MACHINE_PATHS.some((m) => /\/answers$/.test(m.path) && m.method === 'POST'))
  check('...the paths are the ones that must never 301', ['/verify', '/api/verify', '/mcp', '/badge.svg', '/tokenlist.json', '/denylist.json', '/api/simulate', '/.well-known/mcp-registry-auth'].every((p) => MACHINE_PATHS.some((m) => m.path.split('?')[0] === p)) && MACHINE_PATHS.some((m) => /^\/agent-test\/at_[0-9a-f]{32}\/badge\.svg$/.test(m.path)) && MACHINE_PATHS.some((m) => m.path === '/api/simulate' && m.method === 'POST'))
}// The issuer may change its list between our read and the canary's: a mismatch is asked again after a pause.
let paused = 0, calls = 0
const flip = world(null)
const settling = await runCanary({ retryMs: 1, wait: async () => { paused++ }, fetchImpl: async (u, i) => { if (String(u).includes('/verify?chain=base&address=' + KNOWN.listed.address) && calls++ === 0) return json(200, { listed: true, symbol: 'NVDAc', list_proof: { addresses_sha256: 'e'.repeat(64) } }); return flip(u, i) } })
check('a hash mismatch is asked again after a pause, and passes when the lists agree then', paused === 1 && !failing(settling).includes('base list hash equals the issuer\'s'), JSON.stringify(failing(settling)))
const thrown = await runCanary({ retryMs: 0, fetchImpl: async () => { throw new Error('ENOTFOUND proofofstock.xyz') } })
check('a site that cannot be reached fails every check instead of throwing', thrown.every((r) => !r.ok) && /ENOTFOUND/.test(thrown[0].detail))

const wf = fs.readFileSync(new URL('../.github/workflows/canary.yml', import.meta.url), 'utf8')
check('the workflow runs only in the public repository, on GitHub\'s runners, every 30 minutes', /if: github\.repository == 'proofofstock\/proof-of-stock'/.test(wf) && /runs-on: ubuntu-latest/.test(wf) && !/self-hosted/.test(wf) && /cron: '11,41 \* \* \* \*'/.test(wf))
check('...names every action by its commit, reads only, and holds no secret and no bot token (stp-health alerts on its runs)', (wf.match(/uses: [^\n]+/g) || []).every((l) => /@[0-9a-f]{40}\b/.test(l)) && /permissions:\n {2}contents: read/.test(wf) && !/secrets\./.test(wf) && !/[0-9]{8,}:[A-Za-z0-9_-]{30,}/.test(wf))

check('...installs the runtime dependencies from the lock, without install scripts, before it runs the canary (registries.mjs imports @noble/hashes)', /- run: npm ci --ignore-scripts --omit=dev[^\n]*\n(?:\s*#[^\n]*\n)*\s*- name: [^\n]+\n\s*run: node scripts\/canary\.mjs\n/.test(wf))

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
