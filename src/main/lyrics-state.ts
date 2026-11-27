import { IPC } from '../shared/constants'
import type { LyricsPayload } from '../shared/types'
import type { WindowManager } from './windows/window-manager'

export const IDLE_LYRICS: LyricsPayload = { status: 'idle', source: '', key: '', title: '', artist: '', lines: [] }

let current: LyricsPayload = IDLE_LYRICS

export function getLyrics(): LyricsPayload {
  return current
}

export function setLyrics(payload: LyricsPayload, windows: WindowManager): void {
  current = payload
  windows.broadcast(IPC.lyricsUpdate, payload)
}
