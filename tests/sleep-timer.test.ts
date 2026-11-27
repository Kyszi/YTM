import { beforeEach, describe, expect, it } from 'vitest'
import { END_OF_TRACK_PAUSE_AT, FADE_SECONDS, SleepTimer, parseMinutes } from '../src/plugins/sleep-timer/timer'
import type { SleepStatus, TimerPlayerState } from '../src/plugins/sleep-timer/timer'

let clock = 0
let state: TimerPlayerState
let volumes: number[]
let pauses: number
let timer: SleepTimer

/** Advance the fake clock and tick like the plugin's 250 ms interval would. */
function advance(ms: number): void {
  const step = 250
  for (let t = 0; t < ms; t += step) {
    clock += Math.min(step, ms - t)
    state.currentTime += Math.min(step, ms - t) / 1000
    timer.tick()
  }
}

beforeEach(() => {
  clock = 1_000_000
  state = { videoId: 'song-1', duration: 200, currentTime: 0, volume: 80 }
  volumes = []
  pauses = 0
  timer = new SleepTimer({
    now: () => clock,
    getState: () => ({ ...state }),
    setVolume: (v) => {
      volumes.push(v)
      state.volume = v // the real player applies it immediately
    },
    pause: () => {
      pauses++
    }
  })
})

describe('parseMinutes', () => {
  it('accepts sane values only', () => {
    expect(parseMinutes(15)).toBe(15)
    expect(parseMinutes('30')).toBe(30)
    for (const bad of [0, -5, NaN, Infinity, 24 * 60 + 1, 'abc', null, undefined]) expect(parseMinutes(bad)).toBeNull()
  })
})

describe('minutes mode', () => {
  it('does nothing audible until the last 10 seconds', () => {
    expect(timer.start({ kind: 'minutes', minutes: 1 })).toBe(true)
    advance(49_000)
    expect(volumes).toEqual([])
    expect(pauses).toBe(0)
    expect(timer.status()).toMatchObject({ active: true, fading: false })
  })

  it('fades linearly to silence over the last 10 s, then pauses and restores the volume', () => {
    timer.start({ kind: 'minutes', minutes: 1 })
    advance(50_000 + 250) // remaining 9.75 s: fade just began
    expect(timer.status().fading).toBe(true)
    expect(volumes.at(0)).toBeGreaterThan(75)
    advance(4_750) // remaining 5 s
    expect(state.volume).toBe(40) // 80 * 5/10
    expect(pauses).toBe(0)
    advance(5_000) // remaining 0
    expect(pauses).toBe(1)
    expect(volumes.at(-1)).toBe(80) // restored so the next play isn't silent
    expect(state.volume).toBe(80)
    expect(timer.status()).toMatchObject({ active: false, mode: null })
    // volumes only ever decreased during the fade (monotonic), then jumped back
    const fade = volumes.slice(0, -1)
    expect(fade).toEqual([...fade].sort((a, b) => b - a))
    expect(Math.min(...fade)).toBe(0)
  })

  it('captures the volume at fade start (respects changes made while it counted down)', () => {
    timer.start({ kind: 'minutes', minutes: 1 })
    advance(30_000)
    state.volume = 50 // user turned it down
    advance(25_000) // 5 s left
    expect(state.volume).toBe(25)
    advance(6_000)
    expect(volumes.at(-1)).toBe(50)
  })

  it('does not spam setVolume with identical values', () => {
    timer.start({ kind: 'minutes', minutes: 1 })
    advance(60_000)
    expect(new Set(volumes.slice(0, -1)).size).toBe(volumes.slice(0, -1).length)
  })

  it('cancel mid-fade restores the volume and never pauses', () => {
    timer.start({ kind: 'minutes', minutes: 1 })
    advance(56_000) // ~4 s left, volume ~32
    expect(state.volume).toBeLessThan(40)
    timer.cancel()
    expect(state.volume).toBe(80)
    advance(10_000)
    expect(pauses).toBe(0)
    expect(timer.status().active).toBe(false)
  })

  it('cancel before the fade leaves the volume alone', () => {
    timer.start({ kind: 'minutes', minutes: 30 })
    advance(5_000)
    timer.cancel()
    expect(volumes).toEqual([])
  })

  it('rejects invalid durations without starting', () => {
    expect(timer.start({ kind: 'minutes', minutes: 0 })).toBe(false)
    expect(timer.start({ kind: 'minutes', minutes: Number.NaN })).toBe(false)
    expect(timer.status().active).toBe(false)
  })

  it('restarting resets the countdown', () => {
    timer.start({ kind: 'minutes', minutes: 1 })
    advance(55_000)
    timer.start({ kind: 'minutes', minutes: 1 })
    expect(state.volume).toBe(80) // faded volume was restored before restarting
    advance(30_000)
    expect(pauses).toBe(0)
  })
})

describe('end-of-track mode', () => {
  beforeEach(() => {
    state.currentTime = 150
  })

  it('waits, fades over the last 10 s of the song and pauses just before it ends', () => {
    timer.start({ kind: 'end-of-track' })
    advance(30_000) // 180 / 200
    expect(volumes).toEqual([])
    advance(10_000) // 190: fade begins
    advance(5_000) // 195: halfway
    expect(state.volume).toBe(40)
    advance(4_650) // 199.65: remaining 0.35 s
    expect(pauses).toBe(1)
    expect(state.currentTime).toBeLessThan(200 - END_OF_TRACK_PAUSE_AT + 0.01)
    expect(state.volume).toBe(80)
    expect(timer.status().active).toBe(false)
  })

  it('pauses immediately if the song changes (skip / autoplay)', () => {
    timer.start({ kind: 'end-of-track' })
    advance(2_000)
    state.videoId = 'song-2'
    state.currentTime = 0
    advance(250)
    expect(pauses).toBe(1)
    expect(timer.status().active).toBe(false)
  })

  it('restores the volume if the song changes mid-fade', () => {
    timer.start({ kind: 'end-of-track' })
    advance(45_000) // 195: fading
    expect(state.volume).toBeLessThan(80)
    state.videoId = 'song-2'
    advance(250)
    expect(pauses).toBe(1)
    expect(state.volume).toBe(80)
  })

  it('waits while the duration is unknown instead of pausing', () => {
    state.duration = 0
    timer.start({ kind: 'end-of-track' })
    advance(30_000)
    expect(pauses).toBe(0)
    expect(timer.status()).toMatchObject({ active: true, remainingSeconds: null })
    state.duration = 200
    state.currentTime = 150
    advance(250)
    expect(timer.status().remainingSeconds).toBeGreaterThan(40)
  })
})

describe('status events', () => {
  it('fires roughly once per second while counting, not on every tick', () => {
    const seen: SleepStatus[] = []
    timer.onChange((s) => seen.push(s))
    timer.start({ kind: 'minutes', minutes: 1 })
    advance(10_000)
    expect(seen.length).toBeGreaterThanOrEqual(10)
    expect(seen.length).toBeLessThanOrEqual(13)
    expect(seen.every((s) => s.active)).toBe(true)
    timer.cancel()
    expect(seen.at(-1)?.active).toBe(false)
  })

  it('uses a 10 second fade by default', () => {
    expect(FADE_SECONDS).toBe(10)
  })
})
