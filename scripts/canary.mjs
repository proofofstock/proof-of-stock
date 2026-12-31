// scripts/canary.mjs: proofofstock.com checked from OUTSIDE its own host, on a schedule (.github/workflows/canary.yml,
// GitHub's runners). The host's own health check (scripts/stocks/health-check.mjs) cannot say the host is gone; this can.
//
// It asks questions whose answers are known and checks the evidence itself, independently of our server:
//   - the page and /api/status answer, and the lists and prices are fresh;
//   - a known listed token is listed, with a list_proof; a known look-alike is not listed;
//   - the MCP server answers initialize and lists its six tools;
//   - each issuer list hashed here, from the issuer's own API, equals our list_proof.addresses_sha256 (one retry six
//     minutes later, since the issuer may have changed its list between our read and this one);
//   - the passport's on-chain price evidence, called again at its block on the public RPC, returns the same bytes;
//   - the old host (proofofstock.xyz) answers its machine paths itself, with no redirect (MACHINE_PATHS);
//   - the badge reaches a browser private and with the cache time the server set (BADGE_MAX_AGE_S), not a CDN's;
//   - the page carries no script an edge injected (CDN_INJECTED): every page's CSP allows scripts from 'self' only, so
//     Cloudflare's Web Analytics beacon, injected at the edge, was refused on every page with a console error (16.12).
//     The site counts its own visits (beacon.js); the injection is turned off, and this says if it comes back.
// Any failure exits non-zero: a red run, which the host's stp-health reads from GitHub and alerts on. The workflow gives
// it no secrets (security audit, 08.12); run by hand with STP_ALERT_TELEGRAM_TOKEN and STP_ALERT_TELEGRAM_CHAT set, it
// also sends one Telegram message (scripts/lib/alert.mjs).
//
// Usage: node scripts/canary.mjs [--site=https://proofofstock.com] [--no-retry]
import { isEntryPoint } from './lib/invoked-directly.mjs'
import { alert } from './lib/alert.mjs'
import { addressesSha256 } from '../evm/core/stocks/list-proof.mjs'
import { readCoinbase } from '../evm/core/stocks/registries.mjs'
import { chainsFor } from '../evm/core/stocks/chains.mjs'

// Known answers. A known token that changes for a real reason (delisted, the copy removed) shows here first: the
// message says which, so the fixture can be updated.
export const KNOWN = Object.freeze({
  listed: { chain: 'base', address: '0xb20000000000000000000078ee7ce2fe4908108c', symbol: 'NVDAc' },
  lookalike: { chain: 'base', address: '0x02ecff464a843629b63b8462e42ffc35e38bb384' },
  // The tool names the server offers, sorted. Kept as a list here because the canary runs with no npm install and the
  // server code pulls in packages; canary.test.mjs checks this list against the server code, so adding a tool fails the
  // PR instead of every canary run after the deploy.
  tools: Object.freeze(['check_before_buy', 'compare_venues', 'find_stock_token', 'get_address_on_date', 'get_data_freshness', 'get_stock_passport', 'list_largest_gaps', 'list_recent_impostors', 'list_recent_signals', 'list_stock_tokens', 'scan_wallet', 'simulate_buy', 'verify_anchor', 'verify_stock_tokens']),
})
// Coinbase's list is read as the server reads it (evm/core/stocks/registries.mjs readCoinbase): every page, cursor by
// cursor, all or nothing; a full last page with no cursor is kept only when a read at a smaller page holds the same
// addresses. Read as one page of 500, a list that long could not be told from a cut one, so this check failed from
// 15.12, when the list passed 500. A read that throws is no list: the check fails, never compares against a cut one.
const ISSUERS = Object.freeze({
  base: { readAll: async (fetchImpl) => { try { return (await readCoinbase(fetchImpl, { chainId: 8453 })).map((r) => r.address) } catch (_) { return null } } },
  robinhood: { url: 'https://api.robinhood.com/rhj/assets', addresses: (b) => (Array.isArray(b?.assets) ? b.assets.map((a) => (Array.isArray(a.deployments) ? a.deployments : []).find((d) => String(d.chainId) === '4663')?.contractAddress).filter((x) => x != null) : null) },
})

