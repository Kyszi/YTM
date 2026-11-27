import type { PluginDefinition } from '../../plugins/types'
import type { SecretBox } from '../security/secret-box'

/** Marks a value that was encrypted with the OS keychain (Windows DPAPI via Electron safeStorage). */
export const ENC_PREFIX = 'enc:v1:'

export type SecretKeys = Record<string, readonly string[]>

/** Every setting declared `secret: true` by a plugin, per plugin id: those never live in plain text on disk. */
export function collectSecretKeys(definitions: Pick<PluginDefinition, 'id' | 'fields'>[]): SecretKeys {
  const out: Record<string, string[]> = {}
  for (const def of definitions) {
    const keys = def.fields.filter((f) => f.type === 'text' && f.secret === true).map((f) => f.key)
    if (keys.length) out[def.id] = keys
  }
  return out
}

export function isEncrypted(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX)
}

export async function encryptValue(box: SecretBox, plain: string): Promise<string> {
  return ENC_PREFIX + (await box.encrypt(plain)).toString('base64')
}

/** Returns the plain text, or null when the value cannot be decrypted. */
export async function decryptValue(box: SecretBox, stored: string): Promise<string | null> {
  try {
    return await box.decrypt(Buffer.from(stored.slice(ENC_PREFIX.length), 'base64'))
  } catch {
    return null
  }
}
