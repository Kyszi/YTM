import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LyricsCache, MISS_TTL_MS } from '../src/plugins/lyrics/cache'
import { cleanArtist, cleanTitle, findActiveIndex, parseLrc, plainToLines, trackKey } from '../src/plugins/lyrics/lrc'
import { fetchLrclib, pickBest } from '../src/plugins/lyrics/lrclib'
import { sanitizeYtmLyrics } from '../src/plugins/lyrics/ytm-fallback'

describe('parseLrc', () => {
  it('parses timestamps, text and ordering', () => {
    const lines = parseLrc('[ar: Someone]\n[ti: Song]\n[00:12.50] Second\n[00:01.00]First\n[01:02.345]Third\n')
    expect(lines).toEqual([
      { time: 1, text: 'First' },
      { time: 12.5, text: 'Second' },
      { time: 62.345, text: 'Third' }
    ])
  })

  it('expands multiple leading timestamps and strips enhanced word tags', () => {
    const lines = parseLrc('[00:10.00][00:40.00]<00:10.00>Chorus <00:11.00>line')
    expect(lines.map((l) => [l.time, l.text])).toEqual([
      [10, 'Chorus line'],
      [40, 'Chorus line']
    ])
  })

  it('handles centisecond/millisecond/no-fraction forms and CRLF', () => {
    expect(parseLrc('[00:05]a\r\n[00:06.5]b\r\n[00:07.25]c\r\n[00:08.123]d').map((l) => l.time)).toEqual([5, 6.5, 7.25, 8.123])
  })

  it('applies [offset:] (ms, positive = earlier)', () => {
    expect(parseLrc('[offset:+500]\n[00:10.00]x')[0].time).toBe(9.5)
    expect(parseLrc('[offset:-250]\n[00:10.00]x')[0].time).toBe(10.25)
    expect(parseLrc('[offset:+99999]\n[00:01.00]x')[0].time).toBe(0) // never negative
  })

  it('keeps blank lines (instrumental gaps) and ignores non-lrc lines', () => {
    const lines = parseLrc('just text\n[00:01.00]hello\n[00:05.00]\n[00:09.00]world')
    expect(lines.map((l) => l.text)).toEqual(['hello', '', 'world'])
  })

  it('does not treat timestamps in the middle of text as line starts', () => {
    expect(parseLrc('[00:01.00]see [00:30.00] later')).toEqual([{ time: 1, text: 'see [00:30.00] later' }])
  })

  it('is safe on garbage', () => {
    expect(parseLrc('')).toEqual([])
    expect(parseLrc(undefined as unknown as string)).toEqual([])
    expect(parseLrc('\u0000\u0001[xx:yy]nonsense')).toEqual([])
    expect(parseLrc('[00:01.00]' + 'a'.repeat(5000))[0].text.length).toBe(400)
  })
})

describe('findActiveIndex', () => {
  const lines = parseLrc('[00:05.00]a\n[00:10.00]b\n[00:20.00]c')
  it('returns the line being sung', () => {
    expect(findActiveIndex(lines, 0)).toBe(-1)
    expect(findActiveIndex(lines, 4.99)).toBe(-1)
    expect(findActiveIndex(lines, 5)).toBe(0)
    expect(findActiveIndex(lines, 9.99)).toBe(0)
    expect(findActiveIndex(lines, 10)).toBe(1)
    expect(findActiveIndex(lines, 19)).toBe(1)
    expect(findActiveIndex(lines, 999)).toBe(2)
    expect(findActiveIndex([], 5)).toBe(-1)
  })
  it('works on a large list', () => {
    const big = Array.from({ length: 5000 }, (_, i) => ({ time: i * 2, text: String(i) }))
    expect(findActiveIndex(big, 4001)).toBe(2000)
  })
})