// The old host answers its machine paths itself, with no redirect, forever (docs/domain-move-tz.md rule 2): an MCP
// client POSTs and a redirected POST is not followed, a receipt is checked with redirect: 'error', and a badge or a list
// is fetched by URL from other people's pages and configs. It is the rule most likely to be broken silently by a later
// nginx change, so it is asked with redirect: 'manual', where a 301 is seen as a 301. `want` is the statuses the
// endpoint gives when it works (outside review of #275: "any answer but a redirect" let a 503 pass): a lookup that
// finds nothing is the app's own 404, a request with no arguments its own 400. The frozen lists of both chains are
// discovered from the old host itself (`frozen`), never from the site being checked, so a --site=.com run cannot
// mark .xyz failed for a .com problem.
export const OLD_HOST = 'https://proofofstock.xyz'
const NO_TEST = 'at_' + '0'.repeat(32)
const RH_PROBE = '0x' + '0'.repeat(39) + '1'
const JSON_BODY = { 'content-type': 'application/json' }
export const MACHINE_PATHS = Object.freeze([
  { path: `/verify?chain=base&address=${KNOWN.listed.address}`, want: [200], frozen: 'base' },
  { path: `/verify?chain=robinhood&address=${RH_PROBE}`, want: [200], frozen: 'robinhood' },
  { path: `/api/verify?chain=base&address=${KNOWN.listed.address}`, want: [200] },
  { path: '/mcp', method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), want: [200] },
  { path: `/badge.svg?chain=base&address=${KNOWN.listed.address}`, want: [200] },
  { path: '/tokenlist.json', want: [200] },
  { path: '/denylist.json', want: [200] },
  { path: '/api/status', want: [200] },
  { path: '/api/exam/badge.json', want: [200] },
  { path: '/.well-known/mcp-registry-auth', want: [200] },
  { path: '/.well-known/security.txt', want: [200] },
  { path: '/.well-known/mcp/server-card.json', want: [200] },
  { path: '/.well-known/ai-catalog.json', want: [200] },
  { path: '/anchors/', want: [200] },
  { path: '/openapi.json', want: [200, 404] }, // 404 on a server that sells no passes
  { path: '/mcp/.well-known/glama.json', want: [200, 404] }, // 404 without the claim on the host
  // simulate_buy over HTTP, both methods: no arguments is the app's 400, never a redirect and never a 5xx.
  { path: '/api/simulate', want: [400] },
  { path: '/api/simulate', method: 'POST', body: '{}', want: [400] },
  // The agent test: a test that does not exist is the app's 404, for the page, the badge, the record and a submission.
  { path: `/agent-test/${NO_TEST}`, want: [404] },
  { path: `/agent-test/${NO_TEST}/badge.svg`, want: [404] },
  { path: `/api/agent-test/${NO_TEST}`, want: [404] },
  { path: `/api/agent-test/${NO_TEST}/answers`, method: 'POST', body: '{}', want: [404] },
])
const FROZEN_LIST = /^\/api\/list\/[0-9a-f]{64}\/addresses$/

// The badge's cache time, as apps/stocks-web.mjs sets it for every state with an answer: `private, max-age=60`. On
// 07.12 every badge reached browsers as `public, max-age=14400`: the CDN cached the .svg and its Browser Cache TTL
// rewrote the server's shorter time, so a token delisted or flagged kept its old badge on other people's pages for
// hours. Since 16.12 the badge is private, which the CDN neither caches nor rewrites (deployment/CLOUDFLARE.md); this
// checks it from outside, as a browser gets it. canary.test.mjs holds the number to the server code.
export const BADGE_MAX_AGE_S = 60

