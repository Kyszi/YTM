/**
 * Which button of YouTube Music's "Are you still listening?" dialog to press. Pure, and also serialized into
 * the page (so: self-contained, no imports, no references to other helpers).
 *
 * Returns the index of the first "keep going" button (Yes / Continue / Keep / Still / Resume), never one that
 * says No / Stop / Cancel / Dismiss, or -1 when none looks right (the caller then falls back to the first
 * button).
 */
export function pickConfirmIndex(labels: string[]): number {
  const negative = /^\s*(no|nope|stop|cancel|dismiss|close|exit|quit|pause)\b/i
  const positive = /(yes|continue|keep|still|resume|play)/i
  for (let i = 0; i < labels.length; i++) {
    const label = String(labels[i] || '')
    if (negative.test(label)) continue
    if (positive.test(label)) return i
  }
  return -1
}

/**
 * Is this dialog YouTube Music's idle check ("Are you still listening?")? Pure and serialized into the page like
 * pickConfirmIndex (self-contained).
 *
 * Only that prompt may be answered automatically. A dialog that says playback is on, or moved to, ANOTHER DEVICE
 * (your phone, a speaker) must never be "continued": that would take playback back from the other device.
 */
export function isStillListeningDialog(text: string): boolean {
  const t = String(text || '').replace(/\s+/g, ' ').toLowerCase()
  if (/(another|other) device|different device|your (phone|tv|speaker)|playing on /.test(t)) return false
  return /still (listening|watching|there|here)|are you (still )?(there|listening)|continue (listening|watching)|keep (listening|watching)/.test(t)
}
