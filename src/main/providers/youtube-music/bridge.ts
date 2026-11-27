import { ipcMain } from 'electron'
import type { WebContents } from 'electron'
import { IPC } from '../../../shared/constants'
import type { BridgeCommand, PageSnapshot } from '../../../shared/types'
import { sanitizeSnapshot } from '../../security/validators'
import { isYtmUrl } from '../../session/navigation-guard'
import type { PageBridge } from '../types'

/** PageBridge backed by the YTM WebContentsView (executes in the page's main world). */
export class WebContentsBridge implements PageBridge {
  constructor(private readonly getContents: () => WebContents | null) {}

  async exec(command: BridgeCommand): Promise<PageSnapshot | null> {
    const wc = this.getContents()
    if (!wc || wc.isDestroyed() || wc.isLoading()) return null
    try {
      // userGesture=true so play() is never blocked by autoplay policy.
      const result = await wc.executeJavaScript(
        `window.__ytmd ? window.__ytmd.exec(${JSON.stringify(command)}) : null`,
        true
      )
      return sanitizeSnapshot(result)
    } catch (err) {
      console.warn('[ytm-bridge] exec failed', command.type, err)
      return null
    }
  }
}

/** Tracks whether a text field in the YouTube page is focused (used to keep hotkeys out of search boxes). */
export function attachEditingRelay(getContents: () => WebContents | null, onChange: (editing: boolean) => void): () => void {
  const handler = (event: Electron.IpcMainEvent, value: unknown): void => {
    const wc = getContents()
    if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame || typeof value !== 'boolean') return
    onChange(value)
  }
  ipcMain.on(IPC.ytmEditing, handler)
  return () => ipcMain.removeListener(IPC.ytmEditing, handler)
}

/** Visualizer frames: exactly 32 integers 0..255, from the YouTube view's main frame only. */
export function parseVizFrame(json: unknown): number[] | null {
  if (typeof json !== 'string' || json.length > 400) return null
  try {
    const arr = JSON.parse(json) as unknown
    if (!Array.isArray(arr) || arr.length !== 32) return null
    const out: number[] = []
    for (const v of arr) {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null
      out.push(Math.min(255, Math.max(0, Math.round(v))))
    }
    return out
  } catch {
    return null
  }
}

export function attachVizRelay(getContents: () => WebContents | null, onFrame: (bands: number[]) => void): () => void {
  const handler = (event: Electron.IpcMainEvent, json: unknown): void => {
    const wc = getContents()
    if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame) return
    const frame = parseVizFrame(json)
    if (frame) onFrame(frame)
  }
  ipcMain.on(IPC.ytmViz, handler)
  return () => ipcMain.removeListener(IPC.ytmViz, handler)
}

/** Forwards snapshots pushed by the in-page bridge (via the isolated preload) to `onSnapshot`. */
export function attachStateRelay(
  getContents: () => WebContents | null,
  onSnapshot: (snapshot: PageSnapshot) => void
): () => void {
  const handler = (event: Electron.IpcMainEvent, json: unknown): void => {
    const wc = getContents()
    if (!wc || event.sender !== wc || typeof json !== 'string' || json.length > 20_000) return
    if (event.senderFrame !== wc.mainFrame || !isYtmUrl(event.senderFrame?.url ?? '')) return
    try {
      const snapshot = sanitizeSnapshot(JSON.parse(json))
      if (snapshot) onSnapshot(snapshot)
    } catch (err) {
      console.warn('[ytm-bridge] bad snapshot', err)
    }
  }
  ipcMain.on(IPC.ytmState, handler)
  return () => ipcMain.removeListener(IPC.ytmState, handler)
}
