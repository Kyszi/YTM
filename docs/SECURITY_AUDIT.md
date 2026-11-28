# Security audit

Scope: Electron main process, preloads, React renderer windows, the YouTube Music view, the local
Stream Deck API server, packaging/dependencies. Method: manual review of every trust boundary,
fixes applied in-tree, regression tests for each fix (`tests/security*.test.ts`, `tests/api.test.ts`).

## Trust boundaries

| Boundary | Who is on the other side | Controls |
| --- | --- | --- |
| `music.youtube.com` view | Third-party web page (untrusted) | Sandbox + context isolation, own preload (no `ipcRenderer` exposed to the page), permission allow-list, navigation limited to https YouTube/Google, state it sends is rebuilt field-by-field |
| Our React windows (titlebar, settings, mini-player, lyrics, palette) | Our code | Same sandbox settings, navigation/popups blocked, IPC accepted only from these windows' main frame |
| Local API (`127.0.0.1:26538`) | Any process on the PC and any web page in the user's browser | Loopback bind, Host + Origin checks, optional bearer token, strict body validation |
| `app-asset://` | Our UI + the YouTube page asking for images | One folder, one clean segment, image extensions only, no symlinks |
| Update feed | GitHub Releases over https | `electron-updater` verifies the `latest.yml` SHA-512 of the installer |

## Results

### Fixed during this audit

| # | Finding | Severity | Fix |
| --- | --- | --- | --- |
| 1 | `general:set` IPC merged an arbitrary renderer-supplied object into settings | Medium | `sanitizeGeneralPatch`: known keys, exact types only |
| 2 | `shell.openExternal` accepted `http://` (and the check was inline in two places) | Medium | Single `openExternalSafe()`; **https only**, no credentials in URL, no control chars, ≤2048 chars. A source-scan test fails if `openExternal` is called anywhere else |
| 3 | IPC senders were authenticated by URL only | Medium | Handlers now require the sender to be a `WebContents` we created (`WindowManager.ownsRenderer`), the **main frame**, **and** a trusted origin. Sub-frames and the YouTube page can't reach any channel |
| 4 | IPC arguments only loosely typed (`String(id)`, `Boolean(x)`, `Number(arg)`) | Medium | Plugin ids/action ids regex-validated; commands allow-listed; numbers range-checked; settings patches limited to string/number/boolean with size caps |
| 5 | Player state pushed by the web page was trusted as-is and flowed into the API, tray, Discord and the UI | Medium | `sanitizeSnapshot` rebuilds it: strict types, lengths, ranges, https-only artwork, video-id charset. Applied to both pushed and polled snapshots |
| 6 | Default session had no permission policy; YouTube session allowed `notifications` | Low | Default session denies every permission; YouTube session allows only `media`, `mediaKeySystem`, `fullscreen`, `clipboard-sanitized-write` (request **and** check handlers) |
| 7 | Our own React pages could be navigated / open windows | Low | `lockdownRenderer`: `will-navigate` blocked, window-open denied, `<webview>` attachment prevented globally |
| 8 | Renderer CSP lacked `object-src`, `base-uri`, `form-action`, `frame-src` | Low | Added; `connect-src` limited to self + localhost dev server |
| 9 | Debugger (CDP) was attached to the YouTube view for the UA override | Low | Removed (and from the sign-in window too). `navigator.userAgentData` is normalised by a preload patch instead (no automation signal, DevTools unaffected) |
| 10 | Zod (transitive, via `@elgato/streamdeck`) had a high-severity advisory | High (dev/plugin) | Forced to the patched 4.6.7 through an npm `overrides` entry (`$zod`). `npm audit` reports 0 high / 0 critical |

### Hardening pass 3 (UI overhaul release)

Found by re-auditing every boundary against the checklist below and by driving the built app over the DevTools protocol.
Each row has a regression test in `tests/hardening.test.ts` or `tests/security.test.ts`.

