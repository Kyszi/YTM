/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Keeps YouTube Music's OWN scripts from touching the machine's media devices.
 *
 * Chromium starts its video-capture service (an extra process, ~45 MB private) the first time a page enumerates devices
 * or listens for `devicechange`, even if no camera is ever opened (the page cannot open one: permission requests for
 * `media` are denied in the main process). A music player has no use for either, so for the page's own calls
 * `enumerateDevices()` answers an empty list and `devicechange` listeners are ignored.
 *
 * This app's own features (the "Audio output" palette commands and the output-device matcher) still need the real list.
 * They reach it through two non-enumerable hooks kept on `window`; nothing calls them until the user asks.
 *
 * Self-contained (serialized with toString, runs in the page's main world before the page's own scripts).
 */
export function mediaDevicesPatch(): void {
  const w = window as any
  try {
    const md = navigator.mediaDevices as any
    if (!md || w.__ytmdEnumerateDevices) return
    const realEnumerate = md.enumerateDevices.bind(md)
    const realListen = md.addEventListener.bind(md)
    Object.defineProperty(w, '__ytmdEnumerateDevices', { value: realEnumerate, configurable: true })
    Object.defineProperty(w, '__ytmdDeviceListen', { value: realListen, configurable: true })
    md.enumerateDevices = function enumerateDevices(): Promise<MediaDeviceInfo[]> {
      return Promise.resolve([])
    }
    md.addEventListener = function addEventListener(type: string, ...rest: unknown[]): void {
      if (type === 'devicechange') return
      return (realListen as any)(type, ...rest)
    }
  } catch {
    /* no mediaDevices in this context: nothing to guard */
  }
}
