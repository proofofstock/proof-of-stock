// @ts-check
// apps/stocks-compare-switch.mjs: the switch of /compare/<TICKER> (apps/stocks-compare-page.ts). Off unless the host
// sets STP_COMPARE_PAGE to exactly 1.
//
// ⚠ THE PAGE'S MODULES ARE LOADED ONLY WHEN THE SWITCH IS ON. They are TypeScript, which Node runs as they stand (types
//   stripped, no build) from 22.18; an older Node cannot import them at all. Imported at the top of the server they
//   would stop the whole site there, switch or no switch. So this file is JavaScript, the import is made here, on
//   demand, and a failure costs this one page: said in the log, and the site starts without it.

/** @typedef {typeof import('./stocks-compare-page.ts')} ComparePages */

/**
 * On only with STP_COMPARE_PAGE=1, character for character: "true", "on", " 1" and an unset variable are all off.
 * @param {Record<string, string | undefined>} env
 */
export const compareOn = (env) => env.STP_COMPARE_PAGE === '1'

/**
 * The page's modules when the switch is on, else null.
 * @param {Record<string, string | undefined>} [env]
 * @param {(line: string) => void} [log]
 * @param {() => Promise<ComparePages>} [load]  a test passes one that fails
 * @returns {Promise<ComparePages | null>}
 */
export async function loadCompare (env = process.env, log = console.log, load = () => import('./stocks-compare-page.ts')) {
  if (!compareOn(env)) return null
  try { return await load() } catch (e) {
    log(`[compare] STP_COMPARE_PAGE=1, but the page could not be loaded and stays off: ${String(e instanceof Error ? e.message : e).slice(0, 200)} (it needs Node 22.18 or newer; this is ${process.version})`)
    return null
  }
}
