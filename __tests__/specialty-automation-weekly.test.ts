// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { resolveSpecialtyConceptKey } from '@/lib/specialty-automation/types'

describe('weekly specialty checkpoints', () => {
  it.each(['merged_devy', 'merged-devy-c2c', 'campus to canton', 'c2c'])('routes %s to the college and pro handler', leagueType => {
    expect(resolveSpecialtyConceptKey({
      leagueType, leagueVariant: null, settings: null, guillotineMode: false, survivorMode: false,
    })).toBe('c2c')
  })

  it("a person's confirmed type outranks a stale stored concept", () => {
    const stale = { leagueType: 'redraft', leagueVariant: null, guillotineMode: false, survivorMode: false,
      settings: { conceptRules: { concept: 'guillotine' } } }
    // Control: with nobody's answer on file, the stored concept still decides.
    expect(resolveSpecialtyConceptKey(stale)).toBe('guillotine')
    expect(resolveSpecialtyConceptKey({ ...stale, settings: { ...stale.settings, leagueTypeConfirmation: { type: 'redraft' } } })).toBe('standard')
    // A confirmed specialty is read from the column its confirmation wrote.
    expect(resolveSpecialtyConceptKey({ ...stale, leagueType: 'guillotine',
      settings: { conceptRules: { concept: 'redraft' }, leagueTypeConfirmation: { type: 'guillotine' } } })).toBe('guillotine')
    // A malformed confirmation is nobody's answer.
    expect(resolveSpecialtyConceptKey({ ...stale, settings: { ...stale.settings, leagueTypeConfirmation: { type: 'nope' } } })).toBe('guillotine')
  })
})
