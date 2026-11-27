import type { Session } from 'electron'

/**
 * Backup sign-in path: import the user's own Google/YouTube session cookies (exported from the
 * browser they are already signed in with, e.g. via a cookie-export extension) into persist:ytm.
 *
 * Accepted formats: JSON array / `{ "cookies": [...] }` (Cookie-Editor, EditThisCookie, ...), Netscape
 * `cookies.txt`, and (no extension needed) the `Cookie:` header of a music.youtube.com request copied
 * from the browser's DevTools Network tab ("Copy as cURL" or "Copy request headers").
 * Everything is validated; only youtube.com / google.com cookies are accepted.
 */

export const MAX_COOKIE_IMPORT_BYTES = 512 * 1024
const MAX_COOKIES = 600

export interface ImportCookie {
  name: string
  value: string
  /** Host without leading dot. */
  host: string
  /** True when the cookie applies to subdomains (Domain attribute present). */
  domainCookie: boolean
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  /** Seconds since epoch; undefined = session cookie. */
  expirationDate?: number
}

export interface ParsedCookies {
  cookies: ImportCookie[]
  skipped: number
  error?: string
}

const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
// eslint-disable-next-line no-control-regex
const BAD_VALUE = /[\u0000-\u001f\u007f;\s]/
const ALLOWED_HOST = /(^|\.)(youtube|google)\.com$/
/** Any of these proves the export really contains a Google sign-in. */
const SESSION_COOKIES = new Set(['SID', 'SAPISID', 'APISID', 'HSID', 'SSID', '__Secure-1PSID', '__Secure-3PSID', '__Secure-1PAPISID', '__Secure-3PAPISID'])

export function hasGoogleSession(cookies: ImportCookie[]): boolean {
  return cookies.some((c) => SESSION_COOKIES.has(c.name))
}

function sameSiteOf(v: unknown): ImportCookie['sameSite'] {
  const s = typeof v === 'string' ? v.toLowerCase() : ''
  if (s === 'no_restriction' || s === 'none') return 'no_restriction'
  if (s === 'lax') return 'lax'
  if (s === 'strict') return 'strict'
  return 'unspecified'
}

function normalize(raw: {
  name: unknown
  value: unknown
  domain: unknown
  hostOnly?: unknown
  path?: unknown
  secure?: unknown
  httpOnly?: unknown
  sameSite?: unknown
  expires?: unknown
}, now: number): ImportCookie | null {
  if (typeof raw.name !== 'string' || typeof raw.value !== 'string' || typeof raw.domain !== 'string') return null
  const name = raw.name
  const value = raw.value
  if (!TOKEN.test(name) || name.length > 256 || value.length > 4096 || BAD_VALUE.test(value)) return null

  const rawDomain = raw.domain.trim().toLowerCase()
  const host = rawDomain.replace(/^\./, '')
  if (!/^[a-z0-9.-]+$/.test(host) || host.length > 253 || !ALLOWED_HOST.test(host)) return null
  const domainCookie = typeof raw.hostOnly === 'boolean' ? !raw.hostOnly : rawDomain.startsWith('.')

  const path = typeof raw.path === 'string' && raw.path.startsWith('/') && raw.path.length <= 512 && !/[\u0000-\u001f;]/.test(raw.path) ? raw.path : '/'

  let expirationDate: number | undefined
  if (typeof raw.expires === 'number' && Number.isFinite(raw.expires) && raw.expires > 0) {
    // Some exporters use milliseconds.
    expirationDate = raw.expires > 1e11 ? Math.floor(raw.expires / 1000) : Math.floor(raw.expires)
    if (expirationDate <= now) return null // already expired
  }

  const prefixed = name.startsWith('__Secure-') || name.startsWith('__Host-')
  const hostPrefix = name.startsWith('__Host-')
  return {
    name,
    value,
    host,
    domainCookie: hostPrefix ? false : domainCookie,
    path: hostPrefix ? '/' : path,
    secure: prefixed ? true : raw.secure !== false, // Google cookies are https-only
    httpOnly: raw.httpOnly === true,
    sameSite: sameSiteOf(raw.sameSite),
    ...(expirationDate !== undefined ? { expirationDate } : {})
  }
}

function parseJson(text: string, now: number): ParsedCookies {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { cookies: [], skipped: 0, error: 'That is not valid JSON.' }
  }
  const list = Array.isArray(data) ? data : data && typeof data === 'object' ? (data as { cookies?: unknown }).cookies : undefined
  if (!Array.isArray(list)) return { cookies: [], skipped: 0, error: 'Expected a JSON array of cookies.' }
  return parseCookieArray(list, now)
}

/** Validates a list of cookie-like objects (JSON import and the CDP browser sign-in share this). */
export function parseCookieArray(list: unknown[], now: number = Math.floor(Date.now() / 1000)): ParsedCookies {
  const cookies: ImportCookie[] = []
  let skipped = 0
  for (const item of list.slice(0, MAX_COOKIES)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      skipped++
      continue
    }
    const o = item as Record<string, unknown>
    const c = normalize(
      {
        name: o.name,
        value: o.value,
        domain: o.domain,
        hostOnly: o.hostOnly,
        path: o.path,
        secure: o.secure,
        httpOnly: o.httpOnly,
        sameSite: o.sameSite,
        expires: o.expirationDate ?? o.expires
      },
      now
    )
    if (c) cookies.push(c)
    else skipped++
  }
  skipped += Math.max(0, list.length - MAX_COOKIES)
  if (cookies.length === 0) return { cookies, skipped, error: 'No usable youtube.com / google.com cookies were found.' }
  return { cookies, skipped }
}

