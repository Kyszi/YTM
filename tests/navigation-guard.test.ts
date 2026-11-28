import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const opened: string[] = []
vi.mock('../src/main/security/external', () => ({ openExternalSafe: (url: string) => void opened.push(url) }))

import { installNavigationGuard, lockdownRenderer } from '../src/main/session/navigation-guard'

const SIGN_IN = 'https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F'

class FakeContents extends EventEmitter {
  openHandler: ((d: { url: string }) => { action: string }) | null = null
  loaded: string[] = []
  setWindowOpenHandler(h: (d: { url: string }) => { action: string }): void {
    this.openHandler = h
  }
  loadURL(url: string): Promise<void> {
    this.loaded.push(url)
    return Promise.resolve()
  }
  /** What Electron 45 emits for a link click or a script navigation (location.assign ...): will-frame-navigate ONLY. */
  frameNavigate(url: string, isMainFrame = true): { defaultPrevented: boolean } {
    const event = { url, isMainFrame, defaultPrevented: false, preventDefault(): void { this.defaultPrevented = true } }
    this.emit('will-frame-navigate', event)
    return event
  }
  legacyNavigate(url: string): { defaultPrevented: boolean } {
    const event = { defaultPrevented: false, preventDefault(): void { this.defaultPrevented = true } }
    this.emit('will-navigate', event, url)
    return event
  }
}

const setup = (): { wc: FakeContents; auth: string[] } => {
  const wc = new FakeContents()
  const auth: string[] = []
  installNavigationGuard(wc as never, { onGoogleAuth: (url) => void auth.push(url) })
  return { wc, auth }
}

beforeEach(() => {
  opened.length = 0
})

describe('music view navigation guard (Google sign-in buttons)', () => {
  it('top-right "Sign in" link / sidebar "Sign in" button (will-frame-navigate) open the sign-in window instead of navigating', () => {
    const { wc, auth } = setup()
    const event = wc.frameNavigate(SIGN_IN)
    expect(event.defaultPrevented).toBe(true)
    expect(auth).toEqual([SIGN_IN])
    expect(opened).toEqual([])
  })

  it('the legacy will-navigate event is handled the same way', () => {
    const { wc, auth } = setup()
    expect(wc.legacyNavigate(SIGN_IN).defaultPrevented).toBe(true)
    expect(auth).toEqual([SIGN_IN])
  })

  it('accounts.youtube.com and window.open popups to Google sign-in are routed, never silently denied', () => {
    const { wc, auth } = setup()
    expect(wc.frameNavigate('https://accounts.youtube.com/accounts/SetSID').defaultPrevented).toBe(true)
    expect(wc.openHandler!({ url: SIGN_IN })).toEqual({ action: 'deny' })
    expect(auth).toEqual(['https://accounts.youtube.com/accounts/SetSID', SIGN_IN])
  })

  it('a server redirect to Google sign-in is intercepted too', () => {
    const { wc, auth } = setup()
    const event = { url: SIGN_IN, isMainFrame: true, defaultPrevented: false, preventDefault(): void { this.defaultPrevented = true } }
    wc.emit('will-redirect', event)
    expect(event.defaultPrevented).toBe(true)
    expect(auth).toEqual([SIGN_IN])
  })

  it('YouTube pages navigate normally; other sites go to the default browser; sub-frames are left alone', () => {
    const { wc, auth } = setup()
    expect(wc.frameNavigate('https://music.youtube.com/playlist?list=PL1').defaultPrevented).toBe(false)
    expect(wc.frameNavigate('https://example.org/page').defaultPrevented).toBe(true)
    expect(opened).toEqual(['https://example.org/page'])
    expect(wc.frameNavigate(SIGN_IN, false).defaultPrevented).toBe(false) // an iframe, not the page
    expect(auth).toEqual([])
  })
})

describe('lockdownRenderer', () => {
  it('blocks every main-frame navigation of our own pages (will-frame-navigate included)', () => {
    const wc = new FakeContents()
    lockdownRenderer(wc as never)
    expect(wc.frameNavigate('https://example.org/').defaultPrevented).toBe(true)
    expect(wc.frameNavigate('https://example.org/iframe', false).defaultPrevented).toBe(false)
    expect(opened).toEqual(['https://example.org/'])
  })
})
