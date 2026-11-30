import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { GeneralSettings, SettingValue } from '../../shared/types'
import type { SecretBox } from '../security/secret-box'
import { SETTINGS_VERSION, migrateSettings } from './migrate'
import { decryptValue, encryptValue, isEncrypted } from './secrets'
import type { SecretKeys } from './secrets'

export interface PluginSettingsRecord {
  enabled?: boolean
  settings?: Record<string, SettingValue>
}

export interface AppSettings {
  version: number
  general: GeneralSettings
  plugins: Record<string, PluginSettingsRecord>
}

export const DEFAULT_GENERAL: GeneralSettings = {
  mediaKeys: 'native',
  launchAtLogin: false,
  checkForUpdates: true,
  hardwareAcceleration: true,
  blockTelemetry: true
}

function defaults(): AppSettings {
  return { version: SETTINGS_VERSION, general: { ...DEFAULT_GENERAL }, plugins: {} }
}

/** Tiny JSON settings store with atomic writes and a debounced flush. */
export class SettingsStore {
  private data: AppSettings
  private timer: NodeJS.Timeout | null = null
  private box: SecretBox | null = null
  private boxAvailable = false
  private writing: Promise<void> = Promise.resolve()

  /**
   * `secretKeys` names the plugin settings that are secrets (tokens, API keys). They are encrypted with the OS
   * keychain on disk and only exist as plain text in memory once `unlockSecrets` ran (after Electron is ready).
   */
  constructor(
    private readonly filePath: string,
    private readonly secretKeys: SecretKeys = {}
  ) {
    this.data = this.load()
  }

  /**
   * Decrypts stored secrets into memory and re-saves legacy plain-text ones encrypted. Must be awaited once after
   * `app.whenReady()` and before plugins start. If the OS cannot encrypt, secrets stay as they are (never dropped).
   */
  async unlockSecrets(box: SecretBox): Promise<void> {
    this.box = box
    this.boxAvailable = await box.isAvailable().catch(() => false)
    let migrate = false
    for (const [id, keys] of Object.entries(this.secretKeys)) {
      const settings = this.data.plugins[id]?.settings
      if (!settings) continue
      for (const key of keys) {
        const value = settings[key]
        if (typeof value !== 'string' || value === '') continue
        if (isEncrypted(value)) {
          const plain = this.boxAvailable ? await decryptValue(box, value) : null
          if (plain === null) {
            console.warn(`[settings] could not decrypt ${id}.${key}; it was cleared (re-enter it in Settings)`)
            settings[key] = ''
            migrate = true
          } else settings[key] = plain
        } else if (this.boxAvailable) migrate = true // legacy plain text: encrypted by the next flush
      }
    }
    if (migrate) this.scheduleSave()
  }

  private load(): AppSettings {
    let raw: unknown
    let text: string
    try {
      text = readFileSync(this.filePath, 'utf8')
    } catch {
      return defaults() // first run: nothing to read
    }
    try {
      // A UTF-8 byte-order mark (added by some editors and PowerShell's Set-Content) is not part of the JSON.
      raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
    } catch {
      // Unreadable: start fresh, but keep the broken file next to it instead of silently overwriting it on the next save.
      try {
        copyFileSync(this.filePath, this.filePath.replace(/\.json$/, '') + '.unreadable.json')
      } catch {
        /* best effort */
      }
      return defaults()
    }
    const { settings, changed } = migrateSettings(raw)
    const data: AppSettings = {
      version: settings.version,
      general: { ...DEFAULT_GENERAL, ...(settings.general as Partial<GeneralSettings>) },
      plugins: settings.plugins
    }
    if (changed) setTimeout(() => void this.flush(), 0) // persist the upgrade so it runs once
    return data
  }

  getGeneral(): GeneralSettings {
    return { ...this.data.general }
  }

  setGeneral(patch: Partial<GeneralSettings>): GeneralSettings {
    this.data.general = { ...this.data.general, ...patch }
    this.scheduleSave()
    return this.getGeneral()
  }

  getPlugin(id: string): PluginSettingsRecord {
    return this.data.plugins[id] ?? {}
  }

  setPlugin(id: string, patch: PluginSettingsRecord): void {
    const current = this.data.plugins[id] ?? {}
    this.data.plugins[id] = {
      enabled: patch.enabled ?? current.enabled,
      settings: { ...(current.settings ?? {}), ...(patch.settings ?? {}) }
    }
    this.scheduleSave()
  }

  /** The data as written to disk: every secret value is replaced by its encrypted form. */
  private async serializable(): Promise<AppSettings> {
    const box = this.box
    if (!box || !this.boxAvailable) {
      if (box && Object.keys(this.secretKeys).length) console.warn('[settings] OS encryption unavailable: secrets are saved unencrypted')
      return this.data
    }
    const plugins: AppSettings['plugins'] = {}
    for (const [id, record] of Object.entries(this.data.plugins)) {
      const keys = this.secretKeys[id] ?? []
      if (!record.settings || keys.length === 0) {
        plugins[id] = record
        continue
      }
      const settings = { ...record.settings }
      for (const key of keys) {
        const value = settings[key]
        if (typeof value === 'string' && value !== '' && !isEncrypted(value)) settings[key] = await encryptValue(box, value)
      }
      plugins[id] = { ...record, settings }
    }
    return { ...this.data, plugins }
  }

  private scheduleSave(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), 300)
  }

  /** Writes the file now. Writes are serialized, so overlapping flushes can never interleave. Resolves once on disk. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.writing = this.writing.then(() => this.write())
    return this.writing
  }

  private async write(): Promise<void> {
    try {
      const out = await this.serializable()
      mkdirSync(dirname(this.filePath), { recursive: true })
      const tmp = `${this.filePath}.tmp`
      writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8')
      renameSync(tmp, this.filePath)
    } catch (err) {
      console.error('[settings] failed to save', err)
    }
  }
}