function parseNetscape(text: string, now: number): ParsedCookies {
  const cookies: ImportCookie[] = []
  let skipped = 0
  for (const rawLine of text.split(/\r?\n/).slice(0, MAX_COOKIES * 2)) {
    let line = rawLine.trim()
    if (!line) continue
    let httpOnly = false
    if (line.startsWith('#HttpOnly_')) {
      httpOnly = true
      line = line.slice('#HttpOnly_'.length)
    } else if (line.startsWith('#')) continue
    const f = line.split('\t')
    if (f.length < 7) {
      skipped++
      continue
    }
    const exp = Number(f[4])
    const c = normalize(
      {
        name: f[5],
        value: f.slice(6).join('\t'),
        domain: f[0],
        hostOnly: f[1]?.toUpperCase() === 'FALSE' && !f[0]?.startsWith('.') ? true : undefined,
        path: f[2],
        secure: f[3]?.toUpperCase() === 'TRUE',
        httpOnly,
        expires: exp > 0 ? exp : undefined
      },
      now
    )
    if (c) cookies.push(c)
    else skipped++
  }
  return { cookies: cookies.slice(0, MAX_COOKIES), skipped }
}

/** Cookies readable by page JavaScript on Google sites; everything else in a Cookie header is treated as HttpOnly. */
const JS_READABLE = new Set(['SAPISID', 'APISID', '__Secure-1PAPISID', '__Secure-3PAPISID', 'PREF', 'SOCS', 'CONSENT'])

/** Extracts the cookie string from a cURL command, a "Cookie: ..." header line, or a bare "a=b; c=d". */
export function extractCookieHeader(text: string): string | null {
  const t = text.replace(/\^(["^&|<>])/g, '$1') // Chrome's "Copy as cURL (cmd)" caret escapes
  const header = /(?:-H|--header)\s+(["'])\s*cookie\s*:\s*([^\n]*?)\1/i.exec(t)
  if (header) return header[2]
  const b = /(?:\s-b|\s--cookie)\s+(["'])([^\n]*?)\1/i.exec(t)
  if (b) return b[2]
  const line = /^\s*cookie\s*:\s*(.+)$/im.exec(t)
  if (line) return line[1]
  if (/^[^\s=;]+=[^\n]*$/.test(t.trim()) && !/^curl\b/i.test(t.trim())) return t.trim()
  return null
}

function parseCookieHeader(text: string, now: number): ParsedCookies {
  const header = extractCookieHeader(text)
  if (!header) {
    return { cookies: [], skipped: 0, error: 'Could not find any cookies in that text. Paste a JSON export, a cookies.txt, or the Cookie header / cURL command from DevTools.' }
  }
  const byName = new Map<string, Record<string, unknown>>()
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 1) continue
    const name = part.slice(0, i).trim()
    const value = part.slice(i + 1).trim().replace(/^"(.*)"$/, '$1')
    // A request header carries no attributes: the cookies apply to .youtube.com over https.
    byName.set(name, { name, value, domain: '.youtube.com', hostOnly: false, path: '/', secure: true, httpOnly: !JS_READABLE.has(name) })
  }
  return parseCookieArray([...byName.values()], now)
}

/** Parses pasted/imported text. Never throws. */
export function parseCookieImport(text: unknown, now: number = Math.floor(Date.now() / 1000)): ParsedCookies {
  if (typeof text !== 'string' || !text.trim()) return { cookies: [], skipped: 0, error: 'Paste your exported cookies first.' }
  if (text.length > MAX_COOKIE_IMPORT_BYTES) return { cookies: [], skipped: 0, error: 'That is too large to be a cookie export.' }
  const trimmed = text.trim().replace(/^﻿/, '')
  const parsed = trimmed.startsWith('[') || trimmed.startsWith('{') ? parseJson(trimmed, now) : trimmed.includes('\t') ? parseNetscape(trimmed, now) : parseCookieHeader(trimmed, now)
  if (parsed.error) return parsed
  if (parsed.cookies.length === 0) {
    return { ...parsed, error: 'No usable youtube.com / google.com cookies were found in that text.' }
  }
  return parsed
}

export interface ImportResult {
  ok: boolean
  imported: number
  skipped: number
  hasSession: boolean
  message: string
}

/** Writes validated cookies into the session. */
export async function importCookies(ses: Session, parsed: ParsedCookies): Promise<ImportResult> {
  if (parsed.error) return { ok: false, imported: 0, skipped: parsed.skipped, hasSession: false, message: parsed.error }
  let imported = 0
  let failed = 0
  for (const c of parsed.cookies) {
    try {
      await ses.cookies.set({
        url: `https://${c.host}${c.path}`,
        name: c.name,
        value: c.value,
        ...(c.domainCookie ? { domain: `.${c.host}` } : {}),
        path: c.path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        ...(c.expirationDate !== undefined ? { expirationDate: c.expirationDate } : {})
      })
      imported++
    } catch {
      failed++
    }
  }
  await ses.cookies.flushStore()
  const skipped = parsed.skipped + failed
  const hasSession = hasGoogleSession(parsed.cookies)
  const message =
    imported === 0
      ? 'No cookies could be imported.'
      : hasSession
        ? `Imported ${imported} cookies${skipped ? ` (${skipped} skipped)` : ''}. Reloading YouTube Music…`
        : `Imported ${imported} cookies, but none of them is a Google sign-in cookie (SID / __Secure-3PSID). Export the cookies of a page you are signed in on.`
  return { ok: imported > 0 && hasSession, imported, skipped, hasSession, message }
}
