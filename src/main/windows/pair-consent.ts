import type { PairPrompt } from '../../shared/types'

/**
 * The yes/no question "may this device control playback?". Pure state (the window code is injected) so every way of
 * answering it can be tested. The rule is simple and strict: ONLY an explicit allow for the current request resolves
 * true. Everything else (closing the panel, a new request replacing it, a timeout, a wrong or stale id, any answer that
 * is not literally `true`) resolves false.
 */
export interface PairConsentDeps {
  /** Brings the question in front of the user. */
  show(): void
  /** Takes it away again (called after every answer). */
  hide(): void
  newId(): string
}

interface Pending {
  prompt: PairPrompt
  resolve(allow: boolean): void
  timer: ReturnType<typeof setTimeout>
}

export class PairConsent {
  private pending: Pending | null = null

  constructor(private readonly deps: PairConsentDeps) {}

  /** The question currently on screen, if any. */
  current(): PairPrompt | null {
    return this.pending?.prompt ?? null
  }

  ask(info: { client: string; code: string }, timeoutMs = 60_000): Promise<boolean> {
    this.settle(false) // a newer request replaces an unanswered one
    return new Promise<boolean>((resolve) => {
      const prompt: PairPrompt = { id: this.deps.newId(), client: info.client, code: info.code }
      const timer = setTimeout(() => this.settle(false), timeoutMs)
      this.pending = { prompt, resolve, timer }
      this.deps.show()
    })
  }

  /** The panel's answer. Only the current request's id counts; only the boolean `true` allows. */
  answer(id: unknown, allow: unknown): void {
    if (!this.pending || id !== this.pending.prompt.id) return
    this.settle(allow === true)
  }

  /** The panel was closed (Esc, click outside, close button, window closed): that is a denial. */
  cancel(): void {
    this.settle(false)
  }

  private settle(allow: boolean): void {
    const pending = this.pending
    if (!pending) return
    this.pending = null
    clearTimeout(pending.timer)
    pending.resolve(allow)
    this.deps.hide()
  }
}
