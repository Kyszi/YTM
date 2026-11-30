import { useEffect, useRef, useState } from 'react'
import { GRADIENTS, THEMES, sanitizeAppearance } from '../../shared/themes'
import type { AppearanceSettings, BackgroundMode, ThemeMode } from '../../shared/themes'
import { usePlugins } from '../hooks/useYtmd'
import { Btn, Section, Slider, Switch } from './controls'

const ID = 'appearance'
const MODES: { id: BackgroundMode; label: string; hint: string }[] = [
  { id: 'theme', label: 'Theme', hint: "The theme's own backdrop" },
  { id: 'gradient', label: 'Gradient', hint: 'Animated or static dark gradients' },
  { id: 'album', label: 'Album art', hint: 'Blurred live cover art' },
  { id: 'image', label: 'My image / GIF', hint: 'Upload your own' }
]

const THEME_CHOICES: { id: ThemeMode; label: string; hint: string }[] = [
  { id: 'album', label: 'Dynamic Album Color', hint: 'Colors follow the cover art in real time' },
  { id: 'oled', label: 'Pure OLED Black', hint: 'True #000 surfaces, maximum contrast' },
  { id: 'classic', label: 'Classic YTM Dark', hint: "YouTube Music's own dark palette" },
  { id: 'custom', label: 'Custom theme', hint: 'Pick any theme from the list below' }
]

const SIDEBAR_TOGGLES: { key: 'hideUpgrade' | 'hideSamples' | 'hideExplore' | 'hidePodcasts' | 'compactSidebar'; label: string }[] = [
  { key: 'hideUpgrade', label: 'Hide Upgrade button & promos' },
  { key: 'hideSamples', label: 'Hide Samples' },
  { key: 'hideExplore', label: 'Hide Explore' },
  { key: 'hidePodcasts', label: 'Hide Podcasts' },
  { key: 'compactSidebar', label: 'Compact sidebar' }
]

const set = (patch: Record<string, string | number | boolean>): void => void window.ytmd.plugins.setSettings(ID, patch)

function CssEditor({ value }: { value: string }): React.JSX.Element {
  const [text, setText] = useState(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => setText(value), [value])
  return (
    <textarea
      value={text}
      spellCheck={false}
      aria-label="Custom CSS"
      placeholder={'/* Your CSS is applied live to YouTube Music.\n   Press F12 in the main window to find selectors. */\nytmusic-player-bar { --ytmd-accent: #00e5a0; }'}
      className="h-48 w-full resize-y rounded-lg border border-line bg-bg p-3 font-mono text-[12px] leading-relaxed text-fg outline-none focus:border-accent"
      onChange={(e) => {
        setText(e.target.value)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => set({ customCss: e.target.value }), 500)
      }}
    />
  )
}

