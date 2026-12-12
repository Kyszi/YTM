import { describe, expect, it } from 'vitest'
import { MAX_BACKUP_BYTES, NEVER_EXPORT, buildBackup, parseBackup } from '../src/main/backup'
import type { KnownPlugin } from '../src/main/backup'
import { CLIENT_ID } from '../src/plugins/discord/app-id'
import { FrameDecoder, MAX_FRAME_BYTES, OP, buildActivity, encodeFrame } from '../src/plugins/discord/rpc'
import { createInitialState } from '../src/main/providers/player-store'
import type { PlayerState } from '../src/shared/types'

describe('Discord IPC framing', () => {
  it('encodes [opcode][length][json]', () => {
    const buf = encodeFrame(OP.HANDSHAKE, { v: 1, client_id: '123' })
    expect(buf.readUInt32LE(0)).toBe(0)
    expect(buf.readUInt32LE(4)).toBe(buf.length - 8)
    expect(JSON.parse(buf.subarray(8).toString())).toEqual({ v: 1, client_id: '123' })
  })

  it('decodes frames split across chunks and several frames in one chunk', () => {
    const a = encodeFrame(OP.FRAME, { evt: 'READY' })
    const b = encodeFrame(OP.PING, { n: 1 })
    const d = new FrameDecoder()
    expect(d.push(a.subarray(0, 5))).toEqual([])
    expect(d.push(a.subarray(5, 12))).toEqual([])
    expect(d.push(Buffer.concat([a.subarray(12), b]))).toEqual([
      { op: OP.FRAME, data: { evt: 'READY' } },
      { op: OP.PING, data: { n: 1 } }
    ])
  })

  it('rejects corrupt or oversized headers instead of buffering forever', () => {
    const huge = Buffer.alloc(8)
    huge.writeUInt32LE(1, 0)
    huge.writeUInt32LE(MAX_FRAME_BYTES + 1, 4)
    expect(() => new FrameDecoder().push(huge)).toThrow()
    const badOp = Buffer.alloc(8)
    badOp.writeUInt32LE(99, 0)
    expect(() => new FrameDecoder().push(badOp)).toThrow()
  })

  it('tolerates non-JSON payloads', () => {
    const body = Buffer.from('not json')
    const head = Buffer.alloc(8)
    head.writeUInt32LE(OP.FRAME, 0)
    head.writeUInt32LE(body.length, 4)
    expect(new FrameDecoder().push(Buffer.concat([head, body]))).toEqual([{ op: OP.FRAME, data: null }])
  })
})

describe('Discord activity', () => {
  const playing: PlayerState = {
    ...createInitialState(),
    hasTrack: true,
    title: 'Take On Me',
    artist: 'a-ha',
    album: 'Hunting High and Low',
    artworkUrl: 'https://lh3.googleusercontent.com/abc=w544-h544',
    duration: 244,
    currentTime: 60,
    isPlaying: true
  }
  const opts = { showArt: true, showWhenPaused: false }
  const now = 1_800_000_000_000

  it('builds a Listening activity with live progress timestamps', () => {
    const a = buildActivity(playing, opts, now)!
    expect(a).toMatchObject({ type: 2, details: 'Take On Me', state: 'a-ha', instance: false })
    expect(a.timestamps).toEqual({ start: now / 1000 - 60, end: now / 1000 - 60 + 244 })
    expect(a.assets).toEqual({ large_image: playing.artworkUrl, large_text: 'Hunting High and Low' })
  })

  it('clears the presence for no track, ads and (by default) pauses', () => {
    expect(buildActivity({ ...playing, hasTrack: false }, opts, now)).toBeNull()
    expect(buildActivity({ ...playing, isAd: true }, opts, now)).toBeNull()
    expect(buildActivity({ ...playing, isPlaying: false }, opts, now)).toBeNull()
    const paused = buildActivity({ ...playing, isPlaying: false }, { ...opts, showWhenPaused: true }, now)!
    expect(paused.state).toBe('Paused · a-ha')
    expect(paused.timestamps).toBeUndefined()
  })

  it('respects the art setting and only ever sends https artwork', () => {
    expect(buildActivity(playing, { ...opts, showArt: false }, now)!.assets).toBeUndefined()
    expect(buildActivity({ ...playing, artworkUrl: 'http://x/y.jpg' }, opts, now)!.assets).toBeUndefined()
    expect(buildActivity({ ...playing, artworkUrl: 'https://x/' + 'a'.repeat(300) }, opts, now)!.assets).toBeUndefined()
  })

  it('satisfies Discord field limits (2..128 chars)', () => {
    const a = buildActivity({ ...playing, title: 'x', artist: 'y'.repeat(500) }, opts, now)!
    expect(a.details.length).toBeGreaterThanOrEqual(2)
    expect(a.state.length).toBe(128)
    const blank = buildActivity({ ...playing, artist: '' }, opts, now)!
    expect(blank.state).toBe('Unknown artist')
  })

  it('validates the application id (numeric snowflake)', () => {
    expect(CLIENT_ID.test('123456789012345678')).toBe(true)
    for (const bad of ['', 'abc', '1234', '12345678901234567890123', '1234567890123456x8']) expect(CLIENT_ID.test(bad)).toBe(false)
  })
})

