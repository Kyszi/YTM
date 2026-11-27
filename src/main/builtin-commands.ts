import type { PluginManager } from '../plugins/manager'
import { NAV_TARGETS, READ_PLAYLISTS_SCRIPT, browseEndpoint, navigateScript, parsePlaylists, searchEndpoint } from '../shared/palette'
import { SETTINGS_TABS } from '../shared/settings-schema'
import type { AppServices } from '../plugins/types'
import type { UpdateManager } from './updater'

/** App-wide palette entries (playback, windows, plugin on/off). Plugins add their own on top. */
export function registerBuiltinCommands(services: AppServices, plugins: PluginManager, updater: UpdateManager): void {
  const { providers, windows, commands } = services
  const p = () => providers.active()
  const inPage = (script: string | null): void => {
    const wc = windows.ytmContents()
    if (script && wc && !wc.isDestroyed()) void wc.executeJavaScript(script, true).catch(() => undefined)
  }

  commands.register([
    { id: 'playback:toggle', group: 'Playback', title: 'Play / Pause', keywords: 'resume stop', run: () => p().togglePlay() },
    { id: 'playback:next', group: 'Playback', title: 'Next track', keywords: 'skip forward', run: () => p().next() },
    { id: 'playback:previous', group: 'Playback', title: 'Previous track', keywords: 'back restart', run: () => p().previous() },
    { id: 'playback:mute', group: 'Playback', title: 'Mute / Unmute', keywords: 'silence', run: () => p().toggleMute() },
    { id: 'playback:volume-up', group: 'Playback', title: 'Volume up 10%', keywords: 'louder', run: async () => void (await p().volumeUp(10)) },
    { id: 'playback:volume-down', group: 'Playback', title: 'Volume down 10%', keywords: 'quieter', run: async () => void (await p().volumeDown(10)) },
    { id: 'playback:shuffle', group: 'Playback', title: 'Shuffle on / off', keywords: 'random queue mix', run: () => p().toggleShuffle() },
    { id: 'playback:repeat', group: 'Playback', title: 'Repeat: cycle off / all / one', keywords: 'loop again', run: () => p().cycleRepeat() },
    { id: 'playback:like', group: 'Playback', title: 'Like / unlike this song', keywords: 'heart favorite', run: () => p().like() },
    { id: 'playback:dislike', group: 'Playback', title: 'Dislike this song', keywords: 'thumbs down', run: () => p().dislike() },
    { id: 'app:settings', group: 'App', title: 'Open settings', keywords: 'preferences plugins options', run: () => windows.openSettings() },
    { id: 'app:equalizer', group: 'App', title: 'Open equalizer & sound panel', keywords: 'eq bass treble normalize volume booster', run: () => windows.openPopover('eq') },
    { id: 'app:sleep-panel', group: 'App', title: 'Open sleep timer panel', keywords: 'timer stop pause countdown', run: () => windows.openPopover('sleep') },
    { id: 'nav:back', group: 'Go to', title: 'Go back', keywords: 'previous page history', run: () => windows.navBack() },
    { id: 'nav:forward', group: 'Go to', title: 'Go forward', keywords: 'next page history', run: () => windows.navForward() },
    { id: 'app:mini-player', group: 'App', title: 'Toggle mini player', keywords: 'floating compact', run: () => windows.toggleMini() },
    { id: 'app:reload', group: 'App', title: 'Reload YouTube Music', keywords: 'refresh', run: () => windows.reloadYtm() },
    { id: 'app:updates', group: 'App', title: 'Check for updates', keywords: 'upgrade version', run: async () => void (await updater.check()) }
  ])

  // Jump around YouTube Music without reloading the page (the song keeps playing).
  commands.register([
    ...NAV_TARGETS.map((t) => ({
      id: t.id,
      group: 'Go to',
      title: t.title,
      keywords: t.keywords,
      run: () => {
        const endpoint = browseEndpoint(t.browseId)
        inPage(endpoint ? navigateScript(endpoint) : null)
      }
    })),
    {
      id: 'nav:search',
      group: 'Search',
      title: 'Search YouTube Music',
      keywords: 'find songs albums artists playlists',
      run: (query?: string) => {
        const endpoint = searchEndpoint(query)
        if (endpoint) inPage(navigateScript(endpoint))
      }
    },
    ...SETTINGS_TABS.map((t) => ({
      id: `settings:${t.id}`,
      group: 'Settings',
      title: `Settings: ${t.label}`,
      keywords: t.blurb,
      run: () => windows.openSettings(t.id)
    }))
  ])

  // The user's own playlists (read from the sidebar each time the palette opens; the page is untrusted, so the list is validated).
  let playlistCommands: (() => void) | null = null
  commands.onBeforeList(async () => {
    const wc = windows.ytmContents()
    if (!wc || wc.isDestroyed() || wc.isLoading()) return
    const playlists = parsePlaylists(await wc.executeJavaScript(READ_PLAYLISTS_SCRIPT, true).catch(() => '[]'))
    playlistCommands?.()
    playlistCommands = commands.register(
      playlists.map((pl, i) => ({
        id: `playlist:${i}`,
        group: 'Playlists',
        title: `Playlist: ${pl.title}`,
        keywords: 'open library mine',
        run: () => {
          const endpoint = browseEndpoint(pl.browseId)
          inPage(endpoint ? navigateScript(endpoint) : null)
        }
      }))
    )
  })

  // Turn every plugin on/off from the keyboard.
  for (const info of plugins.list()) {
    commands.register([
      {
        id: `plugin:enable:${info.id}`,
        group: 'Plugins',
        title: `Enable ${info.name}`,
        keywords: 'turn on plugin',
        run: () => plugins.setEnabled(info.id, true)
      },
      {
        id: `plugin:disable:${info.id}`,
        group: 'Plugins',
        title: `Disable ${info.name}`,
        keywords: 'turn off plugin',
        run: () => plugins.setEnabled(info.id, false)
      }
    ])
  }
}
