import { app, safeStorage, session } from 'electron'
import { electronSecretBox } from './security/secret-box'
import { join } from 'node:path'
import { APP_NAME, IPC, YTM_PARTITION } from '../shared/constants'
import { PluginManager } from '../plugins/manager'
import { builtinPlugins } from '../plugins/registry'
import type { AppServices } from '../plugins/types'
import { registerBuiltinCommands } from './builtin-commands'
import { CommandRegistry } from './commands'
import { registerIpc } from './ipc'
import { registerAssetProtocol, registerAssetScheme } from './security/protocols'
import {
  applyGeneralSettings,
  disableNativeMediaKeys,
  enableNativeMediaSession,
  unregisterMediaKeys
} from './media/media-keys'
import { PlayerStateStore } from './providers/player-store'
import { ProviderRegistry } from './providers/registry'
import { YouTubeMusicProvider } from './providers/youtube-music/adapter'
import { WebContentsBridge, attachEditingRelay, attachStateRelay, attachVizRelay } from './providers/youtube-music/bridge'
import { watchSignIn } from './session/auth-handoff'
import { enableCookiePersistence } from './session/cookie-persistence'
import { DeviceAuth } from './session/device-auth'
import { applyUserAgentToSession, setAuthTokenProvider } from './session/user-agent'
import { collectSecretKeys } from './settings/secrets'
import { SettingsStore } from './settings/store'
import { WindowManager } from './windows/window-manager'
import { WindowStateFile } from './windows/window-state'
import { UpdateManager } from './updater'

app.setName(APP_NAME)
if (process.platform === 'win32') app.setAppUserModelId('com.ytmdesktop.app')

// Custom scheme for user background images; must be registered before 'ready'.
registerAssetScheme()

// --- single instance
if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

// --- settings are needed before 'ready' (Chromium feature switches)
const userData = app.getPath('userData')
// Settings declared secret by a plugin (API token, scrobbler keys) are encrypted at rest once the app is ready.
const settings = new SettingsStore(join(userData, 'settings.json'), collectSecretKeys(builtinPlugins))
if (settings.getGeneral().mediaKeys === 'global') disableNativeMediaKeys()
else enableNativeMediaSession()

// (The player used to be exempt from background throttling for good, via two global switches. Throttling is now per
// page and follows playback: see WindowManager.setPlaybackActive. A paused, hidden player costs almost nothing.)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
// Must be set BEFORE app is ready: navigator.webdriver has to be false from the very first byte,
// Google's sign-in bot checks run before any preload could patch it.
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled')

// Offline / disconnected integrations (Discord, scrobblers, lyrics, updates) must never surface as unhandled rejections.
process.on('unhandledRejection', (reason) => {
  console.warn('[unhandled rejection]', reason instanceof Error ? reason.message : String(reason))
})

let windows: WindowManager | null = null
let plugins: PluginManager | null = null
let stopRelay: (() => void) | null = null
let stopCookies: (() => void) | null = null
let stopSignInWatch: (() => void) | null = null
let shuttingDown = false