describe('settings backup', () => {
  const general = { mediaKeys: 'global' as const, launchAtLogin: true, checkForUpdates: false, hardwareAcceleration: false, blockTelemetry: true }
  const plugins: KnownPlugin[] = [
    { id: 'appearance', enabled: true, defaults: { theme: 'midnight', blur: 18, imageFile: '' }, settings: { theme: 'synthwave', blur: 30, imageFile: 'secret-photo.png' } },
    { id: 'stream-deck-api', enabled: true, defaults: { port: 26538, requireToken: false, token: '' }, settings: { port: 26538, requireToken: true, token: 'SUPERSECRET' } },
    { id: 'equalizer', enabled: false, defaults: { preset: 'flat', band0: 0 }, settings: { preset: 'rock', band0: 5 } }
  ]

  it('exports preferences but never secrets or local file references', () => {
    const file = buildBackup(general, plugins, new Date('2026-01-02T03:04:05Z'))
    const json = JSON.stringify(file)
    expect(json).not.toContain('SUPERSECRET')
    expect(json).not.toContain('secret-photo.png')
    expect(file.general).toEqual({ mediaKeys: 'global', checkForUpdates: false, hardwareAcceleration: false, blockTelemetry: true }) // no launchAtLogin
    expect(file.plugins.appearance.settings).toEqual({ theme: 'synthwave', blur: 30 })
    expect(file.plugins.equalizer).toEqual({ enabled: false, settings: { preset: 'rock', band0: 5 } })
    expect(file.exportedAt).toBe('2026-01-02T03:04:05.000Z')
    expect(NEVER_EXPORT['stream-deck-api']).toContain('token')
  })

  it('round-trips through parseBackup', () => {
    const text = JSON.stringify(buildBackup(general, plugins))
    const r = parseBackup(text, plugins)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.pluginCount).toBe(3)
      expect(r.backup.plugins.appearance.settings).toEqual({ theme: 'synthwave', blur: 30 })
      expect(r.backup.general.mediaKeys).toBe('global')
    }
  })

  it('ignores unknown plugins/keys, wrong types and smuggled secrets', () => {
    const text = JSON.stringify({
      app: 'ytm-desktop',
      version: 1,
      general: { mediaKeys: 'weird', launchAtLogin: true, evil: 1 },
      plugins: {
        appearance: { enabled: 'yes', settings: { theme: 'obsidian', blur: 'lots', imageFile: '../../x.png', nope: 1, customCss: 'x' } },
        'stream-deck-api': { settings: { token: 'attacker-token', port: 1234 } },
        malware: { enabled: true, settings: { a: 1 } },
        equalizer: { settings: { band0: Infinity, preset: 'x'.repeat(60000) } }
      }
    })
    const r = parseBackup(text, plugins)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.backup.general).toEqual({}) // 'weird' rejected, launchAtLogin never imported
    expect(r.backup.plugins.appearance).toEqual({ settings: { theme: 'obsidian' } })
    expect(r.backup.plugins['stream-deck-api'].settings).toEqual({ port: 1234 }) // token dropped
    expect('malware' in r.backup.plugins).toBe(false)
    expect(r.backup.plugins.equalizer.settings).toEqual({})
    expect(r.ignored).toBeGreaterThanOrEqual(6)
  })

  it('rejects wrong, newer, oversized and malformed files', () => {
    expect(parseBackup('', plugins)).toMatchObject({ ok: false })
    expect(parseBackup('{nope', plugins)).toMatchObject({ ok: false })
    expect(parseBackup('[]', plugins)).toMatchObject({ ok: false })
    expect(parseBackup(JSON.stringify({ app: 'other', version: 1 }), plugins)).toMatchObject({ ok: false })
    expect(parseBackup(JSON.stringify({ app: 'ytm-desktop', version: 99 }), plugins)).toMatchObject({ ok: false, error: expect.stringMatching(/newer/) })
    expect(parseBackup('x'.repeat(MAX_BACKUP_BYTES + 1), plugins)).toMatchObject({ ok: false })
    // prototype pollution attempt is inert
    const polluted = parseBackup('{"app":"ytm-desktop","version":1,"plugins":{"__proto__":{"enabled":true},"appearance":{"settings":{"__proto__":{"x":1}}}}}', plugins)
    expect(polluted.ok).toBe(true)
    expect(({} as Record<string, unknown>)['enabled']).toBeUndefined()
  })
})
