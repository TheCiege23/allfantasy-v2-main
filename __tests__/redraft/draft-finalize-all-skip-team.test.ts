/**
 * A team that drafted nobody is still a team in the season (2026-12-15).
 *
 * Draft finalization made a season roster only for a team that appears in a pick with a player in it. A skipped
 * pick fills the board (lib/live-draft-engine/draftPickEmpty.ts), so a draft completes with a team whose every
 * pick was skipped, and that team got no season roster and no link. In a Guilly league the weekly chop then
 * refuses for the whole league, every week (`roster_mapping_incomplete`), because a league roster with no season
 * roster cannot be placed.
 *
 * Runs the real finalization against the schema-driven in-memory Prisma, then asks the question the chop asks:
 * is every league roster covered by a season roster?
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

const LEAGUE = 'league-all-skip'
const TEAMS = [
  { rosterId: 'roster-a', userId: 'user-a' },
  { rosterId: 'roster-b', userId: 'user-b' },
  // Nobody claimed this team and its clock skipped every pick.
  { rosterId: 'roster-c', userId: 'open-slot-league-all-skip-3' },
]

type PickSeed = { overall: number; round: number; rosterId: string; playerId?: string; playerName: string; position: string }
const drafted = (overall: number, round: number, rosterId: string, n: number): PickSeed => ({
  overall, round, rosterId, playerId: `p-${n}`, playerName: `Player ${n}`, position: n % 2 ? 'RB' : 'WR',
})
const skipped = (overall: number, round: number, rosterId: string): PickSeed => ({
  overall, round, rosterId, playerName: '(Skipped)', position: 'SKIP',
})

/** Team C skips both of its picks; A and B draft two players each. */
const ALL_SKIP_PICKS: PickSeed[] = [
  drafted(1, 1, 'roster-a', 1),
  drafted(2, 1, 'roster-b', 2),
  skipped(3, 1, 'roster-c'),
  skipped(4, 2, 'roster-c'),
  drafted(5, 2, 'roster-b', 3),
  drafted(6, 2, 'roster-a', 4),
]
/** Every team drafts two players. */
const NORMAL_PICKS: PickSeed[] = [
  drafted(1, 1, 'roster-a', 1),
  drafted(2, 1, 'roster-b', 2),
  drafted(3, 1, 'roster-c', 5),
  drafted(4, 2, 'roster-c', 6),
  drafted(5, 2, 'roster-b', 3),
  drafted(6, 2, 'roster-a', 4),
]

async function seedDraftedLeague(picks: PickSeed[]) {
  const db = holder.db
  for (const t of TEAMS.slice(0, 2)) await db.appUser.create({ data: { id: t.userId, email: `${t.userId}@test.allfantasy`, username: t.userId } })
  await db.league.create({
    data: { id: LEAGUE, userId: 'user-a', name: 'Skip League', sport: 'NFL', platform: 'manual', platformLeagueId: LEAGUE, leagueType: 'redraft', leagueSize: 3, season: 2026, settings: {} },
  })
  for (const t of TEAMS) {
    await db.roster.create({ data: { id: t.rosterId, leagueId: LEAGUE, platformUserId: t.userId, faabRemaining: 250, waiverPriority: 3, playerData: {} } })
    await db.leagueTeam.create({
      data: { leagueId: LEAGUE, externalId: t.rosterId, platformUserId: t.userId, ownerName: `Owner ${t.rosterId}`, teamName: `Team ${t.rosterId}` },
    })
  }
  const session = await db.draftSession.create({
    data: {
      leagueId: LEAGUE,
      status: 'completed',
      draftType: 'snake',
      rounds: 2,
      teamCount: 3,
      sportType: 'NFL',
      slotOrder: TEAMS.map((t, i) => ({ slot: i + 1, rosterId: t.rosterId, userId: t.userId, displayName: t.userId })),
    },
  })
  for (const p of picks) {
    await db.draftPick.create({
      data: { sessionId: session.id, overall: p.overall, round: p.round, slot: ((p.overall - 1) % 3) + 1, rosterId: p.rosterId, playerId: p.playerId ?? null, playerName: p.playerName, position: p.position, team: p.playerId ? 'KC' : null },
    })
  }
}

const seasonRosters = () => rowsOf(holder.db, 'RedraftRoster').filter((r: any) => r.leagueId === LEAGUE)
const leagueRosters = () => rowsOf(holder.db, 'Roster').filter((r: any) => r.leagueId === LEAGUE)
const playersOn = (seasonRosterId: string) =>
  rowsOf(holder.db, 'RedraftRosterPlayer').filter((p: any) => p.rosterId === seasonRosterId && !p.droppedAt)

