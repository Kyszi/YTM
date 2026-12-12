// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { audioGraphBridge } from '../src/plugins/audio-graph/inject'
import { playerBarBridge } from '../src/plugins/enhancements/inject'
import { bridgeSource } from '../src/plugins/lyrics/better-lyrics/source'
import { describeAudioFormat } from '../src/shared/themes'

/**
 * Idle-cost contract. An earlier build burned ~50 % of a CPU core and ~1 GB of memory doing nothing, because one
 * injected script ran a requestAnimationFrame loop 60 times a second forever. These tests pin the rules so that
 * cannot come back: idle means no frame loop, no per-mutation work, and only the timers a feature actually needs.
 */

const w = window as unknown as Record<string, any>
let rafCalls = 0
const realRaf = window.requestAnimationFrame
const realCancel = window.cancelAnimationFrame

class FakeResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.useFakeTimers()
  rafCalls = 0
  ;(window as unknown as Record<string, unknown>)['ResizeObserver'] = FakeResizeObserver
  ;(globalThis as unknown as Record<string, unknown>)['ResizeObserver'] = FakeResizeObserver
  // jsdom reports every document as hidden; these tests are about a visible tab (the hidden case sets it explicitly)
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  // rAF is counted, and fires on a 16 ms fake frame clock
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    rafCalls++
    return window.setTimeout(() => cb(performance.now()), 16) as unknown as number
  }) as typeof window.requestAnimationFrame
  window.cancelAnimationFrame = ((id: number) => window.clearTimeout(id)) as typeof window.cancelAnimationFrame
  document.body.innerHTML = ''
})
afterEach(() => {
  window.requestAnimationFrame = realRaf
  window.cancelAnimationFrame = realCancel
  for (const k of ['__ytmdBL', '__ytmdAudio', '__ytmdBar']) {
    try {
      w[k]?.destroy?.()
    } catch {
      /* already gone */
    }
    delete w[k]
  }
  vi.useRealTimers()
})

describe('lyrics view: the frame loop is demand driven', () => {
  const inject = (): void => void new Function(bridgeSource())()

  it('runs no frame loop while no lyrics are on screen (the old build ran 60 frames a second, forever)', async () => {
    inject()
    const after1s = rafCalls
    await vi.advanceTimersByTimeAsync(10_000)
    // a handful of one-off frames at most; the old behaviour would add ~600 here
    expect(rafCalls - after1s).toBeLessThanOrEqual(2)
  })

  it('does not even schedule a frame in a hidden tab', async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    inject()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(rafCalls).toBe(0)
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  })

  it('keeps its own housekeeping to one slow timer, and leaves nothing behind when destroyed', async () => {
    inject()
    expect(vi.getTimerCount()).toBeLessThanOrEqual(3) // the 1 s tick (+ at most a pending one-off frame)
    w['__ytmdBL'].destroy()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('wakes the loop for the video events that matter and does not leak those listeners after destroy', async () => {
    document.body.innerHTML = '<video></video>'
    const video = document.querySelector('video') as HTMLVideoElement
    const add = vi.spyOn(video, 'addEventListener')
    const remove = vi.spyOn(video, 'removeEventListener')
    inject()
    await vi.advanceTimersByTimeAsync(1_500) // the 1 s tick finds the video and hooks it
    expect(add.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['play', 'seeked']))
    w['__ytmdBL'].destroy()
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual(add.mock.calls.map((c) => c[0]).sort())
  })
})

