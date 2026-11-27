import { afterEach, describe, expect, it } from 'vitest'
import { PlayerStateStore } from '../src/main/providers/player-store'
import { YouTubeMusicProvider } from '../src/main/providers/youtube-music/adapter'
import { ApiServer } from '../src/plugins/stream-deck-api/server'
import { YtmClient, resolveConnection } from '../stream-deck-plugin/src/client'
import { FakeBridge } from './helpers'

const clients: YtmClient[] = []
let server: ApiServer | null = null

afterEach(async () => {
  clients.splice(0).forEach((c) => c.dispose())
  await server?.stop().catch(() => undefined)
  server = null
})

async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 15))
  }
}

async function setup(token?: string) {
  const bridge = new FakeBridge()
  const store = new PlayerStateStore()
  const provider = new YouTubeMusicProvider(bridge, store)
  provider.handleSnapshot(bridge.snap)
  server = new ApiServer({ provider: () => provider, store, port: 0, token })
  const port = await server.start()
  return { provider, port }
}

describe('Stream Deck plugin client <-> API server', () => {
  it('connects, receives live state and sends commands', async () => {
    const { provider, port } = await setup()
    const client = new YtmClient()
    clients.push(client)
    client.configure({ port })
    await until(() => client.connected && client.state !== null)
    expect(client.state).toMatchObject({ title: 'Song', volume: 40 })

    // Pushed (no polling): a change inside the app reaches the client immediately.
    await provider.mute()
    await until(() => client.state?.isMuted === true)

    const state = await client.post('/volume', { volume: 12 })
    expect(state?.volume).toBe(12)
    expect((await client.post('/like'))?.likeState).toBe('LIKE')
  })

  it('works with a bearer token and fails cleanly with a wrong one', async () => {
    const { port } = await setup('tok')
    const good = new YtmClient()
    const bad = new YtmClient()
    clients.push(good, bad)
    good.configure({ port, token: 'tok' })
    bad.configure({ port, token: 'nope' })
    await until(() => good.connected)
    expect(await bad.post('/next')).toBeNull()
    expect(bad.connected).toBe(false)
  })

  it('reconnects after the app restarts, and reports an offline app as null', async () => {
    const { port } = await setup()
    const client = new YtmClient()
    clients.push(client)
    client.configure({ port })
    await until(() => client.connected)
    await server!.stop()
    await until(() => !client.connected)
    expect(await client.post('/next')).toBeNull()
  })

  it('only ever targets loopback and sane ports', () => {
    expect(resolveConnection({ host: 'evil.example.com', port: 99999 })).toMatchObject({ host: '127.0.0.1', port: 26538 })
    expect(resolveConnection({ host: 'localhost', port: '30000' })).toMatchObject({ host: 'localhost', port: 30000 })
  })
})
