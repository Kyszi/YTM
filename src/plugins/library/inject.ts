/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LibraryEvent, LibraryStep, LibraryVisit } from '../../shared/library-filter'

export interface LibraryConfig {
  /** Open the Library on its Playlists filter (once per visit). */
  defaultToPlaylists: boolean
  /** Cleaner sidebar button + Library header with a segmented filter bar. */
  revamp: boolean
  /** Show the Recap button in the Library header (the Listening Stats plugin switches this). */
  recap: boolean
}

type StepFn = (state: LibraryVisit, event: LibraryEvent, enabled: boolean) => LibraryStep

/**
 * In-page Library enhancements. Serialized with toString (self-contained); `step` is shared/library-filter's
 * libraryFilterStep, passed in so the decision logic is the unit-tested one.
 *
 * Idle cost: nothing here runs on a timer. Work happens on YouTube Music's own `yt-navigate-finish` event and on real
 * clicks; after a navigation to the Library a MutationObserver watches for the filter chips for at most 8 s and then
 * disconnects. Leaving the Library tears everything down again. If YouTube changes its markup the worst case is that
 * a badge / bar does not appear (the native chips stay visible) or the filter is not applied; playback is never touched.
 */
export function libraryBridge(step: StepFn): void {
  const w = window as any
  if (w.__ytmdLibrary && typeof w.__ytmdLibrary.destroy === 'function') w.__ytmdLibrary.destroy()
  const doc = document
  // NOTE: keep in sync with PAGE_EVENT_ACTION in src/shared/constants.ts.
  const ACTION_EVENT = '__ytmd:action'
  const LANDING = 'FEmusic_library_landing'
  const PLAYLISTS = 'FEmusic_liked_playlists'
  let cfg: LibraryConfig = { defaultToPlaylists: true, revamp: true, recap: false }
  let visit: LibraryVisit = { inLibrary: false, handled: false }
  /** Playlist count as read from the sidebar; -1 = not known (yet). */
  let playlistCount = -1
  let signature = ''
  let pendingApply = false
  let selfClick = false
  let applyTimer: any = null
  let observer: MutationObserver | null = null
  let watchTimer: any = null
  let syncTimer: any = null
  const timers: any[] = []

  const guarded = (fn: () => void): void => {
    try {
      fn()
    } catch {
      /* a YouTube markup change must never surface as an error */
    }
  }
  const path = (): string => String(location.pathname || '')
  const inLibrary = (): boolean => /^\/library(\/|$)/i.test(path())
  const later = (fn: () => void, ms: number): void => {
    const t = w.setTimeout(() => {
      const i = timers.indexOf(t)
      if (i >= 0) timers.splice(i, 1)
      guarded(fn)
    }, ms)
    timers.push(t)
  }

  // ------------------------------------------------------------------ native chips
  const chipsOf = (): any[] => Array.prototype.slice.call(doc.querySelectorAll('ytmusic-browse-response ytmusic-chip-cloud-chip-renderer'))
  const chipBrowseId = (chip: any): string => {
    try {
      const ep = chip.data && chip.data.navigationEndpoint && chip.data.navigationEndpoint.browseEndpoint
      return ep && typeof ep.browseId === 'string' ? ep.browseId : ''
    } catch {
      return ''
    }
  }
  const chipText = (chip: any): string => {
    const el = chip.querySelector('.text') || chip
    return String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)
  }
  const chipSelected = (chip: any): boolean => {
    const a = chip.querySelector('a')
    return chip.hasAttribute('is-selected') || (!!a && a.getAttribute('aria-selected') === 'true')
  }
  const navigateTo = (browseId: string): void => {
    const app = doc.querySelector('ytmusic-app')
    if (app) app.dispatchEvent(new CustomEvent('yt-navigate', { detail: { endpoint: { browseEndpoint: { browseId } } }, bubbles: true, composed: true }))
  }

  // ------------------------------------------------------------------ default filter: Playlists
  const stopWatch = (): void => {
    if (observer) observer.disconnect()
    observer = null
    if (watchTimer) w.clearTimeout(watchTimer)
    watchTimer = null
  }
  const cancelApply = (): void => {
    pendingApply = false
    if (applyTimer) w.clearTimeout(applyTimer)
    applyTimer = null
  }
  /** Clicks the native Playlists chip. Returns true once it was found (clicked, or already selected). */
  const clickPlaylists = (): boolean => {
    const chips = chipsOf()
    if (chips.length === 0) return false
    if (chips.some(chipSelected)) {
      pendingApply = false // the page already shows a filtered view: leave it alone
      return true
    }
    const chip = chips.find((c) => chipBrowseId(c) === PLAYLISTS) || chips.find((c) => /^playlists$/i.test(chipText(c)))
    if (!chip) {
      pendingApply = false // no Playlists chip on this page (e.g. signed out): nothing to apply
      return true
    }
    const a = chip.querySelector('a') || chip
    selfClick = true // our own click must not count as the user's choice (the capture listener below ignores it)
    try {
      a.click()
    } finally {
      selfClick = false
    }
    // The chip's own handler navigates. If the page is still unfiltered a moment later, navigate there ourselves.
    applyTimer = w.setTimeout(() => {
      applyTimer = null
      if (pendingApply && /^\/library\/?$/i.test(path())) guarded(() => navigateTo(PLAYLISTS))
      pendingApply = false
    }, 1800)
    return true
  }
  const applyPlaylists = (): void => {
    pendingApply = true
    if (clickPlaylists()) return
    watch() // chips are not there yet: wait for them (bounded)
  }

  // ------------------------------------------------------------------ sidebar
  const libraryEntries = (): any[] =>
    Array.prototype.slice.call(doc.querySelectorAll('ytmusic-guide-entry-renderer')).filter((e: any) => {
      try {
        const ep = e.data && e.data.navigationEndpoint && e.data.navigationEndpoint.browseEndpoint
        return !!ep && ep.browseId === LANDING
      } catch {
        return false
      }
    })
  const readPlaylistCount = (): number => {
    const ids: Record<string, true> = {}
    let n = 0
    doc.querySelectorAll('ytmusic-guide-entry-renderer').forEach((entry: any) => {
      try {
        const ep = entry.data && entry.data.navigationEndpoint && entry.data.navigationEndpoint.browseEndpoint
        const id = ep && ep.browseId
        if (typeof id === 'string' && id.indexOf('VL') === 0 && id !== 'VLLM' && !ids[id]) {
          ids[id] = true
          n++
        }
      } catch {
        /* skip */
      }
    })
    return n
  }
  const countText = (): string => (playlistCount > 0 ? String(playlistCount) : '')
  const syncSidebar = (): void => {
    playlistCount = readPlaylistCount()
    for (const entry of libraryEntries()) {
      entry.setAttribute('data-ytmd-lib', '')
      let badge = entry.querySelector('.ytmd-lib-count')
      if (!cfg.revamp || playlistCount <= 0) {
        if (badge) badge.remove()
        continue
      }
      if (!badge) {
        badge = doc.createElement('span')
        badge.className = 'ytmd-lib-count'
        const host = entry.querySelector('.title-group') || entry.querySelector('.title-column')
        if (!host) continue
        host.appendChild(badge)
      }
      const text = countText()
      if (badge.textContent !== text) badge.textContent = text
      badge.title = playlistCount === 1 ? '1 playlist in your library' : playlistCount + ' playlists in your library'
    }
  }
  const clearSidebar = (): void => {
    doc.querySelectorAll('.ytmd-lib-count').forEach((n) => n.remove())
    doc.querySelectorAll('ytmusic-guide-entry-renderer[data-ytmd-lib]').forEach((n) => n.removeAttribute('data-ytmd-lib'))
  }

  // ------------------------------------------------------------------ header bar (segmented filter)
  let bar: any = null
  const clearBar = (): void => {
    if (bar) bar.remove()
    bar = null
    signature = ''
    doc.querySelectorAll('[data-ytmd-seg]').forEach((n) => n.removeAttribute('data-ytmd-seg'))
  }
  const send = (action: string): void => {
    try {
      w.dispatchEvent(new CustomEvent(ACTION_EVENT, { detail: action }))
    } catch {
      /* page is going away */
    }
  }
  const segment = (label: string, selected: boolean, onClick: () => void): any => {
    const b = doc.createElement('button')
    b.type = 'button'
    b.className = 'ytmd-seg' + (selected ? ' on' : '')
    b.textContent = label
    b.setAttribute('role', 'tab')
    b.setAttribute('aria-selected', selected ? 'true' : 'false')
    b.addEventListener('click', onClick)
    return b
  }
  const syncBar = (): void => {
    if (!cfg.revamp || !inLibrary()) return clearBar()
    const chips = chipsOf()
    const cloud = chips.length ? chips[0].closest('ytmusic-chip-cloud-renderer') : null
    const header = cloud && cloud.parentElement
    if (!header) return // not rendered yet: the native chips stay visible until our bar can replace them
    const selectedIndex = chips.findIndex(chipSelected)
    const sig = [path(), selectedIndex, playlistCount, cfg.recap ? 'r' : '', chips.map(chipText).join('|')].join('~')
    if (bar && bar.isConnected && sig === signature) return
    signature = sig

    if (!bar) {
      bar = doc.createElement('div')
      bar.id = 'ytmd-lib-bar'
    }
    bar.textContent = ''

    const head = doc.createElement('div')
    head.className = 'ytmd-lib-head'
    const title = doc.createElement('div')
    title.className = 'ytmd-lib-title'
    const entry = libraryEntries()[0]
    const label = entry && entry.querySelector('.title') ? String(entry.querySelector('.title').textContent || '').trim() : ''
    title.textContent = label || 'Library'
    const sub = doc.createElement('div')
    sub.className = 'ytmd-lib-sub'
    sub.textContent = playlistCount > 0 ? (playlistCount === 1 ? '1 playlist' : playlistCount + ' playlists') : ''
    head.append(title, sub)
    bar.appendChild(head)

    const seg = doc.createElement('div')
    seg.className = 'ytmd-lib-seg'
    seg.setAttribute('role', 'tablist')
    seg.appendChild(
      segment('All', selectedIndex < 0, () => {
        if (selectedIndex < 0) return
        navigateTo(LANDING)
      })
    )
    chips.forEach((chip, i) => {
      seg.appendChild(
        segment(chipText(chip), i === selectedIndex, () => {
          if (i === selectedIndex) return // clicking the active chip would make YouTube Music clear it: that is what "All" is for
          const a = chip.querySelector('a') || chip
          a.click()
        })
      )
    })
    bar.appendChild(seg)

    if (cfg.recap) {
      const r = doc.createElement('button')
      r.type = 'button'
      r.className = 'ytmd-lib-recap'
      r.title = 'Your listening recap: top songs, artists, minutes and streaks'
      r.textContent = 'Recap'
      r.addEventListener('click', () => send('recap'))
      bar.appendChild(r)
    }

    if (bar.parentElement !== header || header.firstChild !== bar) header.insertBefore(bar, header.firstChild)
    header.setAttribute('data-ytmd-seg', '')
  }

  // ------------------------------------------------------------------ orchestration
  const scheduleSync = (): void => {
    if (syncTimer) return
    syncTimer = w.setTimeout(() => {
      syncTimer = null
      guarded(() => {
        syncSidebar()
        syncBar()
        if (pendingApply && !applyTimer) clickPlaylists()
      })
    }, 120)
  }
  /** Watches for the chips / sidebar to appear after a navigation. Bounded: it disconnects after 8 s. */
  function watch(): void {
    if (observer) return
    const target = doc.querySelector('ytmusic-app') || doc.documentElement
    if (!target) return
    observer = new MutationObserver(scheduleSync)
    observer.observe(target, { childList: true, subtree: true })
    watchTimer = w.setTimeout(() => {
      watchTimer = null
      stopWatch()
      pendingApply = false // gave up: the page never showed the chips
    }, 8000)
  }

  const onEvent = (event: LibraryEvent): void => {
    const r = step(visit, event, cfg.defaultToPlaylists)
    visit = r.state
    if (r.apply) applyPlaylists()
  }
  const onNavigate = (): void => {
    guarded(() => {
      stopWatch()
      // A finished navigation (including the one our own chip click caused) ends a pending fallback. An apply that is
      // still waiting for its chips on the same unfiltered page (a repeated finish event) is kept.
      const waiting = pendingApply && /^\/library\/?$/i.test(path())
      cancelApply()
      onEvent({ type: 'navigate', path: path() })
      if (waiting && inLibrary() && !pendingApply) applyPlaylists()
      if (!inLibrary()) {
        clearBar()
        syncSidebar()
        return
      }
      syncSidebar()
      syncBar()
      watch() // chips may still be loading
    })
  }

  /**
   * The user's clicks only (our own programmatic chip click is flagged and skipped). A chip or an "All" / segment button =
   * the user picked a view; the sidebar Library entry = open the Library afresh.
   */
  const onClick = (e: Event): void => {
    if (selfClick) return
    guarded(() => {
      const t = e.target as any
      if (!t || typeof t.closest !== 'function') return
      if (t.closest('ytmusic-chip-cloud-chip-renderer, .ytmd-lib-seg')) {
        cancelApply()
        onEvent({ type: 'user-choice' })
      } else if (t.closest('ytmusic-guide-entry-renderer[data-ytmd-lib]')) {
        onEvent({ type: 'reopen', path: path() })
      }
    })
  }

  doc.addEventListener('click', onClick, true)
  doc.addEventListener('yt-navigate-finish', onNavigate)
  // The playlist list in the sidebar arrives some time after the page: a few bounded re-checks, never a loop.
  for (const ms of [1500, 4000, 9000]) later(() => scheduleSync(), ms)
  onNavigate()

  w.__ytmdLibrary = {
    setConfig(next: Partial<LibraryConfig>): void {
      const before = cfg.revamp
      cfg = {
        defaultToPlaylists: next.defaultToPlaylists === undefined ? cfg.defaultToPlaylists : !!next.defaultToPlaylists,
        revamp: next.revamp === undefined ? cfg.revamp : !!next.revamp,
        recap: next.recap === undefined ? cfg.recap : !!next.recap
      }
      doc.documentElement.toggleAttribute('data-ytmd-lib-ui', cfg.revamp)
      if (!cfg.revamp && before) {
        clearBar()
        clearSidebar()
      }
      signature = ''
      guarded(() => {
        syncSidebar()
        syncBar()
      })
    },
    destroy(): void {
      doc.removeEventListener('click', onClick, true)
      doc.removeEventListener('yt-navigate-finish', onNavigate)
      stopWatch()
      cancelApply()
      if (syncTimer) w.clearTimeout(syncTimer)
      for (const t of timers) w.clearTimeout(t)
      timers.length = 0
      clearBar()
      clearSidebar()
      doc.documentElement.removeAttribute('data-ytmd-lib-ui')
      delete w.__ytmdLibrary
    }
  }
  doc.documentElement.setAttribute('data-ytmd-lib-ui', '')
}
