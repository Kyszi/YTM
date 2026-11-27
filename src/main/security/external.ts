import { shell } from 'electron'
import { isSafeExternalUrl } from './validators'

/**
 * The ONLY place in the app allowed to call shell.openExternal (tests/security-source.test.ts
 * enforces this). https URLs only; everything else is dropped.
 */
export function openExternalSafe(url: unknown): boolean {
  if (!isSafeExternalUrl(url)) {
    console.warn('[security] blocked external URL')
    return false
  }
  void shell.openExternal(url)
  return true
}
