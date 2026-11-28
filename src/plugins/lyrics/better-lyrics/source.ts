import { clampOffset, findActiveIndex, formatOffset, heldTime, lyricTime, wordProgress } from '../../../shared/lyrics'
import { betterLyricsBridge } from './inject'

/** The helpers the page script needs; each must stay self-contained (see shared/lyrics.ts). */
export const PAGE_HELPERS = { findActiveIndex, clampOffset, lyricTime, formatOffset, wordProgress, heldTime }

/**
 * Source text injected into the YouTube Music page: the bridge function called with its helpers. Function
 * names are taken from the object keys, so a bundler renaming `findActiveIndex$1` cannot break the keys.
 */
export function bridgeSource(): string {
  const helpers = Object.entries(PAGE_HELPERS)
    .map(([name, fn]) => `${name}: ${fn.toString()}`)
    .join(',\n')
  return `(${betterLyricsBridge.toString()})({\n${helpers}\n});`
}
