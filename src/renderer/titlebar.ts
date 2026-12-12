/**
 * The title bar, without React.
 *
 * The title bar is the one window of the app's own UI that runs the whole time, so its renderer must be as small as
 * possible. It used to boot the shared React bundle (React, ReactDOM and the router for every other window): about
 * 8 MB of JavaScript heap plus the parsed library code, kept alive for as long as the app runs, to draw a fixed row of
 * buttons and one line of text. This file builds the exact same markup (same elements, same Tailwind classes, same
 * icons) with plain DOM calls, and updates only what changed when the player state arrives.
 *
 * Every other window (Settings, palette, popover, lyrics, mini player, recap) keeps the React UI; they are created on
 * demand and released when closed.
 */
import './index.css'
import type { NavState, PlayerState, PluginInfo, UpdateStatus } from '../shared/types'

const api = window.ytmd

// ------------------------------------------------------------------------------------------------ theme variables
// Same contract as App.tsx's useThemeVars: the main process sends the active theme's --ytmd-* tokens.
{
  const root = document.documentElement
  let applied: string[] = []
  const apply = (vars: Record<string, string>): void => {
    for (const k of applied) if (!(k in vars)) root.style.removeProperty(k)
    for (const [k, v] of Object.entries(vars)) {
      if (/^--ytmd-[a-z0-9-]+$/.test(k)) root.style.setProperty(k, v)
    }
    applied = Object.keys(vars)
  }
  void api.appearance.getVars().then(apply)
  api.appearance.onVars(apply)
}
document.body.classList.add('opaque')

