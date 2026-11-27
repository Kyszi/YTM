import { describe, expect, it } from 'vitest'
import { resolveWindowBounds } from '../src/main/windows/window-state'
import { buildChromeUserAgent, sanitizeRequestHeaders } from '../src/main/session/user-agent'
import { sanitizeValue } from '../src/plugins/manager'
import type { SettingField } from '../src/shared/types'

const primary = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } }
const second = { workArea: { x: 1920, y: 0, width: 2560, height: 1400 } }
const defaults = { width: 1280, height: 800 }

describe('multi-monitor window bounds', () => {
  it('centers defaults on the primary display when nothing is saved', () => {
    expect(resolveWindowBounds(undefined, defaults, [primary], primary)).toEqual({ x: 320, y: 120, width: 1280, height: 800 })
  })

  it('keeps bounds that are visible on a secondary monitor', () => {
    const saved = { x: 2200, y: 100, width: 1200, height: 700 }
    expect(resolveWindowBounds(saved, defaults, [primary, second], primary)).toEqual(saved)
  })

  it('falls back to the primary display when the saved monitor is gone', () => {
    const saved = { x: 2200, y: 100, width: 1200, height: 700 }
    const r = resolveWindowBounds(saved, defaults, [primary], primary)
    expect(r.x).toBeGreaterThanOrEqual(0)
    expect(r.x + r.width).toBeLessThanOrEqual(1920)
  })

  it('shrinks oversized windows to the display and ignores garbage', () => {
    const r = resolveWindowBounds({ x: 0, y: 0, width: 5000, height: 4000 }, defaults, [primary], primary)
    expect(r.width).toBeLessThanOrEqual(1920)
    expect(r.height).toBeLessThanOrEqual(1040)
    expect(resolveWindowBounds({ x: NaN, y: 0, width: 1, height: 1 }, defaults, [primary], primary).width).toBe(1280)
  })
})

describe('user agent sanitization', () => {
  it('produces a clean Chrome UA with no Electron or app name', () => {
    const ua = buildChromeUserAgent('142.0.7444.59')
    expect(ua).toContain('Chrome/142.0.0.0')
    expect(ua).not.toMatch(/Electron|ytm|YTM/i)
  })

  it('replaces UA and client hints on outgoing headers', () => {
    const out = sanitizeRequestHeaders(
      {
        'user-agent': 'Mozilla/5.0 Electron/45.0.0 ytm-desktop/0.1.0',
        'Sec-CH-UA': '"Electron";v="45"',
        Accept: '*/*'
      },
      '142.0.7444.59'
    )
    expect(JSON.stringify(out)).not.toMatch(/Electron|ytm-desktop/)
    expect(out['User-Agent']).toContain('Chrome/142')
    expect(out['sec-ch-ua']).toContain('Google Chrome')
    expect(out.Accept).toBe('*/*')
  })
})

describe('plugin setting sanitation', () => {
  it('coerces to the declared type and range', () => {
    const range: SettingField = { type: 'range', key: 'x', label: 'x', min: 0, max: 12 }
    expect(sanitizeValue(range, 0, 99)).toBe(12)
    expect(sanitizeValue(range, 0, 'abc')).toBe(0)
    expect(sanitizeValue(undefined, false, 1)).toBe(true)
    const select: SettingField = { type: 'select', key: 's', label: 's', options: [{ value: 'a', label: 'A' }] }
    expect(sanitizeValue(select, 'a', 'zzz')).toBe('a')
  })
})