| # | Finding | Severity | Fix |
| --- | --- | --- | --- |
| 11 | **Microphone / camera capture was grantable to the YouTube page**: the `media` permission was on the allow-list, so a compromised or malicious page could open `getUserMedia` with no prompt | Medium | The *request* for `media` is now always denied. The *check* still answers yes, because that is what lets Chromium reveal audio-output device names for the "Audio output" palette commands. Verified live: `getUserMedia` -> `NotAllowedError`, `enumerateDevices` -> labelled outputs |
| 12 | In-app navigation allow-list was every `*.google.com`, `gstatic.com` and `googleusercontent.com` host, i.e. far wider than needed (`support.google.com`, `play.google.com` ...) | Low | `isFirstPartyUrl` now allows https `youtube.com` + subdomains and `consent.google.com` only (no credentials in the URL). Google sign-in hosts are still intercepted and sent to the sign-in panel; everything else opens in the default browser |
| 13 | Server-side redirects of the music view were only checked for Google sign-in, so a redirect chain could leave the allow-list | Low | `will-redirect` (main frame) now blocks any target outside the allow-list |
| 14 | Scrobbler secrets (ListenBrainz token, Last.fm key/secret/session) and the API bearer token were **plain text in `settings.json`** | Medium | Every setting declared `secret: true` is encrypted with Windows secure storage (DPAPI) on disk (`enc:v1:` prefix) and only decrypted in memory. Legacy plain-text values are migrated on first start. If the OS cannot encrypt, values are kept (never dropped) and a warning is logged. A test fails if a secret field is ever missing from the backup exclusion list |
| 15 | The local API's bearer token was **optional and off by default**, so any process on the PC could control playback | Medium | Token required by default, generated automatically (144-bit). Existing installs that never changed the setting get one on the next start: paste it into the Stream Deck "Connection" settings once |
| 16 | The API server was restarted a second time right after start because storing the freshly generated token looked like a settings change | Low | Generating the token no longer triggers a restart |
| 17 | Shipped renderer CSP still allowed `ws://localhost:*` / `http://localhost:*` (needed only by the dev server) and lacked `font-src`, `media-src`, `worker-src`, `manifest-src` | Low | Production build strips localhost from `connect-src` (verified in `out/renderer/index.html`: `connect-src 'self'`); added the missing directives |
| 18 | `safeStorage` synchronous API (used for the sign-in token and the new secret encryption) is deprecated in Electron 45 and logged a warning on every launch | Low | Migrated to the async API (`isAsyncEncryptionAvailable`, `encryptStringAsync`, `decryptStringAsync`); existing encrypted files still decrypt. Writes are serialized |
| 19 | Sign-in client id / secret IPC arguments had no length cap | Low | Capped at 512 characters |
| 20 | `<webview>` was blocked at runtime only | Info | `webviewTag: false` is now explicit on every view |

New surface added by this release and how it is contained:

| Feature | Control |
| --- | --- |
| Equalizer / sleep-timer panels | A third React page in the main window. The YouTube page can only send the whitelisted action names `eq` / `sleep`; all settings go through the existing validated `plugins:*` IPC from our own sandboxed page |
| Library playlists and audio outputs in the palette | The page is untrusted: its answers are parsed by `parsePlaylists` / `parseAudioOutputs` (strict id charsets, control characters stripped, length and count caps, no duplicates). Commands carry an index, never page text, as their id; ids that reach the page go through `JSON.stringify` |
| Back / forward | Main-process `navigationHistory` calls only; no URL ever crosses the IPC |
| Shuffle / repeat | Two more whitelisted bridge commands that click the player bar's own buttons |

### Known remaining items

- `npm audit`: 6 moderate, all `minimatch` inside `electron-builder` (build tooling only, never shipped). npm's only suggested fix
  is a downgrade to `electron-builder@25.1.0`, which is not a fix. Re-check when upstream moves.
- Electron `45.5.0` (patch) is available; update with `npm update electron` and re-run `npm test`.

### Hardening pass 4 (Stream Deck pairing, shortcuts)

Verified against the running app (real Windows DPAPI, real key presses, real mouse clicks), not only unit tests.

