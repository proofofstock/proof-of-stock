// deployment/nginx/nginx-conf.test.mjs: checks of the site's nginx config that need no nginx binary.
//
// 26.11.2026: a regex location with a `{32}` quantifier went to the host unquoted. nginx reads `{` as the start of a
// block, `nginx -t` failed, and only the old config kept serving. A regex location that holds a brace must be quoted.
import fs from 'node:fs'
import { ACTION_OF, errorCodeOf, paymentUnknownSentence } from '../../evm/core/stocks/answer-codes.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : '')) } }
const conf = fs.readFileSync(new URL('./proofofstock.xyz.conf', import.meta.url), 'utf8')
/** A top-level map: its source and its [key, value] lines. */
const mapOf = (v) => {
  const m = conf.match(new RegExp(`\\nmap (\\S+) \\$${v.slice(1)} \\{\\n([\\s\\S]*?)\\n\\}`))
  return m ? { source: m[1], entries: m[2].split('\n').map((l) => l.trim().match(/^(\S+)\s+(.*);$/)).filter(Boolean).map((x) => [x[1], x[2]]) } : { source: null, entries: [] }
}

console.log('regex locations')
{
  const lines = conf.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /^\s*location\s+~\*?\s/.test(l))
  // The pattern is the first token after `~`: a quoted string, or a run of non-space. A quantifier such as {32} in an
  // unquoted pattern is the failure; a one-line block (`location ~ /\. { return 404; }`) is fine.
  const bad = lines.filter(([, l]) => { const m = /^\s*location\s+~\*?\s+("[^"]*"|\S+)\s*\{/.exec(l); return !m || (!m[1].startsWith('"') && /\{\d/.test(l)) })
  check('every regex location that holds a brace is quoted', bad.length === 0, bad.map(([n, l]) => n + ': ' + l.trim()).join(' | '))
  check('the agent-test API location is anchored to its exact routes', conf.includes('location ~ "^/api/agent-test(/at_[0-9a-f]{32}(/answers|/hide)?)?$" {'))
  // /mcp has its own form (GET POST OPTIONS DELETE) on each host; the agent-test API, /api/simulate,
  // /api/check_before_buy, the signal feed's webhooks and the wallet scan's two (/api/scan, /api/scan_wallet, 17.12) are
  // the six others, on each of the two hosts that serve the site (.xyz and, since 28.11, .com).
  check('POST is allowed nowhere else outside /mcp, the agent-test API, /api/simulate, /api/check_before_buy, the webhooks and the wallet scan', (conf.match(/limit_except[^{]*\{/g) || []).filter((x) => /POST/.test(x) && !/POST OPTIONS DELETE/.test(x)).length === 12)
  // The webhook routes: anchored to their exact paths, on both hosts, the one location besides /mcp that takes DELETE.
  const wh = 'location ~ "^/api/signals/webhooks(/wh_[0-9a-f]{16}(/test)?)?$" {\n        limit_except GET HEAD POST DELETE { deny all; }\n        client_max_body_size 4k;\n        proxy_pass http://127.0.0.1:3005/stocks$uri;'
  check('the webhook location is anchored to its exact routes, on .xyz and .com, with its own 4 KB body cap', conf.split(wh).length === 3)
  check('...and DELETE is allowed nowhere else outside /mcp', (conf.match(/limit_except[^{]*\{/g) || []).filter((x) => /DELETE/.test(x) && !/POST OPTIONS DELETE/.test(x)).length === 2)
  check('the badge location logs without the Referer', /location ~ "\^\/agent-test\/at_\[0-9a-f\]\{32\}\/badge\\\.svg\$" \{\n\s+access_log \/var\/log\/pos\/access\.log pos_badge;/.test(conf))
}

console.log('simulate_buy: the wallet only in a body the logs never write (docs/simulate-buy-tz.md §5.3)')
{
  const loc = (conf.match(/location = \/api\/simulate \{[\s\S]*?\n {4}\}/) || [''])[0]
  check('the nginx config allows POST on /api/simulate, an exact location with its own 1 KB body cap', /limit_except GET HEAD POST OPTIONS \{ deny all; \}/.test(loc) && /client_max_body_size 1k;/.test(loc) && /proxy_pass http:\/\/127\.0\.0\.1:3005\/stocks\/api\/simulate;/.test(loc))
  check('no log_format in it writes $request_body, and no location logs the body some other way', !/\$request_body/.test(conf))
  // A GET with ?wallet=... is refused by the app, but nginx logs the request before the app answers: this location's
  // access log keeps neither the query string nor the Referer, and its error log only what names no request.
  const fmt = (conf.match(/log_format pos_simulate '([^']*)';/) || [])[1] || ''
  check('/api/simulate logs with a format that has no query string, no Referer and no body ($uri, never $request or $args)', /access_log \/var\/log\/pos\/access\.log pos_simulate;/.test(loc) && fmt.includes('$uri') && !/\$request\b|\$request_uri|\$args|\$query_string|\$http_referer|\$request_body/.test(fmt), fmt)
  check('...and its error log is at emerg, the one level no message naming a request reaches (an access-log write failure is an alert)', /error_log \/var\/log\/pos\/error\.log emerg;/.test(loc))
  // Every server block, the redirecting ones included (www, the older names, plain http), has its own /api/simulate
  // location with the same query-free access log and emerg error log, and no server-level return that would run
  // before any location is chosen.
  const blocks = conf.split(/\n(?=server \{)/).filter((b) => b.startsWith('server {'))
  const bad = blocks.filter((b) => {
    const l = (b.match(/location = \/api\/simulate \{[\s\S]*?\n {4}\}/) || [''])[0]
    return !l || !/access_log \/var\/log\/pos\/access\.log pos_simulate;/.test(l) || !/error_log \/var\/log\/pos\/error\.log emerg;/.test(l) || /\n {4}return /.test(b)
  })
  check('every server block logs /api/simulate without its query and with an emerg error log, redirects included', blocks.length === 7 && bad.length === 0, bad.map((b) => (b.match(/server_name ([^;]+);/) || [])[1]).join(' | '))
  // nginx's own choice, modelled: an exact location wins its path; otherwise the longest prefix, and a ^~ prefix stops
  // the regex locations from being tried. Every host must send these paths to its quiet 404 location.
  const choose = (b, path) => {
    const locs = [...b.matchAll(/\n {4}location (=|\^~|~\*?)?\s*("[^"]*"|\S+) \{/g)].map((m) => ({ mod: m[1] || '', pat: m[2].replace(/^"|"$/g, ''), at: m.index }))
    const exact = locs.find((l) => l.mod === '=' && l.pat === path)
    if (exact) return exact
    const prefix = locs.filter((l) => (l.mod === '' || l.mod === '^~') && path.startsWith(l.pat)).sort((x, y) => y.pat.length - x.pat.length)[0]
    if (prefix && prefix.mod === '^~') return prefix
    const rx = locs.find((l) => l.mod.startsWith('~') && new RegExp(l.pat).test(path))
    return rx || prefix || null
  }
  const lands = (b, path) => { const l = choose(b, path); return l ? b.slice(l.at, b.indexOf('\n    }', l.at)) : '' }
  // The badges' Cache-Control is the app's alone (owner, 16.12): `private, max-age=60` or `no-store`, so the CDN neither
  // caches nor rewrites it (deployment/CLOUDFLARE.md). Wherever a host serves a badge, nginx neither sets, hides nor
  // ignores that header, and caches nothing itself: not in the location nginx picks, not at the server level.
  const CC = /add_header\s+Cache-Control|\bexpires\s|proxy_hide_header\s+Cache-Control|proxy_ignore_headers[^;]*Cache-Control|\bproxy_cache\s/i
  const badgeOdd = []
  let badgeServed = 0
  for (const b of blocks) {
    const top = b.replace(/\n {4}location [^\n]*\{[\s\S]*?\n {4}\}/g, '')
    for (const path of ['/badge.svg', '/agent-test/at_' + 'a'.repeat(32) + '/badge.svg']) {
      const l = lands(b, path)
      if (!/proxy_pass http:\/\/127\.0\.0\.1:3005\/stocks/.test(l)) continue
      badgeServed++
      if (CC.test(l) || CC.test(top)) badgeOdd.push((b.match(/server_name ([^;]+);/) || [])[1] + ' ' + path)
    }
  }
  check('a badge leaves nginx with the app\'s own Cache-Control: no location or server that serves one sets, hides or ignores it, or caches', badgeServed === 4 && badgeOdd.length === 0, `${badgeServed} served; ${badgeOdd.join(' | ')}`)
  const odd = []
  for (const b of blocks) for (const path of ['/api/simulate.json', '/api/simulate/x', '/api/simulate/.env', '/api/simulatex']) if (!/return 404;/.test(lands(b, path)) || !/pos_simulate/.test(lands(b, path))) odd.push((b.match(/server_name ([^;]+);/) || [])[1] + ' ' + path)
  check('/api/simulate.json, /api/simulate/x and /api/simulate/.env land in the quiet 404 location on every host, the exact path in its own', odd.length === 0 && blocks.every((b) => /location = \/api\/simulate/.test(lands(b, '/api/simulate'))), odd.join(' | '))
  check('...and on every host anything starting /api/simulate is answered 404 in place, never proxied, logged the same quiet way', blocks.every((b) => { const sub = (b.match(/location \^~ \/api\/simulate \{[\s\S]*?\n {4}\}/) || [''])[0]; return /access_log \/var\/log\/pos\/access\.log pos_simulate;/.test(sub) && /error_log \/var\/log\/pos\/error\.log emerg;/.test(sub) && /return 404;/.test(sub) && !/proxy_pass/.test(sub) }) && (conf.match(/location = \/api\/simulate \{/g) || []).length === 7)
  const noLimit = blocks.filter((b) => !/location = \/mcp/.test(b) && !/proxy_pass/.test(b))
  check('the blocks that only redirect read no body, so no body size turns a redirect into a 413', noLimit.length === 3 && noLimit.every((b) => /\n {4}client_max_body_size 0;/.test(b)))
  check('...the location comes before the catch-all, which takes GET and HEAD only', conf.indexOf('location = /api/simulate {') > 0 && conf.indexOf('location = /api/simulate {') < conf.indexOf('    location / {'))

  // check_before_buy takes the same wallet the same way (apps/stocks-check-before-buy.mjs): the same exact location, the
  // same quiet log, the same 404 in place for anything else that starts with it, on every host.
  const cb = (conf.match(/location = \/api\/check_before_buy \{[\s\S]*?\n {4}\}/) || [''])[0]
  check('/api/check_before_buy: an exact location that allows POST with a 1 KB body cap and proxies only its own path', /limit_except GET HEAD POST OPTIONS \{ deny all; \}/.test(cb) && /client_max_body_size 1k;/.test(cb) && /proxy_pass http:\/\/127\.0\.0\.1:3005\/stocks\/api\/check_before_buy;/.test(cb))
  const cbBad = blocks.filter((b) => {
    const l = (b.match(/location = \/api\/check_before_buy \{[\s\S]*?\n {4}\}/) || [''])[0]
    return !l || !/access_log \/var\/log\/pos\/access\.log pos_simulate;/.test(l) || !/error_log \/var\/log\/pos\/error\.log emerg;/.test(l)
  })
  check('every server block logs /api/check_before_buy without its query and with an emerg error log, redirects included', cbBad.length === 0 && (conf.match(/location = \/api\/check_before_buy \{/g) || []).length === 7, cbBad.map((b) => (b.match(/server_name ([^;]+);/) || [])[1]).join(' | '))
  const cbOdd = []
  for (const b of blocks) for (const path of ['/api/check_before_buy.json', '/api/check_before_buy/x', '/api/check_before_buyx']) if (!/return 404;/.test(lands(b, path)) || !/pos_simulate/.test(lands(b, path))) cbOdd.push((b.match(/server_name ([^;]+);/) || [])[1] + ' ' + path)
  check('/api/check_before_buy.json and /api/check_before_buy/x land in the quiet 404 location on every host, the exact path in its own', cbOdd.length === 0 && blocks.every((b) => /location = \/api\/check_before_buy/.test(lands(b, '/api/check_before_buy'))), cbOdd.join(' | '))
  // The wallet scan takes a wallet the same way (apps/stocks-wallet-scan.mjs): each of its two paths with the same exact
  // location, quiet log and 404 in place for anything else that starts with it, on every host.
  for (const p of ['/api/scan', '/api/scan_wallet']) {
    const re = new RegExp('location = ' + p.replace(/\//g, '\\/') + ' \\{[\\s\\S]*?\\n {4}\\}')
    const own = (conf.match(re) || [''])[0]
    check(p + ': an exact location that allows POST with a 1 KB body cap and proxies only its own path', /limit_except GET HEAD POST OPTIONS \{ deny all; \}/.test(own) && /client_max_body_size 1k;/.test(own) && own.includes('proxy_pass http://127.0.0.1:3005/stocks' + p + ';'))
    const quiet = blocks.filter((b) => { const l = (b.match(re) || [''])[0]; return !l || !/access_log \/var\/log\/pos\/access\.log pos_simulate;/.test(l) || !/error_log \/var\/log\/pos\/error\.log emerg;/.test(l) })
    check('every server block logs ' + p + ' without its query and with an emerg error log, redirects included', quiet.length === 0 && (conf.match(new RegExp('location = ' + p.replace(/\//g, '\\/') + ' \\{', 'g')) || []).length === 7 && blocks.every((b) => lands(b, p).includes('pos_simulate')), quiet.map((b) => (b.match(/server_name ([^;]+);/) || [])[1]).join(' | '))
    const odd = []
    for (const b of blocks) for (const x of [p + '.json', p + '/x']) if (!/return 404;/.test(lands(b, x)) || !/pos_simulate/.test(lands(b, x))) odd.push((b.match(/server_name ([^;]+);/) || [])[1] + ' ' + x)
    check(p + '.json and ' + p + '/x land in the quiet 404 location on every host', odd.length === 0, odd.join(' | '))
  }
  // The signal feed's query names the tokens a partner watches, and a key sent there by mistake would sit in it: the
  // exact path is logged without its query on every host, proxied GET-only where the site is served.
  const sgBad = blocks.filter((b) => {
    const l = (b.match(/location = \/api\/signals \{[\s\S]*?\n {4}\}/) || [''])[0]
    return !l || !/access_log \/var\/log\/pos\/access\.log pos_simulate;/.test(l) || !/error_log \/var\/log\/pos\/error\.log emerg;/.test(l) || !/location = \/api\/signals \{/.test(lands(b, '/api/signals'))
  })
  check('every server block logs /api/signals without its query, with an emerg error log, redirects included', sgBad.length === 0 && (conf.match(/location = \/api\/signals \{/g) || []).length === 7, sgBad.map((b) => (b.match(/server_name ([^;]+);/) || [])[1]).join(' | '))
  const sgServed = [...conf.matchAll(/location = \/api\/signals \{[\s\S]*?\n {4}\}/g)].map((m) => m[0]).filter((l) => /proxy_pass/.test(l))
  check('...where it is served, GET and HEAD only, proxied to its own path with the query passed on', sgServed.length === 2 && sgServed.every((l) => /limit_except GET HEAD \{ deny all; \}/.test(l) && /proxy_pass http:\/\/127\.0\.0\.1:3005\/stocks\/api\/signals;/.test(l)))
}

console.log('nginx\'s own errors are JSON, like the app\'s (outside audit, 07.12)')
{
  const blocks = conf.split(/\n(?=server \{)/).filter((b) => b.startsWith('server {'))
  const CODES = [400, 403, 404, 405, 413, 414, 429, 500, 502, 503, 504]
  const locOf = (b, c) => (b.match(new RegExp(`\\n {4}location @pos_${c} \\{([^\\n]*)\\}`)) || [])[1] || ''
  // The body a location returns: a literal, or a variable of a map keyed by $pos_paid ([without, with] a payment header).
  const bodiesOf = (loc, c) => {
    const parse = (s) => { try { return JSON.parse(s) } catch (_) { return null } }
    const lit = (loc.match(new RegExp(`return ${c} '([^']*)';`)) || [])[1]
    if (lit !== undefined) { const j = parse(lit); return [j, j] }
    const v = (loc.match(new RegExp(`return ${c} (\\$[a-z0-9_]+);`)) || [])[1]
    const m = v && mapOf(v)
    if (!m || m.source !== '$pos_paid') return [null, null]
    const val = (k) => { const e = m.entries.find(([key]) => key === k); return e && /^'[^']*'$/.test(e[1]) ? parse(e[1].slice(1, -1)) : null }
    return [val('0'), val('default')]
  }
  const off = blocks.filter((b) => !/\n {4}server_tokens off;/.test(b))
  check('every server block names no nginx version (server_tokens off)', blocks.length === 7 && off.length === 0, off.map((b) => (b.match(/server_name ([^;]+);/) || [])[1]).join(' | '))
  const notJson = blocks.filter((b) => !CODES.every((c) => {
    const page = new RegExp(`\\n {4}error_page ${c} = @pos_${c};`).test(b)
    const loc = (b.match(new RegExp(`\\n {4}location @pos_${c} \\{([^\\n]*)\\}`)) || [])[1] || ''
    const json = bodiesOf(loc, c)[0]
    return page && /default_type application\/json;/.test(loc) && json && typeof json.error === 'string'
  }))
  check('every server block answers its own 4xx and 5xx as { "error": ... } with Content-Type application/json, code kept', notJson.length === 0, notJson.map((b) => (b.match(/server_name ([^;]+);/) || [])[1]).join(' | '))
  check('...and 404 says "not found" and 500 "internal error", the words the reference names', blocks.every((b) => bodiesOf(locOf(b, 404), 404)[0]?.error === 'not found' && bodiesOf(locOf(b, 500), 500)[0]?.error === 'internal error'))
  // Answer-code audit, 14.12: what the proxy answers itself names its code and action, as the app's errors do
  // (docs/reference/tools.md#answer-codes): without one an agent read a 5xx after a payment as ask_again_later and paid
  // again. Without a payment header each code is the one the status means (errorCodeOf); with one, a 5xx is a payment of
  // unknown outcome, said with the app's own sentence.
  const uncoded = blocks.flatMap((b) => CODES.flatMap((c) => {
    const [plain] = bodiesOf(locOf(b, c), c)
    const name = ((b.match(/server_name ([^;]+);/) || [])[1]) + ' ' + c
    const ok = (j, code) => j && Object.keys(j).length === 3 && j.code === code && j.action === ACTION_OF[code]
    return ok(plain, errorCodeOf(c)) ? [] : [name]
  }))
  check('...each names its code and action from the closed list, the one its status means', uncoded.length === 0, uncoded.join(' | '))
  const unpaid = blocks.flatMap((b) => [500, 502, 503, 504].flatMap((c) => {
    const paid = bodiesOf(locOf(b, c), c)[1]
    const ok = paid && Object.keys(paid).length === 3 && paid.code === 'payment_unknown' && paid.action === 'do_not_pay_again' && paid.error === paymentUnknownSentence()
    return ok ? [] : [((b.match(/server_name ([^;]+);/) || [])[1]) + ' ' + c]
  }))
  check('...and a 5xx on a request carrying a payment is payment_unknown / do_not_pay_again, with the app\'s sentence', unpaid.length === 0, unpaid.join(' | '))
  check('...where a payment is X-PAYMENT or PAYMENT-SIGNATURE, either one', mapOf('$pos_paid').source === '"$http_x_payment$http_payment_signature"' && JSON.stringify(mapOf('$pos_paid').entries) === JSON.stringify([['""', '0'], ['default', '1']]))
  const paidCodes = [...conf.matchAll(/'(\{"error"[^']*)'/g)].map((m) => { try { return JSON.parse(m[1]) } catch (_) { return null } }).filter((j) => j && j.code === 'payment_unknown')
  check('...and payment_unknown is said nowhere else: only a 5xx with a payment', paidCodes.length === 2 && [...conf.matchAll(/return (\d+) \$pos_(500|down)_body;/g)].every((m) => m[1] >= 500))
  // The request ends in the named location and is logged there: a refused /api/simulate?wallet=... must not reach the log
  // with its query, which the quiet locations keep out.
  const loud = [...conf.matchAll(/\n {4}location @pos_\d+ \{[^\n]*\}/g)].filter((m) => !m[0].includes('access_log /var/log/pos/access.log pos_simulate;'))
  check('...each logged without its query string or Referer (pos_simulate), as the quiet locations are', loud.length === 0 && (conf.match(/\n {4}location @pos_\d+ \{/g) || []).length === 7 * CODES.length, loud.map((m) => m[0].trim()).join(' | '))
  // A location with an add_header of its own inherits none of the server's: each error location names its headers, and
  // HSTS again wherever its server sends it (security audit, 08.12: nginx's own errors went out cacheable, sniffable,
  // framable and, on the HTTPS hosts, without HSTS).
  const bare = blocks.flatMap((b) => {
    const hsts = /\n {4}add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;/.test(b)
    return [...b.matchAll(/\n {4}location @pos_(\d+) \{([^\n]*)\}/g)].filter(([, , l]) => !(l.includes('add_header Cache-Control "no-store" always;') && l.includes('add_header X-Content-Type-Options "nosniff" always;') && l.includes(`add_header Content-Security-Policy "default-src 'none'; frame-ancestors 'none'" always;`) && (!hsts || l.includes('add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;')))).map(([, c]) => ((b.match(/server_name ([^;]+);/) || [])[1]) + ' ' + c)
  })
  check('...each error answer is no-store, nosniff, framed by no one, and keeps its server\'s HSTS', bare.length === 0 && blocks.filter((b) => /\n {4}add_header Strict-Transport-Security/.test(b)).length >= 2, bare.join(' | '))
  check('...and no answer of the app is replaced: no proxy_intercept_errors, and no location sets an error_page of its own', !/^\s*proxy_intercept_errors/m.test(conf) && !/\n[ \t]*\t[ \t]*error_page |\n {5,}error_page /.test(conf))
}

console.log('proofofstock.com is the site; proofofstock.xyz keeps its machine paths (docs/domain-move-tz.md steps B and G)')
{
  const blockOf = (name) => {
    const i = conf.indexOf(`    server_name ${name};`)
    const s = conf.lastIndexOf('server {', i)
    const e = conf.indexOf('\n}\n', i)
    return i < 0 || s < 0 || e < 0 ? null : conf.slice(s, e + 2)
  }
  const xyz = blockOf('proofofstock.xyz'), com = blockOf('proofofstock.com'), wwwCom = blockOf('www.proofofstock.com')
  // nginx's own choice, modelled as above: an exact location wins its path; otherwise the longest prefix, and a ^~
  // prefix stops the regex locations from being tried; otherwise the first regex that matches, in file order.
  const locsOf = (b) => [...b.matchAll(/\n {4}location (=|\^~|~\*?)?\s*("[^"]*"|\S+) \{/g)].map((m) => {
    const lineEnd = b.indexOf('\n', m.index + 1)
    const oneLine = /\}\s*$/.test(b.slice(m.index, lineEnd))
    const end = oneLine ? lineEnd : b.indexOf('\n    }', m.index) + '\n    }'.length
    return { mod: m[1] || '', pat: m[2].replace(/^"|"$/g, ''), text: b.slice(m.index + 1, end) }
  })
  const choose = (b, path) => {
    const locs = locsOf(b)
    const exact = locs.find((l) => l.mod === '=' && l.pat === path)
    if (exact) return exact
    const prefix = locs.filter((l) => (l.mod === '' || l.mod === '^~') && path.startsWith(l.pat)).sort((x, y) => y.pat.length - x.pat.length)[0]
    if (prefix && prefix.mod === '^~') return prefix
    const rx = locs.find((l) => l.mod.startsWith('~') && new RegExp(l.pat).test(path))
    return rx || prefix || null
  }
  const ID = 'at_' + '0123456789abcdef'.repeat(2)
  // Rule 2 of the plan, path by path: each of these answers on .xyz itself, forever.
  const MACHINE = ['/mcp', '/verify', '/badge.svg', '/tokenlist.json', '/denylist.json', '/openapi.json',
    '/api/verify', '/api/status', '/api/status/b20/events', '/api/find', '/api/passport', '/api/list/' + 'ab'.repeat(32) + '/addresses',
    '/api/simulate', '/api/agent-test', `/api/agent-test/${ID}`, `/api/agent-test/${ID}/answers`, `/api/agent-test/${ID}/hide`,
    '/api/exam/badge.json', '/anchors', '/anchors/', '/anchors/manifest-2026-11-20.json', `/agent-test/${ID}`, `/agent-test/${ID}/badge.svg`,
    '/.well-known/security.txt', '/.well-known/tdmrep.json', '/.well-known/pos-eas-attesters.json', '/.well-known/pos-verdict-keys.json', '/.well-known/mcp-registry-auth', '/.well-known/mcp.json', '/.well-known/ai-catalog.json', '/.well-known/agent-registration.json', '/.well-known/402index-verify.txt', '/mcp/.well-known/glama.json', '/.well-known/mcp/server-card.json', '/mcp/server-card',
    '/style.css', '/docs.css', '/agent-test.css', '/favicon.svg', '/fonts/onest-latin.woff2']
  // Pages and the pages' own files: these move to proofofstock.com with a 301.
  const PAGES = ['/', '/demo', '/agent-test', '/agent-test/', '/docs', '/docs/', '/docs/reference/http-api.md', '/api', '/history', '/status',
    '/stats', '/llms.txt', '/llms-full.txt', '/server.json', '/sitemap.xml', '/robots.txt', '/schemas/v2/simulate.schema.json', '/CHANGELOG.md',
    '/app.js', '/docs.js', '/api.js', '/pricing', '/pricing.js', '/demo.js', '/demo.css', '/beacon.js', '/og.png', '/logo.png', '/favicon.ico', '/guard/0123456789ab/index.mjs', '/lab']
  const proxied = (l) => Boolean(l) && /\n\s+proxy_pass http:\/\/127\.0\.0\.1:3005\/stocks/.test(l.text) && !/\breturn\b/.test(l.text)
  const MOVE = 'return 301 https://proofofstock.com$request_uri;'
  check('the .xyz, .com and www.proofofstock.com blocks exist, one each', Boolean(xyz && com && wwwCom) && conf.split('    server_name proofofstock.xyz;').length === 2 && conf.split('    server_name proofofstock.com;').length === 2)
  // Every /.well-known path the app names, read from its own source: each must reach the app on both hosts, never the
  // dot-path refusal (22.12: /record linked /.well-known/pos-eas-attesters.json, which the app served and nginx refused).
  const appDir = new URL('../../apps/', import.meta.url)
  const wellKnown = [...new Set(fs.readdirSync(appDir).filter((f) => f.endsWith('.mjs') && !f.includes('.test.')).flatMap((f) => [...fs.readFileSync(new URL(f, appDir), 'utf8').matchAll(/['`](\/(?:mcp\/)?\.well-known\/[a-z0-9./-]+)['`]/g)].map((m) => m[1])))]
  const wkOff = wellKnown.filter((p) => !proxied(choose(xyz, p)) || !proxied(choose(com, p)))
  check('every /.well-known path the app serves is proxied to it on proofofstock.xyz and proofofstock.com', wellKnown.length >= 8 && wellKnown.includes('/.well-known/pos-eas-attesters.json') && wkOff.length === 0, wkOff.join(' '))
  const notProxied = MACHINE.filter((p) => !proxied(choose(xyz, p)))
  check('every machine path on proofofstock.xyz lands in a location that proxies to the app, none in a redirect', notProxied.length === 0, notProxied.join(' '))
  const notMoved = PAGES.filter((p) => { const l = choose(xyz, p); return !l || !l.text.includes(MOVE) || /proxy_pass/.test(l.text) })
  check('every page path on proofofstock.xyz lands in the 301 to https://proofofstock.com$request_uri', notMoved.length === 0, notMoved.join(' '))
  check('...the API page (/api) moves while the API (/api/...) stays: one slash apart', choose(xyz, '/api').text.includes(MOVE) && proxied(choose(xyz, '/api/status')))
  check('...and the agent test explainer moves while a result page and its badge stay', choose(xyz, '/agent-test').text.includes(MOVE) && proxied(choose(xyz, `/agent-test/${ID}`)) && proxied(choose(xyz, `/agent-test/${ID}/badge.svg`)) && choose(xyz, `/agent-test/${ID}x`).text.includes(MOVE))
  const comOff = [...MACHINE, ...PAGES].filter((p) => !proxied(choose(com, p)))
  check('proofofstock.com serves every one of those paths itself, pages and machine paths alike', comOff.length === 0, comOff.join(' '))
  // The two blocks cannot drift: a machine location on .xyz is either the .com block's own location, byte for byte, or
  // the .com catch-all (its limits and headers) with only the matched path and the proxied path changed.
  const comLocs = locsOf(com).map((l) => l.text)
  const comAll = (locsOf(com).find((l) => l.mod === '' && l.pat === '/') || {}).text || ''
  const shape = (s) => s.replace(/^[^\n]*\n/, 'location {\n').replace(/\n\s+proxy_pass [^\n]*/, '')
  const drift = locsOf(xyz).filter((l) => /proxy_pass/.test(l.text) && !comLocs.includes(l.text) && shape(l.text) !== shape(comAll)).map((l) => l.pat)
  check('every proxied location on .xyz is the .com block\'s own, or its catch-all with only the paths changed', comAll.length > 0 && drift.length === 0, drift.join(' '))
  check('...and .xyz carries every machine location .com has by name (/mcp, the dot-paths, the agent test API, /api/simulate, the badge)', locsOf(com).filter((l) => l.pat !== '/' && l.pat !== '/stats').every((l) => locsOf(xyz).some((x) => x.text === l.text)))
  const head = (b) => b.slice(0, b.indexOf('\n    location '))
  check('the .xyz block\'s server settings are the .com block\'s, but for its name and its own certificate', head(xyz).replace('server_name proofofstock.xyz;', 'server_name proofofstock.com;').replaceAll('/etc/letsencrypt/live/proofofstock.xyz/', '/etc/letsencrypt/live/proofofstock.com/') === head(com))
  check('/stats, the owner\'s dashboard, is on the canonical host only', /location = \/stats \{/.test(com) && !/location = \/stats/.test(xyz) && (conf.match(/location = \/stats \{/g) || []).length === 1)
  check('every redirect in the file goes to https://proofofstock.com, in one hop, and none to .xyz', (conf.match(/return 30\d [^;]*;/g) || []).every((r) => r === MOVE) && !/return 30\d https:\/\/proofofstock\.xyz/.test(conf))
  check('www.proofofstock.com redirects everything to the bare name, on the .com certificate by a static path', /listen 443 ssl;/.test(wwwCom) && wwwCom.includes('ssl_certificate /etc/letsencrypt/live/proofofstock.com/fullchain.pem;') && wwwCom.includes('ssl_certificate_key /etc/letsencrypt/live/proofofstock.com/privkey.pem;') && !/proxy_pass/.test(wwwCom) && choose(wwwCom, '/docs/').text.includes(MOVE))
  const plain = (conf.match(/listen 80;\n\s+server_name ([^;]+);/) || [])[1] || ''
  check('plain http answers every name, the two .com names included, and moves all of it to proofofstock.com', ['proofofstock.com', 'www.proofofstock.com', 'proofofstock.xyz', 'www.proofofstock.xyz', 'stockofproof.xyz', 'www.stockofproof.xyz', 'tickerproof.xyz', 'www.tickerproof.xyz'].every((n) => plain.split(/\s+/).includes(n)))
  check('the older names and www.proofofstock.xyz move pages to proofofstock.com, and the older names still serve /mcp', ['www.proofofstock.xyz', 'stockofproof.xyz www.stockofproof.xyz', 'tickerproof.xyz www.tickerproof.xyz'].every((n) => { const b = blockOf(n); return b && choose(b, '/docs/').text.includes(MOVE) && choose(b, '/').text.includes(MOVE) }) && ['stockofproof.xyz www.stockofproof.xyz', 'tickerproof.xyz www.tickerproof.xyz'].every((n) => proxied(choose(blockOf(n), '/mcp'))))
  check('no certificate path holds a variable (a worker would load it per handshake and cannot read the key)', !/ssl_certificate(_key)?\s+[^;]*\$/.test(conf))
}

console.log('the access log keeps no query string, Referer or User-Agent (host audit, 08.12)')
{
  // A bare `access_log path;` uses nginx's `combined` format: the whole request line with its query string, the
  // Referer and the User-Agent. Every line that writes the site's log names one of the quiet formats instead.
  const QUIET = ['pos_access', 'pos_simulate', 'pos_badge']
  const fmts = Object.fromEntries([...conf.matchAll(/log_format (\w+) '([^']*)';/g)].map((m) => [m[1], m[2]]))
  const loud = Object.entries(fmts).filter(([, f]) => !f.includes('$uri') || /\$request\b|\$request_uri|\$args|\$arg_|\$query_string|\$is_args|\$http_referer|\$http_user_agent|\$request_body/.test(f))
  check('every log_format writes $uri, never the request line, the query string, the Referer, the User-Agent or the body', loud.length === 0 && QUIET.every((q) => q in fmts), loud.map(([n]) => n).join(' '))
  const lines = [...conf.matchAll(/access_log\s+([^;]+);/g)].map((m) => m[1].trim().split(/\s+/))
  const bare = lines.filter(([path, fmt]) => path !== 'off' && !QUIET.includes(fmt))
  check('every access_log names one of the quiet formats (none falls back to combined)', lines.length > 0 && bare.length === 0, bare.map((l) => l.join(' ')).join(' | '))
  const blocks = conf.split(/\n(?=server \{)/).filter((b) => b.startsWith('server {'))
  check('...and each of the 7 server blocks logs its ordinary requests with pos_access', blocks.length === 7 && blocks.every((b) => /\n {4}access_log \/var\/log\/pos\/access\.log pos_access;/.test(b)))
}

console.log('no request is sent to the app twice (zero-drop restarts, 18.12)')
{
  // A restart is covered by the socket systemd holds (deployment/systemd/stp-web.socket) and the app's own drain
  // (apps/graceful-stop.mjs), never by the proxy trying again: a POST that carries a payment, sent twice, could settle
  // twice. nginx never retries a POST unless told `non_idempotent`; one upstream address leaves nothing to retry on.
  check('the proxy is never told to send a POST again (no non_idempotent anywhere)', !/non_idempotent/.test(conf))
  check('...and no location widens what it retries on', !/proxy_next_upstream\s/.test(conf))
  check('...every proxied location goes to the one app address, no upstream group to fail over to', !/^\s*upstream\s/m.test(conf) && (conf.match(/proxy_pass http:\/\/(?!127\.0\.0\.1:3005\b)/g) || []).length === 0)
}

console.log('the client address reaches the app as X-Real-IP from every proxied block')
{
  // ⚠ THE APP'S LOOPBACK-ONLY ROUTES REST ON THIS (wallet watch, #726). stp-web answers /internal/watch/* only to a
  //   loopback peer that sent no X-Real-IP: nginx is a loopback peer too, so a block that proxied without setting the
  //   header would open those routes to the world. Every block holding a proxy_pass sets it itself, to $remote_addr
  //   (set in the block, never only inherited: nginx drops every inherited proxy_set_header once a block sets one).
  const blocks = [], stack = []
  const text = conf.replace(/#[^\n]*/g, '')
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') stack.push(i)
    else if (text[i] === '}') { const a = stack.pop(); blocks.push(text.slice(a + 1, i)) }
  }
  // A block's own text: its inner blocks taken out.
  const own = (b) => { let out = '', d = 0; for (const ch of b) { if (ch === '{') d++; else if (ch === '}') d--; else if (d === 0) out += ch } return out }
  const proxied = blocks.map(own).filter((b) => /\bproxy_pass\s/.test(b))
  const bare = proxied.filter((b) => !/\n\s*proxy_set_header X-Real-IP \$remote_addr;/.test(b))
  check('every block that proxies sets X-Real-IP to the client address itself', proxied.length >= 10 && bare.length === 0, bare.map((b) => (b.match(/proxy_pass\s+\S+/) || [''])[0]).join(' | '))
  check('...and no block sets it to anything else', !/proxy_set_header X-Real-IP (?!\$remote_addr;)/.test(text))
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
