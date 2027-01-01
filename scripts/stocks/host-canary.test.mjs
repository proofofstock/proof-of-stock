// scripts/stocks/host-canary.test.mjs: the browser canary run from the host (owner, 16.12: told within the hour), the
// alerts stp-health makes of its file, and its units. No browser and no network: the checks are made up.
// Run: node scripts/stocks/host-canary.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hostCanary, writeState, groupsOf, readDeployMarks, deployNear, DEPLOY_NEAR_MS, DEPLOY_RECHECK_MS, DEPLOYING_STALE_MS } from './host-canary.mjs'
import { EXPECTED } from '../canary-browser.mjs'
import { hostCanaryChecks, readHostCanary, HOST_CANARY_MAX_AGE_MS } from './health-check.mjs'
import { levelOf } from '../lib/severity.mjs'

// Never the host's own markers: the deploy gate runs this suite while its .deploying is in /opt/stp.
process.env.STP_DEPLOY_BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-no-deploy-'))
process.on('exit', () => { try { fs.rmSync(process.env.STP_DEPLOY_BASE, { recursive: true, force: true }) } catch (_) {} })
let passed = 0, failed = 0
const failures = []
const check = (label, cond, detail) => { if (cond) { passed++; console.log('  ok   ' + label) } else { failed++; const l = '  FAIL ' + label + (detail ? ': ' + detail : ''); failures.push(l); console.log(l) } }

console.log('a pass: every check, a failed one asked once more a minute later')
{
  const asked = [], waits = []
  // demo fails the first time only; now fails both times.
  const seen = {}
  const run = async ({ names }) => { const n = names[0]; asked.push(n); seen[n] = (seen[n] || 0) + 1
    if (n === 'demo') return [{ name: 'the Demo Agent finds NVIDIA\'s original', url: 'https://proofofstock.com/demo', ok: seen[n] > 1, detail: 'Could not check' }]
    if (n === 'now') return [{ name: '/now ranks at least one token on base', url: 'https://proofofstock.com/now#base', ok: false, detail: '0 rows‮' }]
    return [{ name: n, url: 'https://proofofstock.com/', ok: true }] }
  const st = await hostCanary({ run, names: ['demo', 'terminal', 'now'], expected: {}, wait: async (ms) => { waits.push(ms) }, now: () => Date.parse('2026-12-16T18:00:00Z') })
  check('each check once, then only the failed ones again, after one wait of a minute', asked.join() === 'demo,terminal,now,demo,now' && waits.join() === '60000', asked.join() + ' / ' + waits.join())
  check('a check that passes when asked again is not a failure (one slow answer is not an alarm)', !st.failed.some((f) => /Demo Agent/.test(f.name)))
  check('...one that failed both times is, with its URL and the reason, in plain text', st.failed.length === 1 && st.failed[0].url === 'https://proofofstock.com/now#base' && st.failed[0].detail === '0 rows', JSON.stringify(st.failed))
  check('the pass is dated, counted, and not ok', st.at === '2026-12-16T18:00:00.000Z' && st.checks === 3 && st.ok === false)
  const clean = await hostCanary({ run: async ({ names }) => [{ name: names[0], url: 'u', ok: true }], names: ['exam'], expected: {}, wait: async () => { throw new Error('no wait when all passed') } })
  check('all passing: no second round, ok', clean.ok && clean.failed.length === 0)
  // Per check, not per group: in one group, A fails both times, B only the first; then a second pass that cannot start.
  let n2 = 0
  const pair = await hostCanary({ names: ['demo'], expected: {}, wait: async () => {}, run: async () => (++n2 === 1
    ? [{ name: 'A', url: 'u', ok: false, detail: 'first' }, { name: 'B', url: 'u', ok: false, detail: 'first' }, { name: 'C', url: 'u', ok: true }]
    : [{ name: 'A', url: 'u', ok: false, detail: 'second' }, { name: 'B', url: 'u', ok: true }, { name: 'C', url: 'u', ok: false, detail: 'only second' }]) })
  check('each check of a group counts on its own: failed both times is a failure, failed once is not', pair.failed.map((f) => f.name).join() === 'A' && pair.checks === 3, JSON.stringify(pair.failed))
  let n3 = 0
  const dead = await hostCanary({ names: ['demo'], expected: {}, wait: async () => {}, run: async () => (++n3 === 1 ? [{ name: 'A', url: 'u', ok: false, detail: 'first' }] : [{ name: 'the browser starts', url: 'u', ok: false, detail: 'no Chrome' }]) })
  check('...and a second pass that could not ask it (no browser) keeps the first failure: never cleared unconfirmed', dead.failed.map((f) => f.name).join() === 'A', JSON.stringify(dead.failed))
  // A group that answers with nothing, or without one of the checks it owes, has not passed: by the real list.
  const silent = await hostCanary({ names: ['now', 'exam'], wait: async () => {}, run: async ({ names }) => (names[0] === 'now' ? [] : [{ name: EXPECTED.exam[0], url: 'u', ok: true }]) })
  check('a group that answers with nothing fails, each check it owes named', !silent.ok && silent.failed.map((f) => f.name).join() === EXPECTED.now.join() && silent.failed.every((f) => f.detail === 'the check gave no answer') && silent.checks === EXPECTED.now.length + 1, JSON.stringify(silent))
  const less = await hostCanary({ names: ['terminal'], wait: async () => {}, run: async () => [{ name: EXPECTED.terminal[0], url: 'u', ok: true }, { name: 'the terminal: no console error and no CSP refusal', url: 'u', ok: true }] })
  check('...the console name it does give is one the terminal owes, so this is "less" and not another name', EXPECTED.terminal.includes('the terminal: no console error and no CSP refusal'), JSON.stringify(EXPECTED.terminal))
  check('...and one that answers with less (the typed lookups never ran) fails on what is missing', !less.ok && less.failed.map((f) => f.name).join() === EXPECTED.terminal.slice(1, 3).join(), JSON.stringify(less.failed))
  let n4 = 0
  const late = await hostCanary({ names: ['now'], wait: async () => {}, run: async () => (++n4 === 1 ? [] : EXPECTED.now.map((name) => ({ name, url: 'u', ok: true }))) })
  check('...while a group silent once and whole a minute later passes (it was asked again)', late.ok && late.checks === EXPECTED.now.length, JSON.stringify(late))
  check('groups are the failed checks\' own', groupsOf([{ group: 'a', ok: true }, { group: 'b', ok: false }, { group: 'b', ok: false }]).join() === 'b')
}

