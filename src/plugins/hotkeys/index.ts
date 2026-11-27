import { globalShortcut } from 'electron'
import { GLOBAL_SHORTCUTS, defaultsOf } from '../../shared/shortcuts'
import type { PluginDefinition } from '../types'
import { planHotkeys } from './accelerators'

const ACTIONS = GLOBAL_SHORTCUTS.map((d) => d.id)
const LABEL = Object.fromEntries(GLOBAL_SHORTCUTS.map((d) => [d.id, d.label]))

/** While the Settings window records a key press, global shortcuts are paused; they come back on their own if it never says so. */
const SUSPEND_SAFETY_MS = 30_000

export const hotkeysPlugin: PluginDefinition = {
  id: 'hotkeys',
  name: 'Global Hotkeys',
  description:
    'System-wide keyboard shortcuts that work while another app has focus, from the tray, or behind a game. Edit them under Keyboard Shortcuts.',
  defaultEnabled: false,
  defaults: defaultsOf(GLOBAL_SHORTCUTS),
  fields: [], // edited by the Keyboard Shortcuts tab (click-to-record), not by generic text fields

  start(ctx) {
    const { providers, windows } = ctx.services
    const registered = new Set<string>()
    let suspended = false
    let safety: NodeJS.Timeout | null = null

    const quiet = (fn: () => Promise<unknown>): (() => void) => () => void fn().catch(() => undefined)
    const run: Record<string, () => void> = {
      playPause: quiet(() => providers.active().togglePlay()),
      next: quiet(() => providers.active().next()),
      previous: quiet(() => providers.active().previous()),
      volumeUp: quiet(() => providers.active().volumeUp(5)),
      volumeDown: quiet(() => providers.active().volumeDown(5)),
      mute: quiet(() => providers.active().toggleMute()),
      like: quiet(() => providers.active().like()),
      dislike: quiet(() => providers.active().dislike()),
      toggleMini: () => windows.toggleMini(),
      toggleWindow: () => windows.toggleMainVisibility(),
      focusPalette: () => {
        windows.showMain()
        windows.openPalette()
      }
    }

    const unregisterOurs = (): void => {
      for (const accel of registered) globalShortcut.unregister(accel)
      registered.clear()
    }

    const apply = (): void => {
      unregisterOurs()
      if (suspended) {
        ctx.setStatus({ active: 0, paused: 'recording a shortcut…', problems: '{}' })
        return
      }
      const plan = planHotkeys(ctx.settings.get(), ACTIONS)
      const problems = { ...plan.problems }
      for (const [action, accel] of Object.entries(plan.register)) {
        let ok = false
        try {
          ok = globalShortcut.register(accel, run[action])
        } catch {
          ok = false
        }
        if (ok) registered.add(accel)
        else problems[action] = `${accel} is already in use by Windows or another app`
      }
      const issues = Object.entries(problems)
      ctx.setStatus({
        active: registered.size,
        problems: JSON.stringify(problems),
        ...(issues.length ? { error: issues.map(([a, why]) => `${LABEL[a] ?? a}: ${why}`).join(' · ') } : {})
      })
    }

    const resume = (): void => {
      if (safety) clearTimeout(safety)
      safety = null
      if (!suspended) return
      suspended = false
      apply()
    }

    ctx.onAction((actionId) => {
      if (actionId === 'suspend') {
        suspended = true
        if (safety) clearTimeout(safety)
        safety = setTimeout(resume, SUSPEND_SAFETY_MS)
        apply()
      } else if (actionId === 'resume') resume()
    })

    apply()
    ctx.settings.onChange(apply)
    return () => {
      if (safety) clearTimeout(safety)
      unregisterOurs()
    }
  }
}
