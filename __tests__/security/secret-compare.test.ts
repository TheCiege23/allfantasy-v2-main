import { describe, expect, it } from 'vitest'
import { secretsMatch } from '@/lib/security/secretCompare'

describe('secretsMatch (work order 2026-12-12 §7.6)', () => {
  it('matches only the exact secret', () => {
    expect(secretsMatch('s3cret-value', 's3cret-value')).toBe(true)
    expect(secretsMatch('s3cret-value', 's3cret-valuE')).toBe(false)
    expect(secretsMatch('s3cret-value', 's3cret-value ')).toBe(false)
    // Different lengths do not throw (timingSafeEqual alone would).
    expect(secretsMatch('s3cret-value', 'x')).toBe(false)
  })

  it('never matches an empty or missing value on either side', () => {
    expect(secretsMatch('', '')).toBe(false)
    expect(secretsMatch(undefined, undefined)).toBe(false)
    expect(secretsMatch('s3cret', null)).toBe(false)
    expect(secretsMatch(null, 's3cret')).toBe(false)
  })
})
