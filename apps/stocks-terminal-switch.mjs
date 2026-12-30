// @ts-check
// apps/stocks-terminal-switch.mjs: the switch of the new terminal: its page at /terminal-next
// (apps/stocks-terminal-next-page.ts) and its amount field's route (apps/stocks-terminal-check.ts). Off unless the host sets STP_TERMINAL_NEXT to exactly 1.
//
// ⚠ ITS MODULES ARE LOADED ONLY WHEN THE SWITCH IS ON, and from here, on demand: they are TypeScript, which Node runs as it
//   stands from 22.18. Imported at the top of the server they would stop the whole site on an older Node. A failure costs
//   the new terminal alone: said in the log, and the site starts without it (as apps/stocks-compare-switch.mjs).

/** @typedef {typeof import('./stocks-terminal-check.ts') & typeof import('./stocks-terminal-next-page.ts')} TerminalModules */

/**
 * On only with STP_TERMINAL_NEXT=1, character for character: "true", "on", " 1" and an unset variable are all off.
 * @param {Record<string, string | undefined>} env
 */
export const terminalOn = (env) => env.STP_TERMINAL_NEXT === '1'

/**
 * The new terminal's modules when the switch is on, else null.
 * @param {Record<string, string | undefined>} [env]
 * @param {(line: string) => void} [log]
 * @param {() => Promise<TerminalModules>} [load]  a test passes one that fails
 * @returns {Promise<TerminalModules | null>}
 */
export async function loadTerminal (env = process.env, log = console.log, load = async () => ({ ...await import('./stocks-terminal-check.ts'), ...await import('./stocks-terminal-next-page.ts') })) {
  if (!terminalOn(env)) return null
  try { return await load() } catch (e) {
    log(`[terminal] STP_TERMINAL_NEXT=1, but the new terminal could not be loaded and stays off: ${String(e instanceof Error ? e.message : e).slice(0, 200)} (it needs Node 22.18 or newer; this is ${process.version})`)
    return null
  }
}
