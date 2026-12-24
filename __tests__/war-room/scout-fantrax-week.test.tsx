/**
 * The War Room's week, and "this week's" opponent, for an imported Fantrax league.
 *
 * The saved week stands still while Fantrax refuses our reads. On 2026-12-24, nine days after the last sync, the
 * War Room named a finished week and its opponent in every basketball and hockey league. The week now comes from
 * the period dates stored on the league.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({ league: vi.fn(), resolveWeek: vi.fn(), standings: vi.fn() }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: h.league },
    leagueTeam: {
      findMany: async () =>
        ['mine', 'last-week', 'this-week'].map((externalId) => ({
          id: `row-${externalId}`, externalId, ownerName: null, teamName: `Team ${externalId}`, avatarUrl: null,
          claimedByUserId: externalId === 'mine' ? 'user-1' : null, platformUserId: null,
        })),
    },
    weeklyMatchup: {
      findMany: async ({ where }: { where: { seasonYear: number; week: number } }) => {
        const opponent = ({ 9: 'last-week', 10: 'this-week' } as Record<number, string>)[where.week]
        return where.seasonYear === 2026 && opponent
          ? [{ rosterId: 'mine', matchupId: 1 }, { rosterId: opponent, matchupId: 1 }]
          : []
      },
    },
  },
}))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: async () => ({ ok: true }) }))
vi.mock('@/lib/core-app/leagueStandings', () => ({ getLeagueStandings: h.standings }))
vi.mock('@/lib/core-app/currentWeek', () => ({ resolveCurrentWeekForLeague: h.resolveWeek }))
vi.mock('@/components/core-app/screens/LazyScreens', () => ({
  Scout: ({ matchupHref }: { matchupHref: string }) => <a href={matchupHref}>matchup</a>,
}))

import { getScoutData } from '@/lib/core-app/scout'
import { LeagueWarRoom } from '@/components/core-app/screens/LeagueWarRoom'

const DAY = 86_400_000
/** Eleven Monday-to-Monday periods; period 10 is the week of December 21. */
const scoringPeriods = Array.from({ length: 11 }, (_, i) => {
  const start = Date.parse('2026-10-19T23:30:00Z') + i * 7 * DAY
  return { number: i + 1, startDate: new Date(start).toISOString(), endDate: new Date(start + 7 * DAY - 1000).toISOString() }
})

function league(over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) {
  h.league.mockResolvedValue({
    id: 'lg1', name: 'League', sport: 'NBA', platform: 'fantrax', platformLeagueId: 'plat1', season: 2026,
    status: 'in_season', settings: { currentWeek: 9, fantrax_settings: { scoringPeriods }, ...settings }, ...over,
  })
}

async function read() {
  const data = await getScoutData('lg1', 'user-1')
  const html = renderToStaticMarkup(
    <LeagueWarRoom scout={data!} scoutEdge={null} scoutEdgeAccess={null} warTradesAccess={null} warStrategy={null} leagueGamePlan={null} nowIso="" />,
  ).replaceAll('&amp;', '&')
  return { week: data?.week ?? null, opponent: data?.opponent?.managerId ?? null, matchupHref: html.match(/href="([^"]+)"/)![1] }
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-24T15:00:00Z'), toFake: ['Date'] })
  h.standings.mockResolvedValue({ available: false, reason: 'no table in this test', leagueName: 'x', history: [] })
  h.resolveWeek.mockReset().mockResolvedValue({ seasonYear: 2026, week: 9 })
})
afterEach(() => vi.useRealTimers())

const SAVED = { week: { seasonYear: 2026, week: 9 }, opponent: 'last-week', matchupHref: '/core/matchup?league=lg1' }

describe('War Room week for an imported Fantrax league', () => {
  it("names the league's own week and that week's opponent, and links Matchup to the same week", async () => {
    league()
    expect(await read()).toEqual({
      week: { seasonYear: 2026, week: 10 }, opponent: 'this-week', matchupHref: '/core/matchup?league=lg1&week=10',
    })
  })

  it('names the week but no opponent when no schedule is stored for it', async () => {
    vi.setSystemTime(new Date('2026-12-29T15:00:00Z'))
    league()
    expect(await read()).toEqual({ week: { seasonYear: 2026, week: 11 }, opponent: null, matchupHref: SAVED.matchupHref })
  })

  it('names no week once the league says its season is over', async () => {
    league({ status: 'complete' })
    expect(await read()).toEqual({ week: null, opponent: null, matchupHref: SAVED.matchupHref })
  })

  it.each([
    ['is on another platform', { platform: 'sleeper' }, {}],
    ['stores no period dates', {}, { fantrax_settings: {} }],
    ['is official on AllFantasy', {}, { switching: { official: { at: 'x' } } }],
  ])('keeps the saved week when the league %s', async (_label, over, settings) => {
    league(over, settings)
    expect(await read()).toEqual(SAVED)
  })
})
