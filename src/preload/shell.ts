/** Preload for our own React windows (titlebar, settings overlay, mini-player). */
import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/constants'
import type { CommandInfo, LyricsPayload, NavState, PairPrompt, PlayerState, PluginInfo, PopoverKind, ShellApi, UpdateStatus } from '../shared/types'

function subscribe<T>(channel: string, cb: (value: T) => void): () => void {
  const listener = (_e: Electron.IpcRendererEvent, value: T): void => cb(value)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: ShellApi = {
  platform: process.platform,
  versions: { electron: process.versions.electron ?? '', chrome: process.versions.chrome ?? '', node: process.versions.node ?? '' },
  version: (process.argv.find((a) => a.startsWith('--ytmd-version=')) ?? '').slice('--ytmd-version='.length),
  window: {
    minimize: () => ipcRenderer.send(IPC.winMinimize),
    toggleMaximize: () => ipcRenderer.send(IPC.winToggleMaximize),
    close: () => ipcRenderer.send(IPC.winClose),
    isMaximized: () => ipcRenderer.invoke(IPC.winIsMaximized),
    onMaximizedChange: (cb) => subscribe<boolean>(IPC.winMaximizedChanged, cb),
    openSettings: () => ipcRenderer.send(IPC.winOpenSettings),
    closeSettings: () => ipcRenderer.send(IPC.winCloseSettings),
    toggleMiniPlayer: () => ipcRenderer.send(IPC.winToggleMini),
    hideMiniPlayer: () => ipcRenderer.send(IPC.winHideMini),
    setMiniPlayerPinned: (pinned) => ipcRenderer.send(IPC.winPinMini, pinned),
    setMiniPlayerMode: (mode) => ipcRenderer.send(IPC.winMiniMode, mode),
    onShowTab: (cb) => subscribe<string>(IPC.settingsShowTab, cb),
    takeSettingsTab: () => ipcRenderer.invoke(IPC.settingsTakeTab)
  },
  player: {
    getState: () => ipcRenderer.invoke(IPC.playerGetState),
    onState: (cb) => subscribe<PlayerState>(IPC.playerState, cb),
    command: (name, arg) => ipcRenderer.invoke(IPC.playerCommand, name, arg)
  },
  plugins: {
    list: () => ipcRenderer.invoke(IPC.pluginsList),
    setEnabled: (id, enabled) => ipcRenderer.invoke(IPC.pluginsSetEnabled, id, enabled),
    setSettings: (id, patch) => ipcRenderer.invoke(IPC.pluginsSetSettings, id, patch),
    runAction: (id, actionId) => ipcRenderer.invoke(IPC.pluginsRunAction, id, actionId),
    revealSecret: (id, key) => ipcRenderer.invoke(IPC.pluginsRevealSecret, id, key),
    onChanged: (cb) => subscribe<PluginInfo[]>(IPC.pluginsChanged, cb)
  },
  general: {
    get: () => ipcRenderer.invoke(IPC.generalGet),
    set: (patch) => ipcRenderer.invoke(IPC.generalSet, patch)
  },
  account: {
    signOut: () => ipcRenderer.invoke(IPC.accountSignOut),
    clearCache: () => ipcRenderer.invoke(IPC.accountClearCache),
    openInBrowser: () => ipcRenderer.invoke(IPC.accountOpenBrowser),
    device: {
      getConfig: () => ipcRenderer.invoke(IPC.accountDeviceGet),
      setConfig: (clientId, clientSecret) => ipcRenderer.invoke(IPC.accountDeviceSet, clientId, clientSecret),
      start: () => ipcRenderer.invoke(IPC.accountDeviceStart),
      wait: () => ipcRenderer.invoke(IPC.accountDeviceWait),
      openVerification: () => ipcRenderer.invoke(IPC.accountDeviceOpen),
      cancel: () => ipcRenderer.invoke(IPC.accountDeviceCancel),
      signOut: () => ipcRenderer.invoke(IPC.accountDeviceSignOut)
    },
    importCookies: (text) => ipcRenderer.invoke(IPC.accountImportCookies, text)
  },
  backup: {
    export: () => ipcRenderer.invoke(IPC.backupExport),
    import: () => ipcRenderer.invoke(IPC.backupImport)
  },
  nav: {
    back: () => ipcRenderer.send(IPC.navBack),
    forward: () => ipcRenderer.send(IPC.navForward),
    getState: () => ipcRenderer.invoke(IPC.navGet),
    onState: (cb) => subscribe<NavState>(IPC.navState, cb)
  },
  popover: {
    getKind: () => ipcRenderer.invoke(IPC.popoverGet),
    onShow: (cb) => subscribe<PopoverKind>(IPC.popoverShow, cb),
    close: () => ipcRenderer.send(IPC.popoverClose),
    getPairPrompt: () => ipcRenderer.invoke(IPC.pairPrompt) as Promise<PairPrompt | null>,
    answerPairing: (id, allow) => ipcRenderer.send(IPC.pairAnswer, id, allow)
  },
  palette: {
    open: () => ipcRenderer.send(IPC.paletteOpen),
    list: () => ipcRenderer.invoke(IPC.paletteList) as Promise<CommandInfo[]>,
    run: (id, arg) => ipcRenderer.invoke(IPC.paletteRun, id, arg),
    close: () => ipcRenderer.send(IPC.paletteClose),
    onShow: (cb) => subscribe<null>(IPC.paletteShow, () => cb())
  },
  viz: {
    onFrame: (cb) => subscribe<number[]>(IPC.vizFrame, cb)
  },
  lyrics: {
    getCurrent: () => ipcRenderer.invoke(IPC.lyricsGet),
    onUpdate: (cb) => subscribe<LyricsPayload>(IPC.lyricsUpdate, cb),
    toggle: () => ipcRenderer.send(IPC.lyricsToggle),
    close: () => ipcRenderer.send(IPC.lyricsClose)
  },
  appearance: {
    getVars: () => ipcRenderer.invoke(IPC.appearanceGet),
    onVars: (cb) => subscribe<Record<string, string>>(IPC.appearanceVars, cb)
  },
  updates: {
    getStatus: () => ipcRenderer.invoke(IPC.updatesGet),
    check: () => ipcRenderer.invoke(IPC.updatesCheck),
    onStatus: (cb) => subscribe<UpdateStatus>(IPC.updatesStatus, cb)
  }
}

contextBridge.exposeInMainWorld('ytmd', api)
