import type { LyricLine, LyricWord } from './types'

/*
 * Pure lyric timing helpers.
 *
 * `findActiveIndex`, `lyricTime`, `clampOffset`, `formatOffset` and `wordProgress` are ALSO shipped into
 * the YouTube page (serialized with Function#toString by the Better Lyrics bridge), so each of them must
 * stay fully self-contained: no imports, no calls to other helpers in this file.
 * tests/better-lyrics.test.ts re-evaluates their source text to guard that.
 */

/** Index of the line being sung at `time` (last line with start <= time), or -1 before the first. */
export function findActiveIndex(lines: readonly LyricLine[], time: number): number {
  let lo = 0
  let hi = lines.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= time) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}

/** Largest sync offset the UI allows, in seconds (either direction). */
export const MAX_OFFSET = 10

/**
 * Offset convention: a POSITIVE offset makes the lyrics appear LATER (use it when they show up too early),
 * a negative one earlier. Result is rounded to 10 ms and limited to +-10 s; garbage becomes 0.
 */
export function clampOffset(value: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.round(Math.max(-10, Math.min(10, n)) * 100) / 100
}

/** Position inside the lyric timeline for a given media position and offset. */
export function lyricTime(mediaTime: number, offset: number): number {
  return mediaTime - offset
}

/** "+0.5s", "0.0s", "-1.2s" (true minus sign). */
export function formatOffset(value: number): string {
  const n = Math.round((Number.isFinite(value) ? value : 0) * 10) / 10
  if (n === 0) return '0.0s'
  return (n > 0 ? '+' : '−') + Math.abs(n).toFixed(1) + 's'
}

/** 0..1 fill amount of a word that is sung from `start` to `end` at time `t`. */
export function wordProgress(start: number, end: number, t: number): number {
  if (t <= start) return 0
  if (!(end > start) || t >= end) return 1
  return (t - start) / (end - start)
}

/**
 * Where playback "is" right after the user jumped to a lyric line. The player takes a moment to apply a seek, and
 * until it does it keeps reporting the OLD position, so a highlight driven by it would snap straight back to the
 * old line (and drag the auto-scroll with it). `hold` is `{ target, at }` (media seconds, a monotonic ms stamp) as
 * set by the click; the result says which position to trust and whether the hold is still needed. It lets go once
 * the player reports a position close to where the target should be by now, or after 2 s (a seek that never lands).
 */
export function heldTime(hold: { target: number; at: number } | null, reported: number, now: number, playing: boolean): { time: number; held: boolean } {
  if (!hold || !Number.isFinite(hold.target) || !Number.isFinite(hold.at)) return { time: reported, held: false }
  const elapsed = Math.max(0, now - hold.at)
  const expected = hold.target + (playing ? elapsed / 1000 : 0)
  if (elapsed >= 2000 || (Number.isFinite(reported) && Math.abs(reported - expected) <= 0.75)) return { time: reported, held: false }
  return { time: expected, held: true }
}

// ---------------------------------------------------------------------------------------------
// Main-process only below (never serialized into the page)
// ---------------------------------------------------------------------------------------------

const CJK = '\\u3040-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff\\uac00-\\ud7af'
const TOKEN = new RegExp(`[${CJK}][\\u3000-\\u303f\\s]*|[^\\s${CJK}]+\\s*`, 'g')

/** Rough singing time of a line from its length (used to cap how long a sweep may take). */
export function estimateDuration(text: string): number {
  return Math.max(0.8, text.trim().length * 0.075 + 0.4)
}

/**
 * When the line stops being sung. Source-provided `end` wins (never past the next line). Otherwise the
 * gap to the next line, but never more than 1.5x the estimated singing time, so a line followed by an
 * instrumental break does not sweep for 20 seconds.
 */
export function lineEnd(line: LyricLine, nextStart: number | null): number {
  const next = nextStart !== null && nextStart > line.time ? nextStart : Infinity
  if (typeof line.end === 'number' && line.end > line.time) return Math.min(line.end, next)
  const cap = estimateDuration(line.text) * 1.5
  const gap = next - line.time
  return line.time + Math.max(0.4, Math.min(gap, cap))
}

/** Spreads `start..end` over the words of `text`, weighted by length. Returns [] for blank text. */
export function synthesizeWords(text: string, start: number, end: number): LyricWord[] {
  const tokens = text.trim().match(TOKEN) ?? []
  if (tokens.length === 0) return []
  const weights = tokens.map((t) => Math.max(1, t.trim().length) + 0.5)
  const total = weights.reduce((a, b) => a + b, 0)
  const span = Math.max(0.1, end - start)
  const words: LyricWord[] = []
  let at = start
  tokens.forEach((token, i) => {
    words.push({ time: Math.round(at * 1000) / 1000, text: token })
    at += (weights[i] / total) * span
  })
  return words
}

/**
 * Display-ready lines for the Better Lyrics view: every non-blank synced line gets `end` and `words`.
 * Real word timing is kept (sorted, never before the line start); line-only lyrics get estimated words
 * (`synthetic: true`) so the sweep still looks right. Unsynced lines pass through untouched.
 */
export function prepareLines(lines: readonly LyricLine[]): LyricLine[] {
  return lines.map((line, i) => {
    if (line.time < 0) return { time: line.time, text: line.text }
    const next = i + 1 < lines.length ? lines[i + 1].time : null
    const end = lineEnd(line, next)
    if (!line.text.trim()) return { time: line.time, text: '', end }

    const real = (line.words ?? [])
      .filter((w) => w && Number.isFinite(w.time) && typeof w.text === 'string' && w.text !== '')
      .map((w) => ({ time: Math.max(0, w.time), text: w.text }))
      .sort((a, b) => a.time - b.time)
    if (real.length > 0) {
      // A word-timed line may legitimately run past the estimate; trust the last tag if it extends further.
      const lastStart = real[real.length - 1].time
      return { time: line.time, text: line.text, end: Math.max(end, lastStart + 0.2), words: real }
    }
    return { time: line.time, text: line.text, end, words: synthesizeWords(line.text, line.time, end), synthetic: true }
  })
}
