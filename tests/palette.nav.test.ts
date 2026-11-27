import { describe, expect, it } from 'vitest'
import { COMMAND_ID, CommandRegistry } from '../src/main/commands'
import { NAV_TARGETS, browseEndpoint, navigateScript, sanitizePaletteArg, searchEndpoint } from '../src/shared/palette'
import { SETTINGS_TABS } from '../src/shared/settings-schema'

describe('palette navigation helpers', () => {
  it('every jump target has a unique, valid command id and a valid browse id', () => {
    const ids = NAV_TARGETS.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const t of NAV_TARGETS) {
      expect(COMMAND_ID.test(t.id), t.id).toBe(true)
      expect(browseEndpoint(t.browseId), t.browseId).not.toBeNull()
    }
    for (const t of SETTINGS_TABS) expect(COMMAND_ID.test(`settings:${t.id}`)).toBe(true)
  })

  it('cleans search text and rejects empty / non-string input', () => {
    expect(sanitizePaletteArg('  daft   punk\n ')).toBe('daft punk')
    expect(sanitizePaletteArg('a\u0000b')).toBe('a b')
    expect(sanitizePaletteArg('x'.repeat(500))!.length).toBe(120)
    for (const bad of ['', '   ', '\n\t', 5, null, undefined, {}]) expect(sanitizePaletteArg(bad)).toBeNull()
  })

  it('builds endpoints only from valid input', () => {
    expect(browseEndpoint('FEmusic_home')).toEqual({ browseEndpoint: { browseId: 'FEmusic_home' } })
    expect(browseEndpoint('bad id; alert(1)')).toBeNull()
    expect(browseEndpoint('')).toBeNull()
    expect(searchEndpoint(' lofi beats ')).toEqual({ searchEndpoint: { query: 'lofi beats' } })
    expect(searchEndpoint('  ')).toBeNull()
  })

  it('the page script carries the endpoint as JSON and cannot be broken out of', () => {
    const hostile = searchEndpoint('"});alert(1);//\'`${x}')!
    const script = navigateScript(hostile)
    expect(script).toContain("'yt-navigate'")
    expect(script).toContain(JSON.stringify(hostile))
    // the script is valid JavaScript and evaluates to the endpoint we gave it
    let seen: unknown
    const fake = { dispatchEvent: (e: { detail: { endpoint: unknown } }) => (seen = e.detail.endpoint) }
    const run = new Function('document', 'CustomEvent', `return ${script}`)
    class Ev {
      detail: { endpoint: unknown }
      constructor(_t: string, init: { detail: { endpoint: unknown } }) {
        this.detail = init.detail
      }
    }
    expect(run({ querySelector: () => fake }, Ev)).toBe(true)
    expect(seen).toEqual(hostile)
    expect(run({ querySelector: () => null }, Ev)).toBe(false)
  })
})

describe('CommandRegistry arguments', () => {
  it('passes the palette argument to the command and survives failures', async () => {
    const registry = new CommandRegistry()
    const calls: (string | undefined)[] = []
    registry.register([
      { id: 'nav:search', title: 'Search', group: 'Search', run: (arg) => void calls.push(arg) },
      { id: 'boom:x', title: 'Boom', group: 'x', run: () => Promise.reject(new Error('nope')) }
    ])
    expect(await registry.run('nav:search', 'daft punk')).toBe(true)
    expect(await registry.run('nav:search')).toBe(true)
    expect(calls).toEqual(['daft punk', undefined])
    expect(await registry.run('boom:x')).toBe(false)
    expect(await registry.run('../../etc')).toBe(false)
    expect(await registry.run('unknown:id')).toBe(false)
  })
})
