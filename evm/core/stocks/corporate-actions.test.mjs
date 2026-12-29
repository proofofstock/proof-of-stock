// @ts-check
// evm/core/stocks/corporate-actions.test.mjs: Coinbase's list of announced dividends and splits, on made-up entries only:
// paging, the shape checks, all or nothing, "not read" against "none announced", terms once per entry, address only.
//
// Run: node evm/core/stocks/corporate-actions.test.mjs

import {
  CORPORATE_ACTIONS_URL as URL_, PAGE, CROSS_PAGE, PAGE_MAX_BYTES, MAX_ANNOUNCED, SHOWN_PER_TOKEN, SHRUNK_READS, FRESH_S, TERMS_PER_CYCLE, TERMS_RETRY_MS, TERMS_FRESH_MS, CORPORATE_ACTIONS_NOTE,
  readCorporateActions, termsOf, createCorporateActions, evidenceOf, actionWords, corporateActionsSentence,
} from './corporate-actions.mjs'

let passed = 0, failed = 0
/** @type {string[]} */
const failures = []
/** @param {string} label @param {unknown} cond @param {unknown} [detail] */
const check = (label, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + label); return }
  failed++
  const line = '  FAIL ' + label + (detail ? ': ' + String(detail) : '')
  failures.push(line); console.log(line)
}
/** @param {() => unknown} f @returns {Promise<string>} the error's message, '' when nothing was thrown */
const thrown = async (f) => { try { await f(); return '' } catch (e) { return String(e instanceof Error ? e.message : e) } }

const A = '0x' + 'aa'.repeat(20), B = '0x' + 'bb'.repeat(20), C = '0x' + 'cc'.repeat(20)
const TX = '0x' + '1f'.repeat(32)
/** @param {number} n */
const idOf = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** @param {number} n @param {Record<string, unknown>} [over] @returns {Record<string, any>} */
const entry = (n, over = {}) => ({ id: idOf(n), uri: 'https://elsewhere.example/x', contract_address: A, symbol: 'AAAc', description: 'Cash Dividend', status: 'CORPORATE_ACTION_STATUS_ANNOUNCED', announced_at: '2031-03-01T10:00:00.123456Z', ...over })
/** @param {number} n @param {Record<string, unknown>} [over] */
const applied = (n, over = {}) => entry(n, { status: 'CORPORATE_ACTION_STATUS_APPLIED', applied_at: '2031-03-02T10:00:00Z', ...over })
/** @param {Record<string, unknown>} [over] */
const dividend = (over = {}) => ({ type: 'CORPORATE_ACTION_TYPE_CASH_DIVIDEND', ex_date: '2031-03-10', record_date: '2031-03-10', payment_date: '2031-03-24', dividend_rate_per_share: '0.42', ...over })
const split = () => ({ type: 'CORPORATE_ACTION_TYPE_STOCK_SPLIT', effective_date: '2031-04-01', split_ratio_numerator: '3', split_ratio_denominator: '1' })

/**
 * A server with the list's own paging, on made-up entries. `terms` by id; `cap`: it returns this many and no token.
 * @param {{ rows: any[], terms?: Record<string, any>, cap?: number, fail?: (url: string) => boolean, raw?: (url: string) => any }} s
 */
