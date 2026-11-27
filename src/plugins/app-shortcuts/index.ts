import { acceleratorFromKey, accelKey, planAppShortcuts } from '../../shared/accelerators'
import { APP_SHORTCUTS, defaultsOf } from '../../shared/shortcuts'
import type { PluginDefinition } from '../types'

const ACTIONS = APP_SHORTCUTS.map((d) => d.id)
const LABEL = Object.fromEntries(APP_SHORTCUTS.map((d) => [d.id, d.label]))
const SEEK_SECONDS = 10

/** Actions that make sense while a key is held down (everything else fires once per press). */
const REPEATABLE = new Set(['seekBack', 'seekForward'])

const FOCUS_SEARCH = `(() => {
  const box = document.querySelector('ytmusic-search-box')
  const input = box && ((box.shadowRoot && box.shadowRoot.querySelector('input')) || box.querySelector('input'))
  if (!input) return false
  input.focus()
  if (input.select) input.select()
  return true
})()`

export const appShortcutsPlugin: PluginDefinition = {
  id: 'app-shortcuts',
  name: 'In-app Shortcuts',
  description: 'Keyboard shortcuts that work while YTM Desktop has focus (never while you type in a text field). Edit them under Keyboard Shortcuts.',
  defaultEnabled: true,
  defaults: defaultsOf(APP_SHORTCUTS),
  fields: [],

  start(ctx) {
    const { windows, providers, store } = ctx.services
    let bindings = new Map<string, string>() // accelerator key -> action id

    const rebuild = (): void => {
      const plan = planAppShortcuts(ctx.settings.get(), ACTIONS)
      bindings = new Map(Object.entries(plan.bindings).map(([action, accel]) => [accelKey(accel), action]))
      const issues = Object.entries(plan.problems)
      ctx.setStatus({
        active: bindings.size,
        problems: JSON.stringify(plan.problems),
        ...(issues.length ? { error: issues.map(([a, why]) => `${LABEL[a] ?? a}: ${why}`).join(' · ') } : {})
      })
    }

    const quiet = (fn: () => Promise<unknown>): void => void fn().catch(() => undefined)
    const execute = (action: string): boolean => {
      const p = providers.active()
      switch (action) {
        case 'playPause':
          quiet(() => p.togglePlay())
          return true
        case 'seekBack':
        case 'seekForward': {
          const s = store.getState()
          if (!s.hasTrack) return false
          const delta = action === 'seekBack' ? -SEEK_SECONDS : SEEK_SECONDS
          const target = Math.min(Math.max(0, s.currentTime + delta), s.duration > 0 ? s.duration : Infinity)
          quiet(() => p.seek(target))
          return true
        }
        case 'mute':
          quiet(() => p.toggleMute())
          return true
        case 'nextTrack':
          quiet(() => p.next())
          return true
        case 'previousTrack':
          quiet(() => p.previous())
          return true
        case 'search': {
          const wc = windows.ytmContents()
          if (!wc || wc.isDestroyed()) return false
          void wc.executeJavaScript(FOCUS_SEARCH, true).catch(() => undefined)
          return true
        }
        case 'equalizer':
          windows.togglePopover('eq')
          return true
        case 'sleepTimer':
          windows.togglePopover('sleep')
          return true
        case 'lyrics':
          if (!windows.lyricsEnabled) return false // leave the key to the page when the plugin is off
          windows.toggleLyrics()
          return true
        case 'theater': {
          if (!windows.lyricsEnabled) return false
          const wc = windows.ytmContents()
          if (wc && !wc.isDestroyed()) void wc.executeJavaScript('window.__ytmdBL && window.__ytmdBL.toggleTheater()', true).catch(() => undefined)
          return true
        }
        default:
          return false
      }
    }

    const stop = windows.addKeyHandler((input) => {
      if (input.type !== 'keyDown' || windows.ytmEditing) return false
      const accel = acceleratorFromKey({ code: input.code, ctrl: input.control, alt: input.alt, shift: input.shift, meta: input.meta })
      if (!accel) return false
      const action = bindings.get(accelKey(accel))
      if (!action) return false
      if (input.isAutoRepeat && !REPEATABLE.has(action)) return true // swallow the repeat, do not toggle again
      return execute(action)
    })

    rebuild()
    ctx.settings.onChange(rebuild)
    return stop
  }
}
