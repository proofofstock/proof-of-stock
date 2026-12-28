// scripts/lib/trade-evidence/command.ts: the command line of scripts/trade-evidence.mjs, which says what it is and how it
// is run. That file only looks at the Node version: this one, and all it loads, is TypeScript that Node runs as it is.
import fs from 'node:fs'
import { readCapped } from '../../attestation-check.mjs'
import { readKeys, DEFAULT_KEYS_URL } from '../../verdict-check.mjs'
import { readAnswer } from './answer.ts'
import { readTransaction, rpcUrl, MAX_NODES } from './chain.ts'
import { readTrade } from './trade.ts'
import { makeReport, OUTCOMES } from './report.ts'
import { toHtml, toJson, toText } from './render.ts'
import type { Report } from './report.ts'

export const COULD_NOT_CHECK = OUTCOMES.cannot_tell.exit
export const USAGE = 'usage: node scripts/trade-evidence.mjs <answer.json> <transaction hash> [--wallet 0x...] [--rpc <url> --rpc <url>] [--keys <file>] [--json] [--html <file.html>]'

export interface Args { file: string, hash: string, wallet: string | null, rpcs: string[], keys: string | null, json: boolean, html: string | null }

/** The command line, or why it is refused. A value that is missing or empty is refused, never read as "not given". */
export function parseArgs (argv: readonly string[]): Args | { error: string } {
  const plain: string[] = [], rpcs: string[] = []
  let wallet: string | null = null, keys: string | null = null, html: string | null = null, json = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') { json = true; continue }
    if (!a.startsWith('--')) { plain.push(a); continue }
    if (!['--wallet', '--rpc', '--keys', '--html'].includes(a)) return { error: 'unknown option' }
    const v = argv[++i]
    if (!v || v.startsWith('--')) return { error: `${a} needs a value` }
    if (a === '--rpc') {
      const u = rpcUrl(v)
      if (!u) return { error: '--rpc takes an https address, or http on this machine, with no name or password in it' }
      rpcs.push(u); continue
    }
    if ((a === '--wallet' ? wallet : a === '--keys' ? keys : html) !== null) return { error: `${a} given twice` }
    if (a === '--wallet') {
      if (!/^0x[0-9a-fA-F]{40}$/.test(v) || /^0x0{40}$/.test(v)) return { error: '--wallet takes an address' }
      wallet = v.toLowerCase()
    } else if (a === '--keys') {
      if (/^[a-z][a-z0-9+.-]+:\/\//i.test(v)) return { error: '--keys takes a file' }
      keys = v
    } else {
      if (!/\.html$/i.test(v)) return { error: '--html takes a file name ending in .html' }
      html = v
    }
  }
  if (plain.length !== 2) return { error: USAGE }
  if (!/^0x[0-9a-fA-F]{64}$/.test(plain[1])) return { error: 'the transaction hash is 0x and 64 hex digits' }
  if (rpcs.length > MAX_NODES) return { error: `at most ${MAX_NODES} nodes` }
  return { file: plain[0], hash: plain[1].toLowerCase(), wallet, rpcs, keys, json, html }
}

export interface Io { fetchImpl?: typeof fetch, nowS?: () => number, requestTimeoutMs?: number, totalTimeoutMs?: number, attesters?: object[] }

/** Read, check and conclude. No file is written. */
export async function evidence (doc: unknown, args: Pick<Args, 'hash' | 'wallet' | 'rpcs' | 'keys'>, { fetchImpl = fetch, nowS = () => Math.floor(Date.now() / 1000), requestTimeoutMs, totalTimeoutMs, attesters }: Io = {}): Promise<Report> {
  const now = nowS()
  const read = await readAnswer(doc, { nowS: now, attesters, keyFile: async () => ({ keys: await readKeys(args.keys ?? DEFAULT_KEYS_URL, { fetchImpl }), pinned: args.keys === null }) })
  // A file that does not hold is not worth a request: its chain and token are nobody's word.
  const chain = read.answer ? await readTransaction(read.answer.chain, args.hash, read.answer.block, { ...(args.rpcs.length ? { rpcs: args.rpcs } : {}), fetchImpl, requestTimeoutMs, totalTimeoutMs }) : null
  const trade = read.answer && chain && chain.ok ? readTrade(read.answer.chain, read.answer.token, chain.facts, args.wallet) : null
  return makeReport({ read, chain, trade, hash: args.hash, ownNodes: args.rpcs.length > 0, nowS: now })
}

/** The whole command: what to print, and the exit code. Anything thrown is "could not check", never Node's own exit 1. */
export async function run (argv: readonly string[], io: Io = {}): Promise<{ exit: number, out: string, err: string }> {
  const fail = (err: string): { exit: number, out: string, err: string } => ({ exit: COULD_NOT_CHECK, out: '', err: err + '\n' })
  try {
    const args = parseArgs(argv)
    if ('error' in args) return fail(args.error)
    if (args.html !== null && fs.existsSync(args.html)) return fail('the --html file is already there; it is never overwritten')
    const read = readCapped(args.file) as { doc?: unknown, error?: string }
    if (read.error !== undefined) return fail(`could not read the answer file: ${read.error}`)
    const report = await evidence(read.doc, args, io)
    // 'wx' makes a new file or fails: it follows no link and replaces nothing, even one made since the look above.
    if (args.html !== null) try { fs.writeFileSync(args.html, toHtml(report), { flag: 'wx' }) } catch { return { ...fail('could not write the --html file'), out: args.json ? toJson(report) : toText(report) } }
    return { exit: report.exit, out: args.json ? toJson(report) : toText(report), err: '' }
  } catch { return fail('could not check: an unexpected error') }
}