| # | Finding | Severity | Fix |
| --- | --- | --- | --- |
| 21 | **Electron's native message box on Windows ignores `cancelId` and the default button.** In an isolated test with `buttons: ['Allow','Deny'], defaultId: 1, cancelId: 1`, pressing **Esc returned Allow**. A consent prompt built on it could approve a pairing from a stray key press | High (for the prompt) | Pairing consent no longer uses a native dialog. Our own panel (sandboxed React page) is the only surface: **Deny is focused** (Enter / Space deny), Esc, click-outside, the close button and a 60 s timeout all deny, and Allow is disabled for 0.8 s and needs a deliberate click. The decision logic is a pure class (`PairConsent`) with tests for every way of answering |
| 22 | The pairing panel is reused between requests; the second request briefly inherited the first one's prompt id, an enabled Allow button and focus on Allow (found by the live test; the id check made the stale answer harmless, but the UX was wrong) | Medium | The panel is remounted on every show (fresh prompt, Allow disabled again, Deny focused). Stale or forged ids are ignored by `PairConsent` |
| 23 | Secrets (API token, scrobbler keys) were sent in clear text to **every** window (title bar, mini-player, lyrics, popover) through `plugins.list()` and its change broadcast | Medium | Renderers receive a mask. Only the Settings window can fetch a real value (`plugins:reveal-secret`, one declared secret at a time, sender-checked), and only on Show / Copy. Writing the mask back is ignored, so an edit can never replace a real secret |
| 24 | New unauthenticated surface (the pairing handshake) | design | Exactly three public routes (`/pair/ready`, `/pair/request`, `/pair/status`); Host and Origin checks still apply; the token is delivered once, only to the requester that holds the secret poll key (header, not URL); one open request at a time, 6 requests per minute, 5 s cool-down after a denial, 1 minute lockout after three; the pairing state is dropped whenever the token changes |
| 25 | Where should the paired token live on the Stream Deck side? Its `globalSettings` are plain JSON | design | The plugin stores a **Windows DPAPI** blob (current user) via .NET `ProtectedData`; the secret is passed on **stdin** (never on a command line), the PowerShell path is absolute, and a malformed blob is refused before anything is spawned. If DPAPI is unavailable the token is stored as before and the Property Inspector says so |
| 26 | New command channel for keys (`POST /command`) | design | Whitelist regex on the id (equalizer preset, sleep timer, mini player, shuffle, repeat); anything else is `400`. Playlist ids are checked against a plain-id pattern; playlist titles from the page are stripped and capped |
| 27 | SVG key pictures embed track titles that come from a web page | design | Every string is XML-escaped; a test renders hostile titles and asserts that the only elements in the document are ones the plugin wrote. Artwork is only fetched from Google image hosts over https, size-capped |
| 28 | No custom protocol / deep link | design | The requested `ytmdesktop://pair?token=` form was **not** built: a token in a URL ends up in process lists, browser history and logs. A local handshake with explicit consent gives the same one-click result without that exposure. A test fails if the app ever registers a protocol handler |

Checked, no change needed:

- WebSocket handshake needs the token (live: no token 401, wrong token 401, browser Origin 403, valid token opens). After "Regenerate token" the old token is refused and the plugin detects the 401 and asks to pair again.
- Pushed state is already rebuilt field by field (`sanitizeSnapshot`); the live feed carried no control characters.
- The plugin and pairing code contain no log statement that mentions a token, key or password (a test scans for it).

### Hardening pass 5 (other devices, lean build)

