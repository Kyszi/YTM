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
      if (v && v.paused && !v.ended) {
        const resumed = v.play() as Promise<void> | undefined
        if (resumed && typeof resumed.catch === 'function') void resumed.catch(() => undefined)
      }
    }, 300)
  }

  // Event driven. The idle prompt pauses playback, so a `pause` is the moment to look for it (twice, as the dialog
  // renders a beat later). While audio PLAYS, a slow 10 s fallback also checks and refreshes YouTube's activity clock
  // (window._lact, read by its idle detection). Paused or stopped, nothing is scheduled at all.
  let ticker: any = 0
  let beats = 0
  const tick = (): void => {
    if (!state.enabled) return
    dismiss()
    if (++beats % 3 === 0) w._lact = Date.now()
  }
  const arm = (): void => {
    if (!ticker) ticker = setInterval(tick, 10000)
  }
  const disarm = (): void => {
    if (ticker) clearInterval(ticker)
    ticker = 0
  }
  const onMedia = (e: Event): void => {
    const t = e.target as HTMLElement | null
    if (!t || t.tagName !== 'VIDEO') return
    if (e.type === 'play' || e.type === 'playing') {
      arm()
      return
    }
    disarm()
    if (e.type === 'pause') {
      setTimeout(dismiss, 400)
      setTimeout(dismiss, 2000)
    }
  }
  for (const name of ['play', 'playing', 'pause', 'ended', 'emptied']) document.addEventListener(name, onMedia, true)
  const current = document.querySelector('video') as HTMLVideoElement | null
  if (current && !current.paused) arm()
}
