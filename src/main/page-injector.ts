import type { WebContents } from 'electron'
import { isYtmUrl } from './session/navigation-guard'
import type { WindowManager } from './windows/window-manager'

/** Source for an immediately-invoked, fully self-contained function (runs in the page's main world). */
export function iife(fn: () => void): string {
  return `(${fn.toString()})();`
}

/**
 * Runs `callback` for the YTM view now (if a YTM page is loaded) and again after
 * every full page load. Returns an unsubscribe function.
 */
export function whenYtmReady(windows: WindowManager, callback: (wc: WebContents) => void): () => void {
  const wc = windows.ytmContents()
  if (!wc) return () => undefined
  const run = (): void => {
    if (wc.isDestroyed() || !isYtmUrl(wc.getURL())) return
    try {
      callback(wc)
    } catch (err) {
      console.warn('[injector] callback failed', err)
    }
  }
  wc.on('dom-ready', run)
  if (!wc.isLoading() && wc.getURL()) run()
  return () => {
    if (!wc.isDestroyed()) wc.removeListener('dom-ready', run)
  }
}

/** Fire-and-forget execution in the page, swallowing navigation races. */
export function execInPage(wc: WebContents, code: string): void {
  if (wc.isDestroyed()) return
  wc.executeJavaScript(code, true).catch((err: unknown) => console.warn('[injector] exec failed', err))
}

/**
 * Like whenYtmReady, but for features that are not needed to paint the page (audio graph, lyrics, still-listening
 * dismissal, ...): the callback runs shortly AFTER the page finished loading, so their injections do not pile onto
 * the startup burst while YouTube Music is still booting. A new page load cancels a pending run.
 */
export function whenYtmSettled(windows: WindowManager, callback: (wc: WebContents) => void, delayMs = 1200): () => void {
  const wc = windows.ytmContents()
  if (!wc) return () => undefined
  let timer: NodeJS.Timeout | null = null
  const schedule = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      if (wc.isDestroyed() || !isYtmUrl(wc.getURL())) return
      try {
        callback(wc)
      } catch (err) {
        console.warn('[injector] deferred callback failed', err)
      }
    }, delayMs)
    timer.unref()
  }
  wc.on('did-finish-load', schedule)
  if (!wc.isLoading() && wc.getURL()) schedule()
  return () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!wc.isDestroyed()) wc.removeListener('did-finish-load', schedule)
  }
}
