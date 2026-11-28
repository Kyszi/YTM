/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Makes the sign-in window look like Firefox to page scripts, consistently with its User-Agent and (absent) client
 * hints: no `navigator.userAgentData`, no `window.chrome`, Gecko-style vendor / productSub / oscpu.
 * Runs in the page's MAIN world, before page scripts; self-contained (serialized with toString).
 */
export function firefoxIdentityPatch(): void {
  const define = (obj: any, key: string, get: () => unknown): void => {
    try {
      Object.defineProperty(obj, key, { configurable: true, enumerable: true, get })
    } catch {
      /* never break the page */
    }
  }
  const proto: any = Object.getPrototypeOf(navigator)
  define(proto, 'userAgentData', () => undefined)
  define(proto, 'vendor', () => '')
  define(proto, 'vendorSub', () => '')
  define(proto, 'productSub', () => '20100101')
  define(proto, 'platform', () => 'Win32')
  define(proto, 'oscpu', () => 'Windows NT 10.0; Win64; x64')
  try {
    delete (window as any).chrome
  } catch {
    /* ignore */
  }
}
