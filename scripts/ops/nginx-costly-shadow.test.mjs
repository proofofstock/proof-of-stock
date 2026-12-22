// scripts/ops/nginx-costly-shadow.test.mjs: the shadow of the expensive-path zones (review item C8).
// Pinned: the vhost defines the two zones and their keys, uses them nowhere yet (no limit_req_dry_run, which would put
// stocks_req56 in dry run too), its 429 carries Retry-After; the replay runs nginx's leaky bucket with the vhost's
// rates and prints counts, never an address. Synthetic lines only (documentation addresses).
// Run: node scripts/ops/nginx-costly-shadow.test.mjs
import fs from 'node:fs'
import { ZONES, NEW_ZONES, COSTLY, parseLine, keysOf, makeBucket, makeChain, replay, report } from './nginx-costly-shadow.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}
const vhost = fs.readFileSync(new URL('../../deployment/nginx/proofofstock.xyz.conf', import.meta.url), 'utf8')
const live = vhost.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')

console.log('the vhost')
check('the per-client zone: keyed as stocks_req56 (IPv4, IPv6 /56), 2 a second', /^limit_req_zone \$stocks_client zone=pos_costly_ip:\d+m rate=2r\/s;$/m.test(live) && ZONES.pos_costly_ip.rate === 2)
check('the per-network zone: IPv4 /24, IPv6 /48 through one map, 6 a second', /^map \$binary_remote_addr \$pos_costly_net \{\n\s*"~\^\(\?s\)\(\?<pos_net_v6_48>\.\{6\}\)\.\{10\}\$" \$pos_net_v6_48;\n\s*"~\^\(\?s\)\(\?<pos_net_v4_24>\.\{3\}\)\.\$" \$pos_net_v4_24;\n\}$/m.test(live) && /^limit_req_zone \$pos_costly_net zone=pos_costly_net:\d+m rate=6r\/s;$/m.test(live) && ZONES.pos_costly_net.rate === 6)
check('the zone in force is the replay\'s first: stocks_req56, 10 a second, burst 40', /^limit_req_zone \$stocks_client zone=stocks_req56:\d+m rate=10r\/s;$/m.test(live) && /^\s*limit_req zone=stocks_req56 burst=40 nodelay;$/m.test(live) && JSON.stringify(Object.keys(ZONES)) === JSON.stringify(['stocks_req56', 'pos_costly_ip', 'pos_costly_net']) && ZONES.stocks_req56.rate === 10 && ZONES.stocks_req56.burst === 40 && JSON.stringify(NEW_ZONES) === JSON.stringify(['pos_costly_ip', 'pos_costly_net']))
check('...the bursts written for the switch-on are the replay\'s (20, 60), in the replay\'s order, stocks_req56 named again first', /#\s+limit_req zone=stocks_req56 burst=40 nodelay;\n#\s+limit_req zone=pos_costly_ip burst=20 nodelay;\n#\s+limit_req zone=pos_costly_net burst=60 nodelay;/.test(vhost) && ZONES.pos_costly_ip.burst === 20 && ZONES.pos_costly_net.burst === 60)
// Shadow first: until the counts say so, no location uses them. And never limit_req_dry_run: it would put the limit in
// force (stocks_req56) in dry run in the same location.
check('no location uses the new zones yet, and nothing is in dry run', !/limit_req zone=pos_costly/.test(live) && !/limit_req_dry_run/.test(live))
check('...and /mcp is left out of them', !/location = \/mcp \{[^}]*pos_costly/.test(live))
const r429 = live.split('\n').filter((l) => /location @pos_429 \{/.test(l))
check('every 429 of the server is the app\'s rate_limited answer, with Retry-After', r429.length >= 6 && r429.every((l) => /add_header Retry-After "1" always;/.test(l) && /return 429 '\{"error":"too many requests, slow down","code":"rate_limited","action":"ask_again_later"\}';/.test(l)), `${r429.length} blocks`)

console.log('the replay')
const line = (addr, sec, uri = '/api/simulate', status = 200) => `${addr} [22/Dec/2026:10:00:${String(sec).padStart(2, '0')} +0000] "POST ${uri} HTTP/1.1" ${status} 10`
check('a log line read: address, time in UTC, method, path, status', JSON.stringify(parseLine('192.0.2.7 [22/Dec/2026:13:38:01 +0100] "POST /api/scan HTTP/2.0" 429 70')) === JSON.stringify({ addr: '192.0.2.7', t: Date.UTC(2026, 11, 22, 12, 38, 1), method: 'POST', uri: '/api/scan', status: 429 }))
check('the expensive paths, exact (a 404 path under them is not one)', ['/api/simulate', '/api/check_before_buy', '/api/scan', '/api/scan_wallet', '/api/agent-test', '/api/agent-test/at_' + 'a'.repeat(32) + '/answers'].every((p) => COSTLY.test(p)) && !['/api/simulate/x', '/api/scanner', '/mcp', '/api/signals'].some((p) => COSTLY.test(p)))
check('keys: IPv4 itself and its /24; IPv6 by /56 and /48', JSON.stringify(keysOf('192.0.2.7')) === JSON.stringify({ client: '4:192.0.2.7', net: '4:192.0.2' }) && JSON.stringify(keysOf('2001:db8:1:2:3::9')) === JSON.stringify({ client: '6:20010db8000100', net: '6:20010db80001' }) && keysOf('2001:db8:1:2ff::1').client === keysOf('2001:db8:1:200::7').client && keysOf('2001:db8:1:300::1').client !== keysOf('2001:db8:1:200::1').client)
const bk = makeBucket({ rate: 2, burst: 20 })
const take = (t) => { const e = bk.check('k', t); if (e === null) return false; bk.charge('k', t, e); return true }
const burst = Array.from({ length: 25 }, () => take(0))
check('the bucket: 1 + 20 at one instant pass, the rest refused', burst.filter(Boolean).length === 21)
check('...and half a second later one more passes (2 a second)', take(500) === true && take(500) === false)
check('...a check alone charges nothing', bk.check('q', 0) === 0 && bk.check('q', 0) === 0)
// The chain: the first zone that refuses ends it, and nothing is charged; all pass, all charged.
const ch = makeChain({ a: { rate: 1, burst: 0, key: 'client' }, b: { rate: 1, burst: 5, key: 'net' } })
check('the chain: the first zone that refuses names itself, and a refused request charges no zone', ch({ client: 'x', net: 'n' }, 0) === null && ch({ client: 'x', net: 'n' }, 0) === 'a' && ch({ client: 'x', net: 'n' }, 0) === 'a' && [1, 2, 3, 4, 5].every((i) => ch({ client: 'y' + i, net: 'n' }, 0) === null) && ch({ client: 'z', net: 'n' }, 0) === 'b')
// A heavy client (20 a second) and a quiet neighbour (1 a second) in one /24, for a minute. nginx refuses the heavy
// client's excess at pos_costly_ip; those refusals charge nothing, so the /24 sees about 2 + 1 a second and the
// neighbour is never refused. Charged zone by zone, the /24 would see 21 a second and refuse the neighbour.
const heavy = []
for (let sec = 0; sec < 60; sec++) {
  const ts = `22/Dec/2026:10:${String(Math.floor(sec / 60) + 1).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')} +0000`
  for (let i = 0; i < 20; i++) heavy.push(`192.0.2.10 [${ts}] "POST /api/scan HTTP/1.1" 200 10`)
  heavy.push(`192.0.2.20 [${ts}] "POST /api/scan HTTP/1.1" 200 10`)
}
const hv = replay(heavy, { perClient: true })
check('a heavy client and a quiet neighbour in one /24: the neighbour is never refused, the heavy client is, at its own zone', !hv.perClient['192.0.2.20'] && hv.perClient['192.0.2.10'] > 0 && hv.refused.pos_costly_net === 0 && hv.refused.pos_costly_ip > 0, JSON.stringify({ refused: hv.refused, perClient: hv.perClient }))
// 30 requests in one second from one address: 21 pass the per-client zone. 70 from 7 addresses of one /24: the network
// zone (61 at one instant) refuses 9 even though no one address is over its own.
const lines = [...Array.from({ length: 30 }, () => line('192.0.2.1', 0)), ...Array.from({ length: 70 }, (_, i) => line(`198.51.100.${i % 7}`, 1)), line('192.0.2.1', 5, '/api/signals'), 'garbage']
const r = replay(lines)
check('the replay: per client and per network apart, each refusal counted once at the zone that made it, other paths left out', r.requests === 100 && r.refused.stocks_req56 === 0 && r.refused.pos_costly_ip === 9 && r.refused.pos_costly_net === 9 && r.added === 9 + 9 && r.nets.pos_costly_net === 1 && r.clients.pos_costly_net === 7 && r.unparsed === 1, JSON.stringify(r))
// stocks_req56 is checked first, but a request a stricter new zone refuses charges it nothing: one client's 50 at once
// pass it (41 would), and the per-client zone refuses 29. Those are what the switch-on adds.
const today = replay(Array.from({ length: 50 }, () => line('192.0.2.1', 0, '/api/check_before_buy')))
check('...a client over the new zone is refused there, the zone in force is not charged by it', today.refused.stocks_req56 === 0 && today.refused.pos_costly_ip === 29 && today.added === 29, JSON.stringify(today))
const text = report(r)
check('the report says counts, never an address', /nginx would have refused 18 of 100 requests on expensive paths/.test(text) && !/\d+\.\d+\.\d+\.\d+|[0-9a-f]{1,4}:[0-9a-f]{1,4}:/.test(text), text)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exitCode = 1
