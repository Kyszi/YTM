import { describe, expect, it } from 'vitest'
import { isSignInCookie } from '../src/main/session/auth-handoff'

describe('auth handoff', () => {
  it('recognises Google sign-in cookies only', () => {
    expect(isSignInCookie({ name: 'SAPISID', domain: '.youtube.com' })).toBe(true)
    expect(isSignInCookie({ name: '__Secure-3PSID', domain: '.google.com' })).toBe(true)
    expect(isSignInCookie({ name: 'SAPISID', domain: '.evil.example' })).toBe(false)
    expect(isSignInCookie({ name: 'VISITOR_INFO1_LIVE', domain: '.youtube.com' })).toBe(false)
  })
})
