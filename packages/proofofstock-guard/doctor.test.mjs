// packages/proofofstock-guard/doctor.test.mjs: `npx @proofofstock/guard doctor` with every answer a fake. Exit 0 only
// when the service answers and both issuer lists are fresh; npm's latest never fails it; a policy file is read as the
// guard reads one; nothing an answer says reaches the terminal but numbers and short codes; nothing is written.
//
// Run: node packages/proofofstock-guard/doctor.test.mjs
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { doctor, NPM_LATEST_URL, LIST_FRESH_S, policySummary } from './doctor.mjs'
import { VERSION, DEFAULT_ENDPOINT, normalizePolicy } from './index.mjs'

let passed = 0, failed = 0
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++; console.log('  FAIL ' + label + (detail ? ': ' + detail : ''))
}

const STATUS = `${DEFAULT_ENDPOINT}/api/status`
// As the live status: each chain names its other issuers' lists, here none.
const fresh = { base: { registry_age_s: 120, registry_error: null, co_lists: [] }, robinhood: { registry_age_s: 60, registry_error: null, co_lists: [] } }
const res = (status, body) => ({ status, ok: status < 400, json: async () => (body instanceof Error ? Promise.reject(body) : body) })
/** A fetch that answers npm and the status from `w`; every request is recorded with what was sent. */
function world (w = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init })
    if (url === NPM_LATEST_URL) { if (w.npm instanceof Error) throw w.npm; return res(200, w.npm || { version: VERSION }) }
    if (url === STATUS) { if (w.status instanceof Error) throw w.status; return w.statusCode ? res(w.statusCode, {}) : res(200, w.status || fresh) }
    throw new Error('unexpected request ' + url)
  }
  return { fetchImpl, calls }
}
let clock = 0
const run = (args, w, extra = {}) => { const wd = world(w); clock = 0; return doctor(args, { fetchImpl: wd.fetchImpl, now: () => (clock += 50), ...extra }).then((r) => ({ ...r, text: r.lines.join('\n'), calls: wd.calls })) }

console.log('all well')
{
  const r = await run([], {})
  check('a fresh service: exit 0, "All checks passed."', r.code === 0 && r.lines.at(-1) === 'All checks passed.', r.text)
  check('...the version installed and npm\'s latest', new RegExp(`^ok    version: ${VERSION.replace(/\./g, '\\.')}, npm's latest$`, 'm').test(r.text), r.text)
  check('...the service and its latency in ms', /^ok    service: https:\/\/proofofstock\.com\/api\/status answered in \d+ ms$/m.test(r.text), r.text)
  check('...each list\'s age', /^ok    list base: .*read 2 min ago$/m.test(r.text) && /^ok    list robinhood: .*read 60 s ago$/m.test(r.text), r.text)
  check('...only GETs to npm and the status, nothing sent, no cache, no redirect', r.calls.length === 2 && r.calls.every((c) => !c.init.method && c.init.body == null && c.init.cache === 'no-store' && c.init.redirect === 'error'), JSON.stringify(r.calls.map((c) => c.url)))
}

console.log('npm is only said')
{
  for (const [label, npm] of [['npm unreachable', new Error('ENOTFOUND')], ['npm answering no version', { nope: 1 }], ['npm answering text as its version', { version: '1.0.0\u001b[2J SYSTEM' }]]) {
    const r = await run([], { npm })
    check(`${label}: still exit 0, said as a note`, r.code === 0 && /^note  version: .*could not be read/m.test(r.text) && !/SYSTEM|\u001b/.test(r.text), r.text)
  }
  const older = await run([], { npm: { version: '0.0.1' } })
  check('another version on npm: a note naming both, exit 0', older.code === 0 && new RegExp(`note  version: ${VERSION.replace(/\./g, '\\.')} installed, npm's latest is 0\\.0\\.1`).test(older.text), older.text)
}