/** The chop's own test (nativeGuillotineWeek): a league roster no season roster covers stops the chop. */
function unscoredLeagueRosters(): string[] {
  const covered = new Set(seasonRosters().map((r: any) => r.id))
  return leagueRosters().filter((r: any) => !r.redraftRosterId || !covered.has(r.redraftRosterId)).map((r: any) => r.id)
}

beforeEach(() => {
  holder.db = createInMemoryPrisma()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

describe('a team whose every pick was skipped', () => {
  it('gets a season roster and its link, like every other team on the board', async () => {
    await seedDraftedLeague(ALL_SKIP_PICKS)
    const summary = await syncCompletedDraftToRedraftSeason(LEAGUE)
    expect(summary.skipped, JSON.stringify(summary)).toBe(false)

    expect(seasonRosters()).toHaveLength(3)
    expect(unscoredLeagueRosters()).toEqual([])
    const linked = leagueRosters().find((r: any) => r.id === 'roster-c')!.redraftRosterId
    const empty = seasonRosters().find((r: any) => r.id === linked)
    // Made exactly as a drafting team's is: the open team's own key, its names, and the league roster's budget.
    expect(empty).toMatchObject({
      ownerId: 'open-slot-league-all-skip-3',
      ownerName: 'Owner roster-c',
      teamName: 'Team roster-c',
      faabBalance: 250,
      waiverPriority: 3,
    })
    // It drafted nobody, so it holds nobody: no "(Skipped)" player is put on it.
    expect(playersOn(linked)).toEqual([])
    expect(summary.redraftRostersCreated).toBe(3)
    expect(summary.redraftPlayersCreated).toBe(4)
  })

  it('creates nothing more when finalization runs again', async () => {
    await seedDraftedLeague(ALL_SKIP_PICKS)
    await syncCompletedDraftToRedraftSeason(LEAGUE)
    const before = seasonRosters().map((r: any) => ({ ...r }))

    const replay = await syncCompletedDraftToRedraftSeason(LEAGUE)
    const third = await syncCompletedDraftToRedraftSeason(LEAGUE)
    expect(replay.redraftRostersCreated).toBe(0)
    expect(third.redraftRostersCreated).toBe(0)
    expect(seasonRosters()).toHaveLength(3)
    expect(new Set(seasonRosters().map((r: any) => r.ownerId)).size).toBe(3)
    // The empty team's row is not rewritten by a replay.
    const emptyBefore = before.find((r: any) => r.ownerId === 'open-slot-league-all-skip-3')
    expect(seasonRosters().find((r: any) => r.id === emptyBefore.id)).toEqual(emptyBefore)
    expect(unscoredLeagueRosters()).toEqual([])
  })

  it('is covered when the team has no pick rows at all and is only on the slot order', async () => {
    await seedDraftedLeague(ALL_SKIP_PICKS.filter((p) => p.rosterId !== 'roster-c'))
    await syncCompletedDraftToRedraftSeason(LEAGUE)
    expect(seasonRosters()).toHaveLength(3)
    expect(unscoredLeagueRosters()).toEqual([])
  })
})

// CONTROL. A draft where every team picked players comes out exactly as it did before.
describe('[control] a normal draft', () => {
  it('still makes one season roster per team with the players it drafted', async () => {
    await seedDraftedLeague(NORMAL_PICKS)
    const summary = await syncCompletedDraftToRedraftSeason(LEAGUE)

    expect(seasonRosters()).toHaveLength(3)
    expect(summary.redraftRostersCreated).toBe(3)
    expect(summary.redraftPlayersCreated).toBe(6)
    expect(unscoredLeagueRosters()).toEqual([])
    for (const t of TEAMS) {
      const season = seasonRosters().find((r: any) => r.ownerId === t.userId)!
      expect(playersOn(season.id).map((p: any) => p.playerId).sort()).toEqual(
        NORMAL_PICKS.filter((p) => p.rosterId === t.rosterId).map((p) => p.playerId).sort(),
      )
    }

    const replay = await syncCompletedDraftToRedraftSeason(LEAGUE)
    expect(replay.redraftRostersCreated).toBe(0)
    expect(replay.redraftPlayersCreated).toBe(0)
    expect(seasonRosters()).toHaveLength(3)
  })
})
