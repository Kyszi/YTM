import { useCallback, useEffect, useRef, useState } from 'react'
import { formatListening } from '../../shared/recap'
import type { RangeKind, RangeRequest, RankedItem, Recap as RecapData } from '../../shared/recap'
import { usePlugins } from '../hooks/useYtmd'
import { Switch } from './controls'
import { CloseIcon } from './icons'

const RANGES: { kind: RangeKind; label: string }[] = [
  { kind: 'all', label: 'All time' },
  { kind: 'year', label: 'This year' },
  { kind: '30d', label: 'Last 30 days' },
  { kind: '7d', label: 'Last 7 days' },
  { kind: 'custom', label: 'Custom' }
]

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const nf = new Intl.NumberFormat()
const pad = (n: number): string => String(n).padStart(2, '0')
const toInput = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const prettyDate = (key: string): string => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}
const prettyHour = (h: number): string => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })

/**
 * The on-demand Recap dashboard. It is a separate renderer view that only exists while it is open (main creates it on
 * demand and releases it shortly after it is closed), and the numbers are computed in main when a timeframe is picked:
 * nothing about it runs or is kept in memory while you are not looking at it.
 */
export function Recap(): React.JSX.Element {
  const [kind, setKind] = useState<RangeKind>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [data, setData] = useState<RecapData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [importing, setImporting] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const { plugins } = usePlugins()
  const estimate = plugins.find((p) => p.id === 'listening-stats')?.settings['estimateImported'] !== false
  const seq = useRef(0)

  const request = useCallback((): RangeRequest | null => {
    if (kind !== 'custom') return { kind }
    return from && to ? { kind, from, to } : null
  }, [kind, from, to])

  const load = useCallback(() => {
    const req = request()
    if (!req) return
    const mine = ++seq.current
    setLoading(true)
    window.ytmd.recap
      .query(req)
      .then((r) => {
        if (mine !== seq.current) return
        setData(r)
        setError('')
      })
      .catch((e: unknown) => mine === seq.current && setError(e instanceof Error ? e.message : 'Could not load your history.'))
      .finally(() => mine === seq.current && setLoading(false))
  }, [request])

  // Recompute when the timeframe or the estimate switch changes, and whenever the (kept-alive) window is shown again.
  useEffect(load, [load, estimate])
  useEffect(() => {
    window.addEventListener('focus', load)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.ytmd.recap.close()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('focus', load)
      window.removeEventListener('keydown', onKey)
    }
  }, [load])

  const pickKind = (k: RangeKind): void => {
    if (k === 'custom' && (!from || !to)) {
      const end = data?.bounds?.last ?? Date.now()
      setTo(toInput(Math.min(end, Date.now())))
      setFrom(toInput(Math.max(data?.bounds?.first ?? 0, end - 30 * 86_400_000)))
    }
    setKind(k)
  }

  const runImport = async (): Promise<void> => {
    setImporting(true)
    setImportMsg(null)
    try {
      const r = await window.ytmd.recap.importTakeout()
      setImportMsg({ ok: r.ok, text: r.message })
      if (r.ok) load()
    } catch (e) {
      setImportMsg({ ok: false, text: e instanceof Error ? e.message : 'Import failed.' })
    } finally {
      setImporting(false)
    }
  }

  const t = data?.totals
  const empty = !!data && data.totals.plays === 0
  const estSeconds = t?.estimatedSeconds ?? 0
  const bounds = data?.bounds
  const maxHour = Math.max(1, ...(data?.hours ?? [1]))
  const maxDay = Math.max(1, ...(data?.weekdays ?? [1]))
  const shown = expanded ? 20 : 8

  return (
    <div className="h-full w-full bg-black/55 p-5 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && window.ytmd.recap.close()}>
      <div role="dialog" aria-label="Listening recap" className="mx-auto flex h-full max-w-[1020px] flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        {/* header */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-5 py-3">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold tracking-tight">Your Recap</h2>
            <p className="text-[12px] text-muted">Built from listening on this PC. Nothing is uploaded.</p>
          </div>
          <div role="tablist" aria-label="Timeframe" className="ml-auto flex flex-wrap gap-1 rounded-full border border-line bg-panel-2 p-1">
            {RANGES.map((r) => (
              <button
                key={r.kind}
                type="button"
                role="tab"
                aria-selected={kind === r.kind}
                onClick={() => pickKind(r.kind)}
                className={`rounded-full px-3 py-1 text-[12px] transition-colors ${kind === r.kind ? 'bg-fg font-semibold text-bg' : 'text-muted hover:bg-white/10 hover:text-fg'}`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" aria-label="Close" title="Close (Esc)" onClick={() => window.ytmd.recap.close()} className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/10 hover:text-fg">
            <CloseIcon />
          </button>
        </div>

        {kind === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-panel-2/60 px-5 py-2 text-[12px]">
            <label className="flex items-center gap-2 text-muted">
              From
              <input type="date" value={from} min={bounds ? toInput(bounds.first) : undefined} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="rounded-md border border-line bg-panel px-2 py-1 text-fg" />
            </label>
            <label className="flex items-center gap-2 text-muted">
              To
              <input type="date" value={to} min={from || undefined} max={toInput(Date.now())} onChange={(e) => setTo(e.target.value)} className="rounded-md border border-line bg-panel px-2 py-1 text-fg" />
            </label>
            <span className="text-muted">Both days are included.</span>
          </div>
        )}

        {/* body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-300">{error}</p>}
          {!data && loading && <p className="py-16 text-center text-muted">Loading your history…</p>}

          {empty && (
            <div className="mx-auto max-w-[520px] py-14 text-center">
              <div className="mb-2 text-[40px]" aria-hidden="true">♫</div>
              <h3 className="text-[16px] font-semibold">Nothing to show for this timeframe yet</h3>
              <p className="mt-2 text-muted">
                Plays are recorded as you listen (a song counts after 30 seconds, so skips do not). To fill in the past, import your YouTube Music history from Google Takeout.
              </p>
            </div>
          )}

          {data && t && !empty && (
            <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Plays" value={nf.format(t.plays)} hint={t.importedPlays > 0 ? `${nf.format(t.livePlays)} live · ${nf.format(t.importedPlays)} imported` : undefined} />
                <Stat
                  label="Listening time"
                  value={formatListening(t.exactSeconds + estSeconds)}
                  prefix={estSeconds > 0 ? '~' : ''}
                  hint={
                    estSeconds > 0
                      ? `${formatListening(t.exactSeconds)} measured + ~${formatListening(estSeconds)} estimated`
                      : t.importedPlays > 0
                        ? `${nf.format(t.importedPlays)} imported plays have no duration`
                        : 'measured while playing'
                  }
                />
                <Stat label="Songs · Artists" value={`${nf.format(t.uniqueSongs)} · ${nf.format(t.uniqueArtists)}`} hint="different ones played" />
                <Stat
                  label="Longest streak"
                  value={data.streak ? `${data.streak.longest} day${data.streak.longest === 1 ? '' : 's'}` : '—'}
                  hint={data.streak ? `${prettyDate(data.streak.start)} → ${prettyDate(data.streak.end)}` : undefined}
                />
                <Stat label="Busiest day" value={data.busiestDay ? prettyDate(data.busiestDay.date) : '—'} hint={data.busiestDay ? `${nf.format(data.busiestDay.plays)} plays` : undefined} small />
                <Stat label="Busiest hour" value={data.busiestHour ? prettyHour(data.busiestHour.hour) : '—'} hint={data.busiestHour ? `${nf.format(data.busiestHour.plays)} plays at this time of day` : undefined} />
                <Stat label="Current streak" value={`${data.currentStreak} day${data.currentStreak === 1 ? '' : 's'}`} hint={data.currentStreak > 0 ? 'in a row, up to today' : 'no listen today or yesterday'} />
                <Stat label="Estimate" value={estSeconds > 0 || t.importedPlays > 0 ? (estimate ? 'On' : 'Off') : 'n/a'} hint="minutes for imported plays" control={
                  t.importedPlays > 0 ? <Switch checked={estimate} label="Estimate minutes for imported plays" onChange={(v) => void window.ytmd.plugins.setSettings('listening-stats', { estimateImported: v })} /> : undefined
                } />
              </div>

              <div className="mt-5 grid gap-4 lg:grid-cols-3">
                <Ranking title="Top songs" items={data.topSongs.slice(0, shown)} song />
                <Ranking title="Top artists" items={data.topArtists.slice(0, shown)} />
                <Ranking title="Top albums" items={data.topAlbums.slice(0, shown)} note="Albums are only known for plays recorded in this app." />
              </div>
              {(data.topSongs.length > 8 || data.topArtists.length > 8 || data.topAlbums.length > 8) && (
                <div className="mt-3 text-center">
                  <button type="button" onClick={() => setExpanded((v) => !v)} className="rounded-md border border-line bg-panel-2 px-3 py-1.5 text-[12px] hover:border-accent">
                    {expanded ? 'Show fewer' : 'Show more'}
                  </button>
                </div>
              )}

              <div className="mt-5 grid gap-4 md:grid-cols-[2fr_1fr]">
                <Card title="When you listen" sub="plays by hour of day">
                  <div className="flex h-[88px] items-end gap-[3px]" role="img" aria-label="Plays by hour of the day">
                    {data.hours.map((n, h) => (
                      <div key={h} title={`${prettyHour(h)}: ${nf.format(n)} plays`} className="flex-1 rounded-t-sm bg-accent/80" style={{ height: `${Math.max(n > 0 ? 4 : 1, (n / maxHour) * 100)}%`, opacity: n > 0 ? 1 : 0.25 }} />
                    ))}
                  </div>
                  <div className="mt-1 flex justify-between text-[10px] text-muted">
                    <span>{prettyHour(0)}</span>
                    <span>{prettyHour(6)}</span>
                    <span>{prettyHour(12)}</span>
                    <span>{prettyHour(18)}</span>
                    <span>{prettyHour(23)}</span>
                  </div>
                </Card>
                <Card title="Days of the week" sub="plays">
                  <div className="space-y-1">
                    {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                      <div key={d} className="flex items-center gap-2 text-[11px]">
                        <span className="w-7 text-muted">{WEEKDAYS[d]}</span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/5">
                          <div className="h-full rounded-full bg-accent/80" style={{ width: `${(data.weekdays[d] / maxDay) * 100}%` }} />
                        </div>
                        <span className="w-10 text-right tabular-nums text-muted">{nf.format(data.weekdays[d])}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            </div>
          )}
        </div>

        {/* footer: importing old history */}
        <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">
          <button type="button" disabled={importing} onClick={() => void runImport()} className="rounded-md border border-line bg-panel-2 px-3 py-1.5 transition-colors hover:border-accent disabled:opacity-50" title="Pick Takeout/YouTube and YouTube Music/history/watch-history.json">
            {importing ? 'Importing…' : 'Import Takeout History…'}
          </button>
          <p className={`min-w-0 flex-1 text-[12px] ${importMsg ? (importMsg.ok ? 'text-fg' : 'text-red-300') : 'text-muted'}`} role="status" aria-live="polite">
            {importMsg?.text ?? 'Add your old YouTube Music history from Google Takeout (watch-history.json). Re-importing never counts a play twice.'}
          </p>
          {bounds && <span className="text-[11px] text-muted">History from {new Date(bounds.first).toLocaleDateString()} to {new Date(bounds.last).toLocaleDateString()}</span>}
        </div>
      </div>
    </div>
  )
}

function Stat(props: { label: string; value: string; hint?: string; prefix?: string; small?: boolean; control?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="rounded-xl border border-line bg-panel-2 px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] uppercase tracking-wider text-muted">{props.label}</div>
        {props.control}
      </div>
      <div className={`mt-1 truncate font-semibold tabular-nums ${props.small ? 'text-[15px] leading-[28px]' : 'text-[22px]'}`} title={props.value}>
        {props.prefix}
        {props.value}
      </div>
      {props.hint && <div className="mt-0.5 truncate text-[11px] text-muted" title={props.hint}>{props.hint}</div>}
    </div>
  )
}

function Card(props: { title: string; sub?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section className="rounded-xl border border-line bg-panel-2 px-4 py-3">
      <div className="mb-3 flex items-baseline gap-2">
        <h3 className="text-[13px] font-semibold">{props.title}</h3>
        {props.sub && <span className="text-[11px] text-muted">{props.sub}</span>}
      </div>
      {props.children}
    </section>
  )
}

function Ranking(props: { title: string; items: RankedItem[]; song?: boolean; note?: string }): React.JSX.Element {
  return (
    <Card title={props.title}>
      {props.items.length === 0 ? (
        <p className="text-[12px] text-muted">{props.note ?? 'Nothing yet.'}</p>
      ) : (
        <ol className="space-y-1.5">
          {props.items.map((it, i) => {
            const seconds = it.seconds + it.estimatedSeconds
            const art = it.thumbnail || (props.song && it.videoId ? `https://i.ytimg.com/vi/${it.videoId}/mqdefault.jpg` : '')
            return (
              <li key={it.key} className="flex items-center gap-2.5">
                <span className="w-5 shrink-0 text-right text-[12px] tabular-nums text-muted">{i + 1}</span>
                {art ? <img src={art} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-9 w-9 shrink-0 rounded-md bg-white/5 object-cover" /> : <div className="h-9 w-9 shrink-0 rounded-md bg-white/5" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px]" title={it.title}>{it.title}</div>
                  {it.subtitle && <div className="truncate text-[11px] text-muted">{it.subtitle}</div>}
                </div>
                <div className="shrink-0 text-right text-[11px] tabular-nums text-muted">
                  <div className="text-fg">{nf.format(it.plays)} {it.plays === 1 ? 'play' : 'plays'}</div>
                  <div title={it.estimatedSeconds > 0 ? 'Includes estimated minutes for imported plays' : undefined}>{seconds > 0 ? `${it.estimatedSeconds > 0 ? '~' : ''}${formatListening(seconds)}` : '—'}</div>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </Card>
  )
}
