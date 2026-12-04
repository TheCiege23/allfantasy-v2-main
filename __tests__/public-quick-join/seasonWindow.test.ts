import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  week: vi.fn(),
  dailyWindow: vi.fn(),
  games: vi.fn(async () => [] as Array<{ startTime: Date | null; seasonType: string }>),
}))

vi.mock('@/lib/prisma', () => ({ prisma: { sportsGame: { findMany: h.games } } }))
vi.mock('@/lib/guillotine/lateStartSeats', () => ({ guillotineFantasyWeekAt: h.week }))
vi.mock('@/lib/season-week/dailySportSeasonStarts', () => ({ resolveDailySportWeekWindow: h.dailyWindow }))

import { resolveQuickJoinSportWindow } from '@/lib/public-quick-join/seasonWindow'

const NOW = new Date('2026-12-03T15:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000

beforeEach(() => {
  vi.clearAllMocks()
  h.dailyWindow.mockImplementation((_s: string, _y: number, w: number) => ({ start: new Date(NOW.getTime() + (w - 7) * 7 * DAY), end: new Date(0) }))
})

describe('resolveQuickJoinSportWindow', () => {
  it('offers a daily sport mid-season while a 12-team league can still be chopped to one (NBA ends week 24)', async () => {
    h.week.mockResolvedValue(10) // chops weeks 11..24 = 14, plus the last team: 15 seats
    const w = await resolveQuickJoinSportWindow('NBA', NOW)
    expect(w).toMatchObject({ available: true, currentWeek: 10, maxTeams: 15 })
  })

  it('closes a sport too late in the season for 12 teams', async () => {
    h.week.mockResolvedValue(14) // chops 15..24 = 10, plus one: 11 < 12
    expect(await resolveQuickJoinSportWindow('NBA', NOW)).toMatchObject({ available: false, reason: 'too_late_in_season' })
  })

  it('offers a sport whose week 1 starts within three weeks, not one further away', async () => {
    h.week.mockResolvedValue(0)
    h.dailyWindow.mockReturnValueOnce({ start: new Date(NOW.getTime() + 10 * DAY), end: new Date(0) })
    expect(await resolveQuickJoinSportWindow('MLB', NOW)).toMatchObject({ available: true, currentWeek: 0 })
    h.dailyWindow.mockReturnValueOnce({ start: new Date(NOW.getTime() + 60 * DAY), end: new Date(0) })
    expect(await resolveQuickJoinSportWindow('MLB', NOW)).toMatchObject({ available: false, reason: 'season_too_far' })
  })

  it('reads NFL weeks from the stored schedule (regular season only), and declines when it cannot tell', async () => {
    const kick = new Date(NOW.getTime() + 3 * DAY)
    h.week.mockResolvedValue(2) // 16 chops + 1 = 17 seats
    h.games.mockResolvedValueOnce([
      { startTime: new Date(NOW.getTime() + 1 * DAY), seasonType: 'preseason' },
      { startTime: new Date(NOW.getTime() + 5 * DAY), seasonType: 'REG' },
      { startTime: kick, seasonType: 'regular' },
    ])
    expect(await resolveQuickJoinSportWindow('NFL', NOW)).toMatchObject({ available: true, nextWeekStart: kick, maxTeams: 17 })
    h.week.mockResolvedValue(13) // NFL ends week 18: 5 chops + 1 = 6 seats
    h.games.mockResolvedValueOnce([{ startTime: new Date(NOW.getTime() + 4 * DAY), seasonType: 'REG' }])
    expect(await resolveQuickJoinSportWindow('NFL', NOW)).toMatchObject({ available: false, reason: 'too_late_in_season' })
    h.week.mockResolvedValue(null)
    expect(await resolveQuickJoinSportWindow('NFL', NOW)).toMatchObject({ available: false, reason: 'calendar_unknown' })
  })
})