function server (s) {
  /** @type {string[]} */
  const urls = []
  /** @type {any[]} */
  const inits = []
  /** @param {string} url @param {any} [init] @returns {Promise<any>} */
  const fetchImpl = async (url, init) => {
    urls.push(url); inits.push(init)
    if (s.fail?.(url)) return new Response('no', { status: 503 })
    const raw = s.raw?.(url)
    if (raw !== undefined) return new Response(typeof raw === 'string' ? raw : JSON.stringify(raw))
    const u = new URL(url)
    const id = u.pathname.split('/corporate-actions/')[1]
    if (id) {
      const e = s.rows.find((r) => r.id === id)
      if (!e) return new Response(JSON.stringify({ code: 5, message: 'not found' }), { status: 404 })
      return new Response(JSON.stringify({ ...e, announcement_tx_hash: TX, terms: s.terms?.[id] ?? dividend() }))
    }
    const size = Number(u.searchParams.get('page_size')), from = Number(u.searchParams.get('page_token') || 0)
    const n = s.cap ? Math.min(size, s.cap) : size
    const more = !s.cap && from + n < s.rows.length
    return new Response(JSON.stringify({ corporate_actions: s.rows.slice(from, from + n), ...(more ? { next_page_token: String(from + n) } : {}) }))
  }
  return { fetchImpl, urls, inits }
}
const lists = (/** @type {string[]} */ urls) => urls.filter((u) => u.includes('?page_size=')).length
const details = (/** @type {string[]} */ urls) => urls.filter((u) => u.includes('/corporate-actions/')).length

console.log('reading the list')
{
  const rows = [entry(1), applied(2), entry(3, { contract_address: B.toUpperCase().replace('0X', '0x'), description: '3-for-1 Stock Split' }), entry(4, { status: 'CORPORATE_ACTION_STATUS_CANCELLED', contract_address: C })]
  const s = server({ rows })
  const l = await readCorporateActions(s.fetchImpl)
  check('only the announced entries are kept, an applied one is not', l.announced.map((e) => e.id).join() === [idOf(1), idOf(3)].join() && l.ids.length === 4)
  check('a status we do not know is counted for its address, not shown as announced and not lost', l.other.join() === C)
  check('the address is lowercased, the kind comes from the description, the time is ISO', l.announced[1].address === B && l.announced[1].kind === 'stock_split' && l.announced[0].kind === 'cash_dividend' && l.announced[0].announced_at === '2031-03-01T10:00:00.123Z')
  check('no symbol, description or link of the body is kept', JSON.stringify(Object.keys(l.announced[0]).sort()) === JSON.stringify(['address', 'announced_at', 'id', 'kind']))
  check('one request, to Coinbase\'s own list, with a time limit and no redirect followed', s.urls.length === 1 && s.urls[0] === `${URL_}?page_size=${PAGE}` && s.inits[0].signal instanceof AbortSignal && s.inits[0].redirect === 'error')
  const many = Array.from({ length: PAGE * 2 + 5 }, (_, i) => entry(i + 1))
  const m = server({ rows: many })
  check('every page is read, by the token', (await readCorporateActions(m.fetchImpl)).announced.length === many.length && m.urls.length === 3 && m.urls[1].endsWith(`&page_token=${PAGE}`))
  const full = server({ rows: many.slice(0, PAGE) })
  check('a list that ends on a full page is read again at another size and kept', (await readCorporateActions(full.fetchImpl)).ids.length === PAGE && full.urls.some((u) => u.includes(`page_size=${CROSS_PAGE}`)))
  const cut = server({ rows: many, raw: (u) => (u.includes(`page_size=${PAGE}`) && !u.includes('page_token') ? { corporate_actions: many.slice(0, PAGE) } : undefined) })
  check('a full page with no token that hides more entries is refused as cut', /list_may_be_cut/.test(await thrown(() => readCorporateActions(cut.fetchImpl))))
  const loop = server({ rows, raw: () => ({ corporate_actions: [entry(1)], next_page_token: 'same' }) })
  check('a token that never ends is stopped', /more than 50 pages/.test(await thrown(() => readCorporateActions(loop.fetchImpl))) && loop.urls.length === 50)
  const over = server({ rows, raw: () => ({ corporate_actions: many.slice(0, PAGE + 1) }) })
  check('a page with more entries than asked for is refused', /more entries than asked for/.test(await thrown(() => readCorporateActions(over.fetchImpl))))
  const crowd = (/** @type {number} */ announced, /** @type {number} */ odd) => server({ rows: Array.from({ length: announced + odd }, (_, i) => entry(i + 1, i < announced ? {} : { status: 'CORPORATE_ACTION_STATUS_PAUSED' })) }).fetchImpl
  check('the cap of open entries itself is read', (await readCorporateActions(crowd(MAX_ANNOUNCED, 0))).announced.length === MAX_ANNOUNCED)
  check('one announced entry over the cap refuses the read', /more open entries than expected/.test(await thrown(() => readCorporateActions(crowd(MAX_ANNOUNCED + 1, 0)))))
  check('entries in a status we do not know count against the same cap', /more open entries than expected/.test(await thrown(() => readCorporateActions(crowd(MAX_ANNOUNCED - 5, 6)))))
  const twice = server({ rows, raw: (u) => (u.includes('page_token') ? { corporate_actions: [entry(1), entry(2)] } : { corporate_actions: [entry(1)], next_page_token: 't' }) })
  check('an entry that comes twice counts once', (await readCorporateActions(twice.fetchImpl)).announced.length === 2)
}

