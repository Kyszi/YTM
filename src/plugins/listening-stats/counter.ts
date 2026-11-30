import { listenThreshold } from '../../shared/listening'
import type { PlayRecord } from '../../shared/listening'
import type { PlayerState } from '../../shared/types'

type Snapshot = Pick<PlayerState, 'hasTrack' | 'isAd' | 'videoId' | 'title' | 'artist' | 'album' | 'artworkUrl' | 'duration' | 'currentTime' | 'isPlaying'>

/**
 * Turns the stream of player states into counted listens. It is purely event driven: `update` is called by the
 * player-state store when something changes (nothing here has a timer or reads the page).
 *
 * Listening time is the sum of small forward steps of `currentTime` while playing, so seeking neither adds nor removes
 * credit and a pause adds nothing. A listen is COUNTED once it reached `listenThreshold` (30 s, or half of a very short
 * track), but it is only WRITTEN when it ends (next track, loop, playback stopped, app quit), so `listenedSeconds` is the
 * real total instead of the 30 s mark.
 */
export class PlayCounter {
  private videoId = ''
  private lastTime = 0
  private played = 0
  private startedAt = 0
  private track: Omit<PlayRecord, 'playedAt' | 'listenedSeconds' | 'source'> | null = null
  private qualified = false

  constructor(
    private readonly sink: (play: PlayRecord) => void,
    private readonly now: () => number = Date.now
  ) {}

  update(s: Snapshot): void {
    if (!s.hasTrack || !s.videoId) {
      this.flush() // playback stopped / queue ended
      return
    }
    if (s.isAd || !s.title.trim()) return // ads sit between tracks; the next real track ends the previous play

    if (s.videoId !== this.videoId) {
      this.flush()
      this.begin(s)
    } else if (this.qualified && s.currentTime < 5 && this.lastTime > 20 && this.lastTime - s.currentTime > 15) {
      this.flush() // the same track started over (repeat one, or a replay)
      this.begin(s)
    }

    if (!s.isPlaying) {
      this.lastTime = s.currentTime
      return
    }
    if (this.startedAt === 0) this.startedAt = this.now()
    const step = s.currentTime - this.lastTime
    if (step > 0 && step <= 3) this.played += step
    this.lastTime = s.currentTime

    // Metadata can improve after the first update (title / album / duration arrive late): keep the freshest.
    this.track = {
      videoId: s.videoId,
      title: s.title,
      artist: s.artist,
      album: s.album,
      thumbnail: s.artworkUrl,
      duration: s.duration
    }
    if (!this.qualified && this.played >= listenThreshold(s.duration)) this.qualified = true
  }

  /** Ends the current listen: written if it qualified, dropped (a skip) if it did not. Safe to call at any time. */
  flush(): void {
    const t = this.track
    if (t && this.qualified) {
      this.sink({ ...t, playedAt: this.startedAt || this.now(), listenedSeconds: Math.round(this.played), duration: Math.round(t.duration), source: 'live' })
    }
    this.videoId = ''
    this.track = null
    this.qualified = false
    this.played = 0
    this.startedAt = 0
    this.lastTime = 0
  }

  private begin(s: Snapshot): void {
    this.videoId = s.videoId
    this.lastTime = s.currentTime
    this.played = 0
    this.startedAt = 0
    this.qualified = false
    this.track = null
  }
}
