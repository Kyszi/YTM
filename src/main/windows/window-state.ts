import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface WindowState extends Rect {
  isMaximized: boolean
}

export interface DisplayArea {
  workArea: Rect
}

const MIN_VISIBLE_W = 120
const MIN_VISIBLE_H = 60

function intersection(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null
}

/**
 * Multi-monitor safety: if the saved bounds are no longer meaningfully visible on any
 * connected display (monitor unplugged, resolution changed) fall back to centered
 * defaults on the primary display; otherwise keep them, shrunk to fit the target display.
 */
export function resolveWindowBounds(
  saved: Rect | undefined,
  defaults: { width: number; height: number },
  displays: DisplayArea[],
  primary: DisplayArea
): Rect {
  const centered = (): Rect => {
    const wa = primary.workArea
    const width = Math.min(defaults.width, wa.width)
    const height = Math.min(defaults.height, wa.height)
    return {
      width,
      height,
      x: Math.round(wa.x + (wa.width - width) / 2),
      y: Math.round(wa.y + (wa.height - height) / 2)
    }
  }
  if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return centered()

  let best: { area: DisplayArea; overlap: Rect } | null = null
  for (const d of displays) {
    const overlap = intersection(saved, d.workArea)
    if (!overlap) continue
    if (!best || overlap.width * overlap.height > best.overlap.width * best.overlap.height) {
      best = { area: d, overlap }
    }
  }
  if (!best || best.overlap.width < MIN_VISIBLE_W || best.overlap.height < MIN_VISIBLE_H) return centered()

  const wa = best.area.workArea
  const width = Math.min(Math.max(saved.width, 300), wa.width)
  const height = Math.min(Math.max(saved.height, 200), wa.height)
  const x = Math.min(Math.max(saved.x, wa.x), wa.x + wa.width - Math.min(width, MIN_VISIBLE_W))
  const y = Math.min(Math.max(saved.y, wa.y), wa.y + wa.height - Math.min(height, MIN_VISIBLE_H))
  return { x, y, width, height }
}

/** Persists named window states (main, mini) in one JSON file. */
export class WindowStateFile {
  private cache: Record<string, WindowState> = {}
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly filePath: string) {
    try {
      this.cache = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, WindowState>
    } catch {
      this.cache = {}
    }
  }

  get(name: string): WindowState | undefined {
    return this.cache[name]
  }

  set(name: string, state: WindowState): void {
    this.cache[name] = state
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), 400)
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const tmp = `${this.filePath}.tmp`
      writeFileSync(tmp, JSON.stringify(this.cache, null, 2), 'utf8')
      renameSync(tmp, this.filePath)
    } catch (err) {
      console.error('[window-state] failed to save', err)
    }
  }
}
