import type { PluginInfo } from './types'

/**
 * Secret settings (API token, scrobbler keys) never travel to the renderer windows in clear text. Windows get this
 * mask instead; only the Settings window can ask for the real value, one secret at a time, when the user presses
 * Show or Copy.
 */
export const SECRET_MASK = '••••••••'

/** True when a value contains the mask character: it is a placeholder (or a corrupted edit of one), never a secret. */
export function looksMasked(value: unknown): boolean {
  return typeof value === 'string' && value.includes('•')
}

/** Keys of the text settings a plugin declares secret. */
export function secretKeysOf(info: Pick<PluginInfo, 'fields'>): string[] {
  return info.fields.filter((f) => f.type === 'text' && f.secret === true).map((f) => f.key)
}

/** A copy of the plugin list that is safe to hand to any renderer: set secrets become the mask, empty ones stay empty. */
export function redactSecretSettings(list: PluginInfo[]): PluginInfo[] {
  return list.map((p) => {
    const keys = secretKeysOf(p)
    if (keys.length === 0) return p
    const settings = { ...p.settings }
    for (const key of keys) if (typeof settings[key] === 'string' && settings[key] !== '') settings[key] = SECRET_MASK
    return { ...p, settings }
  })
}
