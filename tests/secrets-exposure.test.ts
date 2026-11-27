import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { builtinPlugins } from '../src/plugins/registry'
import { SECRET_MASK, looksMasked, redactSecretSettings, secretKeysOf } from '../src/shared/secrets-mask'
import type { PluginInfo } from '../src/shared/types'

const ROOT = join(__dirname, '..')
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'bin' || name === 'vendor') continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx|json|html|js|mjs|css|md)$/.test(name)) out.push(p)
  }
  return out
}

const info = (id: string, fields: PluginInfo['fields'], settings: PluginInfo['settings']): PluginInfo => ({ id, name: id, description: '', enabled: true, fields, settings, status: {} })

describe('secrets never reach a renderer in clear text', () => {
  it('replaces every set secret with the mask and leaves everything else alone', () => {
    const list = [
      info('stream-deck-api', [{ type: 'text', key: 'token', label: 'Token', secret: true }, { type: 'number', key: 'port', label: 'Port', min: 1, max: 2 }], { token: 'TOP-SECRET', port: 26538 }),
      info('discord', [{ type: 'text', key: 'clientId', label: 'Application ID' }], { clientId: '123456789012345678' })
    ]
    const out = redactSecretSettings(list)
    expect(JSON.stringify(out)).not.toContain('TOP-SECRET')
    expect(out[0].settings).toEqual({ token: SECRET_MASK, port: 26538 })
    expect(out[1].settings).toEqual({ clientId: '123456789012345678' }) // not secret: shown as is
    expect(list[0].settings['token']).toBe('TOP-SECRET') // the input is not mutated: main keeps the real value
  })

  it('an empty secret stays empty, so the UI can tell "not set" from "set"', () => {
    const out = redactSecretSettings([info('x', [{ type: 'text', key: 'k', label: 'K', secret: true }], { k: '' })])
    expect(out[0].settings['k']).toBe('')
  })

  it('covers every secret field of every built-in plugin', () => {
    const real = builtinPlugins.map((p) => info(p.id, p.fields, Object.fromEntries(Object.entries(p.defaults).map(([k, v]) => [k, typeof v === 'string' && v === '' ? 'PLAIN-SECRET-VALUE' : v]))))
    const redacted = redactSecretSettings(real)
    for (const p of redacted) {
      for (const key of secretKeysOf(p)) expect(p.settings[key], `${p.id}.${key}`).toBe(SECRET_MASK)
    }
    // the scrobbler keys and the API token are among them
    expect(secretKeysOf(real.find((p) => p.id === 'scrobbler')!)).toEqual(expect.arrayContaining(['listenbrainzToken', 'lastfmSecret', 'lastfmSession']))
    expect(secretKeysOf(real.find((p) => p.id === 'stream-deck-api')!)).toContain('token')
  })

  it('recognises the mask (and edits of it) so it can never be saved over a real secret', () => {
    expect(looksMasked(SECRET_MASK)).toBe(true)
    expect(looksMasked(SECRET_MASK + 'abc')).toBe(true)
    expect(looksMasked('abc' + SECRET_MASK)).toBe(true)
    expect(looksMasked('a-real-token-123')).toBe(false)
    expect(looksMasked(42)).toBe(false)
  })

  it('IPC: lists are redacted, edits of the mask are dropped, and only the Settings window can reveal', () => {
    const ipc = read('src/main/ipc.ts')
    expect(ipc).toMatch(/handle\(IPC\.pluginsList, \(\) => redactSecretSettings\(plugins\.list\(\)\)\)/)
    expect(ipc).toMatch(/broadcast\(IPC\.pluginsChanged, redactSecretSettings\(list\)\)/)
    expect(ipc).toMatch(/if \(looksMasked\(v\)\) continue/)
    const reveal = /handle\(IPC\.pluginsRevealSecret[\s\S]*?\n  \}\)/.exec(ipc)![0]
    expect(reveal).toMatch(/isSettingsSender\(e\.sender\)/)
    expect(reveal).toMatch(/secretKeysOf\(info\)\.includes\(key\)/) // only declared secrets, never an arbitrary setting
  })
})

