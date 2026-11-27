/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Makes `navigator.userAgentData` report the same brands a real desktop Chrome does
 * ("Google Chrome" + "Chromium"), matching the UA string and the Sec-CH-UA headers.
 * Runs in the page's MAIN world, before page scripts; self-contained (serialized
 * with toString). No debugger/CDP involved, so F12 DevTools is unaffected.
 */
export function uaDataPatch(exactVersion?: string): void {
  try {
    const nav = navigator as any
    const proto: any = Object.getPrototypeOf(nav)
    const desc = Object.getOwnPropertyDescriptor(proto, 'userAgentData')
    if (!desc || !desc.get) return
    const real = desc.get.call(nav)
    if (!real) return

    const m = /Chrome\/(\d+)/.exec(navigator.userAgent)
    const major = m ? m[1] : '130'
    // Exact Chromium version (process.versions.chrome) when the preload provides it.
    const full = exactVersion && exactVersion.indexOf(major + '.') === 0 ? exactVersion : major + '.0.0.0'
    const brands = [
      { brand: 'Not_A Brand', version: '24' },
      { brand: 'Chromium', version: major },
      { brand: 'Google Chrome', version: major }
    ]
    const fullVersionList = brands.map((b) => ({
      brand: b.brand,
      version: b.brand === 'Not_A Brand' ? '24.0.0.0' : full
    }))

    const fake: any = Object.create(Object.getPrototypeOf(real))
    Object.defineProperties(fake, {
      brands: { get: () => brands.map((b) => ({ ...b })), enumerable: true },
      mobile: { get: () => false, enumerable: true },
      platform: { get: () => 'Windows', enumerable: true },
      toJSON: { value: () => ({ brands, mobile: false, platform: 'Windows' }) },
      getHighEntropyValues: {
        value: (hints: string[]) =>
          Promise.resolve(real.getHighEntropyValues(hints)).then((v: any) => ({
            ...v,
            brands,
            fullVersionList,
            uaFullVersion: full
          }))
      }
    })
    Object.defineProperty(proto, 'userAgentData', { configurable: true, enumerable: desc.enumerable, get: () => fake })
  } catch {
    /* never break the page */
  }
}
