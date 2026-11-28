import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Session } from 'electron'

/**
 * Keeps `%APPDATA%\YTM Desktop` from growing over months of use. Two layers:
 *
 *  1. Chromium's own limits, set as command-line switches before the app is ready (see `applyCacheLimits`): the HTTP cache
 *     and the media cache are capped, so they evict old entries by themselves while the app runs.
 *  2. A startup pass (`cleanUserData`, then `trimCachesIfOversized` once the app is idle) for what Chromium does not cap:
 *     leftovers of our own atomic writes, old log files, a credential file of a removed sign-in flow, and the
 *     Service Worker / code / shader caches, which can reach hundreds of MB on a long-lived profile.
 *
 * Nothing here ever touches cookies, local storage, IndexedDB or settings: you stay signed in and keep your settings.
 */

export const MB = 1024 * 1024
/** Hard cap Chromium enforces on the HTTP cache of every session (images, scripts, thumbnails). */
export const DISK_CACHE_BYTES = 128 * MB
/** Hard cap on Chromium's media cache. */
export const MEDIA_CACHE_BYTES = 32 * MB
/** If the regenerable caches add up to more than this at startup, they are cleared (one pass, nothing else is touched). */
export const CACHE_SOFT_CAP_BYTES = 320 * MB

const HOUR = 3_600_000
const DAY = 24 * HOUR
export const STALE_TMP_MS = HOUR
export const STALE_LOG_MS = 14 * DAY

/** Files that older versions wrote and nothing reads any more. `device-auth.bin` held the OAuth device-flow token (removed in 1.0.1). */
export const LEGACY_FILES = ['device-auth.bin', 'device-auth.bin.tmp'] as const

/** Folders (relative to a Chromium profile root) holding data that is cheap to rebuild. */
export const REGENERABLE_DIRS = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GrShaderCache',
  'ShaderCache',
  join('Service Worker', 'CacheStorage'),
  join('Service Worker', 'ScriptCache')
] as const

export interface CleanupReport {
  files: number
  bytes: number
}

const safeStat = (path: string): Stats | null => {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

function removeIf(dir: string, accept: (name: string, ageMs: number, size: number) => boolean, now: number, report: CleanupReport): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    const path = join(dir, name)
    const st = safeStat(path)
    if (!st || !st.isFile()) continue // never follows into folders, never touches links
    if (!accept(name, now - st.mtimeMs, st.size)) continue
    try {
      unlinkSync(path)
      report.files++
      report.bytes += st.size
    } catch {
      /* in use or already gone: try again next start */
    }
  }
}

/**
 * Startup housekeeping of the files the app itself owns. Synchronous and small (a handful of directory listings), safe to
 * run before the window opens. Never throws.
 */
export function cleanUserData(userData: string, now: number = Date.now()): CleanupReport {
  const report: CleanupReport = { files: 0, bytes: 0 }
  try {
    // credential material of a removed feature: it has no reason to stay on disk
    removeIf(userData, (name) => (LEGACY_FILES as readonly string[]).includes(name), now, report)
    // interrupted atomic writes (`file.tmp` is renamed over `file` when a write completes)
    for (const dir of [userData, join(userData, 'lyrics-cache'), join(userData, 'backgrounds')]) {
      removeIf(dir, (name, age) => name.endsWith('.tmp') && age > STALE_TMP_MS, now, report)
    }
    // log files, if anything (Chromium with --enable-logging, a crash handler) ever left some
    for (const dir of [userData, join(userData, 'logs')]) {
      removeIf(dir, (name, age) => /\.(log|log\.old)$/i.test(name) && age > STALE_LOG_MS, now, report)
    }
  } catch {
    /* housekeeping must never stop the app from starting */
  }
  return report
}

/** Total size of a folder tree, counting at most `budget` entries (a runaway tree cannot stall startup). Links are not followed. */
export async function dirSize(dir: string, budget = 200_000): Promise<number> {
  let total = 0
  let seen = 0
  const walk = async (path: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(path, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (++seen > budget) return
      const child = join(path, entry.name)
      if (entry.isDirectory()) await walk(child)
      else if (entry.isFile()) {
        try {
          total += (await stat(child)).size
        } catch {
          /* vanished while walking */
        }
      }
    }
  }
  await walk(dir)
  return total
}

/** Bytes held by the regenerable caches under each profile root (the default profile and the YouTube Music partition). */
export async function cacheFootprint(roots: string[]): Promise<number> {
  let total = 0
  for (const root of roots) {
    for (const rel of REGENERABLE_DIRS) {
      const dir = join(root, rel)
      if (existsSync(dir)) total += await dirSize(dir)
    }
  }
  return total
}

export interface TrimResult {
  before: number
  trimmed: boolean
}

/**
 * Clears the regenerable caches of the given sessions when they have outgrown the soft cap. Only HTTP cache, code cache and
 * the Service Worker's CacheStorage / shader caches go; cookies, localStorage, IndexedDB and registered service workers stay.
 */
export async function trimCachesIfOversized(userData: string, sessions: Session[], cap: number = CACHE_SOFT_CAP_BYTES): Promise<TrimResult> {
  const roots = [userData, join(userData, 'Partitions', 'ytm')]
  const before = await cacheFootprint(roots)
  if (before <= cap) return { before, trimmed: false }
  for (const ses of sessions) {
    try {
      await ses.clearCache()
      await ses.clearCodeCaches({})
      await ses.clearStorageData({ storages: ['cachestorage', 'shadercache'] })
    } catch (err) {
      console.warn('[maintenance] cache trim failed', err instanceof Error ? err.message : err)
    }
  }
  return { before, trimmed: true }
}
