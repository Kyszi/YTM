/**
 * The actions that can have a keyboard shortcut, with their defaults. One list feeds the plugins that act on the keys
 * and the Settings window that records them, so they can never disagree about names or defaults.
 */

export interface ShortcutDef {
  /** Settings key (and action id). */
  id: string
  label: string
  /** Default accelerator; '' = unbound by default. */
  default: string
  /** Shown under the label. */
  hint?: string
}

/** System-wide shortcuts (Electron globalShortcut): work while the window is minimized, in the tray, or behind a game. */
export const GLOBAL_SHORTCUTS: ShortcutDef[] = [
  { id: 'playPause', label: 'Play / Pause', default: 'Ctrl+Alt+Space' },
  { id: 'next', label: 'Next track', default: 'Ctrl+Alt+Right' },
  { id: 'previous', label: 'Previous track', default: 'Ctrl+Alt+Left' },
  { id: 'volumeUp', label: 'Volume up (+5%)', default: 'Ctrl+Alt+Up' },
  { id: 'volumeDown', label: 'Volume down (-5%)', default: 'Ctrl+Alt+Down' },
  { id: 'mute', label: 'Mute / Unmute', default: 'Ctrl+Alt+End' },
  { id: 'like', label: 'Like current song', default: 'Ctrl+Alt+L' },
  { id: 'dislike', label: 'Dislike current song', default: 'Ctrl+Alt+D' },
  { id: 'toggleMini', label: 'Toggle mini player', default: 'Ctrl+Alt+M' },
  { id: 'toggleWindow', label: 'Show / Hide main window', default: 'Ctrl+Alt+Y' },
  {
    id: 'focusPalette',
    label: 'Open command palette',
    default: 'Ctrl+Alt+K',
    hint: 'Ctrl+K itself always works inside the app; a system-wide plain Ctrl+K would break every other program.'
  }
]

/** Shortcuts that work while YTM Desktop has focus (never while you type in a text field). */
export const APP_SHORTCUTS: ShortcutDef[] = [
  { id: 'playPause', label: 'Play / Pause', default: 'Space' },
  { id: 'seekBack', label: 'Seek back 10 s', default: 'Shift+Left', hint: 'Set it to J if you like YouTube\'s own keys.' },
  { id: 'seekForward', label: 'Seek forward 10 s', default: 'Shift+Right', hint: 'Set it to a key of your choice, for example L (then rebind Lyrics).' },
  { id: 'mute', label: 'Mute / Unmute', default: 'M' },
  { id: 'search', label: 'Focus the search box', default: 'F' },
  { id: 'equalizer', label: 'Equalizer panel', default: 'E' },
  { id: 'lyrics', label: 'Lyrics panel', default: 'L', hint: 'Needs the Live Lyrics plugin.' },
  { id: 'theater', label: 'Full-screen lyrics theater', default: 'F11', hint: 'Needs the Live Lyrics plugin.' },
  { id: 'sleepTimer', label: 'Sleep timer panel', default: '' },
  { id: 'nextTrack', label: 'Next track', default: '' },
  { id: 'previousTrack', label: 'Previous track', default: '' }
]

/** Fixed keys, listed for reference in the Settings window. */
export const FIXED_SHORTCUTS: { keys: string; label: string }[] = [
  { keys: 'Ctrl+K', label: 'Command palette' },
  { keys: 'Alt+Left / Alt+Right', label: 'Back / Forward' },
  { keys: 'F5 or Ctrl+R', label: 'Reload YouTube Music' },
  { keys: 'F12', label: 'Developer tools' },
  { keys: 'Esc', label: 'Close a panel' }
]

export const defaultsOf = (defs: ShortcutDef[]): Record<string, string> => Object.fromEntries(defs.map((d) => [d.id, d.default]))
