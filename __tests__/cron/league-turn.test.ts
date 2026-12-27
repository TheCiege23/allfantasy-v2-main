import { describe, expect, it } from 'vitest'
import { isDeadlineError, leagueTurn } from '@/lib/cron/leagueTurn'

describe('a league running out of the phase\'s time', () => {
  it('gets its own full limit while the phase has room for it', () => {
    expect(leagueTurn(1_000, 45_000, 180_000, false)).toEqual({ deadline: 46_000, cutShort: false })
    expect(leagueTurn(135_000, 45_000, 180_000, false)).toEqual({ deadline: 180_000, cutShort: false })
  })

  it('is marked cut short when the phase ends first, so it is deferred and not called a failure', () => {
    expect(leagueTurn(135_001, 45_000, 180_000, false)).toEqual({ deadline: 180_000, cutShort: true })
  })

  it('fails the league that had the whole phase, or it would open every run and block the rest', () => {
    expect(leagueTurn(0, 45_000, 40_000, true)).toEqual({ deadline: 40_000, cutShort: false })
  })

  it('only a deadline counts: anything the league itself threw is still its failure', () => {
    expect(isDeadlineError(new Error('deadline_exceeded:league_ingest'))).toBe(true)
    expect(isDeadlineError(new Error('Sleeper answered 500'))).toBe(false)
    expect(isDeadlineError('deadline_exceeded:x')).toBe(false)
  })
})