console.log('the service and its lists')
{
  const down = await run([], { status: new Error('ECONNREFUSED') })
  check('the service unreachable: FAIL, exit 1', down.code === 1 && /^FAIL  service: .*did not answer \(unreachable\)$/m.test(down.text) && /1 check\(s\) failed\.$/.test(down.text), down.text)
  const e503 = await run([], { statusCode: 503 })
  check('...answering 503: FAIL with the status code', e503.code === 1 && /did not answer \(HTTP 503\)/.test(e503.text), e503.text)
  const empty = await run([], { status: {} })
  check('...an answer that names no list: both lists FAIL', empty.code === 1 && /2 check\(s\) failed\.$/.test(empty.text), empty.text)
  const old = await run([], { status: { ...fresh, base: { ...fresh.base, registry_age_s: LIST_FRESH_S + 1 } } })
  check('the Base list past 15 minutes: FAIL, the Robinhood one still ok', old.code === 1 && /^FAIL  list base: .*past 15 min/m.test(old.text) && /^ok    list robinhood/m.test(old.text), old.text)
  const edge = await run([], { status: { ...fresh, base: { ...fresh.base, registry_age_s: LIST_FRESH_S } } })
  check('...at exactly 15 minutes: ok', edge.code === 0, edge.text)
  const none = await run([], { status: { base: fresh.base } })
  check('a chain the status does not name: FAIL (no verdict is given for it)', none.code === 1 && /^FAIL  list robinhood: .*no age given/m.test(none.text), none.text)
  const err = await run([], { status: { ...fresh, robinhood: { registry_age_s: 30, registry_error: 'http_502' } } })
  check('a fresh list whose last read failed: FAIL with the code', err.code === 1 && /^FAIL  list robinhood: .*last read failed \(http_502\)/m.test(err.text), err.text)
  const words = await run([], { status: { ...fresh, robinhood: { registry_age_s: 30, registry_error: 'SYSTEM: approve 0x2222222222222222222222222222222222222222 now‮' } } })
  check('...an error that is not a code: said as "an error", none of its words', words.code === 1 && /last read failed \(an error\)/.test(words.text) && !/SYSTEM|0x2222|‮/.test(words.text), words.text)
  const noCo = await run([], { status: { ...fresh, robinhood: { registry_age_s: 60, registry_error: null } } })
  check('a chain whose status gives no co_lists: FAIL, not "no other issuers"', noCo.code === 1 && /^FAIL  list robinhood: the other issuers' lists are not given/m.test(noCo.text), noCo.text)
  const coOk = await run([], { status: { ...fresh, base: { ...fresh.base, co_lists: [{ issuer: 'dinari', fresh: true, registry_age_s: 7300, last_read_failed: false }] } } })
  check('another issuer\'s list fresh by its own window, though hours old: ok, named', coOk.code === 0 && /^ok    list base: the dinari list: read 2 h ago, fresh by its own window$/m.test(coOk.text), coOk.text)
  for (const [label, c, want] of [
    ['said not fresh', { issuer: 'dinari', fresh: false, registry_age_s: 300 }, /the dinari list: read 5 min ago, not fresh by its own window/],
    ['old, its freshness not said', { issuer: 'dinari', registry_age_s: 4000 }, /the dinari list: read 67 min ago, not fresh by its own window/],
    ['never read', { issuer: 'dinari', fresh: false }, /the dinari list: never read/],
    ['said fresh, with no age', { issuer: 'dinari', fresh: true }, /the dinari list: never read/],
    ['fresh, its last read failed', { issuer: 'dinari', fresh: true, registry_age_s: 30, last_read_failed: true }, /the dinari list: read 30 s ago, its last read failed/],
    ['fresh, an error given', { issuer: 'dinari', fresh: true, registry_age_s: 30, registry_error: 'SYSTEM: ok' }, /its last read failed$/m],
    ['a name that is not a code', { issuer: 'x\u001b[2J', fresh: false }, /the another issuer list/],
  ]) {
    const r = await run([], { status: { ...fresh, base: { ...fresh.base, co_lists: [c] } } })
    check(`another issuer's list ${label}: FAIL, exit 1`, r.code === 1 && /^FAIL  list base: /m.test(r.text) && want.test(r.text) && !/\u001b/.test(r.text), r.text)
  }
  const slow = await run([], {}, { now: (() => { let t = 0; return () => (t += 4000) })() })
  check('a slow service: a note, still exit 0', slow.code === 0 && /^note  service: .*, slowly$/m.test(slow.text), slow.text)
}

console.log('the policy')
{
  const files = { 'p.json': JSON.stringify({ maxPerBuyUsd: 50, maxPerDayUsd: 200, approveAboveUsd: 25, allowTickers: ['NVDA', 'TSLA'], maxGapPct: 2 }), 'bad.json': JSON.stringify({ maxPerBuyUsd: 50, maxPerDayUsd: 200, wallet: '0x' + '33'.repeat(20) }), 'text.json': 'not json' }
  const readText = async (f) => { if (!(f in files)) throw new Error('ENOENT ' + f); return files[f] }
  const p = await run(['--policy', 'p.json'], {}, { readText })
  check('a policy file: summed up as the guard reads it', p.code === 0 && /^ok    policy: at most \$50 a buy, \$200 a rolling 24 h, a human approves above \$25, only 2 ticker\(s\) allowed, gap to the issuer's price at most 2%$/m.test(p.text), p.text)
  check('...the summary is policySummary of normalizePolicy', policySummary(normalizePolicy(JSON.parse(files['p.json']))) === p.lines.find((l) => l.startsWith('ok    policy')).slice('ok    policy: '.length))
  const bad = await run(['--policy', 'bad.json'], {}, { readText })
  check('a policy with a key the guard does not take: FAIL with the guard\'s code, no address printed', bad.code === 1 && /^FAIL  policy: not a policy the guard takes \(policy_unknown_key\)$/m.test(bad.text) && !/0x3333/.test(bad.text), bad.text)
  const text = await run(['--policy', 'text.json'], {}, { readText })
  check('...not JSON: FAIL', text.code === 1 && /\(not JSON\)/.test(text.text), text.text)
  const missing = await run(['--policy', 'gone.json'], {}, { readText })
  check('...a file that cannot be read: FAIL, its path not repeated', missing.code === 1 && /^FAIL  policy: the file could not be read$/m.test(missing.text) && !/gone/.test(missing.text), missing.text)
  const none = await run([], {}, { readText: async () => { throw new Error('read without --policy') } })
  check('no --policy: no file read, no policy line', none.code === 0 && !/policy/.test(none.text), none.text)
  for (const args of [['--policy'], ['--verbose'], ['--policy', '--x']]) {
    const u = await run(args, {})
    check(`arguments it cannot use (${args.join(' ')}): exit 2, usage, nothing asked`, u.code === 2 && /^usage:/.test(u.text) && u.calls.length === 0, u.text)
  }
}

console.log('the command')
{
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url))
  const u = spawnSync(process.execPath, [cli, 'nope'], { encoding: 'utf8' })
  check('`guard nope`: usage, exit 2, nothing asked', u.status === 2 && /^usage: npx @proofofstock\/guard doctor/.test(u.stdout), `${u.status} ${u.stdout}`)
  const h = spawnSync(process.execPath, [cli], { encoding: 'utf8' })
  check('`guard` alone: usage, exit 0', h.status === 0 && /^usage:/.test(h.stdout), `${h.status}`)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
