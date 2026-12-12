/**
 * Recap statistics: timeframes and the numbers behind the dashboard (rankings, totals, busiest day / hour, streaks).
 * Pure functions over PlayRecord lists, all in the user's LOCAL time zone (a "day" is a local calendar day).
 */
import type { PlayRecord } from './listening'

export type RangeKind = 'all' | 'year' | '30d' | '7d' | 'custom'

export interface RangeRequest {
  kind: RangeKind
  /** Custom range only: local dates, inclusive, "YYYY-MM-DD". */
  from?: string
  to?: string
}

export interface ResolvedRange {
  kind: RangeKind
  /** Inclusive start / exclusive end, epoch ms. */
  from: number
  to: number
}

const DAY_MS = 86_400_000

/** Used for an imported play of a track whose length is not known anywhere (a typical song). */
export const DEFAULT_ESTIMATE_SECONDS = 210

function parseLocalDate(text: unknown): Date | null {
  if (typeof text !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1 ? null : d
}

export function dateKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Local calendar day as a whole number (DST safe: built from the local Y-M-D, not from elapsed milliseconds). */
function dayNumber(ms: number): number {
  const d = new Date(ms)
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS)
}

function dayNumberToKey(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10)
}

/** An unusable custom range (missing / invalid dates) falls back to All time instead of failing. */
export function resolveRange(req: RangeRequest, now: number = Date.now()): ResolvedRange {
  switch (req.kind) {
    case 'year': {
      const start = new Date(new Date(now).getFullYear(), 0, 1).getTime()
      return { kind: 'year', from: start, to: now + 1 }
    }
    case '30d':
      return { kind: '30d', from: now - 30 * DAY_MS, to: now + 1 }
    case '7d':
      return { kind: '7d', from: now - 7 * DAY_MS, to: now + 1 }
    case 'custom': {
      const a = parseLocalDate(req.from)
      const b = parseLocalDate(req.to)
      if (!a || !b) break
      const [first, last] = a.getTime() <= b.getTime() ? [a, b] : [b, a]
      return { kind: 'custom', from: first.getTime(), to: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).getTime() }
    }
    default:
      break
  }
  return { kind: 'all', from: 0, to: Number.MAX_SAFE_INTEGER }
}

export interface RankedItem {
  key: string
  title: string
  /** Artist for songs and albums; empty for artists. */
  subtitle: string
  thumbnail: string
  plays: number
  /** Time measured while listening in this app. */
  seconds: number
  /** Time ESTIMATED for imported plays (0 when estimates are off). */
  estimatedSeconds: number
  /** Songs only. */
  videoId?: string
}

export interface Recap {
  range: ResolvedRange
  totals: {
    plays: number
    livePlays: number
    importedPlays: number
    /** Measured, live. */
    exactSeconds: number
    /** Estimated for imported plays (0 when the estimate is switched off). */
    estimatedSeconds: number
    uniqueSongs: number
    uniqueArtists: number
  }
  topSongs: RankedItem[]
  topArtists: RankedItem[]
  topAlbums: RankedItem[]
  busiestDay: { date: string; plays: number; seconds: number } | null
  busiestHour: { hour: number; plays: number } | null
  /** Plays per hour of the day (0..23) and per weekday (0 = Sunday .. 6). */
  hours: number[]
  weekdays: number[]
  streak: { longest: number; start: string; end: string } | null
  /** Consecutive days with a listen up to today (or yesterday: today is not over yet); 0 when it has lapsed. */
  currentStreak: number
  /** The whole history (not just this range): where a custom range may start and end. */
  bounds: { first: number; last: number } | null
}

export interface RecapOptions {
  /** Count imported plays at their track's known length (or a typical song) so they appear in the minutes. */
  estimateImported: boolean
  topN: number
}

interface Acc {
  item: RankedItem
}

const insight = (list: Map<string, Acc>, topN: number): RankedItem[] =>
  [...list.values()]
    .map((a) => a.item)
    .sort((a, b) => b.plays - a.plays || b.seconds + b.estimatedSeconds - (a.seconds + a.estimatedSeconds) || a.title.localeCompare(b.title))
    .slice(0, topN)

