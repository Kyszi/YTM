import { describe, expect, it } from 'vitest'
import type { PlayerState } from '../stream-deck-plugin/src/client'
import { dialFeedback, escapeXml, iconKey, overflows, playPauseKey, playlistKey, repeatKey, textWidth, wrapLines } from '../stream-deck-plugin/src/render'

const state = (patch: Partial<PlayerState> = {}): PlayerState => ({
  activeProvider: 'youtube-music',
  hasTrack: true,
  isAd: false,
  videoId: 'abc',
  title: 'Ascension',
  artist: 'Mac Miller',
  album: 'Faces',
  artworkUrl: '',
  duration: 200,
  currentTime: 10,
  isPlaying: true,
  volume: 40,
  isMuted: false,
  likeState: 'INDIFFERENT',
  shuffle: false,
  repeat: 'NONE',
  updatedAt: 0,
  ...patch
})

/** The key pictures are data URLs of SVG; decode one to look at its markup. */
const svgOf = (dataUrl: string): string => decodeURIComponent(dataUrl.replace(/^data:image\/svg\+xml;charset=utf8,/, ''))

const HOSTILE = '</text><script>alert(1)</script><image href="https://evil.example/x.png"/><text>&amp; "quoted" \'single\'\u0000\u0007'

describe('key pictures never let track text become markup', () => {
  it('escapeXml neutralises markup characters and drops control characters', () => {
    const out = escapeXml(HOSTILE)
    expect(out).not.toMatch(/[<>"']/)
    expect(out).not.toMatch(/[\u0000-\u0008]/)
    expect(out).toContain('&lt;script&gt;')
    expect(out).toContain('&amp;amp;')
  })

  it.each([
    ['wrap', 'wrap'],
    ['scroll', 'scroll']
  ] as const)('play/pause key (%s) with a hostile title and artist contains no injected element', (_name, mode) => {
    const svg = svgOf(playPauseKey(state({ title: HOSTILE, artist: HOSTILE }), null, true, { text: mode, tick: 3 }))
    expect(svg).not.toContain('<script')
    expect(svg).not.toMatch(/<image[^>]*href="https:/) // the hostile <image> is text, not an element
    // every element in the document is one we wrote ourselves
    const tags = [...svg.matchAll(/<([a-zA-Z]+)[\s>/]/g)].map((m) => m[1])
    expect(new Set(tags)).toEqual(new Set(['svg', 'rect', 'g', 'path', 'circle', 'text', 'defs', 'linearGradient', 'stop', 'clipPath']))
  })

  it('icon, repeat, playlist and dial values are escaped as well', () => {
    expect(svgOf(iconKey({ icon: 'like', active: true, label: HOSTILE }))).not.toContain('<script')
    expect(svgOf(playlistKey(HOSTILE, true))).not.toContain('<script')
    const dial = dialFeedback(state({ title: HOSTILE, artist: HOSTILE }), null, true, 'volume', 40)
    expect(String(dial['title']).length).toBeLessThanOrEqual(22)
    expect(String(dial['title'])).not.toMatch(/[\u0000-\u001f]/)
    expect(svgOf(repeatKey('ONE'))).toContain('>1<')
  })
})

describe('key text layout', () => {
  it('wraps to at most the allowed lines and ends a cut title with an ellipsis', () => {
    const lines = wrapLines('A Very Long Song Title That Keeps Going And Going Forever And Ever', 16, 130, 2)
    expect(lines).toHaveLength(2)
    expect(lines[1].endsWith('…')).toBe(true)
    for (const l of lines) expect(textWidth(l, 16)).toBeLessThanOrEqual(130)
  })

  it('keeps a short title on one line, untouched', () => {
    expect(wrapLines('Ascension', 16, 130, 2)).toEqual(['Ascension'])
  })

  it('hard-cuts one word that is wider than the key', () => {
    const [line] = wrapLines('Supercalifragilisticexpialidocious_Supercalifragilistic', 16, 130, 1)
    expect(textWidth(line, 16)).toBeLessThanOrEqual(130)
    expect(line.endsWith('…')).toBe(true)
  })

  it('never returns an empty list', () => {
    expect(wrapLines('', 16, 130, 2)).toEqual([''])
  })

  it('only scrolls text that does not fit', () => {
    expect(overflows('Short', 17)).toBe(false)
    expect(overflows('A much longer title than a key can show at once', 17)).toBe(true)
  })
})

describe('key state', () => {
  it('shows a pause badge while paused and none of the offline text while connected', () => {
    const paused = svgOf(playPauseKey(state({ isPlaying: false }), null, true))
    const playing = svgOf(playPauseKey(state({ isPlaying: true }), null, true))
    expect(paused).toContain('#ff3d5a') // the highlighted pause badge
    expect(paused).not.toContain('App offline')
    expect(playing).not.toBe(paused)
    expect(svgOf(playPauseKey(null, null, false))).toContain('App offline')
  })

  it('like / dislike / shuffle keys reflect the state they are given', () => {
    expect(svgOf(iconKey({ icon: 'like', active: true }))).toContain('#ff3d5a')
    expect(svgOf(iconKey({ icon: 'like', active: false }))).toContain('#6c6c80')
    expect(svgOf(iconKey({ icon: 'like', flip: true, active: true }))).toContain('rotate(180 12 12)')
    expect(svgOf(repeatKey('NONE'))).toContain('Repeat<')
    expect(svgOf(repeatKey('ALL'))).toContain('Repeat all')
  })

  it('the touch strip shows volume, or the track position while scrubbing', () => {
    expect(dialFeedback(state(), null, true, 'volume', 40)).toMatchObject({ caption: '40%', bar: { value: 40 } })
    expect(dialFeedback(state({ isMuted: true }), null, true, 'volume', 40)).toMatchObject({ caption: 'Muted', bar: { value: 0 } })
    expect(dialFeedback(state({ currentTime: 100, duration: 200 }), null, true, 'seek', 40)).toMatchObject({ caption: '1:40 / 3:20', bar: { value: 50 } })
    expect(dialFeedback(null, null, false, 'volume', 0)).toMatchObject({ subtitle: 'Offline' })
  })
})
