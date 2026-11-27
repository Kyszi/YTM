import type { ProviderId } from '../../shared/types'
import type { MusicProviderAdapter } from './types'
import { ProviderUnavailableError } from './types'

/** Holds the registered providers and which one is active (Phase 2: YTM + SoundCloud tabs). */
export class ProviderRegistry {
  private providers = new Map<ProviderId, MusicProviderAdapter>()
  private activeId: ProviderId | null = null

  register(provider: MusicProviderAdapter): void {
    this.providers.set(provider.id, provider)
    if (!this.activeId) this.activeId = provider.id
  }

  setActive(id: ProviderId): void {
    if (!this.providers.has(id)) throw new Error(`Unknown provider: ${id}`)
    this.activeId = id
  }

  get activeProviderId(): ProviderId | null {
    return this.activeId
  }

  list(): MusicProviderAdapter[] {
    return [...this.providers.values()]
  }

  /** The adapter every consumer should talk to. */
  active(): MusicProviderAdapter {
    const p = this.activeId ? this.providers.get(this.activeId) : undefined
    if (!p) throw new ProviderUnavailableError('No music provider is registered')
    return p
  }
}
