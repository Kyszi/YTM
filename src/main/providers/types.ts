import type { BridgeCommand, PageSnapshot, PlayerState, ProviderId } from '../../shared/types'

export interface NowPlaying {
  provider: ProviderId
  hasTrack: boolean
  videoId: string
  title: string
  artist: string
  album: string
  artworkUrl: string
  duration: number
  currentTime: number
  isPlaying: boolean
  likeState: PlayerState['likeState']
}

/**
 * The only surface the rest of the app (REST/WS API, tray, mini-player, Stream
 * Deck) is allowed to depend on. YouTube Music implements it today; a
 * SoundCloud adapter (second WebContentsView) will implement it in Phase 2
 * with zero changes to consumers.
 *
 * Volume is always an integer on 0..100.
 */
export interface MusicProviderAdapter {
  readonly id: ProviderId
  readonly displayName: string

  play(): Promise<void>
  pause(): Promise<void>
  togglePlay(): Promise<void>
  next(): Promise<void>
  previous(): Promise<void>

  getVolume(): Promise<number>
  /** Sets the volume (clamped to 0..100) and returns the applied value. */
  setVolume(volume: number): Promise<number>
  volumeUp(step?: number): Promise<number>
  volumeDown(step?: number): Promise<number>

  mute(): Promise<void>
  unmute(): Promise<void>
  toggleMute(): Promise<void>

  /** Toggles like (liking an already-liked track removes the like). */
  like(): Promise<void>
  dislike(): Promise<void>

  /** Seeks to an absolute position in seconds. */
  seek(seconds: number): Promise<void>

  /** Toggles shuffle on the current queue. */
  toggleShuffle(): Promise<void>
  /** Cycles repeat: off -> all -> one -> off. */
  cycleRepeat(): Promise<void>

  getNowPlaying(): Promise<NowPlaying>
  /** Last known state, synchronously (push-updated). */
  getState(): PlayerState
}

/** Transport to the page that actually hosts the player. */
export interface PageBridge {
  /** Resolves with the fresh snapshot, or null when the page/player isn't ready. */
  exec(command: BridgeCommand): Promise<PageSnapshot | null>
}

export class ProviderUnavailableError extends Error {
  constructor(message = 'The music player is not ready yet') {
    super(message)
    this.name = 'ProviderUnavailableError'
  }
}
