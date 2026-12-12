import type { WebContents } from 'electron'
import { execInPage, whenYtmReady } from '../../main/page-injector'
import { isYtmUrl } from '../../main/session/navigation-guard'
import { libraryFilterStep } from '../../shared/library-filter'
import type { PluginDefinition } from '../types'
import { LIBRARY_CSS } from './css'
import { libraryBridge } from './inject'

export const libraryPlugin: PluginDefinition = {
  id: 'library',
  name: 'Library',
  description:
    'Opens your Library on Playlists instead of the mixed grid, and gives the Library button and header a cleaner look: a clear active state, a playlist count, and a segmented filter bar with an explicit "All" next to Playlists. Switch to All, Songs, Albums, Artists or Podcasts at any time and the app leaves your choice alone for that visit.',
  defaultEnabled: true,
  defaults: { defaultToPlaylists: true, revamp: true },
  fields: [
    {
      type: 'boolean',
      key: 'defaultToPlaylists',
      label: 'Default Library to Playlists',
      description: 'Applied once each time you open the Library. Picking another view yourself (including "All") is never overridden during that visit.'
    },
    { type: 'boolean', key: 'revamp', label: 'Revamped Library button and header', description: 'Active-state sidebar button, playlist count and the segmented filter bar. Off leaves YouTube Music\'s own look.' }
  ],

  start(ctx) {
    const { windows, plugins } = ctx.services
    let cssKey: string | null = null

    const config = (): string => {
      const s = ctx.settings.get()
      return JSON.stringify({
        defaultToPlaylists: s.defaultToPlaylists !== false,
        revamp: s.revamp !== false,
        // The Recap button is only offered while the Listening Stats plugin is on (it also pushes this itself when toggled).
        recap: plugins.list().some((p) => p.id === 'listening-stats' && p.enabled)
      })
    }

    /** Idempotent: a second call only re-applies the configuration. */
    const install = (wc: WebContents): void => {
      if (wc.isDestroyed() || !isYtmUrl(wc.getURL())) return
      execInPage(wc, `window.__ytmdLibrary || (${libraryBridge.toString()})(${libraryFilterStep.toString()}); window.__ytmdLibrary && window.__ytmdLibrary.setConfig(${config()});`)
    }

    // One injection after each full page load. Single-page navigations are seen by the bridge itself (yt-navigate-finish),
    // so there is no timer and no re-injection here.
    const stopReady = whenYtmReady(windows, (wc) => {
      cssKey = null
      void wc
        .insertCSS(LIBRARY_CSS)
        .catch(() => null)
        .then((key) => {
          cssKey = key
          install(wc)
        })
    })
    ctx.settings.onChange(() => {
      const wc = windows.ytmContents()
      if (wc && !wc.isDestroyed()) execInPage(wc, `window.__ytmdLibrary && window.__ytmdLibrary.setConfig(${config()});`)
    })

    return async () => {
      stopReady()
      const wc = windows.ytmContents()
      if (wc && !wc.isDestroyed()) {
        if (cssKey) await wc.removeInsertedCSS(cssKey).catch(() => undefined)
        execInPage(wc, 'window.__ytmdLibrary && window.__ytmdLibrary.destroy();')
      }
    }
  }
}
