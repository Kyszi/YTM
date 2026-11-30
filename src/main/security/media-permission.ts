/**
 * Whether the YouTube Music page may see audio-output device NAMES.
 *
 * Chromium only reveals device labels (and spins up its capture services to enumerate devices) when the permission
 * check for `media` answers yes. A music player needs that rarely: while the user lists audio outputs in the palette,
 * and permanently only if they have picked an output device (the page then matches it by label after a device change).
 * Everything else answers no, so an idle player never starts the video-capture service. The page can NEVER actually open
 * a microphone or camera: the permission *request* handler denies `media` unconditionally.
 */
let openUntil = 0
let sticky = false

/** Allows label access for `ms` from now (used around an explicit "list audio outputs"). */
export function allowMediaLabelsFor(ms: number): void {
  openUntil = Math.max(openUntil, Date.now() + ms)
}

/** Keeps label access on while an output device is chosen. */
export function setMediaLabelsSticky(on: boolean): void {
  sticky = on
}

export function mediaLabelsAllowed(): boolean {
  return sticky || Date.now() < openUntil
}
