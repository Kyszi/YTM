import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PairConsent } from '../src/main/windows/pair-consent'

function make() {
  const events: string[] = []
  let n = 0
  const consent = new PairConsent({
    show: () => void events.push('show'),
    hide: () => void events.push('hide'),
    newId: () => `id-${++n}`
  })
  return { consent, events }
}
const INFO = { client: 'Elgato Stream Deck', code: '4821' }

describe('PairConsent: only an explicit Allow for the current request says yes', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('Allow resolves true, shows the question once and hides it after', async () => {
    const { consent, events } = make()
    const result = consent.ask(INFO)
    expect(events).toEqual(['show'])
    expect(consent.current()).toEqual({ id: 'id-1', ...INFO })
    consent.answer('id-1', true)
    await expect(result).resolves.toBe(true)
    expect(events).toEqual(['show', 'hide'])
    expect(consent.current()).toBeNull()
  })

  it('Deny, closing the panel and a timeout all resolve false', async () => {
    const a = make()
    const denied = a.consent.ask(INFO)
    a.consent.answer('id-1', false)
    await expect(denied).resolves.toBe(false)

    const b = make()
    const closed = b.consent.ask(INFO)
    b.consent.cancel() // Esc, click outside, close button, window closed
    await expect(closed).resolves.toBe(false)

    const c = make()
    const slow = c.consent.ask(INFO, 60_000)
    await vi.advanceTimersByTimeAsync(60_001)
    await expect(slow).resolves.toBe(false)
    expect(c.consent.current()).toBeNull()
  })

  it.each([['"true"', 'true'], ['1', 1], ['"yes"', 'yes'], ['an object', { allow: true }], ['undefined', undefined], ['null', null], ['an array', [true]]])(
    'an answer that is not literally boolean true never allows (%s)',
    async (_name, value) => {
      const { consent } = make()
      const result = consent.ask(INFO)
      consent.answer('id-1', value)
      await expect(result).resolves.toBe(false)
    }
  )

  it('a wrong, stale or forged id changes nothing and leaves the question open', async () => {
    const { consent } = make()
    const result = consent.ask(INFO)
    let settled = false
    void result.then(() => (settled = true))
    consent.answer('id-999', true)
    consent.answer(undefined, true)
    consent.answer({ toString: () => 'id-1' }, true)
    await vi.advanceTimersByTimeAsync(10)
    expect(settled).toBe(false)
    expect(consent.current()?.id).toBe('id-1')
    consent.answer('id-1', true)
    await expect(result).resolves.toBe(true)
  })

  it('an answer for a request that was already answered cannot approve the next one', async () => {
    const { consent } = make()
    const first = consent.ask(INFO)
    consent.answer('id-1', false)
    await first
    const second = consent.ask(INFO)
    consent.answer('id-1', true) // replay of the first request's id
    let settled = false
    void second.then(() => (settled = true))
    await vi.advanceTimersByTimeAsync(10)
    expect(settled).toBe(false)
    consent.answer('id-2', false)
    await expect(second).resolves.toBe(false)
  })

  it('a new request denies the unanswered one it replaces, and the old id no longer works', async () => {
    const { consent } = make()
    const first = consent.ask(INFO)
    const second = consent.ask({ client: 'Other', code: '1111' })
    await expect(first).resolves.toBe(false)
    consent.answer('id-1', true)
    expect(consent.current()?.id).toBe('id-2')
    consent.answer('id-2', true)
    await expect(second).resolves.toBe(true)
  })

  it('answering twice only counts once', async () => {
    const { consent, events } = make()
    const result = consent.ask(INFO)
    consent.answer('id-1', true)
    consent.answer('id-1', false)
    await expect(result).resolves.toBe(true)
    expect(events.filter((e) => e === 'hide')).toHaveLength(1)
  })

  it('cancel with nothing pending is harmless', () => {
    const { consent, events } = make()
    consent.cancel()
    expect(events).toEqual([])
  })
})
