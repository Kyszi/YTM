import { useEffect, useMemo, useRef, useState } from 'react'
import { findActiveIndex } from '../../shared/lyrics'
import type { LyricsPayload } from '../../shared/types'
import { usePlayerState, usePlugins } from '../hooks/useYtmd'
import { CloseIcon, HeartIcon, MuteIcon, NextIcon, PauseIcon, PinIcon, PlayIcon, PrevIcon, VolumeIcon } from './icons'
import { Ticker } from './Ticker'

type Mode = 'compact' | 'card'

/** The window is resizable, so the layout follows its real height instead of a remembered flag. */
const CARD_MIN_HEIGHT = 230

function useMode(): Mode {
  const [height, setHeight] = useState(window.innerHeight)
  useEffect(() => {
    const onResize = (): void => setHeight(window.innerHeight)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return height >= CARD_MIN_HEIGHT ? 'card' : 'compact'
}

function Ctl(props: { title: string; onClick: () => void; children: React.ReactNode; big?: boolean; active?: boolean }): React.JSX.Element {
  return (
    <button
      type="button"
      title={props.title}
      aria-label={props.title}
      onClick={props.onClick}
      className={`no-drag grid shrink-0 place-items-center rounded-full transition hover:scale-105 active:scale-95 ${
        props.big ? 'h-10 w-10 bg-fg text-bg' : 'h-8 w-8 text-fg/85 hover:bg-white/10 hover:text-fg'
      } ${props.active ? 'text-accent' : ''}`}
    >
      {props.children}
    </button>
  )
}

/** Click or drag anywhere on the bar to seek. */
function Scrub(props: { current: number; duration: number; onSeek: (t: number) => void; thick?: boolean }): React.JSX.Element {
  const [hover, setHover] = useState<number | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const fraction = (clientX: number): number => {
    const r = ref.current?.getBoundingClientRect()
    return r && r.width > 0 ? Math.min(1, Math.max(0, (clientX - r.left) / r.width)) : 0
  }
  const pct = props.duration > 0 ? Math.min(100, (props.current / props.duration) * 100) : 0
  // Normal playback moves the bar by a fraction of a pixel per update (two a second), which needs no animation. Only a
  // jump (seek, new track) glides. A 500 ms width transition on every update kept the window doing layout and paint
  // on every display frame for as long as music played.
  const last = useRef(pct)
  const glide = Math.abs(pct - last.current) * props.duration > 150 /* more than 1.5 s of the track, in percent-seconds */
  last.current = pct
  return (
    <div
      ref={ref}
      role="slider"
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(props.duration)}
      aria-valuenow={Math.round(props.current)}
      className={`no-drag group relative cursor-pointer rounded-full bg-white/20 ${props.thick ? 'h-1.5' : 'h-1'} hover:h-2`}
      onMouseMove={(e) => setHover(fraction(e.clientX))}
      onMouseLeave={() => setHover(null)}
      onClick={(e) => props.duration > 0 && props.onSeek(fraction(e.clientX) * props.duration)}
    >
      <div className={`h-full rounded-full bg-accent ${glide ? 'transition-[width] duration-500 ease-linear' : ''}`} style={{ width: `${pct}%` }} />
      {hover !== null && props.duration > 0 && (
        <span
          className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded bg-black/80 px-1.5 py-0.5 text-[10px] tabular-nums"
          style={{ left: `${hover * 100}%` }}
        >
          {formatTime(hover * props.duration)}
        </span>
      )}
    </div>
  )
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** The lyric line being sung now, for the one-line preview. */
function useLyricLine(currentTime: number): string {
  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null)
  useEffect(() => {
    void window.ytmd.lyrics.getCurrent().then(setLyrics)
    return window.ytmd.lyrics.onUpdate(setLyrics)
  }, [])
  return useMemo(() => {
    if (!lyrics || lyrics.status !== 'synced') return ''
    const i = findActiveIndex(lyrics.lines, currentTime + 0.2)
    return i >= 0 ? lyrics.lines[i].text : ''
  }, [lyrics, Math.floor(currentTime * 2)]) // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Mouse wheel over the window changes the volume (5% per notch). Smooth touchpads send many small deltas, so they are
 * accumulated; the target is tracked locally so quick scrolling does not wait for the player to answer.
 */
function useWheelVolume(volume: number, muted: boolean): { onWheel: (e: React.WheelEvent) => void; hud: string } {
  const target = useRef(volume)
  const acc = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hudTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [hud, setHud] = useState('')
  useEffect(() => {
    target.current = volume
  }, [volume])
  const onWheel = (e: React.WheelEvent): void => {
    acc.current += -e.deltaY
    if (timer.current) return
    timer.current = setTimeout(() => {
      timer.current = null
      const steps = Math.trunc(acc.current / 100)
      if (steps === 0) return
      acc.current -= steps * 100
      target.current = Math.min(100, Math.max(0, (muted ? 0 : target.current) + steps * 5))
      void window.ytmd.player.command('volume', target.current)
      setHud(`Volume ${target.current}%`)
      if (hudTimer.current) clearTimeout(hudTimer.current)
      hudTimer.current = setTimeout(() => setHud(''), 900)
    }, 40)
  }
  return { onWheel, hud }
}

/** Play/pause (and in the card also skip) laid over the cover while the pointer is on it. */
function ArtOverlay(props: { playing: boolean; full?: boolean; onToggle: () => void; onPrev: () => void; onNext: () => void }): React.JSX.Element {
  const btn = 'no-drag grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:scale-105 hover:bg-black/75 active:scale-95'
  return (
    <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/35 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100">
      {props.full && (
        <button type="button" className={btn} title="Previous" aria-label="Previous" onClick={props.onPrev}>
          <PrevIcon />
        </button>
      )}
      <button type="button" className={btn} title={props.playing ? 'Pause' : 'Play'} aria-label={props.playing ? 'Pause' : 'Play'} onClick={props.onToggle}>
        {props.playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      {props.full && (
        <button type="button" className={btn} title="Next" aria-label="Next" onClick={props.onNext}>
          <NextIcon />
        </button>
      )}
    </div>
  )
}

export function MiniPlayer(): React.JSX.Element {
  const s = usePlayerState()
  const { plugins } = usePlugins()
  // The pin is the plugin's "Keep above other windows" setting, so it survives restarts and matches Settings.
  const pinned = plugins.find((p) => p.id === 'mini-player')?.settings['alwaysOnTop'] !== false
  const wheel = useWheelVolume(s?.volume ?? 0, s?.isMuted ?? false)
  const mode = useMode()
  const cmd = window.ytmd.player.command
  const line = useLyricLine(s?.currentTime ?? 0)

  if (!s) return <div className="h-full bg-bg" />
  const title = s.hasTrack ? s.title : 'Nothing playing'
  const card = mode === 'card'

  const header = (
    <div className="no-drag absolute right-1.5 top-1.5 z-20 flex gap-0.5">
      <button
        type="button"
        title={card ? 'Compact bar' : 'Album-art card'}
        aria-label={card ? 'Switch to compact bar' : 'Switch to album-art card'}
        className="grid h-6 w-6 place-items-center rounded bg-black/25 text-fg/80 hover:bg-white/15 hover:text-fg"
        onClick={() => {
          window.ytmd.window.setMiniPlayerMode(card ? 'compact' : 'card')
        }}
      >
        <span className="text-[11px] leading-none">{card ? '▭' : '▢'}</span>
      </button>
      <button
        type="button"
        title={pinned ? 'Always on top: on (click to turn off)' : 'Always on top: off (click to turn on)'}
        aria-label="Always on top"
        aria-pressed={pinned}
        className={`grid h-6 w-6 place-items-center rounded bg-black/25 hover:bg-white/15 hover:text-fg ${pinned ? 'text-accent' : 'text-fg/80'}`}
        onClick={() => void window.ytmd.plugins.setSettings('mini-player', { alwaysOnTop: !pinned })}
      >
        <PinIcon width={13} height={13} filled={pinned} />
      </button>
      <button
        type="button"
        title="Hide mini player"
        className="grid h-6 w-6 place-items-center rounded bg-black/25 text-fg/80 hover:bg-white/15 hover:text-fg"
        onClick={() => window.ytmd.window.hideMiniPlayer()}
      >
        <CloseIcon width={10} height={10} />
      </button>
    </div>
  )

  const controls = (
    <div className={`flex items-center ${card ? 'justify-center gap-3' : 'gap-0.5'}`}>
      <Ctl title="Like" active={s.likeState === 'LIKE'} onClick={() => void cmd('like')}>
        <HeartIcon width={16} height={16} filled={s.likeState === 'LIKE'} />
      </Ctl>
      <Ctl title="Previous" onClick={() => void cmd('previous')}>
        <PrevIcon />
      </Ctl>
      <Ctl title={s.isPlaying ? 'Pause' : 'Play'} big onClick={() => void cmd('toggle-play')}>
        {s.isPlaying ? <PauseIcon /> : <PlayIcon />}
      </Ctl>
      <Ctl title="Next" onClick={() => void cmd('next')}>
        <NextIcon />
      </Ctl>
      {card && (
        <div className="no-drag ml-2 flex w-28 items-center gap-2">
          <button type="button" title={s.isMuted ? 'Unmute' : 'Mute'} onClick={() => void cmd('toggle-mute')} className="text-muted hover:text-fg">
            {s.isMuted ? <MuteIcon /> : <VolumeIcon />}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={s.isMuted ? 0 : s.volume}
            aria-label="Volume"
            className="w-full"
            style={{ ['--fill' as string]: `${s.isMuted ? 0 : s.volume}%` }}
            onChange={(e) => void cmd('volume', Number(e.target.value))}
          />
        </div>
      )}
    </div>
  )

  return (
    <div className="relative h-full overflow-hidden bg-bg text-fg" onWheel={wheel.onWheel}>
      {/* Hover and wheel events never reach a drag region, so only this thin strip moves the window. */}
      <div className="drag absolute inset-x-0 top-0 z-10 h-3" aria-hidden="true" title="Drag to move" />
      {/* blurred cover as the backdrop */}
      {s.artworkUrl && (
        <>
          <img src={s.artworkUrl} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full scale-150 object-cover opacity-60 blur-2xl saturate-150" draggable={false} />
          <div className="pointer-events-none absolute inset-0 bg-black/45" />
        </>
      )}
      {header}
      {wheel.hud && (
        <div role="status" className="pointer-events-none absolute left-1/2 top-2 z-30 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-[11px] font-medium tabular-nums">
          {wheel.hud}
        </div>
      )}

      {card ? (
        <div className="relative z-10 flex h-full flex-col gap-3 p-4">
          <div className="min-h-0 flex-1">
            <div className="group relative mx-auto aspect-square h-full max-h-full overflow-hidden rounded-xl bg-panel-2 shadow-2xl">
              {s.artworkUrl && <img src={s.artworkUrl} alt="" className="h-full w-full object-cover" draggable={false} />}
              <ArtOverlay full playing={s.isPlaying} onToggle={() => void cmd('toggle-play')} onPrev={() => void cmd('previous')} onNext={() => void cmd('next')} />
            </div>
          </div>
          <div className="min-w-0 text-center">
            <Ticker text={title} className="text-[15px] font-semibold" />
            <div className="truncate text-[12px] text-fg/70">{s.artist}</div>
            {line && <div className="mt-1 truncate text-[12px] font-medium text-accent">{line}</div>}
          </div>
          <div className="flex items-center gap-2 text-[10px] tabular-nums text-fg/70">
            <span>{formatTime(s.currentTime)}</span>
            <div className="flex-1">
              <Scrub current={s.currentTime} duration={s.duration} thick onSeek={(t) => void cmd('seek', t)} />
            </div>
            <span>{formatTime(s.duration)}</span>
          </div>
          {controls}
        </div>
      ) : (
        <div className="relative z-10 flex h-full flex-col justify-between p-2.5">
          <div className="flex min-h-0 items-center gap-2.5 pr-20">
            <div className="group relative h-[52px] w-[52px] shrink-0 overflow-hidden rounded-lg bg-panel-2 shadow-lg">
              {s.artworkUrl && <img src={s.artworkUrl} alt="" className="h-full w-full object-cover" draggable={false} />}
              <ArtOverlay playing={s.isPlaying} onToggle={() => void cmd('toggle-play')} onPrev={() => void cmd('previous')} onNext={() => void cmd('next')} />
            </div>
            <div className="min-w-0 flex-1">
              <Ticker text={title} className="text-[13px] font-semibold" />
              <div className="truncate text-[11px] text-fg/70">{s.artist}</div>
              <div className={`truncate text-[11px] font-medium text-accent ${line ? '' : 'opacity-0'}`}>{line || ' '}</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {controls}
            <div className="min-w-0 flex-1 pl-1.5">
              <Scrub current={s.currentTime} duration={s.duration} onSeek={(t) => void cmd('seek', t)} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
