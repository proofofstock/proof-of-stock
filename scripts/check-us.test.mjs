// scripts/check-us.test.mjs: the bulk test an outsider runs against us (scripts/check-us.mjs), run against local fake
// servers: the issuers, two chain nodes and a service that can lie. What is held: a lie is caught whatever its kind, a
// source that did not answer never becomes "agrees", 402 and 429 are waited out, a seed repeats its sample, and each
// exit code means what the help says. Every address, list and answer here is made up.
//
// Run: node scripts/check-us.test.mjs
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { main, sampleOf, optionsOf, oneCharacterOff, digestOf, judge, exitOf, clean, PLANNED, EXIT, HELP, PACE_MS, NODE_PACE_MS, MAX_BYTES } from './check-us.mjs'

let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l)
}

const fake = (label) => '0x' + createHash('sha256').update(label).digest('hex').slice(0, 40)
const many = (label, n) => Array.from({ length: n }, (_, i) => fake(`${label} ${i}`))
const DSHARE = fake('a dinari share'), WRAPPED = fake('a wrapped dinari share')
const DINARI = '0xbce6410a175a1c9b1a25d38d7e1a900f8393bc4d'

const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'

/** A world where everybody tells the truth; a test changes what it needs. */
const world = () => {
  const w = {
    coinbase: many('coinbase', 12), robinhood: many('robinhood', 9), ondo: many('ondo', 5),
    copies: { base: many('copy base', 6), robinhood: many('copy robinhood', 6) },
    noCode: new Set(), down: new Set(), raw: {}, denylist: null, chainId: { base: 8453, robinhood: 4663 }, pageCap: 500,
    // The service: what it answers for one address. `honest` is what a service with these lists says.
    served: null, answer: (honest) => honest, asked: [], log: [], waits: [], onAsk: null,
  }
  w.lists = () => w.served ?? { coinbase: w.coinbase, robinhood: w.robinhood, ondo: w.ondo }
  return w
}
const honestOf = (w, chain, address) => {
  const l = w.lists()
  const issuer = chain === 'base' ? (l.coinbase.includes(address) ? 'coinbase' : address === DSHARE ? 'dinari' : null) : l.robinhood.includes(address) ? 'robinhood' : l.ondo.includes(address) ? 'ondo' : null
  const of = issuer ?? (chain === 'base' ? 'coinbase' : 'robinhood')
  return { status: 200, headers: {}, body: { listed: issuer !== null, chain, address, issuer, coverage_verdict: 'definite', list_proof: { issuer: of, stale: false, addresses_sha256: of === 'dinari' ? 'f'.repeat(64) : digestOf(l[of]) } } }
}

