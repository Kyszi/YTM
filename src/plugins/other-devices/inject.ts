/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Runs inside the YouTube Music page (main world, serialized with toString: self-contained) and fetches the account's
 * listening history with the page's own session. Returns the raw response for the main process to parse and VALIDATE
 * (the page is untrusted, so nothing it returns is used as is).
 *
 * Authentication, exactly as the web client does it:
 *  - cookie session: `Authorization: SAPISIDHASH <time>_<sha1(time SAPISID origin)>` plus X-Origin / X-Goog-AuthUser;
 *  - no cookie session (OAuth sign-in): no header is added here; the app attaches its bearer token to youtubei requests
 *    (it never adds one when a cookie session is present).
 */
export async function fetchHistory(allowBearer: boolean): Promise<{ status: number; loggedIn: boolean; body: string }> {
  const w = window as any
  const cfg = w.ytcfg
  const read = (key: string): any => {
    try {
      return cfg && typeof cfg.get === 'function' ? cfg.get(key) : undefined
    } catch {
      return undefined
    }
  }
  // An OAuth (device code) sign-in leaves the page itself "signed out" (LOGGED_IN false) while the app attaches a bearer
  // token to its API calls, so `allowBearer` (the app has such a session) must also count.
  const loggedIn = read('LOGGED_IN') === true || allowBearer === true
  if (!loggedIn) return { status: 0, loggedIn: false, body: '' }

  const apiKey = read('INNERTUBE_API_KEY')
  const context = read('INNERTUBE_CONTEXT')
  if (typeof apiKey !== 'string' || !context) return { status: 0, loggedIn: true, body: '' }

  const origin = location.origin
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-origin': origin, 'x-goog-authuser': String(read('SESSION_INDEX') || 0) }
  const cookie = /(?:^|;\s*)(?:__Secure-3PAPISID|SAPISID)=([^;]+)/.exec(document.cookie)
  if (cookie && w.crypto && w.crypto.subtle) {
    const time = Math.floor(Date.now() / 1000)
    const digest = await w.crypto.subtle.digest('SHA-1', new TextEncoder().encode(time + ' ' + cookie[1] + ' ' + origin))
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    headers['authorization'] = 'SAPISIDHASH ' + time + '_' + hex
  }

  const res = await fetch('/youtubei/v1/browse?prettyPrint=false&key=' + encodeURIComponent(apiKey), {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ context, browseId: 'FEmusic_history' })
  })
  const text = await res.text()
  // A history page is a few hundred KB at most; refuse to carry anything absurd across the process boundary.
  return { status: res.status, loggedIn: true, body: text.length > 1_500_000 ? '' : text }
}
