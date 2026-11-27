import { useEffect, useMemo, useRef, useState } from 'react'
import { PANELS, SETTINGS_TABS, normalizeQuery, pluginsForTab, resolveTabRequest, searchSettings, tabOfPlugin } from '../../shared/settings-schema'
import type { SettingsTabId } from '../../shared/settings-schema'
import type { DeviceAuthConfig, DeviceCodeInfo, GeneralSettings, PluginInfo, SettingField, SettingValue, UpdateStatus } from '../../shared/types'
import { usePlugins } from '../hooks/useYtmd'
import { AppearanceTab } from './AppearanceTab'
import { Btn, Section, Switch } from './controls'
import { CloseIcon } from './icons'
import { SECRET_MASK } from '../../shared/secrets-mask'
import { ShortcutsTab } from './ShortcutsTab'
import { StreamDeckCard } from './StreamDeckCard'

function RangeField(props: {
  field: Extract<SettingField, { type: 'range' }>
  value: number
  onCommit: (v: number) => void
}): React.JSX.Element {
  const { field } = props
  const [local, setLocal] = useState(props.value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => setLocal(props.value), [props.value])
  const pct = ((local - field.min) / (field.max - field.min)) * 100
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        className="w-44"
        min={field.min}
        max={field.max}
        step={field.step ?? 1}
        value={local}
        aria-label={field.label}
        style={{ ['--fill' as string]: `${pct}%` }}
        onChange={(e) => {
          const v = Number(e.target.value)
          setLocal(v)
          if (timer.current) clearTimeout(timer.current)
          timer.current = setTimeout(() => props.onCommit(v), 120)
        }}
      />
      <span className="w-14 text-right tabular-nums text-muted">
        {local}
        {field.unit ?? ''}
      </span>
    </div>
  )
}

