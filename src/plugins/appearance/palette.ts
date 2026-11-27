import type { AmbientColors } from '../../shared/themes'

/**
 * Dominant-color extraction for the "Dynamic Album Ambient" theme. Pure: takes a raw
 * BGRA (Electron `NativeImage.toBitmap`) or RGBA buffer and returns CSS-ready colors.
 */

export type PixelOrder = 'bgra' | 'rgba'

interface Rgb {
  r: number
  g: number
  b: number
}

function rgbToHsl({ r, g, b }: Rgb): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4
  h /= 6
  return [h, s, l]
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) {
    const v = Math.round(l * 255)
    return { r: v, g: v, b: v }
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue = (t: number): number => {
    let x = t
    if (x < 0) x += 1
    if (x > 1) x -= 1
    if (x < 1 / 6) return p + (q - p) * 6 * x
    if (x < 1 / 2) return q
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
    return p
  }
  return { r: Math.round(hue(h + 1 / 3) * 255), g: Math.round(hue(h) * 255), b: Math.round(hue(h - 1 / 3) * 255) }
}

const dist = (a: Rgb, b: Rgb): number => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b)
const hex = ({ r, g, b }: Rgb): string => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')

/** Up to `count` visually distinct, populous, reasonably saturated colors (most important first). */
export function dominantColors(data: Uint8Array, width: number, height: number, order: PixelOrder = 'bgra', count = 3): Rgb[] {
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>()
  const total = Math.min(width * height, Math.floor(data.length / 4))
  for (let i = 0; i < total; i++) {
    const o = i * 4
    const r = order === 'bgra' ? data[o + 2] : data[o]
    const g = data[o + 1]
    const b = order === 'bgra' ? data[o] : data[o + 2]
    if (data[o + 3] < 128) continue
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    if (max < 28 || min > 240) continue // near-black / near-white carry no mood
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
    const e = buckets.get(key)
    if (e) {
      e.r += r
      e.g += g
      e.b += b
      e.n++
    } else buckets.set(key, { r, g, b, n: 1 })
  }

  const scored = [...buckets.values()]
    .map((e) => {
      const c = { r: Math.round(e.r / e.n), g: Math.round(e.g / e.n), b: Math.round(e.b / e.n) }
      const [, s, l] = rgbToHsl(c)
      const lightnessWeight = 1 - Math.abs(l - 0.5) * 0.9
      return { c, score: e.n * Math.pow(0.2 + s, 1.5) * lightnessWeight }
    })
    .sort((a, b) => b.score - a.score)

  const picked: Rgb[] = []
  for (const { c } of scored) {
    if (picked.every((p) => dist(p, c) > 70)) picked.push(c)
    if (picked.length === count) break
  }
  return picked
}

/** Rotates hue / shifts lightness to invent a companion color when the art is nearly monochrome. */
function companion(base: Rgb, hueShift: number, lightness: number): Rgb {
  const [h, s] = rgbToHsl(base)
  return hslToRgb((h + hueShift + 1) % 1, Math.max(0.35, s), lightness)
}

const css = (c: Rgb, a: number): string => `rgba(${c.r},${c.g},${c.b},${a})`

/** Background glows are dark and translucent; the accent is lifted to a lively, readable level. */
export function paletteToAmbient(colors: Rgb[]): AmbientColors | null {
  if (colors.length === 0) return null
  const [c1, c2 = companion(c1, 0.08, 0.4), c3 = companion(c2, -0.12, 0.35)] = colors as [Rgb, Rgb?, Rgb?]
  const tone = (c: Rgb, l: number): Rgb => {
    const [h, s] = rgbToHsl(c)
    return hslToRgb(h, Math.min(0.85, Math.max(0.3, s)), l)
  }
  const [h, s] = rgbToHsl(c1)
  const accent = hslToRgb(h, Math.min(0.95, Math.max(0.55, s)), 0.62)
  return {
    a: css(tone(c1, 0.3), 0.55),
    b: css(tone(c2, 0.28), 0.45),
    c: css(tone(c3, 0.26), 0.38),
    accent: hex(accent)
  }
}

export function ambientFromBitmap(data: Uint8Array, width: number, height: number, order: PixelOrder = 'bgra'): AmbientColors | null {
  return paletteToAmbient(dominantColors(data, width, height, order, 3))
}
