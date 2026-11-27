# YTM Desktop

A YouTube Music desktop app for Windows with **built-in Elgato Stream Deck control**, themes, synced lyrics and a
plugin system. Electron + TypeScript + Vite + React/Tailwind.

> Unofficial; not affiliated with Google or YouTube. You need your own YouTube Music account (free or Premium).

## Install (for everyone)

1. Download **`YTM-Desktop-Setup-<version>.exe`** from the [Releases](../../releases) page (or the no-install
   `YTM-Desktop-Portable-<version>.exe`).
2. Run it. It installs **per user**, so **no administrator rights are needed**; you get Desktop and Start Menu shortcuts
   and a normal uninstaller.
3. Open the app and sign in with **your own Google account**. Your login lives only in your own Windows profile
   (`%APPDATA%\YTM Desktop`); nothing is shared between users or sent anywhere else.
4. Windows SmartScreen may say "unknown publisher" (builds are unsigned until a certificate is added): *More info → Run anyway*.
   You can verify a download against `SHA256SUMS.txt` on the release page:
   `Get-FileHash .\YTM-Desktop-Setup-<version>.exe -Algorithm SHA256`.
5. Optional: install the Stream Deck plugin (see below).

Installed builds check GitHub Releases for updates (Settings → General → Updates; can be turned off). The portable build does not self-update.

Trouble signing in? **Settings → General → Google account → Sign out / switch account** wipes the app's login and site data so you can start fresh.

## Features

- **YouTube Music in an isolated `WebContentsView`** with a persistent, per-user session.
- **Google sign-in without embedded-browser blocks**: OAuth device-code login or a cookie import from your normal browser; the music view itself presents a clean Chrome user agent
  (so F12 DevTools works); OAuth/2FA popups open in a child window on the same session.
- **Direct player control** through `movie_player`/`<video>` with selector fallbacks and push-based state (no polling).
- **One volume scale (0-100 integers)** for get, set, up, down and mute; mute never loses your level.
- **Stream Deck**: REST + WebSocket API on `127.0.0.1:26538` and a ready-to-install plugin (play/pause with album art, next,
  previous, volume keys + Stream Deck+ dial, mute, like, lyrics).
- **Windows media keys & SMTC** (title, artist, artwork on the Windows media overlay).
- **Command palette** (`Ctrl+K`): go to Home / Explore / Library / Liked songs / History (the song keeps playing), search YouTube
  Music by typing (`?` forces a search), themes and theme modes, lyrics, EQ presets, speed, sleep timer, settings categories,
  enabling/disabling plugins.
- **Better Lyrics** inside YouTube Music: word-by-word synced lyrics over the LYRICS tab (also for songs where YouTube greys the
  tab out), click-to-seek, smooth centered auto-scroll with a "Resume sync" pill, per-song sync offset, Better / Native switch,
  full-screen theater (`F11` or the player-bar button) with cover art and a mesh backdrop.
- **Floating glass player bar**, thicker hover-scrub progress bar with a time preview, hover-to-enlarge cover, quick buttons
  (mini player, **equalizer**, visualizer, **sleep timer**, devices), an audio quality badge (e.g. `Opus 251 • ~160kbps`) and a compact "Playing / Paused" chip. The equalizer and sleep-timer buttons open theme-matched panels (10-band EQ with presets, bass boost, volume booster, normalizer; countdown timer that can pause, pause + minimize or pause + quit).
- **Categorized Settings** (six categories, live search) and a **Theme mode** switch: Dynamic Album Color / Pure OLED Black /
  Classic YTM Dark / any custom theme, with an accent override, font scale and sidebar declutter toggles.

### Plugins (every one has its own toggle and settings)

