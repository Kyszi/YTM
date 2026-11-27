// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RemoteTracker, describeRemote, parseDuration, parseHistory, sanitizeHistoryItems, shouldPoll } from '../src/shared/history'
import { fetchHistory } from '../src/plugins/other-devices/inject'

// ---------------------------------------------------------------------------------------------- fixtures
const run = (text: string, extra: Record<string, unknown> = {}) => ({ text, ...extra })
const row = (videoId: string, title: string, artist: string, duration: string) => ({
  musicResponsiveListItemRenderer: {
    playlistItemData: { videoId },
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [run(title, { navigationEndpoint: { watchEndpoint: { videoId } } })] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [run(artist), run(' • '), run('Some Album')] } } }
    ],
    fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: { runs: [run(duration)] } } }]
  }
})
/** The shape of the real history browse response: a section list of dated shelves of list items. */
const historyResponse = (...shelves: { title: string; rows: unknown[] }[]) => ({
  contents: {
    singleColumnBrowseResultsRenderer: {
      tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: shelves.map((s) => ({ musicShelfRenderer: { title: { runs: [run(s.title)] }, contents: s.rows } })) } } } }]
    }
  }
})
const TODAY = historyResponse(
  { title: 'Today', rows: [row('abc123XYZ_-', 'Ascension', 'Mac Miller', '4:52'), row('def456UVW_1', 'Objects in the Mirror', 'Mac Miller', '5:41')] },
  { title: 'Yesterday', rows: [row('ghi789RST_2', 'Old Song', 'Someone', '1:02:03')] }
)

