import { EventEmitter } from 'node:events'
import type { ConnectionSettings, YtmClient } from './client'
import { protectSecret } from './dpapi'

/**
 * Plugin side of one-click pairing. Runs in the plugin worker (plain Node), because the Property Inspector is a
 * browser page and the app's API refuses any request that carries an Origin header.
 *
 *   1. POST /pair/request  -> YTM Desktop shows "Allow Elgato Stream Deck to control playback?" with a code
 *   2. poll /pair/status   -> the answer, plus the token exactly once if (and only if) the user clicked Allow
 *   3. the token is protected with Windows DPAPI and stored in Stream Deck's global settings
 *
 * The token is never put in a URL or a log line.
 */

export type PairState = 'unpaired' | 'offline' | 'waiting' | 'connected' | 'denied' | 'rejected'

export interface PairView {
  state: PairState
  /** Confirmation code shown in the app's prompt; matching it proves the prompt belongs to this request. */
  code?: string
  /** True when the stored token is DPAPI-protected. */
  encrypted?: boolean
  message?: string
}

export interface SettingsIO {
  get(): Promise<ConnectionSettings & Record<string, unknown>>
  set(settings: ConnectionSettings & Record<string, unknown>): Promise<void>
}

export interface PairingDeps {
  ytm: YtmClient
  io: SettingsIO
  fetch?: typeof fetch
  protect?: (plain: string) => Promise<string | null>
  /** Poll interval of the status check; tests shorten it. */
  pollMs?: number
  clientName?: string
}

const CLIENT_NAME = 'Elgato Stream Deck'

export class PairingController extends EventEmitter<{ view: [PairView] }> {
  private view: PairView = { state: 'unpaired' }
  private busy = false
  private askedOnce = false
  private timer: NodeJS.Timeout | null = null
  private readonly doFetch: typeof fetch
  private readonly protect: (plain: string) => Promise<string | null>

  constructor(private readonly deps: PairingDeps) {
    super()
    this.doFetch = deps.fetch ?? fetch
    this.protect = deps.protect ?? protectSecret
    deps.ytm.on('connection', (connected) => {
      if (connected) this.set({ state: 'connected', encrypted: this.view.encrypted })
      else if (!this.busy) this.set({ state: deps.ytm.unauthorized ? 'rejected' : 'offline' })
    })
    deps.ytm.on('unauthorized', () => {
      if (!this.busy) this.set({ state: 'rejected', message: 'YTM Desktop no longer accepts the saved token. Pair again.' })
    })
  }

  get current(): PairView {
    return this.view
  }

  private set(next: PairView): void {
    if (JSON.stringify(next) === JSON.stringify(this.view)) return
    this.view = next
    this.emit('view', next)
  }

  /**
   * Keeps trying quietly while the plugin has no working token, so installing the plugin is enough:
   * the app's prompt appears once (or the user presses "Connect Stream Deck" in the app and it pairs in seconds).
   */
  start(intervalMs = 4000): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), intervalMs)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private base(port?: number): string {
    const { host, port: p } = this.deps.ytm.target
    return `http://${host === '::1' ? '[::1]' : host}:${port ?? p}/api/v1`
  }

  async tick(): Promise<void> {
    if (this.busy || this.deps.ytm.connected) return
    if (this.deps.ytm.hasToken && !this.deps.ytm.unauthorized) {
      this.set({ state: 'offline' }) // we have a token; the app is simply not reachable yet
      return
    }
    let ready: { armed?: boolean; tokenRequired?: boolean } | null = null
    try {
      const res = await this.doFetch(`${this.base()}/pair/ready`, { signal: AbortSignal.timeout(2000) })
      ready = res.ok ? ((await res.json()) as { armed?: boolean; tokenRequired?: boolean }) : null
    } catch {
      ready = null
    }
    if (!ready) return void this.set({ state: 'offline' })
    if (ready.tokenRequired === false) return // open API: nothing to pair
    if (ready.armed === true || !this.askedOnce) await this.pair()
    else this.set({ state: this.deps.ytm.unauthorized ? 'rejected' : 'unpaired' })
  }

  /** Runs the whole handshake. Safe to call repeatedly; resolves with the resulting view. */
  async pair(port?: number): Promise<PairView> {
    if (this.busy) return this.view
    this.busy = true
    this.askedOnce = true
    try {
      const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
      let res: Response
      try {
        res = await this.doFetch(`${this.base(port)}/pair/request`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ client: this.deps.clientName ?? CLIENT_NAME }),
          signal: AbortSignal.timeout(4000)
        })
      } catch {
        this.set({ state: 'offline', message: 'YTM Desktop is not running (or the port is wrong).' })
        return this.view
      }
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        tokenRequired?: boolean
        id?: string
        pollKey?: string
        code?: string
        expiresIn?: number
      }
      if (!res.ok) {
        this.set({ state: 'unpaired', message: body.error ?? 'YTM Desktop refused the request.' })
        return this.view
      }
      const chosenPort = port ?? this.deps.ytm.target.port
      if (body.tokenRequired === false) {
        await this.save('', chosenPort)
        return this.view
      }
      if (typeof body.id !== 'string' || typeof body.pollKey !== 'string') {
        this.set({ state: 'unpaired', message: 'Unexpected answer from YTM Desktop.' })
        return this.view
      }

      this.set({ state: 'waiting', code: typeof body.code === 'string' ? body.code : undefined, message: 'Waiting for your approval in YTM Desktop…' })
      const interval = this.deps.pollMs ?? 1000
      const deadline = Date.now() + ((body.expiresIn ?? 60) + 5) * 1000
      while (Date.now() < deadline) {
        await sleep(interval)
        let status: { state?: string; token?: string } | null = null
        try {
          const r = await this.doFetch(`${this.base(port)}/pair/status?id=${encodeURIComponent(body.id)}`, {
            headers: { 'x-pair-key': body.pollKey },
            signal: AbortSignal.timeout(3000)
          })
          if (r.status === 404) break
          status = r.ok ? ((await r.json()) as { state?: string; token?: string }) : null
        } catch {
          status = null
        }
        if (!status || status.state === 'pending') continue
        if (status.state === 'approved' && typeof status.token === 'string') {
          await this.save(status.token, chosenPort)
          return this.view
        }
        if (status.state === 'denied') {
          this.set({ state: 'denied', message: 'The request was denied in YTM Desktop.' })
          return this.view
        }
        break
      }
      this.set({ state: 'unpaired', message: 'The request timed out. Press Pair again.' })
      return this.view
    } finally {
      this.busy = false
    }
  }

  private async save(token: string, port: number): Promise<void> {
    const blob = token ? await this.protect(token) : null
    const settings: ConnectionSettings & Record<string, unknown> = {
      ...(await this.deps.io.get()),
      host: '127.0.0.1',
      port,
      // Prefer the DPAPI blob; if protection is unavailable the token is kept as before (manual-token behaviour).
      token: blob ? '' : token,
      tokenEnc: blob ?? ''
    }
    await this.deps.io.set(settings)
    this.deps.ytm.configure({ ...settings, token })
    this.set({ state: 'connected', encrypted: token === '' ? undefined : blob !== null })
  }

  /** Forget the stored credentials (Property Inspector "Forget"). */
  async forget(): Promise<void> {
    const current = await this.deps.io.get()
    await this.deps.io.set({ ...current, token: '', tokenEnc: '' })
    this.deps.ytm.configure({ ...current, token: '', tokenEnc: '' })
    this.askedOnce = false
    this.set({ state: 'unpaired' })
  }
}
