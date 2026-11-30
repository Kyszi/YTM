import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PluginManager } from '../src/plugins/manager'
import type { AppServices, PluginDefinition } from '../src/plugins/types'
import { SettingsStore } from '../src/main/settings/store'
import { builtinPlugins } from '../src/plugins/registry'

describe('shell tuning settings', () => {
  it('an old settings file without the new switches gets both on (the previous behaviour)', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ytmd-')), 'settings.json')
    writeFileSync(f, JSON.stringify({ version: 2, general: { mediaKeys: 'native', launchAtLogin: false, checkForUpdates: true }, plugins: {} }))
    const g = new SettingsStore(f).getGeneral()
    expect(g.hardwareAcceleration).toBe(true)
    expect(g.blockTelemetry).toBe(true)
  })

  it('a stored choice is kept', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ytmd-')), 'settings.json')
    writeFileSync(f, JSON.stringify({ version: 2, general: { hardwareAcceleration: false, blockTelemetry: false }, plugins: {} }))
    const g = new SettingsStore(f).getGeneral()
    expect(g.hardwareAcceleration).toBe(false)
    expect(g.blockTelemetry).toBe(false)
  })
})

describe('deferred plugin start', () => {
  const plugin = (id: string, deferStart: boolean, started: string[]): PluginDefinition => ({
    id,
    name: id,
    description: '',
    defaultEnabled: true,
    deferStart,
    defaults: {},
    fields: [],
    start: () => void started.push(id)
  })
  const services = (): AppServices =>
    ({
      settings: { getPlugin: () => ({}), setPlugin: vi.fn(), getGeneral: () => ({}) },
      commands: { register: () => () => undefined }
    }) as unknown as AppServices

  it('startAll skips deferred plugins; startDeferred starts them, once', async () => {
    const started: string[] = []
    const m = new PluginManager(services(), [plugin('a', false, started), plugin('b', true, started), plugin('c', false, started)])
    await m.startAll()
    expect(started).toEqual(['a', 'c'])
    await m.startDeferred()
    await m.startDeferred() // a second call must not start it again
    expect(started).toEqual(['a', 'c', 'b'])
  })

  it('only the integrations that are not needed for the first paint are deferred', () => {
    const deferred = builtinPlugins.filter((p) => p.deferStart).map((p) => p.id).sort()
    expect(deferred).toEqual(['discord', 'scrobbler', 'stream-deck-api'])
  })
})