console.log('a wrong shape refuses the whole read')
{
  /** @type {[string, any][]} */
  const bad = [
    ['no array', { tokens: [] }], ['a record that is not an object', { corporate_actions: [null] }],
    ['an id that is not a UUID', { corporate_actions: [entry(1), entry(2, { id: '../secret' })] }],
    ['no contract address', { corporate_actions: [entry(1, { contract_address: undefined })] }],
    ['an address that is not one', { corporate_actions: [entry(1, { contract_address: '0x12' })] }],
    ['no status', { corporate_actions: [entry(1, { status: undefined })] }], ['a status of another form', { corporate_actions: [entry(1, { status: 'ANNOUNCED' })] }],
    ['no announced_at', { corporate_actions: [entry(1, { announced_at: undefined })] }], ['a time that is not one', { corporate_actions: [entry(1, { announced_at: '2031-13-01T00:00:00Z' })] }],
    ['a token that is not text', { corporate_actions: [entry(1)], next_page_token: 7 }], ['not JSON', '<html>'],
  ]
  for (const [what, body] of bad) check(`refused: ${what}`, await thrown(() => readCorporateActions(server({ rows: [], raw: () => body }).fetchImpl)) !== '')
  const big = server({ rows: [], raw: () => JSON.stringify({ corporate_actions: [entry(1, { description: 'x'.repeat(PAGE_MAX_BYTES) })] }) })
  check('refused: a page over the size cap', await thrown(() => readCorporateActions(big.fetchImpl)) !== '')
}

console.log('terms')
{
  const e = { id: idOf(1), address: A }
  const body = (/** @type {any} */ terms, /** @type {any} */ over = {}) => ({ ...entry(1), announcement_tx_hash: TX, terms, ...over })
  const d = termsOf(body(dividend()), e)
  check('a dividend: its dates and rate as given, no split fields', d.kind === 'cash_dividend' && d.ex_date === '2031-03-10' && d.payment_date === '2031-03-24' && d.dividend_rate_per_share === '0.42' && d.effective_date === null && d.split_ratio_numerator === null && d.announcement_tx === TX)
  const s = termsOf(body(split()), e)
  check('a split: its effective date and ratio', s.kind === 'stock_split' && s.effective_date === '2031-04-01' && s.split_ratio_numerator === '3' && s.split_ratio_denominator === '1' && s.dividend_rate_per_share === null)
  check('a rate Coinbase does not give is null, never zero', termsOf(body(dividend({ dividend_rate_per_share: undefined })), e).dividend_rate_per_share === null)
  check('a type we do not know is other', termsOf(body({ type: 'CORPORATE_ACTION_TYPE_SPIN_OFF' }), e).kind === 'other' && termsOf(body({ type: 'CORPORATE_ACTION_TYPE_CONSTRUCTOR' }), e).kind === 'other')
  /** @type {[string, any][]} */
  const bad = [
    ['another entry\'s answer', body(dividend(), { id: idOf(2) })], ['another contract\'s answer', body(dividend(), { contract_address: B })], ['no terms', body(undefined)], ['no type', body({ ex_date: '2031-03-10' })],
    ['a day that does not exist', body(dividend({ ex_date: '2031-02-30' }))], ['a day with markup', body(dividend({ ex_date: '<b>2031' }))],
    ['a rate that is a number', body(dividend({ dividend_rate_per_share: 0.42 }))], ['a rate of zero', body(dividend({ dividend_rate_per_share: '0' }))], ['a rate below zero', body(dividend({ dividend_rate_per_share: '-1' }))],
    ['a hash that is not one', body(dividend(), { announcement_tx_hash: '0x1' })],
  ]
  for (const [what, b] of bad) check(`terms refused: ${what}`, await thrown(() => termsOf(b, e)) !== '')
}

