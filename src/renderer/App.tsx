import { Suspense, lazy, useEffect, useState } from 'react'

// One bundle per window type. The title bar (always running) no longer parses the Settings UI, the lyrics view and
// the equalizer panel it never shows; each window loads only its own code.
const SettingsModal = lazy(() => import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })))
const MiniPlayer = lazy(() => import('./components/MiniPlayer').then((m) => ({ default: m.MiniPlayer })))
const LyricsView = lazy(() => import('./components/LyricsView').then((m) => ({ default: m.LyricsView })))
const CommandPalette = lazy(() => import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })))
const Recap = lazy(() => import('./components/Recap').then((m) => ({ default: m.Recap })))
const Popover = lazy(() => import('./components/Popover').then((m) => ({ default: m.Popover })))

function useRoute(): string {
  const read = (): string => window.location.hash.replace(/^#\/?/, '') || 'titlebar'
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onHash = (): void => setRoute(read())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  return route
}

/** Applies the active theme's CSS variables (set by the main process) to this window. */
function useThemeVars(): void {
  useEffect(() => {
    const root = document.documentElement
    let applied: string[] = []
    const apply = (vars: Record<string, string>): void => {
      for (const k of applied) if (!(k in vars)) root.style.removeProperty(k)
      for (const [k, v] of Object.entries(vars)) {
        if (/^--ytmd-[a-z0-9-]+$/.test(k)) root.style.setProperty(k, v)
      }
      applied = Object.keys(vars)
    }
    void window.ytmd.appearance.getVars().then(apply)
    return window.ytmd.appearance.onVars(apply)
  }, [])
}

/**
 * The Electron app loads the title bar as its own page without React (titlebar.html / titlebar.ts). A host that still
 * opens index.html#/titlebar gets the same title bar: the page builds it into this element on its own.
 */
function TitlebarHost(): React.JSX.Element {
  useEffect(() => {
    void import('./titlebar')
  }, [])
  return <div id="titlebar-root" className="h-full" />
}

export function App(): React.JSX.Element {
  const route = useRoute()
  useThemeVars()
  useEffect(() => {
    document.body.classList.toggle('opaque', route !== 'settings' && route !== 'palette' && route !== 'popover' && route !== 'recap')
  }, [route])

  const page = (node: React.JSX.Element): React.JSX.Element => <Suspense fallback={null}>{node}</Suspense>
  if (route === 'settings') return page(<SettingsModal />)
  if (route === 'mini') return page(<MiniPlayer />)
  if (route === 'lyrics') return page(<LyricsView />)
  if (route === 'palette') return page(<CommandPalette />)
  if (route === 'popover') return page(<Popover />)
  if (route === 'recap') return page(<Recap />)
  return <TitlebarHost />
}
