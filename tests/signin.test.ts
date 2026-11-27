import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isGoogleAuthUrl } from '../src/main/session/navigation-guard'
import {
  DEVICE_VERIFICATION_URL,
  DeviceAuth,
  classifyTokenResponse,
  isClientId,
  isClientSecret,
  parseDeviceCodeResponse
} from '../src/main/session/device-auth'
import { MAX_COOKIE_IMPORT_BYTES, hasGoogleSession, parseCookieImport } from '../src/main/session/cookie-import'
import { buildChromeUserAgent, buildClientHintHeaders, buildUserAgentMetadata, sanitizeRequestHeaders, shouldAttachBearer, withBearer } from '../src/main/session/user-agent'

const V = '146.0.7680.153'
const root = join(__dirname, '..')
const src = (p: string): string => readFileSync(join(root, p), 'utf8')

describe('embedded-view fingerprint (YouTube Music view)', () => {
  it('UA major equals the running Chromium major, client hints carry the exact version', () => {
    expect(buildChromeUserAgent(V)).toContain('Chrome/146.0.0.0')
    const h = buildClientHintHeaders(V)
    expect(h['sec-ch-ua']).toContain('"Google Chrome";v="146"')
    expect(h['sec-ch-ua']).toContain('"Chromium";v="146"')
    expect(h['sec-ch-ua-full-version-list']).toContain(`"Google Chrome";v="${V}"`)
    expect(h['sec-ch-ua-full-version-list']).toContain(`"Chromium";v="${V}"`)
    expect(h['sec-ch-ua-platform']).toBe('"Windows"')
    expect(h['sec-ch-ua-mobile']).toBe('?0')
  })

  it('strips Electron / app brand tokens from every outgoing header', () => {
    const out = sanitizeRequestHeaders(
      {
        'User-Agent': 'Mozilla/5.0 YTM Desktop/0.2.0 Chrome/146.0.0.0 Electron/45.4.1 Safari/537.36',
        'sec-ch-ua': '"Electron";v="45", "YTM Desktop";v="0"',
        'Sec-CH-UA-Full-Version-List': '"Electron";v="45.4.1"',
        'sec-ch-ua-platform': '"Linux"',
        'sec-ch-ua-mobile': '?1'
      },
      V
    )
    expect(JSON.stringify(out)).not.toMatch(/Electron|YTM/i)
    expect(out['sec-ch-ua-platform']).toBe('"Windows"')
    expect(out['sec-ch-ua-mobile']).toBe('?0')
  })

  it('UA metadata matches the headers', () => {
    const m = buildUserAgentMetadata(V) as { brands: { brand: string }[]; fullVersion: string; platform: string; mobile: boolean }
    expect(m.brands.map((b) => b.brand)).toEqual(['Not_A Brand', 'Chromium', 'Google Chrome'])
    expect(m.fullVersion).toBe(V)
    expect(m.platform).toBe('Windows')
    expect(m.mobile).toBe(false)
  })

  it('AutomationControlled switch is set at module top level, before app.whenReady()', () => {
    const index = src('src/main/index.ts')
    const sw = index.indexOf("appendSwitch('disable-blink-features', 'AutomationControlled')")
    expect(sw).toBeGreaterThan(-1)
    expect(sw).toBeLessThan(index.indexOf('app.whenReady()'))
  })
})

describe('sign-in never happens inside Electron', () => {
  it('only real sign-in hosts are diverted', () => {
    expect(isGoogleAuthUrl('https://accounts.google.com/v3/signin/identifier')).toBe(true)
    expect(isGoogleAuthUrl('https://accounts.youtube.com/accounts/SetSID')).toBe(true)
    expect(isGoogleAuthUrl('https://support.google.com/youtube')).toBe(false)
    expect(isGoogleAuthUrl('https://music.youtube.com/')).toBe(false)
    expect(isGoogleAuthUrl('http://accounts.google.com/')).toBe(false)
    expect(isGoogleAuthUrl('https://accounts.google.com.evil.example/')).toBe(false)
  })

  it('no embedded login window exists and sign-in navigations open the sign-in panel', () => {
    expect(existsSync(join(root, 'src/main/session/login-window.ts'))).toBe(false)
    expect(src('src/main/session/navigation-guard.ts')).not.toMatch(/new BrowserWindow|preload\w*\s*:/)
    expect(src('src/main/windows/window-manager.ts')).toMatch(/onGoogleAuth:\s*\(url\)\s*=>\s*\{[\s\S]*?this\.openSettings\('general-signin'\)/)
  })
})

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(n)) out.push(p)
  }
  return out
}

