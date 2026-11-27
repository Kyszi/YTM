import type { SettingValue } from '../../shared/types'

const num = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback
}

export interface PageConfig {
  better: boolean
  wordAnimation: boolean
  /** 0.7 .. 1.6 */
  fontScale: number
  /** px, 0 .. 6 */
  blur: number
  /** 2 .. 14 (higher = snappier) */
  scrollSpeed: number
  /** seconds, -2 .. +2 */
  globalOffset: number
  theaterViz: boolean
}

/** The Better Lyrics options as the in-page UI wants them (clamped; stored values are never trusted). */
export function buildPageConfig(s: Record<string, SettingValue>): PageConfig {
  return {
    better: s.betterMode !== false,
    wordAnimation: s.wordAnimation !== false,
    fontScale: Math.round(num(s.lyricsFont, 70, 160, 100)) / 100,
    blur: num(s.blur, 0, 6, 1.5),
    scrollSpeed: num(s.scrollSpeed, 2, 14, 7),
    globalOffset: Math.round(num(s.globalOffset, -2, 2, 0) * 100) / 100,
    theaterViz: s.theaterViz !== false
  }
}
