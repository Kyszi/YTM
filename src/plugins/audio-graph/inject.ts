/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ONE Web Audio graph for the YouTube Music <video>, shared by the Equalizer and the Visualizer
 * (an element can only ever have a single MediaElementSource, so they must not each build their own):
 *
 *   source -> bass shelf -> 10 peaking bands -> preamp -> normalizer -> makeup -> fade -> limiter -> analyser -> destination
 *
 * Self-contained (serialized with toString, runs in the page's main world). The graph is only
 * created while audio is PLAYING and some processing would actually change the sound (a non-flat equalizer, bass or
 * preamp, normalizer, fades, visualizer); "disabling" afterwards bypasses processing (an element source can't be
 * detached again). Once built, the context is suspended a few seconds after pause and resumed on play, so a paused
 * player keeps no audio thread running.
 */
export function audioGraphBridge(): void {
  const w = window as any
  if (w.__ytmdAudio) return

  const FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
  const BARS = 48
  const STREAM_BANDS = 32

  type Eq = { enabled: boolean; gains: number[]; bassBoost: number; boost: number }
  type Viz = { enabled: boolean; stream: boolean; style: string; opacity: number }
  type Dyn = { normalize: boolean; fadeSeconds: number }
  type Play = { rate: number; keepPitch: boolean; active: boolean }

  let eq: Eq = { enabled: false, gains: FREQS.map(() => 0), bassBoost: 0, boost: 100 }
  let viz: Viz = { enabled: false, stream: false, style: 'bars', opacity: 0.55 }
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
  let analyser: AnalyserNode | null = null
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

      analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.78

      let tail: AudioNode = source
      for (const n of [bass, ...bands, pre, comp, makeup, fade, limiter, analyser]) {
        tail.connect(n)
        tail = n
      }
      tail.connect(ctx.destination)
      nodes = [bass, ...bands, pre, comp, makeup, fade, limiter, analyser]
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
  const wanted = (): boolean => eqActive() || viz.enabled || viz.stream || dyn.normalize || dyn.fadeSeconds > 0

  const ensure = (): void => {
    if (!wanted()) return
    const video = document.querySelector('video') as HTMLVideoElement | null
    if (!video) return
    // Never build while paused: the graph is created by the first `play` that needs it (see onPlay below).
    if (video !== hooked && (video.paused || !build(video))) return
    applyEq()
    applyDyn()
    if (viz.enabled || viz.stream) startLoop()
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
   * speed while a non-1x speed is set, the graph check while the equalizer / visualizer / normalizer / fades want a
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

  // ------------------------------------------------------------- visualizer
  let canvas: HTMLCanvasElement | null = null
  let g2d: CanvasRenderingContext2D | null = null
  let raf = 0
  let freq: Uint8Array | null = null
  let time: Uint8Array | null = null
  const smooth = new Float32Array(BARS)
  let accent = '#ff3d5a'
  let accent2 = '#ff8a9b'
  let colorAt = 0
  let lastStream = 0

  const barValue = (i: number, n: number, usable: number): number => {
    const lo = Math.floor(Math.pow(i / n, 1.7) * usable)
    const hi = Math.max(lo + 1, Math.floor(Math.pow((i + 1) / n, 1.7) * usable))
    let sum = 0
    for (let k = lo; k < hi; k++) sum += freq![k]
    return sum / (hi - lo) / 255
  }

  const ensureCanvas = (): void => {
    if (canvas && canvas.isConnected) return
    canvas = document.createElement('canvas')
    canvas.id = 'ytmd-viz'
    const s = canvas.style
    s.position = 'fixed'
    s.left = '0'
    s.right = '0'
    s.width = '100vw'
    s.height = '64px'
    s.pointerEvents = 'none'
    s.zIndex = '5'
    document.body.appendChild(canvas)
    g2d = canvas.getContext('2d')
  }

  const removeCanvas = (): void => {
    if (canvas) canvas.remove()
    canvas = null
    g2d = null
  }

  const draw = (): void => {
    if (!viz.enabled || !analyser || !freq) {
      removeCanvas()
      return
    }
    ensureCanvas()
    if (!canvas || !g2d) return
    const bar = document.querySelector('ytmusic-player-bar') as HTMLElement | null
    canvas.style.bottom = (bar ? bar.getBoundingClientRect().height : 72) + 'px'
    canvas.style.opacity = String(viz.opacity)
    const dpr = window.devicePixelRatio || 1
    const W = Math.round(window.innerWidth * dpr)
    const H = Math.round(64 * dpr)
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W
      canvas.height = H
    }
    const now = performance.now()
    if (now - colorAt > 1000) {
      colorAt = now
      const cs = getComputedStyle(document.documentElement)
      accent = cs.getPropertyValue('--ytmd-accent').trim() || accent
      accent2 = cs.getPropertyValue('--ytmd-accent-2').trim() || accent
    }
    g2d.clearRect(0, 0, W, H)
    const grad = g2d.createLinearGradient(0, H, 0, 0)
    grad.addColorStop(0, accent)
    grad.addColorStop(1, accent2)
    g2d.fillStyle = grad
    g2d.strokeStyle = grad

    if (viz.style === 'wave' && time) {
      analyser.getByteTimeDomainData(time as any)
      g2d.lineWidth = 2 * dpr
      g2d.beginPath()
      for (let i = 0; i < time.length; i++) {
        const x = (i / (time.length - 1)) * W
        const y = H / 2 + ((time[i] - 128) / 128) * (H * 0.45)
        if (i === 0) g2d.moveTo(x, y)
        else g2d.lineTo(x, y)
      }
      g2d.stroke()
      return
    }

    const usable = Math.floor(freq.length * 0.72)
    const gap = 3 * dpr
    const bw = W / BARS - gap
    for (let i = 0; i < BARS; i++) {
      const v = barValue(i, BARS, usable)
      smooth[i] = Math.max(v, smooth[i] * 0.86)
      const h = Math.max(2 * dpr, smooth[i] * H)
      const x = i * (bw + gap) + gap / 2
      g2d.beginPath()
      if ((g2d as any).roundRect) (g2d as any).roundRect(x, H - h, bw, h, Math.min(bw / 2, 4 * dpr))
      else g2d.rect(x, H - h, bw, h)
      g2d.fill()
    }
  }

  const stream = (t: number): void => {
    if (!viz.stream || !freq || t - lastStream < 33) return
    lastStream = t
    const usable = Math.floor(freq.length * 0.72)
    const out: number[] = []
    for (let i = 0; i < STREAM_BANDS; i++) out.push(Math.round(barValue(i, STREAM_BANDS, usable) * 255))
    window.dispatchEvent(new CustomEvent('__ytmd:viz', { detail: JSON.stringify(out) }))
  }

  let vidEl: HTMLVideoElement | null = null
  let idleDrawn = false
  const loop = (t: number): void => {
    raf = requestAnimationFrame(loop)
    if (document.hidden || !analyser || !freq) return
    // Paused audio has nothing to analyse or draw: clear the bars once, then skip all work until playback resumes.
    if (!vidEl || !vidEl.isConnected) vidEl = document.querySelector('video')
    if (vidEl && vidEl.paused) {
      if (!idleDrawn) {
        idleDrawn = true
        smooth.fill(0)
        if (canvas && g2d) g2d.clearRect(0, 0, canvas.width, canvas.height)
      }
      return
    }
    idleDrawn = false
    analyser.getByteFrequencyData(freq as any)
    draw()
    stream(t)
  }

  function startLoop(): void {
    if (raf || !analyser) return
    freq = new Uint8Array(analyser.frequencyBinCount)
    time = new Uint8Array(analyser.fftSize)
    raf = requestAnimationFrame(loop)
  }

  const stopLoopIfIdle = (): void => {
    if (viz.enabled || viz.stream) return
    cancelAnimationFrame(raf)
    raf = 0
    removeCanvas()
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
    setViz(next: Partial<Viz>): void {
      viz = {
        enabled: next.enabled === undefined ? viz.enabled : !!next.enabled,
        stream: next.stream === undefined ? viz.stream : !!next.stream,
        style: next.style === 'wave' ? 'wave' : next.style === 'bars' ? 'bars' : viz.style,
        opacity: next.opacity === undefined ? viz.opacity : Math.min(1, Math.max(0.1, Number(next.opacity) || 0.55))
      }
      ensure()
      stopLoopIfIdle()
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
      return { hooked: !!hooked, normalize: dyn.normalize, rate: play.rate, state: ctx ? ctx.state : 'none', eq: eq.enabled, viz: viz.enabled, stream: viz.stream }
    }
  }
}