describe('no remote-debugging browser launcher', () => {
  it('the app never spawns a browser or uses a remote debugging port', () => {
    const offenders = walk(join(root, 'src'))
      .filter((p) => /remote-debugging|child_process|msedge\.exe|chrome\.exe/.test(readFileSync(p, 'utf8')))
      .map((p) => p.replace(root, ''))
    expect(offenders).toEqual([])
    expect(existsSync(join(root, 'src/main/session/browser-signin.ts'))).toBe(false)
  })
})

describe('device code login (pure parts)', () => {
  it('validates client id / secret shapes', () => {
    expect(isClientId('123456789012-abcdefghijklmnop.apps.googleusercontent.com')).toBe(true)
    for (const bad of ['', 'abc', '123-abc.evil.com', '123456789012-abcdef.apps.googleusercontent.com.evil.com', 5, null]) expect(isClientId(bad)).toBe(false)
    expect(isClientSecret('GOCSPX-abcdefghij_klmnop')).toBe(true)
    for (const bad of ['short', 'has space in it!!', 'x'.repeat(200), 7]) expect(isClientSecret(bad)).toBe(false)
  })

  it('parses and clamps the device-code response, rejecting hostile ones', () => {
    const ok = parseDeviceCodeResponse({ device_code: 'd'.repeat(40), user_code: 'ABCD-EFGH', interval: 1, expires_in: 99999, verification_url: 'https://evil.example' })
    expect(ok).toMatchObject({ userCode: 'ABCD-EFGH', intervalS: 3, expiresIn: 1800 })
    for (const bad of [null, 'x', {}, { device_code: 'short', user_code: 'ABCD' }, { device_code: 'd'.repeat(40), user_code: '<script>' }]) {
      expect(parseDeviceCodeResponse(bad)).toBeNull()
    }
  })

  it('classifies token endpoint responses', () => {
    expect(classifyTokenResponse({ access_token: 'at', expires_in: 3599, refresh_token: 'rt' })).toEqual({ kind: 'token', accessToken: 'at', expiresIn: 3599, refreshToken: 'rt' })
    expect(classifyTokenResponse({ error: 'authorization_pending' }).kind).toBe('pending')
    expect(classifyTokenResponse({ error: 'slow_down' }).kind).toBe('slow_down')
    expect(classifyTokenResponse({ error: 'access_denied' }).kind).toBe('denied')
    expect(classifyTokenResponse({ error: 'expired_token' }).kind).toBe('expired')
    expect(classifyTokenResponse({ error: 'invalid_client' })).toMatchObject({ kind: 'error' })
    expect(classifyTokenResponse(null).kind).toBe('error')
  })

  it('the verification page is fixed and the Bearer token only goes to the YouTube Music API', () => {
    expect(DEVICE_VERIFICATION_URL).toBe('https://www.google.com/device')
    expect(shouldAttachBearer('https://music.youtube.com/youtubei/v1/browse?key=x', { Accept: '*/*' })).toBe(true)
    expect(shouldAttachBearer('https://music.youtube.com/', {})).toBe(false)
    expect(shouldAttachBearer('https://music.youtube.com/static/app.js', {})).toBe(false)
    expect(shouldAttachBearer('https://www.youtube.com/youtubei/v1/browse', {})).toBe(false)
    expect(shouldAttachBearer('http://music.youtube.com/youtubei/v1/browse', {})).toBe(false)
    expect(shouldAttachBearer('https://music.youtube.com.evil.example/youtubei/v1/x', {})).toBe(false)
    // a cookie session always wins
    expect(shouldAttachBearer('https://music.youtube.com/youtubei/v1/browse', { Cookie: 'a=b; SAPISID=zzz; c=d' })).toBe(false)
    expect(shouldAttachBearer('https://music.youtube.com/youtubei/v1/browse', { cookie: '__Secure-3PSAPISID=z' })).toBe(false)
    const h = withBearer({ authorization: 'SAPISIDHASH old', Accept: '*/*' }, 'tok')
    expect(h['Authorization']).toBe('Bearer tok')
    expect(Object.keys(h).filter((k) => k.toLowerCase() === 'authorization')).toHaveLength(1)
  })
})

