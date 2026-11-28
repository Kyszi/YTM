import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { findActiveIndex, heldTime } from '../../shared/lyrics'
import type { LyricsPayload } from '../../shared/types'
import { usePlayerState, usePlugins } from '../hooks/useYtmd'
import { CloseIcon } from './icons'

const IDLE: LyricsPayload = { status: 'idle', source: '', key: '', title: '', artist: '', lines: [] }
const SIZES = { small: ['text-[17px]', 'text-[26px]'], medium: ['text-[20px]', 'text-[32px]'], large: ['text-[26px]', 'text-[42px]'] } as const
const SIZE_ORDER = ['small', 'medium', 'large'] as const

/** Playback position that advances smoothly between the (~4 Hz) state pushes. */
function useSmoothTime(currentTime: number, isPlaying: boolean, updatedAt: number): () => number {
  const ref = useRef({ currentTime, isPlaying, at: performance.now() })
  useEffect(() => {
    ref.current = { currentTime, isPlaying, at: performance.now() }
  }, [currentTime, isPlaying, updatedAt])
  return () => ref.current.currentTime + (ref.current.isPlaying ? (performance.now() - ref.current.at) / 1000 : 0)
}

/**
 * Frequency bars along the bottom edge, fed by the visualizer plugin (32 bands, ~30 fps over IPC). Mounted only while
 * the plugin is on with "also show in the lyrics view", which is also the only time the page streams frames.
 */
function LyricsViz({ opacity }: { opacity: number }): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = canvas.current
    const g = el?.getContext('2d')
    if (!el || !g) return
    const target = new Float32Array(32)
    const shown = new Float32Array(32)
    let lastFrame = 0
    let raf = 0
    // Demand driven: a frame is drawn only while bars are moving. Paused, or with the visualizer off, nothing is scheduled
    // (a permanent 60 fps canvas loop keeps the GPU and compositor busy for nothing).
    const schedule = (): void => {
      if (!raf) raf = requestAnimationFrame(draw)
    }
    const off = window.ytmd.viz.onFrame((bands) => {
      lastFrame = performance.now()
      for (let i = 0; i < 32; i++) target[i] = (bands[i] ?? 0) / 255
      schedule()
    })
    function draw(): void {
      raf = 0
      if (performance.now() - lastFrame > 400) target.fill(0) // frames stopped (paused): let the bars fall and stop
      const dpr = window.devicePixelRatio || 1
      const w = Math.round(el!.clientWidth * dpr)
      const h = Math.round(el!.clientHeight * dpr)
      if (el!.width !== w || el!.height !== h) {
        el!.width = w
        el!.height = h
      }
      g!.clearRect(0, 0, w, h)
      g!.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim() || '#ff3d5a'
      const gap = 3 * dpr
      const bw = w / 32 - gap
      let moving = false
      for (let i = 0; i < 32; i++) {
        shown[i] = Math.max(target[i], shown[i] * 0.88) // quick attack, soft release
        if (shown[i] < 0.004) shown[i] = 0
        else moving = true
        const bh = Math.max(2 * dpr, shown[i] * h)
        g!.fillRect(i * (bw + gap) + gap / 2, h - bh, bw, bh)
      }
      if (moving) schedule()
    }
    schedule()
    return () => {
      cancelAnimationFrame(raf)
      off()
    }
  }, [])
  return <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-24 w-full" style={{ opacity }} />
}

const setSetting = (patch: Record<string, string | boolean>): void => void window.ytmd.plugins.setSettings('lyrics', patch)