export function computeRecap(plays: Iterable<PlayRecord>, requested: RangeRequest, options: RecapOptions, now: number = Date.now()): Recap {
  const range = resolveRange(requested, now)
  const all = Array.isArray(plays) ? plays : [...plays]

  // Track lengths learned from live listens, so an imported play of the same song is estimated at its real length.
  const knownLength = new Map<string, number>()
  let first = Infinity
  let last = 0
  for (const p of all) {
    if (p.duration > 0) knownLength.set(p.videoId, p.duration)
    if (p.playedAt < first) first = p.playedAt
    if (p.playedAt > last) last = p.playedAt
  }

  const songs = new Map<string, Acc>()
  const artists = new Map<string, Acc>()
  const albums = new Map<string, Acc>()
  const hours = new Array<number>(24).fill(0)
  const weekdays = new Array<number>(7).fill(0)
  const days = new Map<number, { plays: number; seconds: number }>()
  const totals = { plays: 0, livePlays: 0, importedPlays: 0, exactSeconds: 0, estimatedSeconds: 0, uniqueSongs: 0, uniqueArtists: 0 }

  const bump = (map: Map<string, Acc>, key: string, make: () => RankedItem, p: PlayRecord, exact: number, est: number): void => {
    let acc = map.get(key)
    if (!acc) {
      acc = { item: make() }
      map.set(key, acc)
    }
    acc.item.plays++
    acc.item.seconds += exact
    acc.item.estimatedSeconds += est
    if (!acc.item.thumbnail && p.thumbnail) acc.item.thumbnail = p.thumbnail
  }

  for (const p of all) {
    if (p.playedAt < range.from || p.playedAt >= range.to) continue
    const exact = p.listenedSeconds ?? 0
    const est = p.listenedSeconds === null && options.estimateImported ? (knownLength.get(p.videoId) ?? DEFAULT_ESTIMATE_SECONDS) : 0

    totals.plays++
    if (p.source === 'live') totals.livePlays++
    else totals.importedPlays++
    totals.exactSeconds += exact
    totals.estimatedSeconds += est

    bump(songs, p.videoId, () => ({ key: p.videoId, videoId: p.videoId, title: p.title, subtitle: p.artist, thumbnail: '', plays: 0, seconds: 0, estimatedSeconds: 0 }), p, exact, est)
    if (p.artist) {
      const artistKey = p.artist.toLowerCase()
      bump(artists, artistKey, () => ({ key: artistKey, title: p.artist, subtitle: '', thumbnail: '', plays: 0, seconds: 0, estimatedSeconds: 0 }), p, exact, est)
    }
    if (p.album) {
      const albumKey = `${p.album.toLowerCase()}|${p.artist.toLowerCase()}`
      bump(albums, albumKey, () => ({ key: albumKey, title: p.album, subtitle: p.artist, thumbnail: '', plays: 0, seconds: 0, estimatedSeconds: 0 }), p, exact, est)
    }

    const d = new Date(p.playedAt)
    hours[d.getHours()]++
    weekdays[d.getDay()]++
    const dn = dayNumber(p.playedAt)
    const day = days.get(dn)
    if (day) {
      day.plays++
      day.seconds += exact + est
    } else days.set(dn, { plays: 1, seconds: exact + est })
  }
  totals.uniqueSongs = songs.size
  totals.uniqueArtists = artists.size

  let busiestDay: Recap['busiestDay'] = null
  for (const [dn, v] of days) {
    if (!busiestDay || v.plays > busiestDay.plays || (v.plays === busiestDay.plays && v.seconds > busiestDay.seconds)) {
      busiestDay = { date: dayNumberToKey(dn), plays: v.plays, seconds: v.seconds }
    }
  }
  let busiestHour: Recap['busiestHour'] = null
  for (let hour = 0; hour < 24; hour++) {
    if (hours[hour] > 0 && (!busiestHour || hours[hour] > busiestHour.plays)) busiestHour = { hour, plays: hours[hour] }
  }

  const sorted = [...days.keys()].sort((a, b) => a - b)
  let streak: Recap['streak'] = null
  let runStart = 0
  let runLen = 0
  let prev = 0
  for (const dn of sorted) {
    if (runLen > 0 && dn === prev + 1) runLen++
    else {
      runStart = dn
      runLen = 1
    }
    prev = dn
    if (!streak || runLen > streak.longest) streak = { longest: runLen, start: dayNumberToKey(runStart), end: dayNumberToKey(dn) }
  }
  let currentStreak = 0
  const today = dayNumber(now)
  if (sorted.length > 0 && (prev === today || prev === today - 1)) {
    currentStreak = 1
    for (let i = sorted.length - 2; i >= 0 && sorted[i] === sorted[i + 1] - 1; i--) currentStreak++
  }

  return {
    range,
    totals,
    topSongs: insight(songs, options.topN),
    topArtists: insight(artists, options.topN),
    topAlbums: insight(albums, options.topN),
    busiestDay,
    busiestHour,
    hours,
    weekdays,
    streak,
    currentStreak,
    bounds: all.length > 0 ? { first, last } : null
  }
}

/** Validates a range request that came over IPC. */
export function parseRangeRequest(v: unknown): RangeRequest {
  if (!v || typeof v !== 'object') return { kind: 'all' }
  const r = v as Record<string, unknown>
  const kind: RangeKind = r.kind === 'year' || r.kind === '30d' || r.kind === '7d' || r.kind === 'custom' ? r.kind : 'all'
  if (kind !== 'custom') return { kind }
  return { kind, from: typeof r.from === 'string' ? r.from.slice(0, 10) : undefined, to: typeof r.to === 'string' ? r.to.slice(0, 10) : undefined }
}

/** "2d 3h", "12h 5m", "45m", "30s": a compact listening-time label. */
export function formatListening(totalSeconds: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(totalSeconds) ? totalSeconds : 0))
  if (s < 60) return `${s}s`
  const minutes = Math.floor(s / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}
