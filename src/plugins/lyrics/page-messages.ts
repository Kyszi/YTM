import { clampOffset } from '../../shared/lyrics'

/** What the in-page Better Lyrics UI may tell main. Everything from the page is untrusted. */
export type LyricsPageMessage =
  | { type: 'offset'; key: string; offset: number }
  | { type: 'better'; value: boolean }
  | { type: 'viz'; value: boolean }

const KEY = /^[0-9a-f]{40}$/

/** Strict parser for the JSON string the page sends; null for anything unexpected. */
export function parseLyricsPageMessage(json: unknown): LyricsPageMessage | null {
  if (typeof json !== 'string' || json.length > 400) return null
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  if (m.type === 'offset') {
    if (typeof m.key !== 'string' || !KEY.test(m.key)) return null
    if (typeof m.offset !== 'number' || !Number.isFinite(m.offset)) return null
    return { type: 'offset', key: m.key, offset: clampOffset(m.offset) }
  }
  if (m.type === 'better' && typeof m.value === 'boolean') return { type: 'better', value: m.value }
  if (m.type === 'viz' && typeof m.value === 'boolean') return { type: 'viz', value: m.value }
  return null
}