export function AppearanceTab(): React.JSX.Element {
  const { plugins } = usePlugins()
  const plugin = plugins.find((p) => p.id === ID)
  if (!plugin) return <div />
  const s: AppearanceSettings = sanitizeAppearance(plugin.settings)

  return (
    <div className="space-y-4">
      <Section
        title="Appearance & Themes"
        description="Changes apply instantly. Everything is stored locally; custom images are copied into this app's own folder."
      >
        <Switch checked={plugin.enabled} label="Enable appearance plugin" onChange={(v) => void window.ytmd.plugins.setEnabled(ID, v)} />
      </Section>

      <fieldset disabled={!plugin.enabled} className={`space-y-4 ${plugin.enabled ? '' : 'pointer-events-none opacity-40'}`}>
        <div>
          <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-muted">Theme mode</h3>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {THEME_CHOICES.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={s.mode === m.id}
                onClick={() => set({ mode: m.id })}
                className={`rounded-xl border p-3 text-left transition ${s.mode === m.id ? 'border-accent bg-accent/10 ring-2 ring-accent/30' : 'border-line bg-panel hover:border-muted'}`}
              >
                <div className="font-semibold">{m.label}</div>
                <div className="text-[11px] leading-snug text-muted">{m.hint}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-3 rounded-xl border border-line bg-panel p-4">
          <div>
            <div>Accent color</div>
            <div className="text-[11px] text-muted">Overrides the theme / album accent everywhere (progress bar, highlights, glow).</div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Accent color"
              value={s.accent || '#ff3d5a'}
              onChange={(e) => set({ accent: e.target.value })}
              className="h-8 w-12 cursor-pointer rounded-md border border-line bg-transparent p-0.5"
            />
            <Btn disabled={!s.accent} onClick={() => set({ accent: '' })}>
              Auto
            </Btn>
          </div>
          <div>
            <div>Player bar</div>
            <div className="text-[11px] text-muted">Floating frosted glass, or the classic docked bar.</div>
          </div>
          <div className="flex gap-2">
            <Btn active={s.playerBar === 'glass'} onClick={() => set({ playerBar: 'glass' })}>
              Floating glass
            </Btn>
            <Btn active={s.playerBar === 'docked'} onClick={() => set({ playerBar: 'docked' })}>
              Docked
            </Btn>
          </div>
          <div>
            <div>Font scale</div>
            <div className="text-[11px] text-muted">Scales all text on YouTube Music (90–125%).</div>
          </div>
          <Slider label="Font scale" value={s.fontScale} min={90} max={125} step={5} unit="%" onCommit={(v) => set({ fontScale: v })} />
        </div>

        <div className="rounded-xl border border-line bg-panel p-4">
          <div className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-muted">Sidebar</div>
          <div className="grid grid-cols-1 gap-x-8 gap-y-2 md:grid-cols-2">
            {SIDEBAR_TOGGLES.map((t) => (
              <label key={t.key} className="flex items-center justify-between gap-3">
                <span>{t.label}</span>
                <Switch checked={Boolean(s[t.key])} label={t.label} onChange={(v) => set({ [t.key]: v })} />
              </label>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted">Hidden entries are only removed from view, never from your account.</p>
        </div>

        <div className={s.mode === 'custom' ? '' : 'opacity-50'}>
          <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-muted">
            Theme {s.mode !== 'custom' && <span className="font-normal normal-case">(pick “Custom theme” above to use these)</span>}
          </h3>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {THEMES.map((t) => {
              const selected = t.id === s.theme
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => set({ theme: t.id, mode: 'custom' })}
                  className={`group overflow-hidden rounded-xl border text-left transition ${
                    selected ? 'border-accent ring-2 ring-accent/40' : 'border-line hover:border-muted'
                  }`}
                >
                  <div
                    className="h-16"
                    style={{ background: `linear-gradient(120deg, ${t.swatch[0]} 0%, ${t.swatch[1]} 55%, ${t.swatch[2]} 100%)` }}
                  />
                  <div className="bg-panel p-2.5">
                    <div className="font-semibold">{t.name}</div>
                    <div className="line-clamp-2 text-[11px] leading-snug text-muted">{t.description}</div>
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-muted">Background</h3>
          <div className="flex flex-wrap gap-2">
            {MODES.map((m) => (
              <Btn key={m.id} active={s.background === m.id} title={m.hint} onClick={() => set({ background: m.id })}>
                {m.label}
              </Btn>
            ))}
          </div>

          {s.background === 'gradient' && (
            <div className="mt-3 flex flex-wrap gap-2">
              {GRADIENTS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={g.id === s.gradient}
                  title={g.name}
                  onClick={() => set({ gradient: g.id })}
                  className={`h-14 w-24 overflow-hidden rounded-lg border text-[11px] ${g.id === s.gradient ? 'border-accent ring-2 ring-accent/40' : 'border-line'}`}
                  style={{ background: g.css }}
                >
                  <span className="block bg-black/55 px-1 py-0.5 text-left">{g.name.replace(' (animated)', '')}</span>
                </button>
              ))}
            </div>
          )}

          {s.background === 'image' && (
            <div className="mt-3 flex items-center gap-3 rounded-lg border border-line bg-panel p-3">
              <div className="grid h-16 w-28 shrink-0 place-items-center overflow-hidden rounded-md bg-bg text-[11px] text-muted">
                {s.imageFile ? (
                  <img src={`app-asset://backgrounds/${encodeURIComponent(s.imageFile)}`} alt="Current background" className="h-full w-full object-cover" />
                ) : (
                  'No image yet'
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Btn onClick={() => void window.ytmd.plugins.runAction(ID, 'choose-image')}>Choose image / GIF…</Btn>
                {s.imageFile && <Btn onClick={() => void window.ytmd.plugins.runAction(ID, 'remove-image')}>Remove</Btn>}
                <Btn onClick={() => void window.ytmd.plugins.runAction(ID, 'open-folder')}>Open folder</Btn>
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-3 rounded-xl border border-line bg-panel p-4">
          <div>
            <div>Background blur</div>
            <div className="text-[11px] text-muted">Softens album art / images (0–40 px)</div>
          </div>
          <Slider label="Background blur" value={s.blur} min={0} max={40} unit=" px" onCommit={(v) => set({ blur: v })} />
          <div>
            <div>Dim / overlay</div>
            <div className="text-[11px] text-muted">Darkens the backdrop so text stays sharp (0–90%)</div>
          </div>
          <Slider label="Dim overlay" value={s.dim} min={0} max={90} unit="%" onCommit={(v) => set({ dim: v })} />
          <div>
            <div>UI glass transparency</div>
            <div className="text-[11px] text-muted">How see-through bars and panels are</div>
          </div>
          <Slider label="UI glass transparency" value={s.glass} min={0} max={100} unit="%" onCommit={(v) => set({ glass: v })} />
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[12px] font-semibold uppercase tracking-wider text-muted">Custom CSS</h3>
            <Btn onClick={() => void window.ytmd.plugins.runAction(ID, 'reset')}>Reset appearance</Btn>
          </div>
          <CssEditor value={s.customCss} />
          <p className="mt-1 text-[11px] text-muted">
            Theme variables you can use: <code>--ytmd-bg-base</code>, <code>--ytmd-bg-surface</code>, <code>--ytmd-bg-elevated</code>,{' '}
            <code>--ytmd-bg-gradient</code>, <code>--ytmd-accent</code>, <code>--ytmd-accent-soft</code>, <code>--ytmd-accent-glow</code>,{' '}
            <code>--ytmd-border</code>, <code>--ytmd-text-primary</code>, <code>--ytmd-text-muted</code>.
          </p>
        </div>
      </fieldset>
    </div>
  )
}