function TextField(props: {
  pluginId: string
  field: Extract<SettingField, { type: 'text' }>
  value: string
  onCommit: (v: string) => void
}): React.JSX.Element {
  const secret = props.field.secret === true
  // A secret arrives as a mask: the real value is fetched only when the user presses Show or Copy.
  const masked = secret && props.value === SECRET_MASK
  const [local, setLocal] = useState(props.value)
  const [revealed, setRevealed] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    setLocal(props.value)
    setRevealed(null)
  }, [props.value])

  const reveal = async (): Promise<string> => (masked ? await window.ytmd.plugins.revealSecret(props.pluginId, props.field.key) : props.value)

  return (
    <div className="flex items-center gap-2">
      <input
        type={secret && revealed === null ? 'password' : 'text'}
        value={local}
        placeholder={masked ? undefined : props.field.placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-label={props.field.label}
        className="w-56 rounded-md border border-line bg-panel px-2 py-1 text-fg outline-none focus:border-accent"
        onChange={(e) => setLocal(e.target.value)}
        // Typing over a masked secret starts from an empty box; leaving it empty keeps the old secret.
        onFocus={() => masked && revealed === null && setLocal('')}
        onBlur={() => {
          if (masked && revealed === null && local === '') return setLocal(props.value)
          if (revealed !== null && local === revealed) return
          if (local !== props.value) props.onCommit(local)
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      {secret && (
        <>
          <button
            type="button"
            className="text-muted hover:text-fg"
            onClick={async () => {
              if (revealed !== null) {
                setRevealed(null)
                setLocal(props.value)
              } else {
                const v = await reveal()
                setRevealed(v)
                setLocal(v)
              }
            }}
          >
            {revealed !== null ? 'Hide' : 'Show'}
          </button>
          <button
            type="button"
            className="text-muted hover:text-fg"
            disabled={props.value === ''}
            onClick={async () => {
              const v = await reveal()
              await navigator.clipboard.writeText(v).then(() => undefined, () => undefined)
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          {props.value !== '' && (
            <button type="button" className="text-muted hover:text-red-300" title="Remove the saved value" onClick={() => props.onCommit('')}>
              Clear
            </button>
          )}
        </>
      )}
    </div>
  )
}

function Field(props: { plugin: PluginInfo; field: SettingField }): React.JSX.Element {
  const { plugin, field } = props
  const value = plugin.settings[field.key]
  const commit = (v: SettingValue): void => void window.ytmd.plugins.setSettings(plugin.id, { [field.key]: v })

  if (field.type === 'section') {
    return <div className="col-span-2 mt-3 border-t border-line pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted">{field.label}</div>
  }

  let control: React.ReactNode = null
  switch (field.type) {
    case 'boolean':
      control = <Switch checked={Boolean(value)} onChange={commit} label={field.label} />
      break
    case 'number':
      control = (
        <input
          type="number"
          min={field.min}
          max={field.max}
          step={field.step}
          defaultValue={Number(value)}
          key={String(value)}
          aria-label={field.label}
          className="w-24 rounded-md border border-line bg-panel px-2 py-1 text-fg outline-none focus:border-accent"
          onBlur={(e) => Number(e.target.value) !== value && commit(Number(e.target.value))}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      )
      break
    case 'range':
      control = <RangeField field={field} value={Number(value)} onCommit={commit} />
      break
    case 'text':
      control = <TextField pluginId={plugin.id} field={field} value={String(value ?? '')} onCommit={commit} />
      break
    case 'select':
      control = (
        <select
          value={String(value)}
          aria-label={field.label}
          onChange={(e) => commit(e.target.value)}
          className="rounded-md border border-line bg-panel px-2 py-1 text-fg outline-none focus:border-accent"
        >
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )
      break
    case 'action':
      control = (
        <button
          type="button"
          className="rounded-md border border-line bg-panel-2 px-3 py-1 hover:border-accent"
          onClick={() => void window.ytmd.plugins.runAction(plugin.id, field.actionId)}
        >
          {field.label}
        </button>
      )
      break
  }

  return (
    <>
      <div className="min-w-0 py-1.5">
        {field.type !== 'action' && <div className="text-fg">{field.label}</div>}
        {'description' in field && field.description && <div className="text-[11px] text-muted">{field.description}</div>}
      </div>
      <div className="flex items-center justify-end py-1.5">{control}</div>
    </>
  )
}

function StatusBadge({ plugin }: { plugin: PluginInfo }): React.JSX.Element | null {
  if (!plugin.enabled) return null
  const s = plugin.status
  if (plugin.id === 'stream-deck-api') {
    if (s.error) return <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] text-red-400">{String(s.error)}</span>
    if (s.running)
      return (
        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-400">
          ● Live on {String(s.address)} · {Number(s.clients)} client{Number(s.clients) === 1 ? '' : 's'}
        </span>
      )
    return <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-muted">Starting…</span>
  }
  if (s.error) return <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] text-red-400">{String(s.error)}</span>
  if (plugin.id === 'sleep-timer' && s.active)
    return (
      <span className="rounded-full bg-accent/20 px-2 py-0.5 text-[11px] text-fg">
        ⏾ {String(s.mode)} · {String(s.remaining)} left{s.fading ? ' · fading' : ''}
      </span>
    )
  return null
}

/** Plugins with their own card (Stream Deck pairing) or the generic settings card. */
function PluginEntry({ plugin, defaultOpen }: { plugin: PluginInfo; defaultOpen?: boolean }): React.JSX.Element {
  return plugin.id === 'stream-deck-api' ? <StreamDeckCard plugin={plugin} /> : <PluginCard plugin={plugin} defaultOpen={defaultOpen} />
}

function PluginCard({ plugin, defaultOpen }: { plugin: PluginInfo; defaultOpen?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(Boolean(defaultOpen) || plugin.id === 'stream-deck-api')
  const hasFields = plugin.fields.length > 0
  return (
    <section className="rounded-xl border border-line bg-panel">
      <div className="flex items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold">{plugin.name}</h3>
            <StatusBadge plugin={plugin} />
          </div>
          <p className="mt-0.5 text-muted">{plugin.description}</p>
        </div>
        {hasFields && plugin.enabled && (
          <button type="button" className="text-muted hover:text-fg" onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Settings'}
          </button>
        )}
        <Switch
          checked={plugin.enabled}
          label={`Enable ${plugin.name}`}
          onChange={(v) => void window.ytmd.plugins.setEnabled(plugin.id, v)}
        />
      </div>
      {open && plugin.enabled && hasFields && (
        <div className="grid grid-cols-[1fr_auto] items-center gap-x-6 border-t border-line px-4 py-2">
          {plugin.fields.map((f) => (
            <Field key={f.key} plugin={plugin} field={f} />
          ))}
        </div>
      )}
    </section>
  )
}

function DeviceCodePanel(): React.JSX.Element {
  const [config, setConfig] = useState<DeviceAuthConfig | null>(null)
  const [editing, setEditing] = useState(false)
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [code, setCode] = useState<DeviceCodeInfo | null>(null)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.ytmd.account.device.getConfig().then((c) => {
      setConfig(c)
      setClientId(c.clientId)
      setEditing(!c.clientId || !c.hasSecret)
    })
    return () => void window.ytmd.account.device.cancel()
  }, [])

  const save = (): void => {
    setBusy(true)
    void window.ytmd.account.device
      .setConfig(clientId.trim(), secret.trim())
      .then((r) => {
        setConfig(r.config)
        if (r.ok) {
          setSecret('')
          setEditing(false)
          setStatus({ ok: true, text: 'Saved (encrypted with Windows secure storage).' })
        } else setStatus({ ok: false, text: r.message ?? 'Could not save.' })
      })
      .finally(() => setBusy(false))
  }

  const begin = (): void => {
    setStatus(null)
    setBusy(true)
    void window.ytmd.account.device.start().then((r) => {
      setBusy(false)
      if (!r.ok) return setStatus({ ok: false, text: r.message })
      setCode(r.info)
      void window.ytmd.account.device.wait().then((res) => {
        setCode(null)
        if (res.cancelled) return
        setStatus({ ok: res.ok, text: res.message })
        void window.ytmd.account.device.getConfig().then(setConfig)
      })
    })
  }

  if (!config) return <div />

  return (
    <div className="space-y-3">
      <h4 className="text-[13px] font-semibold">Sign in with a code (recommended)</h4>
      {!config.encryptionAvailable && (
        <p className="text-red-300">Windows secure storage is unavailable, so a code login cannot be saved on this PC.</p>
      )}

      {code ? (
        <div className="space-y-3 rounded-lg border border-line bg-panel-2 p-4 text-center">
          <p className="text-muted">1. Open the Google device page in your normal browser and enter this code:</p>
          <div className="select-all text-[34px] font-semibold tracking-[0.25em]" aria-label="Device code">
            {code.userCode}
          </div>
          <div className="flex justify-center gap-2">
            <Btn onClick={() => void window.ytmd.account.device.openVerification()}>Open google.com/device</Btn>
            <Btn onClick={() => void window.ytmd.account.device.cancel()}>Cancel</Btn>
          </div>
          <p className="text-muted">2. Approve the request. This window updates by itself (code valid for {Math.round(code.expiresIn / 60)} min).</p>
        </div>
      ) : editing ? (
        <div className="space-y-2">
          <ol className="list-decimal space-y-1 pl-5 text-muted">
            <li>
              In <b>console.cloud.google.com</b> create a project, enable <b>YouTube Data API v3</b>, and set up the OAuth consent screen
              (External, add your own Google account as a test user).
            </li>
            <li>
              Credentials → Create credentials → <b>OAuth client ID</b> → application type <b>TVs and Limited Input devices</b>.
            </li>
            <li>Copy the Client ID and Client secret into the boxes below.</li>
          </ol>
          <input
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            spellCheck={false}
            aria-label="OAuth Client ID"
            placeholder="123456789012-abc….apps.googleusercontent.com"
            className="w-full rounded-md border border-line bg-panel-2 px-2 py-1.5 font-mono text-[12px] outline-none focus:border-accent"
          />
          <input
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            spellCheck={false}
            aria-label="OAuth Client secret"
            placeholder={config.hasSecret ? '(unchanged)' : 'Client secret'}
            className="w-full rounded-md border border-line bg-panel-2 px-2 py-1.5 font-mono text-[12px] outline-none focus:border-accent"
          />
          <div className="flex gap-2">
            <Btn disabled={busy || !clientId.trim() || (!secret.trim() && !config.hasSecret)} onClick={save}>
              Save
            </Btn>
            {config.clientId && config.hasSecret && <Btn onClick={() => setEditing(false)}>Back</Btn>}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Btn disabled={busy || !config.encryptionAvailable} onClick={begin}>
            {config.signedIn ? 'Sign in again' : 'Sign in'}
          </Btn>
          <Btn onClick={() => setEditing(true)}>Change client…</Btn>
          {config.signedIn && (
            <Btn
              danger
              onClick={() =>
                void window.ytmd.account.device.signOut().then((c) => {
                  setConfig(c)
                  setStatus({ ok: true, text: 'Code login removed.' })
                })
              }
            >
              Remove code login
            </Btn>
          )}
          {config.signedIn && <span className="text-emerald-400">Signed in with a code</span>}
        </div>
      )}
      {status && <p className={status.ok ? 'text-emerald-400' : 'text-red-300'}>{status.text}</p>}
      <p className="text-muted">
        Experimental: this gives the app a Google OAuth token that is attached to YouTube Music API requests (never to pages, and not
        when a cookie sign-in exists). The YouTube Music web page itself signs in with cookies, so if it still shows “Sign in”, use the
        cookie option below.
      </p>
    </div>
  )
}

function CookiePanel(): React.JSX.Element {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const doImport = (): void => {
    setBusy(true)
    void window.ytmd.account
      .importCookies(text)
      .then((r) => {
        setMsg({ ok: r.ok, text: r.message })
        if (r.ok) {
          setText('')
          setTimeout(() => window.ytmd.window.closeSettings(), 1200)
        }
      })
      .catch(() => setMsg({ ok: false, text: 'Import failed.' }))
      .finally(() => setBusy(false))
  }
  return (
    <div className="space-y-2">
      <h4 className="text-[13px] font-semibold">Or use your browser&apos;s cookies</h4>
      <ol className="list-decimal space-y-1 pl-5 text-muted">
        <li>
          Sign in to YouTube Music in your normal browser:{' '}
          <button type="button" className="underline hover:text-fg" onClick={() => void window.ytmd.account.openInBrowser()}>
            open music.youtube.com
          </button>
          .
        </li>
        <li>
          Press <kbd>F12</kbd> → <b>Network</b> → reload → click a <b>music.youtube.com</b> request → right-click → Copy →{' '}
          <b>Copy as cURL</b>. (A JSON export from a cookie extension or a <code>cookies.txt</code> works too.)
        </li>
        <li>Paste it here and import. Only youtube.com / google.com cookies are kept, on this PC.</li>
      </ol>
      <div className="flex gap-2">
        <Btn onClick={() => void window.ytmd.account.openInBrowser()}>Open YouTube Music in my normal browser</Btn>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        rows={4}
        aria-label="Cookies to import"
        placeholder="curl 'https://music.youtube.com/…' -H 'cookie: SID=…; …'"
        className="w-full resize-y rounded-md border border-line bg-panel-2 p-2 font-mono text-[12px] outline-none focus:border-accent"
      />
      <div className="flex items-center gap-3">
        <Btn disabled={busy || !text.trim()} onClick={doImport}>
          {busy ? 'Importing…' : 'Import & reload'}
        </Btn>
        {msg && <span className={msg.ok ? 'text-emerald-400' : 'text-red-300'}>{msg.text}</span>}
      </div>
      <p className="text-muted">Treat what you paste like a password: anyone holding it can use your Google session.</p>
    </div>
  )
}

function SignInModal(props: { onClose: () => void }): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        props.onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [props])
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <div role="dialog" aria-label="Sign in" className="max-h-full w-full max-w-[640px] space-y-5 overflow-y-auto rounded-2xl border border-line bg-bg p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-[16px] font-semibold">Sign in to Google</h3>
          <button type="button" aria-label="Close" onClick={props.onClose} className="text-muted hover:text-fg">
            <CloseIcon />
          </button>
        </div>
        <p className="text-muted">Google does not allow sign-in inside apps like this one, so sign-in happens in your normal browser.</p>
        <DeviceCodePanel />
        <hr className="border-line" />
        <CookiePanel />
      </div>
    </div>
  )
}

