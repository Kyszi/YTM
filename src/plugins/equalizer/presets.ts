import type { SettingValue } from '../../shared/types'

export const BAND_LABELS = ['31 Hz', '62 Hz', '125 Hz', '250 Hz', '500 Hz', '1 kHz', '2 kHz', '4 kHz', '8 kHz', '16 kHz']
export const BAND_COUNT = BAND_LABELS.length
export const MAX_GAIN = 12

export interface EqPreset {
  label: string
  /** dB per band, 31 Hz .. 16 kHz. */
  bands: number[]
  /** Low-shelf boost in dB. */
  bass: number
}

export const EQ_PRESETS: Record<string, EqPreset> = {
  flat: { label: 'Flat', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bass: 0 },
  'bass-boost': { label: 'Bass boost', bands: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0], bass: 6 },
  electronic: { label: 'Electronic / Dubstep', bands: [6, 5, 2, 0, -2, 1, 1, 3, 4, 5], bass: 4 },
  'hip-hop': { label: 'Hip-Hop', bands: [5, 5, 3, 1, -1, -1, 1, 1, 2, 2], bass: 4 },
  vocal: { label: 'Vocal', bands: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1], bass: 0 },
  'late-night': { label: 'Late night', bands: [-2, -1, 0, 1, 1, 0, -1, -2, -3, -4], bass: 0 },
  'treble-boost': { label: 'Treble boost', bands: [0, 0, 0, 0, 0, 1, 3, 5, 6, 7], bass: 0 },
  rock: { label: 'Rock', bands: [5, 4, 2, -1, -2, -1, 2, 4, 5, 5], bass: 2 },
  loudness: { label: 'Loudness', bands: [6, 4, 0, 0, -1, 0, -1, 0, 3, 5], bass: 3 }
}

/** Presets that make most sense with the loudness normalizer on (quiet listening). */
export const PRESETS_WANTING_NORMALIZER = ['late-night']

export const bandKeys = BAND_LABELS.map((_, i) => `band${i}`)

const clampGain = (n: unknown): number => {
  const v = typeof n === 'number' ? n : Number(n)
  return Number.isFinite(v) ? Math.max(-MAX_GAIN, Math.min(MAX_GAIN, v)) : 0
}

/** The 10 band gains out of a flat settings object (missing / invalid -> 0, clamped to +-12 dB). */
export function bandsOf(s: Record<string, SettingValue>): number[] {
  return bandKeys.map((k) => clampGain(s[k]))
}

export function matchesPreset(s: Record<string, SettingValue>, p: EqPreset): boolean {
  return bandsOf(s).every((v, i) => v === p.bands[i]) && Number(s.bassBoost) === p.bass
}

/** The settings patch that applies a preset, or null for unknown ids / "custom". */
export function presetPatch(id: string): Record<string, SettingValue> | null {
  const preset = EQ_PRESETS[id]
  if (!preset) return null
  const patch: Record<string, SettingValue> = { bassBoost: preset.bass }
  bandKeys.forEach((k, i) => (patch[k] = preset.bands[i]))
  return patch
}

/** Name of the preset whose values equal the current settings, or 'custom'. */
export function detectPreset(s: Record<string, SettingValue>): string {
  for (const [id, preset] of Object.entries(EQ_PRESETS)) if (matchesPreset(s, preset)) return id
  return 'custom'
}
