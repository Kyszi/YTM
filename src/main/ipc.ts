import { BrowserWindow, dialog, ipcMain, session } from 'electron'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { IPC, YTM_PARTITION } from '../shared/constants'
import type { GeneralSettings, PlayerCommandName, SettingValue } from '../shared/types'
import { parseStep } from '../shared/volume'
import {
  isActionId,
  isPlainObject,
  isPlayerCommand,
  isPluginId,
  parseNumberInRange,
  sanitizeGeneralPatch
} from './security/validators'
import { PluginManager } from '../plugins/manager'
import type { AppServices } from '../plugins/types'
import { looksMasked, redactSecretSettings, secretKeysOf } from '../shared/secrets-mask'
import { PROGRESS_KEYS } from './providers/player-store'
import { getRendererVars } from './appearance-state'
import { MAX_BACKUP_BYTES, buildBackup, parseBackup } from './backup'
import { getLyrics } from './lyrics-state'
import { sanitizePaletteArg } from '../shared/palette'
import { applyGeneralSettings } from './media/media-keys'
import { clearCacheOnly, signOutAndClear } from './session/account'
import { MAX_COOKIE_IMPORT_BYTES, importCookies, parseCookieImport } from './session/cookie-import'
import { DEVICE_VERIFICATION_URL } from './session/device-auth'
import type { DeviceAuth } from './session/device-auth'
import { openExternalSafe } from './security/external'
import type { UpdateManager } from './updater'
import { isTrustedRendererUrl } from './windows/window-manager'

type AnyEvent = IpcMainEvent | IpcMainInvokeEvent

/** Largest settings patch we accept from a renderer (custom CSS can be long). */
const MAX_PATCH_STRING = 50_000

