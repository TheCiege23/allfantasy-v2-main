import { describe, expect, it } from 'vitest'
import { homeRookieOrder } from '@/lib/rookie-order/homeRookieOrder'

describe('league home rookie order', () => {
  const settings = (slots: unknown[]) => ({
    rookie_draft_order: { live: { finalOrder: { basedOnSeason: 2026, slots } } },
  })

  it('shows the next draft year and only the pick numbers and names', () => {
    expect(homeRookieOrder(settings([{ slot: 1, name: 'Atlanta', teamId: 'internal', rosterId: 'abc' }]))).toEqual({
      year: 2027, slots: [{ slot: 1, name: 'Atlanta' }],
    })
  })

  it('does not display an empty or partial board', () => {
    expect(homeRookieOrder(null)).toBeNull()
    expect(homeRookieOrder(settings([]))).toBeNull()
    expect(homeRookieOrder(settings([{ slot: 1, name: 'Atlanta' }, null]))).toBeNull()
  })
})
