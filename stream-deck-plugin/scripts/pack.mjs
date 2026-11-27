// Validates and packages the plugin into dist/com.ytmdesktop.streamdeck.streamDeckPlugin
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const plugin = join(root, 'com.ytmdesktop.streamdeck.sdPlugin')
const dist = join(root, 'dist')

if (!existsSync(join(plugin, 'bin', 'plugin.js'))) {
  console.error('bin/plugin.js is missing. Run "npm run build -w stream-deck-plugin" first.')
  process.exit(1)
}

const require = createRequire(import.meta.url)
const cliPkg = require.resolve('@elgato/cli/package.json')
const cli = join(dirname(cliPkg), 'bin', 'streamdeck.mjs')

mkdirSync(dist, { recursive: true })
execFileSync(process.execPath, [cli, 'pack', plugin, '--output', dist, '--force', '--no-update-check'], {
  stdio: 'inherit',
  cwd: root
})
console.log('Packaged into', dist)
