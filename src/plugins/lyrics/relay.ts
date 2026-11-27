import { ipcMain } from 'electron'
import type { WebContents } from 'electron'
import { IPC } from '../../shared/constants'
import { parseLyricsPageMessage } from './page-messages'
import type { LyricsPageMessage } from './page-messages'

/** Receives Better Lyrics messages from the YouTube view's main frame only (validated, never trusted). */
export function attachLyricsPageRelay(getContents: () => WebContents | null, onMessage: (message: LyricsPageMessage) => void): () => void {
  const handler = (event: Electron.IpcMainEvent, json: unknown): void => {
    const wc = getContents()
    if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame) return
    const message = parseLyricsPageMessage(json)
    if (message) onMessage(message)
  }
  ipcMain.on(IPC.ytmLyrics, handler)
  return () => ipcMain.removeListener(IPC.ytmLyrics, handler)
}
