import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SecretBox } from '../security/secret-box'

/**
 * Google OAuth "device code" login (the "TV and limited input devices" flow).
 *
 * The user creates their own OAuth client of that type (3 steps, shown in Settings), the app shows an
 * 8-character code, the user approves it at https://www.google.com/device in their NORMAL browser, and
 * we poll the token endpoint. The refresh token (and client secret) are stored encrypted with Electron's
 * `safeStorage` (Windows DPAPI); we never fall back to plain text.
 *
 * No browser is launched by us with special flags, no cookies are read from any browser.
 */

export const DEVICE_VERIFICATION_URL = 'https://www.google.com/device'
export const DEVICE_CODE_URL = 'https://oauth2.googleapis.com/device/code'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
export const DEVICE_SCOPE = 'https://www.googleapis.com/auth/youtube'

export interface DeviceCodeInfo {
  userCode: string
  verificationUrl: string
  expiresIn: number
}

export interface DeviceAuthConfig {
  clientId: string
  hasSecret: boolean
  signedIn: boolean
  encryptionAvailable: boolean
}

export interface DeviceAuthResult {
  ok: boolean
  cancelled?: boolean
  message: string
}

// ---------------------------------------------------------------- pure helpers (unit-tested)
export const isClientId = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9]{6,20}-[a-z0-9]{6,60}\.apps\.googleusercontent\.com$/.test(v)
export const isClientSecret = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{10,120}$/.test(v)

export interface ParsedDeviceCode {
  deviceCode: string
  userCode: string
  intervalS: number
  expiresIn: number
}

export function parseDeviceCodeResponse(json: unknown): ParsedDeviceCode | null {
  if (!json || typeof json !== 'object') return null
  const o = json as Record<string, unknown>
  const deviceCode = o['device_code']
  const userCode = o['user_code']
  if (typeof deviceCode !== 'string' || deviceCode.length < 8 || deviceCode.length > 1024) return null
  if (typeof userCode !== 'string' || !/^[A-Za-z0-9-]{4,24}$/.test(userCode)) return null
  const interval = typeof o['interval'] === 'number' && Number.isFinite(o['interval']) ? o['interval'] : 5
  const expires = typeof o['expires_in'] === 'number' && Number.isFinite(o['expires_in']) ? o['expires_in'] : 900
  return {
    deviceCode,
    userCode,
    intervalS: Math.min(30, Math.max(3, Math.floor(interval))),
    expiresIn: Math.min(1800, Math.max(30, Math.floor(expires)))
  }
}

export type TokenOutcome =
  | { kind: 'token'; accessToken: string; expiresIn: number; refreshToken?: string }
  | { kind: 'pending' }
  | { kind: 'slow_down' }
  | { kind: 'denied' }
  | { kind: 'expired' }
  | { kind: 'error'; message: string }

/** Interprets a response of the token endpoint (device-code polling or refresh). */
export function classifyTokenResponse(json: unknown): TokenOutcome {
  if (!json || typeof json !== 'object') return { kind: 'error', message: 'Unexpected response from Google.' }
  const o = json as Record<string, unknown>
  if (typeof o['access_token'] === 'string' && o['access_token'].length > 0 && o['access_token'].length < 4096) {
    const expiresIn = typeof o['expires_in'] === 'number' && Number.isFinite(o['expires_in']) ? o['expires_in'] : 3600
    const refresh = typeof o['refresh_token'] === 'string' && o['refresh_token'].length < 4096 ? o['refresh_token'] : undefined
    return { kind: 'token', accessToken: o['access_token'], expiresIn, ...(refresh ? { refreshToken: refresh } : {}) }
  }
  switch (o['error']) {
    case 'authorization_pending':
      return { kind: 'pending' }
    case 'slow_down':
      return { kind: 'slow_down' }
    case 'access_denied':
      return { kind: 'denied' }
    case 'expired_token':
      return { kind: 'expired' }
    case 'invalid_client':
      return { kind: 'error', message: 'Google rejected the Client ID / Secret. Check them in the setup guide (client type must be "TVs and Limited Input devices").' }
    case 'invalid_grant':
      return { kind: 'error', message: 'The login is no longer valid. Please sign in again.' }
    default: {
      const description = typeof o['error_description'] === 'string' ? o['error_description'].slice(0, 200) : ''
      const code = typeof o['error'] === 'string' ? o['error'].slice(0, 60) : 'unknown_error'
      return { kind: 'error', message: `Google returned "${code}"${description ? `: ${description}` : ''}.` }
    }
  }
}

