import { net } from 'electron'
import type { PluginDefinition } from '../types'
import { enabledCategories, lookupUrl, parseSegments, skipTarget } from './segments'
import type { Segment } from './segments'

const VIDEO_ID = /^[\w-]{6,20}$/

export const sponsorBlockPlugin: PluginDefinition = {
  id: 'sponsorblock',
  name: 'SponsorBlock (non-music skipper)',
  description:
    'Skips non-music intros, outros, talking and sponsor segments in music videos using the community SponsorBlock database. Privacy: only the first 4 characters of a hash of the video id are sent to sponsor.ajay.app.',
  defaultEnabled: false,
  defaults: { nonMusic: true, intro: false, outro: false, sponsor: false, selfPromo: false, interaction: false },
  fields: [
    { type: 'boolean', key: 'nonMusic', label: 'Non-music sections (music_offtopic)' },
    { type: 'boolean', key: 'intro', label: 'Intros / intermissions' },
    { type: 'boolean', key: 'outro', label: 'Outros / end cards' },
    { type: 'boolean', key: 'sponsor', label: 'Sponsors' },
    { type: 'boolean', key: 'selfPromo', label: 'Self-promotion' },
    { type: 'boolean', key: 'interaction', label: 'Interaction reminders (like / subscribe)' }
  ],

  start(ctx) {
    const { store, providers } = ctx.services
    let videoId = ''
    let segments: Segment[] = []
    let lastSkipFrom = -1
    let ticket = 0
    const cache = new Map<string, Segment[]>()

    const load = async (id: string): Promise<void> => {
      const categories = enabledCategories(ctx.settings.get())
      segments = []
      if (!VIDEO_ID.test(id) || categories.length === 0) return
      const cacheKey = `${id}|${categories.join(',')}`
      const hit = cache.get(cacheKey)
      if (hit) {
        segments = hit
        return
      }
      const mine = ++ticket
      try {
        const res = await net.fetch(lookupUrl(id, categories), { signal: AbortSignal.timeout(6000) })
        let found: Segment[]
        if (res.status === 404) found = []
        else if (res.ok) found = parseSegments(await res.json(), id, categories, store.getState().duration)
        else return
        if (mine !== ticket || id !== videoId) return // the track changed while waiting
        segments = found
        cache.set(cacheKey, found)
        if (cache.size > 40) cache.delete(cache.keys().next().value as string)
      } catch (err) {
        if (mine === ticket) ctx.log('SponsorBlock lookup failed', err instanceof Error ? err.message : err)
      }
    }

    const unsubscribe = store.onChange(({ state, changed }) => {
      if (changed.includes('videoId') && state.videoId !== videoId) {
        videoId = state.videoId
        lastSkipFrom = -1
        void load(videoId)
        return
      }
      if (!changed.includes('currentTime') || segments.length === 0 || !state.isPlaying || state.isAd) return
      const target = skipTarget(segments, state.currentTime, state.duration)
      if (target === null || Math.abs(state.currentTime - lastSkipFrom) < 1) return
      lastSkipFrom = state.currentTime
      ctx.log(`skipping ${Math.round(state.currentTime)}s -> ${Math.round(target)}s`)
      void providers.active().seek(target).catch(() => undefined)
    })

    ctx.settings.onChange(() => {
      cache.clear()
      void load(videoId)
    })

    return () => unsubscribe()
  }
}
