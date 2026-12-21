/**
 * A Guilly season is not scored while its teams are still being written (2026-12-16).
 *
 * Draft finalization created the season `active` and then wrote its teams one at a time. Score-sync picks up
 * every season in a scoring status, so a tick in that window saw a season with no teams or a few of them, and
 * counted the starting field short: the final stage then opened that many teams early.
 *
 * Runs the real finalization against the schema-driven in-memory Prisma and reads the season's status at the
 * moment each team is written.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({ db: null as any }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  get prisma() {
    return holder.db
  },
  get default() {
    return holder.db
  },
}))
vi.mock('@/lib/events', async (load) => ({
  ...(await load<typeof import('@/lib/events')>()),
  getPlatformEvents: () => new Proxy({}, { get: () => vi.fn(async () => ({ eventId: 'evt' })) }),
}))

import { createInMemoryPrisma, rowsOf } from '../redraft-season-simulation/inMemoryPrisma'
import { syncCompletedDraftToRedraftSeason } from '@/lib/redraft/finalizeDraftToRedraftSeason'
import { SCORING_SEASON_STATUSES } from '@/lib/redraft/seasonStatus'

const LEAGUE = 'league-guilly'
const TEAMS = ['a', 'b', 'c', 'd'].map((x) => ({ rosterId: `roster-${x}`, userId: `user-${x}` }))

async function seedDraftedLeague(guilly: boolean) {
  const db = holder.db
  for (const t of TEAMS) await db.appUser.create({ data: { id: t.userId, email: `${t.userId}@test.allfantasy`, username: t.userId } })
  await db.league.create({
    data: {
      id: LEAGUE, userId: 'user-a', name: 'Guilly', sport: 'NFL', platform: 'manual', platformLeagueId: LEAGUE, leagueSize: 4, season: 2026, settings: {},
      leagueType: guilly ? 'guillotine' : 'redraft',
      ...(guilly ? { leagueVariant: 'guillotine', guillotineMode: true } : {}),
    },
  })
  for (const t of TEAMS) {
    await db.roster.create({ data: { id: t.rosterId, leagueId: LEAGUE, platformUserId: t.userId, faabRemaining: 100, waiverPriority: 1, playerData: {} } })
    await db.leagueTeam.create({ data: { leagueId: LEAGUE, externalId: t.rosterId, platformUserId: t.userId, ownerName: t.userId, teamName: t.userId } })
  }
  const session = await db.draftSession.create({
    data: {
      leagueId: LEAGUE, status: 'completed', draftType: 'snake', rounds: 1, teamCount: 4, sportType: 'NFL',
      slotOrder: TEAMS.map((t, i) => ({ slot: i + 1, rosterId: t.rosterId, userId: t.userId, displayName: t.userId })),
    },
  })
  for (const [i, t] of TEAMS.entries()) {
    await db.draftPick.create({
      data: { sessionId: session.id, overall: i + 1, round: 1, slot: i + 1, rosterId: t.rosterId, playerId: `p-${i}`, playerName: `Player ${i}`, position: 'RB', team: 'KC' },
    })
  }
}

/** The season's status at each team write, i.e. what a score-sync tick landing there would read. */
function watchSeasonStatusAtTeamWrites(): string[] {
  const seen: string[] = []
  const rosters = holder.db.redraftRoster
  const create = rosters.create
  rosters.create = async (args: unknown) => {
    seen.push(rowsOf(holder.db, 'RedraftSeason')[0]!.status as string)
    return create(args)
  }
  return seen
}
const scored = (status: string) => (SCORING_SEASON_STATUSES as readonly string[]).includes(status)

beforeEach(() => {
  holder.db = createInMemoryPrisma()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

// The sync loads most of the draft and season code on its first call (~80s on a slow disk), inside whichever test
// runs first. The limit covers that one cold load; a warm run takes well under a second.
vi.setConfig({ testTimeout: 300_000 })

describe('a Guilly season while its draft is being written', () => {
  it('is in no scoring status until every team exists, and is active afterwards', async () => {
    await seedDraftedLeague(true)
    const seen = watchSeasonStatusAtTeamWrites()
    await syncCompletedDraftToRedraftSeason(LEAGUE)

    expect(seen).toHaveLength(4)
    expect(seen.filter(scored)).toEqual([])
    expect(rowsOf(holder.db, 'RedraftSeason')).toHaveLength(1)
    expect(rowsOf(holder.db, 'RedraftSeason')[0]).toMatchObject({ status: 'active', currentWeek: 1 })
  })

  it('[control] a head-to-head league is created active, as before', async () => {
    await seedDraftedLeague(false)
    const seen = watchSeasonStatusAtTeamWrites()
    await syncCompletedDraftToRedraftSeason(LEAGUE)
    expect(new Set(seen)).toEqual(new Set(['active']))
    expect(rowsOf(holder.db, 'RedraftSeason')[0]).toMatchObject({ status: 'active' })
  })
})
