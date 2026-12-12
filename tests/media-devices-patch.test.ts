// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mediaDevicesPatch } from '../src/preload/inject/media-devices-patch'
import { mediaLabelsAllowed, allowMediaLabelsFor, setMediaLabelsSticky } from '../src/main/security/media-permission'

const w = window as unknown as Record<string, any>

describe('page media-device guard', () => {
  let enumerate: ReturnType<typeof vi.fn>
  let listen: ReturnType<typeof vi.fn>
  beforeEach(() => {
    enumerate = vi.fn(async () => [{ kind: 'audiooutput', deviceId: 'a', label: 'Speakers' }])
    listen = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: enumerate, addEventListener: listen } })
    delete w['__ytmdEnumerateDevices']
    delete w['__ytmdDeviceListen']
  })
  afterEach(() => vi.restoreAllMocks())

  it("answers the page's own enumerateDevices with an empty list, without touching the real one", async () => {
    mediaDevicesPatch()
    expect(await navigator.mediaDevices.enumerateDevices()).toEqual([])
    expect(enumerate).not.toHaveBeenCalled()
  })

  it('ignores the page\'s devicechange listeners but lets other events through', () => {
    mediaDevicesPatch()
    const cb = (): void => undefined
    navigator.mediaDevices.addEventListener('devicechange', cb)
    expect(listen).not.toHaveBeenCalled()
    navigator.mediaDevices.addEventListener('somethingelse', cb)
    expect(listen).toHaveBeenCalledTimes(1)
  })

  it('keeps the real functions reachable for this app\'s own features', async () => {
    mediaDevicesPatch()
    expect(await w['__ytmdEnumerateDevices']()).toEqual([{ kind: 'audiooutput', deviceId: 'a', label: 'Speakers' }])
    w['__ytmdDeviceListen']('devicechange', () => undefined)
    expect(listen).toHaveBeenCalledTimes(1)
    expect(Object.keys(w)).not.toContain('__ytmdEnumerateDevices') // non-enumerable
  })
})

describe('media label permission', () => {
  it('is closed by default, opens for a window of time, and stays open while an output device is chosen', () => {
    vi.useFakeTimers()
    setMediaLabelsSticky(false)
    expect(mediaLabelsAllowed()).toBe(false)
    allowMediaLabelsFor(10_000)
    expect(mediaLabelsAllowed()).toBe(true)
    vi.advanceTimersByTime(10_001)
    expect(mediaLabelsAllowed()).toBe(false)
    setMediaLabelsSticky(true)
    expect(mediaLabelsAllowed()).toBe(true)
    setMediaLabelsSticky(false)
    vi.useRealTimers()
  })
})
