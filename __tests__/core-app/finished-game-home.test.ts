import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The home must never tell you to change a player whose game is over.
 *
 * Seen live on 2027-01-01, a Friday, in a playoff league: "Kyle Hamilton is out. Start Jake Hansen, +7.5 points. Locks
 * Mon 8:15 PM", a day after Hamilton's game had been played, and the league counted as a lineup to fix. Sleeper calls a
 * playoff week `post_season`, and the live lineup only carried its week in `in_season`. The real reader runs here on
 * purpose: a test that mocks it cannot see that.
 */
const sleeper = vi.hoisted(() => vi.fn())
const db = vi.hoisted(() => ({ games: [] as Array<Record<string, unknown>>, roster: null as null | Record<string, unknown> }))
vi.mock('@/lib/trade-intel/sleeperTradeSync', () => ({ sleeperGet: sleeper }))
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock('@/lib/injuries/injurySyncState', () => ({ readInjurySyncFreshness: async () => null }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  league: { findMany: async () => [] },
  guillotineRosterState: { findMany: async () => [] },
  guillotineElimination: { findMany: async () => [] },
  leagueTeam: { findMany: async () => [{ leagueId: 'lg', platformUserId: 'owner', externalId: '3', teamName: 'Mine' }] },
  roster: { findMany: async () => (db.roster ? [{ id: 'r', leagueId: 'lg', playerData: db.roster }] : []) },
  sportsGame: { findMany: async () => db.games },
  sportsPlayer: { findMany: async () => [
    { sleeperId: 'safety', name: 'Ravens Safety', position: 'S', team: 'BAL', sport: 'NFL', imageUrl: null },
    { sleeperId: 'backer', name: 'Texans Backer', position: 'LB', team: 'HOU', sport: 'NFL', imageUrl: null },
    { sleeperId: 'wideout', name: 'Bills Wideout', position: 'WR', team: 'BUF', sport: 'NFL', imageUrl: null },
  ] },
  sportsInjury: { findMany: async () => [
    { playerName: 'Ravens Safety', position: 'S', team: 'BAL', status: 'Out', description: 'Knee', date: new Date('2026-12-30T12:00:00Z') },
    { playerName: 'Bills Wideout', position: 'WR', team: 'BUF', status: 'Out', description: 'Ankle', date: new Date('2026-12-30T12:00:00Z') },
  ] },
  playerValueSnapshot: { findMany: async () => [] },
} }))
import { getDash34Data } from '@/lib/core-app/dash34'
import { forgetSleeperWeeksForTests } from '@/lib/core-app/currentSleeperRoster'
import { buildHomeGlance } from '@/lib/core-app/homeGlance'
import { buildHomeToday } from '@/lib/core-app/homeToday'

const NOW = new Date('2027-01-01T22:00:00Z')
const SUNDAY = new Date('2027-01-03T18:00:00Z')
const MONDAY = new Date('2027-01-05T01:15:00Z')
const NEXT_WEEK = new Date('2027-01-10T18:00:00Z')
const game = (home: string, away: string, startTime: Date, week: number) => ({ homeTeam: home, awayTeam: away, startTime, week })
const league = (platform: string) => [{ id: 'lg', name: 'IDP title game', platform, platformLeagueId: 'src', sport: 'NFL', status: 'post_season', season: 2026 }]
const LINEUP = { players: ['safety', 'backer', 'wideout'], reserve: [], taxi: [] }

async function home(platform: string) {
  const data = await getDash34Data('user', league(platform) as never, NOW)
  const row = data.allLeagues![0]!
  const today = buildHomeToday({ glance: buildHomeGlance(data.allLeagues!, NOW.getTime()), leagueCount: 1, now: NOW.getTime() })
  return { row, today }
}

function onSleeper(starter: string, slot: string, status = 'post_season') {
  sleeper.mockImplementation(async (path: string) =>
    path.endsWith('/rosters') ? [{ roster_id: 3, owner_id: 'owner', ...LINEUP, starters: [starter] }]
      : path.endsWith('/matchups/17') ? [{ roster_id: 3, matchup_id: 1, starters: [starter] }]
        : { status, settings: { leg: 17 }, roster_positions: [slot, 'BN', 'BN'] })
}

describe('a starter whose game is over is not a lineup to fix', () => {
  beforeEach(() => {
    sleeper.mockReset()
    forgetSleeperWeeksForTests()
    db.roster = null
    db.games = [
      // Cincinnati and Baltimore played week 17 on Thursday night, so that game is not in the upcoming list.
      game('Buffalo Bills', 'New York Jets', SUNDAY, 17),
      game('Houston Texans', 'Tennessee Titans', MONDAY, 17),
      game('Baltimore Ravens', 'Pittsburgh Steelers', NEXT_WEEK, 18),
      game('Buffalo Bills', 'Miami Dolphins', NEXT_WEEK, 18),
    ]
  })

  it.each(['in_season', 'post_season'])('on Sleeper, in a week it calls %s', async (status) => {
    onSleeper('safety', 'IDP_FLEX', status)
    const { row, today } = await home('sleeper')
    expect(row.lineupVerification?.week).toBe(17)
    expect(row).toMatchObject({ hurtStarters: 0, flaggedStarters: [], hurtStarterKickoffAt: null })
    expect(row.fixes ?? []).toEqual([])
    expect(today).toMatchObject({ phase: 'set', count: 0, lockAt: null })
  })

  it('on a platform whose lineup does not say its week', async () => {
    db.roster = { ...LINEUP, starters: ['safety'] }
    const { row, today } = await home('allfantasy')
    expect(row).toMatchObject({ hurtStarters: 0, flaggedStarters: [] })
    expect(today).toMatchObject({ phase: 'set', count: 0 })
  })

  it.each(['sleeper', 'allfantasy'])('still asks for a change when his game is to come, by that game and not next week’s (%s)', async (platform) => {
    onSleeper('wideout', 'FLEX')
    db.roster = { ...LINEUP, starters: ['wideout'] }
    const { row, today } = await home(platform)
    expect(row).toMatchObject({ hurtStarters: 1, hurtStarterKickoffAt: SUNDAY.toISOString() })
    expect(row.fixes?.[0]).toMatchObject({ sit: { name: 'Bills Wideout' }, lockAt: SUNDAY.toISOString(), sitAt: SUNDAY.toISOString() })
    expect(today).toMatchObject({ phase: 'fix', count: 1, lockAt: SUNDAY.getTime() })
  })
})
