import type { PlayerState, PlayerStateKey, ProviderId } from '../../shared/types'

export interface StateChange {
  state: PlayerState
  changed: PlayerStateKey[]
}

type Listener = (change: StateChange) => void

export function createInitialState(provider: ProviderId = 'youtube-music'): PlayerState {
  return {
    activeProvider: provider,
    hasTrack: false,
    isAd: false,
    videoId: '',
    title: '',
    artist: '',
    album: '',
    artworkUrl: '',
    duration: 0,
    currentTime: 0,
    isPlaying: false,
    volume: 0,
    isMuted: false,
    likeState: 'UNKNOWN',
    shuffle: false,
    repeat: 'NONE',
    updatedAt: Date.now()
  }
}

/** Keys that change continuously and should not trigger "instant" pushes on their own. */
export const PROGRESS_KEYS: ReadonlySet<PlayerStateKey> = new Set<PlayerStateKey>([
  'currentTime',
  'duration',
  'updatedAt'
])

/** Single source of truth for now-playing state. Providers write, everything else reads/subscribes. */
export class PlayerStateStore {
  private state: PlayerState
  private listeners = new Set<Listener>()

  constructor(initial: PlayerState = createInitialState()) {
    this.state = { ...initial }
  }

  getState(): PlayerState {
    return { ...this.state }
  }

  /** Applies a partial update. Returns the keys that actually changed (excluding updatedAt). */
  update(patch: Partial<PlayerState>): PlayerStateKey[] {
    const changed: PlayerStateKey[] = []
    const next: PlayerState = { ...this.state }
    for (const key of Object.keys(patch) as PlayerStateKey[]) {
      if (key === 'updatedAt') continue
      const value = patch[key]
      if (value !== undefined && next[key] !== value) {
        ;(next as unknown as Record<string, unknown>)[key] = value
        changed.push(key)
      }
    }
    if (changed.length === 0) return changed
    next.updatedAt = Date.now()
    this.state = next
    const change: StateChange = { state: { ...next }, changed }
    for (const listener of [...this.listeners]) {
      try {
        listener(change)
      } catch (err) {
        console.error('[store] listener failed', err)
      }
    }
    return changed
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