console.log('the copy a service keeps')
{
  let t = Date.parse('2031-03-05T00:00:00Z')
  /** @type {{ rows: any[], fail?: (u: string) => boolean, terms?: Record<string, any>, raw?: (u: string) => any }} */
  const src = { rows: [entry(1), applied(2), applied(3, { contract_address: B }), entry(4, { contract_address: C, status: 'CORPORATE_ACTION_STATUS_PAUSED' })] }
  const s = server(src)
  /** @type {string[]} */
  const logs = []
  const ca = createCorporateActions({ fetchImpl: s.fetchImpl, now: () => t, log: (m) => logs.push(m), pauseMs: 0 })
  const before = ca.blockOf(A)
  check('before any read: not_read, never_read, announced null', before?.state === 'not_read' && before.reason === 'never_read' && before.announced === null && before.other_status === null && before.read_at === null && before.age_s === null)
  await ca.refresh()
  const a = ca.blockOf(A.toUpperCase().replace('0X', '0x')), b = ca.blockOf(B), c = ca.blockOf(C)
  check('read: the action with its terms, its source built from our own address', a?.state === 'read' && a.reason === null && a.announced?.length === 1 && a.announced[0].payment_date === '2031-03-24' && a.announced[0].source === `${URL_}/${idOf(1)}` && a.announced[0].terms_read_at === new Date(t).toISOString())
  check('none announced is an empty list from a fresh copy', b?.state === 'read' && b.announced?.length === 0 && b.other_status === 0)
  check('a contract with an entry in a status we do not know says so', c?.announced?.length === 0 && c.other_status === 1)
  check('no multiplier is said anywhere in the block', !/multiplier/.test(JSON.stringify({ ...a, note: '' })) && /does not name the new multiplier/.test(CORPORATE_ACTIONS_NOTE) && a?.note === CORPORATE_ACTIONS_NOTE)
  check('the symbol is never matched or shown', ca.blockOf('AAAc')?.announced?.length === 0 && !JSON.stringify(a).includes('AAAc'))
  const n = details(s.urls)
  t += 300e3; await ca.refresh()
  check('terms just read are not read again the next cycle', n === 1 && details(s.urls) === 1 && lists(s.urls) === 2)

  src.fail = () => true
  t += 300e3; await ca.refresh()
  const f = ca.blockOf(A)
  check('a failed read keeps the last good copy, with its age and last_read_failed', f?.state === 'read' && f.announced?.length === 1 && f.last_read_failed === true && f.age_s === 300 && logs.some((l) => /answered 503/.test(l)))
  t += (FRESH_S - 300) * 1000
  check('exactly at the hour the copy still speaks', ca.blockOf(A)?.state === 'read')
  t += 1000
  const old = ca.blockOf(B)
  check('past the hour: not_read, stale, announced null, never an empty list', old?.state === 'not_read' && old.reason === 'stale' && old.announced === null && old.age_s === FRESH_S + 1 && old.read_at !== null)
  check('the state for monitoring says the same', ca.status()?.fresh === false && ca.status()?.last_read_failed === true && ca.status()?.announced === 1 && ca.status()?.other_status === 1)

  src.fail = undefined
  const kept = src.rows
  src.rows = []
  await ca.refresh()
  check('an empty list is refused, not read as none announced', ca.blockOf(A)?.state === 'not_read' && ca.status()?.last_read_failed === true)
  src.rows = kept.slice(0, 1)
  await ca.refresh()
  check('a list that lost more than half is refused', ca.blockOf(A)?.state === 'not_read' && logs.some((l) => /most entries gone, not believed yet/.test(l)))
  src.rows = [applied(1), ...kept.slice(1)]
  await ca.refresh()
  check('an action marked applied leaves the announced list', ca.blockOf(A)?.state === 'read' && ca.blockOf(A)?.announced?.length === 0 && ca.status()?.terms_unread === 0)
}
{
  let t = Date.parse('2031-03-05T00:00:00Z')
  const rows = Array.from({ length: TERMS_PER_CYCLE + 5 }, (_, i) => entry(i + 1))
  /** @type {{ rows: any[], fail?: (u: string) => boolean }} */
  const src = { rows, fail: (u) => u.endsWith(idOf(1)) }
  const s = server(src)
  const ca = createCorporateActions({ fetchImpl: s.fetchImpl, now: () => t, pauseMs: 0 })
  await Promise.all([ca.refresh(), ca.refresh()])
  check('two refreshes at once are one read', lists(s.urls) === 1)
  check('at most the cycle\'s cap of terms is read', details(s.urls) === TERMS_PER_CYCLE)
  const one = ca.blockOf(A)?.announced?.find((x) => x.source.endsWith(idOf(1)))
  check('an entry whose terms failed is still shown, its kind from the list, terms_read_at null', one?.terms_read_at === null && one.kind === 'cash_dividend' && one.ex_date === null)
  t += 300e3; await ca.refresh()
  check('the next cycle reads the rest, and the failed one waits', details(s.urls) === TERMS_PER_CYCLE + 5 && ca.status()?.terms_unread === 1)
  src.fail = undefined
  t += TERMS_RETRY_MS; await ca.refresh()
  check('...and is asked again after its wait', details(s.urls) === TERMS_PER_CYCLE + 6 && ca.status()?.terms_unread === 0)
  ca.stop(); const q = s.urls.length; await ca.refresh()
  check('stopped: nothing more is read', s.urls.length === q)
  const off = createCorporateActions({ fetchImpl: s.fetchImpl, enabled: false })
  await off.refresh()
  check('off: nothing is read, no block and no state', s.urls.length === q && off.blockOf(A) === null && off.status() === null)
}

