import { execInPage, iife, whenYtmSettled } from '../../main/page-injector'
import type { PluginDefinition } from '../types'
import { audioGraphBridge } from '../audio-graph/inject'

export const visualizerPlugin: PluginDefinition = {
  id: 'visualizer',
  name: 'Audio Visualizer',
  description: 'Real-time frequency bars or a smooth wave above the player bar, tinted with your theme accent; optionally behind the lyrics.',
  defaultEnabled: false,
  defaults: { style: 'bars', opacity: 55, inLyrics: true },
  fields: [
    {
      type: 'select',
      key: 'style',
      label: 'Style',
      options: [
        { value: 'bars', label: 'Frequency bars' },
        { value: 'wave', label: 'Smooth wave' }
      ]
    },
    { type: 'range', key: 'opacity', label: 'Intensity', min: 10, max: 100, step: 5, unit: '%' },
    { type: 'boolean', key: 'inLyrics', label: 'Also show in the lyrics view' }
  ],

  start(ctx) {
    const { windows } = ctx.services

    const push = (): void => {
      const wc = windows.ytmContents()
      if (!wc) return
      const s = ctx.settings.get()
      const config = {
        enabled: true,
        stream: Boolean(s.inLyrics) && windows.isLyricsOpen(),
        style: String(s.style),
        opacity: Number(s.opacity) / 100
      }
      execInPage(wc, `${iife(audioGraphBridge)} window.__ytmdAudio.setViz(${JSON.stringify(config)});`)
    }

    const stopReady = whenYtmSettled(windows, push)
    const stopVisibility = windows.onLyricsVisibility(push)
    ctx.settings.onChange(push)
    ctx.registerCommands([
      {
        id: 'visualizer:style',
        group: 'Visualizer',
        title: 'Visualizer: switch bars / wave',
        run: () => ctx.settings.set({ style: ctx.settings.get().style === 'bars' ? 'wave' : 'bars' })
      }
    ])

    return () => {
      stopReady()
      stopVisibility()
      const wc = windows.ytmContents()
      if (wc) execInPage(wc, 'window.__ytmdAudio && window.__ytmdAudio.setViz({ enabled: false, stream: false })')
    }
  }
}
