/**
 * King of the Hill when the weekly job runs late: two finished weeks settled in one pass.
 *
 * The season tests run the crown after every week. Here nothing ran until week 2 was over, so the run that
 * crowns the Week 1 King also has to give that King week 2's bonus and judge week 2 with it. Both weeks below
 * are lost by the King without the +10 and kept with it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Player = { rosterId: string; playerId: string; position: string; points: number; addedAt: Date }
const h = vi.hoisted(() => ({ base: {} as Record<string, number>, players: [] as Player[], failBonusOnce: false }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', async () => {
  const { inMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  return { prisma: inMemoryPrisma.client, default: inMemoryPrisma.client }
})
vi.mock('@/lib/events', () => ({
  getPlatformEvents: () => ({ emit: async () => undefined, emitInTx: async () => ({ eventId: 'e' }) }),
  EVENT: new Proxy({}, { get: (_t, key) => String(key) }),
}))
// A team's points from its players for a week, without the crown.
vi.mock('@/lib/redraft/scoringEngine', async (original) => ({
  ...(await original<typeof import('@/lib/redraft/scoringEngine')>()),
  scoreRosterForWeek: async (a: { rosterId: string; week: number; rosterAsOf?: Date | null }) => ({
    points: h.base[`${a.rosterId}:${a.week}`] ?? 0,
    playerPoints: h.players.filter((p) => p.rosterId === a.rosterId && (!a.rosterAsOf || p.addedAt < a.rosterAsOf))
      .map((p) => ({ playerId: p.playerId, points: p.points, isStarter: true })),
  }),
}))
vi.mock('@/lib/king-of-the-hill/crownBonus', async (original) => {
  const real = await original<typeof import('@/lib/king-of-the-hill/crownBonus')>()
  return {
    ...real,
    setCrownBonus: async (input: Parameters<typeof real.setCrownBonus>[0]) => {
      if (h.failBonusOnce) {
        h.failBonusOnce = false
        throw new Error('database connection lost')
      }
      return real.setCrownBonus(input)
    },
  }
})

import { inMemoryPrisma } from '../helpers/inMemoryPrisma'
import { PRE_LEAGUE_MATCHUP_TYPE } from '@/lib/redraft/preLeagueWeeksRules'
import { KOTH_STATE_KEY, type KothSeasonState } from '@/lib/king-of-the-hill/state'
import { runKingOfTheHillForSeason } from '@/lib/king-of-the-hill/service'

type Game = { week: number; home: string; away: string | null; homeScore: number; awayScore?: number; type?: string; finalizedAt?: Date }
/** Not played yet: where the bonus for defending week 2 goes. */
const NEXT_WEEK = 3

async function seed(crownMode: 'matchup' | 'top_score', games: Game[]) {
  const db = inMemoryPrisma.client
  await db.league.create({
    data: {
      id: 'L', userId: 'commish', sport: 'NFL', platform: 'manual', leagueType: 'redraft', leagueVariant: 'king_of_the_hill',
      settings: { conceptSetup: { kingOfTheHill: { baseFormat: 'redraft', crownMode } } }, waiverHours: 24,
    },
  })
  await db.redraftSeason.create({ data: { id: 'S', leagueId: 'L', season: 2026, sport: 'NFL', status: 'active', currentWeek: 3, totalWeeks: 17, playoffStartWeek: 15 } })
  for (const id of ['A', 'B', 'C']) {
    await db.redraftRoster.create({ data: { id, seasonId: 'S', leagueId: 'L', ownerId: `u${id}`, teamName: `Team ${id}`, ownerName: id, pointsFor: 0, wins: 0, losses: 0, ties: 0 } })
  }
  for (const [i, g] of [...games, { week: NEXT_WEEK, home: 'A', away: 'B', homeScore: 0 } as Game].entries()) {
    await db.redraftMatchup.create({
      data: {
        id: `m${i}`, seasonId: 'S', leagueId: 'L', week: g.week, type: g.type ?? 'regular', homeRosterId: g.home, awayRosterId: g.away,
        homeScore: g.homeScore, awayScore: g.awayScore ?? 0, isMedianMatchup: false,
        lineupSnapshots: g.finalizedAt ? { redraftScoring: { finalizedAt: g.finalizedAt.toISOString() } } : null,
        // A bye has no game to finish, so its row stays `scheduled` for good.
        status: g.away == null || g.week === NEXT_WEEK ? 'scheduled' : 'final',
      },
    })
  }
}
const entries = () =>
  (inMemoryPrisma.table('specialtyPhaseState').find((r) => r.leagueId === 'L')!.metadata[KOTH_STATE_KEY] as KothSeasonState).entries

beforeEach(() => {
  inMemoryPrisma.reset()
  h.base = {}
  h.players = []
  h.failBonusOnce = false
})