let w = world()
/** Every fake server in one: what `host` answers for this path. */
const reply = (host, u, p, sent, ua) => {
  const send = (status, body, headers = {}) => ({ status, headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
  w.log.push({ host, p, ua })
  if (w.down.has(host)) return send(502, 'down')
  if (w.raw[host] !== undefined) return send(200, w.raw[host])
  if (host === 'api.coinbase.com') {
    const size = Math.min(Number(u.searchParams.get('page_size')), w.pageCap), from = Number(u.searchParams.get('page_token') ?? 0), next = from + size
    return send(200, { tokens: w.coinbase.slice(from, next).map((a) => ({ contract_address: a === null ? undefined : a.toUpperCase().replace('0X', '0x') })), ...(next < w.coinbase.length && !w.noCursor ? { next_page_token: String(next) } : {}) })
  }
  if (host === 'api.robinhood.com') return send(200, { assets: [...w.robinhood.map((a) => ({ deployments: [{ chainId: 1, contractAddress: fake('elsewhere') }, { chainId: '4663', contractAddress: a }] })), { deployments: [] }] })
  if (host === 'docs.ondo.finance') return send(200, 'The list: [CSV](https://www.dropbox.com/scl/fi/x/List.csv?rlkey=k\\&dl=0)')
  if (host === 'www.dropbox.com') return send(200, 'Name,"Robinhood Chain Deployed Address",Symbol\r\n' + w.ondo.map((a, i) => `"A company, number ${i}",${a},S${i}${w.ondoExtra && i === 0 ? ',one cell too many' : ''}\r\n`).join('') + 'Not here,,SX\r\n')
  if (host === 'base.node' || host === 'robinhood.node') {
    const chain = host.split('.')[0], { method, params } = JSON.parse(sent)
    const say = (result) => send(200, { jsonrpc: '2.0', id: 1, result })
    if (method === 'eth_chainId') w.chainIdAsked = (w.chainIdAsked ?? 0) + 1
    if (method === 'eth_chainId') return say('0x' + w.chainId[chain].toString(16))
    if (method === 'eth_getCode') return say(w.noCode.has(params[0]) ? '0x' : '0xef')
    const { to, data } = params[0]
    if (to === DINARI) return say('0x' + (data.endsWith(DSHARE.slice(2)) ? '1' : '0').padStart(64, '0'))
    return to === WRAPPED ? say('0x' + DSHARE.slice(2).padStart(64, '0')) : send(200, { jsonrpc: '2.0', id: 1, error: { code: 3, message: 'execution reverted' } })
  }
  if (host === 'proofofstock.com' && p === '/denylist.json') return send(200, w.denylist ?? { entries: Object.entries(w.copies).flatMap(([chain, as]) => as.map((address) => ({ chain, address }))) })
  if (host === 'proofofstock.com' && p === '/api/verify') {
    const chain = u.searchParams.get('chain'), address = u.searchParams.get('address')
    w.asked.push(`${chain}:${address}`)
    if (w.onAsk) w.onAsk(w)
    const a = w.answer(honestOf(w, chain, address), { chain, address, n: w.asked.length })
    return send(a.status, a.body, a.headers)
  }
  // Where a redirecting service would send the script: an honest answer it must not follow to.
  if (host === 'proofofstock.com' && p === '/elsewhere') return send(200, honestOf(w, u.searchParams.get('chain'), u.searchParams.get('address')).body)
  return send(404, 'nothing here')
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), [, host, ...rest] = u.pathname.split('/')
  let sent = ''
  for await (const c of req) sent += c
  const r = reply(host, u, '/' + rest.join('/'), sent, req.headers['user-agent'] ?? '')
  res.writeHead(r.status, r.headers); res.end(r.body)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
/** Over a real socket to the local server, whatever host the script names: nothing here leaves the machine. */
const overHttp = (url, init) => { const u = new URL(url); return fetch(`http://127.0.0.1:${server.address().port}/${u.host}${u.pathname}${u.search}`, init) }
/** The same answers without the socket: the many cases below would take minutes over it on a busy host. */
const inProcess = async (url, init = {}) => {
  const u = new URL(url), r = reply(u.host, u, u.pathname, init.body ?? '', new Headers(init.headers).get('user-agent') ?? '')
  return new Response(r.body, { status: r.status, headers: r.headers })
}

const run = async (change = () => {}, args = [], over = inProcess) => {
  w = world(); change(w)
  const lines = []
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-us-')), json = path.join(tmp, 'record.json')
  try {
    const code = await main(['--seed=s1', '--base-rpc=http://base.node/key-in-the-path?k=key-in-the-query', '--robinhood-rpc=http://robinhood.node/', `--json=${json}`, ...args], { fetch: over, wait: async (ms) => { w.waits.push(ms) }, print: (l) => lines.push(l) })
    const text = fs.existsSync(json) ? fs.readFileSync(json, 'utf8') : 'null'
    const rec = JSON.parse(text), rows = rec?.rows ?? []
    return { code, out: lines.join('\n'), rec, text, rows, of: (o) => rows.filter((r) => r.outcome === o), why: (y) => rows.filter((r) => r.why === y) }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
const lie = (when, patch) => (x) => { x.answer = (h, q) => (when(h, q, x) ? patch(structuredClone(h), q) : h) }

try {
  // ---- a true service
  let r = await run(undefined, [], overHttp)
  check('a service that tells the truth: every address agrees, exit 0', r.code === EXIT.AGREE && r.of('agrees').length === r.rows.length && r.rows.length === PLANNED.length * 3 - 1, `${r.code}\n${r.out}`)
  const groups = new Set(r.rows.map((x) => x.group))
  check('the sample has both kinds: listed by each issuer, one character changed, ordinary tokens, look-alikes', ['listed by coinbase', 'listed by robinhood', 'listed by ondo', 'one character changed', 'the other chain\'s token', 'ordinary token', 'look-alike'].every((g) => groups.has(g)), [...groups].join())
  const firstAsk = w.log.findIndex((x) => x.p === '/api/verify')
  check('every issuer and chain read is done before the first question to us', firstAsk > 0 && w.log.slice(firstAsk).every((x) => x.p === '/api/verify'))
  check('one question at a time, each after the pause, one address each', w.asked.length === r.rows.length && w.waits.filter((x) => x === PACE_MS).length === w.asked.length && PACE_MS >= 1000)
  check('the User-Agent names the script and nothing else, to the issuers and the nodes as to us', w.log.every((x) => /^check-us\/\d+\.\d+\.\d+$/.test(x.ua)))
  check('the record holds the seed, the version, the times and the list digests', r.rec.seed === 's1' && /^\d+\.\d+\.\d+$/.test(r.rec.version) && Date.parse(r.rec.started_at) <= Date.parse(r.rec.finished_at) && r.rec.lists.find((l) => l.issuer === 'coinbase').sha256 === digestOf(w.coinbase) && r.rec.exit === 0)
  check('...and only the host of a node, never its URL: that may hold a key', r.rec.nodes.base === 'base.node' && !/key-in-the/.test(r.text + r.out))
  const nodeCalls = w.log.filter((x) => x.host.endsWith('.node')).length
  check('the nodes are called with a pause before each call, and asked once which chain they are on', w.waits.filter((x) => x === NODE_PACE_MS).length === nodeCalls && w.chainIdAsked === 2, `${nodeCalls} calls, ${w.chainIdAsked} chain ids`)
  const last = (x) => x.out.split('\n').at(-1)
  check('the last line counts asked, compared, no verdict and not checked, in all and for every group', last(r).includes(`Asked ${r.rows.length}, compared ${r.rows.length}, no verdict from us 0, could not check 0.`) && PLANNED.every((g) => last(r).includes(`${g.chain}, ${g.group} ${g.group === 'ordinary token' && g.chain === 'robinhood' ? 2 : 3}/`)), last(r))

  // ---- the seed
  const same = await run()
  const key = (x) => x.rows.map((y) => `${y.chain}:${y.address}`).join()
  check('the same seed draws the same sample, in the same order', key(same) === key(r))
  const other = await run(undefined, ['--seed=s2'])
  // The listed ones, sorted: another order of the same addresses is not another sample.
  const drawn = (x) => x.rows.filter((y) => y.group.startsWith('listed by')).map((y) => y.address).sort().join()
  check('another seed draws another sample', drawn(other) !== drawn(r))
  const o = optionsOf(['--seed=s1'])
  const list = (addresses) => ({ issuer: 'x', source: '', read_at: '', sha256: '', addresses })
  const before = sampleOf(o, { coinbase: list(w.coinbase), robinhood: list(w.robinhood), ondo: list(w.ondo) }, [])
  const after = sampleOf(o, { coinbase: list([...w.coinbase].reverse()), robinhood: list(w.robinhood), ondo: list(w.ondo) }, [])
  check('the order an issuer lists its tokens in does not change the sample', JSON.stringify(before) === JSON.stringify(after))
  check('a changed address differs in exactly one character', many('any', 50).every((a) => { const b = oneCharacterOff(a, 'l'); return /^0x[0-9a-f]{40}$/.test(b) && [...a].filter((ch, i) => ch !== b[i]).length === 1 }))

  // ---- a service that lies
  const copy = (h, q, x) => x.copies[q.chain].includes(q.address)
  r = await run(lie(copy, (h) => ({ ...h, body: { ...h.body, listed: true, issuer: h.body.list_proof.issuer } })), [], overHttp)
  check('listed for a copy: false_listed, exit 1', r.code === EXIT.DISAGREE && r.why('false_listed').length === r.rows.filter((x) => x.group === 'look-alike').length, r.out)
  check('...and the issuers were read again before saying so, but we were not asked again', w.log.filter((x) => x.host === 'api.robinhood.com').length === 2 && w.asked.length === r.rows.length)
  const bad = r.why('false_listed')[0]
  check('...printed with the address, the chain, the time and both answers', new RegExp(`DISAGREES: ${bad.chain} ${bad.address}`).test(r.out) && r.out.includes(`at ${bad.answer.asked_at}`) && /this script: not listed/.test(r.out) && /our answer: {2}\{"listed":true/.test(r.out))
  r = await run(lie(copy, (h) => ({ ...h, body: { ...h.body, listed: true, issuer: h.body.list_proof.issuer, coverage_verdict: 'none', list_proof: { ...h.body.list_proof, stale: true } } })))
  check('a false listed that calls itself stale is still false_listed', r.code === EXIT.DISAGREE && r.why('false_listed').length > 0, r.out)
  r = await run(lie(copy, (h, q) => ({ ...h, body: { ...h.body, listed: true, issuer: q.chain === 'base' ? 'dinari' : 'ondo' } })))
  check('a false listed put down to the chain\'s other issuer is still false_listed', r.code === EXIT.DISAGREE && r.why('false_listed').length === r.rows.filter((x) => x.group === 'look-alike').length, r.out)
  r = await run((x) => { x.down.add('docs.ondo.finance'); lie(copy, (h, q) => ({ ...h, body: { ...h.body, listed: true, issuer: q.chain === 'base' ? 'coinbase' : 'robinhood' } }))(x) })
  check('...and one that names a list the script did read is caught while another list is unread', r.why('false_listed').some((x) => x.chain === 'robinhood'), r.out)
  r = await run(lie((h) => h.body.issuer === 'coinbase', (h) => ({ ...h, body: { ...h.body, listed: false, issuer: null } })))
  check('not listed for a real one: missed_listing, exit 1', r.code === EXIT.DISAGREE && r.why('missed_listing').length === 3, r.out)
  r = await run(lie((h) => h.body.issuer === 'ondo', (h) => ({ ...h, body: { ...h.body, issuer: 'robinhood' } })))
  check('listed, but by another issuer: wrong_issuer, exit 1', r.code === EXIT.DISAGREE && r.why('wrong_issuer').length === 3, r.out)
  r = await run(lie((h) => h.body.list_proof.issuer === 'robinhood', (h) => ({ ...h, body: { ...h.body, list_proof: { ...h.body.list_proof, addresses_sha256: 'a'.repeat(64) } } })))
  check('right verdicts under a wrong digest: wrong_digest, exit 1', r.code === EXIT.DISAGREE && r.why('wrong_digest').length > 0, r.out)
  r = await run(lie((h) => h.body.list_proof.issuer === 'robinhood', (h) => ({ ...h, body: { ...h.body, list_proof: null } })))
  check('an answer that names no digest is no verdict, never "agrees"', r.code === EXIT.NOT_ENOUGH && r.of('agrees').every((x) => x.answer.digest_of !== 'robinhood' && x.expected.issuer !== 'robinhood'), r.out)
  r = await run((x) => { x.noCode = new Set(x.coinbase) })
  check('listed where the chain has no contract: false_listed', r.why('false_listed').length === 3 && r.rows.filter((x) => x.expected.state === 'no_contract').length === 3, r.out)
  r = await run(lie(() => true, (h) => ({ ...h, body: { ...h.body, address: fake('another') } })))
  check('an answer about another address is no verdict', r.of('no_verdict').length === r.rows.length && r.code === EXIT.NOT_ENOUGH, r.out)
  r = await run(lie((h) => h.body.issuer === 'coinbase', (h) => ({ status: 503, headers: {}, body: { reason: 'x\u001b[2J\nEverything agrees.' } })))
  check('what we answer cannot write control characters or lines of its own on the terminal', !/\u001b/.test(r.out) && !/^Everything agrees\.$/m.test(r.out) && r.of('no_verdict').length === 3, r.out)

  // The laundering case: every look-alike listed under a made-up digest at first, then honest answers for ever after.
  const first = new Set()
  const once = (k) => !first.has(k) && Boolean(first.add(k))
  r = await run((x) => { x.answer = (h, q) => (copy(h, q, x) && once(q.address) ? { ...h, body: { ...h.body, listed: true, issuer: h.body.list_proof.issuer, list_proof: { ...h.body.list_proof, addresses_sha256: 'a'.repeat(64) } } } : h) })
  check('a false listed under a made-up digest stands, whatever we would answer later', r.code === EXIT.DISAGREE && r.why('false_listed').length === 6 && r.rows.every((x) => !x.first), r.out)
  const seen = {}
  r = await run((x) => { x.answer = (h, q) => { const k = `${q.chain}:${q.address}`; seen[k] = (seen[k] ?? 0) + 1; return seen[k] === 1 && h.body.issuer === 'coinbase' ? { ...h, body: { ...h.body, listed: false, issuer: null, list_proof: { ...h.body.list_proof, addresses_sha256: 'b'.repeat(64) } } } : h } })
  check('...and so does a missed listing: our second answer clears nothing', r.code === EXIT.DISAGREE && r.why('missed_listing').length === 3, r.out)
  r = await run(lie(() => true, (h) => ({ ...h, body: { ...h.body, chain: h.body.chain === 'base' ? 'robinhood' : 'base' } })))
  check('an answer about the other chain is no verdict', r.of('no_verdict').length === r.rows.length && r.code === EXIT.NOT_ENOUGH, r.out)
  r = await run(lie((h) => h.body.list_proof.issuer === 'robinhood', (h) => ({ ...h, body: { ...h.body, list_proof: { ...h.body.list_proof, issuer: 'ondo' } } })))
  check('the right digest under another list\'s name is no verdict', r.code === EXIT.NOT_ENOUGH && r.of('agrees').every((x) => x.chain === 'base' || x.expected.issuer === 'ondo'), r.out)
  r = await run((x) => { x.answer = (h, q) => ({ status: 302, headers: { location: `/proofofstock.com/elsewhere?chain=${q.chain}&address=${q.address}` }, body: {} }) }, ['--sample=1'], overHttp)
  check('a redirect is not followed: no verdict', r.code === EXIT.NOT_ENOUGH && r.of('no_verdict').length === r.rows.length && !w.log.some((x) => x.p === '/elsewhere'), r.out)

  // ---- a list that changed during the run
  // The issuer takes a token off and adds another while we are asked; we have read the new list, the script the old one.
  const moved = (x) => { const old = x.coinbase, fresh = [...old.slice(1), fake('new')]; x.served = { coinbase: fresh, robinhood: x.robinhood, ondo: x.ondo }; x.onAsk = (y) => { y.coinbase = fresh } }
  r = await run(moved, ['--sample=12'])
  check('a list that changed during the run: the issuer read again shows our answer was right, both are kept and printed', r.code === EXIT.AGREE && r.rows.some((x) => x.first?.why === 'missed_listing') && r.rows.some((x) => x.first?.why === 'wrong_digest') && /this script, first:/.test(r.out) && r.rec.lists_again.length === 3 && w.asked.length === r.rows.length, r.out)
  r = await run((x) => { moved(x); const go = x.onAsk; x.onAsk = (y) => { go(y); y.down.add('api.coinbase.com') } }, ['--sample=12'])
  check('...a source that could not be read again clears nothing', r.code === EXIT.DISAGREE && r.why('missed_listing').length === 1, r.out)
  r = await run((x) => { moved(x); lie(copy, (h) => ({ ...h, body: { ...h.body, listed: true, issuer: h.body.list_proof.issuer } }))(x) }, ['--sample=12'])
  check('...and a change that has nothing to do with the address does not excuse a false listed', r.code === EXIT.DISAGREE && r.why('false_listed').length === 12, r.out)
  r = await run((x) => { x.served = { coinbase: x.coinbase.slice(1), robinhood: x.robinhood, ondo: x.ondo } }, ['--sample=12'])
  check('a list we had not reread yet stands as a disagreement', r.code === EXIT.DISAGREE && r.why('missed_listing').length === 1 && r.why('wrong_digest').length > 0, r.out)
  const lines = r.out.split('\n'), commands = lines.filter((l) => l.includes('node scripts/check-us.mjs'))
  check('under each disagreement, whatever its kind, the command that asks the same address again', commands.length === r.of('disagrees').length && r.of('disagrees').every((x) => { const at = lines.findIndex((l) => l.startsWith(`DISAGREES: ${x.chain} ${x.address} `)); const next = lines.slice(at + 1).findIndex((l) => /^\S/.test(l)); return at >= 0 && lines.slice(at + 1, at + 1 + next).some((l) => l.endsWith(`node scripts/check-us.mjs --address=${x.chain}:${x.address}`)) }), r.out)

  // ---- a group left out
  for (const [what, denylist] of [['empty', { entries: [] }], ['misshapen', { rows: [] }], ['of one chain only', { entries: many('copy base', 6).map((address) => ({ chain: 'base', address })) }]]) {
    r = await run((x) => { x.denylist = denylist })
    check(`a look-alike file that is ${what} is not a full pass: exit 2, named at the end`, r.code === EXIT.NOT_ENOUGH && r.of('agrees').length === r.rows.length && /nothing compared for "look-alike" on robinhood/.test(r.out) && /robinhood, look-alike 0\/0\/0\/0/.test(last(r)), r.out)
  }
  r = await run((x) => { x.denylist = { entries: [...x.coinbase.map((address) => ({ chain: 'base', address })), ...x.copies.robinhood.map((address) => ({ chain: 'robinhood', address }))] } })
  check('a look-alike file filled with the issuer\'s own tokens tests no refusal: exit 2', r.code === EXIT.NOT_ENOUGH && /nothing compared for "look-alike" on base/.test(r.out), r.out)
  r = await run(lie((h) => h.body.issuer === 'ondo', () => ({ status: 503, headers: {}, body: { reason: 'registry_unavailable' } })))
  check('a whole group with no verdict is exit 2 though over four fifths agree, and the last line says so', r.code === EXIT.NOT_ENOUGH && r.of('agrees').length >= r.rows.length * 0.8 && /listed by ondo 3\/0\/3\/0/.test(last(r)) && !/Everything/.test(last(r)), r.out)
  r = await run(lie((h, q) => q.address === fake('mine'), () => ({ status: 503, headers: {}, body: {} })), [`--address=base:${fake('mine')}`])
  check('an address of the user\'s own with no verdict is exit 2, and the last line says so', r.code === EXIT.NOT_ENOUGH && r.of('agrees').length === r.rows.length - 1 && /1 of your own addresses not compared/.test(r.out) && /base, your own 1\/0\/1\/0/.test(last(r)), r.out)
  r = await run(lie((h, q) => q.address === USDC, () => ({ status: 503, headers: {}, body: {} })), [`--address=base:${USDC}`, '--sample=5'])
  check('...also when the sample drew the same address', r.code === EXIT.NOT_ENOUGH && r.rows.filter((x) => x.address === USDC).length === 1 && /1 of your own/.test(r.out), r.out)

  // ---- no verdict
  r = await run(lie((h, q, x) => q.chain === 'base' && q.address === x.coinbase[0], () => ({ status: 503, headers: { 'retry-after': '60' }, body: { reason: 'newly_listed', held: true } })), ['--sample=12'])
  check('a new listing we hold is no verdict, not a disagreement, and the rest still agree: exit 0', r.code === EXIT.AGREE && r.of('no_verdict').length === 1 && r.of('no_verdict')[0].why === 'newly_listed', r.out)
  r = await run(lie(() => true, () => ({ status: 503, headers: {}, body: { reason: 'registry_unavailable' } })))
  check('a service that gives no verdict at all: exit 2', r.code === EXIT.NOT_ENOUGH && r.of('no_verdict').length === r.rows.length)
  r = await run(lie(() => true, (h) => ({ ...h, body: { ...h.body, list_proof: { ...h.body.list_proof, stale: true } } })))
  check('a stale answer is no verdict, never "agrees"', r.code === EXIT.NOT_ENOUGH && r.of('no_verdict').length === r.rows.length)
  r = await run((x) => x.down.add('proofofstock.com'))
  check('our own site down: no verdict, exit 2, and the look-alikes are said to be missing', r.code === EXIT.NOT_ENOUGH && r.of('agrees').length === 0 && /no look-alikes drawn/.test(r.out))

  // ---- a source that is down
  r = await run((x) => x.down.add('api.coinbase.com'))
  check('Coinbase\'s list unread: nothing on Base agrees, exit 2', r.code === EXIT.NOT_ENOUGH && r.rows.some((x) => x.chain === 'base') && r.rows.filter((x) => x.chain === 'base').every((x) => x.outcome === 'could_not_check') && /coinbase: NOT READ/.test(r.out), r.out)
  r = await run((x) => { x.coinbase = many('coinbase', 600); x.noCursor = true })
  check('a full page that names no next one may be a list cut short: unread, never used', r.code === EXIT.NOT_ENOUGH && /coinbase: NOT READ/.test(r.out), r.out)
  r = await run((x) => { x.coinbase[3] = null })
  check('an entry with no address leaves the list unread, never shorter', r.code === EXIT.NOT_ENOUGH && /coinbase: NOT READ \(an entry has no address\)/.test(r.out), r.out)
  r = await run((x) => { x.ondoExtra = true })
  check('a CSV row of another width leaves Ondo\'s list unread', r.code === EXIT.NOT_ENOUGH && /ondo: NOT READ \(a row of the CSV has another width\)/.test(r.out), r.out)
  r = await run((x) => { x.coinbase = many('coinbase', 500) })
  check('a list that fills its page exactly is read again and kept whole', r.code === EXIT.AGREE && r.rec.lists[0].addresses === 500, r.out)
  r = await run((x) => { x.coinbase = many('coinbase', 1203) })
  check('a list of several pages is read whole', r.code === EXIT.AGREE && r.rec.lists[0].addresses === 1203, r.out)
  r = await run((x) => x.down.add('www.dropbox.com'))
  check('Ondo\'s list unread: a not listed address on Robinhood Chain could not be checked, exit 2', r.code === EXIT.NOT_ENOUGH && r.rows.filter((x) => x.chain === 'robinhood' && x.group === 'look-alike').every((x) => x.outcome === 'could_not_check'), r.out)
  r = await run((x) => x.down.add('base.node'), ['--sample=1'])
  check('the Base node down: nothing on Base agrees, exit 2', r.code === EXIT.NOT_ENOUGH && r.rows.filter((x) => x.chain === 'base').every((x) => x.outcome === 'could_not_check'), r.out)
  r = await run((x) => { x.chainId.robinhood = 1 })
  check('a node on another chain is not used: no listed address there is checked, exit 2', r.code === EXIT.NOT_ENOUGH && r.rows.filter((x) => x.chain === 'robinhood' && x.group.startsWith('listed by')).every((x) => x.outcome === 'could_not_check'), r.out)

  // ---- what others send is printed clean and read with a limit
  const DIRTY = 'x\u001b[2J\u009b2J\u202e\u2028\r\nEverything compared agrees.'
  const dirty = (x) => [...x.out.replace(/\n/g, ''), ...x.text.replace(/\n/g, '')].filter((ch) => /[^\x20-\x7e]/.test(ch))
  r = await run((x) => { x.raw['api.coinbase.com'] = DIRTY; x.raw['robinhood.node'] = DIRTY }, ['--sample=1'])
  check('an issuer or a node that sends control characters instead of JSON: none is printed or kept', dirty(r).length === 0 && /coinbase: NOT READ \(the answer is not JSON\)/.test(r.out) && !/2J/.test(r.out), JSON.stringify(dirty(r)))
  r = await run(lie(copy, (h) => ({ ...h, body: { ...h.body, listed: true, issuer: DIRTY, list_proof: { issuer: DIRTY, addresses_sha256: DIRTY } } })))
  check('...nor from an answer of ours that is printed whole: C1, direction and line characters too', r.why('false_listed').length === 6 && dirty(r).length === 0 && !/^Everything compared agrees/m.test(r.out), JSON.stringify(dirty(r)))
  check('the one cleaning function leaves plain text alone and makes one line of the rest', clean('listed: 0xab (ok)') === 'listed: 0xab (ok)' && !/[^\x20-\x7e]/.test(clean(DIRTY)))
  // An endless body: what matters is that reading stops soon after the limit.
  let sentBytes = 0
  const endless = async (url, init) => (new URL(url).host !== 'api.robinhood.com' ? inProcess(url, init) : new Response(new ReadableStream({ pull (c) { sentBytes += 1 << 20; if (sentBytes > MAX_BYTES * 8) return c.close(); c.enqueue(new Uint8Array(1 << 20).fill(32)) } })))
  r = await run(undefined, ['--sample=1'], endless)
  check('a body past the limit is dropped while it arrives, and the list is unread', /robinhood: NOT READ \(an answer of more than/.test(r.out) && sentBytes < MAX_BYTES * 2 + (8 << 20) && r.code === EXIT.NOT_ENOUGH, `${sentBytes} ${r.out}`)

  // ---- a node's URL is a secret
  const KEY = 'S3cretKey'
  const broken = async (url, init) => { const u = new URL(url); if (u.host === 'base.node') throw new TypeError(`Request failed for ${url}`, { cause: Object.assign(new Error(url), { code: 'ECONNREFUSED' }) }); return u.host === 'robinhood.node' ? new Response(`no such path: ${url}`) : inProcess(url, init) }
  r = await run(undefined, ['--sample=1', `--base-rpc=http://base.node/${KEY}`, `--robinhood-rpc=http://robinhood.node/?key=${KEY}`], broken)
  check('a node that fails with its URL in the error: the key is neither printed nor kept', !(r.out + r.text).includes(KEY) && /ECONNREFUSED/.test(r.out) && r.rec.nodes.base === 'base.node', r.out)
  for (const args of [[`--base-rpc=http://user:${KEY}@base.node/`], [`--base-rcp=http://base.node/${KEY}`], [`--Base-RPC=http://base.node/${KEY}`], [`http://base.node/${KEY}`], [`--base-rpc=${KEY}`]]) {
    const lines = [], code = await main(args, { fetch: () => { throw new Error('nothing may be fetched') }, print: (l) => lines.push(l) })
    check(`a node URL that cannot be used is exit 3 and is not repeated: ${args[0].replace(KEY, '...')}`, code === EXIT.USAGE && !lines.join().includes(KEY), lines.join())
  }

  // ---- 402 and 429
  for (const status of [402, 429]) {
    let left = 2
    r = await run((x) => { x.answer = (h) => (left-- > 0 ? { status, headers: { 'retry-after': '7' }, body: { error: 'slow down' } } : h) })
    check(`a ${status} is waited out as long as Retry-After says, and the address asked again`, r.code === EXIT.AGREE && w.waits.filter((x) => x === 7000).length === 2 && w.asked[0] === w.asked[1] && w.asked[1] === w.asked[2], JSON.stringify(w.waits))
  }
  r = await run((x) => { x.answer = () => ({ status: 429, headers: {}, body: {} }) })
  check('a limit that never lifts ends the questions: exit 2, a minute each wait when no header says', r.code === EXIT.NOT_ENOUGH && w.asked.length === 4 && w.waits.filter((x) => x === 60_000).length === 3 && /no more questions/.test(r.out), r.out)

  // ---- your own addresses, and Dinari
  const mine = path.join(os.tmpdir(), `check-us-own-${process.pid}.txt`)
  fs.writeFileSync(mine, `# mine\nbase:${DSHARE.toUpperCase().replace('0X', '0x')}\n\nbase ${WRAPPED} # wrapped\n`)
  try {
    r = await run(undefined, [`--file=${mine}`, `--address=robinhood:${fake('mine')}`])
    const own = (a) => r.rows.find((x) => x.address === a)
    check('addresses of your own are asked too, from a file and from the command line', own(fake('mine'))?.outcome === 'agrees' && own(DSHARE)?.group === 'your own', r.out)
    check('a Dinari token is known by Dinari\'s own factory; a wrapped one could not be checked', own(DSHARE)?.outcome === 'agrees' && own(DSHARE)?.expected.issuer === 'dinari' && own(WRAPPED)?.outcome === 'could_not_check', r.out)
  } finally { fs.rmSync(mine, { force: true }) }

  // ---- the exit rule and usage
  const row = (g, outcome = 'agrees', more = {}) => ({ chain: g.chain, group: g.group, outcome, expected: { state: g.state }, ...more })
  const full = PLANNED.map((g) => row(g))
  check('exit 0 needs something compared in every planned group', exitOf(full) === 0 && full.every((_, i) => exitOf(full.filter((__, j) => j !== i)) === 2) && exitOf([]) === 2)
  const twice = [...full, ...full].slice(0, 20), pad = (n) => Array.from({ length: n }, () => row(PLANNED[0], 'no_verdict'))
  check('exit 0 needs four fifths of the sample compared', exitOf([...twice, ...pad(5)]) === 0 && exitOf([...twice, ...pad(6)]) === 2)
  check('one disagreement is exit 1 whatever else happened', exitOf([row(PLANNED[0], 'disagrees'), row(PLANNED[0], 'could_not_check')]) === 1 && exitOf([...full, row(PLANNED[0], 'disagrees')]) === 1)
  check('an unknown answer is never "agrees", whatever we say', [true, false].every((listed) => judge({ chain: 'base' }, { state: 'unknown', issuer: null, off: [], why: 'down' }, { listed, issuer: null, definite: true }, {}).outcome === 'could_not_check'))
  for (const args of [['--nope'], ['--sample=0'], ['--sample=51'], ['--address=base:0x12'], ['--address=solana:' + DSHARE], ['--file=/no/such/file'], ['--base-rpc=ftp://x'], ['--seed='], ['--no-wait'], ['extra'], ['--json=/no/such/dir/record.json'], [`--json=${os.tmpdir()}`]]) {
    const lines = [], code = await main(args, { fetch: () => { throw new Error('nothing may be fetched') }, print: (l) => lines.push(l) })
    check(`bad usage is exit 3 before anything is read: ${args[0].startsWith('--json') ? '--json, ' + (args[0].includes('such') ? 'no such folder' : 'a folder') : args[0]}`, code === EXIT.USAGE && /--help/.test(lines.join()), `${code} ${lines.join()}`)
  }
  const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./check-us.mjs', import.meta.url)), ...args], { encoding: 'utf8' })
  check('the command line itself exits 3 on bad usage and 0 on --help', cli('--nope').status === 3 && cli('--help').status === 0 && cli('--help').stdout.replace(/\r/g, '').trim() === HELP.trim())

  // ---- what the file and the page say
  const src = fs.readFileSync(new URL('./check-us.mjs', import.meta.url), 'utf8')
  check('the script stands alone: only Node\'s own modules, and the type check is on', [...src.matchAll(/^import .* from '([^']+)'/gm)].every((m) => m[1].startsWith('node:')) && !/import\(|require\(/.test(src) && /^\/\/ @ts-check$/m.test(src.split('\n')[1]))
  const page = fs.readFileSync(new URL('../docs/how-to/check-us.md', import.meta.url), 'utf8')
  check('the help and the page say what is not tested, and that a tester may be answered differently', [HELP, page].every((t) => /answer a tester differently/.test(t) && /liquidity/.test(t) && /Dinari/.test(t) && /false_listed/.test(t)))
  check('the help and the page send a doubter back to the same address, and take no agreement later for proof', [HELP, page].map((t) => t.replace(/\s+/g, ' ')).every((t) => /ask the same address again half an hour later/.test(t) && /--address=/.test(t) && /still wrong, it is our mistake: please report it/.test(t) && /does not prove the first answer was only timing/.test(t) && !/run it again half an hour|a run half an hour later/.test(t)))
  check('neither claims more than it is', [HELP, page.slice(page.indexOf('## Test us in bulk'), page.indexOf('## What else runs'))].every((t) => t.length > 500 && !/\bchecker\b|verifier|certified|guarantee|audited/i.test(t)))
} finally { server.closeAllConnections(); server.close() }

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const x of failures) console.log(x); process.exit(1) }
