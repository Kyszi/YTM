import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execInPage, whenYtmSettled } from '../../main/page-injector'
import { YTM_URL } from '../../shared/constants'
import type { PluginDefinition } from '../types'
import { isStillListeningDialog, pickConfirmIndex } from './dismiss'
import { polishBridge } from './inject'

interface LastPlayed {
  videoId: string
  title: string
  artist: string
  position: number
}

const VIDEO_ID = /^[\w-]{6,20}$/

function readLast(file: string): LastPlayed | null {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<LastPlayed>
    if (typeof data.videoId === 'string' && VIDEO_ID.test(data.videoId)) {
      return {
        videoId: data.videoId,
        title: String(data.title ?? ''),
        artist: String(data.artist ?? ''),
        position: Math.max(0, Math.floor(Number(data.position) || 0))
      }
    }
  } catch {
    /* no previous session */
  }
  return null
}

export const playbackPolishPlugin: PluginDefinition = {
  id: 'playback-polish',
  name: 'Playback Polish',
  description: 'No "Are you still listening?" pauses, resume the last song on launch, remember window position.',
  defaultEnabled: true,
  defaults: { dismissStillListening: true, resumeLast: true, resumePaused: true, rememberWindow: true },
  fields: [
    { type: 'boolean', key: 'dismissStillListening', label: 'Disable "Are you still listening?" prompts' },
    { type: 'boolean', key: 'resumeLast', label: 'Resume last song and position on launch' },
    { type: 'boolean', key: 'resumePaused', label: 'Resume paused', description: 'Load the last song but wait for you to press play.' },
    { type: 'boolean', key: 'rememberWindow', label: 'Remember window position & size', description: 'Multi-monitor safe; falls back to the primary display if a monitor is gone.' }
  ],

  start(ctx) {
    const { windows, store, providers } = ctx.services
    const file = join(ctx.services.userDataPath, 'last-played.json')
    mkdirSync(ctx.services.userDataPath, { recursive: true })

    // ---- resume last song (only meaningful during app startup)
    let pauseOnceFor: string | null = null
    const initial = ctx.settings.get()
    if (initial.resumeLast && !windows.hasStarted && existsSync(file)) {
      const last = readLast(file)
      if (last) {
        windows.initialUrl = `${YTM_URL}/watch?v=${last.videoId}${last.position > 3 ? `&t=${last.position}` : ''}`
        if (initial.resumePaused) pauseOnceFor = last.videoId
        ctx.log(`resuming ${last.title || last.videoId} at ${last.position}s`)
      }
    }

    // ---- persist now-playing (throttled)
    let dirty = false
    const save = (): void => {
      if (!dirty) return
      const s = store.getState()
      if (!s.hasTrack || s.isAd || !VIDEO_ID.test(s.videoId)) return
      dirty = false
      const payload: LastPlayed = { videoId: s.videoId, title: s.title, artist: s.artist, position: s.currentTime }
      try {
        writeFileSync(file, JSON.stringify(payload), 'utf8')
      } catch (err) {
        ctx.log('could not save last-played', err)
      }
    }
    // Armed only while there is something to write (a track is playing or changed): no timer when idle or paused.
    let interval: NodeJS.Timeout | null = null
    const flush = (): void => {
      save()
      dirty = false // an unsaveable state (ad, no track) is simply skipped; the next change re-arms the timer
      if (interval) {
        clearInterval(interval)
        interval = null
      }
    }
    const unsubscribe = store.onChange(({ state, changed }) => {
      if (ctx.settings.get().resumeLast && changed.length > 0) {
        dirty = true
        if (!interval) interval = setInterval(flush, 5000)
      }
      if (pauseOnceFor && state.videoId === pauseOnceFor && state.isPlaying) {
        pauseOnceFor = null
        void providers.active().pause().catch(() => undefined)
      }
    })

    // ---- still-listening dismissal
    const inject = (): void => {
      const wc = windows.ytmContents()
      if (!wc) return
      if (ctx.settings.get().dismissStillListening) execInPage(wc, `(${polishBridge.toString()})(${pickConfirmIndex.toString()}, ${isStillListeningDialog.toString()});`)
      else execInPage(wc, 'window.__ytmdPolish && (window.__ytmdPolish.enabled = false)')
    }
    const stopReady = whenYtmSettled(windows, inject)
    ctx.settings.onChange(inject)

    return () => {
      if (interval) clearInterval(interval)
      unsubscribe()
      stopReady()
      save()
      const wc = windows.ytmContents()
      if (wc) execInPage(wc, 'window.__ytmdPolish && (window.__ytmdPolish.enabled = false)')
    }
  }
}
