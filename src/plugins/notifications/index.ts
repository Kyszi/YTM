import { BrowserWindow, Notification, nativeImage, net } from 'electron'
import type { NativeImage } from 'electron'
import { sanitizeImageUrl } from '../../main/security/validators'
import type { PluginDefinition } from '../types'
import { buildToast, shouldNotify } from './toast'

const MAX_ART_BYTES = 3_000_000

export const notificationsPlugin: PluginDefinition = {
  id: 'notifications',
  name: 'Track Change Notifications',
  description:
    'A native Windows notification with the cover art when a new song starts. By default only while this window is not focused. (Windows does not allow action buttons on Electron notifications, so use the media keys, hotkeys or mini player to skip or like.)',
  defaultEnabled: false,
  defaults: { whenFocused: false, showArt: true, silent: true },
  fields: [
    { type: 'boolean', key: 'whenFocused', label: 'Also notify while this window is focused' },
    { type: 'boolean', key: 'showArt', label: 'Show album art' },
    { type: 'boolean', key: 'silent', label: 'Silent (no notification sound)' }
  ],

  start(ctx) {
    const { store, windows } = ctx.services
    let lastVideoId = ''
    let timer: NodeJS.Timeout | null = null
    const artCache = new Map<string, NativeImage>()

    const fetchArt = async (url: string): Promise<NativeImage | undefined> => {
      const safe = sanitizeImageUrl(url)
      if (!safe) return undefined
      const hit = artCache.get(safe)
      if (hit) return hit
      try {
        const res = await net.fetch(safe, { signal: AbortSignal.timeout(5000) })
        if (!res.ok || Number(res.headers.get('content-length') ?? 0) > MAX_ART_BYTES) return undefined
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length > MAX_ART_BYTES) return undefined
        const img = nativeImage.createFromBuffer(buf)
        if (img.isEmpty()) return undefined
        artCache.set(safe, img)
        if (artCache.size > 10) artCache.delete(artCache.keys().next().value as string)
        return img
      } catch {
        return undefined
      }
    }

    const show = async (): Promise<void> => {
      const s = store.getState()
      const settings = ctx.settings.get()
      const focused = BrowserWindow.getAllWindows().some((w) => w.isFocused() && w === windows.mainWindow)
      if (!shouldNotify(s, { whenFocused: Boolean(settings.whenFocused), windowFocused: focused, lastVideoId })) return
      if (!Notification.isSupported()) return
      lastVideoId = s.videoId
      const { title, body } = buildToast(s)
      const icon = settings.showArt ? await fetchArt(s.artworkUrl) : undefined
      const toast = new Notification({ title, body, silent: settings.silent !== false, ...(icon ? { icon } : {}) })
      toast.on('click', () => windows.showMain())
      toast.show()
    }

    const unsubscribe = store.onChange(({ changed }) => {
      if (!changed.some((k) => k === 'videoId' || k === 'title' || k === 'isPlaying')) return
      // Title and cover arrive a moment after the video id changes.
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void show().catch((err) => ctx.log('toast failed', err)), 900)
    })

    return () => {
      unsubscribe()
      if (timer) clearTimeout(timer)
    }
  }
}
