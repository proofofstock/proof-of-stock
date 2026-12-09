// packages/buy-skill/buy-stock-token/scripts/key-store.mjs: the agent's key file sealed by Windows (DPAPI).
//
// A sealed key file holds `dpapi:v1:<base64>`: the key encrypted by Windows for this Windows user on this computer
// (DPAPI, CurrentUser scope, with an entropy string of its own). Copied to another computer or read by another user,
// it opens to nothing. chain.mjs's signerFromFile opens a sealed file and a plain one alike.
//
// ⚠ WHAT IT DOES NOT DO. A program running as this same Windows user can ask Windows to open it, just as the agent
//   does. Sealing stops a file taken away (a backup, a sync folder, a stolen disk, a scan that copies files out), not
//   malware that runs as you. The key holds only a little ETH for gas, but it can take whatever its live grants still
//   allow (permission.mjs keeps one grant small): that is the most it can lose.
// ⚠ THE KEY NEVER TOUCHES A COMMAND LINE. It goes to PowerShell on stdin and comes back on stdout, never in argv, an
//   environment variable or a temporary file; errors carry a code, never PowerShell's text.
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export const SEALED = /^dpapi:v1:([A-Za-z0-9+/]+={0,2})$/
const ENTROPY = 'proofofstock-agent-key-v1'

const SCRIPT = (op) => [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Security',
  '$in = [Console]::In.ReadToEnd().Trim()',
  `$e = [Text.Encoding]::UTF8.GetBytes('${ENTROPY}')`,
  '$s = [Security.Cryptography.DataProtectionScope]::CurrentUser',
  op === 'seal'
    ? '$b = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::ASCII.GetBytes($in), $e, $s); [Console]::Out.Write([Convert]::ToBase64String($b))'
    : '$c = [byte[]]::new($in.Length / 2); for ($i = 0; $i -lt $c.Length; $i++) { $c[$i] = [Convert]::ToByte($in.Substring(2 * $i, 2), 16) }; $b = [Security.Cryptography.ProtectedData]::Unprotect($c, $e, $s); [Console]::Out.Write([Text.Encoding]::ASCII.GetString($b))',
].join('; ')

/** Windows PowerShell by its full path in System32, never whichever powershell.exe a search would find first. */
const POWERSHELL = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

/** Run the PowerShell half: `input` on stdin, the answer from stdout. Tests pass their own. */
export function powershell (op, input) {
  if (process.platform !== 'win32') throw new Error('sealing_needs_windows')
  try {
    // A sealed key crosses to PowerShell as hex (Node reads the base64), one parser fewer on the Windows side.
    const stdin = op === 'unseal' ? Buffer.from(String(input), 'base64').toString('hex') : input
    return execFileSync(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command', SCRIPT(op)], { input: stdin, encoding: 'ascii', stdio: ['pipe', 'pipe', 'ignore'], timeout: 30000, windowsHide: true }).trim()
  } catch (_) { throw new Error(op === 'seal' ? 'seal_failed' : 'unseal_failed') }
}

/** A 64-hex key, sealed: `dpapi:v1:<base64>`. */
export function sealKey (hex, run = powershell) {
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(String(hex))) throw new Error('key_file_malformed')
  const b64 = run('seal', String(hex).replace(/^0x/, ''))
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error('seal_failed')
  return 'dpapi:v1:' + b64
}

/** The 64-hex key inside a sealed file's text. */
export function unsealKey (text, run = powershell) {
  const m = SEALED.exec(String(text).trim())
  if (!m) throw new Error('key_file_malformed')
  const hex = run('unseal', m[1])
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('unseal_failed')
  return hex
}
