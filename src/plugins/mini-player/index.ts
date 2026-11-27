import type { PluginDefinition } from '../types'

export const miniPlayerPlugin: PluginDefinition = {
  id: 'mini-player',
  name: 'Always-On-Top Mini-Player',
  description: 'Compact floating window with artwork, track info, play/pause, skip and a volume slider.',
  defaultEnabled: true,
  defaults: { alwaysOnTop: true, openOnStart: false },
  fields: [
    { type: 'boolean', key: 'alwaysOnTop', label: 'Keep above other windows' },
    { type: 'boolean', key: 'openOnStart', label: 'Open when the app starts' }
  ],

  start(ctx) {
    const { windows } = ctx.services
    windows.miniPlayerEnabled = true
    windows.setMiniPinned(Boolean(ctx.settings.get().alwaysOnTop))

    ctx.settings.onChange((next) => windows.setMiniPinned(Boolean(next.alwaysOnTop)))

    if (ctx.settings.get().openOnStart) windows.showMini()

    return () => {
      windows.miniPlayerEnabled = false
      windows.destroyMini()
    }
  }
}
