import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Static guard rails: fail the build if someone introduces a known-dangerous Electron pattern. */

const ROOT = join(__dirname, '..')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

const files = walk(join(ROOT, 'src')).map((p) => ({ path: relative(ROOT, p).split(sep).join('/'), text: readFileSync(p, 'utf8') }))

const find = (re: RegExp) => files.filter((f) => re.test(f.text)).map((f) => f.path)

describe('Electron security guard rails', () => {
  it('never disables web security or isolation', () => {
    expect(find(/webSecurity\s*:\s*false/)).toEqual([])
    expect(find(/nodeIntegration\s*:\s*true/)).toEqual([])
    expect(find(/nodeIntegrationInSubFrames\s*:\s*true/)).toEqual([])
    expect(find(/contextIsolation\s*:\s*false/)).toEqual([])
    expect(find(/sandbox\s*:\s*false/)).toEqual([])
    expect(find(/allowRunningInsecureContent\s*:\s*true/)).toEqual([])
    expect(find(/enableRemoteModule/)).toEqual([])
    expect(find(/experimentalFeatures\s*:\s*true/)).toEqual([])
  })

  it('shell.openExternal is only called from security/external.ts', () => {
    expect(find(/\bopenExternal\s*\(/).filter((p) => p !== 'src/main/security/external.ts')).toEqual([])
  })

  it('every window/view with webPreferences sets contextIsolation, sandbox and no node integration', () => {
    const offenders: string[] = []
    for (const f of files.filter((x) => x.path.startsWith('src/main/'))) {
      for (const m of f.text.matchAll(/webPreferences\s*:\s*\{([^}]*)\}/g)) {
        const body = m[1]
        // `...this.shellPrefs()` spreads the hardened set defined once in window-manager.ts
        if (/shellPrefs\(\)/.test(body)) continue
        if (!/contextIsolation\s*:\s*true/.test(body) || !/sandbox\s*:\s*true/.test(body) || !/nodeIntegration\s*:\s*false/.test(body)) {
          offenders.push(f.path)
        }
      }
    }
    expect(offenders).toEqual([])
    const wm = files.find((f) => f.path === 'src/main/windows/window-manager.ts')!.text
    const shellPrefs = /private shellPrefs\(\)[\s\S]*?\n  \}/.exec(wm)![0]
    expect(shellPrefs).toMatch(/contextIsolation:\s*true/)
    expect(shellPrefs).toMatch(/sandbox:\s*true/)
    expect(shellPrefs).toMatch(/nodeIntegration:\s*false/)
  })

  it('does not use eval / new Function / remote code loading in the main process', () => {
    const main = files.filter((f) => f.path.startsWith('src/main/'))
    expect(main.filter((f) => /\beval\s*\(|new Function\s*\(/.test(f.text)).map((f) => f.path)).toEqual([])
    expect(main.filter((f) => /loadURL\(\s*['"`]http:/.test(f.text)).map((f) => f.path)).toEqual([])
  })

  it('local API server binds to loopback only', () => {
    const server = files.find((f) => f.path === 'src/plugins/stream-deck-api/server.ts')!.text
    expect(server).not.toMatch(/0\.0\.0\.0|host:\s*['"]::['"]/)
    expect(server).toMatch(/may only bind to loopback/)
    expect(server).toMatch(/headers\.origin !== undefined/)
  })
})
