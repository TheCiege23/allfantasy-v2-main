import { describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import { buildLeagueCalendar } from '@/lib/core-app/commissioner/calendar'
import { comparePositionScores } from '@/lib/core-app/commissioner/positionReplay'
import { commissionerChartCsv } from '@/components/core-app/commissioner/CommissionerChartExport'
import { readStoryPlayerIdentity } from '@/lib/storyline-studio/storyPlayerIdentity'

vi.mock('@/lib/player-identity/findSportsPlayerByLeagueId', () => ({
  findSportsPlayersForLeague: async () => new Map(),
}))

describe('Commissioner Hub readiness', () => {
  it('uses confirmed lineup and keeper dates and ignores invalid configuration', () => {
    const fixture = { now: new Date('2026-10-01T12:00:00Z'), leagueId: 'league', platformLabel: 'Sleeper',
      native: false, status: 'in_season', season: 2026, draftAt: null, waivers: null,
      tradeDeadlineWeek: null, noTradeDeadline: false, playoffStartWeek: null, currentWeek: null,
      weekStarts: new Map<number, Date>(), dues: null, polls: [] }
    const calendar = buildLeagueCalendar({ ...fixture, lineupLockAt: '2026-10-01T17:00:00Z',
      keeperDeadlineAt: '2026-10-10T02:00:00Z' })
    expect(calendar.events.map(({ kind, status, source }) => ({ kind, status, source }))).toEqual([
      { kind: 'lineup', status: 'soon', source: 'platform' },
      { kind: 'keeper', status: 'upcoming', source: 'platform' },
    ])
    expect(buildLeagueCalendar({ ...fixture, lineupLockAt: 'bad date' }).events).toEqual([])
  })

  it('compares a position increase and decrease on the same sealed scores', () => {
    const totals = new Map([['1:a', new Map([['C', 40]])], ['1:b', new Map([['C', 0]])]])
    const sample = new Map([['1:a', 95], ['1:b', 100]])
    const plus = comparePositionScores([1], totals, 'C', new Map(), 'totals', [], sample, 20)
    const minus = comparePositionScores([1], totals, 'C', new Map(), 'totals', [], sample, -20)
    expect(plus.teams.find(({ id }) => id === 'a')).toMatchObject({ before: 2, after: 1, points: 8 })
    expect(minus.teams.find(({ id }) => id === 'a')).toMatchObject({ before: 2, after: 2, points: -8 })
  })

  it('exports team names as literal cells and leaves numeric loss columns numeric', () => {
    expect(commissionerChartCsv([['Team', 'Change'], ['=SUM(1,1)', -3], ['A, B', 4]]))
      .toBe('Team,Change\r\n"\'=SUM(1,1)",-3\r\n"A, B",4')
  })

  it('maps a verified feed identity onto the roster while refusing uncertain or mismatched players', async () => {
    const db = { playerIdentityMap: { findMany: vi.fn().mockResolvedValue([
      { id: 'canonical-1', espnId: 'espn-1', rollingInsightsId: 'ri-1', canonicalName: 'José Player' },
      { id: 'canonical-2', espnId: 'espn-2', rollingInsightsId: 'ambiguous', canonicalName: 'Second Player' },
      { id: 'canonical-3', espnId: 'espn-3', rollingInsightsId: 'ambiguous', canonicalName: 'Third Player' },
    ]) } } as unknown as PrismaClient
    const identity = await readStoryPlayerIdentity(db, 'MLB', 'espn', ['espn-1', 'espn-2', 'espn-3'], new Map())
    expect(identity.match('ri-1', 'Jose Player')).toBe('espn-1')
    expect(identity.match('ri-1', 'Another Player')).toBeNull()
    expect(identity.match('ambiguous', 'Second Player')).toBeNull()
  })
})