describe('audio graph: timers exist only while their feature is on', () => {
  // The graph listens on the document (media events do not bubble); the document outlives each test, so remove them.
  const docListeners: [string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined][] = []
  const realAdd = document.addEventListener.bind(document)
  beforeEach(() => {
    delete w['__ytmdAudio'] // a fresh graph bridge per test
    document.addEventListener = ((t: string, l: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) => {
      docListeners.push([t, l, o])
      realAdd(t, l, o)
    }) as typeof document.addEventListener
  })
  afterEach(() => {
    for (const [t, l, o] of docListeners.splice(0)) document.removeEventListener(t, l, o)
    document.addEventListener = realAdd
    delete w['__ytmdAudio']
  })

  const inject = (): void => void new Function(`(${audioGraphBridge.toString()})();`)()
  const audio = () => w['__ytmdAudio']
  /** A <video> whose paused state the test controls (jsdom's is read-only). */
  const videoElement = (paused: boolean): HTMLVideoElement => {
    document.body.innerHTML = '<video></video>'
    const v = document.querySelector('video') as HTMLVideoElement
    Object.defineProperty(v, 'paused', { configurable: true, get: () => paused })
    return v
  }

  it('has no timer at all when nothing is switched on', () => {
    inject()
    expect(vi.getTimerCount()).toBe(0) // it used to start four permanent intervals for every user
  })

  it('each feature starts exactly its own timer while audio plays, and removes it again', () => {
    videoElement(false)
    inject()
    audio().setDynamics({ fadeSeconds: 3 })
    expect(vi.getTimerCount()).toBe(1) // just the fade: the old 2 s "is the graph still there?" poll is gone (events replace it)
    audio().setDynamics({ fadeSeconds: 0 })
    expect(vi.getTimerCount()).toBe(0)

    audio().setPlayback({ rate: 1, keepPitch: true, active: true }) // rate 1: jsdom schedules its own timer for a rate change
    expect(vi.getTimerCount()).toBe(1)
    audio().setPlayback({ active: false })
    vi.advanceTimersByTime(10) // lets jsdom's own one-shot media-event timer (from resetting the rate) fire
    expect(vi.getTimerCount()).toBe(0)

    audio().setEq({ enabled: true, gains: [], bassBoost: 0, boost: 100 })
    expect(vi.getTimerCount()).toBe(0) // an equalizer has no timer of its own any more
  })

  it('a paused player has no audio timers, and a flat equalizer builds no audio graph', () => {
    const v = videoElement(true)
    inject()
    audio().setDynamics({ fadeSeconds: 3 })
    audio().setPlayback({ rate: 1, keepPitch: true, active: true }) // rate 1: jsdom schedules its own timer for a rate change
    expect(vi.getTimerCount()).toBe(0)
    expect(audio().status().hooked).toBe(false)
    // pressing play arms them; pausing removes them again
    Object.defineProperty(v, 'paused', { configurable: true, get: () => false })
    v.dispatchEvent(new Event('play'))
    expect(vi.getTimerCount()).toBe(2)
    Object.defineProperty(v, 'paused', { configurable: true, get: () => true })
    v.dispatchEvent(new Event('pause'))
    expect(vi.getTimerCount()).toBe(0)
    audio().setDynamics({ fadeSeconds: 0 })
    audio().setPlayback({ active: false })
    // flat EQ (all gains 0, no bass, 100 % preamp) changes nothing, so it never justifies a graph
    audio().setEq({ enabled: true, gains: [0, 0, 0], bassBoost: 0, boost: 100 })
    expect(audio().status().hooked).toBe(false)
  })

  it('only watches for device changes while an output device was chosen', () => {
    const add = vi.fn()
    const remove = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: async () => [], addEventListener: add, removeEventListener: remove } })
    inject()
    expect(add).not.toHaveBeenCalled() // a devicechange listener alone starts a whole extra Chromium process
    audio().setSink('dac1', 'USB DAC')
    expect(add).toHaveBeenCalledTimes(1)
    audio().setSink('', '')
    expect(remove).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('player-bar enhancements: no work once mounted', () => {
  const PLAYER_BAR = '<ytmusic-player-bar><div class="left-controls"></div><div class="right-controls"><div class="right-controls-buttons"></div></div></ytmusic-player-bar>'
  it('stops observing the document after the cluster is mounted, and observes again only when it goes missing', async () => {
    const observe = vi.spyOn(MutationObserver.prototype, 'observe')
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
    document.body.innerHTML = PLAYER_BAR
    new Function(`(${playerBarBridge.toString()})(${describeAudioFormat.toString()});`)()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(document.querySelector('.ytmd-bar-actions')).not.toBeNull()
    expect(observe.mock.calls.length).toBeGreaterThanOrEqual(1)
    expect(disconnect.mock.calls.length).toBeGreaterThanOrEqual(1) // mounted: no longer woken by every DOM change
    const observed = observe.mock.calls.length
    // YouTube Music mutates constantly; none of it may cause work now
    for (let i = 0; i < 50; i++) document.body.appendChild(document.createElement('div'))
    await vi.advanceTimersByTimeAsync(500)
    expect(observe.mock.calls.length).toBe(observed)
    // the player bar is replaced: the heartbeat notices and the cluster comes back
    document.body.innerHTML = ''
    document.body.innerHTML = PLAYER_BAR
    await vi.advanceTimersByTimeAsync(6_000)
    expect(document.querySelectorAll('.ytmd-bar-actions')).toHaveLength(1)
    observe.mockRestore()
    disconnect.mockRestore()
  })

  it('its heartbeat is slow (5 s), not 1 s', async () => {
    document.body.innerHTML = PLAYER_BAR
    new Function(`(${playerBarBridge.toString()})(${describeAudioFormat.toString()});`)()
    const spy = vi.spyOn(document, 'querySelector')
    spy.mockClear()
    await vi.advanceTimersByTimeAsync(4_900)
    const quiet = spy.mock.calls.length
    await vi.advanceTimersByTimeAsync(300) // crosses the 5 s mark
    expect(spy.mock.calls.length).toBeGreaterThan(quiet)
    expect(quiet).toBeLessThan(5) // nothing polling once a second in between
    spy.mockRestore()
  })
})

describe('main process: throttling and updates follow what is happening', () => {
  const src = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8')

  it('background throttling is no longer disabled for good; it follows playback', () => {
    const index = src('src/main/index.ts')
    expect(index).not.toMatch(/appendSwitch\(\s*'disable-renderer-backgrounding'/)
    expect(index).not.toMatch(/appendSwitch\(\s*'disable-background-timer-throttling'/)
    expect(index).toMatch(/setPlaybackActive\(state\.isPlaying\)/)
    const wm = src('src/main/windows/window-manager.ts')
    expect(wm).toMatch(/setBackgroundThrottling\(!playing\)/)
    expect(wm).not.toMatch(/backgroundThrottling:\s*false/)
  })

  it('position-only updates go to the windows that draw them, not to everyone', () => {
    const ipc = src('src/main/ipc.ts')
    expect(ipc).toMatch(/changed\.every\(\(k\) => PROGRESS_KEYS\.has\(k\)\)\) windows\.broadcastProgress/)
    const wm = src('src/main/windows/window-manager.ts')
    const progress = /broadcastProgress[\s\S]*?\n  \}/.exec(wm)![0]
    expect(progress).toMatch(/lyricsView/)
    expect(progress).toMatch(/miniWindow/)
    expect(progress).not.toMatch(/settingsView|popoverView|mainWindow/)
  })

  it('the lazily created windows are released after being closed', () => {
    const wm = src('src/main/windows/window-manager.ts')
    for (const name of ['settings', 'palette', 'popover', 'lyrics']) expect(wm).toContain(`this.releaseLater('${name}')`)
    expect(wm).toMatch(/webContents\.close\(\)/)
    expect(wm).toMatch(/this\.keepAlive\('settings'\)/) // reopening cancels the release
  })

  it('the player bridge pushes position at most about twice a second at normal speed', () => {
    expect(src('src/preload/inject/ytm-player-bridge.ts')).toMatch(/v\.playbackRate === 1 \? 480 : 230/)
  })

  it('the renderer loads one bundle per window type, not everything everywhere', () => {
    const app = src('src/renderer/App.tsx')
    for (const c of ['SettingsModal', 'MiniPlayer', 'LyricsView', 'CommandPalette', 'Popover']) expect(app).toMatch(new RegExp(`const ${c} = lazy\\(`))
  })

  it('the shipped app has no heavy HTTP framework', () => {
    const pkg = JSON.parse(src('package.json')) as { dependencies: Record<string, string> }
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['electron-updater', 'ws'])
  })

  it('packaging keeps one locale and strips non-runtime files', () => {
    const yml = src('electron-builder.yml')
    expect(yml).toMatch(/electronLanguages:\s*\n\s*- en-US/)
    expect(yml).toMatch(/'!\*\*\/\*\.map'/)
    expect(yml).toMatch(/afterPack: scripts\/after-pack\.cjs/)
    expect(src('scripts/after-pack.cjs')).toMatch(/const OPTIONAL = \['dxcompiler\.dll'\]/) // exactly one optional runtime file
  })
})
