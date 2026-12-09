#!/usr/bin/env node
// scripts/stocks/asn-db.mjs: puts the network table the visit counter names MCP callers' networks from
// (apps/stocks-asn.mjs) where the site reads it. Run on the host by the owner, as pos (deployment/STATS.md "Networks"):
//   sudo -u pos node scripts/stocks/asn-db.mjs --out /var/lib/stp-asn/ip2asn-combined.tsv.gz
// The site itself never fetches it. The new file replaces the old one only once it has been read whole and holds at
// least MIN_RANGES ranges, so a cut download or an error page never becomes the table; the site picks the new file up
// within the hour, by itself.
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { createGunzip } from 'node:zlib'
import { readTable } from '../../apps/stocks-asn.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

export const SOURCE = 'https://iptoasn.com/data/ip2asn-combined.tsv.gz' // public domain (PDDL)
export const MIN_RANGES = 100000 // the real table has several hundred thousand; far fewer is not the table
// The gzipped file is some MB; a body past this is not the table (pre-merge audit, 08.12). The text inside is bounded
// by readTable's TABLE_LIMITS.
export const MAX_DOWNLOAD = 50 * 2 ** 20

/** The body of a response, refused before or while reading once it is over `max` bytes. */
export async function readCapped (r, max = MAX_DOWNLOAD) {
  const said = Number(r.headers?.get?.('content-length'))
  if (Number.isFinite(said) && said > max) throw new Error(`the download says ${said} bytes, over ${max}`)
  const parts = []
  let n = 0
  for await (const c of r.body) {
    n += c.length
    if (n > max) throw new Error(`the download is over ${max} bytes`)
    parts.push(Buffer.from(c))
  }
  return Buffer.concat(parts)
}

/** Checks the gzipped bytes of a table and writes them over `out` atomically. Returns the number of ranges. */
export async function install (bytes, out, { min = MIN_RANGES, limits } = {}) {
  const t = await readTable(Readable.from([bytes]).pipe(createGunzip()), limits)
  if (t.ranges < min) throw new Error(`only ${t.ranges} ranges read; not replacing ${out}`)
  const tmp = path.join(path.dirname(out), `.${path.basename(out)}.${process.pid}.tmp`)
  try {
    fs.writeFileSync(tmp, bytes, { mode: 0o644 })
    fs.renameSync(tmp, out)
  } finally { fs.rmSync(tmp, { force: true }) }
  return t.ranges
}

async function main () {
  const at = process.argv.indexOf('--out')
  const out = at > 0 ? process.argv[at + 1] : null
  if (!out) { console.error('usage: node scripts/stocks/asn-db.mjs --out /var/lib/stp-asn/ip2asn-combined.tsv.gz'); process.exit(2) }
  // No redirect is followed: the table comes from SOURCE itself or not at all.
  const r = await fetch(SOURCE, { signal: AbortSignal.timeout(120e3), redirect: 'error', headers: { 'user-agent': 'proofofstock-asn-db' } })
  if (!r.ok) throw new Error(`${SOURCE}: HTTP ${r.status}`)
  const bytes = await readCapped(r)
  const n = await install(bytes, out)
  console.log(`${out}: ${n} ranges, ${bytes.length} bytes`)
}

if (isEntryPoint(import.meta.url)) main().catch((e) => { console.error(String(e && e.message || e)); process.exit(1) })
