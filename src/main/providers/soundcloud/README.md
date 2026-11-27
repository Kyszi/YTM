# SoundCloud provider (Phase 2)

Planned: `SoundCloudProvider implements MusicProviderAdapter`, hosted in a second
`WebContentsView` (partition `persist:soundcloud`) with its own in-page bridge.
Registering it in `ProviderRegistry` is all the REST/WebSocket API, Stream Deck
plugin, tray and mini-player need. See `ROADMAP.md`.
