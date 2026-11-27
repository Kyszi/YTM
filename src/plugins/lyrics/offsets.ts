import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { clampOffset } from '../../shared/lyrics'

const KEY = /^[0-9a-f]{40}$/
export const MAX_OFFSET_ENTRIES = 5000

/**
 * Per-track lyric sync offsets (seconds; positive = lyrics later), persisted as one small JSON file in
 * userData. Keys are the lyrics cache keys (SHA-1 hex); an offset of 0 is "no offset" and is not stored.
 * Writes are debounced and atomic; a corrupt file simply reads as empty.
 */
export class OffsetStore {
  private data = new Map<string, number>()
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly file: string,
    private readonly debounceMs = 400
  ) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown
      if (raw && typeof raw === 'object') {
        for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
          const offset = clampOffset(Number(value))
          if (KEY.test(key) && typeof value === 'number' && offset !== 0) this.data.set(key, offset)
        }
      }
    } catch {
      /* first run or unreadable: start empty */
    }
  }

  get(key: string): number {
    return this.data.get(key) ?? 0
  }

  /** Stores the (clamped) offset; returns the value actually stored. Invalid keys are ignored. */
  set(key: string, offset: number): number {
    if (!KEY.test(key)) return 0
    const value = clampOffset(offset)
    this.data.delete(key) // re-insert so the most recently adjusted tracks are the last to be evicted
    if (value !== 0) {
      this.data.set(key, value)
      while (this.data.size > MAX_OFFSET_ENTRIES) this.data.delete(this.data.keys().next().value as string)
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), this.debounceMs)
    return value
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.data)), 'utf8')
      renameSync(tmp, this.file)
    } catch (err) {
      console.warn('[lyrics] could not save sync offsets', err)
    }
  }
}
