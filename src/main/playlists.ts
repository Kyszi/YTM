import type { WindowManager } from './windows/window-manager'
import { READ_PLAYLISTS_SCRIPT, navigateScript, parsePlaylists, watchPlaylistEndpoint } from '../shared/palette'

/** The signed-in user's playlists as listed in the YouTube Music sidebar (validated; the page is untrusted). */
export async function readLibraryPlaylists(windows: WindowManager): Promise<{ id: string; title: string }[]> {
  const wc = windows.ytmContents()
  if (!wc || wc.isDestroyed() || wc.isLoading()) return []
  const raw = await wc.executeJavaScript(READ_PLAYLISTS_SCRIPT, true).catch(() => '[]')
  // The sidebar uses browse ids ("VL" + playlist id); API clients only ever see the playlist id.
  return parsePlaylists(raw).map((p) => ({ id: p.browseId.slice(2), title: p.title }))
}

/** Starts a playlist inside the page (single-page navigation: no reload). Resolves false when it could not. */
export async function playLibraryPlaylist(windows: WindowManager, playlistId: string): Promise<boolean> {
  const wc = windows.ytmContents()
  const endpoint = watchPlaylistEndpoint(playlistId)
  if (!wc || wc.isDestroyed() || !endpoint) return false
  return wc.executeJavaScript(navigateScript(endpoint), true).then((ok) => ok === true, () => false)
}
