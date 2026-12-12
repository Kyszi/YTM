import { randomBytes } from 'node:crypto'
import { playLibraryPlaylist, readLibraryPlaylists } from '../../main/playlists'
import { openExternalSafe } from '../../main/security/external'
import { DEFAULT_API_PORT, STREAM_DECK_PLUGIN_URL } from '../../shared/constants'
import type { PluginDefinition } from '../types'
import { ARM_TTL_MS, PairingManager } from './pairing'
import { ApiServer } from './server'

const newToken = (): string => randomBytes(18).toString('hex')

export const streamDeckApiPlugin: PluginDefinition = {
  id: 'stream-deck-api',
  name: 'Stream Deck',
  description:
    'Connect the Elgato Stream Deck plugin with one click (no copying tokens). Runs a local API on 127.0.0.1 only; every request needs a token that the Stream Deck receives through the pairing prompt.',
  defaultEnabled: true,
  deferStart: true,
  defaults: { port: DEFAULT_API_PORT, requireToken: true, token: '' },
  fields: [
    { type: 'action', key: 'download', label: 'Download Stream Deck Plugin', actionId: 'download-plugin', description: 'Downloads com.ytmdesktop.streamdeck.streamDeckPlugin from the latest GitHub release; double-click it to install it in the Elgato Stream Deck app.' },
    { type: 'action', key: 'connect', label: 'Connect Stream Deck', actionId: 'connect', description: 'Opens a 2 minute window in which the Stream Deck plugin can pair without a second prompt.' },
    { type: 'action', key: 'regenerate', label: 'Regenerate token', actionId: 'regenerate', description: 'Disconnects every paired device. They ask to pair again (you approve once).' },
    { type: 'number', key: 'port', label: 'Port', description: 'Restarts the server when changed.', min: 1024, max: 65535, step: 1 },
    {
      type: 'boolean',
      key: 'requireToken',
      label: 'Require bearer token',
      description: 'On by default: other programs on this PC cannot control playback without it. Turn off only if you accept that any program on this PC can.'
    },
    { type: 'text', key: 'token', label: 'Bearer token (manual setup)', secret: true, placeholder: 'Generated automatically', description: 'Only needed to set up a client by hand (Stream Deck: Advanced / Manual token).' }
  ],

  start(ctx) {
    const { windows, commands, plugins } = ctx.services
    let server: ApiServer | null = null
    let restarting: Promise<void> = Promise.resolve()
    let generatingToken = false
    let armedTimer: NodeJS.Timeout | null = null

    const currentToken = (): string | null => {
      const { requireToken, token } = ctx.settings.get()
      return requireToken && token ? String(token) : null
    }

    const pairing = new PairingManager({
      now: () => Date.now(),
      token: currentToken,
      // Our own consent panel (see WindowManager.askPairing): Deny is the default, Esc / click-away / closing all deny.
      confirm: ({ client, code }) => windows.askPairing({ client, code }),
      onPending: () => watchPairing() // keep the status label honest until the request settles
    })

    let lastStatus = ''
    const publish = (running: { port: number; clients: number } | null): void => {
      const armedUntil = pairing.armedUntilMs()
      const status = {
        running: running !== null,
        ...(running ? { port: running.port, clients: running.clients, address: `127.0.0.1:${running.port}` } : { clients: 0 }),
        pairing: pairing.isPending() ? 'waiting for your approval' : armedUntil ? 'ready to pair' : 'idle',
        armedUntil
      }
      const json = JSON.stringify(status)
      if (json === lastStatus) return // the 1.5 s poll must not re-broadcast an unchanged status
      lastStatus = json
      ctx.setStatus(status)
    }
    let lastRunning: { port: number; clients: number } | null = null
    const republish = (): void => publish(lastRunning)

    // The status label only changes by itself while a pairing is armed or pending (a prompt is open, the 2 minute window
    // runs out). So a 1.5 s poll exists only during that time; it used to tick for the whole life of the app.
    let pairingWatch: NodeJS.Timeout | null = null
    const watchPairing = (): void => {
      if (pairingWatch) return
      pairingWatch = setInterval(() => {
        republish()
        if (!pairing.isPending() && !pairing.armedUntilMs() && pairingWatch) {
          clearInterval(pairingWatch)
          pairingWatch = null
        }
      }, 1500)
    }

    // The three features a key can toggle, as a small read-only summary (the keys show the state).
    const extras = (): Record<string, unknown> => {
      const list = plugins.list()
      const eq = list.find((p) => p.id === 'equalizer')
      const sleep = list.find((p) => p.id === 'sleep-timer')
      return {
        eq: { enabled: eq?.enabled === true, preset: String(eq?.settings['preset'] ?? 'flat') },
        sleep: { active: sleep?.status['active'] === true, remaining: String(sleep?.status['remaining'] ?? '') },
        mini: { visible: windows.isMiniVisible() }
      }
    }

    /** Whitelisted commands (the server validates the id's shape; this maps it to app behaviour). */
    const runCommand = async (id: string): Promise<boolean> => {
      const eqToggle = /^eq:toggle:([a-z0-9-]+)$/.exec(id)
      if (eqToggle) {
        const eq = plugins.list().find((p) => p.id === 'equalizer')
        if (!eq) return false
        const preset = eqToggle[1]
        if (eq.enabled && eq.settings['preset'] === preset) {
          await plugins.setEnabled('equalizer', false) // pressing the active preset again switches the EQ off
        } else {
          await plugins.setEnabled('equalizer', true)
          plugins.setSettings('equalizer', { preset })
        }
        return true
      }
      const sleepToggle = /^sleep:toggle:(\d+|track)$/.exec(id)
      if (sleepToggle) {
        const active = plugins.list().find((p) => p.id === 'sleep-timer')?.status['active'] === true
        return commands.run(active ? 'sleep:cancel' : `sleep:start:${sleepToggle[1]}`)
      }
      return commands.run(id)
    }

    const launch = async (): Promise<void> => {
      let { port, requireToken, token } = ctx.settings.get()
      if (requireToken && !token) {
        token = newToken()
        generatingToken = true // storing the new token must not bounce the server we are about to start
        try {
          ctx.settings.set({ token })
        } finally {
          generatingToken = false
        }
      }
      const next = new ApiServer({
        provider: () => ctx.services.providers.active(),
        store: ctx.services.store,
        port: Number(port),
        token: requireToken ? String(token) : null,
        version: ctx.services.appVersion,
        pairing,
        onToggleLyrics: () => {
          if (!windows.lyricsEnabled) return false
          windows.toggleLyrics()
          return true
        },
        playlists: {
          list: () => readLibraryPlaylists(windows),
          play: (id) => playLibraryPlaylist(windows, id)
        },
        runCommand,
        extras
      })
      next.onClientsChanged = (clients) => {
        lastRunning = { port: next.port, clients }
        publish(lastRunning)
      }
      try {
        const bound = await next.start()
        server = next
        ctx.log(`listening on 127.0.0.1:${bound}`)
        lastRunning = { port: bound, clients: 0 }
        publish(lastRunning)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        const message = code === 'EADDRINUSE' ? `Port ${port} is already in use` : String(err)
        ctx.log('failed to start', message)
        lastRunning = null
        lastStatus = ''
        ctx.setStatus({ running: false, error: message })
        await next.stop().catch(() => undefined)
      }
    }

    const restart = (): Promise<void> => {
      restarting = restarting.then(async () => {
        const old = server
        server = null
        await old?.stop().catch(() => undefined)
        await launch()
      })
      return restarting
    }

    ctx.settings.onChange((next, prev) => {
      if (generatingToken) return
      if (next.port !== prev.port || next.requireToken !== prev.requireToken || next.token !== prev.token) {
        pairing.reset() // a request made against the old token must never be answered with the new one
        void restart()
      }
    })

    ctx.onAction(async (actionId) => {
      if (actionId === 'connect') {
        pairing.arm()
        if (armedTimer) clearTimeout(armedTimer)
        armedTimer = setTimeout(republish, ARM_TTL_MS + 100) // the "ready to pair" state expires on its own
        watchPairing()
        republish()
      } else if (actionId === 'download-plugin') {
        openExternalSafe(STREAM_DECK_PLUGIN_URL) // the browser downloads the file; https only
      } else if (actionId === 'regenerate') {
        pairing.reset()
        ctx.settings.set({ token: newToken(), requireToken: true }) // changes the token -> restarts the server, dropping every client
      }
    })

    void restart()

    return async () => {
      if (pairingWatch) clearInterval(pairingWatch)
      if (armedTimer) clearTimeout(armedTimer)
      pairing.reset()
      await restarting
      await server?.stop().catch(() => undefined)
      server = null
    }
  }
}
