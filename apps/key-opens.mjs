// apps/key-opens.mjs: what a key opens beside what it was sold for (owner, 22.12: option 1). A 30-day key, through
// the session its paying wallet signs, opens what a live x402 pass opens: the batch check past the free size, and
// History. An owner's partner key does only when issued with --opens-pass (apps/partner-keys.mjs opensPass; coordinator
// review, 22.12: the free keys given to integrators must not pull the archive). It is charged to the key's own minute,
// as limitGate charges every key, never to the address.
//
// The figures every text about it uses live here, so the gate and the sentences cannot drift apart: the paid batch size
// (stocks-web re-exports it under its old name), and the window a key's History credits come in. A pass buys
// SERIES_CREDITS_PER_PASS credits for its minutes; a key gets the same credits every KEY_SERIES_WINDOW_MIN minutes, so a
// key opens exactly what a pass bought again every ten minutes would, and never the whole archive at once.
// Pure: constants and one sentence.

import { SOLD_UNITS_PER_MINUTE } from './partner-keys.mjs'
import { SERIES_CREDITS_PER_PASS } from './stocks-series.mjs'

/**
 * The biggest /verify batch, served only with a pass or a key: 150 addresses, 15 units. Not more, because the batch
 * is a GET: 150 addresses are about 6.5 KB of request line, under nginx's default 8 KB buffer, and the proxy refuses
 * any other method. 500 was the first idea; its 21 KB URL never reached the app (a 431 from Node itself, measured).
 */
export const PAID_VERIFY_BATCH = 150

/** A key's History credits come in windows of this many minutes, on the clock: the length of one pass. */
export const KEY_SERIES_WINDOW_MIN = 10
export const KEY_SERIES_WINDOW_MS = KEY_SERIES_WINDOW_MIN * 60e3

/** The end of the key's History window that holds `t`: credits are named by it, as a pass's are by its end. */
export const keySeriesUntil = (t) => (Math.floor(t / KEY_SERIES_WINDOW_MS) + 1) * KEY_SERIES_WINDOW_MS

/**
 * What a 30-day key opens beside the case archive, in the words every surface uses: the key30 402, the /impostors key
 * card, llms.txt, /openapi.json and the HTTP reference.
 */
// The rate is said as the key's own, never as the pass's: the pass's rate is the payment module's setting, and a
// sentence that equated them could contradict a server where they differ (stocks-web logs an ALERT when they do).
export const KEY_OPENS_PASS = `A 30-day key, sent as the session the wallet that paid for it signs (POST /api/key30/session), also opens what a pass opens, for as long as it is valid and with no pass bought: a batch check of up to ${PAID_VERIFY_BATCH} addresses, and History, ${SERIES_CREDITS_PER_PASS} token-days every ${KEY_SERIES_WINDOW_MIN} minutes, all on the key's own ${SOLD_UNITS_PER_MINUTE} units a minute.`

/** A key's History window ran out while its answer was built: its own words, never a pass's. */
export const KEY_SERIES_SPENT = `this key's History credits for this ${KEY_SERIES_WINDOW_MIN}-minute window are spent; they come again when the next window starts`
