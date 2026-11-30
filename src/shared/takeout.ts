/**
 * Google Takeout "watch-history.json" -> listening records. Pure and defensive: the file is user-supplied and can be
 * huge, partly broken, or in an unexpected shape; nothing in it is trusted.
 *
 * A music entry looks like:
 *   { "header": "YouTube Music", "title": "Watched Song Name", "titleUrl": "https://music.youtube.com/watch?v=VIDEOID",
 *     "subtitles": [{ "name": "Artist - Topic", "url": "https://www.youtube.com/channel/..." }],
 *     "time": "2024-05-01T10:00:00.000Z", "products": ["YouTube"] }
 */
import type { PlayRecord } from './listening'

const VIDEO_ID = /^[\w-]{6,20}$/
/** Nothing in YouTube's history is older than the site itself. */
const EARLIEST = Date.UTC(2005, 0, 1)

export interface TakeoutParseResult {
  plays: PlayRecord[]
  /** Entries in the file (whatever their kind). */
  total: number
  /** Entries that were YouTube Music listens. */
  music: number
  /** Regular YouTube videos etc.: not music, left out on purpose. */
  skippedNotMusic: number
  /** Music-looking entries that could not be used (removed video, no time, bad id). */
  skippedInvalid: number
}

export type TakeoutParseError = { ok: false; error: string }
export type TakeoutParseOk = { ok: true } & TakeoutParseResult

/** "Watched Song" -> "Song". Only a LEADING "Watched " goes; a song actually called "Watched" is kept. */
export function cleanTakeoutTitle(title: unknown): string {
  const t = typeof title === 'string' ? title.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : ''
  const stripped = t.replace(/^Watched\s+/i, '').trim()
  return (stripped || t).slice(0, 200)
}

/** "Artist - Topic" -> "Artist" (YouTube's auto-generated artist channels carry the " - Topic" suffix). */
export function cleanTakeoutArtist(name: unknown): string {
  const t = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : ''
  return t.replace(/\s*-\s*Topic$/i, '').trim().slice(0, 200)
}

/** The video id out of a watch URL (`?v=`), or '' when the URL has none (a removed video has no URL at all). */
export function videoIdFromUrl(url: unknown): string {
  if (typeof url !== 'string' || url.length > 600) return ''
  try {
    const u = new URL(url)
    if (!/(^|\.)youtube\.com$/i.test(u.hostname) && u.hostname !== 'youtu.be') return ''
    const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : (u.searchParams.get('v') ?? '')
    return VIDEO_ID.test(id) ? id : ''
  } catch {
    return ''
  }
}

function isMusicEntry(e: Record<string, unknown>): boolean {
  if (e.header === 'YouTube Music') return true
  if (typeof e.titleUrl !== 'string') return false
  try {
    return new URL(e.titleUrl).hostname === 'music.youtube.com'
  } catch {
    return false
  }
}

/** `now` is injectable for tests; entries dated in the future (clock errors) are rejected. */
export function parseTakeoutHistory(text: string, now: number = Date.now()): TakeoutParseOk | TakeoutParseError {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const head = body.trimStart().slice(0, 1)
  if (head === '<') return { ok: false, error: 'That looks like the HTML export. In Google Takeout choose the JSON format for YouTube history, then pick watch-history.json.' }
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return { ok: false, error: 'That file is not valid JSON. Pick watch-history.json from Takeout/YouTube and YouTube Music/history/.' }
  }
  if (!Array.isArray(raw)) return { ok: false, error: 'This is not a Takeout watch history (expected a list of entries).' }

  const plays: PlayRecord[] = []
  let music = 0
  let skippedNotMusic = 0
  let skippedInvalid = 0
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      skippedInvalid++
      continue
    }
    const e = item as Record<string, unknown>
    if (!isMusicEntry(e)) {
      skippedNotMusic++
      continue
    }
    music++
    const videoId = videoIdFromUrl(e.titleUrl)
    const playedAt = typeof e.time === 'string' ? Date.parse(e.time) : NaN
    if (!videoId || !Number.isFinite(playedAt) || playedAt < EARLIEST || playedAt > now + 86_400_000) {
      skippedInvalid++
      continue
    }
    const subtitles = Array.isArray(e.subtitles) ? (e.subtitles as unknown[]) : []
    const first = subtitles[0] && typeof subtitles[0] === 'object' ? (subtitles[0] as Record<string, unknown>) : null
    plays.push({
      videoId,
      title: cleanTakeoutTitle(e.title) || 'Unknown title',
      artist: cleanTakeoutArtist(first?.name),
      album: '',
      thumbnail: '',
      playedAt: Math.round(playedAt),
      listenedSeconds: null,
      duration: 0,
      source: 'takeout'
    })
  }
  return { ok: true, plays, total: raw.length, music, skippedNotMusic, skippedInvalid }
}
