import type { PluginDefinition } from '../types'
import { DiscordRpc, buildActivity } from './rpc'

/** Discord application ids are numeric snowflakes. */
export const CLIENT_ID = /^\d{17,20}$/

export const discordPlugin: PluginDefinition = {
  id: 'discord',
  name: 'Discord Rich Presence',
  description:
    'Show what you are listening to on Discord (title, artist, cover, live progress). Needs your own free Discord Application ID (discord.com/developers/applications). Silent if Discord is not running.',
  defaultEnabled: false,
  defaults: { clientId: '', showArt: true, showWhenPaused: false, showButton: true },
  fields: [
    { type: 'text', key: 'clientId', label: 'Discord Application ID', placeholder: '18–20 digits', description: 'Create an application at discord.com/developers, then paste its Application ID here. The application name is what Discord shows as "Listening to …".' },
    { type: 'boolean', key: 'showArt', label: 'Show album art' },
    { type: 'boolean', key: 'showWhenPaused', label: 'Keep presence while paused' },
    { type: 'boolean', key: 'showButton', label: '"Listen on YouTube Music" button', description: 'Other Discord users can open the song. Discord does not show your own buttons to you.' }
  ],

  start(ctx) {
    const { store } = ctx.services
    let rpc: DiscordRpc | null = null
    let anchor = { at: 0, time: 0 }
    let timer: NodeJS.Timeout | null = null

    const refresh = (): void => {
      if (!rpc) return
      const { showArt, showWhenPaused, showButton } = ctx.settings.get()
      const s = store.getState()
      anchor = { at: Date.now(), time: s.currentTime }
      rpc.setActivity(buildActivity(s, { showArt: Boolean(showArt), showWhenPaused: Boolean(showWhenPaused), showButton: showButton !== false }, Date.now()))
    }

    const launch = (): void => {
      rpc?.stop()
      rpc = null
      const id = String(ctx.settings.get().clientId).trim()
      if (!CLIENT_ID.test(id)) {
        ctx.setStatus({ state: id ? 'Invalid Application ID' : 'Enter your Discord Application ID' })
        return
      }
      rpc = new DiscordRpc(id, (status) =>
        ctx.setStatus({ state: status === 'connected' ? 'Connected to Discord' : status === 'connecting' ? 'Connecting…' : 'Waiting for Discord (connects automatically when it opens)' })
      )
      rpc.start()
      refresh()
    }

    const unsubscribe = store.onChange(({ state, changed }) => {
      if (!rpc) return
      const meaningful = changed.some((k) => k === 'title' || k === 'artist' || k === 'album' || k === 'artworkUrl' || k === 'isPlaying' || k === 'hasTrack' || k === 'isAd')
      // A seek shows up as the position jumping away from where playback should be.
      const expected = anchor.time + (state.isPlaying ? (Date.now() - anchor.at) / 1000 : 0)
      const seeked = changed.includes('currentTime') && Math.abs(expected - state.currentTime) > 3
      if (meaningful || seeked) refresh()
    })
    // Keep the end timestamp honest if the track length arrives late.
    timer = setInterval(() => rpc && store.getState().isPlaying && refresh(), 60_000)

    ctx.settings.onChange((next, prev) => {
      if (next.clientId !== prev.clientId) launch()
      else refresh()
    })
    launch()

    return () => {
      unsubscribe()
      if (timer) clearInterval(timer)
      rpc?.setActivity(null)
      setTimeout(() => rpc?.stop(), 300).unref()
    }
  }
}
