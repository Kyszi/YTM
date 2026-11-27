import { ipcMain } from 'electron'
import { execInPage, whenYtmReady } from '../../main/page-injector'
import { IPC } from '../../shared/constants'
import { RemoteTracker, describeRemote, parseHistory, shouldPoll } from '../../shared/history'
import type { RemoteState } from '../../shared/history'
import { navigateScript, watchEndpoint } from '../../shared/palette'
import { parsePageAction } from '../enhancements/actions'
import type { PluginDefinition } from '../types'
import { fetchHistory } from './inject'

const POLL_INTERVAL_MS = 30_000
const CHECK_EVERY_MS = 15_000

export const otherDevicesPlugin: PluginDefinition = {
  id: 'other-devices',
  name: 'Other Devices (phone)',
  description:
    'Shows what you last played on another device, such as your phone, and lets you continue it here. YouTube Music has no live "playing on another device" signal, so this reads your account\'s listening history while this PC is idle and the window is open (about one small request every 30 s; nothing while playing, minimized or in the tray).',
  defaultEnabled: true,
  defaults: {},
  fields: [{ type: 'action', key: 'check', label: 'Check now', actionId: 'check' }],

  start(ctx) {
    const { windows, store, commands, auth } = ctx.services
    const tracker = new RemoteTracker()
    let state: RemoteState = { status: 'idle' }
    let lastPollAt = 0
    let polling = false
    let pageReady = false
    let unregister: (() => void) | null = null

    const publish = (next: RemoteState): void => {
      state = next
      ctx.setStatus({ state: describeRemote(next), ...(next.status === 'error' ? { error: describeRemote(next) } : {}) })
      // The status chip in the player bar shows it (text only; the page draws it with textContent).
      const wc = windows.ytmContents()
      if (wc && !wc.isDestroyed()) {
        const payload = next.status === 'elsewhere' && next.item ? { title: next.item.title, artist: next.item.artist, playing: next.probablyPlaying === true } : null
        execInPage(wc, `window.__ytmdBar && window.__ytmdBar.setRemote(${JSON.stringify(payload)});`)
      }
      unregister?.()
      unregister = null
      if (next.status === 'elsewhere' && next.item) {
        const item = next.item
        unregister = commands.register([
          { id: 'remote:continue', group: 'Other devices', title: `Continue on this PC: ${item.title}`, keywords: 'phone other device resume here', run: () => continueHere() },
          { id: 'remote:dismiss', group: 'Other devices', title: 'Dismiss the other-device notice', keywords: 'hide phone', run: () => dismiss() }
        ])
      }
    }

    const continueHere = async (): Promise<void> => {
      const item = state.item
      const endpoint = item ? watchEndpoint(item.videoId) : null
      const wc = windows.ytmContents()
      if (!endpoint || !wc || wc.isDestroyed()) return
      await wc.executeJavaScript(navigateScript(endpoint), true).catch(() => undefined)
    }

    const dismiss = (): void => {
      if (state.item) tracker.dismiss(state.item.videoId)
      publish({ status: 'idle', checkedAt: Date.now() })
    }

    /** One check. Never throws: a failure is shown in Settings instead of being swallowed. */
    const poll = async (): Promise<void> => {
      const wc = windows.ytmContents()
      if (polling || !wc || wc.isDestroyed()) return
      polling = true
      lastPollAt = Date.now()
      try {
        const result = (await wc.executeJavaScript(`(${fetchHistory.toString()})(${auth.oauthSignedIn()})`, true)) as { status?: unknown; loggedIn?: unknown; body?: unknown }
        if (result?.loggedIn !== true) return publish({ status: 'signed-out', checkedAt: Date.now() })
        if (result.status === 401 || result.status === 403) return publish({ status: 'error', message: `YouTube refused the request (${result.status}); sign in again`, checkedAt: Date.now() })
        if (typeof result.status !== 'number' || result.status < 200 || result.status >= 300 || typeof result.body !== 'string' || result.body === '') {
          return publish({ status: 'error', message: `unexpected answer (${String(result.status)})`, checkedAt: Date.now() })
        }
        const items = parseHistory(JSON.parse(result.body))
        publish(tracker.ingest(items, Date.now()))
      } catch (err) {
        ctx.log('history check failed', err instanceof Error ? err.message : err)
        publish({ status: 'error', message: err instanceof Error ? err.message.slice(0, 120) : 'failed', checkedAt: Date.now() })
      } finally {
        polling = false
      }
    }

    // What this PC played itself must never be reported as "elsewhere".
    store.onChange(({ state: s, changed }) => {
      if (changed.includes('videoId') && s.videoId && s.isPlaying) tracker.noteLocal(s.videoId)
      if (changed.includes('isPlaying') && s.isPlaying && state.status === 'elsewhere') publish({ status: 'idle', checkedAt: Date.now() })
    })
    const initial = store.getState()
    if (initial.videoId) tracker.noteLocal(initial.videoId)

    const stopReady = whenYtmReady(windows, () => {
      pageReady = true
      lastPollAt = Date.now() - POLL_INTERVAL_MS + 4_000 // first look a few seconds after the page is up
    })

    // A slow check of "should I look now?"; the look itself is one small request.
    const timer = setInterval(() => {
      const win = windows.mainWindow
      const visible = !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()
      if (shouldPoll({ enabled: true, windowVisible: visible, localPlaying: store.getState().isPlaying, pageReady, now: Date.now(), lastPollAt, intervalMs: POLL_INTERVAL_MS })) void poll()
    }, CHECK_EVERY_MS)
    timer.unref()

    // The chip in the player bar asks to continue / dismiss through the whitelisted action channel.
    const onAction = (event: Electron.IpcMainEvent, value: unknown): void => {
      const wc = windows.ytmContents()
      if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame) return
      const action = parsePageAction(value)
      if (action === 'continue-remote') void continueHere()
    }
    ipcMain.on(IPC.ytmAction, onAction)

    ctx.onAction(async (actionId) => {
      if (actionId === 'check') await poll()
    })
    ctx.registerCommands([{ id: 'remote:check', group: 'Other devices', title: 'Check what is playing on other devices', keywords: 'phone refresh history', run: () => poll() }])

    ctx.setStatus({ state: describeRemote(state) })
    return () => {
      clearInterval(timer)
      stopReady()
      unregister?.()
      ipcMain.removeListener(IPC.ytmAction, onAction)
      const wc = windows.ytmContents()
      if (wc && !wc.isDestroyed()) execInPage(wc, 'window.__ytmdBar && window.__ytmdBar.setRemote(null);')
    }
  }
}
