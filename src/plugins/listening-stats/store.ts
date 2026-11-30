import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, statSync, unlinkSync } from 'node:fs'
import { appendFile, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { cleanThumbnail, mergePlays, parseHistoryLines, serializePlay } from '../../shared/listening'
import type { PlayRecord } from '../../shared/listening'

/** Above this the history file is not read into memory in one go (a runaway or foreign file); ~1.5 million listens. */
export const MAX_HISTORY_BYTES = 400 * 1024 * 1024

/**
 * The listening history: one JSON object per line in userData/listening-history.jsonl.
 *
 * Why a plain append-only file: a counted listen is one small append, nothing is held in memory between events, and a
 * crash can at worst damage the last line (which the reader skips). The file is only read when the Recap is opened or a
 * history import runs, so idle cost is zero. (No native SQLite module: it would have to be rebuilt for Electron.)
 */
export class PlayStore {
  constructor(readonly file: string) {}

  /** After a crash the last line can be cut short; a new record must start on a fresh line or it would be lost with it. */
  private lineBreakIfNeeded(): string {
    const size = this.size()
    if (size === 0) return ''
    const fd = openSync(this.file, 'r')
    try {
      const last = Buffer.alloc(1)
      readSync(fd, last, 0, 1, size - 1)
      return last[0] === 0x0a ? '' : '\n'
    } finally {
      closeSync(fd)
    }
  }

  /** Appends one live listen. Synchronous on purpose: a listen is written at most every few minutes, and this keeps it safe at quit. */
  append(play: PlayRecord): void {
    mkdirSync(dirname(this.file), { recursive: true })
    appendFileSync(this.file, this.lineBreakIfNeeded() + serializePlay({ ...play, thumbnail: cleanThumbnail(play.thumbnail) }), 'utf8')
  }

  size(): number {
    try {
      return statSync(this.file).size
    } catch {
      return 0
    }
  }

  async readAll(): Promise<PlayRecord[]> {
    if (!existsSync(this.file)) return []
    if (this.size() > MAX_HISTORY_BYTES) throw new Error('The listening history file is unexpectedly large; not loading it.')
    return parseHistoryLines(await readFile(this.file, 'utf8'))
  }

  /** Merges imported plays with what is stored (see mergePlays) and appends only the new ones. Re-running adds nothing. */
  async importPlays(incoming: PlayRecord[]): Promise<{ added: number; duplicates: number }> {
    const { added, duplicates } = mergePlays(await this.readAll(), incoming)
    if (added.length > 0) {
      mkdirSync(dirname(this.file), { recursive: true })
      await appendFile(this.file, this.lineBreakIfNeeded() + added.map(serializePlay).join(''), 'utf8')
    }
    return { added: added.length, duplicates }
  }

  clear(): void {
    try {
      unlinkSync(this.file)
    } catch {
      /* nothing to delete */
    }
  }
}