async function bootstrap(): Promise<void> {
  await app.whenReady()
  const secretBox = electronSecretBox(safeStorage)
  await settings.unlockSecrets(secretBox)

  // --- device-code login: access token (auto-refreshed) for YouTube Music API calls
  const deviceAuth = new DeviceAuth(join(userData, 'device-auth.bin'), secretBox)
  await deviceAuth.init()
  setAuthTokenProvider(() => deviceAuth.getAccessToken())

  // --- sign-in hardening: clean UA on every session we use
  applyUserAgentToSession(session.defaultSession)
  const ytmSession = session.fromPartition(YTM_PARTITION)
  applyUserAgentToSession(ytmSession)
  stopCookies = enableCookiePersistence(ytmSession)

  registerAssetProtocol(userData, [session.defaultSession, ytmSession])

  // Deny every permission request except the few a music site legitimately needs.
  // `media` is special: the page must NEVER be able to open the microphone or camera (a request is always denied),
  // but the *check* answers yes, because that is what makes Chromium reveal audio-output device names, which the
  // "Audio output" palette commands need. (Verified: getUserMedia -> NotAllowedError, enumerateDevices -> labels.)
  const allowed = new Set(['mediaKeySystem', 'fullscreen', 'clipboard-sanitized-write'])
  ytmSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)))
  ytmSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission) || permission === 'media')
  // Our own UI pages (default session) never need any permission.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  // Nothing may ever attach a <webview>.
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })

  // --- core services
  const store = new PlayerStateStore()
  const providers = new ProviderRegistry()
  const stateFile = new WindowStateFile(join(userData, 'window-state.json'))

  const isStateRemembered = (): boolean => {
    const rec = settings.getPlugin('playback-polish')
    if (rec.enabled === false) return false
    return (rec.settings?.rememberWindow ?? true) !== false
  }

  const wm = new WindowManager({ version: app.getVersion(), stateFile, isStateRemembered })
  windows = wm
  // A sign-in cookie appearing (cookie import, finished login) means the loaded page is stale: reload it.
  stopSignInWatch = watchSignIn(ytmSession, (name) => wm.reloadAfterAuth(`session cookie ${name}`))

  const bridge = new WebContentsBridge(() => wm.ytmContents())
  const ytm = new YouTubeMusicProvider(bridge, store)
  providers.register(ytm)
  store.onChange(({ state, changed }) => {
    if (changed.includes('isPlaying')) wm.setPlaybackActive(state.isPlaying)
  })
  const stopState = attachStateRelay(() => wm.ytmContents(), (snapshot) => ytm.handleSnapshot(snapshot))
  const stopEditing = attachEditingRelay(() => wm.ytmContents(), (editing) => (wm.ytmEditing = editing))
  const stopViz = attachVizRelay(() => wm.ytmContents(), (bands) => wm.sendToLyrics(IPC.vizFrame, bands))
  stopRelay = () => {
    stopState()
    stopEditing()
    stopViz()
  }

  const services: AppServices = {
    providers,
    store,
    windows: wm,
    commands: new CommandRegistry(),
    settings,
    plugins: {
      list: () => plugins?.list() ?? [],
      setEnabled: async (id, enabled) => void (await plugins?.setEnabled(id, enabled)),
      setSettings: (id, patch) => plugins?.setSettings(id, patch)
    },
    auth: { oauthSignedIn: () => deviceAuth.getConfig().signedIn },
    userDataPath: userData,
    appVersion: app.getVersion()
  }

  plugins = new PluginManager(services, builtinPlugins)
  const updater = new UpdateManager()
  registerBuiltinCommands(services, plugins, updater)
  registerIpc(services, plugins, updater, deviceAuth)
  updater.scheduleStartupCheck(() => settings.getGeneral().checkForUpdates)

  // Window + (not yet loaded) YTM view exist; plugins may adjust initialUrl / flags first.
  wm.createMainWindow()
  await plugins.startAll()
  applyGeneralSettings(settings.getGeneral(), services)
  wm.start()

  app.on('second-instance', () => wm.showMain())
  app.on('activate', () => wm.showMain())
}

app.on('before-quit', (event) => {
  if (windows) windows.quitting = true
  if (shuttingDown) return
  shuttingDown = true
  event.preventDefault()
  void (async () => {
    try {
      await plugins?.stopAll()
      stopRelay?.()
      stopCookies?.()
      stopSignInWatch?.()
      unregisterMediaKeys()
      windows?.flushState()
      await settings.flush()
      await session.fromPartition(YTM_PARTITION).cookies.flushStore()
    } catch (err) {
      console.error('[shutdown]', err)
    } finally {
      app.exit(0)
    }
  })()
})

app.on('window-all-closed', () => {
  app.quit()
})

bootstrap().catch((err) => {
  console.error('[bootstrap] fatal', err)
  app.exit(1)
})
