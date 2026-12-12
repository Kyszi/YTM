/**
 * Isolated-world preload for the music.youtube.com WebContentsView ONLY. Google sign-in never
 * happens in this view: it opens in its own window (see session/signin-window.ts).
 *
 *  1. Injects the player bridge into the page's MAIN world.
 *  2. Relays the bridge's state events (CustomEvent with a JSON string) to main.
 *  3. Provides a minimal `window.chrome` so the page looks like desktop Chrome.
 *
 * Sandboxed preloads can only require 'electron', so everything is bundled.
 */
import { ipcRenderer, webFrame } from 'electron'
import { mediaDevicesPatch } from './inject/media-devices-patch'
import { uaDataPatch } from './inject/ua-patch'
import { playerBridge } from './inject/ytm-player-bridge'

// NOTE: keep in sync with src/shared/constants.ts (IPC.ytmState / PAGE_EVENT_STATE). Not imported on purpose:
// a shared import would make the bundler emit a separate chunk, and sandboxed preloads must be one file
// (tests/preload-constants.test.ts guards this).
const IPC_YTM_STATE = 'ytm:state'
const PAGE_EVENT_STATE = '__ytmd:state'
const IPC_YTM_EDITING = 'ytm:editing'
const IPC_YTM_LYRICS = 'ytm:lyrics'
const PAGE_EVENT_LYRICS = '__ytmd:lyrics'
const IPC_YTM_ACTION = 'ytm:action'
const PAGE_EVENT_ACTION = '__ytmd:action'

const host = location.hostname

// Electron has no `window.chrome`; Google's sign-in and some YT scripts probe it.
if (/(^|\.)(google|youtube)\.com$/.test(host)) {
  void webFrame.executeJavaScript(`(${uaDataPatch.toString()})(${JSON.stringify(process.versions.chrome)});`)
  void webFrame.executeJavaScript(`(() => {
    try {
      if (!window.chrome) {
        Object.defineProperty(window, 'chrome', {
          value: { runtime: {}, app: {}, csi() { return {} }, loadTimes() { return {} } },
          configurable: true, writable: true
        })
      }
    } catch (e) {}
  })();`)
}

if (host === 'music.youtube.com') {
  // First, before any page script: the page's own device enumeration would start Chromium's video-capture service.
  void webFrame.executeJavaScript(`(${mediaDevicesPatch.toString()})();`)
  void webFrame.executeJavaScript(`(${playerBridge.toString()})();`)

  // Is a text field focused? (composedPath reaches into YTM's shadow-DOM search box.)
  let editing = false
  const report = (): void => {
    const target = (document.activeElement as HTMLElement | null) ?? null
    let el: Element | null = target
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement
    const now = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable)
    if (now !== editing) {
      editing = now
      ipcRenderer.send(IPC_YTM_EDITING, now)
    }
  }
  document.addEventListener('focusin', report, true)
  document.addEventListener('focusout', () => setTimeout(report, 0), true)

  // Player-bar quick buttons -> main (a fixed whitelist of action names; main validates).
  window.addEventListener(PAGE_EVENT_ACTION, (event) => {
    const detail = (event as CustomEvent<unknown>).detail
    if (typeof detail === 'string' && detail.length < 64) ipcRenderer.send(IPC_YTM_ACTION, detail)
  })

  // Better Lyrics UI -> main (per-track sync offset, Better/Native switch). Main validates strictly.
  window.addEventListener(PAGE_EVENT_LYRICS, (event) => {
    const detail = (event as CustomEvent<unknown>).detail
    if (typeof detail === 'string' && detail.length < 400) ipcRenderer.send(IPC_YTM_LYRICS, detail)
  })

  window.addEventListener(PAGE_EVENT_STATE, (event) => {
    const detail = (event as CustomEvent<unknown>).detail
    if (typeof detail === 'string') ipcRenderer.send(IPC_YTM_STATE, detail)
  })

  // Memory release in the background. Browsing YouTube Music leaves every thumbnail and response of earlier pages in
  // Blink's in-memory cache. Once the window has been hidden (tray, minimized) with nothing playing for a minute, that
  // cache is dropped: what is still on screen stays (it is in use), the rest is refilled from the disk cache if it is
  // ever needed again. Nothing runs while the window is visible or music plays, and it happens once per hidden spell.
  let releaseTimer: ReturnType<typeof setTimeout> | null = null
  let released = false
  const isPlaying = (): boolean => {
    const v = document.querySelector('video') as HTMLVideoElement | null
    return !!v && !v.paused && !v.ended
  }
  const armRelease = (): void => {
    if (releaseTimer) clearTimeout(releaseTimer)
    releaseTimer = null
    if (!document.hidden) {
      released = false
      return
    }
    if (released || isPlaying()) return
    releaseTimer = setTimeout(() => {
      releaseTimer = null
      if (!document.hidden || isPlaying()) return
      released = true
      try {
        webFrame.clearCache()
      } catch {
        /* best effort */
      }
    }, 60_000)
  }
  document.addEventListener('visibilitychange', armRelease)
  // Media events do not bubble: capture them on the document, for whichever <video> the page uses.
  for (const name of ['play', 'pause', 'ended']) document.addEventListener(name, armRelease, true)
}
