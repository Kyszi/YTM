import type { LyricLine } from '../../shared/types'
import { cleanArtist, cleanTitle, parseLrc, plainToLines } from './lrc'

export const LRCLIB_BASE = 'https://lrclib.net/api'

export interface TrackQuery {
  title: string
  artist: string
  album: string
  /** Seconds (0 when unknown). */
  duration: number
}

export interface LrclibResult {
  synced: LyricLine[]
  plain: LyricLine[]
  instrumental: boolean
}

interface LrclibRecord {
  trackName?: unknown
  artistName?: unknown
  duration?: unknown
  instrumental?: unknown
  plainLyrics?: unknown
  syncedLyrics?: unknown
}

type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
}>

function toResult(rec: LrclibRecord): LrclibResult {
  // An empty string is LRCLIB's way of saying "none"; it must not count as a one-line lyric.
  const synced = typeof rec.syncedLyrics === 'string' && rec.syncedLyrics.trim() ? parseLrc(rec.syncedLyrics) : []
  const plain = typeof rec.plainLyrics === 'string' && rec.plainLyrics.trim() ? plainToLines(rec.plainLyrics) : []
  return { synced, plain, instrumental: rec.instrumental === true }
}

function titleSimilarity(a: string, b: string): number {
  const na = a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const nb = b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (na === nb) return 1
  if (na.includes(nb) || nb.includes(na)) return 0.7
  return 0
}

/** From a /search result list pick the entry that really is this track (title + duration), preferring synced. */
export function pickBest(records: LrclibRecord[], query: TrackQuery): LrclibRecord | null {
  let best: { rec: LrclibRecord; score: number } | null = null
  for (const rec of records) {
    if (typeof rec.syncedLyrics !== 'string' || rec.syncedLyrics.trim() === '') continue
    const sim = titleSimilarity(String(rec.trackName ?? ''), cleanTitle(query.title))
    if (sim === 0) continue
    const diff = typeof rec.duration === 'number' && query.duration > 0 ? Math.abs(rec.duration - query.duration) : 0
    if (query.duration > 0 && diff > 5) continue
    const score = sim * 10 - diff
    if (!best || score > best.score) best = { rec, score }
  }
  return best?.rec ?? null
}

/**
 * Looks the track up on LRCLIB: exact `get` first (title+artist+album+duration), then a looser
 * `get` without album, then `search`. Resolves null when nothing matches (HTTP 404 / empty).
 * Network failures REJECT so the caller can avoid caching a transient outage as "no lyrics".
 */
export async function fetchLrclib(
  query: TrackQuery,
  fetchFn: FetchLike,
  userAgent = 'YTMDesktop (https://github.com/ytm-desktop)'
): Promise<LrclibResult | null> {
  const headers = { 'User-Agent': userAgent, 'Lrclib-Client': userAgent }
  const get = async (path: string, params: Record<string, string>): Promise<unknown | null> => {
    const url = `${LRCLIB_BASE}${path}?${new URLSearchParams(params).toString()}`
    const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(7000) })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`LRCLIB HTTP ${res.status}`)
    return res.json()
  }

  const title = cleanTitle(query.title)
  const artist = cleanArtist(query.artist)
  const base: Record<string, string> = { track_name: title, artist_name: artist }
  const withDuration: Record<string, string> = query.duration > 0 ? { duration: String(Math.round(query.duration)) } : {}

  const attempts: Record<string, string>[] = []
  if (query.album) attempts.push({ ...base, album_name: query.album, ...withDuration })
  attempts.push({ ...base, ...withDuration })

  for (const params of attempts) {
    const rec = (await get('/get', params)) as LrclibRecord | null
    if (rec && typeof rec === 'object') {
      const r = toResult(rec)
      if (r.synced.length > 0 || r.plain.length > 0 || r.instrumental) return r
    }
  }

  const found = (await get('/search', { track_name: title, artist_name: artist })) as LrclibRecord[] | null
  if (Array.isArray(found)) {
    const best = pickBest(found.slice(0, 25), query)
    if (best) return toResult(best)
    // Nothing synced matched, but plain lyrics may exist for an otherwise unsynced entry.
    const plain = found.find(
      (r) => typeof r.plainLyrics === 'string' && r.plainLyrics.trim() !== '' && titleSimilarity(String(r.trackName ?? ''), title) > 0
    )
    if (plain) return toResult(plain)
  }
  return null
}
