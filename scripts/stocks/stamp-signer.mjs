// scripts/stocks/stamp-signer.mjs: the process that holds the Stamp key (deployment/systemd/stp-signer.service).
//
// It reads the key once at start, listens on one Unix socket, and for each connection reads one JSON request, answers
// one JSON line and closes. What it may sign is decided in evm/core/stocks/signer-core.mjs: a structured request only,
// every rule checked again, issued now, under a cap. It has no network: the unit allows Unix sockets and nothing else.
// Each signature is appended to the day's log (four fields, nothing about the token or the buyer), written and synced
// before the answer goes out, so a statement never exists that the log does not hold.
//
//   STP_SIGNER_SOCKET     the socket path (default /run/stp-signer/signer.sock)
//   STP_SIGNER_LOG_DIR    the transparency log's directory (default /var/lib/stp-signer/log)
//   the key: $CREDENTIALS_DIRECTORY/stamp-key (systemd LoadCredential), else STP_SIGNER_KEY_FILE for a test
//
// ⚠ THE KEY IS NEVER PRINTED, logged or sent. Only its address is, once, at start.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { createSignerCore, MAX_REQUEST_BYTES } from '../../evm/core/stocks/signer-core.mjs'
import { isEntryPoint } from '../lib/invoked-directly.mjs'

/** The key's bytes from a file of 64 hex characters (an optional 0x and newline allowed), as anchor-keygen writes it. */
export function readKeyFile (file) {
  const text = fs.readFileSync(file, 'utf8').trim().replace(/^0x/i, '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(text)) throw new Error('the key file does not hold 32 bytes of hex')
  const out = new Uint8Array(32)
  for (let i = 0; i < 32; i++) out[i] = parseInt(text.slice(2 * i, 2 * i + 2), 16)
  return out
}

/** Append one line to the day's log and sync it to disk before returning. */
export function appendLog (dir, line) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(line.day)) throw new Error('bad day')
  fs.mkdirSync(dir, { recursive: true, mode: 0o750 })
  const file = path.join(dir, `${line.day}.jsonl`)
  const fresh = !fs.existsSync(file)
  const fd = fs.openSync(file, 'a', 0o640)
  try {
    // Every byte written, then synced; a day's first line also syncs the folder, so the file itself survives a power
    // loss (outside review, 17.12).
    const buf = Buffer.from(JSON.stringify(line) + '\n')
    let off = 0
    while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off)
    fs.fsyncSync(fd)
  } finally { fs.closeSync(fd) }
  if (fresh && process.platform !== 'win32') { const dfd = fs.openSync(dir, 'r'); try { fs.fsyncSync(dfd) } finally { fs.closeSync(dfd) } }
}

/**
 * Start the signer. Returns the server and the key's address.
 * @param {{ socket: string, logDir: string, sk: Uint8Array, now?: () => number, perMin?: number, log?: (m: string) => void }} o
 */
export async function startSigner ({ socket, logDir, sk, now, perMin, log = (m) => console.log(m) }) {
  const core = createSignerCore({ sk, now, perMin })
  if (process.platform !== 'win32') { try { fs.unlinkSync(socket) } catch { /* no stale socket */ } }
  const server = net.createServer((conn) => {
    let buf = ''
    let done = false
    const reply = (obj) => { if (done) return; done = true; conn.end(JSON.stringify(obj) + '\n') }
    conn.setEncoding('utf8')
    conn.setTimeout(5000, () => reply({ ok: false, reason: 'shape' }))
    conn.on('data', (chunk) => {
      if (done) return
      buf += chunk
      if (Buffer.byteLength(buf) > MAX_REQUEST_BYTES) return reply({ ok: false, reason: 'too_large' })
      const nl = buf.indexOf('\n')
      if (nl < 0) return
      let req
      try { req = JSON.parse(buf.slice(0, nl)) } catch { return reply({ ok: false, reason: 'shape' }) }
      const a = core.handle(req)
      if (!a.ok) return reply(a)
      try { appendLog(logDir, a.log) } catch (e) {
        log(`stamp-signer: the log could not be written, nothing signed is handed out: ${e.code || 'error'}`)
        return reply({ ok: false, reason: 'unavailable' })
      }
      reply({ ok: true, statement: a.statement, digest: a.digest })
    })
    conn.on('error', () => { done = true })
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socket, resolve) })
  // Group read-write: stp-web's processes hold the signer's group (a host drop-in), nobody else does (deployment/STAMP-SIGNER.md).
  if (process.platform !== 'win32') fs.chmodSync(socket, 0o660)
  log(`stamp-signer: listening, key ${core.address}`)
  return { server, address: core.address }
}

if (isEntryPoint(import.meta.url)) {
  const credDir = process.env.CREDENTIALS_DIRECTORY
  const keyFile = credDir ? path.join(credDir, 'stamp-key') : process.env.STP_SIGNER_KEY_FILE
  if (!keyFile) { console.error('stamp-signer: no key (LoadCredential=stamp-key, or STP_SIGNER_KEY_FILE for a test)'); process.exit(1) }
  const sk = readKeyFile(keyFile)
  const { server } = await startSigner({
    socket: process.env.STP_SIGNER_SOCKET || '/run/stp-signer/signer.sock',
    logDir: process.env.STP_SIGNER_LOG_DIR || '/var/lib/stp-signer/log',
    sk,
  })
  const stop = () => server.close(() => process.exit(0))
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}
