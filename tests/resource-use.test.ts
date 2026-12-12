// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * Resource-use contract for the app's own windows. The title bar runs for the whole session, so it must stay small
 * (no React) and must not keep the compositor drawing frames while music plays.
 */

vi.mock('../src/renderer/index.css', () => ({}))

const root = join(__dirname, '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')

type Listener<T> = (v: T) => void
const listeners: Record<string, Listener<any>> = {}
const on = (name: string) => (cb: Listener<any>) => {
  listeners[name] = cb
  return () => delete listeners[name]
}
const calls: string[] = []
const call = (name: string) => () => {
  calls.push(name)
}

beforeAll(async () => {
  ;(globalThis as Record<string, unknown>)['ResizeObserver'] = class {
    observe(): void {}
    disconnect(): void {}
  }
  document.body.innerHTML = '<div id="root"></div>'
  ;(window as unknown as Record<string, unknown>)['ytmd'] = {
    appearance: { getVars: async () => ({ '--ytmd-accent': '#123456', 'not-a-token': 'x' }), onVars: on('vars') },
    player: { getState: async () => null, onState: on('player') },
    plugins: { list: async () => [{ id: 'lyrics', enabled: false }, { id: 'mini-player', enabled: true }], onChanged: on('plugins') },
    updates: { getStatus: async () => ({ state: 'idle' }), onStatus: on('updates') },
    nav: { getState: async () => ({ canGoBack: true, canGoForward: false }), onState: on('nav'), back: call('back'), forward: call('forward') },
    palette: { open: call('palette') },
    lyrics: { toggle: call('lyrics') },
    window: {
      isMaximized: async () => false,
      onMaximizedChange: on('maximized'),
      toggleMaximize: call('toggleMaximize'),
      toggleMiniPlayer: call('mini'),
      openSettings: (tab?: string) => calls.push(`settings:${tab ?? ''}`),
      minimize: call('minimize'),
      close: call('close')
    }
  }
  await import('../src/renderer/titlebar')
  await new Promise((r) => setTimeout(r, 0))
})

const button = (label: string): HTMLButtonElement => document.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement

describe('title bar without React', () => {
  it('does not load React', () => {
    expect(read('src/renderer/titlebar.ts')).not.toMatch(/from ['"]react/)
    expect(read('src/renderer/titlebar.html')).toContain('src="/titlebar.ts"')
    expect(read('src/main/windows/window-manager.ts')).toMatch(/route === 'titlebar' \? 'titlebar\.html'/)
  })

  it('applies only --ytmd-* theme tokens', () => {
    expect(document.documentElement.style.getPropertyValue('--ytmd-accent')).toBe('#123456')
    expect(document.documentElement.style.getPropertyValue('not-a-token')).toBe('')
    expect(document.body.classList.contains('opaque')).toBe(true)
  })

  it('follows navigation, plugins, updates and maximize state', () => {
    expect(button('Back (Alt+Left)').disabled).toBe(false)
    expect(button('Forward (Alt+Right)').disabled).toBe(true)
    expect(button('Lyrics side panel (L)').hidden).toBe(true)
    expect(button('Mini player').hidden).toBe(false)
    listeners['plugins']!([{ id: 'lyrics', enabled: true }])
    expect(button('Lyrics side panel (L)').hidden).toBe(false)
    expect(button('Mini player').hidden).toBe(true)

    listeners['updates']!({ state: 'available', version: '9.9.9' })
    const settings = button('Update available: v9.9.9. Open Settings')
    expect(settings.querySelector('.bg-accent')).not.toBeNull()
    settings.click()
    expect(calls).toContain('settings:account')

    listeners['maximized']!(true)
    expect(button('Restore')).not.toBeNull()
  })

  it('shows the track, and marks playback with a stepped (not smooth) pulse', () => {
    const now = document.querySelector('.ticker')!.parentElement!
    expect(now.hidden).toBe(true)
    listeners['player']!({ hasTrack: true, title: 'Song', artist: 'Band', isAd: false, isPlaying: true, artworkUrl: 'https://x/a.jpg' })
    expect(now.hidden).toBe(false)
    expect(document.querySelector('.ticker')!.textContent).toBe('Song — Band')
    expect(now.querySelector('img')!.getAttribute('src')).toBe('https://x/a.jpg')
    const dot = now.querySelector('span[aria-hidden="true"]')!
    expect(dot.className).toContain('pulse-steps')
    expect(dot.className).not.toContain('animate-pulse')
    listeners['player']!({ hasTrack: true, title: 'Song', artist: '', isAd: false, isPlaying: false })
    expect(dot.className).toContain('bg-muted/60')
    expect(document.querySelector('.ticker')!.textContent).toBe('Song')
    listeners['player']!({ hasTrack: true, title: 'Ad', isAd: true, isPlaying: true })
    expect(now.hidden).toBe(true)
  })

  it('a double-click on a button does not reach the bar', () => {
    calls.length = 0
    button('Minimize').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(calls).not.toContain('toggleMaximize')
    document.querySelector('header')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(calls).toContain('toggleMaximize')
  })
})

describe('no smooth perpetual animation in the always-on window', () => {
  it('the playing pulse moves in a few steps', () => {
    const css = read('src/renderer/index.css')
    expect(css).toMatch(/\.pulse-steps\s*\{\s*animation:[^;]*steps\(/)
    expect(read('src/renderer/titlebar.ts')).not.toContain('backdrop-blur')
  })
})
