import type { SettingValue } from '../../shared/types'

/** Bumped whenever the stored shape or meaning of a setting changes; see `migrateSettings`. */
export const SETTINGS_VERSION = 2

export interface StoredPlugin {
  enabled?: boolean
  settings?: Record<string, SettingValue>
}

export interface StoredSettings {
  version: number
  general: Record<string, unknown>
  plugins: Record<string, StoredPlugin>
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isPrimitive = (v: unknown): v is SettingValue => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'

/**
 * Upgrades whatever is on disk to the current shape. Never throws: junk becomes empty settings, unknown
 * plugin keys are kept (a plugin may be disabled or removed, not forgotten) but non-primitive values are
 * dropped so nothing odd can reach a plugin.
 *
 *  v1 (no `version`)  ->  v2
 *   - appearance: the new theme `mode` follows the old choice (the "ambient" theme becomes the Dynamic
 *     Album Art mode) so nobody's look changes on update
 *   - lyrics: the new in-page Better Lyrics view starts enabled; `betterMode` defaults on
 */
export function migrateSettings(raw: unknown): { settings: StoredSettings; changed: boolean } {
  const input = isRecord(raw) ? raw : {}
  const from = typeof input.version === 'number' && Number.isFinite(input.version) ? Math.floor(input.version) : 1
  const general = isRecord(input.general) ? { ...input.general } : {}
  const plugins: Record<string, StoredPlugin> = {}
  let changed = !isRecord(raw) || from !== SETTINGS_VERSION

  if (isRecord(input.plugins)) {
    for (const [id, entry] of Object.entries(input.plugins)) {
      if (!isRecord(entry)) {
        changed = true
        continue
      }
      const clean: StoredPlugin = {}
      if (typeof entry.enabled === 'boolean') clean.enabled = entry.enabled
      if (isRecord(entry.settings)) {
        const settings: Record<string, SettingValue> = {}
        for (const [key, value] of Object.entries(entry.settings)) {
          if (isPrimitive(value)) settings[key] = value
          else changed = true
        }
        clean.settings = settings
      }
      plugins[id] = clean
    }
  }

  if (from < 2) {
    const appearance = plugins.appearance
    if (appearance?.settings && appearance.settings.mode === undefined) {
      appearance.settings.mode = appearance.settings.theme === 'ambient' ? 'album' : 'custom'
    }
  }

  return { settings: { version: SETTINGS_VERSION, general, plugins }, changed }
}