// ------------------------------------------------------------------------------------------------ icons
// Static markup copied from components/icons.tsx (the titlebar's subset), rendered as React renders it.
const svg = (size: number, attrs: string, body: string): string =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ${attrs}>${body}</svg>`
const ICON = {
  back: svg(16, 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"', '<path d="M15 5l-7 7 7 7"></path>'),
  forward: svg(16, 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"', '<path d="M9 5l7 7-7 7"></path>'),
  command: svg(
    16,
    'class="shrink-0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"',
    '<circle cx="11" cy="11" r="6"></circle><path d="M20 20l-4.2-4.2"></path>'
  ),
  lyrics: svg(16, 'stroke="currentColor" stroke-width="2" stroke-linecap="round"', '<path d="M4 7h16M4 12h10M4 17h13"></path>'),
  mini: svg(
    16,
    'stroke="currentColor" stroke-width="2" stroke-linejoin="round"',
    '<rect x="3" y="5" width="18" height="14" rx="2"></rect><rect x="12" y="11" width="7" height="5" rx="1" fill="currentColor"></rect>'
  ),
  gear: svg(
    16,
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"',
    '<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"></path>'
  ),
  minimize: svg(12, 'stroke="currentColor" stroke-width="2"', '<path d="M5 12h14"></path>'),
  maximize: svg(12, 'stroke="currentColor" stroke-width="2"', '<rect x="5" y="5" width="14" height="14"></rect>'),
  restore: svg(12, 'stroke="currentColor" stroke-width="2"', '<rect x="4" y="8" width="12" height="12"></rect><path d="M8 8V4h12v12h-4"></path>'),
  close: svg(12, 'stroke="currentColor" stroke-width="2" stroke-linecap="round"', '<path d="M6 6l12 12M18 6L6 18"></path>')
}

// ------------------------------------------------------------------------------------------------ helpers
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, attrs: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  return node
}
const show = (node: Element, visible: boolean): void => {
  node.toggleAttribute('hidden', !visible)
}
const stopDouble = (e: Event): void => e.stopPropagation()

/**
 * Every control in the bar shares one box (36px tall), one hover/active/focus treatment and `no-drag`, so a click can
 * never start a window drag, and a double-click on a button never reaches the bar's "maximize" handler.
 */
function iconButton(title: string, icon: string, onClick: () => void, opts: { danger?: boolean; wide?: boolean } = {}): HTMLButtonElement {
  const b = el('button', '', { type: 'button' })
  b.className = `no-drag grid h-[36px] shrink-0 place-items-center text-muted transition-colors focus-visible:-outline-offset-2 disabled:pointer-events-none disabled:opacity-30 ${
    opts.wide ? 'w-[46px]' : 'w-[40px]'
  } ${opts.danger ? 'hover:bg-[#e81123] hover:text-white active:bg-[#c50f1f] active:text-white' : 'hover:bg-white/10 hover:text-fg active:bg-white/15'}`
  setTitle(b, title)
  b.innerHTML = icon
  b.addEventListener('click', onClick)
  b.addEventListener('dblclick', stopDouble)
  return b
}
function setTitle(node: HTMLElement, title: string): void {
  if (node.title !== title) node.title = title
  if (node.getAttribute('aria-label') !== title) node.setAttribute('aria-label', title)
}

// ------------------------------------------------------------------------------------------------ ticker
/**
 * One line of text (the same behaviour as components/Ticker.tsx). At rest it is clipped with a proper ellipsis;
 * hovering it scrolls the full text sideways when it did not fit.
 */
function ticker(className: string): { node: HTMLDivElement; setText: (text: string) => void } {
  const box = el('div', '')
  const inner = el('span', 'ticker-inner')
  const twin = el('span', '', { 'aria-hidden': 'true' })
  const label = document.createTextNode('')
  inner.appendChild(label)
  box.appendChild(inner)
  let text = ''
  let hover = false
  let overflowing = false
  let shift = 0
  const render = (): void => {
    const scrolling = hover && overflowing
    box.className = `ticker ${scrolling ? 'scrolling' : 'resting'} ${className}`
    if (box.title !== text) box.title = text
    box.style.setProperty('--ticker-duration', `${Math.max(10, Math.round(text.length * 0.35))}s`)
    box.style.setProperty('--ticker-shift', `-${shift}px`)
    if (scrolling) {
      twin.textContent = ` • ${text}`
      if (!twin.isConnected) inner.appendChild(twin)
    } else if (twin.isConnected) twin.remove()
  }
  const measure = (): void => {
    // Measured on the single-copy span (the duplicate only exists while scrolling).
    const full = twin.isConnected ? inner.scrollWidth / 2 : inner.scrollWidth
    const next = full > box.clientWidth + 2
    if (next !== overflowing || full !== shift) {
      overflowing = next
      shift = full
      render()
    }
  }
  new ResizeObserver(measure).observe(box)
  box.addEventListener('mouseenter', () => {
    hover = true
    render()
    measure()
  })
  box.addEventListener('mouseleave', () => {
    hover = false
    render()
    measure()
  })
  render()
  return {
    node: box,
    setText: (next: string): void => {
      if (next === text) return
      text = next
      label.data = next
      render()
      measure()
    }
  }
}

// ------------------------------------------------------------------------------------------------ markup
const header = el('header', 'drag relative flex h-[36px] select-none items-center border-b border-white/5 bg-bg/80')
header.addEventListener('dblclick', () => api.window.toggleMaximize())

const left = el('div', 'flex min-w-0 flex-1 basis-0 items-center gap-2 pl-3 pr-3')
const logo = el('span', 'grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent text-[8px] text-white shadow-[0_0_10px_var(--color-accent)]')
logo.textContent = '▶'
const name = el('span', 'shrink-0 text-[12px] font-semibold tracking-wide max-[760px]:hidden')
name.textContent = 'YTM Desktop'
const navGroup = el('div', 'flex shrink-0 items-center')
const backBtn = iconButton('Back (Alt+Left)', ICON.back, () => api.nav.back())
const forwardBtn = iconButton('Forward (Alt+Right)', ICON.forward, () => api.nav.forward())
backBtn.disabled = true
forwardBtn.disabled = true
navGroup.append(backBtn, forwardBtn)

const now = el('div', 'flex min-w-0 items-center gap-2')
const art = el('img', 'h-5 w-5 shrink-0 rounded-[4px] object-cover', { alt: '' })
art.draggable = false
const dot = el('span', '', { 'aria-hidden': 'true' })
// no-drag only on the text itself so hovering can scroll it; the rest of the bar still drags the window.
const nowText = ticker('no-drag min-w-0 max-w-[min(420px,34vw)] text-[12px] text-muted')
now.append(art, dot, nowText.node)
left.append(logo, name, navGroup, now)

// One search entry point: this compact trigger opens the palette (which also searches YouTube Music).
const search = el('button', 'no-drag mx-2 flex h-[26px] shrink-0 items-center gap-2 rounded-md border border-white/10 bg-white/5 px-2 text-[12px] text-muted transition-colors hover:border-white/20 hover:bg-white/10 hover:text-fg', {
  type: 'button',
  title: 'Search, jump and run commands (Ctrl+K)',
  'aria-label': 'Open command palette'
})
search.innerHTML = `${ICON.command}<span class="max-[900px]:hidden">Search</span><kbd class="rounded border border-white/15 px-1 text-[10px] leading-4 max-[700px]:hidden">Ctrl K</kbd>`
search.addEventListener('click', () => api.palette.open())
search.addEventListener('dblclick', stopDouble)

const right = el('div', 'flex min-w-0 flex-1 basis-0 items-center justify-end')
const lyricsBtn = iconButton('Lyrics side panel (L)', ICON.lyrics, () => api.lyrics.toggle())
const miniBtn = iconButton('Mini player', ICON.mini, () => api.window.toggleMiniPlayer())
let newer = ''
const settingsBtn = iconButton('Settings & plugins', '', () => api.window.openSettings(newer ? 'account' : undefined))
const gearWrap = el('span', 'relative grid place-items-center')
gearWrap.innerHTML = ICON.gear
const badge = el('span', 'absolute -right-1 -top-1 h-2 w-2 rounded-full bg-accent shadow-[0_0_6px_var(--color-accent)]', { 'aria-hidden': 'true' })
settingsBtn.appendChild(gearWrap)
const divider = el('span', 'mx-1 h-[16px] w-px shrink-0 bg-white/10', { 'aria-hidden': 'true' })
const minBtn = iconButton('Minimize', ICON.minimize, () => api.window.minimize(), { wide: true })
const maxBtn = iconButton('Maximize', ICON.maximize, () => api.window.toggleMaximize(), { wide: true })
const closeBtn = iconButton('Close', ICON.close, () => api.window.close(), { wide: true, danger: true })
right.append(lyricsBtn, miniBtn, settingsBtn, divider, minBtn, maxBtn, closeBtn)

header.append(left, search, right)
// titlebar-root exists when App.tsx hosts this page inside index.html (see TitlebarHost); titlebar.html has only #root.
const mount = document.getElementById('titlebar-root') ?? document.getElementById('root')!
mount.appendChild(header)

// ------------------------------------------------------------------------------------------------ state
let player: PlayerState | null = null
let plugins: PluginInfo[] = []

function renderPlayer(): void {
  const s = player
  const hasTrack = Boolean(s?.hasTrack && s.title && !s.isAd)
  show(now, hasTrack)
  if (!hasTrack || !s) return
  if (s.artworkUrl) {
    if (art.getAttribute('src') !== s.artworkUrl) art.src = s.artworkUrl
  }
  show(art, !!s.artworkUrl)
  // The playing dot pulses in a few discrete steps (pulse-steps in index.css): a smooth CSS pulse made this whole window
  // composite a frame on every display refresh for as long as music played.
  const dotClass = `h-1.5 w-1.5 shrink-0 rounded-full ${s.isPlaying ? 'pulse-steps bg-accent' : 'bg-muted/60'}`
  if (dot.className !== dotClass) dot.className = dotClass
  nowText.setText(`${s.title}${s.artist ? ' — ' + s.artist : ''}`)
}

function renderPlugins(): void {
  show(miniBtn, plugins.find((p) => p.id === 'mini-player')?.enabled ?? false)
  show(lyricsBtn, plugins.find((p) => p.id === 'lyrics')?.enabled ?? false)
}

function renderUpdate(status: UpdateStatus): void {
  const found = status.state === 'available' || status.state === 'downloading' || status.state === 'downloaded' || (status.state === 'error' && !!status.version)
  newer = found ? (status.version ?? '') : ''
  setTitle(settingsBtn, newer ? `Update available: v${newer}. Open Settings` : 'Settings & plugins')
  if (newer && !badge.isConnected) gearWrap.appendChild(badge)
  else if (!newer && badge.isConnected) badge.remove()
}

function renderNav(nav: NavState): void {
  backBtn.disabled = !nav.canGoBack
  forwardBtn.disabled = !nav.canGoForward
}

function renderMaximized(maximized: boolean): void {
  setTitle(maxBtn, maximized ? 'Restore' : 'Maximize')
  maxBtn.innerHTML = maximized ? ICON.restore : ICON.maximize
}

renderPlayer()
renderPlugins()
renderUpdate({ state: 'idle' })

void api.player.getState().then((s) => {
  player = s
  renderPlayer()
})
api.player.onState((s) => {
  player = s
  renderPlayer()
})
void api.plugins.list().then((list) => {
  plugins = list
  renderPlugins()
})
api.plugins.onChanged((list) => {
  plugins = list
  renderPlugins()
})
void api.updates.getStatus().then(renderUpdate)
api.updates.onStatus(renderUpdate)
void api.nav.getState().then(renderNav)
api.nav.onState(renderNav)
void api.window.isMaximized().then(renderMaximized)
api.window.onMaximizedChange(renderMaximized)