describe('two finished weeks settled in one run', () => {
  it('counts the bonus of a King who was on a bye', async () => {
    h.base = { 'C:1': 80, 'A:2': 95 }
    await seed('top_score', [
      { week: 1, home: 'A', away: 'B', homeScore: 120, awayScore: 90 },
      { week: 1, home: 'C', away: null, homeScore: 0 },
      { week: 2, home: 'B', away: 'C', homeScore: 100, awayScore: 90 },
      { week: 2, home: 'A', away: null, homeScore: 0 },
    ])
    expect(await runKingOfTheHillForSeason('S')).toMatchObject({ outcome: 'ok', decided: 2, king: 'A', pending: 0 })
    // 95 from the players + 10 for the crown = 105, over Team B's 100.
    expect(entries()[1]).toMatchObject({ week: 2, outcome: 'defended', reason: 'top_score', kingAfter: 'A', kingScore: 105 })
  })

  it('does not decide a week while the King is still owed its bonus, and decides it right on the next run', async () => {
    await seed('matchup', [
      { week: 1, home: 'A', away: 'B', homeScore: 120, awayScore: 90 },
      { week: 2, home: 'C', away: 'A', homeScore: 100, awayScore: 95 },
    ])
    h.failBonusOnce = true
    expect(await runKingOfTheHillForSeason('S')).toMatchObject({ outcome: 'ok', decided: 1, king: 'A', pending: 1 })
    expect(entries().map((e) => e.week)).toEqual([1])

    expect(await runKingOfTheHillForSeason('S')).toMatchObject({ outcome: 'ok', decided: 1, king: 'A', pending: 0 })
    expect(entries()[1]).toMatchObject({ week: 2, outcome: 'defended', reason: 'won_matchup', kingAfter: 'A', kingScore: 105 })
    // One post a week, both sent.
    expect(inMemoryPrisma.table('leagueChatMessage').map((m) => m.metadata.week)).toEqual([1, 2])
  })
})

describe('a league drafted after its sport started', () => {
  it('crowns its first King in its own first week, not from the weeks before the draft', async () => {
    await seed('matchup', [
      // Loaded so managers can see them. Nobody had a team yet, so they never decide the crown.
      { week: 1, home: 'C', away: 'B', homeScore: 200, awayScore: 10, type: PRE_LEAGUE_MATCHUP_TYPE },
      { week: 2, home: 'A', away: 'B', homeScore: 120, awayScore: 90 },
      { week: 2, home: 'C', away: null, homeScore: 0 },
    ])
    expect(await runKingOfTheHillForSeason('S')).toMatchObject({ outcome: 'ok', decided: 1, king: 'A', pending: 0 })
    expect(entries()).toHaveLength(1)
    expect(entries()[0]).toMatchObject({ week: 2, kingBefore: null, kingAfter: 'A', drops: [], bonus: { rosterId: 'A', points: 10, weeks: [NEXT_WEEK], applied: true } })
    expect(inMemoryPrisma.table('leagueChatMessage').map((m) => m.metadata.week)).toEqual([2])
  })
})

describe('a King who picks up a player once the week he lost is over', () => {
  it('releases the players who scored for him that week, not the one he just added', async () => {
    const draft = new Date('2026-09-01T00:00:00Z')
    const final = new Date('2026-09-22T06:00:00Z')
    const added = new Date('2026-09-22T15:00:00Z')
    h.players = [
      { rosterId: 'A', playerId: 'qb', position: 'QB', points: 30, addedAt: draft },
      { rosterId: 'A', playerId: 'rb', position: 'RB', points: 20, addedAt: draft },
      { rosterId: 'A', playerId: 'wr', position: 'WR', points: 15, addedAt: draft },
      { rosterId: 'A', playerId: 'te', position: 'TE', points: 5, addedAt: draft },
      // The week's best tight end, but he was on nobody's team while he scored it.
      { rosterId: 'A', playerId: 'new', position: 'TE', points: 40, addedAt: added },
    ]
    await seed('matchup', [
      { week: 1, home: 'A', away: 'B', homeScore: 120, awayScore: 90, finalizedAt: new Date('2026-09-15T06:00:00Z') },
      { week: 2, home: 'C', away: 'A', homeScore: 140, awayScore: 95, finalizedAt: final },
    ])
    for (const p of h.players) {
      await inMemoryPrisma.client.redraftRosterPlayer.create({ data: { id: `row-${p.playerId}`, rosterId: p.rosterId, playerId: p.playerId, playerName: p.playerId, position: p.position, slotType: 'BN', addedAt: p.addedAt, droppedAt: null } })
    }
    await runKingOfTheHillForSeason('S')
    expect(entries()[1]).toMatchObject({ week: 2, outcome: 'dethroned', kingBefore: 'A', kingAfter: 'C' })
    expect(entries()[1]!.drops.map((d) => d.playerId)).toEqual(['qb', 'rb', 'wr'])
  })
})
