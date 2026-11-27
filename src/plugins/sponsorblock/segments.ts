import { createHash } from 'node:crypto'

export const SPONSORBLOCK_API = 'https://sponsor.ajay.app/api/skipSegments'

/** Setting key -> SponsorBlock category. `music_offtopic` is the "non-music section" category. */
export const CATEGORIES = {
  nonMusic: 'music_offtopic',
  intro: 'intro',
  outro: 'outro',
  sponsor: 'sponsor',
  selfPromo: 'selfpromo',
  interaction: 'interaction'
} as const

export interface Segment {
  start: number
  end: number
  category: string
}

/** The privacy-preserving lookup: only the first 4 hex chars of sha256(videoId) are ever sent. */
export function hashPrefix(videoId: string): string {
  return createHash('sha256').update(videoId).digest('hex').slice(0, 4)
}

/** Categories switched on in the settings, in a stable order. */
export function enabledCategories(settings: Record<string, string | number | boolean>): string[] {
  return Object.entries(CATEGORIES)
    .filter(([key]) => settings[key] === true)
    .map(([, category]) => category)
}

export function lookupUrl(videoId: string, categories: string[]): string {
  const query = new URLSearchParams({ categories: JSON.stringify(categories), actionTypes: JSON.stringify(['skip']) })
  return `${SPONSORBLOCK_API}/${hashPrefix(videoId)}?${query.toString()}`
}

/**
 * Pulls this video's skip segments out of the hash-prefix response (which lists every video sharing the
 * prefix). Untrusted input: wrong shapes are ignored, times must be sane, overlapping segments merge.
 */
export function parseSegments(json: unknown, videoId: string, categories: string[], duration = 0): Segment[] {
  if (!Array.isArray(json)) return []
  const found: Segment[] = []
  for (const entry of json) {
    if (!entry || typeof entry !== 'object' || (entry as { videoID?: unknown }).videoID !== videoId) continue
    const list = (entry as { segments?: unknown }).segments
    if (!Array.isArray(list)) continue
    for (const raw of list.slice(0, 200)) {
      const seg = raw as { segment?: unknown; category?: unknown; actionType?: unknown }
      if (!Array.isArray(seg.segment) || seg.segment.length !== 2) continue
      const [start, end] = seg.segment as unknown[]
      const category = typeof seg.category === 'string' ? seg.category : ''
      if (!categories.includes(category)) continue
      if (seg.actionType !== undefined && seg.actionType !== 'skip') continue
      if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) continue
      if (start < 0 || end <= start || end - start < 0.5) continue
      if (duration > 0 && start >= duration) continue
      found.push({ start, end: duration > 0 ? Math.min(end, duration) : end, category })
    }
  }
  return mergeSegments(found)
}

export function mergeSegments(segments: Segment[]): Segment[] {
  const sorted = [...segments].sort((a, b) => a.start - b.start)
  const out: Segment[] = []
  for (const seg of sorted) {
    const last = out[out.length - 1]
    if (last && seg.start <= last.end + 0.25) last.end = Math.max(last.end, seg.end)
    else out.push({ ...seg })
  }
  return out
}

/**
 * Where to seek when playback is at `time`, or null. A segment is skipped once playback is inside it (with a
 * small lead-in), unless it is about to end anyway; the target stops just short of the track end so the
 * next song is not cut off by seeking past the duration.
 */
export function skipTarget(segments: readonly Segment[], time: number, duration = 0): number | null {
  for (const seg of segments) {
    if (time >= seg.start - 0.05 && time < seg.end - 0.3) {
      const target = duration > 0 ? Math.min(seg.end, duration - 0.2) : seg.end
      return target > time ? target : null
    }
  }
  return null
}
