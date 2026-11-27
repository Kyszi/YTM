import { IPC } from '../shared/constants'
import type { WindowManager } from './windows/window-manager'

/** Current theme variables for our own React windows (set by the Appearance plugin). */
let current: Record<string, string> = {}

export function getRendererVars(): Record<string, string> {
  return current
}

export function setRendererVars(vars: Record<string, string>, windows: WindowManager): void {
  current = vars
  windows.broadcast(IPC.appearanceVars, vars)
}