| Plugin | What it does | Default |
| --- | --- | --- |
| **Other Devices (phone)** | Shows what you last played on another device (your phone) in the player-bar chip, with one click to continue it here. Reads the account's listening history while this PC is idle and the window is open | on |
| **Stream Deck** | One-click pairing (no token copying), live connected badge and device count, regenerate token, local REST + WebSocket API on 127.0.0.1 | on |
| **System Tray** | Minimize/close to tray, tray controls | on |
| **Mini-Player** | Always-on-top, resizable: 340x110 compact bar or square album-art card; blurred cover, scrolling title, synced lyric line, click-to-seek bar, like / skip | on |
| **Appearance & Themes** | Midnight Black (OLED), Obsidian Glass, Synthwave Dusk, Warm Vinyl, **Dynamic Album Ambient** (colors follow the cover and cross-fade); gradient / blurred album art / your own image or GIF backgrounds; blur 0-40 px, dim 0-90%, UI glass transparency; custom CSS editor. All live. | on |
| **Live Lyrics (Better Lyrics)** | Synced lyrics from [LRCLIB](https://lrclib.net) (word-level when the file has it, estimated word sweep otherwise), then YouTube Music timed lyrics, then plain text; cached locally in `userData/lyrics-cache`; per-song offsets in `lyrics-offsets.json`; in-page view, side panel (`L`), full window and cinema mode | on |
| **Player Bar Enhancements** | Quick buttons, quality badge, "Playing on this PC" pill | on |
| **Sound & Playback** | Loudness normalizer (compressor), fade in/out at track boundaries, playback speed 0.5x-2x with optional pitch change | on (everything off until you use it) |
| **SponsorBlock** | Skips non-music sections (`music_offtopic`) and optionally intros, outros, sponsors; privacy-preserving hash-prefix lookup | off |
| **Global Hotkeys** | Eleven system-wide shortcuts (play/pause, next, previous, volume, mute, like, dislike, mini player, show/hide, palette), click-to-record with conflict detection | off |
| **In-app Shortcuts** | Keys that work while the window has focus (Space, seek, M, F, E, L ...), never while you type in a text field | on |
| **Track Change Notifications** | Native Windows toast with cover art (by default only while the window is unfocused) | off |
| **Scrobbling** | ListenBrainz and Last.fm: now playing + scrobbles after half the song; keys stay local and out of backups | off |
| **Playback Polish** | No "Are you still listening?", resume last song, multi-monitor-safe window position | on |
| **Equalizer & Volume Booster** | 10-band EQ, presets (Flat, Bass boost, Electronic / Dubstep, Hip-Hop, Vocal, Late night, Treble, Rock, Loudness), bass boost, limited booster | off |
| **Audio Visualizer** | Frequency bars or wave above the player bar (and behind lyrics), theme-tinted | off |
| **Sleep Timer** | 5 min to 2 h, custom minutes or end of track, smooth 10 s fade-out, then pause / minimize / quit; moon button on the player bar opens the panel | on |
| **Discord Rich Presence** | Track, artist, cover, progress and a "Listen on YouTube Music" button on Discord (needs your own free Application ID) | off |

**Backup & share:** Settings → Account, Backup & Diagnostics → Backup exports/imports your theme, EQ and plugin preferences as
JSON (the Stream Deck token, scrobbling keys and the background image file are never included). Settings files carry a schema
version and are upgraded automatically on launch.

**Known limits:** Windows notifications from Electron cannot carry skip / like buttons, so the toast is informational (use media
keys, hotkeys or the mini player to act). Smooth transitions fade each song out and in; a true overlapping crossfade needs two
players and is not possible on YouTube Music's single one. There is no phone / LAN remote: the local API stays loopback-only.

**Privacy:** lyrics lookups send the track title/artist to `lrclib.net`; Discord presence (only if enabled) shares what you play
with your local Discord client; scrobbling (only if enabled) sends title/artist to Last.fm / ListenBrainz; SponsorBlock (only if
enabled) sends the first 4 characters of a hash of the video id to `sponsor.ajay.app`; update checks contact GitHub. Nothing
else leaves your PC.

## Build from source

Requirements: **Windows 10/11**, **Node.js 24** (>= 20.19 works for the app; the Stream Deck plugin runs on the Node 24
runtime bundled with Stream Deck 7.1+).

```powershell
git clone <your-repo-url> ytm-desktop
cd ytm-desktop
npm install
npm run dev
```

> **npm 12 note:** npm 12 skips dependency install scripts, so Electron's binary may not be downloaded. This repo handles it:
> `npm install` (postinstall), `npm run dev` and `npm run dist:win` all run `scripts/ensure-electron.mjs`, which downloads the
> binary if it is missing. You can also run it yourself: `npm run ensure`.

| Script | What it does |
| --- | --- |
| `npm run dev` | Electron + Vite with hot reload |
| `npm run typecheck` | `tsc --noEmit` for everything (app, tests, renderer, Stream Deck plugin) |
| `npm test` | Vitest (security validators, LRCLIB parser/cache, themes, sleep timer, API, bridge, ...) |
| `npm run build` | Production build into `out/` |
| `npm run dist:win` | NSIS installer + portable `.exe` in `release/` |
| `npm run build:plugin` | Builds, validates (Elgato schema) and packs `stream-deck-plugin/dist/com.ytmdesktop.streamdeck.streamDeckPlugin` (`build:streamdeck` is an alias) |
| `npm run checksums -- <files>` | Writes SHA-256 sums (`node scripts/checksums.mjs release/SHA256SUMS.txt <files>`) |
| `npm run icons` | Regenerates every icon (app, tray, Stream Deck) from code |

## Playing on your phone

YouTube Music has **no live "playing on another device" signal**. Its web client only knows devices you actively connect to through
Cast / TV pairing, your phone's player is never listed, and Electron has no Cast media-router at all. So the app cannot show your phone's
live playback state, and no setting changes that.

What it does instead (plugin **Other Devices (phone)**): while this PC is idle and the window is open, it asks your account's listening
history for the newest entry (about one small request every 30 s; nothing while playing, minimized or in the tray). If that entry is
not something this PC played, the status chip in the player bar turns amber: **Other device: <title>**. Click it (or use the palette command
*Continue on this PC*) to start that track here. The wording stays honest: *probably playing* only when the entry appeared recently enough
that it can still be running, otherwise *last played*. Works with a cookie sign-in and with the OAuth device-code sign-in. Settings ->
Devices & Integrations -> Other Devices shows exactly what it last saw, or why it could not check.

## Footprint

Measured on Windows 11 with the packaged app (private memory summed over every process, CPU as a share of one core, 30 s averages,
muted playback; both ads and the YouTube page itself are included, which is why playing is not zero):

| | before | now |
| --- | --- | --- |
| Idle, window open | 438 MB, 9.2 % CPU | 424 MB, 3.3 % CPU |
| After using Settings / palette / equalizer, closed, 60 s later | 507 MB, 10 processes | 430 MB, 7 processes |
| Playing | 642 MB, 17.7 % | 560 MB, 16.9 % |
| Playing, window minimized | 645 MB, 11.5 % | 564 MB, 8.6 % |
| Paused, window minimized | 640 MB, 3.2 % | 557 MB, 0.5 % |
| Installer / installed size | 116.8 MB / 363.9 MB | 101.2 MB / 286.3 MB |

(An earlier build also had a lyrics render loop that ran 60 times a second even with no lyrics on screen: about 1.2 GB and 40-55 % of a
core while idle. That is fixed: the loop now runs only while lyrics are visible and something is changing.)

What keeps it lean: a demand-driven lyrics loop, background throttling that follows playback (paused and hidden costs almost nothing),
timers that exist only while their feature is in use, a small `node:http` API instead of a framework, per-window code bundles,
and Settings / palette / popover / lyrics windows that are released 45 s after closing. The installer ships one Chromium locale
(the app's UI is English), and skips the WebGPU shader compiler.

## Install the Stream Deck plugin

1. `npm run build:plugin` (or download the `.streamDeckPlugin` from a GitHub Release).
2. Double-click `com.ytmdesktop.streamdeck.streamDeckPlugin`; the Elgato Stream Deck app (7.1+) installs it.
3. Drag actions from the **YTM Desktop** category onto your keys/dials.
4. **Connect, no token to copy.** Start YTM Desktop. The plugin asks to pair by itself: a panel appears in YTM Desktop
   ("Allow Elgato Stream Deck to control playback?") with a 4 digit code. Press **Allow**. Alternatives:
   - In YTM Desktop: Settings -> Devices & Integrations -> **Connect Stream Deck**. The plugin pairs within a few seconds.
   - In the Stream Deck app: open any YTM Desktop key and press **Pair with YTM Desktop** (the code is shown there too).
   The plugin stores the token protected with Windows encryption (DPAPI). **Advanced / Manual token** is there for
   headless or custom setups. To disconnect everything: **Regenerate token** in Settings.

| Action | Key / dial behavior |
| --- | --- |
| Play / Pause | Album art with the title and artist (wrapped, scrolling or hidden, your choice) and a pause badge while paused |
| Next / Previous | Skip; previous restarts the track if it's already playing |
| Like / Dislike | The thumb lights up (or turns upside down for dislike) to match the current track |
| Shuffle / Repeat | Shows shuffle on/off and the repeat mode (off, all, one) |
| Volume Up / Down | Press for a step (configurable), hold to repeat; shows the current % |
| Mute / Unmute | Turns into a red speaker while muted |
| Dial (Stream Deck+) | Rotate = volume or scrub the track; press = mute or play/pause; tap the strip = play/pause. The strip shows cover, title, artist and a bar |
| Play Playlist | Pick one of your YouTube Music library playlists in the key's settings (listed live from the app) |
| Equalizer Preset | Applies a preset, lit while active; press again to switch the equalizer off |
| Sleep Timer | Starts the chosen duration, shows the countdown, press again to cancel |
| Mini Player | Shows / hides the mini player |
| Lyrics | Opens / closes the live lyrics view |

API reference: [docs/API.md](docs/API.md). Security review: [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md).

## Releasing via GitHub

1. Set your GitHub user in `electron-builder.yml` (`publish.owner`) and `repository.url` in `package.json`. (CI overrides the owner and
   repo from the repository automatically, but local builds use these.)
2. Bump `version` in `package.json` and `Version` in the Stream Deck `manifest.json` (`x.y.z.0`).
3. `git tag v0.2.0 && git push --tags`.
4. `.github/workflows/release.yml` type-checks, tests, builds the installer, portable exe and `.streamDeckPlugin`, writes
   `SHA256SUMS.txt`, and attaches everything (plus `latest.yml` for auto-update) to a GitHub Release.
5. **Code signing (optional):** add repository secrets `CSC_LINK` (base64 `.pfx` or URL) and `CSC_KEY_PASSWORD`; the workflow already
   passes them to electron-builder. While they are empty, builds are simply unsigned.

## Project layout

```
src/
  shared/       types, IPC names, volume math, theme catalog, fuzzy search (used everywhere)
  main/         bootstrap, windows, session hardening, settings, providers, security validators, commands, backup, updater
  preload/      shell.ts (UI bridge), ytm-relay.ts + inject/* (in-page player bridge, UA patch)
  plugins/      stream-deck-api, tray, mini-player, appearance, lyrics, equalizer, audio-graph, visualizer,
                sleep-timer, discord, playback-polish
  renderer/     React + Tailwind: titlebar, settings, appearance tab, lyrics view, palette, mini-player
stream-deck-plugin/   @elgato/streamdeck plugin (TypeScript, bundled with esbuild, vendored property-inspector UI)
tests/                Vitest suites
```

### Writing a plugin

Add `src/plugins/<name>/index.ts` exporting a `PluginDefinition` (`id`, `defaults`, `fields`, `start(ctx)`), then list it in
`src/plugins/registry.ts`. `fields` generates the settings UI; `start` returns a disposer; `ctx.registerCommands` adds palette entries.

## Troubleshooting

- **Sign-in**: Google refuses sign-in inside Electron windows (and browsers started with a debugging port), so the app never opens
  Google's login itself. *Sign in* (or Settings -> General -> **Sign in...**) offers:
  1. **Code login** (OAuth device flow): create your own "TVs and Limited Input devices" OAuth client (3-step guide in the panel),
     the app shows an 8-character code, you approve it at google.com/device in your normal browser. The refresh token is stored
     encrypted with Windows secure storage and refreshed automatically; the access token is attached to `music.youtube.com/youtubei/*`
     requests (only when no cookie session exists). Experimental: the YouTube Music web page itself signs in with cookies.
  2. **Cookies from your normal browser**: open music.youtube.com there, then in DevTools (F12 -> Network) copy any request as
     cURL (or paste a cookie-extension JSON / cookies.txt) and import it. Only youtube.com / google.com cookies are kept.
- **Stream Deck shows "disconnected" after updating**: the API now requires a token by default; paste it into the Connection settings (see above).
- **Port 26538 in use**: change it in Settings -> Devices & Integrations -> Stream Deck -> Advanced, then press Pair in the plugin again.
- **Media keys do nothing / fire twice**: Settings -> Shortcuts, Tray & Window -> Media keys: switch Native (SMTC) / Global shortcuts, then restart.
- **Debugging the YouTube view**: `F12` in the main window.
- **Data location**: `%APPDATA%\YTM Desktop` (settings, window state, last played, lyrics cache, backgrounds).

## License

MIT, see [LICENSE](LICENSE). The Stream Deck property-inspector library in `stream-deck-plugin/**/ui/vendor` is Elgato's
`sdpi-components` (MIT / BSD-3-Clause for Lit), see the notice in that folder.
