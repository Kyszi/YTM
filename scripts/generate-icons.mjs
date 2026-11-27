// Generates every raster icon used by the app and the Stream Deck plugin (no external deps).
// Run: npm run icons
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SD = join(root, 'stream-deck-plugin', 'com.ytmdesktop.streamdeck.sdPlugin', 'imgs')

// ---------------------------------------------------------------- PNG / ICO
const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function encodePng(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}
function encodeIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)
  let offset = 6 + entries.length * 16
  const dir = []
  for (const { size, png } of entries) {
    const e = Buffer.alloc(16)
    e[0] = size >= 256 ? 0 : size
    e[1] = size >= 256 ? 0 : size
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(png.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += png.length
    dir.push(e)
  }
  return Buffer.concat([header, ...dir, ...entries.map((e) => e.png)])
}
const write = (path, data) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

// ------------------------------------------------------------ vector shapes
// Shapes are predicates over normalized coordinates (0..1). Coverage is supersampled.
const tri = (a, b, c) => (x, y) => {
  const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1])
  const d1 = s([x, y], a, b)
  const d2 = s([x, y], b, c)
  const d3 = s([x, y], c, a)
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
}
const rect = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1
const poly = (pts) => (x, y) => {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]
    const [xj, yj] = pts[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r
const roundRect = (r) => (x, y) => {
  const dx = Math.max(Math.abs(x - 0.5) - (0.5 - r), 0)
  const dy = Math.max(Math.abs(y - 0.5) - (0.5 - r), 0)
  return dx * dx + dy * dy <= r * r
}
const arcBand = (cx, cy, r0, r1, a0, a1) => (x, y) => {
  const d = Math.hypot(x - cx, y - cy)
  if (d < r0 || d > r1) return false
  const a = Math.atan2(y - cy, x - cx)
  return a >= a0 && a <= a1
}
const union =
  (...fns) =>
  (x, y) =>
    fns.some((f) => f(x, y))
const minus = (a, b) => (x, y) => a(x, y) && !b(x, y)
const heart = (scale = 1, cx = 0.5, cy = 0.52) => (x, y) => {
  const px = ((x - cx) / (0.36 * scale)) * 1.0
  const py = (-(y - cy) / (0.36 * scale)) * 1.0 + 0.1
  return (px * px + py * py - 1) ** 3 - px * px * py ** 3 <= 0
}
const speaker = (dx = 0) =>
  poly([
    [0.16 + dx, 0.4],
    [0.3 + dx, 0.4],
    [0.46 + dx, 0.25],
    [0.46 + dx, 0.75],
    [0.3 + dx, 0.6],
    [0.16 + dx, 0.6]
  ])
const waves = (dx = 0) =>
  union(
    arcBand(0.46 + dx, 0.5, 0.17, 0.22, -0.75, 0.75),
    arcBand(0.46 + dx, 0.5, 0.28, 0.33, -0.75, 0.75)
  )
const plus = (cx, cy, s) => union(rect(cx - s, cy - 0.03, cx + s, cy + 0.03), rect(cx - 0.03, cy - s, cx + 0.03, cy + s))
const minusSign = (cx, cy, s) => rect(cx - s, cy - 0.03, cx + s, cy + 0.03)
const cross = (cx, cy, s) => (x, y) => {
  const u = x - cx
  const v = y - cy
  return Math.abs(u) <= s && Math.abs(v) <= s && (Math.abs(u - v) <= 0.045 || Math.abs(u + v) <= 0.045)
}

const GLYPHS = {
  play: [tri([0.34, 0.24], [0.34, 0.76], [0.78, 0.5])],
  pause: [rect(0.3, 0.24, 0.43, 0.76), rect(0.57, 0.24, 0.7, 0.76)],
  next: [tri([0.22, 0.26], [0.22, 0.74], [0.6, 0.5]), rect(0.64, 0.26, 0.74, 0.74)],
  previous: [tri([0.78, 0.26], [0.78, 0.74], [0.4, 0.5]), rect(0.26, 0.26, 0.36, 0.74)],
  volume: [speaker(0.02), waves(0.02)],
  'volume-up': [speaker(-0.08), arcBand(0.38, 0.5, 0.17, 0.22, -0.75, 0.75), plus(0.8, 0.5, 0.11)],
  'volume-down': [speaker(-0.08), arcBand(0.38, 0.5, 0.17, 0.22, -0.75, 0.75), minusSign(0.8, 0.5, 0.11)],
  muted: [speaker(-0.08), cross(0.76, 0.5, 0.15)],
  'like-off': [minus(heart(1), heart(0.72))],
  'like-on': [heart(1)],
  lyrics: [rect(0.2, 0.28, 0.8, 0.37), rect(0.2, 0.455, 0.62, 0.545), rect(0.2, 0.63, 0.72, 0.72)]
}

// ------------------------------------------------------------------ raster
const SS = 4
function render(size, layers) {
  const px = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (const { shape, color } of layers) {
        let hit = 0
        for (let sy = 0; sy < SS; sy++) {
          for (let sx = 0; sx < SS; sx++) {
            if (shape((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size)) hit++
          }
        }
        const cov = (hit / (SS * SS)) * (color[3] ?? 1)
        if (cov <= 0) continue
        const outA = cov + a * (1 - cov)
        r = (color[0] * cov + r * a * (1 - cov)) / outA
        g = (color[1] * cov + g * a * (1 - cov)) / outA
        b = (color[2] * cov + b * a * (1 - cov)) / outA
        a = outA
      }
      const i = (y * size + x) * 4
      px[i] = Math.round(r)
      px[i + 1] = Math.round(g)
      px[i + 2] = Math.round(b)
      px[i + 3] = Math.round(a * 255)
    }
  }
  return px
}
const png = (size, layers) => encodePng(size, render(size, layers))

