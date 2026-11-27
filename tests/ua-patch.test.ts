// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { uaDataPatch } from '../src/preload/inject/ua-patch'

describe('navigator.userAgentData patch', () => {
  it('reports Google Chrome + Chromium brands and keeps high-entropy values coherent', async () => {
    const proto = Object.getPrototypeOf(navigator)
    const realData = {
      brands: [{ brand: 'Not:A-Brand', version: '8' }, { brand: 'Chromium', version: '156' }],
      mobile: false,
      platform: 'Windows',
      getHighEntropyValues: async () => ({ architecture: 'x86' })
    }
    Object.defineProperty(proto, 'userAgentData', { configurable: true, get: () => realData })
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 Chrome/156.0.0.0 Safari/537.36' })

    ;(window as any).eval(`(${uaDataPatch.toString()})();`)

    const d = (navigator as any).userAgentData
    expect(d.brands.map((b: any) => b.brand)).toEqual(['Not_A Brand', 'Chromium', 'Google Chrome'])
    expect(d.brands.find((b: any) => b.brand === 'Google Chrome').version).toBe('156')
    expect(d.platform).toBe('Windows')
    const high = await d.getHighEntropyValues(['architecture', 'fullVersionList'])
    expect(high.architecture).toBe('x86')
    expect(high.fullVersionList.some((b: any) => b.brand === 'Google Chrome')).toBe(true)
    expect(JSON.stringify(d)).not.toMatch(/Electron/)
  })
})
