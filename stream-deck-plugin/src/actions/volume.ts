import { SingletonAction, action } from '@elgato/streamdeck'
import type {
  DialDownEvent,
  DialRotateEvent,
  KeyDownEvent,
  DidReceiveSettingsEvent,
  KeyUpEvent,
  TouchTapEvent,
  WillAppearEvent
} from '@elgato/streamdeck'
import { ytm } from '../client'
import { artworkDataUrl, dialFeedback } from '../render'

const PREFIX = 'com.ytmdesktop.streamdeck'
const REPEAT_DELAY_MS = 400
const REPEAT_INTERVAL_MS = 120

type VolumeSettings = { step?: number | string }

export function stepOf(settings: VolumeSettings | undefined, fallback = 5): number {
  const n = Math.round(Number(settings?.step))
  return Number.isFinite(n) && n >= 1 && n <= 100 ? n : fallback
}

const clamp = (n: number): number => Math.min(100, Math.max(0, Math.round(n)))

/** Shared by Volume Up / Down: press once for a step, hold to keep going. */
abstract class VolumeKeyAction extends SingletonAction<VolumeSettings> {
  private timers = new Map<string, { delay?: NodeJS.Timeout; interval?: NodeJS.Timeout }>()

  protected abstract readonly path: '/volume/up' | '/volume/down'

  constructor() {
    super()
    ytm.on('state', () => void this.refresh())
  }

  override onWillAppear(_ev: WillAppearEvent<VolumeSettings>): void {
    void this.refresh()
  }

  override async onKeyDown(ev: KeyDownEvent<VolumeSettings>): Promise<void> {
    const step = stepOf(ev.payload.settings)
    const fire = (): void => {
      void ytm.post(this.path, { step }).then(async (s) => {
        if (!s) await ev.action.showAlert()
      })
    }
    fire()
    const t: { delay?: NodeJS.Timeout; interval?: NodeJS.Timeout } = {}
    t.delay = setTimeout(() => {
      t.interval = setInterval(fire, REPEAT_INTERVAL_MS)
    }, REPEAT_DELAY_MS)
    this.stop(ev.action.id)
    this.timers.set(ev.action.id, t)
  }

  override onKeyUp(ev: KeyUpEvent<VolumeSettings>): void {
    this.stop(ev.action.id)
  }

  override onWillDisappear(ev: { action: { id: string } }): void {
    this.stop(ev.action.id)
  }

  private stop(id: string): void {
    const t = this.timers.get(id)
    if (!t) return
    if (t.delay) clearTimeout(t.delay)
    if (t.interval) clearInterval(t.interval)
    this.timers.delete(id)
  }

  private async refresh(): Promise<void> {
    const title = ytm.state ? `${ytm.state.isMuted ? 'Muted' : ytm.state.volume + '%'}` : ''
    for (const a of this.actions) if (a.isKey()) await a.setTitle(title)
  }
}

@action({ UUID: `${PREFIX}.volume-up` })
export class VolumeUpAction extends VolumeKeyAction {
  protected readonly path = '/volume/up' as const
}

@action({ UUID: `${PREFIX}.volume-down` })
export class VolumeDownAction extends VolumeKeyAction {
  protected readonly path = '/volume/down' as const
}

type DialSettings = VolumeSettings & { rotate?: 'volume' | 'seek'; press?: 'mute' | 'play-pause' }

const BLANK = 'data:image/svg+xml;charset=utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%221%22%20height%3D%221%22%2F%3E'
const SEEK_SECONDS = 5

/**
 * Stream Deck+ dial. Rotate = volume or (optionally) scrub through the track; press / tap = mute or play-pause.
 * The touch strip shows the cover, title, artist and a bar for the volume (or the track position while scrubbing).
 * Rotation is applied as one coalesced absolute target, so fast spins stay lag-free and monotonic.
 */
@action({ UUID: `${PREFIX}.volume-dial` })
export class VolumeDialAction extends SingletonAction<DialSettings> {
  private target: number | null = null
  private sendTimer: NodeJS.Timeout | null = null
  private holdUntil = 0
  private modes = new Map<string, DialSettings>()
  private art = BLANK

  constructor() {
    super()
    ytm.on('state', () => void this.refresh())
    ytm.on('connection', () => void this.refresh())
  }

  override onWillAppear(ev: WillAppearEvent<DialSettings>): void {
    this.modes.set(ev.action.id, ev.payload.settings)
    void this.refresh()
  }

  override onWillDisappear(ev: { action: { id: string } }): void {
    this.modes.delete(ev.action.id)
  }

  override onDidReceiveSettings(ev: DidReceiveSettingsEvent<DialSettings>): void {
    this.modes.set(ev.action.id, ev.payload.settings)
    void this.refresh()
  }

  override onDialRotate(ev: DialRotateEvent<DialSettings>): void {
    const seek = ev.payload.settings.rotate === 'seek'
    const state = ytm.state
    if (seek) {
      if (!state || state.duration <= 0) return
      const base = this.target ?? state.currentTime
      this.target = Math.min(state.duration, Math.max(0, base + ev.payload.ticks * stepOf(ev.payload.settings, SEEK_SECONDS)))
    } else {
      this.target = clamp((this.target ?? state?.volume ?? 0) + ev.payload.ticks * stepOf(ev.payload.settings, 2))
    }
    this.holdUntil = Date.now() + 500
    void this.refresh()

    if (this.sendTimer) return
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null
      const value = this.target
      if (value === null) return
      const request = seek ? ytm.post('/seek', { time: value }) : ytm.post('/volume', { volume: value })
      void request.then(() => {
        // Release the optimistic value shortly after the app confirms it.
        setTimeout(() => {
          if (Date.now() >= this.holdUntil) this.target = null
        }, 550)
      })
    }, 40)
  }

  private async press(ev: DialDownEvent<DialSettings> | TouchTapEvent<DialSettings>, forceToggle = false): Promise<void> {
    const playPause = forceToggle || ev.payload.settings.press === 'play-pause'
    if (!(await ytm.post(playPause ? '/toggle-play' : '/toggle-mute'))) await ev.action.showAlert()
  }

  override async onDialDown(ev: DialDownEvent<DialSettings>): Promise<void> {
    await this.press(ev)
  }

  /** Tapping the strip toggles play / pause (the dial press keeps its own setting). */
  override async onTouchTap(ev: TouchTapEvent<DialSettings>): Promise<void> {
    await this.press(ev, true)
  }

  private async refresh(): Promise<void> {
    const state = ytm.state
    if (state?.artworkUrl) this.art = (await artworkDataUrl(state.artworkUrl)) ?? this.art
    else this.art = BLANK
    for (const a of this.actions) {
      if (!a.isDial()) continue
      const settings = this.modes.get(a.id) ?? {}
      const seek = settings.rotate === 'seek'
      // While the user is spinning the dial, keep showing their optimistic value.
      const holding = Date.now() < this.holdUntil && this.target !== null
      const shown = state && holding ? (seek ? { ...state, currentTime: this.target ?? state.currentTime } : state) : state
      const volume = holding && !seek ? (this.target ?? 0) : (state?.volume ?? 0)
      await a.setFeedback(dialFeedback(shown, this.art, ytm.connected, seek ? 'seek' : 'volume', volume))
    }
  }
}
