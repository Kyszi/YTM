import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..')

describe('sandboxed preload bundles', () => {
  it('every preload entry is built in isolation (a shared module must be inlined, never split into a chunk)', () => {
    const config = readFileSync(join(root, 'electron.vite.config.ts'), 'utf8')
    expect(config).toMatch(/isolatedEntries:\s*true/)
    for (const entry of ['shell', 'ytm-relay', 'signin']) expect(config).toContain(`src/preload/${entry}.ts`)
  })

  // Only meaningful after `npm run build`; skipped on a clean checkout.
  const outDir = join(root, 'out/preload')
  it.skipIf(!existsSync(outDir))('built preloads only require("electron")', () => {
    const files = readdirSync(outDir, { withFileTypes: true })
    expect(files.filter((f) => f.isDirectory()).map((f) => f.name)).toEqual([])
    for (const f of files.filter((f) => f.name.endsWith('.js'))) {
      const requires = [...readFileSync(join(outDir, f.name), 'utf8').matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1])
      expect(requires, f.name).toEqual(['electron'])
    }
  })
})