// ---------------------------------------------------------------- storage + flow
export type { SecretBox }

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; json(): Promise<unknown> }>

interface Stored {
  clientId?: string
  clientSecret?: string
  refreshToken?: string
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const form = (o: Record<string, string>): string => new URLSearchParams(o).toString()
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' }

export class DeviceAuth {
  private stored: Stored = {}
  private accessToken: { value: string; expiresAt: number } | null = null
  private refreshing: Promise<string | null> | null = null
  private pending: ParsedDeviceCode | null = null
  private cancelFlag = false
  private waiting: Promise<DeviceAuthResult> | null = null
  private available = false

  constructor(
    private readonly file: string,
    private readonly box: SecretBox,
    private readonly doFetch: FetchLike = (url, init) => fetch(url, init) as unknown as ReturnType<FetchLike>
  ) {}

  /** Loads the stored login. Await once (after the app is ready) before using the instance. */
  async init(): Promise<void> {
    this.available = await this.box.isAvailable().catch(() => false)
    await this.load()
  }

  private async load(): Promise<void> {
    try {
      if (!existsSync(this.file) || !this.available) return
      const parsed = JSON.parse(await this.box.decrypt(readFileSync(this.file))) as Stored
      if (parsed && typeof parsed === 'object') {
        this.stored = {
          ...(isClientId(parsed.clientId) ? { clientId: parsed.clientId } : {}),
          ...(isClientSecret(parsed.clientSecret) ? { clientSecret: parsed.clientSecret } : {}),
          ...(typeof parsed.refreshToken === 'string' ? { refreshToken: parsed.refreshToken } : {})
        }
      }
    } catch {
      this.stored = {} // unreadable (other Windows user / corrupted): start clean
    }
  }

  private async save(): Promise<void> {
    if (!this.available) throw new Error('Secure storage (Windows DPAPI) is not available, so nothing can be saved safely.')
    const encrypted = await this.box.encrypt(JSON.stringify(this.stored))
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, encrypted)
    renameSync(tmp, this.file)
  }

  getConfig(): DeviceAuthConfig {
    return {
      clientId: this.stored.clientId ?? '',
      hasSecret: !!this.stored.clientSecret,
      signedIn: !!this.stored.refreshToken,
      encryptionAvailable: this.available
    }
  }

  /** Empty `clientSecret` keeps the stored one. */
  async setConfig(clientId: unknown, clientSecret: unknown): Promise<{ ok: boolean; message?: string }> {
    if (!isClientId(clientId)) return { ok: false, message: 'That is not a valid Client ID (it ends with .apps.googleusercontent.com).' }
    const secret = clientSecret === '' ? this.stored.clientSecret : clientSecret
    if (!isClientSecret(secret)) return { ok: false, message: 'That is not a valid Client secret.' }
    if (!this.available) return { ok: false, message: 'Secure storage is not available on this PC, so credentials cannot be saved.' }
    const changed = clientId !== this.stored.clientId
    this.stored = { clientId, clientSecret: secret, ...(changed ? {} : { refreshToken: this.stored.refreshToken }) }
    if (changed) this.accessToken = null
    try {
      await this.save()
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Could not store the credentials securely.' }
    }
    return { ok: true }
  }

  /** Step 1: ask Google for a code to show to the user. */
  async start(): Promise<{ ok: true; info: DeviceCodeInfo } | { ok: false; message: string }> {
    const { clientId, clientSecret } = this.stored
    if (!clientId || !clientSecret) return { ok: false, message: 'Enter your OAuth Client ID and secret first.' }
    this.cancelFlag = false
    try {
      const res = await this.doFetch(DEVICE_CODE_URL, { method: 'POST', headers: FORM, body: form({ client_id: clientId, scope: DEVICE_SCOPE }) })
      const json = await res.json()
      const parsed = parseDeviceCodeResponse(json)
      if (!parsed) {
        const o = classifyTokenResponse(json)
        return { ok: false, message: o.kind === 'error' ? o.message : 'Google did not return a device code. Check the Client ID.' }
      }
      this.pending = parsed
      console.info(`[auth] device code issued (expires in ${parsed.expiresIn}s, polling every ${parsed.intervalS}s)`)
      return { ok: true, info: { userCode: parsed.userCode, verificationUrl: DEVICE_VERIFICATION_URL, expiresIn: parsed.expiresIn } }
    } catch {
      return { ok: false, message: 'Could not reach Google. Check your connection.' }
    }
  }

