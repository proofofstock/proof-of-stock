// @ts-check
// apps/stocks-terminal-switch.mjs: how the terminal's TypeScript modules are loaded. The switch of the preview page at
// /terminal-next (apps/stocks-terminal-next-page.ts): off unless the host sets STP_TERMINAL_NEXT to exactly 1. The amount
// field's route (apps/stocks-terminal-check.ts) is the home page's too, so it needs no switch: it is loaded when first asked.
//
// ⚠ ITS MODULES ARE LOADED FROM HERE, ON DEMAND: they are TypeScript, which Node runs as it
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

/** How long after a failed load the field's module is asked for again. */
export const RETRY_LOAD_MS = 60_000
/** @param {number} attempt @returns {Promise<typeof import('./stocks-terminal-check.ts')>} */
export const loadCheck = (attempt) => attempt ? import(`./stocks-terminal-check.ts?again=${attempt}`) : import('./stocks-terminal-check.ts')

/**
 * GET /api/terminal_check, its module loaded at the first call. While it cannot be loaded (an older Node) the address is
 * the 404 any unknown one is, said once in the log. A failure is not for good: a request RETRY_LOAD_MS or more after it
 * loads again, under another address, since Node keeps a module that failed as it ran and hands back the same failure.
 * @param {import('./stocks-terminal-check.ts').RouteParts} parts
 * @param {(line: string) => void} [log]
 * @param {(attempt: number) => Promise<Pick<typeof import('./stocks-terminal-check.ts'), 'createTerminalCheckRoute'>>} [load]  attempt 0 is the first; a test passes its own
 * @param {() => number} [now]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, url: URL) => Promise<unknown>}
 */
export function createFieldRoute (parts, log = console.log, load = loadCheck, now = Date.now) {
  /** @type {Promise<((req: any, res: any, url: URL) => Promise<unknown>) | null> | null} */
  let route = null
  let attempt = 0
  let failedAt = -Infinity
  return async (req, res, url) => {
    if (!route && now() - failedAt >= RETRY_LOAD_MS) {
      route = load(attempt).then((m) => m.createTerminalCheckRoute(parts)).catch((e) => {
        if (!attempt++) log(`[terminal] the amount field is off: ${String(e instanceof Error ? e.message : e).slice(0, 200)} (it needs Node 22.18 or newer; this is ${process.version})`)
        route = null
        failedAt = now()
        return null
      })
    }
    const run = await route
    return run ? run(req, res, url) : parts.send(res, 404, { error: 'not found' })
  }
}
