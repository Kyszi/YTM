import { BrowserWindow } from 'electron'
import type { Session } from 'electron'
import { openExternalSafe } from '../security/external'
import { SIGN_IN_URL, hasSignInCookie, isSignInLandingUrl, isSignInRejectedUrl, isSignInWindowUrl } from './auth-handoff'
import { setContentsUaMode, signInModeOrder, userAgentForMode } from './user-agent'
import type { SignInUaMode } from './user-agent'

export interface SignInWindowOptions {
  /** The SAME session as the music.youtube.com view (persist:ytm): the login cookies land where the player reads them. */
  session: Session
  parent?: BrowserWindow | null
  /** Absolute path of the sign-in preload (out/preload/signin.js). */
  preload: string
  /** Called once the user is signed in, after the cookies were flushed to disk and the window was closed. */
  onSignedIn: () => void
  /** Google rejected every browser identity we can present ("This browser or app may not be secure"). */
  onUnavailable?: () => void
}

let current: BrowserWindow | null = null

/**
 * Opens a real Google sign-in page in its own window that shares the music view's session. As soon as the flow lands
 * back on music.youtube.com with session cookies, the window closes itself and `onSignedIn` runs.
 *
 * Google refuses sign-in from embedded browsers ("Couldn't sign you in - This browser or app may not be secure") and
 * what it accepts changes over time, so the window tries identities in order (see `signInModeOrder`) and, when Google
 * answers with its rejection page, silently restarts the flow with the next one. Each identity is internally
 * consistent: User-Agent, client hints (sent by the network layer) and navigator.* (patched by the preload) all agree,
 * and the Chrome identity always uses the REAL Chromium version (`process.versions.chrome`). No "Electron" token, no app
 * name, no debugger, no automation flags.
 */
export function openSignInWindow(options: SignInWindowOptions): BrowserWindow {
  if (current && !current.isDestroyed()) {
    if (current.isMinimized()) current.restore()
    current.focus()
    return current
  }

  const { session } = options
  const win = new BrowserWindow({
    width: 520,
    height: 720,
    minWidth: 420,
    minHeight: 560,
    parent: options.parent && !options.parent.isDestroyed() ? options.parent : undefined,
    title: 'Sign in to Google',
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      session, // exactly the persist:ytm session of the music view
      preload: options.preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false
    }
  })
  current = win
  win.removeMenu()
  const wc = win.webContents
  const contentsId = wc.id

  const modes = signInModeOrder(process.env.YTMD_SIGNIN_UA)
  let attempt = 0
  let rejectionHandledFor = -1

  const applyMode = (mode: SignInUaMode): void => {
    setContentsUaMode(contentsId, mode) // request headers (see applyUserAgentToSession)
    wc.setUserAgent(userAgentForMode(mode)) // navigator.userAgent; the preload keys the rest of navigator.* off it
    console.info(`[auth] sign-in window identity: ${mode}`)
  }
  applyMode(modes[attempt])

  let finished = false
  let checking = false

  const finish = async (): Promise<void> => {
    if (finished) return
    finished = true
    await session.cookies.flushStore().catch(() => undefined)
    if (!win.isDestroyed()) win.close()
    options.onSignedIn()
  }

  /** Landed on music.youtube.com: done as soon as a session cookie exists (they can lag the redirect by a moment). */
  const checkLanding = async (url: string): Promise<void> => {
    if (finished || checking || !isSignInLandingUrl(url)) return
    checking = true
    try {
      for (let i = 0; i < 20 && !finished && !win.isDestroyed(); i++) {
        if (hasSignInCookie(await session.cookies.get({}).catch(() => []))) return void (await finish())
        await new Promise((r) => setTimeout(r, 500))
      }
    } finally {
      checking = false
    }
  }

  /** Google served its "may not be secure" page: restart the flow with the next identity, or give up loudly. */
  const checkRejected = (url: string): void => {
    if (finished || win.isDestroyed() || !isSignInRejectedUrl(url) || rejectionHandledFor === attempt) return
    rejectionHandledFor = attempt
    console.warn(`[auth] Google rejected the "${modes[attempt]}" sign-in identity`)
    if (attempt + 1 < modes.length) {
      attempt++
      applyMode(modes[attempt])
      void wc.loadURL(SIGN_IN_URL).catch(() => undefined)
    } else {
      options.onUnavailable?.()
    }
  }

  const onUrl = (url: string): void => {
    void checkLanding(url)
    checkRejected(url)
  }
  wc.on('did-navigate', (_e, url) => onUrl(url))
  wc.on('did-redirect-navigation', (details) => {
    if (details.isMainFrame) onUrl(details.url)
  })
  // Google's sign-in is a single-page app: the rejection page is usually reached by a history change.
  wc.on('did-navigate-in-page', (_e, url, isMainFrame) => isMainFrame && onUrl(url))

  // Stay on Google / YouTube; any other link goes to the normal browser.
  wc.setWindowOpenHandler(({ url }) => {
    if (isSignInWindowUrl(url)) setImmediate(() => void wc.loadURL(url))
    else openExternalSafe(url)
    return { action: 'deny' }
  })
  // Electron 45 reports navigations (links, location changes) through will-frame-navigate; will-navigate no longer fires.
  wc.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame || isSignInWindowUrl(event.url)) return
    event.preventDefault()
    openExternalSafe(event.url)
  })
  wc.on('will-attach-webview', (event) => event.preventDefault())

  win.on('closed', () => {
    setContentsUaMode(contentsId, null)
    if (current === win) current = null
    // closed by the user mid-flow: keep whatever cookies exist on disk
    if (!finished) void session.cookies.flushStore().catch(() => undefined)
  })

  void wc.loadURL(SIGN_IN_URL).catch(() => undefined)
  return win
}
