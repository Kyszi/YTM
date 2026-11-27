import type { PlayerState, RepeatMode } from './client'

const SIZE = 144
const ACCENT = '#ff3d5a'
const artCache = new Map<string, string>()

/** Wraps inner markup into a complete 144x144 key picture (data URL). */
export function svgDocument(inner: string): string {
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${inner}</svg>`)
}

function svgUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`
}

/**
 * Track titles and artists come from a web page. They are rendered inside SVG, so EVERY piece of text goes through
 * this: markup characters become entities and control characters are dropped. (tests/streamdeck-render.test.ts)
 */
export function escapeXml(text: string): string {
  return String(text)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Ask Google's image CDN for a thumbnail that fits a key instead of the full cover. */
function shrinkArtwork(url: string): string {
  return url.replace(/=(?:w\d+-h\d+|s\d+)[^?]*$/, `=w${SIZE * 2}-h${SIZE * 2}-l90-rj`)
}

/** Only https images from Google's CDNs are ever fetched (the URL comes from the page via the app). */
function isArtworkUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && /(^|\.)(googleusercontent\.com|ggpht\.com|ytimg\.com|gstatic\.com)$/.test(u.hostname)
  } catch {
    return false
  }
}

/** Downloads artwork once and returns it as a data URL (keys can't load remote images). */
export async function artworkDataUrl(url: string): Promise<string | null> {
  if (!url || !isArtworkUrl(url)) return null
  const cached = artCache.get(url)
  if (cached) return cached
  try {
    const res = await fetch(shrinkArtwork(url), { signal: AbortSignal.timeout(4000) })
    if (!res.ok) return null
    const type = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0]
    if (!/^image\/(jpeg|png|webp)$/.test(type)) return null
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length > 2_000_000) return null
    const data = `data:${type};base64,${bytes.toString('base64')}`
    if (artCache.size > 20) artCache.delete(artCache.keys().next().value as string)
    artCache.set(url, data)
    return data
  } catch {
    return null
  }
}

// ------------------------------------------------------------------ text layout
/** Rough width of one character at font size 1 (proportional fonts: wide letters count more, narrow ones less). */
export function textWidth(text: string, fontSize: number): number {
  let w = 0
  for (const ch of text) {
    if ('ilI.,:;|!\'` '.includes(ch)) w += 0.3
    else if ('mwMW@%'.includes(ch)) w += 0.85
    else if (/[A-Z0-9]/.test(ch)) w += 0.66
    else if (ch.charCodeAt(0) > 0x2e80) w += 1 // CJK
    else w += 0.54
  }
  return w * fontSize
}

/** Greedy word wrap into at most `maxLines` lines of `maxWidth` px; the last line ends in an ellipsis when text was cut. */
export function wrapLines(text: string, fontSize: number, maxWidth: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const fits = (s: string): boolean => textWidth(s, fontSize) <= maxWidth
  const ellipsize = (s: string): string => {
    let out = s
    while (out.length > 1 && !fits(out + '…')) out = out.slice(0, -1)
    return out.trimEnd() + '…'
  }
  const lines: string[] = []
  let i = 0
  let cut = false
  while (i < words.length && lines.length < maxLines) {
    let line = ''
    while (i < words.length) {
      const candidate = line ? `${line} ${words[i]}` : words[i]
      if (!fits(candidate)) break
      line = candidate
      i++
    }
    if (!line) {
      // one word wider than the key: hard-cut it
      line = words[i]
      while (line.length > 1 && !fits(line)) line = line.slice(0, -1)
      cut = true
      i++
    }
    lines.push(line)
  }
  if ((i < words.length || cut) && lines.length) lines[lines.length - 1] = ellipsize(lines[lines.length - 1])
  return lines.length ? lines : ['']
}

/** True when the one-line text is wider than the key, i.e. the "scroll" mode has something to scroll. */
export function overflows(text: string, fontSize: number, maxWidth = SIZE - 12): boolean {
  return textWidth(text, fontSize) > maxWidth
}

export type TextMode = 'wrap' | 'scroll' | 'off'