| # | Finding | Severity | Fix |
| --- | --- | --- | --- |
| 29 | The "Are you still listening?" auto-dismisser clicked the **first button of any `yt-confirm-dialog-renderer`** on the page (delete playlist, sign out ...), and would also "Continue" a prompt saying playback moved to **another device**, taking playback back from a phone | Medium | Only the real idle prompt is answered: `ytmusic-you-there-renderer`, or a confirm dialog whose text says so (`isStillListeningDialog`). Any text mentioning another / other device, your phone or "playing on" is explicitly excluded. Tests cover unrelated dialogs and the other-device wording |
| 30 | New in-page request (listening history, for the Other Devices feature) | design | Same-origin `fetch` to `/youtubei/v1/browse` with the page's own session; it signs like the web client (SAPISIDHASH, the cookie value never travels) or relies on the existing bearer rule (attached only to `music.youtube.com/youtubei/*`, never next to a cookie session). Nothing is sent anywhere else. The page is untrusted, so its answer is **parsed and re-validated in the main process** (strict video-id pattern, control characters stripped, lengths and counts capped, bounded walk over the document), and any text reaching the player-bar chip travels as JSON and is set with `textContent` (verified live: a hostile title stayed inert text) |
| 31 | The control API's HTTP layer (Fastify) was a large dependency tree for ~15 loopback routes | design | Replaced by a small `node:http` layer with the same behaviour: 16 KB body cap (413), JSON only (415 / 400), exact-match routing (404), one error handler that never leaks internals, no CORS headers, request / header timeouts. Removes ~7 MB of third-party code (pino, ajv, find-my-way ...) from the shipped app. Covered by `tests/mini-http.test.ts` plus the existing API suites |
| 32 | Lazily created windows (Settings, palette, popover, lyrics) stayed alive forever after one use | Info | Released 45 s after closing; they are recreated on demand. Less long-lived renderer surface |

### Reviewed after the v0.2 features were added

| Feature | Risk considered | Control |
| --- | --- | --- |
| Custom backgrounds | Path traversal, executable renamed to `.png`, huge files, symlinks | Picker file is size-capped (25 MB) and **magic-byte sniffed** (PNG/JPEG/GIF/WebP/AVIF only; SVG rejected), copied under a generated name; `app-asset://` serves one sanitized segment from one folder, image extensions only, no symlinks, 50 MB cap; the setting value is re-sanitized on write and on read |
| `app-asset://` scheme | `bypassCSP` lets any page load from it | Only image files from `userData/backgrounds` can ever be returned; registered per session (UI + YouTube) |
| Custom CSS editor | CSS is code-adjacent | Applied as a *user-origin stylesheet* via `insertCSS` (cannot run script), 40 KB cap, local user's own input only |
| Lyrics (LRCLIB + YouTube) | Network fetch, text from a web page | Fixed https host; response parsed defensively (bounded lines/length, control chars stripped); YouTube text is bounded and sanitized; cache keys are SHA-1 hex only (no path from input); outages are never cached as "no lyrics" |
| Audio graph / visualizer | Page-origin data into main | Frames validated (exactly 32 ints 0-255) and only accepted from the YouTube view's main frame; sent only to the lyrics view |
| Command palette | Arbitrary command execution from a renderer | Commands are an allow-list registered in main; the renderer can only send an id (regex-checked); unknown ids ignored |
| Settings import | Malicious file | ≤1 MB, strict schema: known plugins and keys only, exact value types, string caps; `__proto__` inert; token / image / launch-at-login never imported; user confirmation required |
| Discord RPC | Local IPC | Talks only to Discord's local named pipe; frame decoder rejects oversized/invalid headers; presence strings and URLs sanitized; off by default |
| Auto-update | Downgrade / tampering | `electron-updater` verifies the installer hash from `latest.yml` (https, GitHub); portable and dev builds never update |
| Global shortcuts | Hotkey hijacking text input | The `L` key is ignored while a text field in the YouTube page is focused (reported by the preload) |

### Sign-in (Google web sign-in window + cookie import)

