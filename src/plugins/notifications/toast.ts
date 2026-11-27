import type { PlayerState } from '../../shared/types'

type TrackFields = Pick<PlayerState, 'hasTrack' | 'isAd' | 'videoId' | 'title' | 'artist' | 'album' | 'isPlaying'>

export interface ToastContext {
  /** Show even while the app window is focused. */
  whenFocused: boolean
  windowFocused: boolean
  /** videoId of the last toast, to avoid repeating one for the same song. */
  lastVideoId: string
}

/** A toast is for a new, real, playing song, and only while the app is out of focus unless told otherwise. */
export function shouldNotify(s: TrackFields, ctx: ToastContext): boolean {
  if (!s.hasTrack || s.isAd || !s.title.trim() || !s.videoId) return false
  if (!s.isPlaying) return false
  if (s.videoId === ctx.lastVideoId) return false
  if (ctx.windowFocused && !ctx.whenFocused) return false
  return true
}

const clean = (text: string, max: number): string => text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

/** Title / body for the toast ("Song" / "Artist - Album"). */
export function buildToast(s: Pick<PlayerState, 'title' | 'artist' | 'album'>): { title: string; body: string } {
  const artist = clean(s.artist, 80)
  const album = clean(s.album, 80)
  return {
    title: clean(s.title, 100) || 'Now playing',
    body: [artist, album].filter(Boolean).join(' • ')
  }
}