describe('device code login (flow with a fake Google + fake secure storage)', () => {
  const CLIENT = '123456789012-abcdefghijklmnop.apps.googleusercontent.com'
  const SECRET = 'GOCSPX-abcdefghij_klmnop'
  // reversible "encryption" so the test can prove the file is not plain text
  const box = {
    isAvailable: () => Promise.resolve(true),
    encrypt: (p: string) => Promise.resolve(Buffer.from(p, 'utf8').reverse()),
    decrypt: (b: Buffer) => Promise.resolve(Buffer.from(b).reverse().toString('utf8'))
  }
  /** Builds a DeviceAuth and loads its stored login (init is async because safeStorage is). */
  const make = async (file: string, b: typeof box, fetcher: unknown): Promise<DeviceAuth> => {
    const a = new DeviceAuth(file, b, fetcher as never)
    await a.init()
    return a
  }
  const dir = (): string => mkdtempSync(join(tmpdir(), 'ytmd-da-'))
  const res = (status: number, body: unknown) => Promise.resolve({ status, json: () => Promise.resolve(body) })

  function fakeGoogle(opts: { approveAfter?: number } = {}) {
    const calls: { url: string; body: URLSearchParams }[] = []
    let polls = 0
    const fetcher = (url: string, init: { body: string }) => {
      const body = new URLSearchParams(init.body)
      calls.push({ url, body })
      if (url.endsWith('/device/code')) return res(200, { device_code: 'D'.repeat(40), user_code: 'ABCD-EFGH', interval: 5, expires_in: 900 })
      if (url.endsWith('/revoke')) return res(200, {})
      if (body.get('grant_type') === 'refresh_token') return res(200, { access_token: 'access-2', expires_in: 3600 })
      polls++
      if (polls <= (opts.approveAfter ?? 1)) return res(428, { error: 'authorization_pending' })
      return res(200, { access_token: 'access-1', expires_in: 3600, refresh_token: 'refresh-1' })
    }
    return { fetcher, calls }
  }

  it('shows a code, polls until approved, stores the refresh token encrypted and refreshes access tokens', async () => {
    const { vi } = await import('vitest')
    vi.useFakeTimers()
    try {
      const file = join(dir(), 'device-auth.bin')
      const g = fakeGoogle()
      const auth = await make(file, box, g.fetcher)
      expect((await auth.setConfig('nope', SECRET)).ok).toBe(false)
      expect((await auth.setConfig(CLIENT, 'x')).ok).toBe(false)
      expect(await auth.setConfig(CLIENT, SECRET)).toEqual({ ok: true })
      expect(auth.getConfig()).toMatchObject({ clientId: CLIENT, hasSecret: true, signedIn: false })

      const started = await auth.start()
      expect(started.ok && started.info).toMatchObject({ userCode: 'ABCD-EFGH', verificationUrl: 'https://www.google.com/device' })
      expect(g.calls[0].body.get('scope')).toBe('https://www.googleapis.com/auth/youtube')

      const waiting = auth.wait()
      await vi.advanceTimersByTimeAsync(5000) // pending
      await vi.advanceTimersByTimeAsync(5000) // approved
      expect(await waiting).toMatchObject({ ok: true })
      expect(auth.getConfig().signedIn).toBe(true)

      // on disk: encrypted, no plain secrets
      const raw = readFileSync(file)
      expect(raw.toString('utf8')).not.toMatch(/refresh-1|GOCSPX|apps\.googleusercontent/)
      expect(await box.decrypt(raw)).toContain('refresh-1')

      // access token served from memory, then auto-refreshed once it is about to expire
      expect(await auth.getAccessToken()).toBe('access-1')
      vi.setSystemTime(Date.now() + 3600 * 1000)
      expect(await auth.getAccessToken()).toBe('access-2')
      expect(g.calls.filter((c) => c.body.get('grant_type') === 'refresh_token')).toHaveLength(1)

      // a new instance (app restart) is still signed in
      const again = await make(file, box, g.fetcher)
      expect(again.getConfig().signedIn).toBe(true)
      expect(await again.getAccessToken()).toBe('access-2')

      // sign out revokes and forgets
      await again.signOut()
      expect(again.getConfig().signedIn).toBe(false)
      expect(await again.getAccessToken()).toBeNull()
      expect(g.calls.some((c) => c.url.endsWith('/revoke') && c.body.get('token') === 'refresh-1')).toBe(true)
      expect((await make(file, box, g.fetcher)).getConfig().signedIn).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports denial and cancellation, and refuses to store anything without secure storage', async () => {
    const { vi } = await import('vitest')
    vi.useFakeTimers()
    try {
      const denied = await make(join(dir(), 'a.bin'), box, (url: string) =>
        url.endsWith('/device/code') ? res(200, { device_code: 'D'.repeat(40), user_code: 'ABCD-EFGH' }) : res(403, { error: 'access_denied' }))
      await denied.setConfig(CLIENT, SECRET)
      await denied.start()
      const w = denied.wait()
      await vi.advanceTimersByTimeAsync(5000)
      expect(await w).toMatchObject({ ok: false, message: expect.stringContaining('denied') })

      const g = fakeGoogle({ approveAfter: 99 })
      const c = await make(join(dir(), 'b.bin'), box, g.fetcher)
      await c.setConfig(CLIENT, SECRET)
      await c.start()
      const cw = c.wait()
      c.cancel()
      await vi.advanceTimersByTimeAsync(5000)
      expect(await cw).toMatchObject({ ok: false, cancelled: true })

      const noBox = { ...box, isAvailable: () => Promise.resolve(false) }
      const plain = await make(join(dir(), 'c.bin'), noBox, g.fetcher)
      expect((await plain.setConfig(CLIENT, SECRET)).ok).toBe(false)
      expect(plain.getConfig().encryptionAvailable).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('surfaces Google errors for a bad client id', async () => {
    const auth = await make(join(dir(), 'd.bin'), box, () => res(401, { error: 'invalid_client' }))
    await auth.setConfig(CLIENT, SECRET)
    const r = await auth.start()
    expect(r.ok).toBe(false)
    expect(!r.ok && r.message).toMatch(/Client ID/)
  })
})

describe('cookie import from DevTools "Copy as cURL" / Cookie header', () => {
  const now = 1_700_000_000
  const header = 'SID=abc; __Secure-3PAPISID=def; SAPISID=ghi; LOGIN_INFO=xyz; PREF=f6=40000000&tz=Europe.Berlin; SAPISID=ghi2'

  it('parses a cURL command (bash, Firefox/Windows and Chrome cmd styles)', () => {
    const bash = "curl 'https://music.youtube.com/youtubei/v1/browse?key=1' -H 'accept: */*' -H 'cookie: " + header + "' --data-raw '{}'"
    const win = 'curl "https://music.youtube.com/" -H "Cookie: ' + header + '" -H "accept: */*"'
    const cmd = 'curl ^"https://music.youtube.com/^" ^\n  -H ^"cookie: ' + header + '^" ^\n  --compressed'
    for (const text of [bash, win, cmd]) {
      const r = parseCookieImport(text, now)
      expect(r.error).toBeUndefined()
      expect(r.cookies.map((c) => c.name).sort()).toEqual(['LOGIN_INFO', 'PREF', 'SAPISID', 'SID', '__Secure-3PAPISID'])
      expect(r.cookies.every((c) => c.host === 'youtube.com' && c.domainCookie && c.secure)).toBe(true)
      expect(r.cookies.find((c) => c.name === 'SAPISID')!.value).toBe('ghi2') // last wins
      expect(r.cookies.find((c) => c.name === 'SID')!.httpOnly).toBe(true)
      expect(r.cookies.find((c) => c.name === 'SAPISID')!.httpOnly).toBe(false)
      expect(r.cookies.find((c) => c.name === 'PREF')!.value).toBe('f6=40000000&tz=Europe.Berlin')
      expect(hasGoogleSession(r.cookies)).toBe(true)
    }
  })

  it('parses a curl -b cookie jar string, a "Cookie:" line and a bare cookie string', () => {
    expect(parseCookieImport("curl 'https://music.youtube.com/' -b '" + header + "'", now).cookies).toHaveLength(5)
    expect(parseCookieImport('Cookie: ' + header, now).cookies).toHaveLength(5)
    expect(parseCookieImport(header, now).cookies).toHaveLength(5)
  })

  it('rejects text without cookies and hostile cookie values', () => {
    expect(parseCookieImport("curl 'https://music.youtube.com/' -H 'accept: */*'", now).error).toBeTruthy()
    expect(parseCookieImport('hello world', now).error).toBeTruthy()
    const r = parseCookieImport('SID=ok; bad name=x; evil=a b', now)
    expect(r.cookies.map((c) => c.name)).toEqual(['SID'])
  })
})

describe('cookie import (JSON / cookies.txt)', () => {
  const now = 1_700_000_000
  const future = now + 86400
  const json = (list: unknown[]): string => JSON.stringify(list)

  it('parses a Cookie-Editor style JSON export', () => {
    const r = parseCookieImport(
      json([
        { name: 'SID', value: 'abc', domain: '.google.com', path: '/', secure: false, httpOnly: false, sameSite: 'no_restriction', expirationDate: future, hostOnly: false },
        { name: '__Secure-3PSID', value: 'def', domain: '.youtube.com', path: '/', secure: true, httpOnly: true, sameSite: 'no_restriction', expirationDate: future * 1000 },
        { name: 'VISITOR_INFO1_LIVE', value: 'x', domain: 'music.youtube.com', hostOnly: true }
      ]),
      now
    )
    expect(r.error).toBeUndefined()
    expect(r.cookies).toHaveLength(3)
    const sid = r.cookies.find((c) => c.name === 'SID')!
    expect(sid).toMatchObject({ host: 'google.com', domainCookie: true, secure: false, sameSite: 'no_restriction', expirationDate: future })
    expect(r.cookies.find((c) => c.name === '__Secure-3PSID')!.expirationDate).toBe(future) // milliseconds normalised
    const visitor = r.cookies.find((c) => c.name === 'VISITOR_INFO1_LIVE')!
    expect(visitor).toMatchObject({ host: 'music.youtube.com', domainCookie: false })
    expect(visitor.expirationDate).toBeUndefined()
    expect(hasGoogleSession(r.cookies)).toBe(true)
  })

  it('parses Netscape cookies.txt including #HttpOnly_ lines', () => {
    const txt = [
      '# Netscape HTTP Cookie File',
      `#HttpOnly_.google.com\tTRUE\t/\tTRUE\t${future}\tSID\tabc`,
      `.youtube.com\tTRUE\t/\tTRUE\t${future}\tPREF\tf6=40000000`,
      'garbage line'
    ].join('\n')
    const r = parseCookieImport(txt, now)
    expect(r.cookies.map((c) => c.name)).toEqual(['SID', 'PREF'])
    expect(r.cookies[0].httpOnly).toBe(true)
    expect(r.skipped).toBe(1)
  })

  it('rejects foreign domains, bad names/values, expired and non-object entries', () => {
    const r = parseCookieImport(
      json([
        { name: 'SID', value: 'ok', domain: '.google.com', expirationDate: future },
        { name: 'SID', value: 'evil', domain: '.evil.example' },
        { name: 'SID', value: 'evil', domain: '.google.com.evil.example' },
        { name: 'bad name', value: 'x', domain: '.google.com' },
        { name: 'a', value: 'x;y', domain: '.google.com' },
        { name: 'a', value: 'x\ny', domain: '.google.com' },
        { name: 'old', value: 'x', domain: '.google.com', expirationDate: now - 10 },
        'string',
        null
      ]),
      now
    )
    expect(r.cookies.map((c) => c.value)).toEqual(['ok'])
    expect(r.skipped).toBe(8)
  })

  it('__Host- and __Secure- cookies get the attributes the browser requires', () => {
    const r = parseCookieImport(
      json([
        { name: '__Host-GAPS', value: 'v', domain: '.accounts.google.com', path: '/x', secure: false, hostOnly: false },
        { name: '__Secure-1PSID', value: 'v', domain: '.google.com', secure: false }
      ]),
      now
    )
    expect(r.cookies[0]).toMatchObject({ domainCookie: false, path: '/', secure: true })
    expect(r.cookies[1].secure).toBe(true)
  })

  it('gives clear errors and never throws', () => {
    for (const bad of [undefined, null, 5, '', '   ', '{"a":1}', '[1,2', 'x'.repeat(MAX_COOKIE_IMPORT_BYTES + 1), '[]', '[{"name":"a"}]']) {
      const r = parseCookieImport(bad, now)
      expect(r.error).toBeTruthy()
      expect(r.cookies).toEqual([])
    }
  })

  it('prototype-pollution style keys are inert', () => {
    const r = parseCookieImport('[{"name":"SID","value":"v","domain":".google.com","__proto__":{"polluted":1},"constructor":{"x":1}}]', now)
    expect(r.cookies).toHaveLength(1)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('a non-Google cookie set does not count as a session', () => {
    const r = parseCookieImport(json([{ name: 'PREF', value: 'x', domain: '.youtube.com' }]), now)
    expect(hasGoogleSession(r.cookies)).toBe(false)
  })
})
