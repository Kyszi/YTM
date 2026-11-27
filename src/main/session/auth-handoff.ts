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
