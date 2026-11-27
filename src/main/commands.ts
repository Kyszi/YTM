import type { CommandInfo } from '../shared/types'

export interface RegisteredCommand {
  id: string
  title: string
  group: string
  keywords?: string
  /** `arg` is free text typed into the palette (only passed to commands that use it, already cleaned). */
  run(arg?: string): void | Promise<void>
}

export const COMMAND_ID = /^[a-z0-9][a-z0-9:._-]{0,79}$/

/** Everything the Ctrl+K palette can do. Plugins add/remove their own entries while enabled. */
export class CommandRegistry {
  private entries = new Map<string, RegisteredCommand>()
  private refreshers = new Set<() => void | Promise<void>>()

  /**
   * Registers a function that refreshes dynamic entries (library playlists, audio outputs) right before the
   * palette lists commands. Returns an unsubscribe function.
   */
  onBeforeList(refresh: () => void | Promise<void>): () => void {
    this.refreshers.add(refresh)
    return () => this.refreshers.delete(refresh)
  }

  /** Runs every refresher, giving slow ones at most `timeoutMs` so the palette never hangs. Failures are ignored. */
  async refresh(timeoutMs = 400): Promise<void> {
    const runs = [...this.refreshers].map(async (fn) => {
      try {
        await fn()
      } catch (err) {
        console.warn('[commands] refresh failed', err)
      }
    })
    await Promise.race([Promise.all(runs), new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))])
  }

  /** Registers commands (invalid ids are ignored); returns a function that removes exactly these. */
  register(commands: RegisteredCommand[]): () => void {
    const added: RegisteredCommand[] = []
    for (const c of commands) {
      if (!COMMAND_ID.test(c.id) || !c.title.trim()) continue
      this.entries.set(c.id, c)
      added.push(c)
    }
    return () => {
      for (const c of added) if (this.entries.get(c.id) === c) this.entries.delete(c.id)
    }
  }

  list(): CommandInfo[] {
    return [...this.entries.values()].map((c) => ({
      id: c.id,
      title: c.title,
      group: c.group,
      keywords: c.keywords ?? ''
    }))
  }

  /** Runs a command by id. Unknown ids are ignored. Errors are logged, never thrown to the UI. */
  async run(id: string, arg?: string): Promise<boolean> {
    if (typeof id !== 'string' || !COMMAND_ID.test(id)) return false
    const cmd = this.entries.get(id)
    if (!cmd) return false
    try {
      await cmd.run(arg)
      return true
    } catch (err) {
      console.warn('[commands] failed:', id, err)
      return false
    }
  }
}