const WHITE = [255, 255, 255]
const RED = [255, 61, 90]
const BG = [16, 16, 22]
const glyphLayers = (name, color) => GLYPHS[name].map((shape) => ({ shape, color }))

const appIconLayers = [
  { shape: roundRect(0.22), color: [27, 27, 36] },
  { shape: circle(0.5, 0.5, 0.33), color: RED },
  { shape: tri([0.43, 0.36], [0.43, 0.64], [0.68, 0.5]), color: WHITE }
]

// ------------------------------------------------------------------- output
// App icons
const sizes = [16, 24, 32, 48, 64, 128, 256]
write(join(root, 'build', 'icon.ico'), encodeIco(sizes.map((size) => ({ size, png: png(size, appIconLayers) }))))
write(join(root, 'build', 'icon.png'), png(512, appIconLayers))
write(join(root, 'resources', 'icon.png'), png(256, appIconLayers))
write(join(root, 'resources', 'tray.png'), png(32, appIconLayers))

// Stream Deck plugin: marketplace/plugin icon + category icon
write(join(SD, 'plugin', 'icon.png'), png(256, appIconLayers))
write(join(SD, 'plugin', 'icon@2x.png'), png(512, appIconLayers))
write(join(SD, 'plugin', 'category-icon.png'), png(28, glyphLayers('play', WHITE)))
write(join(SD, 'plugin', 'category-icon@2x.png'), png(56, glyphLayers('play', WHITE)))

// Action list icons (white on transparent, 20px + 40px) and key images (72px + 144px)
const actionIcons = {
  'play-pause': ['play'],
  next: ['next'],
  previous: ['previous'],
  'volume-up': ['volume-up'],
  'volume-down': ['volume-down'],
  'volume-dial': ['volume'],
  mute: ['volume'],
  like: ['like-off'],
  lyrics: ['lyrics']
}
for (const [name, [glyph]] of Object.entries(actionIcons)) {
  write(join(SD, 'actions', `${name}-icon.png`), png(20, glyphLayers(glyph, WHITE)))
  write(join(SD, 'actions', `${name}-icon@2x.png`), png(40, glyphLayers(glyph, WHITE)))
}

const keyImages = {
  play: ['play', WHITE],
  pause: ['pause', WHITE],
  next: ['next', WHITE],
  previous: ['previous', WHITE],
  'volume-up': ['volume-up', WHITE],
  'volume-down': ['volume-down', WHITE],
  'volume-dial': ['volume', WHITE],
  unmuted: ['volume', WHITE],
  muted: ['muted', RED],
  'like-off': ['like-off', WHITE],
  'like-on': ['like-on', RED],
  lyrics: ['lyrics', WHITE]
}
for (const [name, [glyph, color]] of Object.entries(keyImages)) {
  const layers = [{ shape: () => true, color: BG }, ...glyphLayers(glyph, color)]
  write(join(SD, 'actions', `key-${name}.png`), png(72, layers))
  write(join(SD, 'actions', `key-${name}@2x.png`), png(144, layers))
}

console.log('Icons generated.')
