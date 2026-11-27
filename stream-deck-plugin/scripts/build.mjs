// Bundles the plugin into <uuid>.sdPlugin/bin/plugin.js (ESM, Node 24 runtime of the Stream Deck app).
import { build } from 'esbuild'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'com.ytmdesktop.streamdeck.sdPlugin', 'bin')
mkdirSync(outDir, { recursive: true })

await build({
  entryPoints: [join(root, 'src', 'plugin.ts')],
  outfile: join(outDir, 'plugin.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  conditions: ['node'],
  sourcemap: false,
  minify: true,
  legalComments: 'none',
  // CommonJS dependencies (ws) call require() for Node built-ins.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info'
})

writeFileSync(join(outDir, 'package.json'), '{ "type": "module" }\n')
console.log('Built', join(outDir, 'plugin.js'))
