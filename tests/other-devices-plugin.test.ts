import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ipcOn = vi.fn()
const ipcOff = vi.fn()
vi.mock('electron', () => ({ ipcMain: { on: (...a: unknown[]) => ipcOn(...a), removeListener: (...a: unknown[]) => ipcOff(...a) } }))
const pageCalls: string[] = []
let readyCallback: (() => void) | null = null
vi.mock('../src/main/page-injector', () => ({
  execInPage: (_wc: unknown, code: string) => void pageCalls.push(code),
  whenYtmReady: (_w: unknown, cb: () => void) => {
    readyCallback = cb
    return () => undefined
  }
}))

import { otherDevicesPlugin } from '../src/plugins/other-devices'
import { PlayerStateStore } from '../src/main/providers/player-store'
import type { PluginContext } from '../src/plugins/types'

/** A history response with the given videos, newest first. */
const history = (...rows: [string, string, string][]) => ({
  contents: {
    x: rows.map(([id, title, artist]) => ({
      musicResponsiveListItemRenderer: {
        playlistItemData: { videoId: id },
        flexColumns: [
          { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: title }] } } },
          { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: artist }] } } }
        ],
        fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: '3:00' }] } } }]
      }
    }))
  }
})

function setup() {
  const store = new PlayerStateStore()
  const registered = new Map<string, () => void | Promise<void>>()
  let status: Record<string, unknown> = {}
  let answer: unknown = { status: 200, loggedIn: true, body: JSON.stringify(history(['aaaaaaaaaaa', 'Baseline', 'X'])) }
  const executed: string[] = []
  const wc = {
    isDestroyed: () => false,
    isLoading: () => false,
    executeJavaScript: vi.fn(async (code: string) => {
      executed.push(code)
      if (code.includes('watchEndpoint')) return true // the continue navigation
      if (answer instanceof Error) throw answer
      return answer
    })
  }
  const win = { isDestroyed: () => false, isVisible: () => visible, isMinimized: () => minimized }
  let visible = true
  let minimized = false
  let oauth = false
  const windows = { ytmContents: () => wc, mainWindow: win }
  const commands = {
    register: (list: { id: string; run: () => void | Promise<void> }[]) => {
      list.forEach((c) => registered.set(c.id, c.run))
      return () => list.forEach((c) => registered.delete(c.id))
    }
  }
  const ctx = {
    services: { windows, store, commands, auth: { oauthSignedIn: () => oauth } },
    settings: { get: () => ({}), set: vi.fn(), onChange: vi.fn() },
    setStatus: (s: Record<string, unknown>) => void (status = s),
    registerCommands: (list: { id: string; run: () => void | Promise<void> }[]) => list.forEach((c) => registered.set(c.id, c.run)),
    onAction: vi.fn(),
    log: vi.fn()
  } as unknown as PluginContext
  return {
    ctx,
    store,
    registered,
    wc,
    executed,
    status: () => status,
    setAnswer: (a: unknown) => void (answer = a),
    setOauth: (v: boolean) => void (oauth = v),
    window: { hide: () => (visible = false), minimize: () => (minimized = true), show: () => ((visible = true), (minimized = false)) }
  }
}

