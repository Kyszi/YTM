import type { WebContents } from 'electron'
import { YTM_URL } from '../../shared/constants'
import { openExternalSafe } from '../security/external'
import { isFirstPartyUrl } from '../security/validators'

// Sign-in hosts only (NOT every *.google.com: support.google.com etc. stay in the normal view).
const AUTH_HOST = /^(accounts\.google\.com|accounts\.youtube\.com|myaccount\.google\.com|gds\.google\.com)$/

export function isYtmUrl(url: string): boolean {
  try {
    return new URL(url).hostname === 'music.youtube.com'
  } catch {
    return false
  }
}

export function isGoogleAuthUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && AUTH_HOST.test(u.hostname)
  } catch {
    return false
  }
}

export interface NavigationGuardOptions {
  /** A Google sign-in URL was requested (link, redirect or window.open): start the real-browser sign-in. */
  onGoogleAuth: (url: string) => void
}

/**
 * - Any Google OAuth / sign-in navigation of the music view (the "Sign in" buttons, a redirect, window.open) is
 *   cancelled and handed to the dedicated sign-in window, which shares this view's session. accounts.google.com
 *   never loads inside the music view itself.
 * - Other YouTube/Google popups navigate in place; everything else is handed
 *   to the user's default browser.
 */
export function installNavigationGuard(wc: WebContents, options: NavigationGuardOptions): void {
  wc.setWindowOpenHandler(({ url }) => {
    if (isGoogleAuthUrl(url)) {
      options.onGoogleAuth(url)
      return { action: 'deny' }
    }
    if (isYtmUrl(url) || isFirstPartyUrl(url)) {
      // Keep it in the main view instead of spawning a window.
      setImmediate(() => void wc.loadURL(url))
      return { action: 'deny' }
    }
    openExternalSafe(url) // https only; anything else is dropped
    return { action: 'deny' }
  })

  const onNavigate = (event: { preventDefault: () => void }, url: string): void => {
    if (isGoogleAuthUrl(url)) {
      event.preventDefault()
      options.onGoogleAuth(url)
      return
    }
    if (isFirstPartyUrl(url)) return
    if (url.startsWith('data:text/html')) return // our own offline page
    event.preventDefault()
    openExternalSafe(url)
  }
  // Electron 45 reports link clicks and script navigations (location.assign, which is what YouTube Music's sidebar
  // "Sign in" button does) ONLY through will-frame-navigate; will-navigate never fires for them. Keep both so older
  // Electron versions behave the same. Sub-frames (cookie-sync iframes etc.) are left alone: only the page itself matters.
  wc.on('will-navigate', (event, url) => onNavigate(event, url))
  wc.on('will-frame-navigate', (event) => {
    if (event.isMainFrame) onNavigate(event, event.url)
  })

  // Server-side redirects (e.g. music.youtube.com/sign-in -> accounts.google.com).
  wc.on('will-redirect', (event) => {
    if (!event.isMainFrame) return
    if (isGoogleAuthUrl(event.url)) {
      event.preventDefault()
      options.onGoogleAuth(event.url)
    } else if (!isFirstPartyUrl(event.url) && !event.url.startsWith('data:text/html')) {
      // A redirect must not be able to carry the music view off the allowlist.
      event.preventDefault()
      console.warn('[security] blocked redirect to a non-allowlisted host')
    }
  })
}

/**
 * Our own React pages never navigate and never open windows: anything that tries is blocked
 * (external https links go to the default browser).
 */
export function lockdownRenderer(wc: WebContents): void {
  wc.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (event, url) => {
    event.preventDefault()
    openExternalSafe(url)
  })
  wc.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame) return
    event.preventDefault()
    openExternalSafe(event.url)
  })
  wc.on('will-attach-webview', (event) => event.preventDefault())
}

export const DEFAULT_START_URL = YTM_URL
