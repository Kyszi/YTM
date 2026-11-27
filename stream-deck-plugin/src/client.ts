import { EventEmitter } from 'node:events'
import WebSocket from 'ws'

export type LikeState = 'LIKE' | 'DISLIKE' | 'INDIFFERENT' | 'UNKNOWN'
export type RepeatMode = 'NONE' | 'ALL' | 'ONE'

/** Mirrors the app's PlayerState (volume is always an integer 0..100). */
export interface PlayerState {
  activeProvider: string
  hasTrack: boolean
  isAd: boolean
  videoId: string
  title: string
  artist: string
  album: string
  artworkUrl: string
  duration: number
  currentTime: number
  isPlaying: boolean
  volume: number
  isMuted: boolean
  likeState: LikeState
  shuffle: boolean
  repeat: RepeatMode
  updatedAt: number
}

export type ConnectionSettings = {
  host?: string
  port?: string | number
  /** Plain token (manual setup). */
  token?: string
  /** Token protected with Windows DPAPI (set by one-click pairing). Resolved by plugin.ts into `token`. */
  tokenEnc?: string
}

/** Small read-only summary of app features a key can toggle (GET /extras). */
export interface Extras {
  eq?: { enabled: boolean; preset: string }
  sleep?: { active: boolean; remaining: string }
  mini?: { visible: boolean }
}

const DEFAULT_PORT = 26538
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1'])

export function resolveConnection(settings: ConnectionSettings): { host: string; port: number; token: string } {
  const host = (settings.host ?? '').trim()
  const port = Number(settings.port)
  return {
    // The API only ever listens on loopback, so refuse anything else.
    host: LOOPBACK.has(host) ? host : '127.0.0.1',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT,
    token: (settings.token ?? '').trim()
  }
}

interface Events {
  state: [PlayerState]
  connection: [boolean]
  /** The app answered 401: the stored token is wrong or was regenerated. */
  unauthorized: []
}

/**
 * Keeps a WebSocket to the YTM Desktop API for instant state pushes and sends
 * commands over REST. Reconnects forever with a short backoff.
 */
export class YtmClient extends EventEmitter<Events> {
  state: PlayerState | null = null
  connected = false
  /** True after a 401 until the next successful connection. */
  unauthorized = false

  private conn = resolveConnection({})
  private ws: WebSocket | null = null
  private retry: NodeJS.Timeout | null = null
  private attempt = 0
  private stopped = false

  configure(settings: ConnectionSettings): void {
    const next = resolveConnection(settings)
    const same = next.host === this.conn.host && next.port === this.conn.port && next.token === this.conn.token
    this.conn = next
    if (!same || !this.ws) this.reconnect()
  }

  private get httpBase(): string {
    const host = this.conn.host === '::1' ? '[::1]' : this.conn.host
    return `http://${host}:${this.conn.port}/api/v1`
  }

  private authHeaders(): Record<string, string> {
    return this.conn.token ? { Authorization: `Bearer ${this.conn.token}` } : {}
  }

  get target(): { host: string; port: number } {
    return { host: this.conn.host, port: this.conn.port }
  }

  get hasToken(): boolean {
    return this.conn.token !== ''
  }

  private markUnauthorized(): void {
    if (this.unauthorized) return
    this.unauthorized = true
    this.emit('unauthorized')
  }

  private setConnected(value: boolean): void {
    if (value) this.unauthorized = false
    if (this.connected === value) return
    this.connected = value
    this.emit('connection', value)
  }

  reconnect(): void {
    this.stopped = false
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.attempt = 0
    this.closeSocket()
    this.open()
  }

  private closeSocket(): void {
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.removeAllListeners()
      ws.on('error', () => undefined)
      try {
        ws.terminate()
      } catch {
        /* ignore */
      }
    }
  }

  private open(): void {
    if (this.stopped) return
    const host = this.conn.host === '::1' ? '[::1]' : this.conn.host
    const ws = new WebSocket(`ws://${host}:${this.conn.port}/ws`, { headers: this.authHeaders(), handshakeTimeout: 4000 })
    this.ws = ws

    ws.on('open', () => {
      this.attempt = 0
      this.setConnected(true)
    })
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString()) as { type: string; data: unknown }
        if (msg.type === 'state') {
          this.state = msg.data as PlayerState
          this.emit('state', this.state)
        } else if (msg.type === 'progress' && this.state) {
          const p = msg.data as { currentTime: number; duration: number }
          this.state = { ...this.state, currentTime: p.currentTime, duration: p.duration }
        }
      } catch {
        /* ignore malformed frames */
      }
    })
    const lost = (): void => {
      if (this.ws !== ws) return
      this.ws = null
      this.setConnected(false)
      this.scheduleRetry()
    }
    // A refused upgrade (wrong / regenerated token) arrives here, not as an 'error'.
    ws.on('unexpected-response', (_req, res) => {
      if (res.statusCode === 401) this.markUnauthorized()
      res.resume()
      lost()
    })
    ws.on('close', lost)
    ws.on('error', lost)
  }

  private scheduleRetry(): void {
    if (this.stopped || this.retry) return
    const delay = Math.min(5000, 400 * 2 ** Math.min(this.attempt++, 4))
    this.retry = setTimeout(() => {
      this.retry = null
      this.open()
    }, delay)
  }

  /** POST a command. Resolves with the updated state, or null when the app is unreachable. */
  async post(path: string, body: Record<string, unknown> = {}): Promise<PlayerState | null> {
    try {
      const res = await fetch(`${this.httpBase}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.authHeaders() },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(3000)
      })
      if (res.status === 401) this.markUnauthorized()
      if (!res.ok) return null
      const json = (await res.json()) as { state?: PlayerState }
      if (json.state) {
        this.state = json.state
        this.emit('state', json.state)
      }
      return json.state ?? null
    } catch {
      return null
    }
  }

  /** Runs a whitelisted app command (equalizer preset, sleep timer, mini player). Resolves the fresh extras, or null. */
  async command(id: string): Promise<Extras | null> {
    try {
      const res = await fetch(`${this.httpBase}/command`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.authHeaders() },
        body: JSON.stringify({ id }),
        signal: AbortSignal.timeout(4000)
      })
      if (res.status === 401) this.markUnauthorized()
      if (!res.ok) return null
      return ((await res.json()) as { extras?: Extras }).extras ?? {}
    } catch {
      return null
    }
  }

  /** GET a JSON resource. Resolves null when the app is unreachable or refuses. */
  async get<T>(path: string): Promise<T | null> {
    try {
      const res = await fetch(`${this.httpBase}${path}`, { headers: this.authHeaders(), signal: AbortSignal.timeout(3000) })
      if (res.status === 401) this.markUnauthorized()
      return res.ok ? ((await res.json()) as T) : null
    } catch {
      return null
    }
  }

  dispose(): void {
    this.stopped = true
    if (this.retry) clearTimeout(this.retry)
    this.closeSocket()
  }
}

export const ytm = new YtmClient()