describe('title / artist cleaning and keys', () => {
  it('strips YouTube noise but keeps real titles', () => {
    expect(cleanTitle('Never Gonna Give You Up (Official Video)')).toBe('Never Gonna Give You Up')
    expect(cleanTitle('Song [Lyrics]')).toBe('Song')
    expect(cleanTitle('Song (Remastered 2011)')).toBe('Song')
    expect(cleanTitle('Song (feat. Someone)')).toBe('Song (feat. Someone)')
    expect(cleanTitle('(Official Video)')).toBe('(Official Video)') // never reduce to nothing
  })
  it('normalizes artists', () => {
    expect(cleanArtist('Rick Astley - Topic')).toBe('Rick Astley')
    expect(cleanArtist('Artist A, Artist B')).toBe('Artist A')
    expect(cleanArtist('Artist A & Artist B')).toBe('Artist A')
  })
  it('trackKey is a stable 40-hex key insensitive to case/noise', () => {
    const a = trackKey('Rick Astley', 'Never Gonna Give You Up (Official Video)', 'Whenever')
    const b = trackKey('rick  astley - Topic', 'never gonna give you up', 'whenever')
    expect(a).toMatch(/^[0-9a-f]{40}$/)
    expect(a).toBe(b)
    expect(a).not.toBe(trackKey('Rick Astley', 'Other song', 'Whenever'))
  })
  it('plainToLines marks lines unsynced', () => {
    expect(plainToLines('a\n\nb')).toEqual([
      { time: -1, text: 'a' },
      { time: -1, text: '' },
      { time: -1, text: 'b' }
    ])
  })
})

describe('LyricsCache', () => {
  const dirs: string[] = []
  const mk = (now?: () => number) => {
    const dir = mkdtempSync(join(tmpdir(), 'ytmd-lyrics-'))
    dirs.push(dir)
    return { dir, cache: new LyricsCache(dir, now) }
  }
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))
  const key = trackKey('a', 'b', 'c')

  it('stores and returns synced lyrics (instant repeat plays)', () => {
    const { cache } = mk()
    expect(cache.get(key)).toBeNull()
    cache.set(key, { status: 'synced', source: 'lrclib', lines: [{ time: 1, text: 'hi' }] })
    expect(cache.get(key)).toMatchObject({ status: 'synced', source: 'lrclib', lines: [{ time: 1, text: 'hi' }] })
  })

  it('"none" results expire, hits do not', () => {
    let t = 1_000_000
    const { cache } = mk(() => t)
    const k2 = trackKey('x', 'y', 'z')
    cache.set(key, { status: 'none', source: 'lrclib', lines: [] })
    cache.set(k2, { status: 'plain', source: 'ytm', lines: [{ time: -1, text: 'p' }] })
    t += MISS_TTL_MS - 1000
    expect(cache.get(key)?.status).toBe('none')
    t += 2000
    expect(cache.get(key)).toBeNull()
    expect(cache.get(k2)?.status).toBe('plain')
  })

  it('rejects keys that are not SHA-1 hex (no path tricks) and survives corrupt files', () => {
    const { cache, dir } = mk()
    for (const bad of ['../../etc/passwd', 'abc', '', key + '/..', key.toUpperCase()]) {
      expect(cache.get(bad)).toBeNull()
      cache.set(bad, { status: 'synced', source: 'lrclib', lines: [] })
    }
    expect(readdirSync(dir)).toEqual([]) // nothing was written for any bad key
    writeFileSync(join(dir, `${key}.json`), '{not json')
    expect(cache.get(key)).toBeNull()
    writeFileSync(join(dir, `${key}.json`), JSON.stringify({ v: 1, savedAt: Date.now(), status: 'synced', lines: [{ time: 'x' }, { time: 2, text: 'ok' }] }))
    expect(cache.get(key)?.lines).toEqual([{ time: 2, text: 'ok' }])
    writeFileSync(join(dir, `${key}.json`), JSON.stringify({ v: 2, status: 'synced', lines: [] }))
    expect(cache.get(key)).toBeNull()
  })
})

