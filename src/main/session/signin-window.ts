import { BrowserWindow } from 'electron'
import type { Session } from 'electron'
import { openExternalSafe } from '../security/external'
import { SIGN_IN_URL, hasSignInCookie, isSignInLandingUrl, isSignInWindowUrl } from './auth-handoff'
import { buildChromeUserAgent, buildUserAgentMetadata } from './user-agent'

export interface SignInWindowOptions {
  /** The SAME session as the music.youtube.com view (persist:ytm): the login cookies land where the player reads them. */
  session: Session
  parent?: BrowserWindow | null
  /** Called once the user is signed in, after the cookies were flushed to disk and the window was closed. */
  onSignedIn: () => void
}

let current: BrowserWindow | null = null

/**
 * Opens a real Google sign-in page in its own window that shares the music view's session. Google accepts it because
 * the window presents a clean desktop Chrome (UA, client hints and navigator.userAgentData, no "Electron"). As soon
 * as the flow lands back on music.youtube.com with session cookies, the window closes itself and `onSignedIn` runs.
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
  wc.setUserAgent(buildChromeUserAgent())

  // navigator.userAgentData (what Google's bot check reads) is normalised for this one short-lived window only.
  try {
    wc.debugger.attach('1.3')
    void wc.debugger
      .sendCommand('Emulation.setUserAgentOverride', {
        userAgent: buildChromeUserAgent(),
        acceptLanguage: 'en-US,en',
        platform: 'Win32',
        userAgentMetadata: buildUserAgentMetadata()
      })
      .catch(() => undefined)
  } catch {
    /* best effort: the session-level UA + client hints still apply */
  }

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

  wc.on('did-navigate', (_e, url) => void checkLanding(url))
  wc.on('did-redirect-navigation', (details) => {
    if (details.isMainFrame) void checkLanding(details.url)
  })
  wc.on('did-navigate-in-page', (_e, url, isMainFrame) => isMainFrame && void checkLanding(url))

  // Stay on Google / YouTube; any other link goes to the normal browser.
  wc.setWindowOpenHandler(({ url }) => {
    if (isSignInWindowUrl(url)) setImmediate(() => void wc.loadURL(url))
    else openExternalSafe(url)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (event, url) => {
    if (isSignInWindowUrl(url)) return
    event.preventDefault()
    openExternalSafe(url)
  })
  wc.on('will-attach-webview', (event) => event.preventDefault())

  win.on('closed', () => {
    if (current === win) current = null
    // closed by the user mid-flow: keep whatever cookies exist on disk
    if (!finished) void session.cookies.flushStore().catch(() => undefined)
  })

  void wc.loadURL(SIGN_IN_URL).catch(() => undefined)
  return win
}