function SignInSection(props: { request: number }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (props.request > 0) setOpen(true)
  }, [props.request])
  return (
    <Section title="Sign in" description="Sign in to Google with a code, or with your normal browser's cookies.">
      <Btn onClick={() => setOpen(true)}>Sign in…</Btn>
      {open && <SignInModal onClose={() => setOpen(false)} />}
    </Section>
  )
}

function useGeneral(): [GeneralSettings | null, (p: Partial<GeneralSettings>) => void] {
  const [g, setG] = useState<GeneralSettings | null>(null)
  useEffect(() => {
    void window.ytmd.general.get().then(setG)
  }, [])
  return [g, (p) => void window.ytmd.general.set(p).then(setG)]
}

function StartupPanel(): React.JSX.Element {
  const [g, patch] = useGeneral()
  if (!g) return <div />
  return (
    <div className="space-y-3">
      <Section title="Launch at Windows startup" description="Start YTM Desktop when you sign in to Windows (see Tray for start-minimized).">
        <Switch checked={g.launchAtLogin} label="Launch at startup" onChange={(v) => patch({ launchAtLogin: v })} />
      </Section>
      <Section
        title="Media keys"
        description={'"Native" uses Windows media controls (SMTC) with album art. Switch to "Global shortcuts" if another app steals your media keys. Restart after changing.'}
      >
        <select
          value={g.mediaKeys}
          aria-label="Media keys mode"
          onChange={(e) => patch({ mediaKeys: e.target.value as GeneralSettings['mediaKeys'] })}
          className="rounded-md border border-line bg-panel-2 px-2 py-1 outline-none focus:border-accent"
        >
          <option value="native">Native (SMTC)</option>
          <option value="global">Global shortcuts</option>
        </select>
      </Section>
    </div>
  )
}

