/**
 * Pure pieces of the command palette's "jump to" actions: which YouTube Music pages it can open, the
 * script that opens them without reloading the page (playback keeps going), and argument cleaning.
 */

export interface NavTarget {
  id: string
  title: string
  keywords: string
  /** YouTube Music browse id of the page. */
  browseId: string
}

export const NAV_TARGETS: NavTarget[] = [
  { id: 'nav:home', title: 'Go to Home', keywords: 'start recommendations', browseId: 'FEmusic_home' },
  { id: 'nav:explore', title: 'Go to Explore', keywords: 'new releases charts moods genres', browseId: 'FEmusic_explore' },
  { id: 'nav:library', title: 'Go to Library', keywords: 'my music saved', browseId: 'FEmusic_library_landing' },
  { id: 'nav:playlists', title: 'Go to my Playlists', keywords: 'library mixes', browseId: 'FEmusic_liked_playlists' },
  { id: 'nav:liked', title: 'Go to Liked songs', keywords: 'favorites thumbs up hearts', browseId: 'VLLM' },
  { id: 'nav:history', title: 'Go to History', keywords: 'recent played listened', browseId: 'FEmusic_history' }
]

const BROWSE_ID = /^[A-Za-z0-9_-]{2,60}$/

export type NavEndpoint =
  | { browseEndpoint: { browseId: string } }
  | { searchEndpoint: { query: string } }
  | { watchPlaylistEndpoint: { playlistId: string } }
  | { watchEndpoint: { videoId: string } }

/** Search text from the palette: control characters stripped, trimmed, 1..120 chars, or null. */
export function sanitizePaletteArg(arg: unknown): string | null {
  if (typeof arg !== 'string') return null
  const text = arg.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
  return text ? text : null
}

export function browseEndpoint(browseId: string): NavEndpoint | null {
  return BROWSE_ID.test(browseId) ? { browseEndpoint: { browseId } } : null
}

/** Starts playing a playlist (what the playlist page's own Play button does). `id` is a playlist id, not a browse id. */
export function watchPlaylistEndpoint(playlistId: string): NavEndpoint | null {
  return BROWSE_ID.test(playlistId) ? { watchPlaylistEndpoint: { playlistId } } : null
}

/** Starts one track (what its Play button does). */
export function watchEndpoint(videoId: string): NavEndpoint | null {
  return /^[\w-]{6,20}$/.test(videoId) ? { watchEndpoint: { videoId } } : null
}

export function searchEndpoint(query: unknown): NavEndpoint | null {
  const q = sanitizePaletteArg(query)
  return q ? { searchEndpoint: { query: q } } : null
}

/**
 * JavaScript for the YouTube Music page that navigates inside the single-page app (YouTube's own
 * `yt-navigate` event), so the <video> element and the current song are untouched. The endpoint is
 * serialized with JSON, never concatenated as text.
 */
export function navigateScript(endpoint: NavEndpoint): string {
  return `(() => {
  const app = document.querySelector('ytmusic-app');
  if (!app) return false;
  app.dispatchEvent(new CustomEvent('yt-navigate', { detail: { endpoint: ${JSON.stringify(endpoint)} }, bubbles: true, composed: true }));
  return true;
})()`
}

// ------------------------------------------------ data scraped from the (untrusted) page

const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''

export interface PlaylistEntry {
  browseId: string
  title: string
}

/** JavaScript for the YouTube Music page: the user's playlists as listed in the sidebar (JSON string). */
export const READ_PLAYLISTS_SCRIPT = `(() => {
  const out = [];
  document.querySelectorAll('ytmusic-guide-entry-renderer').forEach((entry) => {
    try {
      const ep = entry.data && entry.data.navigationEndpoint && entry.data.navigationEndpoint.browseEndpoint;
      const id = ep && ep.browseId;
      if (typeof id !== 'string' || id.indexOf('VL') !== 0 || id === 'VLLM') return;
      const title = (entry.textContent || '').replace(/\\s+/g, ' ').trim();
      if (title) out.push({ browseId: id, title: title.slice(0, 100) });
    } catch (e) {}
  });
  return JSON.stringify(out.slice(0, 80));
})()`

/** Validates the sidebar playlist list that came out of the page: strict ids, clean titles, no duplicates, max 60. */
export function parsePlaylists(json: unknown): PlaylistEntry[] {
  if (typeof json !== 'string' || json.length > 40_000) return []
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: PlaylistEntry[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const { browseId, title } = item as { browseId?: unknown; title?: unknown }
    const id = typeof browseId === 'string' && BROWSE_ID.test(browseId) && browseId.startsWith('VL') ? browseId : ''
    const name = clean(title, 100)
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    out.push({ browseId: id, title: name })
    if (out.length >= 60) break
  }
  return out
}

export interface AudioOutput {
  id: string
  label: string
}

/** Chromium device ids are hex hashes plus the literals "default" / "communications". */
const DEVICE_ID = /^[A-Za-z0-9_+=/.:-]{1,200}$/

export function isDeviceId(v: unknown): v is string {
  return typeof v === 'string' && DEVICE_ID.test(v)
}

/** JavaScript for the YouTube Music page: output devices the browser can see (JSON string). */
export const READ_AUDIO_OUTPUTS_SCRIPT = `(() => {
  const enumerate = window.__ytmdEnumerateDevices || (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices && navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices));
  if (!enumerate) return '[]';
  return enumerate()
    .then((list) => JSON.stringify(list.filter((d) => d.kind === 'audiooutput').map((d) => ({ id: d.deviceId, label: d.label }))))
    .catch(() => '[]');
})()`

/** Validates the device list from the page. Labels are display text only; ids are charset-checked. */
export function parseAudioOutputs(json: unknown): AudioOutput[] {
  if (typeof json !== 'string' || json.length > 20_000) return []
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const out: AudioOutput[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const { id, label } = item as { id?: unknown; label?: unknown }
    if (!isDeviceId(id) || seen.has(id)) continue
    seen.add(id)
    out.push({ id, label: clean(label, 100) || (id === 'default' ? 'System default' : `Output device ${out.length + 1}`) })
    if (out.length >= 20) break
  }
  return out
}
