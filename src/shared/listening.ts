/**
 * Listening history: the record format, the "does this listen count" rule and the de-duplication used when old
 * history is merged in. Pure (no fs, no Electron), shared by main and tests.
 */

/** One counted listen. Stored as one JSON object per line on disk. */
export interface PlayRecord {
  videoId: string
  title: string
  artist: string
  /** Empty when unknown (Takeout history has no album). */
  album: string
  /** Cover art URL (https only), or '' when unknown. */
  thumbnail: string
  /** When the listen began (epoch ms). */
  playedAt: number
  /**
   * Seconds actually listened, measured live. `null` for imported plays: Google Takeout does not say how long a track
   * was played, so no figure is invented; the Recap labels (and optionally estimates) those minutes.
   */
  listenedSeconds: number | null
  /** The track's length in seconds (0 = unknown). Lets imported plays of a known track be estimated honestly. */
  duration: number
  source: 'live' | 'takeout'
}

/** A listen counts once the track has played this long (seconds) ... */
export const MIN_LISTEN_SECONDS = 30
/** ... or this share of its length, whichever comes first (so a 40 s interlude counts at 20 s, a 4 min song at 30 s). */
export const MIN_LISTEN_FRACTION = 0.5

export function listenThreshold(durationSeconds: number): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return MIN_LISTEN_SECONDS
  return Math.min(MIN_LISTEN_SECONDS, durationSeconds * MIN_LISTEN_FRACTION)
}

/** Two entries for one video this close together (ms) are the same listen reported by two sources. */
export const SAME_LISTEN_WINDOW_MS = 60_000

/**
 * The "have I already got this listen" index. Exact key = (videoId, second). On top of that, an imported play is also
 * a duplicate of a LIVE listen of the same video that started within SAME_LISTEN_WINDOW_MS: YouTube stamps its own
 * history a few seconds away from the moment this app saw playback begin, and without this tolerance importing
 * Takeout after using the app would count every recent song twice.
 */
export class PlayIndex {
  private exact = new Set<string>()
  private live = new Map<string, number[]>()

  private static key(videoId: string, playedAt: number): string {
    return `${videoId}|${Math.floor(playedAt / 1000)}`
  }

  add(r: Pick<PlayRecord, 'videoId' | 'playedAt' | 'source'>): void {
    this.exact.add(PlayIndex.key(r.videoId, r.playedAt))
    if (r.source === 'live') {
      const list = this.live.get(r.videoId)
      if (list) list.push(r.playedAt)
      else this.live.set(r.videoId, [r.playedAt])
    }
  }

  has(r: Pick<PlayRecord, 'videoId' | 'playedAt' | 'source'>): boolean {
    if (this.exact.has(PlayIndex.key(r.videoId, r.playedAt))) return true
    if (r.source !== 'takeout') return false
    const list = this.live.get(r.videoId)
    return !!list && list.some((t) => Math.abs(t - r.playedAt) <= SAME_LISTEN_WINDOW_MS)
  }
}

export interface MergeResult {
  /** Records that are new (to be appended). */
  added: PlayRecord[]
  /** Records that were already known (or repeated inside the import itself). */
  duplicates: number
}

/** Merges `incoming` into what is already stored. Re-importing the same file adds nothing. */
export function mergePlays(existing: Iterable<PlayRecord>, incoming: PlayRecord[]): MergeResult {
  const index = new PlayIndex()
  for (const r of existing) index.add(r)
  const added: PlayRecord[] = []
  let duplicates = 0
  for (const r of incoming) {
    if (index.has(r)) {
      duplicates++
      continue
    }
    index.add(r)
    added.push(r)
  }
  return { added, duplicates }
}

const VIDEO_ID = /^[\w-]{6,20}$/
const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** The only thumbnails kept are https URLs (they are shown in our own window, never fetched by main). */
export function cleanThumbnail(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''
  return s.length <= 400 && /^https:\/\//i.test(s) ? s : ''
}

/** Validates one stored line / object. Files on disk are not trusted: every field is re-checked. */
export function normalizePlay(raw: unknown): PlayRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const videoId = typeof r.videoId === 'string' && VIDEO_ID.test(r.videoId) ? r.videoId : ''
  const playedAt = typeof r.playedAt === 'number' && Number.isFinite(r.playedAt) ? Math.round(r.playedAt) : 0
  if (!videoId || playedAt <= 0) return null
  const source = r.source === 'takeout' ? 'takeout' : 'live'
  const listened = typeof r.listenedSeconds === 'number' && Number.isFinite(r.listenedSeconds) && r.listenedSeconds >= 0 ? Math.min(r.listenedSeconds, 86_400) : null
  const duration = typeof r.duration === 'number' && Number.isFinite(r.duration) && r.duration > 0 ? Math.min(r.duration, 86_400) : 0
  return {
    videoId,
    title: clean(r.title, 200) || 'Unknown title',
    artist: clean(r.artist, 200),
    album: clean(r.album, 200),
    thumbnail: cleanThumbnail(r.thumbnail),
    playedAt,
    // A live play always has a measured time; an old line without one is treated as imported-style (unknown).
    listenedSeconds: source === 'live' ? (listened ?? 0) : listened,
    duration,
    source
  }
}

/** Parses the JSON-lines history file text. Corrupt lines (a half-written last line after a crash) are skipped. */
export function parseHistoryLines(text: string): PlayRecord[] {
  const out: PlayRecord[] = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      const rec = normalizePlay(JSON.parse(t))
      if (rec) out.push(rec)
    } catch {
      /* skip */
    }
  }
  return out
}

export function serializePlay(r: PlayRecord): string {
  return JSON.stringify(r) + '\n'
}
