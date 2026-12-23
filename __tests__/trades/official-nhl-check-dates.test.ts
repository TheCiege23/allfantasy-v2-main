import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
import { officialNhlCheckDates } from '@/lib/nhl-scoring/officialCheckDates'
import { recentDates } from '@/lib/sports-data/rollingInsightsGameLogs'

const DAY = 86_400_000
const start = Date.parse('2026-12-01T07:00:00Z')
const runAt = (day: number) => new Date(start + day * DAY)
const run = (day: number) => officialNhlCheckDates(recentDates(2, runAt(day)), runAt(day))
const dateOf = (day: number) => runAt(day).toISOString().slice(0, 10)

describe('dates the daily NHL official-stats run checks', () => {
  it('asks for the two freshest dates and the one 14 days back', () => {
    expect(officialNhlCheckDates(['2026-12-24', '2026-12-23'], new Date('2026-12-25T07:00:00Z')))
      .toEqual(['2026-12-24', '2026-12-23', '2026-12-11'])
  })

  it('takes only two fresh dates when the run covers more', () => {
    const now = new Date('2026-12-25T07:00:00Z')
    expect(officialNhlCheckDates(recentDates(3, now), now)).toEqual(['2026-12-24', '2026-12-23', '2026-12-11'])
  })

  it('gives every date exactly one second look', () => {
    const second = Array.from({ length: 40 }, (_, day) => run(day)[2]!)
    expect(second).toEqual(Array.from({ length: 40 }, (_, day) => dateOf(day - 14)))
  })

  it('refills the dates missed in an outage', () => {
    const down = new Set([20, 21, 22, 23, 24])
    const checked = new Set<string>()
    for (let day = 0; day < 45; day++) if (!down.has(day)) run(day).forEach(date => checked.add(date))
    const missed = Array.from({ length: 30 }, (_, day) => dateOf(day)).filter(date => !checked.has(date))
    expect(missed).toEqual([])
  })
})
