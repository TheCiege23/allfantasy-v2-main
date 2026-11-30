import { describe, expect, it } from 'vitest'
import { daysOnRoster } from '@/lib/redraft/dailyLineups'

/** 2026-11-30: a re-score of a past week uses the roster that played it, and a trade day is scored once. */
describe('the roster a week was played with', () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
  const days = [day('2026-05-04'), day('2026-05-05'), day('2026-05-06')]
  const at = new Date('2026-05-05T15:00:00.000Z')

  it('with no lock to split it, a trade day stays the sender’s and the receiver starts the next day', () => {
    const sender = { addedAt: new Date('2026-03-01T00:00:00Z'), droppedAt: at, acquisitionType: 'drafted' }
    const receiver = { addedAt: at, droppedAt: null, acquisitionType: 'trade' }
    const a = daysOnRoster(sender, days).map((d) => d.toISOString())
    const b = daysOnRoster(receiver, days).map((d) => d.toISOString())
    expect(a).toEqual([days[0], days[1]].map((d) => d.toISOString()))
    expect(b).toEqual([days[2]!.toISOString()])
    expect(a.filter((d) => b.includes(d))).toEqual([])
  })

  it('a waiver add with no lock still counts on its add day, as before', () => {
    expect(daysOnRoster({ addedAt: at, droppedAt: null, acquisitionType: 'waiver' }, days)).toHaveLength(2)
  })
})
