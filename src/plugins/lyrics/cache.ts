import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LyricLine, LyricWord } from '../../shared/types'

export type CachedStatus = 'synced' | 'plain' | 'none'

export interface CachedLyrics {
  v: 1
  savedAt: number
  status: CachedStatus
  source: 'lrclib' | 'ytm'
  lines: LyricLine[]
}

const KEY = /^[0-9a-f]{40}$/

/** Cache files are plain JSON on disk: re-validate every field instead of trusting the shape. */
export function normalizeLine(l: unknown): LyricLine | null {
  if (!l || typeof l !== 'object') return null
  const r = l as Record<string, unknown>
  if (typeof r.time !== 'number' || !Number.isFinite(r.time) || typeof r.text !== 'string') return null
  const line: LyricLine = { time: r.time, text: r.text.slice(0, 400) }
  if (typeof r.end === 'number' && Number.isFinite(r.end) && r.end > r.time) line.end = r.end
  if (Array.isArray(r.words)) {
    const words = r.words
      .slice(0, 200)
      .filter((w): w is LyricWord => !!w && typeof w.time === 'number' && Number.isFinite(w.time) && typeof w.text === 'string')
      .map((w) => ({ time: w.time, text: w.text.slice(0, 100) }))
    if (words.length > 0) line.words = words
  }
  return line
}
/** A "no lyrics found" answer is only trusted for a while: LRCLIB gains new entries daily. */
export const MISS_TTL_MS = 3 * 24 * 60 * 60 * 1000
export const MAX_ENTRIES = 2000
/** Size and age caps on top of the entry count: a long-lived profile stays small whatever the songs. */
export const MAX_CACHE_BYTES = 30 * 1024 * 1024
export const MAX_ENTRY_AGE_MS = 180 * 24 * 60 * 60 * 1000
const STALE_TMP_MS = 60 * 60 * 1000

/**
 * File-per-track cache in userData/lyrics-cache. Keys are SHA-1 hex (so a key can never
 * contain a path separator); corrupt or foreign files are ignored and replaced.
 */
export class LyricsCache {
  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now
  ) {
    mkdirSync(dir, { recursive: true })
    this.prune()
  }

  private file(key: string): string | null {
    return KEY.test(key) ? join(this.dir, `${key}.json`) : null
  }

  get(key: string): CachedLyrics | null {
    const file = this.file(key)
    if (!file) return null
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<CachedLyrics>
      if (data.v !== 1 || !Array.isArray(data.lines) || !['synced', 'plain', 'none'].includes(String(data.status))) return null
      if (typeof data.savedAt !== 'number') return null
      if (data.status === 'none' && this.now() - data.savedAt > MISS_TTL_MS) return null
      const lines = data.lines
        .slice(0, 2000)
        .map(normalizeLine)
        .filter((l): l is LyricLine => l !== null)
      return { v: 1, savedAt: data.savedAt, status: data.status as CachedStatus, source: data.source === 'ytm' ? 'ytm' : 'lrclib', lines }
    } catch {
      return null
    }
  }

  set(key: string, entry: Omit<CachedLyrics, 'v' | 'savedAt'>): void {
    const file = this.file(key)
    if (!file) return
    try {
      const tmp = `${file}.tmp`
      writeFileSync(tmp, JSON.stringify({ v: 1, savedAt: this.now(), ...entry } satisfies CachedLyrics), 'utf8')
      renameSync(tmp, file)
    } catch (err) {
      console.warn('[lyrics] cache write failed', err)
    }
  }

  /** Runs once, when the cache opens (app start): expired entries, stale temp files, then the oldest until count and size fit. */
  private prune(): void {
    try {
      const now = this.now()
      let entries: { n: string; t: number; size: number }[] = []
      for (const n of readdirSync(this.dir)) {
        const isEntry = /^[0-9a-f]{40}\.json$/.test(n)
        const isTmp = /^[0-9a-f]{40}\.json\.tmp$/.test(n)
        if (!isEntry && !isTmp) continue
        const st = statSync(join(this.dir, n))
        if (isTmp) {
          if (now - st.mtimeMs > STALE_TMP_MS) unlinkSync(join(this.dir, n)) // an interrupted write
        } else if (now - st.mtimeMs > MAX_ENTRY_AGE_MS) {
          unlinkSync(join(this.dir, n)) // not played in half a year
        } else entries.push({ n, t: st.mtimeMs, size: st.size })
      }
      entries = entries.sort((a, b) => b.t - a.t) // newest first
      let total = 0
      entries.forEach((e, i) => {
        total += e.size
        if (i >= MAX_ENTRIES || total > MAX_CACHE_BYTES) {
          unlinkSync(join(this.dir, e.n))
          total -= e.size
        }
      })
    } catch {
      /* best effort */
    }
  }
}
