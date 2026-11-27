import { SingletonAction, action } from '@elgato/streamdeck'
import type { DidReceiveSettingsEvent, KeyAction, KeyDownEvent, WillAppearEvent, WillDisappearEvent } from '@elgato/streamdeck'
import type { JsonObject } from '@elgato/utils'
import { ytm } from '../client'
import type { PlayerState } from '../client'
import { artworkDataUrl, iconKey, overflows, playPauseKey, repeatKey } from '../render'
import type { TextMode } from '../render'

export const PREFIX = 'com.ytmdesktop.streamdeck'

type Empty = Record<string, never>
type PlayPauseSettings = { text?: TextMode }

const textMode = (s: PlayPauseSettings | undefined): TextMode => (s?.text === 'scroll' || s?.text === 'off' ? s.text : 'wrap')

/**
 * A key whose picture follows the player state. Subclasses say what to draw and what a press does; the base class
 * repaints every visible instance whenever the app pushes a state change (no polling).
 */
abstract class LiveKeyAction<S extends JsonObject = Empty> extends SingletonAction<S> {
  protected abstract readonly path: string
  protected abstract image(state: PlayerState | null): string

  constructor() {
    super()
    ytm.on('state', () => void this.refresh())
    ytm.on('connection', () => void this.refresh())
  }

  override onWillAppear(_ev: WillAppearEvent<S>): void {
    void this.refresh()
  }

  override async onKeyDown(ev: KeyDownEvent<S>): Promise<void> {
    if (!(await ytm.post(this.path))) await ev.action.showAlert()
  }

  protected async refresh(): Promise<void> {
    const state = ytm.connected ? ytm.state : null
    const image = this.image(state)
    for (const a of this.actions) if (a.isKey()) await a.setImage(image)
  }
}

/** Play / Pause: live album art, title and artist (wrapped or scrolling), and a pause badge while paused. */
@action({ UUID: `${PREFIX}.play-pause` })
export class PlayPauseAction extends SingletonAction<PlayPauseSettings> {
  private lastArt = ''
  private modes = new Map<string, TextMode>()
  private tick = 0
  private marquee: NodeJS.Timeout | null = null

  constructor() {
    super()
    ytm.on('state', () => void this.refresh())
    ytm.on('connection', () => void this.refresh())
  }

  override onWillAppear(ev: WillAppearEvent<PlayPauseSettings>): void {
    this.modes.set(ev.action.id, textMode(ev.payload.settings))
    void this.refresh()
  }

  override onWillDisappear(ev: WillDisappearEvent<PlayPauseSettings>): void {
    this.modes.delete(ev.action.id)
    this.syncMarquee()
  }

  override onDidReceiveSettings(ev: DidReceiveSettingsEvent<PlayPauseSettings>): void {
    this.modes.set(ev.action.id, textMode(ev.payload.settings))
    void this.refresh()
  }

  override async onKeyDown(ev: KeyDownEvent<PlayPauseSettings>): Promise<void> {
    const state = await ytm.post('/toggle-play')
    if (!state) await ev.action.showAlert()
  }

  private async refresh(): Promise<void> {
    const state = ytm.state
    const art = state?.artworkUrl ? await artworkDataUrl(state.artworkUrl) : null
    this.lastArt = art ?? ''
    for (const a of this.actions) {
      if (a.isKey()) await this.paint(a, state, art ?? (this.lastArt || null))
    }
    this.syncMarquee()
  }

  private async paint(a: KeyAction<PlayPauseSettings>, state: PlayerState | null, art: string | null): Promise<void> {
    await a.setState(state?.isPlaying ? 1 : 0)
    await a.setImage(playPauseKey(state, art, ytm.connected, { text: this.modes.get(a.id) ?? 'wrap', tick: this.tick }))
  }

