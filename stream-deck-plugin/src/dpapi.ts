import { spawn } from 'node:child_process'
import { join } from 'node:path'

/**
 * Windows DPAPI (current-user scope) for the API token the plugin keeps in Stream Deck's global settings, so the
 * stored value is useless on another PC or user account (profile backups, copies, sync).
 *
 * The plugin runtime has no native crypto bindings, so this calls the .NET `ProtectedData` class through Windows
 * PowerShell. The secret travels over STDIN only: it never appears on a command line, in a process list or in a
 * log. The script itself contains no secret.
 */

const ENTROPY = 'ytmd-streamdeck-v1' // binds the blob to this plugin; not a secret

const PROTECT = `Add-Type -AssemblyName System.Security
$in = [Console]::In.ReadToEnd()
$bytes = [Text.Encoding]::UTF8.GetBytes($in)
$out = [Security.Cryptography.ProtectedData]::Protect($bytes, [Text.Encoding]::UTF8.GetBytes('${ENTROPY}'), 'CurrentUser')
[Console]::Out.Write([Convert]::ToBase64String($out))`

const UNPROTECT = `Add-Type -AssemblyName System.Security
$in = [Console]::In.ReadToEnd().Trim()
$bytes = [Convert]::FromBase64String($in)
$out = [Security.Cryptography.ProtectedData]::Unprotect($bytes, [Text.Encoding]::UTF8.GetBytes('${ENTROPY}'), 'CurrentUser')
[Console]::Out.Write([Text.Encoding]::UTF8.GetString($out))`

const encode = (script: string): string => Buffer.from(script, 'utf16le').toString('base64')

function powershell(script: string, stdin: string, timeoutMs = 15_000): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.resolve(null)
  // Absolute path: never resolve "powershell" through PATH.
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise((resolve) => {
    let out = ''
    let done = false
    const finish = (value: string | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(value)
    }
    const child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encode(script)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    const timer = setTimeout(() => {
      child.kill()
      finish(null)
    }, timeoutMs)
    child.on('error', () => finish(null))
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')))
    child.on('close', (code) => finish(code === 0 && out.length > 0 ? out : null))
    child.stdin.on('error', () => finish(null))
    child.stdin.end(stdin)
  })
}

/** Blobs this process produced or already opened, so saving a pairing never costs a second PowerShell start. */
const known = new Map<string, string>()

/** Encrypts `plain` for the current Windows user. Resolves base64, or null when DPAPI is unavailable. */
export async function protectSecret(plain: string): Promise<string | null> {
  const blob = await powershell(PROTECT, plain)
  if (blob) known.set(blob, plain)
  return blob
}

/** Reverses `protectSecret`. Resolves null when the blob is invalid or belongs to another user / machine. */
export async function unprotectSecret(blob: string): Promise<string | null> {
  if (!/^[A-Za-z0-9+/=]{20,4096}$/.test(blob)) return null
  const cached = known.get(blob)
  if (cached) return cached
  const plain = await powershell(UNPROTECT, blob)
  if (plain) known.set(blob, plain)
  return plain
}