// It names itself in every request to our own site, so the visit counter can leave it out: the runners' addresses
// change, the name does not (apps/stocks-analytics.mjs IGNORE_UA).
export const CANARY_UA = 'proofofstock-canary'

const getJson = async (fetchImpl, url, init = {}) => {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json', 'user-agent': CANARY_UA }, ...init })
  const body = await r.json().catch(() => null)
  return { status: r.status, body }
}

/**
 * Run every check. Returns [{ name, ok, detail }]. Never throws: a check that throws fails with its error.
 * @param {object} o
 * @param {string} [o.site]
 * @param {typeof fetch} [o.fetchImpl]
 * @param {string} [o.oldHost]  the host whose machine paths must answer without a redirect (OLD_HOST)
 * @param {(ms: number) => Promise<void>} [o.wait]  the pause before a hash retry (six minutes on the real run)
 */
/** Scripts an edge may inject into the HTML, which every page's CSP refuses (script-src 'self'). */
export const CDN_INJECTED = Object.freeze(['static.cloudflareinsights.com', 'cloudflareinsights.com/beacon'])
export const CDN_INJECTED_CHECK = 'the page carries no script an edge injected'

export async function runCanary ({ site = 'https://proofofstock.com', oldHost = OLD_HOST, fetchImpl = globalThis.fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), retryMs = 6 * 60e3 } = {}) {
  const out = []
  const run = async (name, fn) => { try { const d = await fn(); out.push({ name, ok: d === true || d?.ok === true, detail: d?.detail || '' }) } catch (e) { out.push({ name, ok: false, detail: String(e && e.message || e).slice(0, 200) }) } }
  const S = site.replace(/\/+$/, '')

  await run('page', async () => {
    const r = await fetchImpl(S + '/', { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': CANARY_UA } })
    const t = await r.text()
    return { ok: r.status === 200 && t.includes('Proof of Stock'), detail: `HTTP ${r.status}` }
  })
  await run(CDN_INJECTED_CHECK, async () => {
    // Asked as a browser asks for a page: Cloudflare injects only into a response to a request that accepts HTML (17.12:
    // without the header the page came back clean while every visitor's console showed the refusal).
    const r = await fetchImpl(S + '/', { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': CANARY_UA, accept: 'text/html,application/xhtml+xml' } })
    const t = await r.text()
    const hit = CDN_INJECTED.find((x) => t.includes(x))
    return { ok: r.status === 200 && !hit, detail: hit ? `${hit} is in the page: turn off Cloudflare's Web Analytics automatic setup for the zone (the CSP refuses it on every page)` : `HTTP ${r.status}` }
  })
  let status = null
  await run('status fresh', async () => {
    const r = await getJson(fetchImpl, S + '/api/status')
    status = r.body
    // Only chain entries (the ones with registry_age_s): a status that carries anything else must not read as a broken chain.
    const chains = Object.entries(r.body || {}).filter(([, s]) => s && typeof s === 'object' && 'registry_age_s' in s)
    const bad = chains.filter(([, s]) => !(s.registry_age_s <= 900) || !(s.newest_reading_age_s <= 1800)).map(([c, s]) => `${c}: list ${s.registry_age_s}s, readings ${s.newest_reading_age_s}s`)
    return { ok: r.status === 200 && r.body && chains.length >= 2 && bad.length === 0, detail: bad.join('; ') || `HTTP ${r.status}` }
  })
  const proofs = {}
  await run('a listed token is listed, with its proof', async () => {
    const k = KNOWN.listed
    const r = await getJson(fetchImpl, `${S}/verify?chain=${k.chain}&address=${k.address}`)
    proofs[k.chain] = r.body?.list_proof
    return { ok: r.status === 200 && r.body?.listed === true && r.body?.symbol === k.symbol && /^[0-9a-f]{64}$/.test(r.body?.list_proof?.addresses_sha256 || ''), detail: `HTTP ${r.status}, listed ${r.body?.listed}, symbol ${r.body?.symbol}` }
  })
  await run('a known look-alike is not listed', async () => {
    const k = KNOWN.lookalike
    const r = await getJson(fetchImpl, `${S}/verify?chain=${k.chain}&address=${k.address}`)
    return { ok: r.status === 200 && r.body?.listed === false, detail: `HTTP ${r.status}, listed ${r.body?.listed}, impostor ${Boolean(r.body?.impostor)}` }
  })
  await run('robinhood answers with a proof', async () => {
    const r = await getJson(fetchImpl, `${S}/verify?chain=robinhood&address=0x${'0'.repeat(39)}1`)
    proofs.robinhood = r.body?.list_proof
    return { ok: r.status === 200 && /^[0-9a-f]{64}$/.test(r.body?.list_proof?.addresses_sha256 || ''), detail: `HTTP ${r.status}` }
  })
  await run('the MCP server lists its tools', async () => {
    const r = await getJson(fetchImpl, S + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': CANARY_UA }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
    const got = Array.isArray(r.body?.result?.tools) ? r.body.result.tools.map((t) => t?.name).sort() : null
    const missing = got ? KNOWN.tools.filter((n) => !got.includes(n)) : KNOWN.tools
    const extra = got ? got.filter((n) => !KNOWN.tools.includes(n)) : []
    const ok = r.status === 200 && got !== null && missing.length === 0 && extra.length === 0
    const diff = [missing.length ? `missing ${missing.join(', ')}` : '', extra.length ? `unexpected ${extra.join(', ')}` : ''].filter(Boolean).join('; ')
    return { ok, detail: `HTTP ${r.status}, ${got ? got.length : 'no'} tools of ${KNOWN.tools.length} expected${diff ? ' (' + diff + ')' : ''}` }
  })
  await run(`${new URL(oldHost).host} answers its machine paths without a redirect`, async () => {
    const O = oldHost.replace(/\/+$/, '')
    const bad = [], frozen = {}
    const ask = async (p) => {
      const headers = { 'user-agent': CANARY_UA, accept: 'application/json, text/event-stream, */*', ...(p.body ? JSON_BODY : {}) }
      const name = `${p.method || 'GET'} ${p.path.split('?')[0]}`
      let r
      try { r = await fetchImpl(O + p.path, { method: p.method || 'GET', headers, body: p.body, redirect: 'manual', signal: AbortSignal.timeout(20_000) }) } catch (e) { bad.push(`${name} ${String(e && e.message || e).slice(0, 60)}`); return }
      const text = await (r.text ? r.text() : Promise.resolve('')).catch(() => '')
      const redirected = !(r.status >= 100) || (r.status >= 300 && r.status < 400)
      if (redirected || !p.want.includes(r.status)) { bad.push(`${name} ${r.status || 'opaque redirect'}${redirected && r.headers?.get?.('location') ? ' to ' + String(r.headers.get('location')).split('?')[0] : ''}`); return }
      if (p.frozen) { try { const u = new URL(String(JSON.parse(text).list_proof.addresses_url)); if (FROZEN_LIST.test(u.pathname)) frozen[p.frozen] = u.pathname } catch (_) { /* said below */ } }
    }
    for (const p of MACHINE_PATHS) await ask(p)
    // The frozen lists, as the old host itself names them, on the old host.
    for (const c of chainsFor('peg')) {
      if (!frozen[c]) { bad.push(`no ${c} frozen list named by ${new URL(O).host}/verify`); continue }
      await ask({ path: frozen[c], want: [200] })
    }
    return { ok: bad.length === 0, detail: bad.join('; ') || `${MACHINE_PATHS.length + Object.keys(frozen).length} paths, none redirected` }
  })
  // The issuer's own list, hashed here: equal to what our server says it decided against.
  for (const c of Object.keys(ISSUERS)) {
    await run(`${c} list hash equals the issuer's`, async () => {
      const ours = proofs[c]?.addresses_sha256
      if (!ours) return { ok: false, detail: 'no list_proof to compare' }
      const theirs = async () => { const a = ISSUERS[c].readAll ? await ISSUERS[c].readAll((url, init = {}) => fetchImpl(url, { ...init, headers: { ...(init.headers || {}), 'user-agent': CANARY_UA } })) : ISSUERS[c].addresses((await getJson(fetchImpl, ISSUERS[c].url)).body); return a ? addressesSha256(a.map((address) => ({ address }))) : null }
      let h = await theirs()
      if (h === ours) return true
      if (retryMs > 0) {
        await wait(retryMs)
        const again = await getJson(fetchImpl, `${S}/verify?chain=${c}&address=${c === 'base' ? KNOWN.listed.address : '0x' + '0'.repeat(39) + '1'}`)
        const ours2 = again.body?.list_proof?.addresses_sha256
        h = await theirs()
        if (h && h === ours2) return true
        return { ok: false, detail: `ours ${String(ours2).slice(0, 12)}, the issuer's ${String(h).slice(0, 12)} (after a retry)` }
      }
      return { ok: false, detail: `ours ${ours.slice(0, 12)}, the issuer's ${String(h).slice(0, 12)}` }
    })
  }
  // The on-chain price evidence, called again at its block: the same bytes, or the proof is not one.
  await run('price evidence replays on chain', async () => {
    const k = KNOWN.listed
    const r = await getJson(fetchImpl, `${S}/api/passport?chain=${k.chain}&address=${k.address}`)
    const e = r.body?.latest?.price_evidence
    if (!e) return { ok: false, detail: 'no price_evidence' }
    if (e.evidence !== 'onchain') return { ok: true, detail: `evidence ${e.evidence}: nothing to replay` }
    const call = await getJson(fetchImpl, e.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: e.multicall, data: e.calldata }, '0x' + Number(e.block_number).toString(16)] }) })
    return { ok: call.body?.result === e.return_data, detail: `block ${e.block_number}, ${call.body?.result === e.return_data ? 'same bytes' : 'DIFFERENT bytes'}` }
  })
  // The badge as a browser gets it, for a listed token and for a look-alike: private, and no longer than the server's.
  await run('the badge keeps the cache time the server sets', async () => {
    const bad = []
    for (const [what, address] of [['listed', KNOWN.listed.address], ['look-alike', KNOWN.lookalike.address]]) {
      const r = await fetchImpl(`${S}/badge.svg?chain=base&address=${address}`, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': CANARY_UA } })
      const cc = String(r.headers?.get?.('cache-control') || '')
      const m = /(?:^|[,\s])max-age=(\d+)/i.exec(cc)
      if (r.status !== 200 || !/(?:^|[,\s])private(?:$|[,\s])/i.test(cc) || /(?:^|[,\s])public(?:$|[,\s])/i.test(cc) || !m || Number(m[1]) > BADGE_MAX_AGE_S) bad.push(`${what}: HTTP ${r.status}, ${cc || 'no Cache-Control'} (want private, max-age at most ${BADGE_MAX_AGE_S})`)
    }
    return { ok: bad.length === 0, detail: bad.join('; ') || `private, at most ${BADGE_MAX_AGE_S} s, listed and look-alike` }
  })
  void status
  return out
}

if (isEntryPoint(import.meta.url)) {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || null
  const results = await runCanary({ site: arg('site') || 'https://proofofstock.com', retryMs: process.argv.includes('--no-retry') ? 0 : 6 * 60e3 })
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? ': ' + r.detail : ''}`)
  const bad = results.filter((r) => !r.ok)
  if (bad.length) {
    // No state between runs on a hosted runner: one message per failing run (the schedule is every 30 minutes).
    await alert({ key: 'canary', text: `the outside check failed: ${bad.map((r) => r.name + (r.detail ? ` (${r.detail})` : '')).join('; ')}.` }, { env: { ...process.env, STP_ALERT_STATE: process.env.RUNNER_TEMP ? process.env.RUNNER_TEMP + '/alert-state.json' : '/tmp/stp-canary-state.json' } })
    process.exit(1)
  }
}
