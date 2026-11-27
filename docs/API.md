# Local control API

Served by the **Stream Deck API Server** plugin. Bound to `127.0.0.1` only (default port `26538`, configurable in
Settings → Plugins). All volumes are **integers on a 0–100 scale**, for reads, writes and relative steps.

## Security model

- Loopback only. The server refuses to bind anywhere else.
- Requests whose `Host` is not `127.0.0.1` / `localhost` / `[::1]` are rejected (DNS-rebinding protection).
- Requests carrying a browser `Origin` header are rejected, so a web page you visit can't drive your player.
  curl, scripts and the Stream Deck plugin don't send one.
- Bearer token, **required by default** (Settings → Stream Deck API Server → "Require bearer token"; the token is generated on
  first launch and stored encrypted with Windows secure storage): `Authorization: Bearer <token>`, or `?token=<token>` on the
  WebSocket URL. Turning the requirement off lets any program on this PC control playback.

## Pairing (the only requests that work without the token)

A client gets the token by asking the user, never by a URL or a command line:

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/pair/ready` | `{ armed, tokenRequired }`: whether the user opened "Connect Stream Deck" in Settings |
| POST | `/pair/request` | Body `{ "client": "Elgato Stream Deck" }`. Shows the consent panel in YTM Desktop. Returns `{ id, pollKey, code, expiresIn }`; `429` when too many requests were made or declined, `409` while one is already waiting |
| GET | `/pair/status?id=<id>` | Header `x-pair-key: <pollKey>`. `{ state: pending \| approved \| denied \| expired }`; `approved` carries the token **exactly once**. Wrong key or id: `404` |

The consent panel shows the same `code` the client received; Deny is the default (Esc, clicking outside and closing the panel
all deny) and Allow needs a deliberate click. After a denial there is a 5 s cool-down, after three in a row a 1 minute lockout.
Host and Origin checks apply to these routes too, so a web page can never start a pairing.

## REST: `/api/v1`

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| GET | `/state` | | Full now-playing state (below) |
| POST | `/play`, `/pause`, `/toggle-play` | | |
| POST | `/next`, `/previous` | | |
| POST | `/volume` | `{ "volume": 0..100 }` | 400 when missing / out of range |
| POST | `/volume/up`, `/volume/down` | `{ "step": 5 }` (optional, 1–100, default 5) | clamped at 0 / 100 |
| POST | `/mute`, `/unmute`, `/toggle-mute` | | Mute keeps the previous volume |
| POST | `/like` | | Toggles like (liking a liked track removes it) |
| POST | `/dislike` | | Toggles dislike |
| POST | `/lyrics/toggle` | | Opens/closes the lyrics view (404 when the Live Lyrics plugin is off) |
| POST | `/shuffle`, `/repeat` | | Toggle shuffle / cycle repeat (off, all, one) |
| POST | `/seek` | `{ "time": seconds }` | 0 to 86400 |
| GET | `/playlists` | | `{ playlists: [{ id, title }] }` from the sidebar of the signed-in account |
| POST | `/playlists/play` | `{ "id": "PL..." }` | Starts that playlist |
| POST | `/command` | `{ "id": "eq:toggle:bass-boost" }` | Whitelisted app commands only: `eq:toggle:<preset>`, `eq:preset:<preset>`, `sleep:toggle:<minutes\|track>`, `sleep:start:<n>`, `sleep:cancel`, `app:mini-player`, `playback:shuffle`, `playback:repeat`. Anything else is `400` |
| GET | `/extras` | | `{ eq: { enabled, preset }, sleep: { active, remaining }, mini: { visible } }` |

Every `POST` answers `{ "ok": true, "state": <state> }`. Errors are `{ "error": "..." }` with `400` (bad input),
`401` (token), `403` (host/origin), `503` (player not ready yet).

### State object

```json
{
  "activeProvider": "youtube-music",
  "hasTrack": true,
  "isAd": false,
  "videoId": "dQw4w9WgXcQ",
  "title": "Never Gonna Give You Up",
  "artist": "Rick Astley",
  "album": "Whenever You Need Somebody",
  "artworkUrl": "https://lh3.googleusercontent.com/...=w544-h544-l90-rj",
  "duration": 213,
  "currentTime": 42.3,
  "isPlaying": true,
  "volume": 65,
  "isMuted": false,
  "shuffle": false,
  "repeat": "NONE",
  "likeState": "INDIFFERENT",
  "updatedAt": 1795535787635
}
```

`likeState` is one of `LIKE`, `DISLIKE`, `INDIFFERENT`, `UNKNOWN`. `isAd` is true while an advertisement plays (title/artist then describe the
ad). `currentTime` has 0.1 s resolution.

## WebSocket: `ws://127.0.0.1:26538/ws`

Frames are JSON `{ "type": string, "data": any }`.

- `state`: full state object. Sent on connect and instantly whenever the track, play/pause, volume, mute or like
  state changes.
- `progress`: `{ currentTime, duration }`, at most once per second while only the playback position changes.

Client → server: `{ "type": "ping" }` → `{ "type": "pong" }`, `{ "type": "get-state" }` → `state`.

## Examples

```powershell
curl http://127.0.0.1:26538/api/v1/state
curl -X POST http://127.0.0.1:26538/api/v1/toggle-play
curl -X POST http://127.0.0.1:26538/api/v1/volume -H "content-type: application/json" -d "{\"volume\":40}"
curl -X POST http://127.0.0.1:26538/api/v1/volume/up -H "content-type: application/json" -d "{\"step\":10}"
```