function AccountPanel(): React.JSX.Element {
  const [notice, setNotice] = useState('')
  return (
    <div className="space-y-3">
      <Section
        title="Google account"
        description="Having trouble signing in, or want to use a different account? Sign out clears this app's login, cookies and site data (your app settings are kept)."
      >
        <Btn
          danger
          onClick={() =>
            void window.ytmd.account.signOut().then((done) => {
              if (done) {
                setNotice('Signed out. Sign in again from the main window.')
                window.ytmd.window.closeSettings()
              }
            })
          }
        >
          Sign out / switch account
        </Btn>
      </Section>
      {notice && <p className="px-1 text-emerald-400">{notice}</p>}
    </div>
  )
}

function BackupPanel(): React.JSX.Element {
  const [notice, setNotice] = useState('')
  return (
    <div className="space-y-2">
      <Section
        title="Backup & restore"
        description="Export all app settings (theme, equalizer, lyrics, plugin preferences) to one JSON file, or import one. Secrets (API token, scrobbling keys) and your background image file are never included."
      >
        <div className="flex gap-2">
          <Btn onClick={() => void window.ytmd.backup.export().then(setNotice)}>Export…</Btn>
          <Btn onClick={() => void window.ytmd.backup.import().then(setNotice)}>Import…</Btn>
        </div>
      </Section>
      {notice && <p className="px-1 text-emerald-400">{notice}</p>}
    </div>
  )
}

