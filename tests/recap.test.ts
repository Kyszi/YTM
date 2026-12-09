import { describe, expect, it } from 'vitest'
import { PlayCounter } from '../src/plugins/listening-stats/counter'
import type { PlayRecord } from '../src/shared/listening'
import { DEFAULT_ESTIMATE_SECONDS, computeRecap, formatListening, parseRangeRequest, resolveRange } from '../src/shared/recap'

/** Local-time helper: the Recap thinks in the user's own calendar days. */
const at = (y: number, m: number, d: number, h = 12, min = 0): number => new Date(y, m - 1, d, h, min).getTime()
const NOW = at(2026, 6, 15, 18)

const play = (videoId: string, playedAt: number, over: Partial<PlayRecord> = {}): PlayRecord => ({
  videoId,
  title: `Song ${videoId}`,
  artist: 'Artist',
  album: '',
  thumbnail: '',
  playedAt,
  listenedSeconds: 200,
  duration: 200,
  source: 'live',
  ...over
})
const imported = (videoId: string, playedAt: number, over: Partial<PlayRecord> = {}): PlayRecord =>
  play(videoId, playedAt, { listenedSeconds: null, duration: 0, source: 'takeout', ...over })
const opts = { estimateImported: true, topN: 10 }

describe('timeframes', () => {
  it('This year starts on 1 January (local), Last 30 / 7 days are rolling', () => {
    expect(resolveRange({ kind: 'year' }, NOW).from).toBe(at(2026, 1, 1, 0))
    expect(resolveRange({ kind: '30d' }, NOW).from).toBe(NOW - 30 * 86_400_000)
    expect(resolveRange({ kind: '7d' }, NOW).from).toBe(NOW - 7 * 86_400_000)
    expect(resolveRange({ kind: 'all' }, NOW).from).toBe(0)
  })

  it('a custom range includes both end days and tolerates reversed dates', () => {
    const r = resolveRange({ kind: 'custom', from: '2026-03-10', to: '2026-03-12' }, NOW)
    expect(r.from).toBe(at(2026, 3, 10, 0))
    expect(r.to).toBe(at(2026, 3, 13, 0))
    expect(resolveRange({ kind: 'custom', from: '2026-03-12', to: '2026-03-10' }, NOW)).toEqual(r)
  })

  it('an unusable custom range falls back to All time instead of failing', () => {
    for (const bad of [{ kind: 'custom' as const }, { kind: 'custom' as const, from: '2026-13-40', to: '2026-01-01' }, { kind: 'custom' as const, from: 'x', to: 'y' }]) {
      expect(resolveRange(bad, NOW).kind).toBe('all')
    }
  })

  it('filters the plays by the chosen timeframe', () => {
    const plays = [play('aaaaaaaaaaa', at(2025, 12, 31)), play('bbbbbbbbbbb', at(2026, 1, 2)), play('ccccccccccc', at(2026, 6, 10)), play('ddddddddddd', at(2026, 5, 20)), play('eeeeeeeeeee', at(2026, 5, 1))]
    const n = (kind: 'all' | 'year' | '30d' | '7d') => computeRecap(plays, { kind }, opts, NOW).totals.plays
    expect([n('all'), n('year'), n('30d'), n('7d')]).toEqual([5, 4, 2, 1])
    expect(computeRecap(plays, { kind: 'custom', from: '2026-01-02', to: '2026-05-01' }, opts, NOW).totals.plays).toBe(2)
  })

  it('validates a range request that came over IPC', () => {
    expect(parseRangeRequest(undefined)).toEqual({ kind: 'all' })
    expect(parseRangeRequest({ kind: 'hax' })).toEqual({ kind: 'all' })
    expect(parseRangeRequest({ kind: '7d', from: 'ignored' })).toEqual({ kind: '7d' })
    expect(parseRangeRequest({ kind: 'custom', from: '2026-01-01', to: 5 })).toEqual({ kind: 'custom', from: '2026-01-01', to: undefined })
  })
})

