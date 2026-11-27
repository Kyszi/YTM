import { describe, expect, it } from 'vitest'
import {
  DEFAULT_VOLUME_STEP,
  clampVolume,
  fromUnit,
  parseStep,
  rememberAudible,
  toUnit,
  volumeDown,
  volumeToRestoreOnUnmute,
  volumeUp
} from '../src/shared/volume'

describe('clampVolume', () => {
  it('rounds and clamps to an integer 0..100', () => {
    expect(clampVolume(42.4)).toBe(42)
    expect(clampVolume(42.6)).toBe(43)
    expect(clampVolume(-5)).toBe(0)
    expect(clampVolume(250)).toBe(100)
  })
  it('accepts numeric strings and rejects junk', () => {
    expect(clampVolume('55')).toBe(55)
    expect(clampVolume('abc', 30)).toBe(30)
    expect(clampVolume(NaN)).toBe(0)
    expect(clampVolume(undefined, 12)).toBe(12)
    expect(clampVolume(Infinity, 7)).toBe(7)
  })
})

describe('volumeUp / volumeDown (same 0..100 scale as get/set)', () => {
  it('steps by the default step', () => {
    expect(volumeUp(50)).toBe(50 + DEFAULT_VOLUME_STEP)
    expect(volumeDown(50)).toBe(50 - DEFAULT_VOLUME_STEP)
  })
  it('uses a custom step and never leaves the range', () => {
    expect(volumeUp(98, 5)).toBe(100)
    expect(volumeDown(3, 5)).toBe(0)
    expect(volumeUp(10, 20)).toBe(30)
  })
  it('round-trips with set: up then down returns to the start', () => {
    for (const start of [0, 1, 37, 50, 94]) {
      expect(volumeDown(volumeUp(start, 5), 5)).toBe(start)
    }
  })
})

describe('parseStep', () => {
  it('defaults when absent and validates the range', () => {
    expect(parseStep(undefined)).toBe(5)
    expect(parseStep(null)).toBe(5)
    expect(parseStep(10)).toBe(10)
    expect(parseStep('7')).toBe(7)
    expect(parseStep(0)).toBeNull()
    expect(parseStep(101)).toBeNull()
    expect(parseStep('x')).toBeNull()
    expect(parseStep(NaN)).toBeNull()
  })
})

describe('unit conversion', () => {
  it('maps HTMLMediaElement 0..1 to 0..100 and back', () => {
    expect(fromUnit(0.5)).toBe(50)
    expect(fromUnit(1)).toBe(100)
    expect(fromUnit(0)).toBe(0)
    expect(toUnit(25)).toBe(0.25)
    expect(toUnit(150)).toBe(1)
    for (let v = 0; v <= 100; v++) expect(fromUnit(toUnit(v))).toBe(v)
  })
})

describe('mute memory', () => {
  it('restores the previous level and never unmutes into silence', () => {
    const mem = { lastAudible: 50 }
    rememberAudible(mem, 72)
    expect(mem.lastAudible).toBe(72)
    rememberAudible(mem, 0) // silence is not "audible"
    expect(mem.lastAudible).toBe(72)
    expect(volumeToRestoreOnUnmute(mem, 0)).toBe(72)
    expect(volumeToRestoreOnUnmute(mem, 30)).toBe(30)
  })
})