console.log('entries that vanish')
{
  let t = Date.parse('2031-03-05T00:00:00Z')
  const old = Array.from({ length: 10 }, (_, i) => applied(100 + i))
  /** @type {{ rows: any[], fail?: (u: string) => boolean }} */
  const src = { rows: [entry(1), entry(2, { contract_address: B }), entry(3, { contract_address: C }), ...old] }
  const ca = createCorporateActions({ fetchImpl: server(src).fetchImpl, now: () => t, pauseMs: 0 })
  const next = async () => { t += 300e3; await ca.refresh() }
  await ca.refresh()
  src.rows = old
  await next()
  check('a list that lost every announced entry and kept the applied ones is refused, never none announced', ca.blockOf(A)?.announced?.length === 1 && ca.blockOf(A)?.last_read_failed === true)
  src.rows = [entry(1), applied(2, { contract_address: B }), applied(3, { contract_address: C }), ...old]
  await next()
  check('announced entries now marked applied are not gone: taken at once', ca.blockOf(B)?.announced?.length === 0 && ca.blockOf(B)?.last_read_failed === false && ca.blockOf(A)?.announced?.length === 1)
  // One announced entry is left, and Coinbase withdraws it.
  src.rows = old
  for (let i = 1; i < SHRUNK_READS; i++) await next()
  check('the only announced entry gone: still not believed one read short of the way out', ca.blockOf(A)?.announced?.length === 1 && ca.blockOf(A)?.last_read_failed === true && ca.status()?.announced === 1)
  src.fail = () => true
  await next()
  src.fail = undefined
  await next()
  check('...and believed once enough full reads in a row said the same, a failed read between them not counted', ca.blockOf(A)?.state === 'read' && ca.blockOf(A)?.announced?.length === 0 && ca.blockOf(A)?.last_read_failed === false)

  src.rows = [entry(1), ...old]
  await next()
  for (let i = 1; i < SHRUNK_READS; i++) { src.rows = old; await next() }
  src.rows = [...old, applied(200)]
  await next()
  check('a full read that says something else starts the count again', ca.status()?.announced === 1 && ca.status()?.last_read_failed === true)
  src.rows = [entry(1), entry(4), ...old]
  await next()
  src.rows = [entry(1), ...old]
  await next()
  check('half of the announced entries gone, no more, is taken', ca.blockOf(A)?.announced?.length === 1 && ca.blockOf(A)?.last_read_failed === false)
}