function MaintenancePanel(): React.JSX.Element {
  const [g, patch] = useGeneral()
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' })
  const [notice, setNotice] = useState('')
  useEffect(() => {
    void window.ytmd.updates.getStatus().then(setUpdate)
    return window.ytmd.updates.onStatus(setUpdate)
  }, [])
  const v = window.ytmd.versions
  return (
    <div className="space-y-3">
      <Section title="Cache" description="Clears cached pages and images (you stay signed in).">
        <Btn onClick={() => void window.ytmd.account.clearCache().then(() => setNotice('Cache cleared.'))}>Clear cache</Btn>
      </Section>
      <Section title="Updates" description={update.message ?? `Version ${window.ytmd.version || 'dev'}. Checks GitHub Releases.`}>
        <div className="flex items-center gap-3">
          {g && <Switch checked={g.checkForUpdates} label="Check for updates on startup" onChange={(x) => patch({ checkForUpdates: x })} />}
          <Btn disabled={update.state === 'checking' || update.state === 'downloading'} onClick={() => void window.ytmd.updates.check().then(setUpdate)}>
            Check now
          </Btn>
        </div>
      </Section>
      <section className="rounded-xl border border-line bg-panel p-4">
        <div className="text-[14px] font-semibold">Diagnostics</div>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-muted">
          <dt>App</dt>
          <dd className="text-fg">YTM Desktop {window.ytmd.version && `v${window.ytmd.version}`}</dd>
          <dt>Electron</dt>
          <dd className="text-fg">{v?.electron ?? '?'}</dd>
          <dt>Chromium</dt>
          <dd className="text-fg">{v?.chrome ?? '?'}</dd>
          <dt>Node.js</dt>
          <dd className="text-fg">{v?.node ?? '?'}</dd>
          <dt>Platform</dt>
          <dd className="text-fg">{window.ytmd.platform}</dd>
        </dl>
        <p className="mt-3 text-muted">
          Shortcuts: <kbd>F12</kbd> DevTools · <kbd>F5</kbd> reload · <kbd>Alt+←</kbd> back · <kbd>Ctrl+K</kbd> command palette
        </p>
      </section>
      {notice && <p className="px-1 text-emerald-400">{notice}</p>}
    </div>
  )
}