export function LyricsView(): React.JSX.Element {
  const state = usePlayerState()
  const { plugins } = usePlugins()
  const settings = plugins.find((p) => p.id === 'lyrics')?.settings
  const mode = settings?.mode === 'full' ? 'full' : 'panel'
  const cinema = settings?.cinema === true
  const sizeKey = (SIZE_ORDER as readonly string[]).includes(String(settings?.fontSize)) ? (settings!.fontSize as (typeof SIZE_ORDER)[number]) : 'medium'
  const [normal, active] = SIZES[sizeKey]
  const viz = plugins.find((p) => p.id === 'visualizer')
  const showViz = viz?.enabled === true && viz.settings['inLyrics'] === true

  const [lyrics, setLyrics] = useState<LyricsPayload>(IDLE)
  useEffect(() => {
    void window.ytmd.lyrics.getCurrent().then(setLyrics)
    return window.ytmd.lyrics.onUpdate(setLyrics)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' || ((e.key === 'l' || e.key === 'L') && !e.ctrlKey && !e.metaKey && !e.altKey)) window.ytmd.lyrics.close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const smoothTime = useSmoothTime(state?.currentTime ?? 0, state?.isPlaying ?? false, state?.updatedAt ?? 0)
  // After a click on a line the player still reports the old position for a moment: trust the clicked time until it lands.
  const seekHold = useRef<{ target: number; at: number } | null>(null)
  const playingNow = state?.isPlaying ?? false
  const getTime = useCallback((): number => {
    const media = heldTime(seekHold.current, smoothTime(), performance.now(), playingNow)
    if (!media.held) seekHold.current = null
    return media.time
  }, [smoothTime, playingNow])
  const synced = lyrics.status === 'synced'
  const [activeIdx, setActiveIdx] = useState(-1)
  useEffect(() => {
    if (!synced) {
      setActiveIdx(-1)
      return
    }
    let raf = 0
    const tick = (): void => {
      // A small look-ahead so the highlight lands as the singer starts the line.
      const idx = findActiveIndex(lyrics.lines, getTime() + 0.2)
      setActiveIdx((prev) => (prev === idx ? prev : idx))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [synced, lyrics.lines, getTime])

  // auto-scroll, unless the user is browsing the lyrics themselves
  const scroller = useRef<HTMLDivElement>(null)
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([])
  const lastManual = useRef(0)
  useEffect(() => {
    if (activeIdx < 0 || Date.now() - lastManual.current < 4000) return
    lineRefs.current[activeIdx]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [activeIdx])

  // reset scroll for a new song
  useEffect(() => {
    lineRefs.current = []
    lastManual.current = 0
    seekHold.current = null // a jump aimed at the previous song's lines must not steer the new one
    scroller.current?.scrollTo({ top: 0 })
  }, [lyrics.key])

  const art = state?.artworkUrl
  const header = useMemo(
    () => (lyrics.title ? `${lyrics.title}${lyrics.artist ? ' — ' + lyrics.artist : ''}` : 'Lyrics'),
    [lyrics.title, lyrics.artist]
  )

  const message: Record<LyricsPayload['status'], string> = {
    idle: 'Play a song to see its lyrics.',
    loading: 'Looking for lyrics…',
    synced: '',
    plain: '',
    none: 'No lyrics found for this song.',
    offline: "Couldn't reach the lyrics service. Check your connection."
  }

  return (
    <div className={`group relative flex h-full flex-col overflow-hidden bg-bg ${mode === 'panel' ? 'border-l border-line' : ''}`}>
      {/* slowly shifting, blurred album-art backdrop */}
      {art && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <img src={art} alt="" className="lyrics-drift h-full w-full scale-125 object-cover opacity-50 blur-[70px] saturate-150" />
          <div className="absolute inset-0 bg-black/55" />
        </div>
      )}

      {showViz && <LyricsViz opacity={Math.min(1, Math.max(0.1, Number(viz?.settings['opacity'] ?? 55) / 100))} />}

      <header
        className={`relative z-10 flex items-center gap-2 px-4 py-3 transition-opacity duration-300 ${
          cinema ? 'opacity-0 group-hover:opacity-100' : ''
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold">{header}</div>
          <div className="text-[11px] text-muted">
            {lyrics.status === 'synced' ? 'Synced lyrics' : lyrics.status === 'plain' ? 'Plain lyrics · not synced' : ' '}
            {lyrics.source === 'cache' ? ' · cached' : ''}
          </div>
        </div>
        <button
          type="button"
          title="Smaller text"
          className="rounded px-2 py-1 text-[12px] text-muted hover:bg-white/10 hover:text-fg"
          onClick={() => setSetting({ fontSize: SIZE_ORDER[Math.max(0, SIZE_ORDER.indexOf(sizeKey) - 1)] })}
        >
          A−
        </button>
        <button
          type="button"
          title="Larger text"
          className="rounded px-2 py-1 text-[15px] text-muted hover:bg-white/10 hover:text-fg"
          onClick={() => setSetting({ fontSize: SIZE_ORDER[Math.min(2, SIZE_ORDER.indexOf(sizeKey) + 1)] })}
        >
          A+
        </button>
        <button
          type="button"
          title={mode === 'full' ? 'Side panel' : 'Full window'}
          className="rounded px-2 py-1 text-[12px] text-muted hover:bg-white/10 hover:text-fg"
          onClick={() => setSetting({ mode: mode === 'full' ? 'panel' : 'full', cinema: false })}
        >
          {mode === 'full' ? 'Panel' : 'Full'}
        </button>
        <button
          type="button"
          title="Ambient / cinema mode"
          aria-pressed={cinema}
          className={`rounded px-2 py-1 text-[12px] hover:bg-white/10 ${cinema ? 'text-accent' : 'text-muted hover:text-fg'}`}
          onClick={() => setSetting({ cinema: !cinema })}
        >
          Cinema
        </button>
        <button
          type="button"
          title="Close (L)"
          aria-label="Close lyrics"
          className="grid h-7 w-7 place-items-center rounded text-muted hover:bg-white/10 hover:text-fg"
          onClick={() => window.ytmd.lyrics.close()}
        >
          <CloseIcon />
        </button>
      </header>

      <div
        ref={scroller}
        className={`relative z-10 min-h-0 flex-1 overflow-y-auto px-6 pb-[40vh] pt-[18vh] ${mode === 'full' ? '[&>*]:mx-auto [&>*]:max-w-[900px]' : ''}`}
        onWheel={() => (lastManual.current = Date.now())}
        onTouchMove={() => (lastManual.current = Date.now())}
      >
        {message[lyrics.status] && <p className="text-center text-muted">{message[lyrics.status]}</p>}

        {(lyrics.status === 'synced' || lyrics.status === 'plain') &&
          lyrics.lines.map((line, i) => {
            const isActive = synced && i === activeIdx
            const past = synced && i < activeIdx
            const text = line.text || (synced ? '♪' : '')
            if (!synced && !text) return <div key={i} className="h-4" />
            return (
              <button
                key={`${lyrics.key}-${i}`}
                ref={(el) => {
                  lineRefs.current[i] = el
                }}
                type="button"
                disabled={!synced}
                title={synced ? 'Jump to this line' : undefined}
                onClick={() => {
                  const target = Math.max(0, line.time - 0.05)
                  lastManual.current = 0
                  seekHold.current = { target, at: performance.now() }
                  setActiveIdx(i) // highlight now; the frame loop keeps it there until the player has moved
                  void window.ytmd.player.command('seek', target)
                }}
                className={`block w-full origin-left py-1.5 text-left font-semibold leading-snug transition-all duration-500 ease-out ${
                  synced ? 'cursor-pointer' : 'cursor-default'
                } ${isActive ? `${active} scale-100 text-fg drop-shadow-[0_0_18px_var(--color-accent)]` : `${normal} scale-[0.97]`} ${
                  !synced ? 'text-fg/85' : isActive ? '' : past ? 'text-fg/30 hover:text-fg/60' : 'text-fg/45 hover:text-fg/75'
                }`}
              >
                {text}
              </button>
            )
          })}
      </div>
    </div>
  )
}
