import type { GeneralSettings, SettingValue } from '../shared/types'
import { isPlainObject, sanitizeGeneralPatch } from './security/validators'

/**
 * Settings export / import ("backup & share").
 * The file is plain, human-readable JSON containing theme, equalizer, plugin preferences and
 * general settings. Secrets and machine-specific references are never exported:
 *  - the Stream Deck API bearer token,
 *  - the name of an uploaded background image (the image itself isn't part of the file).
 */

export const BACKUP_APP = 'ytm-desktop'
export const BACKUP_VERSION = 1
export const MAX_BACKUP_BYTES = 1_000_000
const MAX_STRING = 50_000

/** Per-plugin keys that must never leave the machine / be imported. */
export const NEVER_EXPORT: Record<string, readonly string[]> = {
  'stream-deck-api': ['token'],
  appearance: ['imageFile'],
  // Machine-specific: audio device ids are only meaningful on the PC (and profile) that produced them.
  sound: ['outputDevice', 'outputLabel'],
  scrobbler: ['listenbrainzToken', 'lastfmApiKey', 'lastfmSecret', 'lastfmUser', 'lastfmPassword', 'lastfmSession']
}

export interface BackupFile {
  app: typeof BACKUP_APP
  version: number
  exportedAt: string
  general: Partial<GeneralSettings>
  plugins: Record<string, { enabled?: boolean; settings?: Record<string, SettingValue> }>
}

export interface KnownPlugin {
  id: string
  defaults: Record<string, SettingValue>
  enabled: boolean
  settings: Record<string, SettingValue>
}

export function buildBackup(general: GeneralSettings, plugins: KnownPlugin[], now: Date = new Date()): BackupFile {
  const out: BackupFile = {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    // Launch-at-login is a per-machine choice, not a preference worth sharing.
    general: {
      mediaKeys: general.mediaKeys,
      checkForUpdates: general.checkForUpdates,
      hardwareAcceleration: general.hardwareAcceleration,
      blockTelemetry: general.blockTelemetry
    },
    plugins: {}
  }
  for (const p of plugins) {
    const skip = NEVER_EXPORT[p.id] ?? []
    const settings: Record<string, SettingValue> = {}
    for (const [k, v] of Object.entries(p.settings)) if (!skip.includes(k)) settings[k] = v
    out.plugins[p.id] = { enabled: p.enabled, settings }
  }
  return out
}

export type ParseResult =
  | { ok: true; backup: BackupFile; pluginCount: number; settingCount: number; ignored: number }
  | { ok: false; error: string }

/** Validates an untrusted file: size, shape, known plugins/keys only, exact value types. */
export function parseBackup(text: string, known: Pick<KnownPlugin, 'id' | 'defaults'>[]): ParseResult {
  if (typeof text !== 'string' || text.length === 0) return { ok: false, error: 'The file is empty.' }
  if (text.length > MAX_BACKUP_BYTES) return { ok: false, error: 'The file is too large to be a settings backup.' }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'The file is not valid JSON.' }
  }
  if (!isPlainObject(raw) || raw.app !== BACKUP_APP) return { ok: false, error: 'This is not a YTM Desktop settings file.' }
  if (typeof raw.version !== 'number' || raw.version < 1) return { ok: false, error: 'Unrecognised backup version.' }
  if (raw.version > BACKUP_VERSION) return { ok: false, error: 'This backup was made by a newer version of YTM Desktop. Please update the app.' }

  const backup: BackupFile = {
    app: BACKUP_APP,
    version: raw.version,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt.slice(0, 40) : '',
    general: sanitizeGeneralPatch(raw.general),
    plugins: {}
  }
  delete backup.general.launchAtLogin

  let settingCount = 0
  let ignored = 0
  const incoming = isPlainObject(raw.plugins) ? raw.plugins : {}
  for (const [id, entry] of Object.entries(incoming)) {
    const plugin = known.find((k) => k.id === id)
    if (!plugin || !isPlainObject(entry)) {
      ignored++
      continue
    }
    const skip = NEVER_EXPORT[id] ?? []
    const clean: { enabled?: boolean; settings?: Record<string, SettingValue> } = {}
    if (typeof entry.enabled === 'boolean') clean.enabled = entry.enabled
    if (isPlainObject(entry.settings)) {
      const settings: Record<string, SettingValue> = {}
      for (const [k, v] of Object.entries(entry.settings)) {
        if (skip.includes(k) || !(k in plugin.defaults)) {
          ignored++
          continue
        }
        const expected = typeof plugin.defaults[k]
        if (typeof v !== expected || (typeof v === 'number' && !Number.isFinite(v)) || (typeof v === 'string' && v.length > MAX_STRING)) {
          ignored++
          continue
        }
        settings[k] = v as SettingValue
        settingCount++
      }
      clean.settings = settings
    }
    backup.plugins[id] = clean
  }
  return { ok: true, backup, pluginCount: Object.keys(backup.plugins).length, settingCount, ignored }
}
