import { beforeEach, describe, expect, it } from 'vitest'
import { PlayerStateStore } from '../src/main/providers/player-store'
import { ProviderRegistry } from '../src/main/providers/registry'
import { ProviderUnavailableError } from '../src/main/providers/types'
import type { MusicProviderAdapter } from '../src/main/providers/types'
import { YouTubeMusicProvider } from '../src/main/providers/youtube-music/adapter'
import { FakeBridge } from './helpers'

let bridge: FakeBridge
let store: PlayerStateStore
let provider: YouTubeMusicProvider

beforeEach(() => {
  bridge = new FakeBridge()
  store = new PlayerStateStore()
  provider = new YouTubeMusicProvider(bridge, store)
})

describe('MusicProviderAdapter contract (YouTube Music)', () => {
  it('implements the adapter surface', () => {
    const a: MusicProviderAdapter = provider
    for (const m of [
      'play', 'pause', 'togglePlay', 'next', 'previous', 'getVolume', 'setVolume', 'volumeUp', 'volumeDown',
      'mute', 'unmute', 'toggleMute', 'like', 'dislike', 'getNowPlaying', 'getState'
    ] as const) {
      expect(typeof a[m]).toBe('function')
    }
    expect(a.id).toBe('youtube-music')
  })

  it('play / pause / toggle drive the page and update the store', async () => {
    await provider.play()
    expect(store.getState().isPlaying).toBe(true)
    await provider.pause()
    expect(store.getState().isPlaying).toBe(false)
    await provider.togglePlay()
    expect(store.getState().isPlaying).toBe(true)
  })

  it('next / previous send the right commands', async () => {
    await provider.next()
    await provider.previous()
    expect(bridge.calls.map((c) => c.type)).toEqual(['next', 'previous'])
  })
})

describe('volume (0..100 everywhere)', () => {
  it('getVolume returns the page volume', async () => {
    expect(await provider.getVolume()).toBe(40)
  })

  it('setVolume clamps, rounds and returns the applied value', async () => {
    expect(await provider.setVolume(70.4)).toBe(70)
    expect(await provider.setVolume(500)).toBe(100)
    expect(await provider.setVolume(-3)).toBe(0)
    expect(store.getState().volume).toBe(0)
  })

  it('volumeUp / volumeDown are relative to the same scale as get/set', async () => {
    expect(await provider.volumeUp(5)).toBe(45)
    expect(await provider.volumeUp()).toBe(50)
    expect(await provider.volumeDown(20)).toBe(30)
    expect(await provider.getVolume()).toBe(30)
    await provider.setVolume(98)
    expect(await provider.volumeUp(5)).toBe(100)
    await provider.setVolume(2)
    expect(await provider.volumeDown(5)).toBe(0)
  })

  it('mute keeps the level; unmute restores it', async () => {
    await provider.setVolume(65)
    await provider.mute()
    expect(store.getState()).toMatchObject({ isMuted: true, volume: 65 })
    await provider.unmute()
    expect(store.getState()).toMatchObject({ isMuted: false, volume: 65 })
  })

  it('toggleMute flips the state and never loses the previous volume', async () => {
    await provider.setVolume(33)
    await provider.toggleMute()
    expect(store.getState().isMuted).toBe(true)
    await provider.toggleMute()
    expect(store.getState()).toMatchObject({ isMuted: false, volume: 33 })
  })

  it('setting a volume while muted unmutes (user wants to hear it)', async () => {
    await provider.mute()
    await provider.setVolume(20)
    expect(store.getState()).toMatchObject({ isMuted: false, volume: 20 })
  })
})

describe('like / dislike / now playing', () => {
  it('like toggles the like state', async () => {
    await provider.like()
    expect(store.getState().likeState).toBe('LIKE')
    await provider.like()
    expect(store.getState().likeState).toBe('INDIFFERENT')
    await provider.dislike()
    expect(store.getState().likeState).toBe('DISLIKE')
  })

  it('getNowPlaying maps the snapshot', async () => {
    const np = await provider.getNowPlaying()
    expect(np).toMatchObject({
      provider: 'youtube-music',
      title: 'Song',
      artist: 'Artist',
      album: 'Album',
      duration: 200,
      hasTrack: true
    })
    expect(np.artworkUrl).toContain('googleusercontent')
  })

  it('pushed snapshots update the store (no polling) and report changed keys', () => {
    const seen: string[][] = []
    store.onChange((c) => seen.push(c.changed))
    provider.handleSnapshot({ ...bridge.snap, volume: 77.6, isPlaying: true })
    expect(store.getState()).toMatchObject({ volume: 78, isPlaying: true, activeProvider: 'youtube-music' })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual(expect.arrayContaining(['volume', 'isPlaying', 'title']))
    provider.handleSnapshot({ ...bridge.snap, volume: 78, isPlaying: true })
    expect(seen).toHaveLength(1) // identical snapshot: no event
  })
})

describe('when the page is not ready', () => {
  it('commands reject with ProviderUnavailableError', async () => {
    bridge.ready = false
    await expect(provider.play()).rejects.toBeInstanceOf(ProviderUnavailableError)
    await expect(provider.setVolume(10)).rejects.toBeInstanceOf(ProviderUnavailableError)
  })

  it('getVolume / getNowPlaying fall back to the last known state', async () => {
    provider.handleSnapshot({ ...bridge.snap, volume: 61 })
    bridge.ready = false
    expect(await provider.getVolume()).toBe(61)
    expect((await provider.getNowPlaying()).title).toBe('Song')
  })
})

describe('ProviderRegistry', () => {
  it('routes consumers to the active provider (SoundCloud-ready)', () => {
    const registry = new ProviderRegistry()
    expect(() => registry.active()).toThrow(ProviderUnavailableError)
    registry.register(provider)
    expect(registry.active()).toBe(provider)
    expect(registry.activeProviderId).toBe('youtube-music')
    expect(() => registry.setActive('soundcloud')).toThrow()
  })
})
