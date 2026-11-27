import { Menu, Tray, app, nativeImage } from 'electron'
import { join } from 'node:path'
import type { PluginDefinition } from '../types'

export const trayPlugin: PluginDefinition = {
  id: 'tray',
  name: 'System Tray & Background Mode',
  description: 'Minimize to tray, keep music playing in the background and control it from the tray menu.',
  defaultEnabled: true,
  defaults: { closeToTray: true, startMinimized: false },
  fields: [
    { type: 'boolean', key: 'closeToTray', label: 'Close button minimizes to tray', description: 'Quit from the tray menu.' },
    { type: 'boolean', key: 'startMinimized', label: 'Start minimized to tray' }
  ],

  start(ctx) {
    const { providers, store, windows } = ctx.services
    const icon = nativeImage.createFromPath(join(app.getAppPath(), 'resources', 'tray.png'))
    const tray = new Tray(icon)

    const safe = (fn: () => Promise<unknown>): void => {
      void fn().catch((err) => ctx.log('tray action failed', err))
    }

    const build = (): void => {
      const s = store.getState()
      tray.setToolTip(s.hasTrack ? `${s.title} — ${s.artist}`.slice(0, 120) : 'YTM Desktop')
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: s.hasTrack ? `${s.title}` : 'YTM Desktop', enabled: false },
          { type: 'separator' },
          { label: s.isPlaying ? 'Pause' : 'Play', click: () => safe(() => providers.active().togglePlay()) },
          { label: 'Next', click: () => safe(() => providers.active().next()) },
          { label: 'Previous', click: () => safe(() => providers.active().previous()) },
          { label: s.isMuted ? 'Unmute' : 'Mute', click: () => safe(() => providers.active().toggleMute()) },
          { type: 'separator' },
          { label: 'Show / Hide window', click: () => windows.toggleMainVisibility() },
          { label: 'Mini player', visible: windows.miniPlayerEnabled, click: () => windows.toggleMini() },
          { type: 'separator' },
          { label: 'Quit', click: () => app.quit() }
        ])
      )
    }

    build()
    tray.on('click', () => windows.toggleMainVisibility())
    tray.on('double-click', () => windows.showMain())

    const unsubscribe = store.onChange(({ changed }) => {
      if (changed.some((k) => k === 'title' || k === 'artist' || k === 'isPlaying' || k === 'isMuted' || k === 'hasTrack')) {
        build()
      }
    })

    const apply = (): void => {
      const { closeToTray, startMinimized } = ctx.settings.get()
      windows.closeToTray = Boolean(closeToTray)
      windows.startHidden = Boolean(startMinimized)
    }
    apply()
    ctx.settings.onChange(apply)

    return () => {
      unsubscribe()
      windows.closeToTray = false
      windows.startHidden = false
      tray.destroy()
      // If the window was hidden in the tray, make sure the user is not left with no UI.
      if (!windows.quitting) windows.showMain()
    }
  }
}