  /** The marquee only runs while a visible key is in "scroll" mode, the title is too long and a track is playing. */
  private syncMarquee(): void {
    const s = ytm.state
    const needed =
      ytm.connected && !!s?.hasTrack && [...this.modes.values()].includes('scroll') && (overflows(s.title, 17) || overflows(s.artist, 14))
    if (needed && !this.marquee) {
      this.marquee = setInterval(() => {
        this.tick++
        const state = ytm.state
        for (const a of this.actions) {
          if (a.isKey() && this.modes.get(a.id) === 'scroll') void a.setImage(playPauseKey(state, this.lastArt || null, ytm.connected, { text: 'scroll', tick: this.tick }))
        }
      }, 450)
    } else if (!needed && this.marquee) {
      clearInterval(this.marquee)
      this.marquee = null
    }
  }
}

@action({ UUID: `${PREFIX}.next` })
export class NextAction extends SingletonAction<Empty> {
  override async onKeyDown(ev: KeyDownEvent<Empty>): Promise<void> {
    if (!(await ytm.post('/next'))) await ev.action.showAlert()
  }
}

@action({ UUID: `${PREFIX}.previous` })
export class PreviousAction extends SingletonAction<Empty> {
  override async onKeyDown(ev: KeyDownEvent<Empty>): Promise<void> {
    if (!(await ytm.post('/previous'))) await ev.action.showAlert()
  }
}

/** Opens / closes the live lyrics view. */
@action({ UUID: `${PREFIX}.lyrics` })
export class LyricsAction extends SingletonAction<Empty> {
  override async onKeyDown(ev: KeyDownEvent<Empty>): Promise<void> {
    if (!(await ytm.post('/lyrics/toggle'))) await ev.action.showAlert()
  }
}

/** Mute / Unmute: swaps to the red "muted" icon via the second manifest state. */
@action({ UUID: `${PREFIX}.mute` })
export class MuteAction extends SingletonAction<Empty> {
  constructor() {
    super()
    ytm.on('state', () => void this.refresh())
  }

  override onWillAppear(_ev: WillAppearEvent<Empty>): void {
    void this.refresh()
  }

  override async onKeyDown(ev: KeyDownEvent<Empty>): Promise<void> {
    if (!(await ytm.post('/toggle-mute'))) await ev.action.showAlert()
  }

  private async refresh(): Promise<void> {
    const muted = !!ytm.state?.isMuted
    for (const a of this.actions) if (a.isKey()) await a.setState(muted ? 1 : 0)
  }
}

/** Like Song: the thumb lights up while the current track is liked. */
@action({ UUID: `${PREFIX}.like` })
export class LikeAction extends LiveKeyAction {
  protected readonly path = '/like'
  protected image(state: PlayerState | null): string {
    const on = state?.likeState === 'LIKE'
    return iconKey({ icon: 'like', active: on, label: on ? 'Liked' : 'Like' })
  }
}

/** Dislike Song: the same thumb, upside down, lit while the current track is disliked. */
@action({ UUID: `${PREFIX}.dislike` })
export class DislikeAction extends LiveKeyAction {
  protected readonly path = '/dislike'
  protected image(state: PlayerState | null): string {
    const on = state?.likeState === 'DISLIKE'
    return iconKey({ icon: 'like', flip: true, active: on, color: '#8f9bff', label: on ? 'Disliked' : 'Dislike' })
  }
}

/** Shuffle on / off. */
@action({ UUID: `${PREFIX}.shuffle` })
export class ShuffleAction extends LiveKeyAction {
  protected readonly path = '/shuffle'
  protected image(state: PlayerState | null): string {
    const on = !!state?.shuffle
    return iconKey({ icon: 'shuffle', active: on, label: on ? 'Shuffle on' : 'Shuffle' })
  }
}

/** Repeat: off -> all -> one. */
@action({ UUID: `${PREFIX}.repeat` })
export class RepeatAction extends LiveKeyAction {
  protected readonly path = '/repeat'
  protected image(state: PlayerState | null): string {
    return repeatKey(state?.repeat ?? 'NONE')
  }
}
