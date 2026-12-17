import { spawnSync } from 'node:child_process'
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

  it('is what server routes use: none compares a presented secret with ===', () => {
    const plain = /(===|!==) *(`Bearer \$|(expected|cronSecret|adminSecret|secret)\b(?![.(]))/
    expect(plain.test('authHeader === `Bearer ${cronSecret}`')).toBe(true)
    expect(plain.test('return provided === expected')).toBe(true)
    const grep = spawnSync(
      'git',
      ['grep', '-nE', '(===|!==) *(`Bearer|expected|cronSecret|adminSecret|secret)', '--', 'app/api', 'server', 'lib/world-cup', 'lib/security'],
      { encoding: 'utf8' },
    )
    // 1 means no match at all, which is a pass. Anything else means the search did not run.
    expect([0, 1]).toContain(grep.status)
    const hits = grep.stdout.split('\n')
    const code = hits.filter((l) => plain.test(l) && !/^[^:]+:\d+:\s*(\*|\/\/)/.test(l))
    expect(code).toEqual([])
  })
})
