// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isStillListeningDialog, pickConfirmIndex } from '../src/plugins/playback-polish/dismiss'
import { polishBridge } from '../src/plugins/playback-polish/inject'

describe('isStillListeningDialog', () => {
  it('recognises the idle prompt in its usual wordings', () => {
    for (const t of ['Are you still listening?', 'Video paused. Continue watching?', 'Still there?', 'Are you there?', 'Keep listening']) expect(isStillListeningDialog(t), t).toBe(true)
  })

  it('never matches ordinary confirmations', () => {
    for (const t of ['Delete this playlist?', 'Remove from library?', 'Sign out?', 'Discard changes?', '', 'Clear queue?']) expect(isStillListeningDialog(t), t).toBe(false)
  })

  it('never matches a prompt about ANOTHER DEVICE, so playback is never taken back from a phone or speaker', () => {
    for (const t of [
      'Your music is playing on another device. Continue listening here?',
      'Playing on iPhone. Still listening?',
      'Another device is playing. Continue watching?',
      'Playing on your phone. Keep listening on this device?'
    ]) {
      expect(isStillListeningDialog(t), t).toBe(false)
    }
  })
})

describe('the in-page dismisser', () => {
  let clicks: string[]
  beforeEach(() => {
    vi.useFakeTimers()
    clicks = []
    document.body.innerHTML = '<video></video>'
    delete (window as unknown as Record<string, unknown>)['__ytmdPolish']
  })
  afterEach(() => vi.useRealTimers())

  const inject = (): void => {
    new Function(`(${polishBridge.toString()})(${pickConfirmIndex.toString()}, ${isStillListeningDialog.toString()});`)()
  }
  /** jsdom has no layout, so innerText is mirrored from textContent for the page code that reads it. */
  const dialog = (tag: string, text: string, buttons: string[]): void => {
    const d = document.createElement(tag)
    const p = document.createElement('div')
    p.textContent = text
    d.appendChild(p)
    for (const label of buttons) {
      const b = document.createElement('button')
      b.textContent = label
      b.addEventListener('click', () => clicks.push(label))
      d.appendChild(b)
    }
    Object.defineProperty(d, 'innerText', { get: () => d.textContent })
    document.body.appendChild(d)
  }

  it('presses "keep going" on the idle prompt', async () => {
    inject()
    dialog('ytmusic-you-there-renderer', 'Are you still listening?', ['No', 'Yes'])
    await vi.advanceTimersByTimeAsync(4100)
    expect(clicks).toEqual(['Yes'])
  })

  it('leaves unrelated confirm dialogs alone (it used to click their first button)', async () => {
    inject()
    dialog('yt-confirm-dialog-renderer', 'Delete this playlist?', ['Delete', 'Cancel'])
    dialog('yt-confirm-dialog-renderer', 'Sign out of YouTube Music?', ['Sign out', 'Cancel'])
    await vi.advanceTimersByTimeAsync(9000)
    expect(clicks).toEqual([])
  })

  it('does not take playback back from another device', async () => {
    inject()
    dialog('yt-confirm-dialog-renderer', 'Your music is playing on another device. Continue listening here?', ['Cancel', 'Continue'])
    dialog('ytmusic-you-there-renderer', 'Playing on another device', ['Dismiss', 'Resume'])
    await vi.advanceTimersByTimeAsync(9000)
    expect(clicks).toEqual([])
  })

  it('answers a plain confirm dialog only when its text is the idle question', async () => {
    inject()
    dialog('yt-confirm-dialog-renderer', 'Continue watching?', ['No', 'Yes'])
    await vi.advanceTimersByTimeAsync(4100)
    expect(clicks).toEqual(['Yes'])
  })

  it('does nothing while disabled, and runs no per-mutation work', async () => {
    inject()
    ;(window as unknown as { __ytmdPolish: { enabled: boolean } }).__ytmdPolish.enabled = false
    dialog('ytmusic-you-there-renderer', 'Are you still listening?', ['Yes'])
    await vi.advanceTimersByTimeAsync(9000)
    expect(clicks).toEqual([])
    // two intervals (check + activity clock) and nothing that fires on DOM changes
    expect(vi.getTimerCount()).toBe(2)
  })
})
