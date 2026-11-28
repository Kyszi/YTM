// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { audioGraphBridge } from '../src/plugins/audio-graph/inject'
import { playerBarBridge } from '../src/plugins/enhancements/inject'
import { describeAudioFormat } from '../src/shared/themes'

const PLAYER_BAR = `
  <ytmusic-player-bar>
    <div class="left-controls"><span class="time-info">0:00 / 3:00</span></div>
    <div class="right-controls"><div class="right-controls-buttons"><div class="repeat"></div></div></div>
  </ytmusic-player-bar>`

/** Runs the bridge exactly as production does: serialized with toString() and evaluated in the page. */
function inject(): void {
  new Function(`(${playerBarBridge.toString()})(${describeAudioFormat.toString()});`)()
}

describe('player-bar cluster mounts however slowly the page arrives', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
    delete (window as unknown as Record<string, unknown>)['__ytmdBar']
  })
  afterEach(() => {
    ;(window as unknown as { __ytmdBar?: { destroy(): void } }).__ytmdBar?.destroy()
    vi.useRealTimers()
  })

  const cluster = (): Element | null => document.querySelector('.ytmd-bar-actions')

  it('mounts the moment the player bar appears (MutationObserver), not on the next timer tick', async () => {
    inject()
    expect(cluster()).toBeNull() // the page has not built its player bar yet
    document.body.insertAdjacentHTML('beforeend', PLAYER_BAR)
    await vi.advanceTimersByTimeAsync(100) // the observer's 60 ms debounce, far below the 1 s heartbeat
    expect(cluster()).not.toBeNull()
    expect(document.querySelector('.ytmd-quality')).not.toBeNull()
  })

  it('still mounts after a very slow load (the player bar arrives tens of seconds later)', async () => {
    inject()
    await vi.advanceTimersByTimeAsync(45_000) // retry loop has backed off to its cap by now
    expect(cluster()).toBeNull()
    document.body.insertAdjacentHTML('beforeend', PLAYER_BAR)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(cluster()).not.toBeNull()
  })

  it('re-mounts when YouTube Music replaces the whole player bar (single-page navigation)', async () => {
    document.body.innerHTML = PLAYER_BAR
    inject()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(cluster()).not.toBeNull()
    document.body.innerHTML = '' // the page swaps the bar out ...
    await vi.advanceTimersByTimeAsync(100)
    document.body.innerHTML = PLAYER_BAR // ... and builds a fresh one
    document.dispatchEvent(new Event('yt-navigate-finish'))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(document.querySelectorAll('.ytmd-bar-actions')).toHaveLength(1) // exactly one, not zero and not duplicated
  })

  it('re-checks when the tab becomes visible again', async () => {
    document.body.innerHTML = PLAYER_BAR
    inject()
    await vi.advanceTimersByTimeAsync(500)
    cluster()?.remove()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(500)
    expect(cluster()).not.toBeNull()
  })

  it('is safe to inject twice and cleans up completely on destroy', async () => {
    document.body.innerHTML = PLAYER_BAR
    inject()
    inject()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(document.querySelectorAll('.ytmd-bar-actions')).toHaveLength(1)
    ;(window as unknown as { __ytmdBar: { destroy(): void } }).__ytmdBar.destroy()
    expect(cluster()).toBeNull()
    document.body.insertAdjacentHTML('beforeend', '<div class="x"></div>')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(cluster()).toBeNull() // observer and timers are gone: nothing mounts after destroy
  })
})

describe('player-bar dead space is inert', () => {
  const BAR = `
    <div id="page"></div>
    <ytmusic-player-bar>
      <div class="left-controls"><span class="time-info">0:00 / 3:00</span><button class="next-button">next</button></div>
      <div class="middle-controls"><div class="thumbnail-image-wrapper"><img></div><div class="content-info-wrapper"><span class="title">Song</span></div></div>
      <div id="progress-bar"><div class="knob"></div></div>
      <div class="right-controls"><div class="right-controls-buttons"></div><div id="volume-slider"><div class="knob"></div></div></div>
    </ytmusic-player-bar>`
  let reached: string[]
  const spy = (e: Event): void => void reached.push(e.type)

  beforeEach(() => {
    vi.useFakeTimers()
    delete (window as unknown as Record<string, unknown>)['__ytmdBar']
    document.body.innerHTML = BAR
    reached = []
    // stands in for YouTube Music's own handlers on the bar and for the scrolling page behind it
    document.querySelector('ytmusic-player-bar')!.addEventListener('click', spy)
    inject()
  })
  afterEach(() => {
    ;(window as unknown as { __ytmdBar?: { destroy(): void } }).__ytmdBar?.destroy()
    vi.useRealTimers()
  })

  const click = (selector: string): boolean => document.querySelector(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }))
  const wheel = (selector: string): boolean => document.querySelector(selector)!.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, composed: true, deltaY: 120 }))

  it('swallows clicks on blank space before the page can open or toggle anything', () => {
    click('.left-controls')
    click('.time-info')
    click('.middle-controls')
    click('ytmusic-player-bar')
    expect(reached).toEqual([])
  })

  it('leaves buttons, the title, artwork, the scrubber and volume working', () => {
    click('.next-button')
    click('.title')
    click('.thumbnail-image-wrapper img')
    click('#progress-bar .knob')
    click('#volume-slider .knob')
    expect(reached).toEqual(['click', 'click', 'click', 'click', 'click'])
  })

  it('does not touch clicks outside the bar', () => {
    document.getElementById('page')!.addEventListener('click', spy)
    click('#page')
    expect(reached).toEqual(['click'])
  })

  it('cancels wheel scrolling over blank space, but not over the volume slider or the page', () => {
    expect(wheel('.middle-controls')).toBe(false) // preventDefault was called: nothing scrolls behind the bar
    expect(wheel('#volume-slider .knob')).toBe(true)
    expect(wheel('#page')).toBe(true)
  })

  it('is removed again on destroy', () => {
    ;(window as unknown as { __ytmdBar: { destroy(): void } }).__ytmdBar.destroy()
    click('.left-controls')
    expect(reached).toEqual(['click'])
  })
})

