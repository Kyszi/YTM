import { app } from 'electron'

import type { UpdateStatus } from '../shared/types'
import { resolveAutoUpdater } from './updater-interop'

export type { UpdateStatus }

/**
 * Auto-update from GitHub Releases through electron-updater.
 * Disabled in dev and in the portable build (it has no installer to replace).
 * Every failure (offline, no release yet, rate limit) degrades to a status message.
 */
export class UpdateManager {
  private status: UpdateStatus = { state: 'idle' }
  private wired = false
  private listeners = new Set<(s: UpdateStatus) => void>()

  get supported(): boolean {
    return app.isPackaged && !process.env['PORTABLE_EXECUTABLE_FILE']
  }

  getStatus(): UpdateStatus {
    return this.status
  }

  onStatus(cb: (s: UpdateStatus) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private set(status: UpdateStatus): void {
    this.status = status
    for (const cb of this.listeners) cb(status)
  }

  private async updater() {
    // electron-updater is CommonJS with lazy getters: depending on how the bundler interops, the
    // instance is on the namespace or on `default`. Accept both.
    const mod = (await import('electron-updater')) as unknown as {
      autoUpdater?: import('electron-updater').AppUpdater
      default?: { autoUpdater?: import('electron-updater').AppUpdater }
    }
    const autoUpdater = resolveAutoUpdater(mod)
    if (!this.wired) {
      this.wired = true
      autoUpdater.autoDownload = true
      autoUpdater.autoInstallOnAppQuit = true
      autoUpdater.allowPrerelease = false
      autoUpdater.on('checking-for-update', () => this.set({ state: 'checking' }))
      autoUpdater.on('update-not-available', () => this.set({ state: 'none', message: `You're up to date (v${app.getVersion()})` }))
      autoUpdater.on('update-available', (i) => this.set({ state: 'available', version: i.version, message: `Downloading v${i.version}…` }))
      autoUpdater.on('download-progress', (p) => this.set({ state: 'downloading', percent: Math.round(p.percent), message: `Downloading… ${Math.round(p.percent)}%` }))
      autoUpdater.on('update-downloaded', (i) => this.set({ state: 'downloaded', version: i.version, message: `v${i.version} will be installed when you quit the app` }))
      autoUpdater.on('error', (e) => this.set({ state: 'error', message: `Update check failed: ${e?.message ?? e}`.slice(0, 200) }))
    }
    return autoUpdater
  }

  async check(): Promise<UpdateStatus> {
    if (!this.supported) {
      this.set({
        state: 'unsupported',
        message: app.isPackaged ? 'The portable build does not self-update. Download the new version from GitHub.' : 'Updates are only available in installed builds.'
      })
      return this.status
    }
    try {
      const u = await this.updater()
      await u.checkForUpdates()
    } catch (err) {
      this.set({ state: 'error', message: `Update check failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200) })
    }
    return this.status
  }

  /** Quiet startup check. */
  scheduleStartupCheck(enabled: () => boolean, delayMs = 15000): void {
    setTimeout(() => {
      if (enabled()) void this.check()
    }, delayMs).unref()
  }
}