console.log('a deploy does not page the owner; an outage still does (owner, 17.12)')
{
  const T0 = Date.parse('2026-12-17T19:07:41Z')
  // A clock that moves on with every wait, and a Demo Agent that fails its first n askings, then passes.
  const world = (failFirst) => {
    let t = T0, asked = 0
    const waits = [], logs = []
    return { waits, logs, asked: () => asked,
      opts: { names: ['demo', 'exam'], expected: {}, now: () => t, wait: async (ms) => { waits.push(ms); t += ms }, log: (l) => logs.push(l),
        run: async ({ names }) => { if (names[0] !== 'demo') return [{ name: 'exam', url: 'u', ok: true }]; asked++; t += 25e3; return [{ name: 'the Demo Agent finds NVIDIA\'s original', url: 'https://proofofstock.com/demo', ok: asked > failFirst, detail: 'Could not check' }] } } }
  }
  const secs = (ms) => Math.floor(ms / 1000)
  // The 17.12 run: the switch a minute into it, the Demo Agent failing on it and on its retry, passing 90 s later.
  let w = world(2)
  let st = await hostCanary({ ...w.opts, deployMarks: () => ({ deployingAt: null, switchAt: T0 + 62e3 }) })
  check('a failure on a deploy\'s switch that passes when asked again 90 s later is suppressed: no alert', st.ok && st.failed.length === 0 && w.waits.join() === `60000,${DEPLOY_RECHECK_MS}` && DEPLOY_RECHECK_MS === 90e3 && w.asked() === 3, JSON.stringify(st) + w.waits.join())
  check('...never silently: logged, kept in the state with why, and counted', st.suppressed.length === 1 && st.suppressed[0].near === 'switch' && /Demo Agent/.test(st.suppressed[0].name) && st.deploy_suppressed_runs === 1 && st.deploy_suppressed_total === 1 && w.logs.some((l) => /^ {2}SUPPRESSED \(switch\) the Demo Agent finds NVIDIA's original \(https:\/\/proofofstock\.com\/demo\): passed when asked again 90 s later$/.test(l)), JSON.stringify(st) + w.logs.join(' | '))
  w = world(2)
  st = await hostCanary({ ...w.opts, deployMarks: () => ({ deployingAt: T0 - 5 * 60e3, switchAt: null }) })
  check('...and so is one while a deploy runs (its gate), before any switch', st.ok && st.suppressed.length === 1 && st.suppressed[0].near === 'deploying', JSON.stringify(st))
  w = world(9)
  st = await hostCanary({ ...w.opts, deployMarks: () => ({ deployingAt: null, switchAt: T0 + 62e3 }) })
  check('a failure after a deploy that still fails when asked again alerts', !st.ok && st.failed.length === 1 && /Demo Agent/.test(st.failed[0].name) && st.suppressed.length === 0 && w.asked() === 3 && st.deploy_suppressed_runs === 0, JSON.stringify(st))
  w = world(2)
  st = await hostCanary({ ...w.opts, deployMarks: () => ({ deployingAt: null, switchAt: T0 - 2 * 3600e3 }) })
  check('a failure with no deploy near alerts at once: no third asking, no wait beyond the minute', !st.ok && st.failed.length === 1 && w.waits.join() === '60000' && w.asked() === 2 && st.suppressed.length === 0, JSON.stringify(st) + w.waits.join())
  w = world(2)
  st = await hostCanary({ ...w.opts, deployMarks: () => ({ deployingAt: T0 - DEPLOYING_STALE_MS - 60e3, switchAt: null }) })
  check('a "deploying" marker older than 20 minutes (a deploy that died) never suppresses', DEPLOYING_STALE_MS === 20 * 60e3 && !st.ok && st.failed.length === 1 && w.asked() === 2, JSON.stringify(st))
  w = world(2)
  st = await hostCanary({ ...w.opts, deployMarks: () => ({ deployingAt: T0 + 3600e3, switchAt: null }) })
  check('...nor one from the future, which would suppress for as long as the clock is behind it', !st.ok && w.asked() === 2, JSON.stringify(st))
  // A switch more than DEPLOY_NEAR_MS from every failed check is no explanation.
  w = world(2)
  st = await hostCanary({ ...w.opts, deployMarks: () => ({ deployingAt: null, switchAt: T0 + 25e3 + DEPLOY_NEAR_MS + 61e3 + 60e3 }) })
  check('a switch more than 3 minutes from every failed check is no deploy near', DEPLOY_NEAR_MS === 3 * 60e3 && !st.ok && w.asked() === 2, JSON.stringify(st))
  check('...the window measured both ways around the failed check', deployNear({ marks: { switchAt: 1e12 }, failedAt: [1e12 - DEPLOY_NEAR_MS], now: 1e12 }) === 'switch' && deployNear({ marks: { switchAt: 1e12 }, failedAt: [1e12 + DEPLOY_NEAR_MS + 1], now: 2e12 }) === null && deployNear({ marks: {}, failedAt: [1e12], now: 1e12 }) === null)
  // Two runs in a row, each explained by a deploy: the second alerts anyway, and the count starts over.
  w = world(2)
  st = await hostCanary({ ...w.opts, previous: { deploy_suppressed_runs: 1, deploy_suppressed_total: 4 }, deployMarks: () => ({ deployingAt: null, switchAt: T0 + 62e3 }) })
  check('a second run in a row suppressed by a deploy alerts anyway, saying so', !st.ok && st.failed.length === 1 && /second run in a row/.test(st.failed[0].detail) && st.deploy_suppressed_runs === 0 && st.deploy_suppressed_total === 5, JSON.stringify(st))
  w = world(0)
  st = await hostCanary({ ...w.opts, previous: { deploy_suppressed_runs: 1, deploy_suppressed_total: 4 }, deployMarks: () => ({ deployingAt: T0, switchAt: T0 }) })
  check('...a clean run starts the count over and keeps the total; with nothing failed the markers are not even read', st.ok && st.deploy_suppressed_runs === 0 && st.deploy_suppressed_total === 4 && w.waits.length === 0)
  w = world(2)
  st = await hostCanary({ ...w.opts, previous: { deploy_suppressed_runs: 'x', deploy_suppressed_total: -3 }, deployMarks: () => ({ deployingAt: null, switchAt: T0 + 62e3 }) })
  check('...and a previous state with nonsense counts is a first run', st.ok && st.deploy_suppressed_runs === 1 && st.deploy_suppressed_total === 1, JSON.stringify(st))
  // The markers on disk, as deploy.sh writes them.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-deploy-marks-'))
  check('no markers: no deploy', JSON.stringify(readDeployMarks(dir)) === '{"deployingAt":null,"switchAt":null}')
  fs.writeFileSync(path.join(dir, '.deploying'), '1766000000 a1b2c3d\n'); fs.writeFileSync(path.join(dir, '.last-switch'), '1766000100 none\n')
  check('markers read as written: "<unix seconds> <sha7>", in ms', JSON.stringify(readDeployMarks(dir)) === '{"deployingAt":1766000000000,"switchAt":1766000100000}')
  for (const bad of ['', 'soon', '1766000000', '1766000000 a1b2c3d extra', '1766000000 A1B2C3D', '1766000000 a1b2c3d\n' + 'x'.repeat(80)]) {
    fs.writeFileSync(path.join(dir, '.deploying'), bad)
    check(`a marker that is not one is no deploy (${JSON.stringify(bad.slice(0, 24))})`, readDeployMarks(dir).deployingAt === null)
  }
  check('the service reads them where deploy.sh writes them, with no setting of its own', fs.readFileSync(new URL('./host-canary.mjs', import.meta.url), 'utf8').includes("export const DEPLOY_BASE = '/opt/stp'") && /^BASE=\$\{STP_BASE:-\/opt\/stp\}$/m.test(fs.readFileSync(new URL('../deploy.sh', import.meta.url), 'utf8')))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('its file, and what stp-health tells of it')
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-host-canary-'))
  const file = path.join(dir, 'sub', 'state.json')
  const NOW = Date.parse('2026-12-16T18:00:00Z')
  const fresh = { at: '2026-12-16T17:40:00.000Z', ok: false, checks: 14, failed: [{ name: 'the Demo Agent reaches the simulated buy', url: 'https://proofofstock.com/demo', detail: 'requests refused: inspector POST https://mainnet.base.org/' }] }
  check('the state is written, and read back as written', writeState(file, fresh) && JSON.stringify(readHostCanary(file).state) === JSON.stringify(fresh))
  const by = (r, k) => r.find((c) => c.key === k)
  const told = hostCanaryChecks({ ...readHostCanary(file), now: NOW })
  check('a fresh file with a failure: an alert that names the check, its URL and the reason', by(told, 'host-canary:failed').bad && /the Demo Agent reaches the simulated buy \(https:\/\/proofofstock\.com\/demo\): requests refused: inspector POST https:\/\/mainnet\.base\.org\//.test(by(told, 'host-canary:failed').text) && by(told, 'host-canary:stale').bad === false, JSON.stringify(told))
  check('...and a passing one clears it', by(hostCanaryChecks({ state: { ...fresh, ok: true, failed: [] }, now: NOW }), 'host-canary:failed').bad === false)
  const old = hostCanaryChecks({ state: { ...fresh, at: new Date(NOW - HOST_CANARY_MAX_AGE_MS - 60e3).toISOString() }, now: NOW })
  check('older than 90 minutes: the canary stopped, and its old failures are not told again', HOST_CANARY_MAX_AGE_MS === 90 * 60e3 && by(old, 'host-canary:stale').bad && !by(old, 'host-canary:failed') && /since 2026-12-16 16:29 UTC/.test(by(old, 'host-canary:stale').text), JSON.stringify(old))
  check('within 90 minutes it is not', by(hostCanaryChecks({ state: { ...fresh, at: new Date(NOW - HOST_CANARY_MAX_AGE_MS + 60e3).toISOString() }, now: NOW }), 'host-canary:stale').bad === false)
  const none = hostCanaryChecks({ ...readHostCanary(path.join(dir, 'absent.json')), now: NOW })
  check('no file at all: stale, saying there is none (the reminder to install the timer)', by(none, 'host-canary:stale').bad && /no state file/.test(by(none, 'host-canary:stale').text))
  fs.writeFileSync(path.join(dir, 'bad.json'), '{not json')
  check('a file that is not JSON: stale, never a crash', by(hostCanaryChecks({ ...readHostCanary(path.join(dir, 'bad.json')), now: NOW }), 'host-canary:stale').bad)
  const many = hostCanaryChecks({ state: { at: fresh.at, checks: 14, failed: Array.from({ length: 7 }, (_, i) => ({ name: 'c' + i + '\u0007', url: 'u', detail: 'x'.repeat(500) })) }, now: NOW })
  const t = by(many, 'host-canary:failed').text
  check('...at most four named, the rest counted, plain and short', /; and 3 more\.$/.test(t) && !/\u0007/.test(t) && t.length < 1000, t.slice(0, 120))
  check('stp-health asks it on every pass', /checks\.push\(\.\.\.hostCanaryChecks\(\{ \.\.\.readHostCanary\(\), now \}\)\)/.test(fs.readFileSync(new URL('./health-check.mjs', import.meta.url), 'utf8')))
  for (const [label, st] of [['{}', {}], ['{"ok":true}', { ok: true }], ['[]', []], ['no failed array', { at: fresh.at, checks: 14, ok: true }], ['no checks count', { at: fresh.at, ok: true, failed: [] }], ['an at that is no date', { at: 'yesterday', checks: 14, failed: [] }]]) {
    const r = hostCanaryChecks({ state: st, now: NOW })
    check(`a state of ${label}: stale, never "passes again"`, by(r, 'host-canary:stale').bad === true && !by(r, 'host-canary:failed') && !r.some((c) => /passes on the live site again/.test(c.text)), JSON.stringify(r))
  }
  fs.writeFileSync(path.join(dir, 'arr.json'), '[]')
  check('...an array on disk is read as no state at all', readHostCanary(path.join(dir, 'arr.json')).error === 'not an object')
  fs.writeFileSync(path.join(dir, 'blocker'), 'x')
  check('a state that cannot be written says so (exit 1, and stp-health then says stale)', writeState(path.join(dir, 'blocker', 'state.json'), fresh) === false)
  // What a page controls reaches the owner's Telegram as plain, short text, with no live link to a stranger's host.
  const hostile = hostCanaryChecks({ state: { at: fresh.at, checks: 14, failed: [{ name: 'the Demo Agent: no console error and no CSP refusal', url: 'https://proofofstock.com/demo', detail: "Loading the script 'https://evil.example/x.js' <a href=\"https://evil.example\">click</a> `code` " + 'y'.repeat(400) }] }, now: NOW })
  const said = by(hostile, 'host-canary:failed').text
  check('a console line on its way to Telegram: no markup, a stranger\'s host not a link, our site left as it is, capped', !/[<>`]/.test(said) && !/evil\.example/.test(said) && /evil\(\.\)example/.test(said) && /https:\/\/proofofstock\.com\/demo/.test(said) && said.length < 420, said)
  // From the page to Telegram, end to end (outside review of #577): what the checks lift off a page (a screen's title,
  // link and body, the answer block's text, the Demo Agent's cards) goes into a failure's detail, then through the state
  // file, then through alertText. No dotted name that is not ours stays a name, no @handle stays one, and it is capped.
  const PAGE_SAYS = 'Claim at www.free-stock.lol or scam.page.xyz/win, DM @support_desk, <b>now</b> `x` ' + 'z'.repeat(5000)
  const st = await hostCanary({ names: ['demo'], expected: { demo: [] }, retryMs: 0, wait: async () => {}, now: () => NOW, run: async ({ site }) => [{ name: 'the Demo Agent reaches the simulated buy', url: site + '/demo', ok: false, detail: PAGE_SAYS }] })
  check('...a page\'s words are capped in the state file itself, so a page cannot make it too large to read', st.failed.length === 1 && st.failed[0].detail.length <= 200 && JSON.stringify(st).length < 1024, JSON.stringify(st).length)
  const toTg = by(hostCanaryChecks({ state: st, now: NOW }), 'host-canary:failed').text
  check('...and reach Telegram with no live name, no @handle and no markup: www.<any>, any ending, a link\'s scheme broken', !/www\.|free-stock\.lol|scam\.page|page\.xyz|@support|[<>`]/.test(toTg) && /www\(\.\)free-stock\(\.\)lol/.test(toTg) && /\(at\)support_desk/.test(toTg) && toTg.length < 420, toTg)
  const linked = by(hostCanaryChecks({ state: { ...st, failed: [{ name: 'x', url: 'https://evil.example/a', detail: 'see https://evil.example/b and evil.co\u043cm' }] }, now: NOW }), 'host-canary:failed').text
  check('...a stranger\'s link loses its scheme as well as its dots, and a look-alike letter cannot hide a host', !/https:\/\/evil/.test(linked) && /https\[:\]\/\/evil\(\.\)example/.test(linked) && !/evil\.co/.test(linked), linked)
  check('both are told at once, as the other canary alerts are (medium)', levelOf('host-canary:failed') === 'medium' && levelOf('host-canary:stale') === 'medium')
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('the units')
{
  const unit = fs.readFileSync(new URL('../../deployment/systemd/stp-canary.service', import.meta.url), 'utf8')
  const timer = fs.readFileSync(new URL('../../deployment/systemd/stp-canary.timer', import.meta.url), 'utf8')
  const health = fs.readFileSync(new URL('../../deployment/systemd/stp-health.service', import.meta.url), 'utf8')
  const lines = (t, k) => t.split('\n').filter((l) => l.startsWith(k + '=')).map((l) => l.slice(k.length + 1))
  check('every 30 minutes', lines(timer, 'OnCalendar').join() === '*:7/30' && lines(timer, 'Unit').join() === 'stp-canary.service')
  check('it runs the host canary and writes its own directory only, the file stp-health reads', lines(unit, 'ExecStart').join() === '/usr/bin/node scripts/stocks/host-canary.mjs' && lines(unit, 'StateDirectory').join() === 'stp-canary' && lines(unit, 'ReadWritePaths').join() === '/var/lib/stp-canary' && lines(unit, 'Environment').includes('STP_HOST_CANARY_STATE=/var/lib/stp-canary/state.json'))
  check('...its environment is exactly its state file and a private home, as its own user stp-canary (not pos), no home, read-only, no new privileges', lines(unit, 'Environment').sort().join() === 'HOME=/tmp,STP_HOST_CANARY_STATE=/var/lib/stp-canary/state.json' && lines(unit, 'User').join() === 'stp-canary' && lines(unit, 'Group').join() === 'stp-canary' && lines(unit, 'ProtectHome').join() === 'yes' && lines(unit, 'ProtectSystem').join() === 'strict' && lines(unit, 'NoNewPrivileges').join() === 'true' && lines(unit, 'PrivateTmp').join() === 'true', lines(unit, 'Environment').join())
  check('...holds no secret: no environment file, no credential, and none of our data', !lines(unit, 'EnvironmentFile').length && !lines(unit, 'LoadCredential').length && ['-/etc/pos', '-/etc/stp', '-/var/lib/pos', '-/var/lib/stp-alerts', '-/var/lib/stp-impostor-buyers'].every((p) => lines(unit, 'InaccessiblePaths').join(' ').split(' ').includes(p)))
  check('stp-health reads the file where the canary writes it (its default), and is not given a way to write it', !/stp-canary/.test(lines(health, 'ReadWritePaths').join(' ')) && !lines(health, 'Environment').some((e) => e.startsWith('STP_HOST_CANARY_STATE=') && e !== 'STP_HOST_CANARY_STATE=/var/lib/stp-canary/state.json'))
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { for (const l of failures) console.log(l); process.exit(1) }
