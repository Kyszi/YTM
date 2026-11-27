# Roadmap

## Phase 1: YouTube Music + Stream Deck (this release, v0.1)

- [x] Electron + TypeScript + Vite shell, frameless titlebar, `WebContentsView` for music.youtube.com
- [x] Persistent `persist:ytm` session, clean Chrome UA + client hints, Google sign-in window (shared session)
- [x] `MusicProviderAdapter` abstraction + YouTube Music provider, push-based state
- [x] REST + WebSocket API on `127.0.0.1:26538`, optional bearer token
- [x] Elgato Stream Deck plugin (play/pause with art, next/prev, volume keys + dial, mute, like)
- [x] Plugins: Stream Deck API, tray, mini-player, equalizer, custom CSS, playback polish
- [x] NSIS installer + portable build, GitHub Actions release pipeline

## Shipped in v0.2

- [x] Per-user installer, auto-update, SHA-256 sums, signing hooks, account reset, offline Stream Deck inspector
- [x] Security audit and hardening (see `docs/SECURITY_AUDIT.md`)
- [x] Appearance & Themes (5 themes, backgrounds, album-color ambient, CSS editor)
- [x] Live Lyrics (LRCLIB + YouTube fallback, click-to-seek, cinema mode, Stream Deck key)
- [x] Visualizer, Discord Rich Presence, Sleep Timer, Command Palette, Settings backup

## Shipped in v0.2 (overhaul)

- [x] Better Lyrics in YouTube Music (word-level sync, theater, per-song offsets, YouTube timed-lyrics fallback)
- [x] Categorized, searchable Settings; theme modes, accent override, glass player bar, sidebar declutter
- [x] Sound & Playback (normalizer, fades, speed), SponsorBlock, global hotkeys, notifications, scrobbling
- [x] Palette navigation + search, mini-player card mode, titlebar ticker and search trigger

## Not built yet

- Phone / LAN remote (controlling this app from a phone): needs an authenticated, opt-in non-loopback listener and its own threat model first
- True live "playing on my phone" sync: **not possible with YouTube Music today**. It publishes no signal for what another device is playing, and the
  web client only knows devices you connect to through Cast / TV pairing (Electron has no Cast media-router). Shipped instead: the Other Devices
  plugin, which reads the account's listening history (see README)
- Notification action buttons (needs a custom toast window; Windows does not support them on Electron notifications)
- True crossfade (needs a second player)

## Phase 2: SoundCloud dual-tab provider & unified queue

The provider layer was built for this; the REST API, WebSocket feed, Stream Deck plugin,
tray and mini-player only talk to `ProviderRegistry.active()`.

1. **`SoundCloudProvider`** implementing `MusicProviderAdapter`
   - second `WebContentsView` on its own partition (`persist:soundcloud`), same UA hardening
   - in-page bridge (hook the `<audio>` element + SoundCloud's player controls with selector fallbacks)
2. **Tabs in the titlebar** to switch the visible view; `activeProvider` already ships in every state payload
3. **Active-provider routing**
   - `ProviderRegistry.setActive()` follows whichever tab is playing
   - pause the other provider when one starts (configurable)
4. **Unified queue**
   - provider-neutral `QueueItem` model (`provider`, `id`, `title`, `artist`, `artwork`, `duration`)
   - `GET/POST /api/v1/queue` + WS `queue` event
   - cross-provider "play next" / "add to queue"
5. **Stream Deck**: "Switch provider" key, provider badge on the play/pause key
6. **Tests**: shared adapter contract suite run against every provider with a fake bridge

## Later ideas

- Code signing + auto-update (`electron-updater`) from GitHub Releases
- Synced lyrics overlay, Discord rich presence, Last.fm scrobbling as plugins
- Per-action Stream Deck settings: custom colors, long-press to seek
- macOS/Linux builds (the app is Windows-first; only SMTC specifics are platform-bound)
- Plugin API for third-party plugins (today's plugins are built in and statically registered)
