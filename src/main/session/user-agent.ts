import type { Session, WebContents } from 'electron'

/**
 * Google blocks sign-in from embedded browsers ("This browser or app may not
 * be secure") by looking at the User-Agent, the Sec-CH-UA client hints and
 * navigator.userAgentData. We present a clean desktop Chrome everywhere.
 *
 * The Chrome major version is taken from the *actual* embedded Chromium, so
 * the claimed version always matches real behaviour and never goes stale.
 */

export function chromeMajor(version: string = process.versions.chrome): string {
  return version.split('.')[0] || '130'
}

export function buildChromeUserAgent(version: string = process.versions.chrome): string {
  // Chrome's reduced UA string pins the minor parts to 0.0.0.
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor(version)}.0.0.0 Safari/537.36`
}

export function buildClientHintHeaders(version: string = process.versions.chrome): Record<string, string> {
  const major = chromeMajor(version)
  // Real Chrome order: GREASE brand, Chromium, Google Chrome. No "Electron", no app name.
  return {
    'sec-ch-ua': `"Not_A Brand";v="24", "Chromium";v="${major}", "Google Chrome";v="${major}"`,
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    // Full list carries the EXACT Chromium version we are really running.
    'sec-ch-ua-full-version-list': `"Not_A Brand";v="24.0.0.0", "Chromium";v="${version}", "Google Chrome";v="${version}"`
  }
}

/** Shape of CDP `Emulation.setUserAgentOverride`.userAgentMetadata (used ONLY for the sign-in window). */
export function buildUserAgentMetadata(version: string = process.versions.chrome): Record<string, unknown> {
  const major = chromeMajor(version)
  return {
    brands: [
      { brand: 'Not_A Brand', version: '24' },
      { brand: 'Chromium', version: major },
      { brand: 'Google Chrome', version: major }
    ],
    fullVersionList: [
      { brand: 'Not_A Brand', version: '24.0.0.0' },
      { brand: 'Chromium', version },
      { brand: 'Google Chrome', version }
    ],
    fullVersion: version,
    platform: 'Windows',
    platformVersion: '10.0.0',
    architecture: 'x86',
    bitness: '64',
    model: '',
    mobile: false,
    wow64: false
  }
}

/** Remove any header (case-insensitive) that would reveal Electron or the app name. */
export function sanitizeRequestHeaders(
  headers: Record<string, string | string[]>,
  version: string = process.versions.chrome
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  const hints = buildClientHintHeaders(version)
  const hintKeys = new Set(Object.keys(hints))
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase()
    if (lower === 'user-agent' || hintKeys.has(lower)) continue
    out[key] = value
  }
  out['User-Agent'] = buildChromeUserAgent(version)
  for (const [k, v] of Object.entries(hints)) out[k] = v
  return out
}

const HEADER_FILTER_URLS = [
  '*://*.google.com/*',
  '*://*.youtube.com/*',
  '*://*.googleusercontent.com/*',
  '*://*.gstatic.com/*',
  '*://*.googleapis.com/*',
  '*://*.ytimg.com/*',
  '*://*.googlevideo.com/*'
]

/** Applies the clean UA + client hints to a session (default session and persist:ytm). */
export function applyUserAgentToSession(ses: Session): void {
  ses.setUserAgent(buildChromeUserAgent(), 'en-US,en')
  ses.webRequest.onBeforeSendHeaders({ urls: HEADER_FILTER_URLS }, (details, callback) => {
    callback({ requestHeaders: sanitizeRequestHeaders(details.requestHeaders) })
  })
}

/**
 * Per-contents UA. We deliberately do NOT attach the DevTools-protocol debugger
 * (Emulation.setUserAgentOverride): a permanently attached CDP client fights with the
 * real DevTools (F12) and shows up as an automation signal. The session-level UA +
 * onBeforeSendHeaders client hints cover the network side; the page-side
 * navigator.userAgentData is normalised by the preload (see preload/ytm-relay.ts).
 */
export function applyUserAgentToContents(wc: WebContents): void {
  wc.setUserAgent(buildChromeUserAgent())
}