console.log('terms read again')
{
  let t = Date.parse('2031-03-05T00:00:00Z')
  const rows = Array.from({ length: TERMS_PER_CYCLE + 2 }, (_, i) => entry(i + 1))
  /** @type {{ rows: any[], terms: Record<string, any>, fail?: (u: string) => boolean }} */
  const src = { rows, terms: { [idOf(1)]: dividend({ dividend_rate_per_share: undefined }) } }
  const s = server(src)
  const ca = createCorporateActions({ fetchImpl: s.fetchImpl, now: () => t, pauseMs: 0 })
  const of = (/** @type {number} */ n) => ca.blockOf(A)?.announced?.find((x) => x.source.endsWith(idOf(n)))
  const cycle = async (/** @type {number} */ ms) => { t += ms; const from = s.urls.length; await ca.refresh(); return s.urls.slice(from).filter((u) => u.includes('/corporate-actions/')).map((u) => u.slice(-12)) }
  await cycle(0); await cycle(300e3)
  const readAt = of(1)?.terms_read_at
  src.terms[idOf(1)] = dividend({ dividend_rate_per_share: '0.55', payment_date: '2031-03-31' })
  check('terms younger than six hours are left alone', (await cycle(TERMS_FRESH_MS - 300e3 - 1000)).length === 0 && of(1)?.dividend_rate_per_share === null)
  src.fail = (u) => u.endsWith(idOf(1))
  const again = await cycle(1000)
  check('past six hours they are read again, the oldest first, within the same cap', again.length === TERMS_PER_CYCLE && !again.includes(idOf(TERMS_PER_CYCLE + 1).slice(-12)))
  check('a read again that fails leaves the earlier terms with their own time', of(1)?.payment_date === '2031-03-24' && of(1)?.terms_read_at === readAt && ca.status()?.terms_unread === 0)
  src.fail = undefined
  await cycle(TERMS_RETRY_MS)
  check('...and the next one brings the corrected date and the rate added later', of(1)?.payment_date === '2031-03-31' && of(1)?.dividend_rate_per_share === '0.55' && of(1)?.terms_read_at === new Date(t).toISOString())
  // Past six hours again, everything is due; an entry just announced is read before all of them.
  src.rows = [...rows, entry(900)]
  const first = await cycle(TERMS_FRESH_MS)
  check('an entry with no terms yet goes before the old ones', first[0] === idOf(900).slice(-12) && first.length === TERMS_PER_CYCLE, first[0])
}