/** Wires renderer <-> main IPC. Every handler verifies the sender is one of our own pages. */
export function registerIpc(services: AppServices, plugins: PluginManager, updater: UpdateManager, deviceAuth: DeviceAuth): void {
  const { windows, providers, store, settings } = services

  /**
   * A message is only honoured when it comes from the MAIN frame of one of OUR renderer
   * windows (checked by webContents identity, not just URL) and that frame is on our own origin.
   * The YouTube page and the sign-in popup can never reach these channels.
   */
  const trusted = (event: AnyEvent): boolean =>
    windows.ownsRenderer(event.sender) &&
    event.senderFrame === event.sender.mainFrame &&
    isTrustedRendererUrl(event.senderFrame?.url ?? '')

  const on = (channel: string, fn: (event: IpcMainEvent, ...args: unknown[]) => void): void => {
    ipcMain.on(channel, (event, ...args) => {
      if (trusted(event)) fn(event, ...args)
    })
  }
  const handle = (channel: string, fn: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!trusted(event)) throw new Error('Untrusted sender')
      return fn(event, ...args)
    })
  }

  const senderWindow = (event: AnyEvent): BrowserWindow | null => BrowserWindow.fromWebContents(event.sender)

  // ---- window controls (the titlebar lives in the main window, the mini-player has its own)
  on(IPC.winMinimize, (e) => senderWindow(e)?.minimize())
  on(IPC.winToggleMaximize, (e) => {
    const win = senderWindow(e)
    if (win && win === windows.mainWindow) windows.toggleMaximize()
  })
  on(IPC.winClose, (e) => senderWindow(e)?.close())
  handle(IPC.winIsMaximized, (e) => senderWindow(e)?.isMaximized() ?? false)
  on(IPC.winOpenSettings, () => windows.openSettings())
  on(IPC.winCloseSettings, () => windows.closeSettings())
  on(IPC.winToggleMini, () => windows.toggleMini())
  on(IPC.winHideMini, () => windows.hideMini())
  on(IPC.winMiniMode, (_e, mode) => {
    if (mode === 'compact' || mode === 'card') windows.setMiniMode(mode)
  })
  on(IPC.winPinMini, (_e, pinned) => {
    if (typeof pinned === 'boolean') windows.setMiniPinned(pinned)
  })

  // ---- player
  handle(IPC.playerGetState, () => store.getState())
  handle(IPC.playerCommand, async (_e, name, arg) => {
    if (!isPlayerCommand(name)) throw new Error('Unknown command')
    const p = providers.active()
    const level = parseNumberInRange(arg, 0, 100)
    switch (name as PlayerCommandName) {
      case 'play':
        return p.play()
      case 'pause':
        return p.pause()
      case 'toggle-play':
        return p.togglePlay()
      case 'next':
        return p.next()
      case 'previous':
        return p.previous()
      case 'volume':
        if (level === null) throw new Error('volume must be 0..100')
        await p.setVolume(level)
        return
      case 'seek': {
        const t = parseNumberInRange(arg, 0, 86400)
        if (t === null) throw new Error('invalid seek time')
        return p.seek(t)
      }
      case 'volume-up':
        await p.volumeUp(arg === undefined ? undefined : (parseStep(arg) ?? undefined))
        return
      case 'volume-down':
        await p.volumeDown(arg === undefined ? undefined : (parseStep(arg) ?? undefined))
        return
      case 'mute':
        return p.mute()
      case 'unmute':
        return p.unmute()
      case 'toggle-mute':
        return p.toggleMute()
      case 'like':
        return p.like()
      case 'dislike':
        return p.dislike()
      case 'shuffle':
        return p.toggleShuffle()
      case 'repeat':
        return p.cycleRepeat()
      default:
        throw new Error(`Unknown command: ${String(name)}`)
    }
  })

  store.onChange(({ state, changed }) => {
    // The position ticks several times a second: only the windows that draw it hear about it.
    if (changed.every((k) => PROGRESS_KEYS.has(k))) windows.broadcastProgress(IPC.playerState, state)
    else windows.broadcast(IPC.playerState, state)
  })

  // ---- plugins
  // Renderers never receive secrets in clear text (API token, scrobbler keys): they get a mask.
  handle(IPC.pluginsList, () => redactSecretSettings(plugins.list()))
  handle(IPC.pluginsSetEnabled, (_e, id, enabled) => {
    if (!isPluginId(id) || typeof enabled !== 'boolean') throw new Error('Invalid arguments')
    return plugins.setEnabled(id, enabled)
  })
  handle(IPC.pluginsSetSettings, (_e, id, patch) => {
    if (!isPluginId(id) || !isPlainObject(patch)) throw new Error('Invalid arguments')
    const clean: Record<string, SettingValue> = {}
    for (const [k, v] of Object.entries(patch).slice(0, 100)) {
      if (looksMasked(v)) continue // the mask is a placeholder: writing it back must never replace a real secret
      if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) clean[k] = v
      else if (typeof v === 'string' && v.length <= MAX_PATCH_STRING) clean[k] = v
    }
    plugins.setSettings(id, clean)
  })
  handle(IPC.pluginsRunAction, (_e, id, actionId) => {
    if (!isPluginId(id) || !isActionId(actionId)) throw new Error('Invalid arguments')
    return plugins.runAction(id, actionId)
  })
  plugins.onChanged((list) => windows.broadcast(IPC.pluginsChanged, redactSecretSettings(list)))
  handle(IPC.pluginsRevealSecret, (e, id, key) => {
    if (!isPluginId(id) || typeof key !== 'string' || key.length > 60) throw new Error('Invalid arguments')
    if (!windows.isSettingsSender(e.sender)) throw new Error('Only the Settings window can reveal a secret')
    const info = plugins.list().find((p) => p.id === id)
    if (!info || !secretKeysOf(info).includes(key)) throw new Error('Not a secret setting')
    return String(info.settings[key] ?? '')
  })

  // ---- account / session
  handle(IPC.accountSignOut, async () => {
    const parent = windows.mainWindow ?? undefined
    const options = {
      type: 'warning' as const,
      buttons: ['Sign out & clear data', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Sign out / switch Google account',
      message: 'Sign out and clear the browsing data stored by this app?',
      detail: 'This removes your Google/YouTube login, cookies and cached site data from this app only. Your app settings are kept. You can then sign in with the same or a different Google account.'
    }
    const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
    if (response !== 0) return false
    await signOutAndClear(session.fromPartition(YTM_PARTITION))
    await deviceAuth.signOut()
    windows.reloadYtm()
    return true
  })
  handle(IPC.accountClearCache, async () => {
    await clearCacheOnly(session.fromPartition(YTM_PARTITION))
  })
  // Open YouTube Music in the user's normal browser (https only, fixed URL; used with cookie import).
  handle(IPC.accountOpenBrowser, () => {
    openExternalSafe('https://music.youtube.com/')
  })
  // Device-code login (primary). Secrets never leave the main process.
  handle(IPC.accountDeviceGet, () => deviceAuth.getConfig())
  handle(IPC.accountDeviceSet, async (_e, clientId, clientSecret) => {
    if ((typeof clientId === 'string' && clientId.length > 512) || (typeof clientSecret === 'string' && clientSecret.length > 512)) {
      return { ok: false, message: 'That value is too long.', config: deviceAuth.getConfig() }
    }
    const r = await deviceAuth.setConfig(typeof clientId === 'string' ? clientId.trim() : '', typeof clientSecret === 'string' ? clientSecret.trim() : '')
    return { ...r, config: deviceAuth.getConfig() }
  })
  handle(IPC.accountDeviceStart, () => deviceAuth.start())
  handle(IPC.accountDeviceWait, async () => {
    const result = await deviceAuth.wait()
    if (result.ok) windows.reloadAfterAuth('device-code login')
    return result
  })
  handle(IPC.accountDeviceOpen, () => {
    openExternalSafe(DEVICE_VERIFICATION_URL)
  })
  handle(IPC.accountDeviceCancel, () => deviceAuth.cancel())
  handle(IPC.accountDeviceSignOut, async () => {
    await deviceAuth.signOut()
    return deviceAuth.getConfig()
  })
  // Backup sign-in 2: import exported cookies into the isolated partition.
  handle(IPC.accountImportCookies, async (_e, text) => {
    if (typeof text !== 'string' || text.length > MAX_COOKIE_IMPORT_BYTES) {
      return { ok: false, imported: 0, skipped: 0, message: 'That is too large to be a cookie export.' }
    }
    const result = await importCookies(session.fromPartition(YTM_PARTITION), parseCookieImport(text))
    if (result.ok) windows.reloadAfterAuth('cookie import')
    return { ok: result.ok, imported: result.imported, skipped: result.skipped, message: result.message }
  })
  handle(IPC.settingsTakeTab, () => windows.takePendingSettingsTab())

  // ---- settings backup / share
  const knownPlugins = () =>
    plugins.list().map((p) => ({ id: p.id, defaults: plugins.defaultsOf(p.id), enabled: p.enabled, settings: p.settings }))

  handle(IPC.backupExport, async () => {
    const parent = windows.mainWindow
    const options = {
      title: 'Export YTM Desktop settings',
      defaultPath: 'ytm-desktop-settings.json',
      filters: [{ name: 'Settings (JSON)', extensions: ['json'] }]
    }
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return 'Export cancelled.'
    const file = buildBackup(settings.getGeneral(), knownPlugins())
    writeFileSync(result.filePath, JSON.stringify(file, null, 2), 'utf8')
    return 'Settings exported. (Your API token and background image file are not included.)'
  })

  handle(IPC.backupImport, async () => {
    const parent = windows.mainWindow
    const options = {
      title: 'Import YTM Desktop settings',
      properties: ['openFile' as const],
      filters: [{ name: 'Settings (JSON)', extensions: ['json'] }]
    }
    const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    const path = picked.filePaths[0]
    if (picked.canceled || !path) return 'Import cancelled.'
    if (statSync(path).size > MAX_BACKUP_BYTES) return 'That file is too large to be a settings backup.'

    const parsed = parseBackup(readFileSync(path, 'utf8'), knownPlugins())
    if (!parsed.ok) return parsed.error

    const confirmOptions = {
      type: 'question' as const,
      buttons: ['Import', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Import settings',
      message: `Import ${parsed.settingCount} settings for ${parsed.pluginCount} plugins?`,
      detail: 'Your current theme, equalizer and plugin preferences will be replaced.'
    }
    const { response } = parent ? await dialog.showMessageBox(parent, confirmOptions) : await dialog.showMessageBox(confirmOptions)
    if (response !== 0) return 'Import cancelled.'

    const { backup } = parsed
    const general = settings.setGeneral(backup.general)
    applyGeneralSettings(general, services)
    for (const [id, entry] of Object.entries(backup.plugins)) {
      if (entry.settings) plugins.setSettings(id, entry.settings)
      if (typeof entry.enabled === 'boolean') await plugins.setEnabled(id, entry.enabled)
    }
    return `Imported ${parsed.settingCount} settings.${parsed.ignored ? ` (${parsed.ignored} unknown or unsafe entries were skipped.)` : ''}`
  })

  // ---- command palette
  handle(IPC.paletteList, async () => {
    await services.commands.refresh()
    return services.commands.list()
  })
  handle(IPC.paletteRun, async (_e, id, arg) => {
    if (typeof id !== 'string' || id.length > 100) throw new Error('Invalid command')
    windows.closePalette()
    await services.commands.run(id, sanitizePaletteArg(arg) ?? undefined)
  })
  on(IPC.paletteOpen, () => windows.openPalette())
  on(IPC.paletteClose, () => windows.closePalette())

  // ---- navigation (titlebar back / forward) and the equalizer / sleep popover
  on(IPC.navBack, () => windows.navBack())
  on(IPC.navForward, () => windows.navForward())
  handle(IPC.navGet, () => windows.navState())
  handle(IPC.popoverGet, () => windows.currentPopoverKind())
  on(IPC.popoverClose, () => windows.closePopover())
  // The pairing consent panel: prompt details out, one explicit answer in. Only the popover overlay may use these.
  handle(IPC.pairPrompt, (e) => (windows.isPopoverSender(e.sender) ? windows.currentPairPrompt() : null))
  on(IPC.pairAnswer, (e, id, allow) => {
    if (windows.isPopoverSender(e.sender) && typeof id === 'string' && id.length <= 40 && typeof allow === 'boolean') windows.answerPairing(id, allow)
  })

  // ---- lyrics
  handle(IPC.lyricsGet, () => getLyrics())
  on(IPC.lyricsToggle, () => windows.toggleLyrics())
  on(IPC.lyricsClose, () => windows.closeLyrics())

  // ---- appearance (theme variables for our own windows)
  handle(IPC.appearanceGet, () => getRendererVars())

  // ---- updates
  handle(IPC.updatesGet, () => updater.getStatus())
  handle(IPC.updatesCheck, () => updater.check())
  updater.onStatus((status) => windows.broadcast(IPC.updatesStatus, status))

  // ---- general settings
  handle(IPC.generalGet, () => settings.getGeneral())
  handle(IPC.generalSet, (_e, patch) => {
    const next = settings.setGeneral(sanitizeGeneralPatch(patch) as Partial<GeneralSettings>)
    applyGeneralSettings(next, services)
    return next
  })
}