describe('rankings', () => {
  it('ranks songs, artists and albums by plays, then by time', () => {
    const plays = [
      play('aaaaaaaaaaa', at(2026, 6, 1), { artist: 'X', album: 'Al1' }),
      play('aaaaaaaaaaa', at(2026, 6, 2), { artist: 'X', album: 'Al1' }),
      play('bbbbbbbbbbb', at(2026, 6, 3), { artist: 'Y', album: 'Al2', listenedSeconds: 300 }),
      play('ccccccccccc', at(2026, 6, 4), { artist: 'X', album: 'Al1' }),
      play('ddddddddddd', at(2026, 6, 5), { artist: 'Y', album: 'Al2', listenedSeconds: 50 })
    ]
    const r = computeRecap(plays, { kind: 'all' }, opts, NOW)
    expect(r.topSongs.map((s) => [s.videoId, s.plays])).toEqual([['aaaaaaaaaaa', 2], ['bbbbbbbbbbb', 1], ['ccccccccccc', 1], ['ddddddddddd', 1]])
    expect(r.topSongs[0].seconds).toBe(400)
    expect(r.topArtists.map((a) => [a.title, a.plays])).toEqual([['X', 3], ['Y', 2]])
    expect(r.topAlbums.map((a) => [a.title, a.subtitle, a.plays])).toEqual([['Al1', 'X', 3], ['Al2', 'Y', 2]])
    expect(r.totals.uniqueSongs).toBe(4)
    expect(r.totals.uniqueArtists).toBe(2)
  })

  it('merges artists case-insensitively and leaves out albums that are not known (imported plays)', () => {
    const plays = [play('aaaaaaaaaaa', at(2026, 6, 1), { artist: 'Daft Punk' }), play('bbbbbbbbbbb', at(2026, 6, 2), { artist: 'daft punk' })]
    const r = computeRecap(plays, { kind: 'all' }, opts, NOW)
    expect(r.topArtists).toHaveLength(1)
    expect(r.topArtists[0].plays).toBe(2)
    expect(r.topAlbums).toEqual([])
  })

  it('rankings follow the timeframe', () => {
    const plays = [play('aaaaaaaaaaa', at(2025, 1, 1)), play('aaaaaaaaaaa', at(2025, 1, 2)), play('bbbbbbbbbbb', at(2026, 6, 14))]
    expect(computeRecap(plays, { kind: 'all' }, opts, NOW).topSongs[0].videoId).toBe('aaaaaaaaaaa')
    expect(computeRecap(plays, { kind: '7d' }, opts, NOW).topSongs[0].videoId).toBe('bbbbbbbbbbb')
  })

  it('limits the lists to topN', () => {
    const plays = Array.from({ length: 30 }, (_, i) => play(`vid${String(i).padStart(8, '0')}`, at(2026, 6, 1) + i))
    expect(computeRecap(plays, { kind: 'all' }, { estimateImported: true, topN: 5 }, NOW).topSongs).toHaveLength(5)
  })

  it('keeps the first known cover art for a song', () => {
    const plays = [imported('aaaaaaaaaaa', at(2026, 6, 1)), play('aaaaaaaaaaa', at(2026, 6, 2), { thumbnail: 'https://lh3.googleusercontent.com/x' })]
    expect(computeRecap(plays, { kind: 'all' }, opts, NOW).topSongs[0].thumbnail).toBe('https://lh3.googleusercontent.com/x')
  })
})

describe('listening time: exact for live plays, labelled estimate for imported ones', () => {
  const plays = [play('aaaaaaaaaaa', at(2026, 6, 1), { listenedSeconds: 100, duration: 240 }), imported('aaaaaaaaaaa', at(2026, 6, 2)), imported('zzzzzzzzzzz', at(2026, 6, 3))]

  it('measured seconds come only from live plays', () => {
    const r = computeRecap(plays, { kind: 'all' }, { estimateImported: false, topN: 10 }, NOW)
    expect(r.totals).toMatchObject({ plays: 3, livePlays: 1, importedPlays: 2, exactSeconds: 100, estimatedSeconds: 0 })
  })

  it('estimates imported plays at the track length known from live plays, else a typical song', () => {
    const r = computeRecap(plays, { kind: 'all' }, opts, NOW)
    expect(r.totals.exactSeconds).toBe(100)
    expect(r.totals.estimatedSeconds).toBe(240 + DEFAULT_ESTIMATE_SECONDS)
    const song = r.topSongs.find((s) => s.videoId === 'aaaaaaaaaaa')!
    expect(song.seconds).toBe(100)
    expect(song.estimatedSeconds).toBe(240)
  })

  it('formats listening time compactly', () => {
    expect(formatListening(0)).toBe('0s')
    expect(formatListening(45)).toBe('45s')
    expect(formatListening(61)).toBe('1m')
    expect(formatListening(3600 * 5 + 60 * 7)).toBe('5h 7m')
    expect(formatListening(3600 * 50)).toBe('2d 2h')
    expect(formatListening(NaN)).toBe('0s')
  })
})

