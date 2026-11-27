import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { IPC, PAGE_EVENT_ACTION, PAGE_EVENT_LYRICS, PAGE_EVENT_STATE, PAGE_EVENT_VIZ } from '../src/shared/constants'

describe('sandboxed preload', () => {
  it('ytm-relay duplicates the shared constants correctly (it must stay a single, import-free bundle)', () => {
    const src = readFileSync(new URL('../src/preload/ytm-relay.ts', import.meta.url), 'utf8')
    expect(src).toContain(`const IPC_YTM_STATE = '${IPC.ytmState}'`)
    expect(src).toContain(`const PAGE_EVENT_STATE = '${PAGE_EVENT_STATE}'`)
    expect(src).toContain(`const IPC_YTM_EDITING = '${IPC.ytmEditing}'`)
    expect(src).toContain(`const IPC_YTM_VIZ = '${IPC.ytmViz}'`)
    expect(src).toContain(`const PAGE_EVENT_VIZ = '${PAGE_EVENT_VIZ}'`)
    expect(src).toContain(`const IPC_YTM_LYRICS = '${IPC.ytmLyrics}'`)
    expect(src).toContain(`const PAGE_EVENT_LYRICS = '${PAGE_EVENT_LYRICS}'`)
    expect(src).toContain(`const IPC_YTM_ACTION = '${IPC.ytmAction}'`)
    expect(src).toContain(`const PAGE_EVENT_ACTION = '${PAGE_EVENT_ACTION}'`)
    const importsShared = src.split('\n').some((line) => line.startsWith('import ') && line.includes('shared/constants'))
    expect(importsShared).toBe(false)
  })
})
