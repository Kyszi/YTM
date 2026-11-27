import { net, protocol } from 'electron'
import type { Session } from 'electron'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hasAllowedImageExtension, parseAssetUrl, resolveInside } from './validators'

export const BACKGROUNDS_DIR_NAME = 'backgrounds'

export function backgroundsDir(userDataPath: string): string {
  return join(userDataPath, BACKGROUNDS_DIR_NAME)
}

/**
 * Must run BEFORE app 'ready'. `app-asset://` serves user-chosen background images from
 * userData/backgrounds to our own UI and to the YouTube Music page. `bypassCSP` is needed so
 * the page's CSP doesn't block the images; it is safe because the handler below can only ever
 * return image files from that one folder.
 */
export function registerAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'app-asset',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true }
    }
  ])
}

/**
 * Call after 'ready', once per session that needs it (our UI uses the default session, the
 * YouTube view uses persist:ytm). Hardened file serving: single sanitized segment, image
 * extensions only, no symlinks.
 */
export function registerAssetProtocol(userDataPath: string, sessions: Session[]): void {
  const root = backgroundsDir(userDataPath)
  for (const ses of sessions) {
    ses.protocol.handle('app-asset', (request) => serveAsset(root, request.url))
  }
}

function serveAsset(root: string, url: string): Promise<Response> | Response {
  const name = parseAssetUrl(url)
  if (!name || !hasAllowedImageExtension(name)) return new Response('Bad request', { status: 400 })
  const file = resolveInside(root, name)
  if (!file) return new Response('Forbidden', { status: 403 })
  try {
    const st = lstatSync(file)
    if (!st.isFile() || st.isSymbolicLink() || st.size > 50 * 1024 * 1024) return new Response('Not found', { status: 404 })
  } catch {
    return new Response('Not found', { status: 404 })
  }
  return net.fetch(pathToFileURL(file).toString())
}
