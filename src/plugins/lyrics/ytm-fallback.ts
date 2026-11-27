/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LyricLine } from '../../shared/types'

/**
 * Fallback source: YouTube Music's own lyrics. Runs in the YTM page's main world (same-origin, with the
 * user's cookies) through the same InnerTube endpoints the app uses. Self-contained: serialized with
 * toString.
 *
 *  1. `next` finds the track's lyrics browse id (MPLY...).
 *  2. `browse` with the ANDROID_MUSIC client returns `timedLyricsModel.lyricsData.timedLyricsData`:
 *     [{ lyricLine, cueRange: { startTimeMilliseconds, endTimeMilliseconds } }]. Tracks without timing
 *     come back without `cueRange` (still useful as plain text).
 *  3. If that gave nothing, the regular web `browse` returns the static description-shelf text.
 *
 * Resolves `{ items, plain }`, both null when YouTube has no lyrics. The page is untrusted, so main
 * validates everything with `sanitizeYtmResult`.
 */
export async function ytmLyricsFetcher(videoId: string): Promise<{ items: unknown[] | null; plain: string | null } | null> {
  try {
    const cfg = (window as any).ytcfg
    const get = (k: string): any => (cfg && typeof cfg.get === 'function' ? cfg.get(k) : undefined)
    const context = get('INNERTUBE_CONTEXT')
    const key = get('INNERTUBE_API_KEY')
    if (!context) return null

    const call = async (path: string, body: Record<string, unknown>, ctx?: unknown): Promise<any> => {
      const url = '/youtubei/v1/' + path + '?prettyPrint=false' + (key ? '&key=' + encodeURIComponent(key) : '')
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ context: ctx || context, ...body })
      })
      return res.ok ? res.json() : null
    }

    const next = await call('next', { videoId, isAudioOnly: true })
    const tabs: any[] =
      next?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs ?? []
    const lyricsTab = tabs
      .map((t) => t && t.tabRenderer)
      .find((t) => t && t.endpoint && t.endpoint.browseEndpoint && String(t.endpoint.browseEndpoint.browseId).indexOf('MPLY') === 0)
    const browseId = lyricsTab && lyricsTab.endpoint.browseEndpoint.browseId
    if (!browseId) return null

    let items: unknown[] | null = null
    try {
      const android = { client: { clientName: 'ANDROID_MUSIC', clientVersion: '7.21.50', hl: 'en', gl: 'US' } }
      const timed = await call('browse', { browseId }, android)
      const data = timed?.contents?.elementRenderer?.newElement?.type?.componentType?.model?.timedLyricsModel?.lyricsData?.timedLyricsData
      if (Array.isArray(data) && data.length > 0) items = data.slice(0, 2000)
    } catch {
      /* fall through to the static text */
    }

    let plain: string | null = null
    const browse = await call('browse', { browseId })
    const shelf = browse?.contents?.sectionListRenderer?.contents?.[0]?.musicDescriptionShelfRenderer
    const runs: any[] = shelf?.description?.runs ?? []
    const text = runs.map((r) => (r && typeof r.text === 'string' ? r.text : '')).join('')
    if (text.trim()) plain = text

    return items || plain ? { items, plain } : null
  } catch {
    return null
  }
}

/** The page is untrusted: accept only a bounded string and strip control characters. */
export function sanitizeYtmLyrics(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').slice(0, 60_000).trim()
  return text.length > 0 ? text : null
}

export interface YtmLyrics {
  /** Time-synced lines (empty when YouTube has no timing for the track). */
  timed: LyricLine[]
  /** Static text (from the web endpoint, or the untimed android lines), or null. */
  plain: string | null
}

const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 400)

/**
 * Validates what the page returned. `items` count as timed lyrics only when most of them carry a numeric
 * `cueRange.startTimeMilliseconds`; they are then sorted and given an `end`. Otherwise their text is
 * offered as plain lyrics (unless the web endpoint already supplied some).
 */
export function sanitizeYtmResult(value: unknown): YtmLyrics {
  const empty: YtmLyrics = { timed: [], plain: null }
  if (!value || typeof value !== 'object') return empty
  const v = value as { items?: unknown; plain?: unknown }
  const webPlain = sanitizeYtmLyrics(v.plain)

  const parsed: { text: string; start: number | null; end: number | null }[] = []
  if (Array.isArray(v.items)) {
    for (const raw of v.items.slice(0, 2000)) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as { lyricLine?: unknown; cueRange?: { startTimeMilliseconds?: unknown; endTimeMilliseconds?: unknown } }
      if (typeof item.lyricLine !== 'string') continue
      const ms = (x: unknown): number | null => {
        const n = typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN
        return Number.isFinite(n) && n >= 0 ? n / 1000 : null
      }
      parsed.push({ text: clean(item.lyricLine), start: ms(item.cueRange?.startTimeMilliseconds), end: ms(item.cueRange?.endTimeMilliseconds) })
    }
  }

  const withTime = parsed.filter((p) => p.start !== null)
  if (parsed.length > 0 && withTime.length / parsed.length >= 0.8) {
    const timed = withTime
      .map((p): LyricLine => {
        const line: LyricLine = { time: p.start as number, text: p.text }
        if (p.end !== null && p.end > (p.start as number)) line.end = p.end
        return line
      })
      .sort((a, b) => a.time - b.time)
    return { timed, plain: webPlain }
  }

  const untimed = sanitizeYtmLyrics(parsed.map((p) => p.text).join('\n'))
  return { timed: [], plain: webPlain ?? untimed }
}