describe('pairing and the Stream Deck plugin never leak the token', () => {
  const pluginSources = walk(join(ROOT, 'stream-deck-plugin', 'src')).map((p) => ({ path: relative(ROOT, p).split(sep).join('/'), text: readFileSync(p, 'utf8') }))

  it('no log statement in the plugin or the pairing code mentions a token, key or password', () => {
    const files = [...pluginSources, { path: 'src/plugins/stream-deck-api/pairing.ts', text: read('src/plugins/stream-deck-api/pairing.ts') }, { path: 'src/plugins/stream-deck-api/index.ts', text: read('src/plugins/stream-deck-api/index.ts') }]
    const offenders = files.flatMap((f) => f.text.split('\n').map((line, i) => ({ f: f.path, line: line.trim(), n: i + 1 }))).filter(({ line }) => /(console\.|logger\.|ctx\.log\(|streamDeck\.logger)/.test(line) && /(token|pollKey|secret|password|x-pair-key)/i.test(line))
    expect(offenders).toEqual([])
  })

  it('the token never travels in a URL or on a command line', () => {
    const client = read('stream-deck-plugin/src/pairing.ts')
    expect(client).not.toMatch(/\?[^'"`]*token=/) // no ?token= in any request the plugin makes
    expect(client).toMatch(/'x-pair-key': body\.pollKey/) // the poll key goes in a header
    const dpapi = read('stream-deck-plugin/src/dpapi.ts')
    expect(dpapi).toMatch(/stdio: \['pipe', 'pipe', 'ignore'\]/) // secret is fed through stdin
    expect(dpapi).toMatch(/child\.stdin\.end\(stdin\)/)
    expect(dpapi).not.toMatch(/-EncodedCommand', encode\(script \+ /) // the script text never includes the secret
    expect(read('src/plugins/stream-deck-api/server.ts')).toMatch(/req\.headers\['x-pair-key'\]/)
  })

  it('consent is asked in our own panel, never a native dialog (the Windows message box returned the first button on Esc)', () => {
    const plugin = read('src/plugins/stream-deck-api/index.ts')
    expect(plugin).toMatch(/confirm: \(\{ client, code \}\) => windows\.askPairing\(\{ client, code \}\)/)
    expect(plugin).not.toMatch(/dialog\.showMessageBox|from 'electron'/)
    const panel = read('src/renderer/components/Popover.tsx')
    expect(panel).toMatch(/autoFocus/) // Deny is the focused button, so Enter / Space can only deny
    const deny = /ref=\{deny\}[\s\S]*?answer\(false\)[\s\S]*?Deny\s*<\/button>/.exec(panel)
    expect(deny, 'the focused button must be Deny').not.toBeNull()
    expect(panel).toMatch(/disabled=\{!ready\}[\s\S]*?answer\(true\)/) // Allow starts disabled and needs a deliberate click
    expect(panel).toMatch(/Pairing code/)
  })

  it('only the popover overlay can read or answer the pairing question, with a strictly typed answer', () => {
    const ipc = read('src/main/ipc.ts')
    expect(ipc).toMatch(/handle\(IPC\.pairPrompt, \(e\) => \(windows\.isPopoverSender\(e\.sender\)/)
    const answer = /on\(IPC\.pairAnswer[\s\S]*?\n  \}\)/.exec(ipc)![0]
    expect(answer).toMatch(/isPopoverSender\(e\.sender\)/)
    expect(answer).toMatch(/typeof allow === 'boolean'/)
    expect(answer).toMatch(/id\.length <= 40/)
  })

  it('there is no token-carrying deep link: the app registers no custom protocol handler', () => {
    const all = walk(join(ROOT, 'src')).map((p) => readFileSync(p, 'utf8')).join('\n')
    expect(all).not.toMatch(/setAsDefaultProtocolClient/)
    expect(all).not.toMatch(/ytmdesktop:\/\//)
  })

  it('the plugin only ever talks to loopback', () => {
    const client = read('stream-deck-plugin/src/client.ts')
    expect(client).toMatch(/LOOPBACK/)
    const pairing = read('stream-deck-plugin/src/pairing.ts')
    expect(pairing).toMatch(/this\.deps\.ytm\.target/) // host comes from the already-validated connection settings
    expect(pairing).not.toMatch(/https?:\/\/(?!\$\{)/)
  })
})

describe('source hygiene', () => {
  // Built from char codes so this file itself contains no control characters.
  const codes = [...Array(32).keys()].filter((c) => ![9, 10, 13].includes(c)).concat([0x7f, 0x2028, 0x2029])
  const SUSPICIOUS = new RegExp(`[${codes.map((c) => String.fromCharCode(c)).join('')}]`)

  it('no raw control characters hide inside source files (they survive diffs invisibly)', () => {
    const offenders: string[] = []
    for (const dir of ['src', 'tests', 'stream-deck-plugin/src', 'scripts']) {
      for (const file of walk(join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8')
        // allow tab, LF, CR; anything else below 0x20, DEL, and the Unicode line separators is suspicious
        if (SUSPICIOUS.test(text)) offenders.push(relative(ROOT, file))
      }
    }
    expect(offenders).toEqual([])
  })
})
