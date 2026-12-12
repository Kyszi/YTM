import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Track changes in the lyrics plugin: the previous song's lyrics must disappear the moment the track changes, and an
 * answer that arrives late for an older song must never be shown over the one that is playing now.
 */

const h = vi.hoisted(() => {
  type Lookup = { title: string; resolve: (v: unknown) => void; reject: (e: Error) => void }
  return { pageCalls: [] as string[], lookups: [] as Lookup[] }
})

vi.mock('electron', () => ({ app: { getVersion: () => 'test' }, net: { fetch: vi.fn() }, ipcMain: { on: vi.fn(), removeListener: vi.fn() } }))
vi.mock('../src/main/page-injector', () => ({
  execInPage: (_wc: unknown, code: string) => void h.pageCalls.push(code),
  iife: () => '',
  whenYtmReady: () => () => undefined,
  whenYtmSettled: () => () => undefined
}))
vi.mock('../src/plugins/lyrics/lrclib', () => ({
  fetchLrclib: (q: { title: string }) => new Promise((resolve, reject) => h.lookups.push({ title: q.title, resolve, reject }))
}))

import { IDLE_LYRICS, getLyrics, setLyrics } from '../src/main/lyrics-state'
import { PlayerStateStore } from '../src/main/providers/player-store'
import { lyricsPlugin } from '../src/plugins/lyrics'
import type { PluginContext } from '../src/plugins/types'
import type { LyricLine, LyricsPayload } from '../src/shared/types'

const lines = (...texts: string[]): LyricLine[] => texts.map((text, i) => ({ time: 1 + i * 4, text }))
const synced = (...texts: string[]) => ({ synced: lines(...texts), plain: [], instrumental: false })
const TRACK = (n: string) => ({ hasTrack: true, isAd: false, videoId: `video-${n}-0000`, title: `Song ${n}`, artist: `Artist ${n}`, album: `Album ${n}`, duration: 200 })

let dir = ''
const broadcasts: LyricsPayload[] = []

function setup() {
  const store = new PlayerStateStore()
  const wc = {
    isDestroyed: () => false,
    insertCSS: async () => 'css-key',
    removeInsertedCSS: async () => undefined,
    executeJavaScript: async () => null
  }
  const windows = {
    ytmContents: () => wc,
    broadcast: (_channel: string, payload: LyricsPayload) => void broadcasts.push(payload),
    setLyricsMode: vi.fn(),
    openLyrics: vi.fn(),
    toggleLyrics: vi.fn(),
    closeLyrics: vi.fn(),
    lyricsEnabled: false
  }
  const settings = { ...lyricsPlugin.defaults, fallbackYtm: false }
  const ctx = {
    services: { windows, store, userDataPath: dir, settings: { getPlugin: () => ({}) } },
    settings: { get: () => settings, set: vi.fn(), onChange: vi.fn() },
    setStatus: vi.fn(),
    registerCommands: vi.fn(),
    onAction: vi.fn(),
    log: vi.fn()
  } as unknown as PluginContext
  return { ctx, store }
}

/** The lyrics last pushed into the YouTube page (what the in-page Better view shows). */
const lastPage = (): { status: string; key: string; lines: LyricLine[] } | null => {
  const call = [...h.pageCalls].reverse().find((c) => c.includes('__ytmdBL.setLyrics('))
  return call ? JSON.parse(/setLyrics\((.*)\);$/.exec(call)![1]) : null
}
const settle = (ms = 650) => vi.advanceTimersByTimeAsync(ms)
const textsOf = (p: { lines: LyricLine[] }) => p.lines.map((l) => l.text)

async function start() {
  const t = setup()
  const dispose = (await lyricsPlugin.start(t.ctx)) as () => Promise<void>
  return { ...t, dispose }
}

