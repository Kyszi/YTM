import type { Cookie, Session } from 'electron'

/** Cookies that only exist while a Google account is signed in. */
const SESSION_COOKIES = new Set(['SID', '__Secure-3PSID', 'SAPISID', '__Secure-3PAPISID'])
const AUTH_DOMAIN = /(^|\.)(google|youtube)\.com$/

export function isSignInCookie(cookie: Pick<Cookie, 'name' | 'domain'>): boolean {
  return SESSION_COOKIES.has(cookie.name) && AUTH_DOMAIN.test((cookie.domain ?? '').replace(/^\./, ''))
}

/**
 * Calls `onSignedIn` when a Google sign-in cookie appears in the session while none was there before
 * (cookie import, a finished login, ...). The already-loaded music page was rendered signed-out and will
 * not notice on its own, so the caller reloads it.
 *
 * Cookie rotation / our own session-cookie promotion re-write existing cookies ("overwrite") and never
 * count as a new sign-in.
 */
export function watchSignIn(ses: Session, onSignedIn: (cookieName: string) => void): () => void {
  let signedIn = false

  const refresh = async (): Promise<void> => {
    signedIn = (await ses.cookies.get({})).some(isSignInCookie)
  }
  void refresh().catch(() => undefined)

  const listener = (_e: Electron.Event, cookie: Cookie, cause: string, removed: boolean): void => {
    if (!isSignInCookie(cookie) || cause === 'overwrite') return
    if (removed) {
      void refresh().catch(() => undefined)
      return
    }
    if (signedIn) return
    signedIn = true
    onSignedIn(cookie.name)
  }
  ses.cookies.on('changed', listener)
  return () => ses.cookies.removeListener('changed', listener)
}

/** Real Google web sign-in; `continue` brings the user back to YouTube Music once the session cookies exist. */
export const SIGN_IN_URL = 'https://accounts.google.com/ServiceLogin?continue=https://music.youtube.com/'

/** The sign-in flow is finished when the sign-in window lands back on music.youtube.com. */
export function isSignInLandingUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && u.hostname === 'music.youtube.com'
  } catch {
    return false
  }
}

/**
 * Google's "Couldn't sign you in - This browser or app may not be secure" page. It is reached by a redirect to
 * `accounts.google.com/v3/signin/rejected` (older flows: `.../deniedsigninrejected`).
 */
export function isSignInRejectedUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && u.hostname === 'accounts.google.com' && /(^|\/)(rejected|deniedsigninrejected)\/?$/.test(u.pathname)
  } catch {
    return false
  }
}

/** Hosts the sign-in window may show: Google / YouTube and their static asset hosts, https only. */
const SIGN_IN_HOSTS = /(^|\.)(google\.com|youtube\.com|gstatic\.com|googleusercontent\.com|googleapis\.com)$/

export function isSignInWindowUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && !u.username && !u.password && SIGN_IN_HOSTS.test(u.hostname)
  } catch {
    return false
  }
}

/** True when the cookie list contains a signed-in Google session. */
export function hasSignInCookie(cookies: readonly Pick<Cookie, 'name' | 'domain'>[]): boolean {
  return cookies.some(isSignInCookie)
}
