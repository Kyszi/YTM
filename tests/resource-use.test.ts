import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Resource-use contract for the app's own windows. The title bar runs for the whole session, so nothing in it may keep
 * the compositor drawing a frame on every display refresh while music plays.
 */

const root = join(__dirname, '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')

describe('no smooth perpetual animation in the always-on title bar', () => {
  it('the playing dot pulses in a few steps, not with a smooth animate-pulse', () => {
    const titlebar = read('src/renderer/components/Titlebar.tsx')
    expect(titlebar).toContain('pulse-steps')
    expect(titlebar).not.toContain('animate-pulse')
    expect(read('src/renderer/index.css')).toMatch(/\.pulse-steps\s*\{\s*animation:[^;]*steps\(/)
  })

  it('the mini player progress fill only animates on jumps', () => {
    expect(read('src/renderer/components/MiniPlayer.tsx')).toMatch(/glide \? 'transition-\[width\]/)
  })
})