describe('lyrics: track changes', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    dir = mkdtempSync(join(tmpdir(), 'ytmd-lyrics-'))
    h.pageCalls.length = 0
    h.lookups.length = 0
    broadcasts.length = 0
    setLyrics(IDLE_LYRICS, { broadcast: () => undefined } as never)
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  /** Plays track `n` and lets its lyrics arrive, so there is something on screen to go stale. */
  async function playWithLyrics(t: Awaited<ReturnType<typeof start>>, n: string, ...texts: string[]) {
    t.store.update(TRACK(n))
    await settle()
    const lookup = h.lookups.find((l) => l.title === `Song ${n}` && !('done' in l))!
    lookup.resolve(synced(...texts))
    await settle(50)
    return lookup
  }

  it('shows the lyrics of the song that is playing', async () => {
    const t = await start()
    await playWithLyrics(t, 'A', 'a1', 'a2')
    expect(getLyrics().status).toBe('synced')
    expect(textsOf(getLyrics())).toEqual(['a1', 'a2'])
    expect(textsOf(lastPage()!)).toEqual(['a1', 'a2'])
    await t.dispose()
  })

  it('clears the old lyrics immediately when the video changes, before the new lookup even starts', async () => {
    const t = await start()
    await playWithLyrics(t, 'A', 'a1', 'a2')
    t.store.update({ videoId: 'video-B-0000' }) // the player moved on; the title has not arrived yet
    // no timers have run: this is the instant of the change
    expect(getLyrics()).toMatchObject({ status: 'loading', lines: [], key: '' })
    expect(broadcasts.at(-1)).toMatchObject({ status: 'loading', lines: [] }) // the side panel gets it too
    expect(lastPage()).toMatchObject({ status: 'loading', lines: [] }) // and the in-page view
    await t.dispose()
  })

  it('clears the old lyrics immediately when only the title and artist change', async () => {
    const t = await start()
    await playWithLyrics(t, 'A', 'a1', 'a2')
    t.store.update({ title: 'Song B', artist: 'Artist B' })
    expect(getLyrics()).toMatchObject({ status: 'loading', lines: [] })
    expect(lastPage()).toMatchObject({ status: 'loading', lines: [] })
    await t.dispose()
  })

  it('shows the new song\'s lyrics after the change, never a mix', async () => {
    const t = await start()
    await playWithLyrics(t, 'A', 'a1', 'a2')
    await playWithLyrics(t, 'B', 'b1', 'b2', 'b3')
    expect(getLyrics()).toMatchObject({ status: 'synced', title: 'Song B', artist: 'Artist B' })
    expect(textsOf(getLyrics())).toEqual(['b1', 'b2', 'b3'])
    expect(textsOf(lastPage()!)).toEqual(['b1', 'b2', 'b3'])
    await t.dispose()
  })

  it('ignores a late answer for the previous song that arrives while the new one is still settling', async () => {
    const t = await start()
    t.store.update(TRACK('A'))
    await settle() // the lookup for A is now in flight
    expect(h.lookups).toHaveLength(1)
    t.store.update(TRACK('B')) // the track changes; B's own lookup has not started (600 ms settle)
    h.lookups[0].resolve(synced('a1', 'a2')) // A's answer arrives now
    await settle(100)
    expect(getLyrics()).toMatchObject({ status: 'loading', lines: [] }) // not A's lyrics
    expect(lastPage()).toMatchObject({ status: 'loading', lines: [] })
    await settle() // B's lookup starts and its answer comes
    expect(h.lookups).toHaveLength(2)
    h.lookups[1].resolve(synced('b1'))
    await settle(50)
    expect(textsOf(getLyrics())).toEqual(['b1'])
    await t.dispose()
  })

  it('ignores a late answer for track A that arrives after track B is already showing', async () => {
    const t = await start()
    t.store.update(TRACK('A'))
    await settle()
    t.store.update(TRACK('B'))
    await settle()
    expect(h.lookups.map((l) => l.title)).toEqual(['Song A', 'Song B'])
    h.lookups[1].resolve(synced('b1', 'b2'))
    await settle(50)
    expect(textsOf(getLyrics())).toEqual(['b1', 'b2'])
    h.lookups[0].resolve(synced('a1', 'a2', 'a3')) // the slow one finally answers
    await settle(50)
    expect(getLyrics()).toMatchObject({ status: 'synced', title: 'Song B' })
    expect(textsOf(getLyrics())).toEqual(['b1', 'b2'])
    expect(textsOf(lastPage()!)).toEqual(['b1', 'b2'])
    await t.dispose()
  })

  it('a late FAILURE for the previous song does not replace the new song with an "offline" message', async () => {
    const t = await start()
    t.store.update(TRACK('A'))
    await settle()
    t.store.update(TRACK('B'))
    await settle()
    h.lookups[1].resolve(synced('b1'))
    await settle(50)
    h.lookups[0].reject(new Error('network down'))
    await settle(50)
    expect(getLyrics()).toMatchObject({ status: 'synced', title: 'Song B' })
    await t.dispose()
  })

  it('rapid skipping A > B > C > D looks up only the last song and shows only its lyrics', async () => {
    const t = await start()
    for (const n of ['A', 'B', 'C', 'D']) {
      t.store.update(TRACK(n))
      await settle(150) // skipping faster than the 600 ms settle
      expect(getLyrics().lines).toEqual([]) // nothing from an earlier song, at any step
    }
    await settle()
    expect(h.lookups.map((l) => l.title)).toEqual(['Song D'])
    h.lookups[0].resolve(synced('d1'))
    await settle(50)
    expect(getLyrics()).toMatchObject({ status: 'synced', title: 'Song D' })
    await t.dispose()
  })

  it('automatic advance with a slow first lookup (A in flight when B starts, then C): only C is shown', async () => {
    const t = await start()
    t.store.update(TRACK('A'))
    await settle()
    t.store.update(TRACK('B'))
    await settle()
    t.store.update(TRACK('C'))
    await settle()
    expect(h.lookups.map((l) => l.title)).toEqual(['Song A', 'Song B', 'Song C'])
    h.lookups[2].resolve(synced('c1'))
    h.lookups[0].resolve(synced('a1'))
    h.lookups[1].resolve(synced('b1'))
    await settle(50)
    expect(textsOf(getLyrics())).toEqual(['c1'])
    await t.dispose()
  })

  it('when the title arrives after the video id, the song is looked up once, under its real title', async () => {
    const t = await start()
    await playWithLyrics(t, 'A', 'a1')
    t.store.update({ videoId: 'video-B-0000' })
    await settle(300)
    t.store.update({ title: 'Song B', artist: 'Artist B', album: 'Album B' })
    await settle()
    expect(h.lookups.filter((l) => l.title === 'Song B')).toHaveLength(1)
    expect(h.lookups.at(-1)!.title).toBe('Song B')
    h.lookups.at(-1)!.resolve(synced('b1'))
    await settle(50)
    expect(textsOf(getLyrics())).toEqual(['b1'])
    await t.dispose()
  })

  it('the cover arriving after a track change does not bring the old lyrics back into the page', async () => {
    const t = await start()
    await playWithLyrics(t, 'A', 'a1', 'a2')
    t.store.update(TRACK('B'))
    t.store.update({ artworkUrl: 'https://example.com/cover-b.jpg' })
    expect(lastPage()).toMatchObject({ status: 'loading', lines: [] })
    await t.dispose()
  })

  it('a metadata refresh for the SAME song keeps its lyrics on screen', async () => {
    const t = await start()
    await playWithLyrics(t, 'A', 'a1', 'a2')
    t.store.update({ artworkUrl: 'https://example.com/cover-a.jpg', duration: 201 })
    await settle()
    expect(getLyrics()).toMatchObject({ status: 'synced', title: 'Song A' })
    expect(textsOf(getLyrics())).toEqual(['a1', 'a2'])
    expect(h.lookups).toHaveLength(1) // no second lookup
    await t.dispose()
  })

  it('stopping playback shows the idle message, and an answer still on its way is dropped', async () => {
    const t = await start()
    t.store.update(TRACK('A'))
    await settle()
    t.store.update({ hasTrack: false, title: '', artist: '', videoId: '' })
    expect(getLyrics().status).toBe('idle')
    h.lookups[0].resolve(synced('a1'))
    await settle(700)
    expect(getLyrics().status).toBe('idle')
    expect(getLyrics().lines).toEqual([])
    await t.dispose()
  })

  it('an advertisement clears the lyrics and its end brings the right song back', async () => {
    const t = await start()
    await playWithLyrics(t, 'A', 'a1')
    t.store.update({ isAd: true })
    expect(getLyrics().status).toBe('idle')
    t.store.update({ isAd: false })
    await settle()
    expect(getLyrics().status).toBe('synced') // served from the cache, no new lookup
    expect(textsOf(getLyrics())).toEqual(['a1'])
    expect(h.lookups).toHaveLength(1)
    await t.dispose()
  })

  it('an answer that arrives after the plugin was switched off is not published', async () => {
    const t = await start()
    t.store.update(TRACK('A'))
    await settle()
    await t.dispose()
    h.lookups[0].resolve(synced('a1'))
    await settle(50)
    expect(getLyrics().status).toBe('idle')
  })
})