  /** Step 2: poll until the user approves (or denies / it expires / cancel()). */
  wait(): Promise<DeviceAuthResult> {
    if (!this.waiting) this.waiting = this.poll().finally(() => (this.waiting = null))
    return this.waiting
  }

  cancel(): void {
    this.cancelFlag = true
  }

  private async poll(): Promise<DeviceAuthResult> {
    const pending = this.pending
    const { clientId, clientSecret } = this.stored
    if (!pending || !clientId || !clientSecret) return { ok: false, message: 'Start the sign-in first.' }
    let interval = pending.intervalS
    const deadline = Date.now() + pending.expiresIn * 1000
    let failures = 0
    let lastKind = ''
    while (Date.now() < deadline) {
      await sleep(interval * 1000)
      if (this.cancelFlag) return { ok: false, cancelled: true, message: 'Sign-in cancelled.' }
      let outcome: TokenOutcome
      try {
        const res = await this.doFetch(TOKEN_URL, {
          method: 'POST',
          headers: FORM,
          body: form({
            client_id: clientId,
            client_secret: clientSecret,
            device_code: pending.deviceCode,
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
          })
        })
        outcome = classifyTokenResponse(await res.json())
        failures = 0
      } catch {
        if (++failures > 6) return { ok: false, message: 'Lost the connection to Google.' }
        continue
      }
      if (outcome.kind !== lastKind) console.info(`[auth] device poll: ${outcome.kind}`)
      lastKind = outcome.kind
      if (outcome.kind === 'pending') continue
      if (outcome.kind === 'slow_down') {
        interval = Math.min(60, interval + 5)
        continue
      }
      if (outcome.kind === 'denied') return { ok: false, message: 'The request was denied in the browser.' }
      if (outcome.kind === 'expired') return { ok: false, message: 'The code expired. Click Sign in to get a new one.' }
      if (outcome.kind === 'error') return { ok: false, message: outcome.message }
      if (!outcome.refreshToken) return { ok: false, message: 'Google did not issue a refresh token.' }
      try {
        this.stored = { ...this.stored, refreshToken: outcome.refreshToken }
        await this.save()
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : 'Could not store the login securely.' }
      }
      this.accessToken = { value: outcome.accessToken, expiresAt: Date.now() + outcome.expiresIn * 1000 }
      this.pending = null
      console.info('[auth] device login complete: refresh token stored, access token cached')
      return { ok: true, message: 'Signed in with a device code.' }
    }
    return { ok: false, message: 'The code expired. Click Sign in to get a new one.' }
  }

  /** A valid access token, refreshed automatically (null when not signed in or the refresh failed). */
  getAccessToken(): Promise<string | null> {
    const t = this.accessToken
    if (t && t.expiresAt - Date.now() > 60_000) return Promise.resolve(t.value)
    if (!this.stored.refreshToken || !this.stored.clientId || !this.stored.clientSecret) return Promise.resolve(null)
    if (!this.refreshing) this.refreshing = this.refresh().finally(() => (this.refreshing = null))
    return this.refreshing
  }

  private async refresh(): Promise<string | null> {
    const { clientId, clientSecret, refreshToken } = this.stored
    if (!clientId || !clientSecret || !refreshToken) return null
    try {
      const res = await this.doFetch(TOKEN_URL, {
        method: 'POST',
        headers: FORM,
        body: form({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' })
      })
      const outcome = classifyTokenResponse(await res.json())
      if (outcome.kind === 'token') {
        this.accessToken = { value: outcome.accessToken, expiresAt: Date.now() + outcome.expiresIn * 1000 }
        return outcome.accessToken
      }
      if (outcome.kind === 'error' && /no longer valid/.test(outcome.message)) {
        // Revoked on Google's side: forget it so the UI offers a fresh sign-in.
        this.stored = { ...this.stored, refreshToken: undefined }
        this.accessToken = null
        try {
          await this.save()
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* offline: try again on the next request */
    }
    return null
  }

  /** Forgets the login (and revokes the token at Google, best effort). Keeps the client id/secret. */
  async signOut(): Promise<void> {
    const token = this.stored.refreshToken
    this.cancelFlag = true
    this.accessToken = null
    this.stored = { ...this.stored, refreshToken: undefined }
    try {
      await this.save()
    } catch {
      try {
        rmSync(this.file, { force: true })
      } catch {
        /* ignore */
      }
    }
    if (token) {
      try {
        await this.doFetch(REVOKE_URL, { method: 'POST', headers: FORM, body: form({ token }) })
      } catch {
        /* best effort */
      }
    }
  }
}
