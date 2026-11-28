/* eslint-disable @typescript-eslint/no-explicit-any */

export interface HistoryProbe {
  status: number
  loggedIn: boolean
  body: string
  /** The YouTube Music page has not finished starting (no ytcfg / API key yet): not an error of the account. */
  notReady?: boolean
  /** Whether an Authorization header could be built (false = no SAPISID-family cookie was readable anywhere). */
  authed?: boolean
}

/**
 * Runs inside the YouTube Music page (main world, serialized with toString: self-contained) and fetches the account's
 * listening history with the page's own session. Returns the raw response for the main process to parse and VALIDATE
 * (the page is untrusted, so nothing it returns is used as is).
 *
 * Authentication, exactly as the web client does it: the session cookies ride along (`credentials: include`), and
 * `Authorization: SAPISIDHASH <t>_<sha1(t SAPISID origin)> SAPISID1PHASH ... SAPISID3PHASH ...` proves them.
 * The SAPISID-family values come from `document.cookie` and, when the page cannot read them (cookies that were
 * imported or stored as HttpOnly), from `cookies`, which the main process read out of the session store.
 */
export async function fetchHistory(cookies?: Record<string, string>): Promise<HistoryProbe> {
  const w = window as any
  const cfg = w.ytcfg
  if (!cfg || typeof cfg.get !== 'function') return { status: 0, loggedIn: false, body: '', notReady: true }
  const read = (key: string): any => {
    try {
      return cfg.get(key)
    } catch {
      return undefined
    }
  }
  const apiKey = read('INNERTUBE_API_KEY')
  const context = read('INNERTUBE_CONTEXT')
  if (typeof apiKey !== 'string' || !context) return { status: 0, loggedIn: false, body: '', notReady: true }
  const loggedIn = read('LOGGED_IN') === true
  if (!loggedIn) return { status: 0, loggedIn: false, body: '' }

  const origin = location.origin
  const client = context && context.client ? context.client : {}
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-origin': origin,
    'x-goog-authuser': String(read('SESSION_INDEX') || 0),
    'x-youtube-client-name': String(read('INNERTUBE_CONTEXT_CLIENT_NAME') || 67),
    'x-youtube-client-version': String(client.clientVersion || read('INNERTUBE_CONTEXT_CLIENT_VERSION') || '')
  }
  if (typeof client.visitorData === 'string' && client.visitorData) headers['x-goog-visitor-id'] = client.visitorData

  const jar: Record<string, string> = {}
  for (const part of document.cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0) jar[part.slice(0, eq).trim()] = part.slice(eq + 1).trim()
  }
  if (cookies && typeof cookies === 'object') {
    for (const name of Object.keys(cookies)) if (!jar[name] && typeof cookies[name] === 'string') jar[name] = cookies[name]
  }
  const base = jar['SAPISID'] || jar['__Secure-3PAPISID'] || jar['__Secure-1PAPISID'] || ''
  let authed = false
  if (base && w.crypto && w.crypto.subtle) {
    const time = Math.floor(Date.now() / 1000)
    const sign = async (secret: string): Promise<string> => {
      const digest = await w.crypto.subtle.digest('SHA-1', new TextEncoder().encode(time + ' ' + secret + ' ' + origin))
      return (
        time +
        '_' +
        Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
      )
    }
    const parts = ['SAPISIDHASH ' + (await sign(base))]
    if (jar['__Secure-1PAPISID']) parts.push('SAPISID1PHASH ' + (await sign(jar['__Secure-1PAPISID'])))
    if (jar['__Secure-3PAPISID']) parts.push('SAPISID3PHASH ' + (await sign(jar['__Secure-3PAPISID'])))
    headers['authorization'] = parts.join(' ')
    authed = true
  }

  const res = await fetch('/youtubei/v1/browse?prettyPrint=false&key=' + encodeURIComponent(apiKey), {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ context, browseId: 'FEmusic_history' })
  })
  const text = await res.text()
  // A history page is a few hundred KB at most; refuse to carry anything absurd across the process boundary.
  return { status: res.status, loggedIn: true, body: text.length > 1_500_000 ? '' : text, authed }
}
