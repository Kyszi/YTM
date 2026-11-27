import { appearancePlugin } from './appearance'
import { appShortcutsPlugin } from './app-shortcuts'
import { discordPlugin } from './discord'
import { enhancementsPlugin } from './enhancements'
import { equalizerPlugin } from './equalizer'
import { hotkeysPlugin } from './hotkeys'
import { lyricsPlugin } from './lyrics'
import { miniPlayerPlugin } from './mini-player'
import { notificationsPlugin } from './notifications'
import { otherDevicesPlugin } from './other-devices'
import { playbackPolishPlugin } from './playback-polish'
import { scrobblerPlugin } from './scrobbler'
import { sleepTimerPlugin } from './sleep-timer'
import { soundPlugin } from './sound'
import { sponsorBlockPlugin } from './sponsorblock'
import { streamDeckApiPlugin } from './stream-deck-api'
import { trayPlugin } from './tray'
import { visualizerPlugin } from './visualizer'
import type { PluginDefinition } from './types'

/** Built-in plugins, statically imported (no runtime code loading). Add new ones here. */
export const builtinPlugins: PluginDefinition[] = [
  streamDeckApiPlugin,
  trayPlugin,
  miniPlayerPlugin,
  equalizerPlugin,
  appearancePlugin,
  enhancementsPlugin,
  lyricsPlugin,
  playbackPolishPlugin,
  visualizerPlugin,
  sleepTimerPlugin,
  soundPlugin,
  sponsorBlockPlugin,
  discordPlugin,
  scrobblerPlugin,
  hotkeysPlugin,
  appShortcutsPlugin,
  notificationsPlugin,
  otherDevicesPlugin
]
