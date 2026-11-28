/**
 * "Other devices": what the account's listening history says was played most recently, and whether that looks like
 * something playing on another device (your phone) rather than on this PC.
 *
 * Why history: YouTube Music exposes NO signal for "another device is playing right now". Its web client only knows
 * about devices you actively connect to (Cast / TV pairing); your phone's player is never listed, and Electron has no
 * Cast media-router at all. The history shelf is the one account-wide record that includes plays from every device,
 * so it is used as an honest approximation: "last played elsewhere", marked "probably playing" only when the entry
 * appeared recently enough that the track can still be running.
 *
 * Everything here is pure (no Electron, no network, no clock) so it can be tested with fixtures.
 */

export interface HistoryItem {
  videoId: string
  title: string
  artist: string
  /** Track length in seconds, 0 when unknown. */
  durationSec: number
}

const VIDEO_ID = /^[\w-]{6,20}$/
const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** "3:45" or "1:02:03" to seconds; 0 for anything else. */
export function parseDuration(text: unknown): number {
  if (typeof text !== 'string') return 0
  const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(text.trim())
  if (!m) return 0
  const [h, min, sec] = [Number(m[1] ?? 0), Number(m[2]), Number(m[3])]
  if (sec > 59 || (m[1] !== undefined && min > 59)) return 0 // not a real clock value
  return h * 3600 + min * 60 + sec
}

/** Validates items that came from the web page (an untrusted source): strict ids, clean bounded text. */
export function sanitizeHistoryItems(raw: unknown): HistoryItem[] {
  if (!Array.isArray(raw)) return []
  const out: HistoryItem[] = []
  for (const item of raw.slice(0, 50)) {
    if (typeof item !== 'object' || item === null) continue
    const { videoId, title, artist, durationSec } = item as Record<string, unknown>
    if (typeof videoId !== 'string' || !VIDEO_ID.test(videoId)) continue
    const t = clean(title, 120)
    if (!t) continue
    const d = typeof durationSec === 'number' && Number.isFinite(durationSec) ? Math.min(86_400, Math.max(0, Math.round(durationSec))) : 0
    out.push({ videoId, title: t, artist: clean(artist, 120), durationSec: d })
  }
  return out
}

type Json = unknown
const isObj = (v: Json): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v)
const runsText = (node: Json): string => {
  if (!isObj(node) || !Array.isArray(node['runs'])) return ''
  return (node['runs'] as Json[]).map((r) => (isObj(r) && typeof r['text'] === 'string' ? r['text'] : '')).join('')
}

/** First watch endpoint's videoId anywhere inside `node` (bounded walk). */
function findVideoId(node: Json, depth = 0): string {
  if (depth > 8) return ''
  if (Array.isArray(node)) {
    for (const v of node) {
      const id = findVideoId(v, depth + 1)
      if (id) return id
    }
    return ''
  }
  if (!isObj(node)) return ''
  const watch = node['watchEndpoint']
  if (isObj(watch) && typeof watch['videoId'] === 'string') return watch['videoId']
  for (const key of Object.keys(node)) {
    const id = findVideoId(node[key], depth + 1)
    if (id) return id
  }
  return ''
}

/**
 * Items of the history browse response, newest first. Walks the document looking for list items instead of following a
 * fixed path, so a small layout change on YouTube's side does not silently break it.
 */
export function parseHistory(response: unknown, limit = 20): HistoryItem[] {
  const found: Record<string, Json>[] = []
  let visited = 0
  const walk = (node: Json, depth: number): void => {
    if (found.length >= limit || depth > 14 || ++visited > 40_000) return
    if (Array.isArray(node)) {
      for (const v of node) walk(v, depth + 1)
      return
    }
    if (!isObj(node)) return
    const item = node['musicResponsiveListItemRenderer']
    if (isObj(item)) {
      found.push(item)
      return
    }
    for (const key of Object.keys(node)) walk(node[key], depth + 1)
  }
  walk(response, 0)

  const out: HistoryItem[] = []
  for (const item of found) {
    const flex = Array.isArray(item['flexColumns']) ? (item['flexColumns'] as Json[]) : []
    const col = (i: number): string => {
      const c = flex[i]
      return isObj(c) && isObj(c['musicResponsiveListItemFlexColumnRenderer']) ? runsText((c['musicResponsiveListItemFlexColumnRenderer'] as Record<string, Json>)['text']) : ''
    }
    const playlistData = item['playlistItemData']
    const videoId = (isObj(playlistData) && typeof playlistData['videoId'] === 'string' ? playlistData['videoId'] : '') || findVideoId(item)
    const fixed = Array.isArray(item['fixedColumns']) ? (item['fixedColumns'] as Json[]) : []
    const fixedFirst = fixed[0]
    const durationText =
      isObj(fixedFirst) && isObj(fixedFirst['musicResponsiveListItemFixedColumnRenderer'])
        ? runsText((fixedFirst['musicResponsiveListItemFixedColumnRenderer'] as Record<string, Json>)['text'])
        : ''
    // The second column reads "Artist • Album • 3.4M plays": keep the part before the first bullet.
    const artist = col(1).split('•')[0]
    out.push(...sanitizeHistoryItems([{ videoId, title: col(0), artist, durationSec: parseDuration(durationText) }]))
  }
  return out
}

