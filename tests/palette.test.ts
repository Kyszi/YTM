import { describe, expect, it } from 'vitest'
import { CommandRegistry } from '../src/main/commands'
import { fuzzyScore, rank } from '../src/shared/fuzzy'

const cmd = (id: string, title: string, group = 'App', keywords = '') => ({ id, title, group, keywords, run: () => undefined })

describe('fuzzyScore / rank', () => {
  it('matches subsequences, rejects non-matches, ignores case', () => {
    expect(fuzzyScore('thm', 'Theme: Midnight')).toBeGreaterThan(0)
    expect(fuzzyScore('xyz', 'Theme: Midnight')).toBe(-1)
    expect(fuzzyScore('THEME', 'theme: midnight')).toBeGreaterThan(0)
    expect(fuzzyScore('', 'anything')).toBe(0)
  })

  it('prefers whole-word / earlier / shorter matches', () => {
    expect(fuzzyScore('next', 'Next track')).toBeGreaterThan(fuzzyScore('next', 'Sleep timer: end of track (next)'))
    expect(fuzzyScore('sleep', 'Sleep timer: 15 minutes')).toBeGreaterThan(fuzzyScore('sleep', 'Disable Sleep Timer'))
  })

  it('ranks the palette: title beats keywords, empty query keeps order', () => {
    const items = [
      cmd('a', 'Lyrics: full window', 'Lyrics'),
      cmd('b', 'Play / Pause', 'Playback', 'resume stop'),
      cmd('c', 'Open settings', 'App', 'preferences'),
      cmd('d', 'Theme: Synthwave Dusk', 'Theme', 'appearance color')
    ]
    expect(rank('', items).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(rank('synth', items)[0].id).toBe('d')
    expect(rank('prefz', items).map((i) => i.id)).toEqual([]) // not a subsequence of anything
    expect(rank('pref', items)[0].id).toBe('c') // matches via keywords
    expect(rank('lyr', items)[0].id).toBe('a')
    expect(rank('zzzz', items)).toEqual([])
  })

  it('respects the limit', () => {
    const many = Array.from({ length: 200 }, (_, i) => cmd(`c${i}`, `Command ${i}`))
    expect(rank('command', many, 25)).toHaveLength(25)
  })
})

describe('CommandRegistry', () => {
  it('registers, lists, runs and unregisters exactly its own commands', async () => {
    const reg = new CommandRegistry()
    const calls: string[] = []
    const off = reg.register([
      { id: 'x:one', title: 'One', group: 'X', run: () => void calls.push('one') },
      { id: 'x:two', title: 'Two', group: 'X', keywords: 'second', run: async () => void calls.push('two') }
    ])
    expect(reg.list().map((c) => c.id)).toEqual(['x:one', 'x:two'])
    expect(reg.list()[1].keywords).toBe('second')
    expect(await reg.run('x:one')).toBe(true)
    expect(await reg.run('x:two')).toBe(true)
    expect(calls).toEqual(['one', 'two'])
    off()
    expect(reg.list()).toEqual([])
    expect(await reg.run('x:one')).toBe(false)
  })

  it('ignores invalid ids / blank titles and unknown commands', async () => {
    const reg = new CommandRegistry()
    reg.register([
      { id: 'Bad Id', title: 'x', group: 'g', run: () => undefined },
      { id: '../evil', title: 'x', group: 'g', run: () => undefined },
      { id: 'ok:id', title: '   ', group: 'g', run: () => undefined },
      { id: 'fine', title: 'Fine', group: 'g', run: () => undefined }
    ])
    expect(reg.list().map((c) => c.id)).toEqual(['fine'])
    expect(await reg.run('nope')).toBe(false)
    expect(await reg.run(5 as unknown as string)).toBe(false)
  })

  it('a failing command never throws into the caller, and a re-register does not unregister the newer one', async () => {
    const reg = new CommandRegistry()
    const first = reg.register([{ id: 'a', title: 'A', group: 'g', run: () => void 0 }])
    reg.register([{ id: 'a', title: 'A2', group: 'g', run: () => void 0 }])
    first() // old owner stops; must not remove the replacement
    expect(reg.list().map((c) => c.title)).toEqual(['A2'])
    reg.register([{ id: 'boom', title: 'Boom', group: 'g', run: () => { throw new Error('x') } }])
    expect(await reg.run('boom')).toBe(false)
  })
})
