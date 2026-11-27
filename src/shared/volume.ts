/**
 * Volume normalization math.
 *
 * Single scale everywhere: integers 0..100. Reads, writes, up/down steps,
 * the REST API, the WebSocket feed and the Stream Deck plugin all use it.
 * (Pear Desktop mixed scales between GET and POST; we never convert anywhere
 * except at the very edge, via the helpers below.)
 */

export const VOLUME_MIN = 0
export const VOLUME_MAX = 100
export const DEFAULT_VOLUME_STEP = 5

/** Clamp + round any numeric input to an integer in 0..100. Non-finite -> fallback. */
export function clampVolume(value: unknown, fallback = 0): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return clampVolume(fallback, 0)
  return Math.min(VOLUME_MAX, Math.max(VOLUME_MIN, Math.round(n)))
}

/** Validate a step (1..100 integer). Returns null when invalid; undefined -> default. */
export function parseStep(value: unknown): number | null {
  if (value === undefined || value === null) return DEFAULT_VOLUME_STEP
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  const step = Math.round(n)
  if (step < 1 || step > VOLUME_MAX) return null
  return step
}

export function volumeUp(current: number, step: number = DEFAULT_VOLUME_STEP): number {
  return clampVolume(clampVolume(current) + Math.abs(step))
}

export function volumeDown(current: number, step: number = DEFAULT_VOLUME_STEP): number {
  return clampVolume(clampVolume(current) - Math.abs(step))
}

/** 0..1 float (e.g. HTMLMediaElement.volume) -> 0..100 int. */
export function fromUnit(unit: number): number {
  return clampVolume(unit * 100)
}

/** 0..100 int -> 0..1 float. */
export function toUnit(volume: number): number {
  return clampVolume(volume) / 100
}

/**
 * Mute bookkeeping that never loses the previous volume.
 * `muted=true` keeps `volume` untouched (the player keeps its level while muted);
 * unmuting a player that sits at 0 restores the last audible level.
 */
export interface MuteMemory {
  lastAudible: number
}

export function rememberAudible(memory: MuteMemory, volume: number): void {
  const v = clampVolume(volume)
  if (v > 0) memory.lastAudible = v
}

export function volumeToRestoreOnUnmute(memory: MuteMemory, currentVolume: number): number {
  const v = clampVolume(currentVolume)
  return v > 0 ? v : clampVolume(memory.lastAudible, 50) || 50
}