// ------------------------------------------------------------------------------------------ state

export type RemoteStatus = 'off' | 'signed-out' | 'idle' | 'empty' | 'elsewhere' | 'error'

export interface RemoteState {
  status: RemoteStatus
  item?: HistoryItem
  /** True when the newest entry appeared recently enough that the track can still be playing on the other device. */
  probablyPlaying?: boolean
  /** Seconds since this entry was first noticed (unknown for the entry that was already there at the first check). */
  seenSecondsAgo?: number | null
  checkedAt?: number
  message?: string
}

/** Margin on top of the track length before "probably playing" turns into plain "last played". */
const PLAYING_GRACE_MS = 45_000
const UNKNOWN_DURATION_S = 240

export class RemoteTracker {
  private lastLocalId = ''
  private lastId = ''
  private changedAt = 0 // 0 = unknown (it was already there when we first looked)
  private first = true
  private dismissed = ''

  /** A track started playing on THIS PC. */
  noteLocal(videoId: string): void {
    if (VIDEO_ID.test(videoId)) this.lastLocalId = videoId
  }

  /** The user closed the notice for this entry. */
  dismiss(videoId: string): void {
    this.dismissed = videoId
  }

  /** Feed a fresh history; returns what to show. */
  ingest(items: HistoryItem[], now: number): RemoteState {
    const top = items[0]
    if (!top) return { status: 'idle', checkedAt: now }
    if (top.videoId !== this.lastId) {
      // A different entry on top: it was played since the last look. The very first look only learns the baseline.
      this.changedAt = this.first ? 0 : now
      this.lastId = top.videoId
    }
    this.first = false
    // The newest entry is what this PC itself last played (or the user dismissed it): nothing to report.
    if (top.videoId === this.lastLocalId || top.videoId === this.dismissed) return { status: 'idle', checkedAt: now }
    const age = this.changedAt ? now - this.changedAt : null
    const length = (top.durationSec || UNKNOWN_DURATION_S) * 1000
    return {
      status: 'elsewhere',
      item: top,
      probablyPlaying: age !== null && age < length + PLAYING_GRACE_MS,
      seenSecondsAgo: age === null ? null : Math.round(age / 1000),
      checkedAt: now
    }
  }
}

export interface PollInputs {
  enabled: boolean
  /** Main window shown and not minimized (a hidden or tray-only app never polls). */
  windowVisible: boolean
  /** Something is playing on this PC: nothing to look for. */
  localPlaying: boolean
  pageReady: boolean
  now: number
  lastPollAt: number
  intervalMs: number
}

export function shouldPoll(i: PollInputs): boolean {
  return i.enabled && i.windowVisible && !i.localPlaying && i.pageReady && i.now - i.lastPollAt >= i.intervalMs
}

/** One-line description for the Settings card and tooltips. */
export function describeRemote(s: RemoteState): string {
  switch (s.status) {
    case 'off':
      return 'Off'
    case 'signed-out':
      return 'Sign in to YouTube Music to see what you played on other devices'
    case 'error':
      return s.message ? `Could not check: ${s.message}` : 'Could not check'
    case 'idle':
      return 'Nothing new on other devices'
    case 'empty':
      return 'YouTube Music returned no listening history'
    case 'elsewhere': {
      const what = s.item ? `${s.item.title}${s.item.artist ? ' - ' + s.item.artist : ''}` : ''
      return `${s.probablyPlaying ? 'Probably playing' : 'Last played'} on another device: ${what}`
    }
  }
}

/** The "why" and "what now" under the one-line state: shown in Settings so an empty result is never a mystery. */
export function hintRemote(s: RemoteState): string {
  switch (s.status) {
    case 'off':
      return ''
    case 'signed-out':
      return 'Sign in under Settings > Account, Backup & Diagnostics, then press Check now.'
    case 'error':
      return 'It retries by itself, or press Check now. If it keeps failing, sign out and back in.'
    case 'empty':
      return 'This happens when watch history is paused or cleared for your Google account (myactivity.google.com > YouTube History), or when nothing was played recently. Play something on your phone for about 30 seconds, then press Check now.'
    case 'idle':
      return 'The newest entry in your history is what this PC played (or one you dismissed). Play something on your phone for about 30 seconds, then press Check now.'
    case 'elsewhere':
      return s.probablyPlaying
        ? 'It just showed up in your listening history. Press Continue on this PC to pick it up here (this starts it on the PC; it cannot pause or skip on your phone).'
        : 'It was already in your listening history, so it may not be playing now. You can still continue it here (this cannot control your phone).'
  }
}

/** Colour of the status line in Settings. */
export function toneRemote(s: RemoteState): 'ok' | 'warn' | 'error' | 'info' {
  switch (s.status) {
    case 'error':
      return 'error'
    case 'signed-out':
    case 'empty':
      return 'warn'
    case 'elsewhere':
      return 'ok'
    default:
      return 'info'
  }
}
