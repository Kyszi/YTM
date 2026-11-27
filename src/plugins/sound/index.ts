import { Notification, ipcMain } from 'electron'
import { execInPage, iife, whenYtmReady } from '../../main/page-injector'
import { IPC } from '../../shared/constants'
import { parsePageAction } from '../enhancements/actions'
import { READ_AUDIO_OUTPUTS_SCRIPT, parseAudioOutputs } from '../../shared/palette'
import { audioGraphBridge } from '../audio-graph/inject'
import type { PluginDefinition, PluginSettings } from '../types'
import { FADE_MAX, SPEED_MAX, SPEED_MIN, buildDynamics, buildPlayback } from './config'

const SPEEDS = [0.75, 1, 1.25, 1.5, 2]

export const soundPlugin: PluginDefinition = {
  id: 'sound',
  name: 'Sound & Playback',
  description:
    'Loudness normalizer / compressor, smooth fades between tracks, and playback speed with optional pitch change. Works through the same Web Audio graph as the Equalizer.',
  defaultEnabled: true,
  defaults: { normalize: false, fadeSeconds: 0, speed: 1, keepPitch: true, outputDevice: '', outputLabel: '' },
  fields: [
    {
      type: 'boolean',
      key: 'normalize',
      label: 'Loudness normalizer',
      description: 'Compresses the dynamic range so quiet and loud songs sit at a similar level.'
    },
    {
      type: 'range',
      key: 'fadeSeconds',
      label: 'Smooth transitions',
      description: 'Fade out the end and fade in the start of every song (0 = off). A true overlapping crossfade is not possible on a single player.',
      min: 0,
      max: FADE_MAX,
      step: 1,
      unit: ' s'
    },
    { type: 'range', key: 'speed', label: 'Playback speed', min: SPEED_MIN, max: SPEED_MAX, step: 0.05, unit: 'x' },
    { type: 'boolean', key: 'keepPitch', label: 'Keep original pitch', description: 'Off = pitch follows the speed (slower is deeper, faster is higher).' }
  ],

  start(ctx) {
    const { windows } = ctx.services

    const push = (): void => {
      const wc = windows.ytmContents()
      if (!wc || wc.isDestroyed()) return
      const s = ctx.settings.get()
      execInPage(
        wc,
        `${iife(audioGraphBridge)} window.__ytmdAudio.setDynamics(${JSON.stringify(buildDynamics(s))}); window.__ytmdAudio.setPlayback(${JSON.stringify(buildPlayback(s))});`
      )
    }

    // Remembered audio output (chosen from the palette): re-applied after every page load.
    const pushSink = (): void => {
      const wc = windows.ytmContents()
      if (!wc || wc.isDestroyed()) return
      const s = ctx.settings.get()
      const id = String(s.outputDevice ?? '')
      if (!id && !s.outputLabel) return
      execInPage(wc, `${iife(audioGraphBridge)} window.__ytmdAudio.setSink(${JSON.stringify(id)}, ${JSON.stringify(String(s.outputLabel ?? ''))});`)
    }

    const stopReady = whenYtmReady(windows, () => {
      push()
      pushSink()
    })
    ctx.settings.onChange((next, prev) => {
      push()
      if (next.outputDevice !== prev.outputDevice) pushSink()
    })

    // The page reports (through the whitelisted action channel) that the chosen output vanished and it fell back to the default.
    const onAction = (event: Electron.IpcMainEvent, value: unknown): void => {
      const wc = windows.ytmContents()
      if (!wc || event.sender !== wc || event.senderFrame !== wc.mainFrame || parsePageAction(value) !== 'sink-fallback') return
      if (!Notification.isSupported()) return
      const name = String(ctx.settings.get().outputLabel ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 80)
      new Notification({
        title: 'Audio device unavailable',
        body: `${name ? `“${name}”` : 'The selected audio device'} was disconnected. Playing on the system default instead; it switches back when the device returns.`,
        silent: true
      }).show()
    }
    ipcMain.on(IPC.ytmAction, onAction)

    // One palette entry per audio output. The list is read from the page whenever the palette opens.
    let deviceCommands: (() => void) | null = null
    const stopRefresh = ctx.services.commands.onBeforeList(async () => {
      const wc = windows.ytmContents()
      if (!wc || wc.isDestroyed() || wc.isLoading()) return
      const devices = parseAudioOutputs(await wc.executeJavaScript(READ_AUDIO_OUTPUTS_SCRIPT, true).catch(() => '[]'))
      const current = String(ctx.settings.get().outputDevice ?? '')
      deviceCommands?.()
      deviceCommands = ctx.services.commands.register(
        devices.map((d, i) => ({
          id: `audio:output:${i}`,
          group: 'Audio output',
          title: `Audio output: ${d.label}${d.id === current ? '  ✓' : ''}`,
          keywords: 'speakers headphones device sound switch cast bluetooth',
          run: () => set({ outputDevice: d.id, outputLabel: d.label })
        }))
      )
    })

    const set = (patch: PluginSettings): void => ctx.settings.set(patch)
    ctx.registerCommands([
      { id: 'sound:normalize', group: 'Sound', title: 'Sound: toggle loudness normalizer', keywords: 'volume leveling compressor', run: () => set({ normalize: ctx.settings.get().normalize !== true }) },
      ...SPEEDS.map((x) => ({
        id: `sound:speed:${x}`,
        group: 'Sound',
        title: `Playback speed: ${x}x`,
        keywords: 'rate tempo pitch',
        run: () => set({ speed: x })
      }))
    ])

    return () => {
      stopReady()
      stopRefresh()
      ipcMain.removeListener(IPC.ytmAction, onAction)
      deviceCommands?.()
      const wc = windows.ytmContents()
      if (wc && !wc.isDestroyed()) {
        execInPage(wc, 'window.__ytmdAudio && (window.__ytmdAudio.setDynamics({ normalize: false, fadeSeconds: 0 }), window.__ytmdAudio.setPlayback({ rate: 1, active: false }));')
      }
    }
  }
}
