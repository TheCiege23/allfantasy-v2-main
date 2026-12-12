/**
 * The server trims the league name BEFORE measuring it (docs/STATUS.md §3 bug 9). It used to measure first,
 * so a name of only spaces passed `min(1)` and was saved as an empty name. The wizard trims before sending;
 * this guards every other caller of POST /api/leagues.
 */
import { describe, expect, it } from 'vitest'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'

const body = (leagueName: string, scoringPreset = 'fb_half_ppr') => ({
  concept: 'redraft',
  sport: 'NFL',
  scoringPreset,
  teamCount: 12,
  draftType: 'snake',
  leagueName,
})

describe('league name and scoring preset are trimmed before they are checked', () => {
  it('refuses a name of only spaces, under leagueName', () => {
    const result = validateCreatePayload(body('    '))
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).toContain('leagueName')
  })

  it('refuses a scoring preset of only spaces', () => {
    const result = validateCreatePayload(body('My League', '   '))
    expect(result.ok).toBe(false)
  })

  it('still accepts a short real name, trimmed', () => {
    const result = validateCreatePayload(body('  AB  '))
    expect(result.ok, JSON.stringify(result)).toBe(true)
    if (result.ok) expect(result.data.leagueName).toBe('AB')
  })

  it('measures 100 characters after trimming, not before', () => {
    const result = validateCreatePayload(body(`  ${'x'.repeat(100)}  `))
    expect(result.ok, JSON.stringify(result)).toBe(true)
  })
})