| Risk | Control |
| --- | --- |
| Launching browsers with special flags | Never. The app spawns no process (a test scans `src/` for `child_process`, `remote-debugging`, `chrome.exe`/`msedge.exe`) |
| Sign-in window loading arbitrary sites | It starts at `accounts.google.com/ServiceLogin`, navigations are limited to https Google / YouTube / gstatic hosts, anything else opens in the default browser, popups never create windows, no `<webview>` |
| Isolation | `sandbox`, `contextIsolation`, no Node, a tiny sandboxed preload (`preload/signin.ts`, only `webFrame`: it aligns `navigator.*` with the identity in use). It shares only the `persist:ytm` session with the player, so the login cookies reach it directly; no tokens ever pass through our code |
| Browser fingerprint | No `Electron`, no app name, no debugger, no automation switches. The window tries a **Firefox** identity first (Firefox UA, no client hints, `navigator.userAgentData` / `window.chrome` removed) and, if Google answers with `/v3/signin/rejected`, restarts the flow with a **Chrome** identity (UA, client hints and `navigator.userAgentData` all agree, Chromium version from `process.versions.chrome`). Only the sign-in window's own requests get the Firefox headers (matched by `webContentsId`); every other view keeps Chrome. `YTMD_SIGNIN_UA=chrome|firefox` forces one identity for diagnostics. If both are rejected, a dialog points to the cookie import |
| Navigation events | Electron 45 reports link clicks and script navigations (`location.assign`, which YouTube Music's sidebar *Sign in* button uses) only through `will-frame-navigate`; `will-navigate` never fires for them. The music view, the sign-in window and our own pages therefore guard `will-frame-navigate` (main frame) as well |
| Completion | The window closes itself when it lands back on `https://music.youtube.com` and a session cookie exists; cookies are flushed to disk and the player reloads |
| Sign out | *Sign out / switch account* (after confirmation) clears cookies and all site data of the partition and reloads YouTube Music |
| Cookie import | Accepts JSON, cookies.txt, or a DevTools cURL / Cookie header; only youtube.com / google.com, validated names/values, size cap 512 KB, `__Host-`/`__Secure-` rules, expired dropped |

### Verified OK (no change needed)

- Every `BrowserWindow` / `WebContentsView`: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
  Enforced by `tests/security-source.test.ts` (also forbids `webSecurity: false`, `allowRunningInsecureContent`,
  `nodeIntegrationInSubFrames`, `enableRemoteModule`, `eval`/`new Function` in main).
- Packaged binary fuses: `runAsNode` off, `NODE_OPTIONS` and `--inspect` off, ASAR integrity on, only-load-from-ASAR on,
  cookie encryption on (Google session cookies are DPAPI-encrypted at rest).
- Local API:
  - Binds only to `127.0.0.1` (the server refuses any other host; tested).
  - Rejects any request with a non-loopback `Host` (DNS rebinding) and **any request that carries an `Origin` header**
    (all browser cross-site requests, REST and WebSocket upgrade). No CORS headers are ever sent.
  - Bearer token compared in constant time (`timingSafeEqual`), accepted via header or `?token=` (header preferred:
    query strings can end up in logs).
  - JSON bodies ≤16 KB, WebSocket frames ≤16 KB, volume/step range-checked, unknown paths close the socket.
- No remote code loading: the app only loads its own bundle, `https://music.youtube.com`, and Google sign-in pages.
- Cookies/session live in the current user's `app.getPath('userData')`; nothing is shared between Windows users and
  no tokens or paths are hard-coded.

### Residual risks (accepted, documented)

- **Other local processes** can call the API when no token is set (default, by design for easy setup). Turn on the
  bearer token in Settings if you share the PC with untrusted software.
- **Unsigned builds**: Windows SmartScreen warns, and the installer's authenticity rests on `SHA256SUMS.txt` from the
  release. Add `CSC_LINK`/`CSC_KEY_PASSWORD` secrets to sign (workflow is ready).
- **`npm audit`: 6 moderate** findings remain, all `minimatch` (ReDoS on pattern strings) inside `electron-builder`.
  This is build-time tooling that never ships in the app and only processes our own config globs. npm's suggested
  "fix" is to downgrade `electron-builder` to 25.1.0, which would be a regression; waiting for upstream.
- The YouTube page itself is a large third-party app; Chromium's sandbox and the controls above are the defence.
- The Discord Rich Presence plugin (when enabled) talks to the local Discord client over its named pipe and shares
  track title/artist/art; it is off by default.

## How to re-run the checks

```
npm test            # includes the security suites
npm audit --audit-level=high
```