/** A text block over the lower part of the key: dark gradient first, so it stays readable on any cover. */
function captionSvg(title: string, artist: string, mode: TextMode, tick: number): string {
  if (mode === 'off' || (!title && !artist)) return ''
  const bg = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.88"/></linearGradient>
    <clipPath id="c"><rect x="6" y="${SIZE - 62}" width="${SIZE - 12}" height="60"/></clipPath></defs>
    <rect x="0" y="${SIZE - 76}" width="${SIZE}" height="76" fill="url(#g)"/>`
  const font = 'font-family="Segoe UI, Arial, sans-serif"'
  if (mode === 'scroll') {
    const line = (text: string, y: number, size: number, weight: number, fill: string, offsetTick: number): string => {
      const t = escapeXml(text)
      if (!overflows(text, size)) return `<text x="${SIZE / 2}" y="${y}" ${font} font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="middle">${t}</text>`
      const gap = 40
      const cycle = textWidth(text, size) + gap
      const x = 6 - ((offsetTick * 12) % cycle)
      return `<text x="${x.toFixed(1)}" y="${y}" ${font} font-size="${size}" font-weight="${weight}" fill="${fill}">${t}</text><text x="${(x + cycle).toFixed(1)}" y="${y}" ${font} font-size="${size}" font-weight="${weight}" fill="${fill}">${t}</text>`
    }
    return `${bg}<g clip-path="url(#c)">${line(title, SIZE - 36, 17, 700, '#fff', tick)}${line(artist, SIZE - 14, 14, 400, '#d6d6e2', tick)}</g>`
  }
  const titleLines = wrapLines(title, 16, SIZE - 14, artist ? 2 : 3)
  const artistLines = artist ? wrapLines(artist, 13, SIZE - 14, 1) : []
  const artistY = SIZE - 9
  const titleBottom = artistLines.length ? artistY - 17 : SIZE - 12
  const titleTop = titleBottom - (titleLines.length - 1) * 18
  const titleSvg = titleLines
    .map((l, i) => `<text x="${SIZE / 2}" y="${titleTop + i * 18}" ${font} font-size="16" font-weight="700" fill="#fff" text-anchor="middle">${escapeXml(l)}</text>`)
    .join('')
  const artistSvg = artistLines.map((l) => `<text x="${SIZE / 2}" y="${artistY}" ${font} font-size="13" fill="#d6d6e2" text-anchor="middle">${escapeXml(l)}</text>`).join('')
  return `${bg}${titleSvg}${artistSvg}`
}

// ------------------------------------------------------------------ play / pause key
const PLAY = 'M52 38v68l56-34z'
const PAUSE = 'M50 38h16v68H50zM78 38h16v68H78z'

export interface PlayPauseOptions {
  text?: TextMode
  /** Advances the marquee in "scroll" mode. */
  tick?: number
}

/**
 * Play/pause key: album art, the title and artist (wrapped or scrolling), and a badge that shows the state.
 * While paused the cover is dimmed and a clear pause badge sits top-right.
 */
export function playPauseKey(state: PlayerState | null, art: string | null, connected: boolean, options: PlayPauseOptions = {}): string {
  const playing = !!state?.isPlaying
  if (!connected) {
    return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
      <rect width="${SIZE}" height="${SIZE}" fill="#101016"/>
      <path d="${PLAY}" fill="#55556a"/>
      <text x="72" y="130" font-family="Segoe UI, Arial" font-size="15" fill="#8d8ca1" text-anchor="middle">App offline</text></svg>`)
  }
  const hasTrack = !!state?.hasTrack && !!state.title && !state.isAd
  const caption = hasTrack ? captionSvg(state!.title, state!.artist, options.text ?? 'wrap', options.tick ?? 0) : ''
  // With text on the key the big centre glyph would cover it, so the state moves into a corner badge.
  const badge = playing
    ? `<g transform="translate(120 24)"><circle r="15" fill="#000" opacity="0.68"/><g transform="translate(-8 -8) scale(0.115)"><path d="${PAUSE}" transform="translate(-36 -30)" fill="#fff"/></g></g>`
    : `<g transform="translate(120 24)"><circle r="17" fill="${ACCENT}"/><g transform="translate(-8.5 -9) scale(0.12)"><path d="${PAUSE}" transform="translate(-36 -30)" fill="#fff"/></g></g>`
  if (art) {
    return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
      <image href="${art}" x="0" y="0" width="${SIZE}" height="${SIZE}" preserveAspectRatio="xMidYMid slice"/>
      <rect width="${SIZE}" height="${SIZE}" fill="#000" opacity="${playing ? 0.12 : 0.5}"/>
      ${caption}${badge}</svg>`)
  }
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
    <rect width="${SIZE}" height="${SIZE}" fill="#101016"/>
    ${hasTrack && caption ? '' : `<circle cx="72" cy="72" r="46" fill="${ACCENT}"/><path d="${playing ? PAUSE : PLAY}" fill="#fff"/>`}
    ${caption}${hasTrack && caption ? badge : ''}</svg>`)
}