describe('insights', () => {
  it('finds the busiest day and the busiest hour', () => {
    const plays = [
      play('aaaaaaaaaaa', at(2026, 6, 1, 8)),
      play('bbbbbbbbbbb', at(2026, 6, 2, 21, 5)),
      play('ccccccccccc', at(2026, 6, 2, 21, 30)),
      play('ddddddddddd', at(2026, 6, 2, 22)),
      play('eeeeeeeeeee', at(2026, 6, 3, 21))
    ]
    const r = computeRecap(plays, { kind: 'all' }, opts, NOW)
    expect(r.busiestDay).toMatchObject({ date: '2026-06-02', plays: 3 })
    expect(r.busiestHour).toEqual({ hour: 21, plays: 3 })
    expect(r.hours[21]).toBe(3)
    expect(r.weekdays.reduce((a, b) => a + b, 0)).toBe(5)
  })

  it('finds the longest streak of consecutive days (gaps break it)', () => {
    const days = [[2026, 5, 1], [2026, 5, 2], [2026, 5, 3], [2026, 5, 4], [2026, 5, 6], [2026, 5, 7], [2026, 5, 10]]
    const plays = days.map(([y, m, d], i) => play(`vid${String(i).padStart(8, '0')}`, at(y, m, d)))
    const r = computeRecap(plays, { kind: 'all' }, opts, NOW)
    expect(r.streak).toEqual({ longest: 4, start: '2026-05-01', end: '2026-05-04' })
    expect(r.currentStreak).toBe(0)
  })

  it('several plays on one day are one day of streak; the streak crosses month and year ends', () => {
    const plays = [play('aaaaaaaaaaa', at(2025, 12, 30)), play('bbbbbbbbbbb', at(2025, 12, 31, 9)), play('ccccccccccc', at(2025, 12, 31, 23)), play('ddddddddddd', at(2026, 1, 1)), play('eeeeeeeeeee', at(2026, 1, 2))]
    expect(computeRecap(plays, { kind: 'all' }, opts, NOW).streak).toEqual({ longest: 4, start: '2025-12-30', end: '2026-01-02' })
  })

  it('the streak is not broken by a daylight-saving change', () => {
    // 6 consecutive calendar days spanning the March / October clock changes in many time zones
    for (const [m, start] of [[3, 25], [10, 25]]) {
      const plays = Array.from({ length: 6 }, (_, i) => play(`vid${String(i).padStart(8, '0')}`, at(2026, m, start + i, 0, 30)))
      expect(computeRecap(plays, { kind: 'all' }, opts, NOW).streak?.longest).toBe(6)
    }
  })

  it('the current streak counts back from today (or yesterday)', () => {
    const plays = [play('aaaaaaaaaaa', at(2026, 6, 12)), play('bbbbbbbbbbb', at(2026, 6, 13)), play('ccccccccccc', at(2026, 6, 14))]
    expect(computeRecap(plays, { kind: 'all' }, opts, NOW).currentStreak).toBe(3) // up to yesterday
    plays.push(play('ddddddddddd', at(2026, 6, 15, 9)))
    expect(computeRecap(plays, { kind: 'all' }, opts, NOW).currentStreak).toBe(4)
  })

  it('an empty history gives empty, well-formed results', () => {
    const r = computeRecap([], { kind: 'all' }, opts, NOW)
    expect(r.totals.plays).toBe(0)
    expect(r.busiestDay).toBeNull()
    expect(r.busiestHour).toBeNull()
    expect(r.streak).toBeNull()
    expect(r.bounds).toBeNull()
    expect(r.topSongs).toEqual([])
  })

  it('reports the bounds of the whole history even when the timeframe is narrower', () => {
    const plays = [play('aaaaaaaaaaa', at(2024, 1, 1)), play('bbbbbbbbbbb', at(2026, 6, 14))]
    const r = computeRecap(plays, { kind: '7d' }, opts, NOW)
    expect(r.totals.plays).toBe(1)
    expect(r.bounds).toEqual({ first: at(2024, 1, 1), last: at(2026, 6, 14) })
  })
})

// ------------------------------------------------------------------ live tracking
type Snap = Parameters<PlayCounter['update']>[0]
const snap = (over: Partial<Snap> = {}): Snap => ({ hasTrack: true, isAd: false, videoId: 'abcdefghijk', title: 'Song', artist: 'Artist', album: 'Album', artworkUrl: 'https://lh3.googleusercontent.com/a', duration: 200, currentTime: 0, isPlaying: true, ...over })

function harness(): { counter: PlayCounter; out: PlayRecord[]; clock: { t: number } } {
  const out: PlayRecord[] = []
  const clock = { t: 1_700_000_000_000 }
  return { counter: new PlayCounter((p) => out.push(p), () => clock.t), out, clock }
}
/** Plays `seconds` of a track, one state update per second. */
function listen(h: ReturnType<typeof harness>, seconds: number, from = 0, over: Partial<Snap> = {}): void {
  for (let s = 0; s <= seconds; s++) {
    h.clock.t += 1000
    h.counter.update(snap({ currentTime: from + s, ...over }))
  }
}

