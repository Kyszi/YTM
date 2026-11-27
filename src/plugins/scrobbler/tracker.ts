import type { PlayerState } from '../../shared/types'

export interface ScrobbleTrack {
  videoId: string
  title: string
  artist: string
  album: string
  /** Seconds. */
  duration: number
}

type Snapshot = Pick<PlayerState, 'hasTrack' | 'isAd' | 'videoId' | 'title' | 'artist' | 'album' | 'duration' | 'currentTime' | 'isPlaying'>

export interface ScrobbleSink {
  nowPlaying(track: ScrobbleTrack): void
  scrobble(track: ScrobbleTrack, startedAtSeconds: number): void
}

/** Standard rule (Last.fm / ListenBrainz): tracks over 30 s count after half their length or 4 minutes. */
export const MIN_TRACK_SECONDS = 30
export const MAX_THRESHOLD_SECONDS = 240

export function scrobbleThreshold(duration: number): number {
  return Math.min(duration / 2, MAX_THRESHOLD_SECONDS)
}

/**
 * Turns the stream of player states into "now playing" and "scrobble" events. Listening time is the sum
 * of small forward steps of `currentTime` while playing, so seeking neither adds nor removes credit. A song
 * is scrobbled once per play; looping back to the start after a scrobble starts a new play.
 */
export class ScrobbleTracker {
  private videoId = ''
  private lastTime = 0
  private played = 0
  private startedAt = 0
  private announced = false
  private scrobbled = false
  private track: ScrobbleTrack | null = null

  constructor(
    private readonly sink: ScrobbleSink,
    private readonly now: () => number = Date.now
  ) {}

  update(s: Snapshot): void {
    if (!s.hasTrack || s.isAd || !s.title.trim() || !s.videoId) return

    if (s.videoId !== this.videoId) this.begin(s)
    else if (this.scrobbled && s.currentTime < 5 && this.lastTime > 20) this.begin(s) // the song looped

    if (!s.isPlaying) {
      this.lastTime = s.currentTime
      return
    }
    const step = s.currentTime - this.lastTime
    if (step > 0 && step <= 3) this.played += step
    this.lastTime = s.currentTime

    // Metadata can improve after the first update (title / duration arrive late): keep the freshest.
    this.track = { videoId: s.videoId, title: s.title, artist: s.artist, album: s.album, duration: s.duration }

    if (!this.announced) {
      this.announced = true
      this.sink.nowPlaying(this.track)
    }
    if (!this.scrobbled && s.duration >= MIN_TRACK_SECONDS && this.played >= scrobbleThreshold(s.duration)) {
      this.scrobbled = true
      this.sink.scrobble(this.track, this.startedAt)
    }
  }

  private begin(s: Snapshot): void {
    this.videoId = s.videoId
    this.lastTime = s.currentTime
    this.played = 0
    this.announced = false
    this.scrobbled = false
    this.startedAt = Math.floor(this.now() / 1000 - Math.max(0, s.currentTime))
    this.track = null
  }
}