function renderPanel(id: string, signInRequest: number): React.ReactNode {
  switch (id) {
    case 'theme':
      return <AppearanceTab />
    case 'shortcuts':
      return <ShortcutsTab />
    case 'startup':
      return <StartupPanel />
    case 'signin':
      return (
        <div className="space-y-3">
          <SignInSection request={signInRequest} />
          <AccountPanel />
        </div>
      )
    case 'backup':
      return <BackupPanel />
    case 'maintenance':
      return <MaintenancePanel />
    default:
      return null
  }
}

function TabChip({ tab }: { tab: SettingsTabId }): React.JSX.Element {
  return <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-muted">{SETTINGS_TABS.find((t) => t.id === tab)?.label}</span>
}

export function SettingsModal(): React.JSX.Element {
  const [tab, setTab] = useState<SettingsTabId>('appearance')
  const [query, setQuery] = useState('')
  const { plugins } = usePlugins()
  const [signInRequest, setSignInRequest] = useState(0)
  const search = useRef<HTMLInputElement>(null)

  // Main can ask for a tab (e.g. Account after Google blocked the embedded sign-in).
  useEffect(() => {
    const apply = (request: string | null): void => {
      const target = resolveTabRequest(request)
      if (!target) return
      setQuery('')
      setTab(target.tab)
      if (target.signIn) setSignInRequest((n) => n + 1)
    }
    void window.ytmd.window.takeSettingsTab().then(apply)
    return window.ytmd.window.onShowTab(apply)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (query) setQuery('')
        else window.ytmd.window.closeSettings()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        search.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [query])

  const searching = normalizeQuery(query) !== ''
  const results = useMemo(() => searchSettings(plugins, query), [plugins, query])
  const current = SETTINGS_TABS.find((t) => t.id === tab) ?? SETTINGS_TABS[0]
  const tabPanels = PANELS.filter((p) => p.tab === tab)
  const tabPlugins = pluginsForTab(plugins, tab)

  return (
    <div
      className="flex h-full items-center justify-center bg-black/60 p-6 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && window.ytmd.window.closeSettings()}
    >
      <div className="flex h-full max-h-[680px] w-full max-w-[980px] overflow-hidden rounded-2xl border border-line bg-bg shadow-2xl">
        <aside className="flex w-[250px] shrink-0 flex-col border-r border-line bg-panel/60 p-3">
          <h2 className="px-2 pb-3 pt-1 text-[16px] font-semibold">Settings</h2>
          <div className="relative mb-3">
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search settings…  (Ctrl+F)"
              aria-label="Search settings"
              spellCheck={false}
              className="w-full rounded-lg border border-line bg-bg px-3 py-2 pr-8 outline-none placeholder:text-muted focus:border-accent"
            />
            {query && (
              <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-fg">
                ×
              </button>
            )}
          </div>
          <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto" aria-label="Settings categories">
            {SETTINGS_TABS.map((t) => {
              const active = !searching && tab === t.id
              const hits = results.counts[t.id]
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  disabled={searching && hits === 0}
                  onClick={() => {
                    setQuery('')
                    setTab(t.id)
                  }}
                  className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors disabled:opacity-35 ${
                    active ? 'bg-accent/15 text-fg' : 'text-muted hover:bg-white/5 hover:text-fg'
                  }`}
                >
                  <span className="truncate">{t.label}</span>
                  {searching && hits > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-white">{hits}</span>}
                </button>
              )
            })}
          </nav>
          <div className="px-2 pt-3 text-[11px] text-muted">YTM Desktop {window.ytmd.version && `v${window.ytmd.version}`}</div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-start gap-4 border-b border-line px-6 py-4">
            <div className="min-w-0 flex-1">
              <h3 className="text-[16px] font-semibold">{searching ? `Results for “${query.trim()}”` : current.label}</h3>
              <p className="text-muted">
                {searching
                  ? `${results.plugins.length + results.panels.length} match${results.plugins.length + results.panels.length === 1 ? '' : 'es'}`
                  : current.blurb}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close settings"
              className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/10 hover:text-fg"
              onClick={() => window.ytmd.window.closeSettings()}
            >
              <CloseIcon />
            </button>
          </header>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-6">
            {searching ? (
              results.plugins.length + results.panels.length === 0 ? (
                <p className="py-10 text-center text-muted">No settings match “{query.trim()}”.</p>
              ) : (
                <>
                  {results.panels.map((p) => (
                    <div key={p.id} className="space-y-2">
                      <TabChip tab={p.tab} />
                      {renderPanel(p.id, signInRequest)}
                    </div>
                  ))}
                  {results.plugins.map((p) => (
                    <div key={p.id} className="space-y-2">
                      <TabChip tab={tabOfPlugin(p.id)} />
                      <PluginEntry plugin={p} defaultOpen />
                    </div>
                  ))}
                </>
              )
            ) : (
              <>
                {tabPanels.map((p) => (
                  <div key={p.id}>{renderPanel(p.id, signInRequest)}</div>
                ))}
                {tabPlugins.map((p) => (
                  <PluginEntry key={p.id} plugin={p} />
                ))}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
