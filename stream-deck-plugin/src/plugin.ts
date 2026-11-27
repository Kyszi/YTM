import streamDeck from '@elgato/streamdeck'
import type { JsonObject, JsonValue } from '@elgato/utils'
import { PlaylistAction, EqPresetAction, MiniPlayerAction, SleepTimerAction } from './actions/library'
import { DislikeAction, LikeAction, LyricsAction, MuteAction, NextAction, PlayPauseAction, PreviousAction, RepeatAction, ShuffleAction } from './actions/transport'
import { VolumeDialAction, VolumeDownAction, VolumeUpAction } from './actions/volume'
import { ytm } from './client'
import type { ConnectionSettings } from './client'
import { unprotectSecret } from './dpapi'
import { PairingController } from './pairing'

for (const a of [
  new PlayPauseAction(),
  new NextAction(),
  new PreviousAction(),
  new LikeAction(),
  new DislikeAction(),
  new ShuffleAction(),
  new RepeatAction(),
  new VolumeUpAction(),
  new VolumeDownAction(),
  new VolumeDialAction(),
  new MuteAction(),
  new LyricsAction(),
  new PlaylistAction(),
  new EqPresetAction(),
  new SleepTimerAction(),
  new MiniPlayerAction()
]) {
  streamDeck.actions.registerAction(a)
}

type Global = ConnectionSettings & Record<string, unknown>

/** A token typed by hand wins; otherwise the DPAPI blob written by one-click pairing is opened. */
async function applyGlobal(settings: Global): Promise<void> {
  const manual = typeof settings.token === 'string' ? settings.token.trim() : ''
  const token = manual || (settings.tokenEnc ? ((await unprotectSecret(settings.tokenEnc)) ?? '') : '')
  ytm.configure({ ...settings, token })
}

const pairing = new PairingController({
  ytm,
  io: {
    get: async () => (await streamDeck.settings.getGlobalSettings<JsonObject>()) as Global,
    set: (s) => streamDeck.settings.setGlobalSettings(s as JsonObject)
  }
})

// Connection settings (host / port / token) are global and edited in any action's property inspector.
streamDeck.settings.onDidReceiveGlobalSettings<JsonObject>((ev) => void applyGlobal(ev.settings as Global))

// Property Inspector <-> plugin: pairing buttons and status (the inspector cannot call the app's API itself).
const toInspector = (payload: Record<string, unknown>): void => {
  void streamDeck.ui.sendToPropertyInspector(payload as never).catch(() => undefined)
}
pairing.on('view', (view) => toInspector({ event: 'pairStatus', ...view }))
streamDeck.ui.onSendToPlugin<JsonValue>((ev) => {
  const msg = ev.payload as { event?: string; port?: unknown } | null
  if (msg?.event === 'getPairStatus') toInspector({ event: 'pairStatus', ...pairing.current })
  else if (msg?.event === 'pair') {
    const port = Number(msg.port)
    void pairing.pair(Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined)
  } else if (msg?.event === 'forget') void pairing.forget()
})

await streamDeck.connect()
await applyGlobal((await streamDeck.settings.getGlobalSettings<JsonObject>()) as Global)
pairing.start()