console.log('many entries of one contract')
{
  const n = SHOWN_PER_TOKEN + 5
  const rows = Array.from({ length: n }, (_, i) => entry(i + 1, { announced_at: `2031-03-${String(i + 1).padStart(2, '0')}T10:00:00Z` }))
  const ca = createCorporateActions({ fetchImpl: server({ rows }).fetchImpl, pauseMs: 0 })
  await ca.refresh()
  const b = ca.blockOf(A)
  check('an answer names the newest ones only, and says how many there are', b?.announced?.length === SHOWN_PER_TOKEN && b.announced_count === n && b.announced[0].announced_at.startsWith(`2031-03-${n}`) && evidenceOf(b)?.announced_count === n)
  check('the sentence names three and counts the rest from the whole number', (corporateActionsSentence(b) || '').includes(`; and ${n - 3} more: the new multiplier is not given.`), corporateActionsSentence(b))
}

console.log('the words')
{
  const s = server({ rows: [entry(1), entry(2, { contract_address: B, description: '3-for-1 Stock Split' }), entry(3, { contract_address: C, description: 'Something <b>new</b>' })], terms: { [idOf(2)]: split(), [idOf(3)]: { type: 'CORPORATE_ACTION_TYPE_SPIN_OFF' } } })
  const ca = createCorporateActions({ fetchImpl: s.fetchImpl, pauseMs: 0 })
  check('not read is said, never "nothing announced"', /could not be read lately, so what it has announced for this token is unknown/.test(corporateActionsSentence(ca.blockOf(A)) || ''))
  await ca.refresh()
  const words = (/** @type {string} */ x) => corporateActionsSentence(ca.blockOf(x)) || ''
  check('a dividend in one sentence, with no claim about the day the multiplier changes', words(A) === 'Coinbase has announced a cash dividend (ex-date 2031-03-10, payment date 2031-03-24, $0.42 per share before withholding and fees): the new multiplier is not given.', words(A))
  check('a split in one sentence', words(B) === 'Coinbase has announced a 3-for-1 stock split (effective date 2031-04-01): the new multiplier is not given.', words(B))
  check('a kind we do not know, with nothing of the list\'s own text', words(C) === 'Coinbase has announced a corporate action: the new multiplier is not given.', words(C))
  check('nothing announced says nothing, and no block says nothing', corporateActionsSentence(ca.blockOf('0x' + 'dd'.repeat(20))) === null && corporateActionsSentence(undefined) === null)
  const action = ca.blockOf(A)?.announced?.[0]
  check('terms not read are said', !!action && /its terms not read yet/.test(actionWords({ ...action, terms_read_at: null, ex_date: null, payment_date: null, dividend_rate_per_share: null })))
  if (action) {
    const ratio = (/** @type {string} */ a, /** @type {string} */ b) => actionWords({ ...action, kind: 'stock_split', split_ratio_numerator: a, split_ratio_denominator: b }).split(' (')[0]
    check('"an" before a number that is read with a vowel, "a" before the others', ratio('8', '1') === 'an 8-for-1 stock split' && ratio('80', '1') === 'an 80-for-1 stock split' && ratio('11', '10') === 'an 11-for-10 stock split' && ratio('18', '1').startsWith('an ') && ratio('10', '1') === 'a 10-for-1 stock split' && ratio('1', '8') === 'a 1-for-8 stock split' && ratio('110', '1').startsWith('a '))
  }
  const none = ca.blockOf('0x' + 'dd'.repeat(20)), some = ca.blockOf(A)
  check('nothing announced but an entry in a status we do not know: said, not passed over', corporateActionsSentence(none && { ...none, other_status: 1 }) === 'Coinbase\'s list marks nothing announced for this token, but has 1 entry in a state we do not know.', corporateActionsSentence(none && { ...none, other_status: 1 }))
  check('...and beside an announced one', (corporateActionsSentence(some && { ...some, other_status: 2 }) || '').endsWith('the new multiplier is not given. Its list also has 2 entries for this token in a state we do not know.'))
  const ev = evidenceOf(ca.blockOf(A))
  check('the evidence is the state, the actions and the time', ev?.state === 'read' && ev.announced?.length === 1 && ev.read_at !== null && ev.source === URL_ && evidenceOf(null) === null)
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) { console.log(failures.join('\n')); process.exit(1) }