describe('live tracking: when a listen counts', () => {
  it('does not count a skip before 30 seconds', () => {
    const h = harness()
    listen(h, 20)
    h.counter.update(snap({ videoId: 'nextnextnex', currentTime: 0 }))
    expect(h.out).toEqual([])
  })

  it('counts a listen once 30 seconds were played, and writes it when it ends with the real listening time', () => {
    const h = harness()
    listen(h, 31)
    expect(h.out).toEqual([]) // counted, but written when it ends so the time is the real total
    listen(h, 100, 32)
    h.counter.update(snap({ videoId: 'nextnextnex', currentTime: 0 }))
    expect(h.out).toHaveLength(1)
    expect(h.out[0]).toMatchObject({ videoId: 'abcdefghijk', title: 'Song', artist: 'Artist', album: 'Album', thumbnail: 'https://lh3.googleusercontent.com/a', source: 'live', duration: 200 })
    expect(h.out[0].listenedSeconds).toBeGreaterThanOrEqual(130)
    expect(h.out[0].listenedSeconds).toBeLessThanOrEqual(133)
  })

  it('counts a very short track at half its length', () => {
    const h = harness()
    listen(h, 12, 0, { duration: 24 })
    h.counter.flush()
    expect(h.out).toHaveLength(1)
  })

  it('records when the listen began (first moment it was playing), not when the track was loaded paused', () => {
    const h = harness()
    h.counter.update(snap({ isPlaying: false }))
    h.clock.t += 600_000 // ten minutes paused
    const startedAt = h.clock.t + 1000
    listen(h, 40)
    h.counter.flush()
    expect(h.out[0].playedAt).toBe(startedAt)
  })

  it('pausing adds no time and seeking adds no credit', () => {
    const h = harness()
    listen(h, 10)
    for (let i = 0; i < 100; i++) h.counter.update(snap({ currentTime: 10, isPlaying: false })) // a long pause
    h.counter.update(snap({ currentTime: 150 })) // jumped ahead (seek)
    h.counter.update(snap({ currentTime: 151 }))
    h.counter.flush()
    expect(h.out).toEqual([]) // ~11 s of real listening: not a play
  })

  it('does not count ads, and an ad between two songs does not end the first', () => {
    const h = harness()
    listen(h, 40)
    h.counter.update(snap({ isAd: true, title: 'Advert', videoId: 'adadadadada', currentTime: 3 }))
    h.counter.update(snap({ currentTime: 41 }))
    h.counter.flush()
    expect(h.out).toHaveLength(1)
    const h2 = harness()
    listen(h2, 60, 0, { isAd: true, title: 'Advert' })
    h2.counter.flush()
    expect(h2.out).toEqual([])
  })

  it('a repeat-one loop counts a new listen each time round', () => {
    const h = harness()
    listen(h, 100)
    listen(h, 100, 0) // starts over from 0
    h.counter.flush()
    expect(h.out).toHaveLength(2)
  })

  it('a repeat-one loop of a short track (interlude) also counts each time round', () => {
    const h = harness()
    for (let loop = 0; loop < 3; loop++) listen(h, 16, 0, { duration: 16 })
    h.counter.flush()
    expect(h.out).toHaveLength(3)
    expect(h.out.every((p) => p.listenedSeconds! >= 15 && p.listenedSeconds! <= 17)).toBe(true)
  })

  it('seeking back a little inside a short track is not a new listen', () => {
    const h = harness()
    listen(h, 10, 0, { duration: 16 })
    listen(h, 6, 2, { duration: 16 }) // jumped back 8 s to 0:02
    listen(h, 8, 7, { duration: 16 }) // ... and 1 s back again near the middle
    h.counter.flush()
    expect(h.out).toHaveLength(1)
  })

  it('seeking back to the very start of a long song early on is not a new listen', () => {
    const h = harness()
    listen(h, 18)
    listen(h, 40, 1)
    h.counter.flush()
    expect(h.out).toHaveLength(1)
  })

  it('a listen in progress is saved when playback stops or the app is closing (flush)', () => {
    const h = harness()
    listen(h, 60)
    h.counter.update(snap({ hasTrack: false, videoId: '', title: '' })) // queue ended
    expect(h.out).toHaveLength(1)
    listen(h, 60)
    h.counter.flush()
    expect(h.out).toHaveLength(2)
    h.counter.flush() // nothing left: no duplicate
    expect(h.out).toHaveLength(2)
  })

  it('a track that qualified is written once only', () => {
    const h = harness()
    listen(h, 90)
    h.counter.flush()
    h.counter.flush()
    expect(h.out).toHaveLength(1)
  })
})
