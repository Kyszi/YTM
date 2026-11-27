/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Dismisses YouTube Music's "Are you still listening? / Continue watching?" prompt
 * and keeps the page's "last active" clock fresh so it rarely appears at all.
 * Self-contained (serialized with toString, runs in the page's main world).
 */
export function polishBridge(pickConfirmIndex: (labels: string[]) => number, isStillListeningDialog: (text: string) => boolean): void {
  const w = window as any
  if (w.__ytmdPolish) {
    w.__ytmdPolish.enabled = true
    return
  }
  const state = { enabled: true }
  w.__ytmdPolish = state

  const dismiss = (): void => {
    if (!state.enabled) return
    // The idle prompt has its own element; plain confirm dialogs only count when their text says so.
    const candidates = Array.from(document.querySelectorAll('ytmusic-you-there-renderer, yt-confirm-dialog-renderer'))
    if (candidates.length === 0) return
    let handled = false
    for (const dialog of candidates) {
      const text = (dialog as HTMLElement).innerText || dialog.textContent || ''
      const isIdlePrompt = dialog.tagName.toLowerCase() === 'ytmusic-you-there-renderer' ? !/(another|other) device/i.test(text) : isStillListeningDialog(text)
      if (!isIdlePrompt) continue
      const buttons = Array.from(dialog.querySelectorAll('button, tp-yt-paper-button, yt-button-renderer')) as HTMLElement[]
      const index = pickConfirmIndex(buttons.map((b) => b.textContent || b.getAttribute('aria-label') || ''))
      const target = index >= 0 ? buttons[index] : buttons[0]
      if (target) {
        target.click()
        handled = true
      }
    }
    if (!handled) return
    // The prompt pauses playback; resume if that happened.
    setTimeout(() => {
      const v = document.querySelector('video') as HTMLVideoElement | null
      if (v && v.paused && !v.ended) void v.play().catch(() => undefined)
    }, 300)
  }

  // A 4 s check costs one querySelectorAll; the old MutationObserver on the whole document woke on every DOM change.
  setInterval(dismiss, 4000)

  // YouTube's idle detection reads window._lact (last activity timestamp).
  setInterval(() => {
    if (state.enabled) w._lact = Date.now()
  }, 30000)
}
