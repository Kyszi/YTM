/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ONE Web Audio graph for the YouTube Music <video>, shared by the Equalizer, normalizer and fades
 * (an element can only ever have a single MediaElementSource, so they must not each build their own):
 *
 *   source -> bass shelf -> 10 peaking bands -> preamp -> normalizer -> makeup -> fade -> limiter -> destination
 *
 * Self-contained (serialized with toString, runs in the page's main world). The graph is only
 * created while audio is PLAYING and some processing would actually change the sound (a non-flat equalizer, bass or
 * preamp, normalizer, fades); "disabling" afterwards bypasses processing (an element source can't be
 * detached again). Once built, the context is suspended a few seconds after pause and resumed on play, so a paused
 * player keeps no audio thread running.
 */
export function audioGraphBridge(): void {
  const w = window as any
  if (w.__ytmdAudio) return

  const FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

  type Eq = { enabled: boolean; gains: number[]; bassBoost: number; boost: number }
  type Dyn = { normalize: boolean; fadeSeconds: number }
  type Play = { rate: number; keepPitch: boolean; active: boolean }

  let eq: Eq = { enabled: false, gains: FREQS.map(() => 0), bassBoost: 0, boost: 100 }
  let dyn: Dyn = { normalize: false, fadeSeconds: 0 }
  let play: Play = { rate: 1, keepPitch: true, active: false }

  let ctx: AudioContext | null = null
  let sinkId = ''
  let fellBack = false
  let sinkLabel = ''
  let hooked: HTMLVideoElement | null = null
  let source: MediaElementAudioSourceNode | null = null
  let nodes: AudioNode[] = []
  let bands: BiquadFilterNode[] = []
  let bass: BiquadFilterNode | null = null
  let pre: GainNode | null = null
  let comp: DynamicsCompressorNode | null = null
  let makeup: GainNode | null = null
  let fade: GainNode | null = null
  const sources: WeakMap<HTMLVideoElement, MediaElementAudioSourceNode> = new WeakMap()

  // ----------------------------------------------------------- output device
  /**
   * Once the <video> feeds a Web Audio graph its own setSinkId no longer matters: the AudioContext is what makes
   * sound, so both are pointed at the chosen device. Device ids can change after a profile reset, so fall back to the label.
   */
  const routeOutput = (): void => {
    if (!sinkId && !sinkLabel) return
    const video = document.querySelector('video') as any
    const md = navigator.mediaDevices
    // The page's own enumerateDevices is neutralised (see preload/inject/media-devices-patch.ts): use the saved real one.
    const enumerate: (() => Promise<MediaDeviceInfo[]>) | null = w.__ytmdEnumerateDevices || (md && md.enumerateDevices ? md.enumerateDevices.bind(md) : null)
    if (!enumerate) return
    enumerate()
      .then((list) => {
        const outs = list.filter((d) => d.kind === 'audiooutput')
        const hit = outs.find((d) => d.deviceId === sinkId) || (sinkLabel ? outs.find((d) => d.label === sinkLabel) : undefined)
        const apply = (id: string): void => {
          if (video && video.setSinkId && video.sinkId !== id) void video.setSinkId(id).catch(() => undefined)
          const c = ctx as any
          if (c && c.setSinkId && c.sinkId !== id) void c.setSinkId(id).catch(() => undefined)
        }
        if (hit) {
          fellBack = false // the chosen device is back (or never left): use it
          apply(hit.deviceId)
        } else if (sinkId === 'default') {
          apply('default')
        } else if (outs.length > 0) {
          // The chosen device is gone (headphones / DAC unplugged): play on the system default and say so, once.
          apply('default')
          if (!fellBack) {
            fellBack = true
            window.dispatchEvent(new CustomEvent('__ytmd:action', { detail: 'sink-fallback' }))
          }
        }
      })
      .catch(() => undefined)
  }
  const onDeviceChange = (): void => routeOutput()

  // ------------------------------------------------------------------ graph
  const build = (video: HTMLVideoElement): boolean => {
    try {
      ctx = ctx || new AudioContext({ latencyHint: 'playback' })
      for (const n of nodes) {
        try {
          n.disconnect()
        } catch {
          /* already disconnected */
        }
      }
      source = sources.get(video) || ctx.createMediaElementSource(video)
      sources.set(video, source)
      try {
        source.disconnect()
      } catch {
        /* not connected yet */
      }

      bass = ctx.createBiquadFilter()
      bass.type = 'lowshelf'
      bass.frequency.value = 90

      bands = FREQS.map((f, i) => {
        const b = ctx!.createBiquadFilter()
        b.type = i === 0 ? 'lowshelf' : i === FREQS.length - 1 ? 'highshelf' : 'peaking'
        b.frequency.value = f
        b.Q.value = 1.1
        return b
      })

      pre = ctx.createGain()
      comp = ctx.createDynamicsCompressor()
      makeup = ctx.createGain()
      fade = ctx.createGain()
      const limiter = ctx.createDynamicsCompressor()
      limiter.threshold.value = -1
      limiter.knee.value = 0
      limiter.ratio.value = 20
      limiter.attack.value = 0.003
      limiter.release.value = 0.1

      let tail: AudioNode = source
      for (const n of [bass, ...bands, pre, comp, makeup, fade, limiter]) {
        tail.connect(n)
        tail = n
      }
      tail.connect(ctx.destination)
      nodes = [bass, ...bands, pre, comp, makeup, fade, limiter]
      hooked = video
      routeOutput()
      return true
    } catch (err) {
      console.warn('[ytmd-audio] could not build audio graph', err)
      return false
    }
  }

  const applyEq = (): void => {
    if (!ctx || !pre || !bass) return
    const on = eq.enabled
    const t = ctx.currentTime
    bands.forEach((b, i) => b.gain.setTargetAtTime(on ? Number(eq.gains[i]) || 0 : 0, t, 0.02))
    bass.gain.setTargetAtTime(on ? Number(eq.bassBoost) || 0 : 0, t, 0.02)
    pre.gain.setTargetAtTime(on ? Math.max(0.1, Number(eq.boost) / 100 || 1) : 1, t, 0.02)
    if (ctx.state === 'suspended' && isPlaying()) void ctx.resume()
  }

  /**
   * Loudness normalizer = a gentle compressor (evens out quiet and loud songs / passages) plus make-up gain.
   * Off means ratio 1 and unity gain, i.e. transparent.
   */
  const applyDyn = (): void => {
    if (!ctx || !comp || !makeup) return
    const t = ctx.currentTime
    const on = dyn.normalize
    comp.threshold.setTargetAtTime(on ? -26 : 0, t, 0.05)
    comp.knee.setTargetAtTime(on ? 28 : 0, t, 0.05)
    comp.ratio.setTargetAtTime(on ? 4 : 1, t, 0.05)
    comp.attack.setTargetAtTime(on ? 0.006 : 0.003, t, 0.05)
    comp.release.setTargetAtTime(on ? 0.28 : 0.25, t, 0.05)
    makeup.gain.setTargetAtTime(on ? 1.6 : 1, t, 0.1)
  }

  /** Smooth transitions: ramp the gain down over the last N seconds of a track and up over the first N. */
  const fadeTick = (): void => {
    if (!ctx || !fade || !hooked) return
    let g = 1
    const n = dyn.fadeSeconds
    const d = hooked.duration
    if (n > 0 && Number.isFinite(d) && d > n * 3 && !hooked.paused) {
      const t = hooked.currentTime
      g = Math.min(1, Math.max(0.0001, t / n), Math.max(0.0001, (d - t) / n))
      g = g * g // perceptual curve
    }
    fade.gain.setTargetAtTime(g, ctx.currentTime, 0.08)
  }

  /** Playback speed / pitch. YouTube resets these on every track change, so keep re-applying. */
  const applyPlay = (): void => {
    const v = document.querySelector('video') as any
    if (!v || !play.active) return
    const rate = Math.min(2, Math.max(0.5, play.rate))
    if (v.playbackRate !== rate) v.playbackRate = rate
    if (v.preservesPitch !== play.keepPitch) v.preservesPitch = play.keepPitch
  }

  const isPlaying = (): boolean => {
    const v = (hooked && hooked.isConnected ? hooked : document.querySelector('video')) as HTMLVideoElement | null
    return !!v && !v.paused && !v.ended
  }

  /** Flat equalizer + no bass + unity preamp changes nothing, so it does not justify a Web Audio graph. */
  const eqActive = (): boolean => eq.enabled && (eq.bassBoost !== 0 || eq.boost !== 100 || eq.gains.some((g) => g !== 0))
  const wanted = (): boolean => eqActive() || dyn.normalize || dyn.fadeSeconds > 0

  const ensure = (): void => {
    if (!wanted()) return
    const video = document.querySelector('video') as HTMLVideoElement | null
    if (!video) return
    // Never build while paused: the graph is created by the first `play` that needs it (see onPlay below).
    if (video !== hooked && (video.paused || !build(video))) return
    applyEq()
    applyDyn()
  }

  // Play/pause drive everything: build on the first play that needs the graph, resume it, and suspend it after a short
  // grace once paused. Media events do not bubble, so one capturing listener on the document sees every <video>.
  const SUSPEND_GRACE_MS = 10_000
  let suspendTimer: any = 0
  const onPlay = (): void => {
    if (suspendTimer) clearTimeout(suspendTimer)
    suspendTimer = 0
    ensure()
    if (ctx && ctx.state === 'suspended' && hooked) void ctx.resume()
    applyPlay()
    syncTimers()
  }
  const onPause = (): void => {
    syncTimers()
    if (!ctx || suspendTimer) return
    suspendTimer = setTimeout(() => {
      suspendTimer = 0
      if (ctx && ctx.state === 'running' && !isPlaying()) void ctx.suspend().catch(() => undefined)
    }, SUSPEND_GRACE_MS)
  }
  for (const name of ['play', 'playing']) document.addEventListener(name, (e) => e.target instanceof HTMLVideoElement && onPlay(), true)
  for (const name of ['pause', 'ended', 'emptied']) document.addEventListener(name, (e) => e.target instanceof HTMLVideoElement && onPause(), true)

  // ------------------------------------------------------------------ timers (each runs only while its feature is in use)
  /**
   * Four permanent intervals used to run for everybody (120 ms fade, 700 ms speed, 2 s graph check, 5 s device check),
   * even with every feature off. Now each one exists only while it has work: fades while "smooth transitions" is on,
   * speed while a non-1x speed is set, the graph check while the equalizer / normalizer / fades want a
   * graph, the device check while an output device was chosen.
   */
  const timers: Record<string, any> = {}
  const run = (name: string, on: boolean, fn: () => void, ms: number): void => {
    if (on && !timers[name]) timers[name] = setInterval(fn, ms)
    else if (!on && timers[name]) {
      clearInterval(timers[name])
      timers[name] = 0
    }
  }
  let watchingDevices = false
  const syncTimers = (): void => {
    // Every timer also needs audio to be playing: a paused player has nothing to fade, re-speed or re-route.
    const playing = isPlaying()
    run('fade', playing && dyn.fadeSeconds > 0, fadeTick, 120)
    run('play', playing && play.active, applyPlay, 700)
    const chosen = !!(sinkId || sinkLabel)
    run('sink', playing && chosen, routeOutput, 5000)
    if (chosen && !watchingDevices) {
      watchingDevices = true
      try {
        (w.__ytmdDeviceListen || navigator.mediaDevices.addEventListener.bind(navigator.mediaDevices))('devicechange', onDeviceChange)
      } catch {
        /* no mediaDevices in this context */
      }
    } else if (!chosen && watchingDevices) {
      watchingDevices = false
      try {
        navigator.mediaDevices.removeEventListener('devicechange', onDeviceChange)
      } catch {
        /* ignore */
      }
    }
    if (dyn.fadeSeconds <= 0 && fade && ctx) fade.gain.setTargetAtTime(1, ctx.currentTime, 0.05) // fades off: back to unity
  }

  w.__ytmdAudio = {
    setEq(next: Eq): void {
      eq = {
        enabled: !!next.enabled,
        gains: FREQS.map((_, i) => Number(next.gains && next.gains[i]) || 0),
        bassBoost: Number(next.bassBoost) || 0,
        boost: Number(next.boost) || 100
      }
      ensure()
      applyEq()
      syncTimers()
    },
    setDynamics(next: Partial<Dyn>): void {
      dyn = {
        normalize: next.normalize === undefined ? dyn.normalize : !!next.normalize,
        fadeSeconds: next.fadeSeconds === undefined ? dyn.fadeSeconds : Math.min(12, Math.max(0, Number(next.fadeSeconds) || 0))
      }
      ensure()
      applyDyn()
      syncTimers()
    },
    setSink(id: string, label: string): void {
      sinkId = String(id || '')
      sinkLabel = String(label || '')
      routeOutput()
      syncTimers()
    },
    setPlayback(next: Partial<Play>): void {
      play = {
        rate: next.rate === undefined ? play.rate : Math.min(2, Math.max(0.5, Number(next.rate) || 1)),
        keepPitch: next.keepPitch === undefined ? play.keepPitch : !!next.keepPitch,
        active: next.active === undefined ? play.active : !!next.active
      }
      if (!play.active) {
        const v = document.querySelector('video') as any
        if (v) {
          v.playbackRate = 1
          v.preservesPitch = true
        }
      }
      applyPlay()
      syncTimers()
    },
    status() {
      return { hooked: !!hooked, normalize: dyn.normalize, rate: play.rate, state: ctx ? ctx.state : 'none', eq: eq.enabled }
    }
  }
}