describe('fetchLrclib', () => {
  const query = { title: 'Song (Official Video)', artist: 'Artist - Topic', album: 'Album', duration: 200 }
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
  const notFound = { ok: false, status: 404, json: async () => ({ code: 404 }) }
  const synced = '[00:01.00]hello\n[00:05.00]world'

  it('uses the exact lookup with cleaned names and returns parsed synced lyrics', async () => {
    const urls: string[] = []
    const result = await fetchLrclib(query, async (url) => {
      urls.push(url)
      return ok({ syncedLyrics: synced, plainLyrics: 'hello\nworld', instrumental: false })
    })
    expect(result?.synced.map((l) => l.text)).toEqual(['hello', 'world'])
    expect(result?.plain.map((l) => l.text)).toEqual(['hello', 'world'])
    expect(urls).toHaveLength(1)
    const u = new URL(urls[0])
    expect(u.pathname).toBe('/api/get')
    expect(u.searchParams.get('track_name')).toBe('Song')
    expect(u.searchParams.get('artist_name')).toBe('Artist')
    expect(u.searchParams.get('album_name')).toBe('Album')
    expect(u.searchParams.get('duration')).toBe('200')
  })

  it('falls back to get-without-album, then search, and picks the right duration', async () => {
    const paths: string[] = []
    const result = await fetchLrclib(query, async (url) => {
      const u = new URL(url)
      paths.push(u.pathname + (u.searchParams.has('album_name') ? '?album' : ''))
      if (u.pathname === '/api/search') {
        return ok([
          { trackName: 'Song', duration: 260, syncedLyrics: '[00:01.00]wrong version' },
          { trackName: 'Song', duration: 201, syncedLyrics: synced },
          { trackName: 'Different', duration: 200, syncedLyrics: '[00:01.00]nope' }
        ])
      }
      return notFound
    })
    expect(paths).toEqual(['/api/get?album', '/api/get', '/api/search'])
    expect(result?.synced[0].text).toBe('hello')
  })

  it('returns null when nothing matches (so "no lyrics" can be cached)', async () => {
    expect(await fetchLrclib(query, async (url) => (new URL(url).pathname === '/api/search' ? ok([]) : notFound))).toBeNull()
  })

  it('REJECTS on network/server errors (outages must not be cached as "none")', async () => {
    await expect(fetchLrclib(query, async () => Promise.reject(new Error('offline')))).rejects.toThrow('offline')
    await expect(fetchLrclib(query, async () => ({ ok: false, status: 500, json: async () => ({}) }))).rejects.toThrow(/500/)
  })

  it('reports instrumental tracks', async () => {
    const r = await fetchLrclib(query, async () => ok({ instrumental: true, syncedLyrics: null, plainLyrics: null }))
    expect(r?.instrumental).toBe(true)
  })

  it('pickBest ignores entries without synced lyrics or far-off durations', () => {
    expect(pickBest([{ trackName: 'Song', duration: 200, plainLyrics: 'x' }], query)).toBeNull()
    expect(pickBest([{ trackName: 'Song', duration: 300, syncedLyrics: synced }], query)).toBeNull()
    expect(pickBest([{ trackName: 'Song', duration: 199, syncedLyrics: synced }], query)).not.toBeNull()
  })
})

describe('sanitizeYtmLyrics (text from the web page)', () => {
  it('accepts plain text, strips control chars, caps length', () => {
    expect(sanitizeYtmLyrics('line one\nline two')).toBe('line one\nline two')
    expect(sanitizeYtmLyrics('a\u0000b\u0007c')).toBe('a b c')
    expect(sanitizeYtmLyrics('x'.repeat(100000))!.length).toBe(60000)
  })
  it('rejects non-strings and blanks', () => {
    for (const v of [null, undefined, 5, {}, ['a'], '', '   \n ']) expect(sanitizeYtmLyrics(v)).toBeNull()
  })
})
