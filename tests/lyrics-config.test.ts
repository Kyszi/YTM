import { describe, expect, it } from 'vitest'
import { betterLyricsBridge } from '../src/plugins/lyrics/better-lyrics/inject'
import { BETTER_LYRICS_CSS } from '../src/plugins/lyrics/better-lyrics/css'
import { buildPageConfig } from '../src/plugins/lyrics/page-config'
import { parseLyricsPageMessage } from '../src/plugins/lyrics/page-messages'
import { lyricsPlugin } from '../src/plugins/lyrics'

describe('Better Lyrics page config', () => {
  it('maps stored settings to clamped page options', () => {
    expect(buildPageConfig({ betterMode: true, wordAnimation: false, lyricsFont: 120, blur: 3, scrollSpeed: 9, globalOffset: 0.35, theaterViz: false })).toEqual({
      better: true,
      wordAnimation: false,
      fontScale: 1.2,
      blur: 3,
      scrollSpeed: 9,
      globalOffset: 0.35,
      theaterViz: false
    })
  })

  it('has sane defaults for an empty / garbage settings object', () => {
    expect(buildPageConfig({})).toEqual({ better: true, wordAnimation: true, fontScale: 1, blur: 1.5, scrollSpeed: 7, globalOffset: 0, theaterViz: true })
    const bad = buildPageConfig({ lyricsFont: 9999, blur: -4, scrollSpeed: 'x', globalOffset: 50 })
    expect(bad.fontScale).toBe(1.6)
    expect(bad.blur).toBe(0)
    expect(bad.scrollSpeed).toBe(7)
    expect(bad.globalOffset).toBe(2)
  })

  it('declares every option as a plugin setting with a default', () => {
    const keys = ['pageUi', 'betterMode', 'wordAnimation', 'lyricsFont', 'blur', 'scrollSpeed', 'globalOffset', 'theaterViz']
    for (const k of keys) {
      expect(k in lyricsPlugin.defaults, k).toBe(true)
      expect(lyricsPlugin.fields.some((f) => f.key === k), k).toBe(true)
    }
  })
})

describe('theater visualizer message', () => {
  it('is accepted only as a strict boolean', () => {
    expect(parseLyricsPageMessage(JSON.stringify({ type: 'viz', value: true }))).toEqual({ type: 'viz', value: true })
    expect(parseLyricsPageMessage(JSON.stringify({ type: 'viz', value: 'on' }))).toBeNull()
    expect(parseLyricsPageMessage(JSON.stringify({ type: 'viz' }))).toBeNull()
  })
})

describe('theater layout', () => {
  it('styles the cover, vinyl and mesh backdrop, scoped to our own root', () => {
    for (const part of ['.bl-cover-art', '.bl-vinyl', '.bl-mesh', '.theater .bl-cover', 'no-words', '--bl-scale', '--bl-blur']) {
      expect(BETTER_LYRICS_CSS, part).toContain(part)
    }
  })

  it('the bridge builds the cover without innerHTML and honors the global offset', () => {
    const src = betterLyricsBridge.toString()
    expect(src).toContain('bl-cover')
    expect(src).toContain('globalOffset')
    expect(src).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/)
  })
})