describe('Other Devices plugin', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    pageCalls.length = 0
    readyCallback = null
    ipcOn.mockClear()
    ipcOff.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  const lastRemote = (): string | undefined => [...pageCalls].reverse().find((c) => c.includes('setRemote'))
  const start = async () => {
    const t = setup()
    const dispose = (await otherDevicesPlugin.start(t.ctx)) as () => void
    readyCallback?.() // the page finished loading: first look in ~4 s
    return { ...t, dispose }
  }

  it('makes its first check a few seconds after the page is up, and shows an entry it did not see being played as "last played"', async () => {
    const t = await start()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(t.wc.executeJavaScript).toHaveBeenCalledTimes(1)
    expect(String(t.status()['state'])).toBe('Last played on another device: Baseline - X')
    expect(lastRemote()).toContain('"title":"Baseline"')
    expect(lastRemote()).toContain('"playing":false')
    t.dispose()
  })

  it('tells the page whether the app holds an OAuth session (so an OAuth-only sign-in is not treated as signed out)', async () => {
    const t = await start()
    t.setOauth(true)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(t.executed.find((c) => c.includes('FEmusic_history'))).toMatch(/\)\(true\)$/)
    t.dispose()
  })

  it('a newer entry appearing later is "probably playing", and is shown in the player-bar chip', async () => {
    const t = await start()
    await vi.advanceTimersByTimeAsync(20_000)
    t.setAnswer({ status: 200, loggedIn: true, body: JSON.stringify(history(['bbbbbbbbbbb', 'On my phone', 'Phone Artist'], ['aaaaaaaaaaa', 'Baseline', 'X'])) })
    await vi.advanceTimersByTimeAsync(35_000)
    expect(String(t.status()['state'])).toBe('Probably playing on another device: On my phone - Phone Artist')
    expect(lastRemote()).toContain('"playing":true')
    t.dispose()
  })

  it('does not look while this PC is playing, or while the window is minimized or hidden to the tray', async () => {
    const t = await start()
    await vi.advanceTimersByTimeAsync(20_000)
    const calls = () => t.wc.executeJavaScript.mock.calls.length
    const base = calls()
    t.store.update({ videoId: 'localvideo01', hasTrack: true, isPlaying: true })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(calls()).toBe(base) // playing here: nothing to look for
    t.store.update({ isPlaying: false })
    t.window.minimize()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(calls()).toBe(base) // minimized
    t.window.show()
    t.window.hide()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(calls()).toBe(base) // in the tray
    t.window.show()
    await vi.advanceTimersByTimeAsync(40_000)
    expect(calls()).toBeGreaterThan(base) // back on screen and idle: it looks again
    t.dispose()
  })

  it('never reports what this PC itself played', async () => {
    const t = await start()
    t.store.update({ videoId: 'aaaaaaaaaaa', hasTrack: true, isPlaying: true }) // we played the track at the top of the history
    t.store.update({ isPlaying: false })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(String(t.status()['state'])).toBe('Nothing new on other devices')
    expect(lastRemote()).toContain('setRemote(null)')
    t.dispose()
  })

  it('starting playback here clears the notice', async () => {
    const t = await start()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(t.registered.has('remote:continue')).toBe(true)
    t.store.update({ videoId: 'localvideo01', hasTrack: true, isPlaying: true })
    expect(lastRemote()).toContain('setRemote(null)')
    expect(t.registered.has('remote:continue')).toBe(false)
    t.dispose()
  })

  it('"Continue on this PC" starts that exact video through the page\'s own navigation', async () => {
    const t = await start()
    await vi.advanceTimersByTimeAsync(20_000)
    await t.registered.get('remote:continue')!()
    const nav = t.executed.find((c) => c.includes('watchEndpoint'))!
    expect(nav).toContain('"videoId":"aaaaaaaaaaa"')
    t.dispose()
  })

  it('dismiss hides the notice until something new appears', async () => {
    const t = await start()
    await vi.advanceTimersByTimeAsync(20_000)
    await t.registered.get('remote:dismiss')!()
    expect(lastRemote()).toContain('setRemote(null)')
    await vi.advanceTimersByTimeAsync(35_000)
    expect(String(t.status()['state'])).toBe('Nothing new on other devices')
    t.dispose()
  })

  it('says so when the account is signed out, and never claims anything', async () => {
    const t = setup()
    t.setAnswer({ status: 0, loggedIn: false, body: '' })
    await otherDevicesPlugin.start(t.ctx)
    readyCallback?.()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(String(t.status()['state'])).toMatch(/Sign in/)
    expect(lastRemote()).toContain('setRemote(null)')
  })

  it('surfaces failures in Settings instead of swallowing them', async () => {
    const t = setup()
    await otherDevicesPlugin.start(t.ctx)
    readyCallback?.()
    t.setAnswer({ status: 403, loggedIn: true, body: '' })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(String(t.status()['error'])).toMatch(/refused.*403/)
    t.setAnswer({ status: 500, loggedIn: true, body: '{}' })
    await vi.advanceTimersByTimeAsync(35_000)
    expect(String(t.status()['error'])).toMatch(/unexpected answer \(500\)/)
    t.setAnswer({ status: 200, loggedIn: true, body: 'not json at all' })
    await vi.advanceTimersByTimeAsync(35_000)
    expect(String(t.status()['error'])).toMatch(/Could not check/)
    t.setAnswer(new Error('page navigated away'))
    await vi.advanceTimersByTimeAsync(35_000)
    expect(String(t.status()['error'])).toContain('page navigated away')
    // and it recovers by itself
    t.setAnswer({ status: 200, loggedIn: true, body: JSON.stringify(history(['zzzzzzzzzzz', 'Back', 'Y'])) })
    await vi.advanceTimersByTimeAsync(35_000)
    expect(t.status()['error']).toBeUndefined()
  })

  it('text from the page only ever reaches the chip as data (JSON), never as code', async () => {
    const t = setup()
    t.setAnswer({ status: 200, loggedIn: true, body: JSON.stringify(history(['aaaaaaaaaaa', '"); alert(1); ("</script>', 'x'])) })
    await otherDevicesPlugin.start(t.ctx)
    readyCallback?.()
    await vi.advanceTimersByTimeAsync(20_000)
    const call = lastRemote()!
    // the payload is a single JSON literal inside setRemote(...), so the quote and the tag are escaped, not executable
    const literal = /setRemote\((.*)\);/.exec(call)![1]
    expect(JSON.parse(literal).title).toBe('"); alert(1); ("</script>')
  })

  it('stops cleanly: no timers left, the chip is cleared', async () => {
    const t = await start()
    t.dispose()
    expect(lastRemote()).toContain('setRemote(null)')
    expect(ipcOff).toHaveBeenCalled()
    const before = t.wc.executeJavaScript.mock.calls.length
    await vi.advanceTimersByTimeAsync(200_000)
    expect(t.wc.executeJavaScript.mock.calls.length).toBe(before)
  })
})
