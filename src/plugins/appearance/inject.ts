/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * In-page half of the Appearance plugin (runs in the YouTube page's main world; serialized with
 * toString, so it is fully self-contained). Owns the background layers and applies CSS variables.
 */
export function themeBridge(classify: (endpointJson: string) => string): void {
  const w = window as any
  if (w.__ytmdTheme) return

  const root = document.documentElement
  const applied = new Set<string>()

  // Registered <color> properties can transition, which is what cross-fades the album colors.
  try {
    for (const name of ['--ytmd-ambient-a', '--ytmd-ambient-b', '--ytmd-ambient-c']) {
      ;(CSS as any).registerProperty({ name, syntax: '<color>', inherits: true, initialValue: 'rgba(0,0,0,0)' })
    }
  } catch {
    /* already registered */
  }

  const bg = document.createElement('div')
  bg.id = 'ytmd-bg'
  // YouTube enforces Trusted Types: build the layers with DOM APIs, never innerHTML.
  for (const cls of ['ytmd-grad', 'ytmd-img', 'ytmd-img']) {
    const layer = document.createElement('div')
    layer.className = cls
    bg.appendChild(layer)
  }
  const dim = document.createElement('div')
  dim.id = 'ytmd-dim'

  const mount = (): void => {
    if (!document.body) return
    if (!bg.isConnected) document.body.prepend(bg)
    if (!dim.isConnected) document.body.prepend(dim)
  }
  mount()
  const mountTimer = setInterval(() => {
    mount()
    if (bg.isConnected && dim.isConnected) clearInterval(mountTimer)
  }, 300)

  let active = 0
  let current = ''

  // Sidebar entries carry no stable markup, so tag each from its navigation endpoint (language independent).
  const tagEntries = (): void => {
    document.querySelectorAll('ytmusic-guide-entry-renderer').forEach((entry) => {
      try {
        const data = (entry as any).data
        const kind = classify(JSON.stringify((data && data.navigationEndpoint) || null))
        if (kind && entry.getAttribute('data-ytmd-kind') !== kind) entry.setAttribute('data-ytmd-kind', kind)
      } catch {
        /* a YouTube markup change must never break the theme */
      }
    })
  }
  /**
   * Chip rows scroll sideways but have no scrollbar (hidden by the stylesheet), so the mouse wheel is mapped to
   * horizontal scrolling. The listener lives on the row itself (not on the document), so the rest of the page keeps
   * its fast passive wheel handling.
   */
  const wireChips = (): void => {
    document.querySelectorAll('iron-selector#chips:not([data-ytmd-wheel])').forEach((chips) => {
      chips.setAttribute('data-ytmd-wheel', '')
      chips.addEventListener(
        'wheel',
        (e) => {
          const we = e as WheelEvent
          const el = chips as HTMLElement
          if (we.deltaX !== 0 || we.deltaY === 0 || el.scrollWidth <= el.clientWidth + 1) return
          el.scrollLeft += we.deltaY
          we.preventDefault()
        },
        { passive: false }
      )
    })
  }
  // Secondary tagging is not needed for the first paint: it runs when the page is idle (or 400 ms later), not in the
  // startup burst. The 5 s re-check only exists while the window is visible (see onVisibility), never when it is hidden.
  const idle = (fn: () => void): void => {
    const ric = (w as any).requestIdleCallback
    if (typeof ric === 'function') ric(fn, { timeout: 1500 })
    else setTimeout(fn, 400)
  }
  idle(() => {
    tagEntries()
    wireChips()
  })
  let tagTimer = 0
  const armTagTimer = (): void => {
    if (tagTimer || document.hidden) return
    tagTimer = w.setInterval(() => {
      tagEntries()
      wireChips()
    }, 5000)
  }
  const disarmTagTimer = (): void => {
    if (tagTimer) w.clearInterval(tagTimer)
    tagTimer = 0
  }
  // Hidden or minimized: stop the timer and tell the stylesheets (data-ytmd-hidden) to pause every animation and drop
  // the live backdrop blurs, so nothing keeps compositing while nobody can see the window.
  const onVisibility = (): void => {
    root.toggleAttribute('data-ytmd-hidden', document.hidden)
    if (document.hidden) disarmTagTimer()
    else armTagTimer()
  }
  document.addEventListener('visibilitychange', onVisibility)
  onVisibility()
  // Sidebar entries are re-rendered on page transitions: tag them right away (no flash of hidden items).
  const onNavigate = (): void => {
    setTimeout(() => {
      tagEntries()
      wireChips()
    }, 50)
    setTimeout(() => {
      tagEntries()
      wireChips()
    }, 600)
  }
  document.addEventListener('yt-navigate-finish', onNavigate)
  const FLAGS = ['ytmdBar', 'ytmdCompact', 'ytmdHide', 'ytmdScale']
  // YouTube's own root font size, measured before any scaling is applied (the page's rem units hang off it).
  root.style.setProperty('--ytmd-base-font', getComputedStyle(root).fontSize)

  w.__ytmdTheme = {
    set(vars: Record<string, string>): void {
      for (const key of Object.keys(vars)) {
        if (!/^--ytmd?-[a-z0-9-]+$/.test(key)) continue
        root.style.setProperty(key, String(vars[key]))
        applied.add(key)
      }
    },
    setFlags(flags: Record<string, string>): void {
      for (const key of FLAGS) {
        const value = flags && typeof flags[key] === 'string' ? flags[key] : ''
        if (/^[a-z0-9 ]*$/.test(value) && value) root.dataset[key] = value
        else delete root.dataset[key]
      }
    },
    setImage(url: string): void {
      if (url === current) return
      current = url
      const layers = bg.querySelectorAll('.ytmd-img') as NodeListOf<HTMLElement>
      // An animation on a full-screen blurred layer costs GPU every frame: it only runs while an image is shown.
      root.style.setProperty('--ytmd-img-animate', url ? 'running' : 'paused')
      if (!url) {
        layers.forEach((l) => (l.style.opacity = '0'))
        return
      }
      const next = layers[1 - active]
      const prev = layers[active]
      const img = new Image()
      img.onload = () => {
        if (current !== url) return
        next.style.backgroundImage = 'url("' + url.replace(/["\\\n\r]/g, (c) => encodeURIComponent(c)) + '")'
        next.style.opacity = '1'
        prev.style.opacity = '0'
        active = 1 - active
      }
      img.src = url
    },
    destroy(): void {
      clearInterval(mountTimer)
      disarmTagTimer()
      document.removeEventListener('visibilitychange', onVisibility)
      root.removeAttribute('data-ytmd-hidden')
      document.removeEventListener('yt-navigate-finish', onNavigate)
      root.style.removeProperty('--ytmd-img-animate')
      FLAGS.forEach((k) => delete root.dataset[k])
      bg.remove()
      dim.remove()
      applied.forEach((k) => root.style.removeProperty(k))
      applied.clear()
      delete w.__ytmdTheme
    }
  }
}