// ------------------------------------------------------------------ state icons (like, dislike, shuffle, repeat ...)
const ICONS = {
  like: 'M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z',
  shuffle: 'M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
  repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
  tune: 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z',
  moon: 'M12.3 3a9 9 0 1 0 8.7 11.4A7 7 0 0 1 12.3 3z',
  mini: 'M19 7H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2zm0 10H5V9h14v8zm-6-3h5v-3h-5v3z',
  playlist: 'M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z'
} as const

export type IconName = keyof typeof ICONS

export interface IconKey {
  icon: IconName
  active: boolean
  label?: string
  /** Rotate the glyph 180 degrees (thumbs-down is the like glyph upside down). */
  flip?: boolean
  /** Small text in the glyph's centre (the "1" of repeat-one). */
  badgeText?: string
  /** Colour when active (defaults to the app accent). */
  color?: string
}

/** Inner SVG markup of an icon key (shared so other keys can compose it). `dy` shifts the glyph up for keys with extra text. */
export function iconMarkup(key: IconKey, dy = 0): string {
  const color = key.active ? (key.color ?? ACCENT) : '#6c6c80'
  const rotate = key.flip ? 'rotate(180 12 12)' : ''
  const label = key.label
    ? `<text x="72" y="134" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="600" fill="${key.active ? '#fff' : '#8d8ca1'}" text-anchor="middle">${escapeXml(key.label)}</text>`
    : ''
  const badgeText = key.badgeText
    ? `<text x="72" y="${82 + dy}" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="800" fill="#fff" text-anchor="middle">${escapeXml(key.badgeText)}</text>`
    : ''
  return `<rect width="${SIZE}" height="${SIZE}" fill="#101016"/>
    ${key.active ? `<circle cx="72" cy="${62 + dy}" r="46" fill="${color}" opacity="0.14"/>` : ''}
    <g transform="translate(36 ${26 + dy}) scale(3)"><path d="${ICONS[key.icon]}" transform="${rotate}" fill="${color}"/></g>${badgeText}${label}`
}

/** A large glyph on a dark key, lit in the accent colour when its feature is on. */
export function iconKey(key: IconKey): string {
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${iconMarkup(key)}</svg>`)
}

export function repeatKey(mode: RepeatMode): string {
  return iconKey({ icon: 'repeat', active: mode !== 'NONE', label: mode === 'NONE' ? 'Repeat' : mode === 'ALL' ? 'Repeat all' : 'Repeat one', badgeText: mode === 'ONE' ? '1' : undefined })
}

/** Playlist key: the list glyph with the playlist name wrapped underneath. */
export function playlistKey(title: string, configured: boolean): string {
  const lines = title ? wrapLines(title, 15, 130, 2) : [configured ? 'Playlist' : 'Pick a playlist']
  const text = lines
    .map((l, i) => `<text x="72" y="${lines.length === 1 ? 128 : 112 + i * 19}" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="600" fill="#fff" text-anchor="middle">${escapeXml(l)}</text>`)
    .join('')
  return svgDocument(`${iconMarkup({ icon: 'playlist', active: true }, -14)}<rect y="94" width="144" height="50" fill="#101016"/>${text}`)
}

// ------------------------------------------------------------------ Stream Deck+ touch strip
/** Feedback values for `layouts/volume-dial.json` (art, title, artist, volume bar, caption). */
export function dialFeedback(state: PlayerState | null, art: string | null, connected: boolean, mode: 'volume' | 'seek', volume: number): Record<string, string | { value: number }> {
  if (!connected || !state) return { art: '', title: 'YTM Desktop', subtitle: 'Offline', caption: '', bar: { value: 0 } }
  const hasTrack = state.hasTrack && !!state.title && !state.isAd
  const fmt = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  return {
    art: art ?? '',
    title: hasTrack ? clip(state.title, 22) : 'Nothing playing',
    subtitle: hasTrack ? clip(state.artist, 24) : '',
    caption: mode === 'seek' ? `${fmt(state.currentTime)} / ${fmt(state.duration)}` : state.isMuted ? 'Muted' : `${volume}%`,
    bar: { value: mode === 'seek' ? (state.duration > 0 ? Math.round((state.currentTime / state.duration) * 100) : 0) : state.isMuted ? 0 : volume }
  }
}

function clip(text: string, max: number): string {
  const t = String(text).replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}
