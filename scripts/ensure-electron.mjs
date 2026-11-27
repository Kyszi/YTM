// Makes sure the Electron binary is actually downloaded.
//
// npm 12 (and `npm install --ignore-scripts`) skips dependency install scripts, so
// node_modules/electron can exist without its binary and `npm run dev` then dies with
// "Electron failed to install correctly". This helper detects that and runs Electron's
// own installer. Wired into postinstall, `npm run dev` and `npm run dist:win`.
//
//   node scripts/ensure-electron.mjs          -> fails (exit 1) if it can't fix it
//   node scripts/ensure-electron.mjs --soft   -> only warns (used by postinstall)
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const soft = process.argv.includes('--soft')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronDir = join(root, 'node_modules', 'electron')

function hasBinary() {
  try {
    const rel = readFileSync(join(electronDir, 'path.txt'), 'utf8').trim()
    return rel.length > 0 && existsSync(join(electronDir, 'dist', rel))
  } catch {
    return false
  }
}

function fail(message) {
  console.error(`[ensure-electron] ${message}`)
  process.exit(soft ? 0 : 1)
}

if (!existsSync(join(electronDir, 'install.js'))) {
  fail('The "electron" package is not installed. Run "npm install" first.')
}

if (hasBinary()) {
  if (!soft) console.log('[ensure-electron] Electron binary found.')
  process.exit(0)
}

console.log('[ensure-electron] Electron binary is missing (npm blocked its install script). Downloading it now...')
const result = spawnSync(process.execPath, [join(electronDir, 'install.js')], { stdio: 'inherit', cwd: root })
if (result.status !== 0 || !hasBinary()) {
  fail('Download failed. Check your internet connection / proxy, then run: node node_modules/electron/install.js')
}
console.log('[ensure-electron] Electron is ready.')
