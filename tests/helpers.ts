import type { BridgeCommand, PageSnapshot } from '../src/shared/types'
import type { PageBridge } from '../src/main/providers/types'

/** In-memory stand-in for the YTM page: mimics the real bridge's semantics. */
export class FakeBridge implements PageBridge {
  calls: BridgeCommand[] = []
  ready = true
  snap: PageSnapshot = {
    hasTrack: true,
    isAd: false,
    videoId: 'abc123XYZ_-',
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    artworkUrl: 'https://lh3.googleusercontent.com/x=w544-h544-l90-rj',
    duration: 200,
    currentTime: 12,
    isPlaying: false,
    volume: 40,
    isMuted: false,
    likeState: 'INDIFFERENT',
    shuffle: false,
    repeat: 'NONE'
  }
  private lastAudible = 40

  async exec(command: BridgeCommand): Promise<PageSnapshot | null> {
    if (!this.ready) return null
    this.calls.push(command)
    const s = this.snap
    switch (command.type) {
      case 'play':
        s.isPlaying = true
        break
      case 'pause':
        s.isPlaying = false
        break
      case 'toggle':
        s.isPlaying = !s.isPlaying
        break
      case 'setVolume':
        s.volume = Math.min(100, Math.max(0, Math.round(command.volume)))
        if (s.volume > 0) {
          this.lastAudible = s.volume
          s.isMuted = false
        }
        break
      case 'mute':
        if (s.volume > 0) this.lastAudible = s.volume
        s.isMuted = true
        break
      case 'unmute':
        s.isMuted = false
        if (s.volume === 0) s.volume = this.lastAudible || 50
        break
      case 'seek':
        s.currentTime = command.time
        break
      case 'like':
        s.likeState = s.likeState === 'LIKE' ? 'INDIFFERENT' : 'LIKE'
        break
      case 'dislike':
        s.likeState = s.likeState === 'DISLIKE' ? 'INDIFFERENT' : 'DISLIKE'
        break
      case 'shuffle':
        s.shuffle = !s.shuffle
        break
      case 'repeat':
        s.repeat = s.repeat === 'NONE' ? 'ALL' : s.repeat === 'ALL' ? 'ONE' : 'NONE'
        break
      default:
        break
    }
    return { ...s }
  }
}