describe('audio output: remembered device, graceful fallback', () => {
  type Dev = { kind: string; deviceId: string; label: string }
  let devices: Dev[]
  let sunk: string[]
  let events: string[]
  const listeners: Record<string, () => void> = {}
  const onAction = ((e: CustomEvent) => events.push(String(e.detail))) as unknown as EventListener

  const flush = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(10)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    devices = [
      { kind: 'audiooutput', deviceId: 'default', label: 'Default' },
      { kind: 'audiooutput', deviceId: 'dac1', label: 'USB DAC' },
      { kind: 'audiooutput', deviceId: 'spk', label: 'Speakers' }
    ]
    sunk = []
    events = []
    delete (window as unknown as Record<string, unknown>)['__ytmdAudio']
    document.body.innerHTML = '<video></video>'
    const video = document.querySelector('video') as unknown as { sinkId: string; setSinkId(id: string): Promise<void> }
    video.sinkId = ''
    video.setSinkId = async (id: string) => {
      video.sinkId = id
      sunk.push(id)
    }
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: async () => devices,
        addEventListener: (name: string, fn: () => void) => void (listeners[name] = fn)
      }
    })
    window.addEventListener('__ytmd:action', onAction)
    new Function(`(${audioGraphBridge.toString()})();`)()
  })
  afterEach(() => {
    window.removeEventListener('__ytmd:action', onAction)
    vi.useRealTimers()
  })

  const audio = () => (window as unknown as { __ytmdAudio: { setSink(id: string, label: string): void } }).__ytmdAudio

  it('routes to the remembered device', async () => {
    audio().setSink('dac1', 'USB DAC')
    await flush()
    expect(sunk).toEqual(['dac1'])
    expect(events).toEqual([])
  })

  it('finds the device by label when the id changed (e.g. after a profile reset)', async () => {
    audio().setSink('old-id-that-no-longer-exists', 'USB DAC')
    await flush()
    expect(sunk).toEqual(['dac1'])
    expect(events).toEqual([])
  })

  it('falls back to the system default and reports it exactly once when the device is unplugged', async () => {
    audio().setSink('dac1', 'USB DAC')
    await flush()
    devices = devices.filter((d) => d.deviceId !== 'dac1') // unplugged
    listeners['devicechange']?.()
    await flush()
    expect(sunk).toEqual(['dac1', 'default'])
    expect(events).toEqual(['sink-fallback'])
    await vi.advanceTimersByTimeAsync(20_000) // the 5 s re-checks must not spam notifications
    expect(events).toEqual(['sink-fallback'])
  })

  it('switches back when the device returns, and notifies again if it leaves again', async () => {
    audio().setSink('dac1', 'USB DAC')
    await flush()
    const dac = devices.find((d) => d.deviceId === 'dac1')!
    devices = devices.filter((d) => d !== dac)
    listeners['devicechange']?.()
    await flush()
    devices = [...devices, dac] // plugged back in
    listeners['devicechange']?.()
    await flush()
    expect(sunk).toEqual(['dac1', 'default', 'dac1'])
    devices = devices.filter((d) => d !== dac)
    listeners['devicechange']?.()
    await flush()
    expect(events).toEqual(['sink-fallback', 'sink-fallback'])
  })

  it('does nothing when no device was ever chosen, and never reports a fallback while the list is empty', async () => {
    audio().setSink('', '')
    await flush()
    expect(sunk).toEqual([])
    audio().setSink('dac1', 'USB DAC')
    devices = []
    await flush()
    expect(events).toEqual([])
  })
})
