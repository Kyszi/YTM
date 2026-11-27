import type { SettingValue } from '../../shared/types'

type Settings = Record<string, SettingValue>

export const SPEED_MIN = 0.5
export const SPEED_MAX = 2
export const FADE_MAX = 10

const num = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** What the in-page audio graph needs for loudness normalization and track-boundary fades. */
export function buildDynamics(s: Settings): { normalize: boolean; fadeSeconds: number } {
  return { normalize: s.normalize === true, fadeSeconds: Math.min(FADE_MAX, Math.max(0, Math.round(num(s.fadeSeconds, 0)))) }
}

/**
 * Playback speed config. Speed 1.0 means "hands off" (`active: false`), so YouTube Music's own speed menu
 * keeps working until the user actually picks a different speed here.
 */
export function buildPlayback(s: Settings): { rate: number; keepPitch: boolean; active: boolean } {
  const rate = Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, num(s.speed, 1))) * 100) / 100
  return { rate, keepPitch: s.keepPitch !== false, active: rate !== 1 }
}
