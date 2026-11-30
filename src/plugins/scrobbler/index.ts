import { net } from 'electron'
import type { PluginDefinition } from '../types'
import {
  LASTFM_URL,
  LISTENBRAINZ_URL,
  buildLastfmBody,
  buildLastfmSessionBody,
  buildListenBrainzPayload
} from './services'
import type { LastfmAuth, ListenType } from './services'
import { ScrobbleTracker } from './tracker'
import type { ScrobbleTrack } from './tracker'

export const scrobblerPlugin: PluginDefinition = {
  id: 'scrobbler',
  name: 'Scrobbling (Last.fm / ListenBrainz)',
  description:
    'Records what you listen to after half a track (or 4 minutes) and shows it as "now playing". Keys and tokens stay on this PC and are never included in settings backups. Track title and artist are sent to the service(s) you enable.',
  defaultEnabled: false,
  deferStart: true,
  defaults: {
    listenbrainzToken: '',
    lastfmApiKey: '',
    lastfmSecret: '',
    lastfmUser: '',
    lastfmPassword: '',
    lastfmSession: ''
  },
  fields: [
    { type: 'section', key: 'lb', label: 'ListenBrainz' },
    { type: 'text', key: 'listenbrainzToken', label: 'User token', secret: true, placeholder: 'from listenbrainz.org/settings', description: 'Leave empty to disable ListenBrainz.' },
    { type: 'section', key: 'lf', label: 'Last.fm' },
    { type: 'text', key: 'lastfmApiKey', label: 'API key', secret: true, description: 'Create a free API account at last.fm/api/account/create.' },
    { type: 'text', key: 'lastfmSecret', label: 'Shared secret', secret: true },
    { type: 'text', key: 'lastfmUser', label: 'Username' },
    { type: 'text', key: 'lastfmPassword', label: 'Password', secret: true, description: 'Only used once by "Connect", then erased. Not stored afterwards.' },
    { type: 'action', key: 'connect', label: 'Connect Last.fm', actionId: 'lastfm-connect' },
    { type: 'text', key: 'lastfmSession', label: 'Session key', secret: true, description: 'Filled in by Connect.' }
  ],

  start(ctx) {
    const { store } = ctx.services
    const failures = new Map<string, string>()

    const refreshStatus = (): void => {
      const s = ctx.settings.get()
      const services = [String(s.listenbrainzToken).trim() ? 'ListenBrainz' : '', String(s.lastfmSession).trim() ? 'Last.fm' : ''].filter(Boolean)
      const errors = [...failures.values()]
      ctx.setStatus(
        errors.length
          ? { error: errors.join(' · ') }
          : { state: services.length ? `Scrobbling active (${services.join(', ')})` : 'Not configured' }
      )
    }

    const post = async (service: string, run: () => Promise<Response>): Promise<void> => {
      try {
        const res = await run()
        // 401/403 means the stored credentials are wrong or were revoked: say so plainly instead of "HTTP 403".
        if (res.status === 401 || res.status === 403) throw new Error('Auth error: check the token / session key')
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        failures.delete(service)
      } catch (err) {
        failures.set(service, `${service}: ${err instanceof Error ? err.message : 'failed'}`)
        ctx.log(`${service} request failed`, err instanceof Error ? err.message : err)
      }
      refreshStatus()
    }

    const lastfmAuth = (): LastfmAuth | null => {
      const s = ctx.settings.get()
      const apiKey = String(s.lastfmApiKey).trim()
      const secret = String(s.lastfmSecret).trim()
      const sessionKey = String(s.lastfmSession).trim()
      return apiKey && secret && sessionKey ? { apiKey, secret, sessionKey } : null
    }

    const submitListenBrainz = (type: ListenType, track: ScrobbleTrack, listenedAt?: number): void => {
      const token = String(ctx.settings.get().listenbrainzToken).trim()
      if (!token) return
      void post('ListenBrainz', () =>
        net.fetch(LISTENBRAINZ_URL, {
          method: 'POST',
          headers: { Authorization: `Token ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(buildListenBrainzPayload(type, track, listenedAt)),
          signal: AbortSignal.timeout(10_000)
        })
      )
    }

    const submitLastfm = (method: 'track.scrobble' | 'track.updateNowPlaying', track: ScrobbleTrack, startedAt?: number): void => {
      const auth = lastfmAuth()
      if (!auth) return
      void post('Last.fm', () =>
        net.fetch(LASTFM_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: buildLastfmBody(method, track, auth, startedAt).toString(),
          signal: AbortSignal.timeout(10_000)
        })
      )
    }

    const tracker = new ScrobbleTracker({
      nowPlaying(track) {
        submitListenBrainz('playing_now', track)
        submitLastfm('track.updateNowPlaying', track)
      },
      scrobble(track, startedAt) {
        submitListenBrainz('single', track, startedAt)
        submitLastfm('track.scrobble', track, startedAt)
      }
    })

    const unsubscribe = store.onChange(({ state }) => tracker.update(state))

    ctx.onAction(async (actionId) => {
      if (actionId !== 'lastfm-connect') return
      const s = ctx.settings.get()
      const apiKey = String(s.lastfmApiKey).trim()
      const secret = String(s.lastfmSecret).trim()
      const user = String(s.lastfmUser).trim()
      const password = String(s.lastfmPassword)
      if (!apiKey || !secret || !user || !password) {
        failures.set('Last.fm', 'Last.fm: fill in API key, secret, username and password first')
        return refreshStatus()
      }
      try {
        const res = await net.fetch(LASTFM_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: buildLastfmSessionBody(apiKey, secret, user, password).toString(),
          signal: AbortSignal.timeout(10_000)
        })
        const json = (await res.json()) as { session?: { key?: string }; message?: string }
        const key = json.session?.key
        if (!key) throw new Error(json.message ?? 'login failed')
        failures.delete('Last.fm')
        ctx.settings.set({ lastfmSession: key, lastfmPassword: '' }) // the password is never kept
      } catch (err) {
        failures.set('Last.fm', `Last.fm: ${err instanceof Error ? err.message : 'login failed'}`)
      }
      refreshStatus()
    })

    ctx.settings.onChange(refreshStatus)
    refreshStatus()
    return () => unsubscribe()
  }
}
