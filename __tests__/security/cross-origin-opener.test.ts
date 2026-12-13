import { describe, expect, it } from 'vitest'
import { COOP_VALUE, crossOriginOpenerPolicyFor } from '@/lib/security/crossOriginOpener'

/** COOP stays off only where the Yahoo snapshot receiver needs window.opener (work order §7.5). */
const q = (callbackUrl: string) => new URLSearchParams({ callbackUrl })

describe('crossOriginOpenerPolicyFor', () => {
  it('is off on the receiver itself and on is the default', () => {
    expect(crossOriginOpenerPolicyFor('/import/yahoo-receive', new URLSearchParams())).toBeNull()
    expect(crossOriginOpenerPolicyFor('/dashboard', new URLSearchParams())).toBe(COOP_VALUE)
  })

  it('is off on sign-in when the callback is the receiver, relative or absolute', () => {
    expect(crossOriginOpenerPolicyFor('/login', q('/import/yahoo-receive?x=1#y'))).toBeNull()
    expect(crossOriginOpenerPolicyFor('/signin', q('https://allfantasy.ai/import/yahoo-receive?s=2'))).toBeNull()
  })

  it('stays on for any other callback, and for junk', () => {
    expect(crossOriginOpenerPolicyFor('/login', q('/dashboard'))).toBe(COOP_VALUE)
    expect(crossOriginOpenerPolicyFor('/login', q('//evil.example/import/yahoo-receive'))).toBe(COOP_VALUE)
    expect(crossOriginOpenerPolicyFor('/login', q('http://['))).toBe(COOP_VALUE)
  })
})
