import { execInPage, iife, whenYtmSettled } from '../../main/page-injector'
import type { SettingField } from '../../shared/types'
import type { PluginDefinition, PluginSettings } from '../types'
import { audioGraphBridge } from '../audio-graph/inject'
import { BAND_LABELS, EQ_PRESETS, bandKeys, bandsOf, matchesPreset, presetPatch } from './presets'

export { BAND_LABELS, EQ_PRESETS }

const defaults: PluginSettings = { preset: 'flat', bassBoost: 0, boost: 100 }
bandKeys.forEach((k) => (defaults[k] = 0))

const fields: SettingField[] = [
  {
    type: 'select',
    key: 'preset',
    label: 'Preset',
    options: [
      ...Object.entries(EQ_PRESETS).map(([value, p]) => ({ value, label: p.label })),
      { value: 'custom', label: 'Custom' }
    ]
  },
  { type: 'range', key: 'bassBoost', label: 'Bass boost', min: 0, max: 12, step: 0.5, unit: ' dB' },
  { type: 'range', key: 'boost', label: 'Volume booster', description: 'Above 100% is limited to avoid clipping.', min: 100, max: 300, step: 5, unit: '%' },
  { type: 'section', key: 'bands-section', label: '10-band equalizer' },
  ...BAND_LABELS.map(
    (label, i): SettingField => ({ type: 'range', key: bandKeys[i], label, min: -12, max: 12, step: 0.5, unit: ' dB' })
  )
]

export const equalizerPlugin: PluginDefinition = {
  id: 'equalizer',
  name: 'Equalizer & Volume Booster',
  description: '10-band Web Audio equalizer, bass boost presets and a limited volume booster.',
  defaultEnabled: false,
  defaults,
  fields,

  start(ctx) {
    const { windows } = ctx.services

    const config = (s: PluginSettings, enabled: boolean): string =>
      JSON.stringify({ enabled, gains: bandsOf(s), bassBoost: Number(s.bassBoost), boost: Number(s.boost) })

    const push = (enabled = true): void => {
      const wc = windows.ytmContents()
      if (!wc) return
      execInPage(wc, `${iife(audioGraphBridge)} window.__ytmdAudio.setEq(${config(ctx.settings.get(), enabled)});`)
    }

    const stopReady = whenYtmSettled(windows, () => push())

    ctx.registerCommands(
      Object.entries(EQ_PRESETS).map(([id, p]) => ({
        id: `eq:preset:${id}`,
        group: 'Equalizer',
        title: `Equalizer: ${p.label}`,
        keywords: 'eq bass treble sound preset',
        run: () => ctx.settings.set({ preset: id })
      }))
    )

    ctx.settings.onChange((next, prev) => {
      if (next.preset !== prev.preset && next.preset !== 'custom') {
        const patch = presetPatch(String(next.preset))
        if (patch) {
          ctx.settings.set(patch) // re-enters this callback with matching values
          return
        }
      }
      const preset = EQ_PRESETS[String(next.preset)]
      if (preset && !matchesPreset(next, preset)) {
        ctx.settings.set({ preset: 'custom' })
        return
      }
      push()
    })

    return () => {
      stopReady()
      const wc = windows.ytmContents()
      if (wc) execInPage(wc, `window.__ytmdAudio && window.__ytmdAudio.setEq(${config(ctx.settings.get(), false)});`)
    }
  }
}