describe('parseHistory', () => {
  it('reads the newest-first list with title, artist and duration', () => {
    expect(parseHistory(TODAY)).toEqual([
      { videoId: 'abc123XYZ_-', title: 'Ascension', artist: 'Mac Miller', durationSec: 292 },
      { videoId: 'def456UVW_1', title: 'Objects in the Mirror', artist: 'Mac Miller', durationSec: 341 },
      { videoId: 'ghi789RST_2', title: 'Old Song', artist: 'Someone', durationSec: 3723 }
    ])
  })

  it('keeps working when YouTube moves the list around (it searches for items, it does not follow a fixed path)', () => {
    const moved = { wrapper: { deeper: [{ unrelated: true }, { another: { musicShelfRenderer: { contents: [row('abc123XYZ_-', 'Moved', 'A', '3:00')] } } }] } }
    expect(parseHistory(moved)[0]).toMatchObject({ title: 'Moved' })
  })

  it('finds the video id in a watch endpoint when playlistItemData is missing', () => {
    const item = row('abc123XYZ_-', 'T', 'A', '1:00')
    delete (item.musicResponsiveListItemRenderer as Record<string, unknown>)['playlistItemData']
    expect(parseHistory({ list: [item] })[0].videoId).toBe('abc123XYZ_-')
  })

  it('returns nothing for a signed-out page, an error body or garbage, and never throws', () => {
    for (const bad of [null, undefined, 42, 'text', [], {}, { error: { code: 401 } }, { contents: {} }, [[[[[]]]]]]) expect(parseHistory(bad)).toEqual([])
  })

  it('refuses hostile data from the page: bad ids, control characters, oversized text, wrong types', () => {
    const evil = {
      list: [
        row('../../etc/passwd', 'bad id', 'x', '1:00'),
        row('abc123XYZ_-', 'T\u0000it\u001fle\n' + 'x'.repeat(500), 'A'.repeat(500), '9:99:99'),
        { musicResponsiveListItemRenderer: { playlistItemData: { videoId: { not: 'a string' } } } },
        { musicResponsiveListItemRenderer: 'nope' }
      ]
    }
    const items = parseHistory(evil)
    expect(items).toHaveLength(1)
    expect(items[0].title).not.toMatch(/[\u0000-\u001f]/)
    expect(items[0].title.length).toBeLessThanOrEqual(120)
    expect(items[0].artist.length).toBeLessThanOrEqual(120)
    expect(items[0].durationSec).toBe(0)
  })

  it('is bounded: a huge or deeply nested document cannot hang it', () => {
    let deep: unknown = { musicResponsiveListItemRenderer: {} }
    for (let i = 0; i < 5000; i++) deep = { n: deep }
    const t0 = Date.now()
    expect(parseHistory(deep)).toEqual([])
    const many = { list: Array.from({ length: 500 }, (_, i) => row(`id${String(i).padStart(9, '0')}`, `T${i}`, 'A', '1:00')) }
    expect(parseHistory(many)).toHaveLength(20) // capped
    expect(Date.now() - t0).toBeLessThan(1500)
  })

  it('parseDuration understands m:ss and h:mm:ss only', () => {
    expect(parseDuration('4:52')).toBe(292)
    expect(parseDuration('1:02:03')).toBe(3723)
    for (const bad of ['', 'abc', '4', '99', '4:5', undefined, 7, '1:2:3:4']) expect(parseDuration(bad)).toBe(0)
  })

  it('sanitizeHistoryItems re-validates items that came across the process boundary', () => {
    expect(sanitizeHistoryItems([{ videoId: 'abc123XYZ_-', title: 'Ok', artist: 'A', durationSec: 10 }, { videoId: 'x', title: 'short id' }, { videoId: 'abc123XYZ_-', title: '' }, null, 'str', { videoId: 'abc123XYZ_-', title: 'N', durationSec: Infinity }])).toEqual([
      { videoId: 'abc123XYZ_-', title: 'Ok', artist: 'A', durationSec: 10 },
      { videoId: 'abc123XYZ_-', title: 'N', artist: '', durationSec: 0 }
    ])
    expect(sanitizeHistoryItems('not an array')).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------- tracker
const item = (id: string, durationSec = 200) => ({ videoId: id, title: `Song ${id}`, artist: 'Artist', durationSec })

describe('RemoteTracker: is the newest history entry something playing elsewhere?', () => {
  it('the first look only learns the baseline: it reports the entry but cannot say it is playing', () => {
    const t = new RemoteTracker()
    const s = t.ingest([item('aaaaaaaaaaa')], 1_000)
    expect(s).toMatchObject({ status: 'elsewhere', probablyPlaying: false, seenSecondsAgo: null })
  })

  it('a NEW entry appearing while we watch is "probably playing", until the track length has passed', () => {
    const t = new RemoteTracker()
    t.ingest([item('aaaaaaaaaaa')], 0)
    const fresh = t.ingest([item('bbbbbbbbbbb', 200), item('aaaaaaaaaaa')], 60_000)
    expect(fresh).toMatchObject({ status: 'elsewhere', probablyPlaying: true, seenSecondsAgo: 0 })
    expect(fresh.item?.videoId).toBe('bbbbbbbbbbb')
    expect(t.ingest([item('bbbbbbbbbbb', 200)], 60_000 + 150_000)).toMatchObject({ probablyPlaying: true, seenSecondsAgo: 150 })
    expect(t.ingest([item('bbbbbbbbbbb', 200)], 60_000 + 200_000 + 50_000)).toMatchObject({ status: 'elsewhere', probablyPlaying: false }) // length + grace passed
  })

  it('uses a sensible default length when the duration is unknown', () => {
    const t = new RemoteTracker()
    t.ingest([item('aaaaaaaaaaa')], 0)
    expect(t.ingest([item('bbbbbbbbbbb', 0)], 10_000).probablyPlaying).toBe(true)
    expect(t.ingest([item('bbbbbbbbbbb', 0)], 10_000 + 400_000).probablyPlaying).toBe(false)
  })

  it('what this PC played itself is never reported as another device', () => {
    const t = new RemoteTracker()
    t.noteLocal('ccccccccccc')
    expect(t.ingest([item('ccccccccccc')], 0).status).toBe('idle')
    // the phone then plays something else: that IS elsewhere
    expect(t.ingest([item('ddddddddddd'), item('ccccccccccc')], 30_000).status).toBe('elsewhere')
  })

  it('invalid local ids are ignored', () => {
    const t = new RemoteTracker()
    t.noteLocal('../..')
    t.noteLocal('')
    expect(t.ingest([item('aaaaaaaaaaa')], 0).status).toBe('elsewhere')
  })

  it('dismiss hides this entry only; the next new one shows again', () => {
    const t = new RemoteTracker()
    t.ingest([item('aaaaaaaaaaa')], 0)
    t.dismiss('aaaaaaaaaaa')
    expect(t.ingest([item('aaaaaaaaaaa')], 30_000).status).toBe('idle')
    expect(t.ingest([item('bbbbbbbbbbb')], 60_000).status).toBe('elsewhere')
  })

  it('an empty history is idle', () => {
    expect(new RemoteTracker().ingest([], 0).status).toBe('idle')
  })
})

describe('shouldPoll: nothing runs unless it is useful', () => {
  const base = { enabled: true, windowVisible: true, localPlaying: false, pageReady: true, now: 100_000, lastPollAt: 0, intervalMs: 30_000 }
  it('polls when idle, visible and due', () => expect(shouldPoll(base)).toBe(true))
  it.each([
    ['disabled', { enabled: false }],
    ['window hidden / minimized / in the tray', { windowVisible: false }],
    ['playing on this PC', { localPlaying: true }],
    ['page not loaded', { pageReady: false }],
    ['not due yet', { lastPollAt: 80_000 }]
  ])('does not poll when %s', (_name, patch) => expect(shouldPoll({ ...base, ...patch })).toBe(false))
})

describe('describeRemote', () => {
  it('says what is known and what is only a guess', () => {
    expect(describeRemote({ status: 'elsewhere', item: item('aaaaaaaaaaa'), probablyPlaying: true })).toBe('Probably playing on another device: Song aaaaaaaaaaa - Artist')
    expect(describeRemote({ status: 'elsewhere', item: item('aaaaaaaaaaa'), probablyPlaying: false })).toMatch(/^Last played on another device/)
    expect(describeRemote({ status: 'signed-out' })).toMatch(/Sign in/)
    expect(describeRemote({ status: 'error', message: 'HTTP 500' })).toContain('HTTP 500')
  })
})

// ---------------------------------------------------------------------------------------------- the request made inside the page
describe('fetchHistory (runs in the YouTube Music page)', () => {
  const w = window as unknown as Record<string, any>
  let requests: { url: string; init: any }[]
  const setup = (opts: { loggedIn?: boolean; cookie?: string; status?: number; body?: string } = {}) => {
    const cfg: Record<string, unknown> = { LOGGED_IN: opts.loggedIn ?? true, INNERTUBE_API_KEY: 'API_KEY', INNERTUBE_CONTEXT: { client: { clientName: 'WEB_REMIX' } }, SESSION_INDEX: 0 }
    w.ytcfg = { get: (k: string) => cfg[k] }
    document.cookie = opts.cookie ?? ''
    Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto })
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      value: async (url: string, init: any) => {
        requests.push({ url, init })
        return { status: opts.status ?? 200, text: async () => opts.body ?? '{"ok":true}' }
      }
    })
  }
  const call = (allowBearer = false) => new Function(`return (${fetchHistory.toString()})(${allowBearer})`)() as Promise<{ status: number; loggedIn: boolean; body: string }>

  beforeEach(() => {
    requests = []
    document.cookie.split(';').forEach((c) => (document.cookie = c.split('=')[0] + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT'))
  })
  afterEach(() => {
    delete w.ytcfg
  })

  it('does nothing (no request at all) when the page is signed out', async () => {
    setup({ loggedIn: false })
    expect(await call()).toEqual({ status: 0, loggedIn: false, body: '' })
    expect(requests).toHaveLength(0)
  })

  it('an OAuth-only session (page signed out, app holds a bearer token) still makes the request, with no cookie signature', async () => {
    setup({ loggedIn: false })
    const res = await call(true)
    expect(res).toMatchObject({ status: 200, loggedIn: true })
    expect(requests).toHaveLength(1)
    expect(requests[0].init.headers['authorization']).toBeUndefined() // the app attaches the bearer to this request itself
  })

  it('asks for the history page with the page\'s own config and cookies', async () => {
    setup({ cookie: 'SAPISID=secretsapisid' })
    const res = await call()
    expect(res).toMatchObject({ status: 200, loggedIn: true, body: '{"ok":true}' })
    const { url, init } = requests[0]
    expect(url).toBe('/youtubei/v1/browse?prettyPrint=false&key=API_KEY')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('include')
    expect(JSON.parse(init.body)).toEqual({ context: { client: { clientName: 'WEB_REMIX' } }, browseId: 'FEmusic_history' })
    expect(init.headers['x-origin']).toBe(location.origin)
  })

  it('signs the request like the web client: SAPISIDHASH = sha1("<time> <SAPISID> <origin>")', async () => {
    setup({ cookie: 'SAPISID=secretsapisid' })
    await call()
    const auth: string = requests[0].init.headers['authorization']
    const m = /^SAPISIDHASH (\d+)_([0-9a-f]{40})$/.exec(auth)
    expect(m, auth).not.toBeNull()
    const expected = createHash('sha1').update(`${m![1]} secretsapisid ${location.origin}`).digest('hex')
    expect(m![2]).toBe(expected)
    expect(auth).not.toContain('secretsapisid') // the cookie value itself never travels in the header
  })

  it('adds no Authorization header without a cookie session (the app then attaches its OAuth bearer itself)', async () => {
    setup({ cookie: '' })
    await call()
    expect(requests[0].init.headers['authorization']).toBeUndefined()
  })

  it('passes the status through so a refusal is visible, and refuses to carry an absurdly large body', async () => {
    setup({ status: 403, body: '{}' })
    expect((await call()).status).toBe(403)
    setup({ body: 'x'.repeat(1_600_000) })
    expect((await call()).body).toBe('')
  })
})
