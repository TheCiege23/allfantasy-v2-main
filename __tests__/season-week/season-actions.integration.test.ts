// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { nativeRosterSeat } from '@/lib/redraft/nativePlayerWeeklyScores'

const url = process.env.SEASON_ACTIONS_DATABASE_URL ?? ''
const local = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\/season_actions$/.test(url) &&
  process.env.DATABASE_URL === url && process.env.DIRECT_URL === url

async function create(variant: string, sport: 'NFL' | 'NBA' = 'NFL', completed = false, actor?: string) {
  const { prisma: db } = await import('@/lib/prisma')
  const jobs = await import('@/lib/specialty-automation/seasonActionJobs')
  const leagueId = randomUUID()
  const owner = actor ?? leagueId
  if (!actor) await db.appUser.create({ data: { id: owner, username: owner, updatedAt: new Date() } })
  await db.league.create({ data: {
    id: leagueId, userId: owner, name: 'Replay', platform: 'manual', platformLeagueId: leagueId,
    sport, leagueType: 'redraft', leagueVariant: variant, season: 2026, waiverHours: 24, updatedAt: new Date(),
  } })
  const season = await db.redraftSeason.create({ data: {
    leagueId, sport, season: 2026, status: completed ? 'complete' : 'active', totalWeeks: 5,
    currentWeek: 2, playoffStartWeek: 4, updatedAt: new Date(),
  } })
  const now = new Date('2026-12-10T10:00:00Z')
  const team = async (name: string) => {
    const roster = await db.redraftRoster.create({ data: {
      leagueId, seasonId: season.id, ownerId: name, ownerName: name,
    } })
    const players = [1, 2, 3, 4].map(n => name + n)
    const original = await db.roster.create({ data: {
      leagueId, platformUserId: name, redraftRosterId: roster.id, playerData: { players }, updatedAt: new Date(),
    } })
    await db.redraftRosterPlayer.createMany({ data: players.map(playerId => ({
      playerId, playerName: playerId, position: 'WR', sport, rosterId: roster.id, slotType: 'WR',
    })) })
    return { id: roster.id, generic: original.id, players }
  }
  const game = async (homeRosterId: string, awayRosterId: string, week: number, homeScore: number, awayScore: number) =>
    db.redraftMatchup.create({ data: { leagueId, seasonId: season.id, week, homeScore, awayScore, homeRosterId, awayRosterId, status: 'final' } })
  return { db, leagueId, owner, jobs, now, team, game, season }
}

describe.skipIf(!local)('one-time commissioner actions on disposable PostgreSQL', () => {
  it('releases the dethroned team’s top three exactly once with waiver holds', async () => {
    const { db, jobs, leagueId, owner, now, team, game } = await create('koth')
    const a = await team('a'), b = await team('b')
    await game(a.id, b.id, 1, 102, 80)
    await game(a.id, b.id, 2, 70, 95)
    await db.leaguePlayerWeeklyScore.createMany({ data: a.players.map((playerId, i) => ({
      leagueId, playerId, rosterId: nativeRosterSeat(a.id), week: 2, seasonYear: 2026, source: 'allfantasy',
      isFinalized: true, isStarter: true, points: [30, 5, 20, 15][i]!,
    })) })
    const request = { kind: 'crown_release', season: 2026, week: 2, rule: 'top_three_to_waivers' } as const
    await jobs.scheduleSeasonAction(leagueId, owner, request, now)
    expect((await jobs.processSeasonActions(new Date(now.getTime() - 1))).completed).toBe(0)
    await Promise.all([jobs.processSeasonActions(now), jobs.processSeasonActions(now)])
    expect((await jobs.listSeasonActions(leagueId))[0]).toMatchObject({ status: 'completed' })
    expect((await db.waiverTransaction.findMany({ where: { leagueId } })).map(x => x.dropPlayerId).sort()).toEqual(['a1','a3','a4'])
    expect(await db.redraftRosterPlayer.count({ where: { rosterId: a.id, droppedAt: null } })).toBe(1)
    expect((await db.roster.findUnique({ where: { id: a.generic } }))?.playerData).toMatchObject({ players: ['a2'] })
    await expect(jobs.scheduleSeasonAction(leagueId, owner, request, now)).rejects.toThrow('already')
  }, 90000)

  it('holds a locked Vampire swap, then uses the confirmed pair and keeps prior ownership history', async () => {
    const { db, jobs, leagueId, owner, now, team, game } = await create('vampire')
    const a = await team('a'), b = await team('b')
    await game(a.id, b.id, 2, 90, 72)
    const request = { kind: 'vampire_swap', season: 2026, week: 2, vampireRosterId: a.id, opponentRosterId: b.id,
      takePlayerId: 'b1', givePlayerId: 'a1', rule: 'same_position_on_win' } as const
    await db.redraftRosterPlayer.updateMany({ where: { rosterId: b.id, playerId: 'b1' }, data: { isLocked: true } })
    await jobs.scheduleSeasonAction(leagueId, owner, request, now)
    await jobs.processSeasonActions(now)
    expect((await jobs.listSeasonActions(leagueId))[0]?.status).toBe('review')
    await db.redraftRosterPlayer.updateMany({ where: { rosterId: b.id, playerId: 'b1' }, data: { isLocked: false } })
    await jobs.scheduleSeasonAction(leagueId, owner, request, now)
    await jobs.processSeasonActions(now)
    expect((await jobs.listSeasonActions(leagueId))[0]?.status).toBe('completed')
    expect(await db.redraftRosterPlayer.count({ where: { rosterId: a.id, playerId: 'b1', droppedAt: null } })).toBe(1)
    expect(await db.redraftRosterPlayer.count({ where: { rosterId: b.id, playerId: 'b1', droppedAt: { not: null } } })).toBe(1)
    expect(await db.leagueEvent.count({ where: { leagueId, eventType: 'vampire_swap' } })).toBe(1)
  }, 90000)

  it('combines two closed sports with the same managers and explicit weights', async () => {
    const { db, jobs, leagueId, owner, now, team } = await create('royal', 'NFL', true)
    const other = await create('royal', 'NBA', true, owner)
    for (const name of ['a', 'b']) {
      await team(name)
      await other.team(name)
    }
    for (const id of [leagueId, other.leagueId]) {
      await db.franchiseSeason.createMany({ data: ['a','b'].map((userId, i) => ({
        userId, rosterId: userId, leagueId: id, season: 2026, finalRank: id === leagueId ? i + 1 : 2 - i,
      })) })
    }
    await jobs.scheduleSeasonAction(leagueId, owner, { kind: 'royal_standings', rule: 'weighted_finish', season: 2026,
      legs: [{ leagueId, weight: 2 }, { leagueId: other.leagueId, weight: 1 }] }, now)
    await jobs.processSeasonActions(now)
    expect((await jobs.listSeasonActions(leagueId))[0]?.metadata).toMatchObject({
      result: { ranking: [{ userId: 'a', points: 5 }, { userId: 'b', points: 4 }] },
    })
  }, 90000)

  it('rechecks emergency pause and recovers a missed Devy declaration without auto-promoting', async () => {
    const { db, jobs, leagueId, owner, now, team } = await create('devy')
    const roster = await team('devy')
    const player = await db.devyPlayer.create({ data: { name: 'Prospect', normalizedName: leagueId, school: 'College',
      position: 'QB', draftYear: 2026, graduatedToNFL: true, draftStatus: 'drafted' } })
    const right = await db.devyRights.create({ data: { leagueId, rosterId: roster.generic, devyPlayerId: player.id,
      state: 'NCAA_DEVY_ACTIVE', seasonYear: 2025 } })
    const action = { kind: 'devy_sync', season: 2026, expireRights: false } as const
    await jobs.scheduleSeasonAction(leagueId, owner, action, now)
    await db.league.update({ where: { id: leagueId }, data: { emergencyPaused: true } })
    await jobs.processSeasonActions(now)
    expect((await jobs.listSeasonActions(leagueId))[0]).toMatchObject({ status: 'review' })
    expect(await db.devyLifecycleEvent.count({ where: { leagueId } })).toBe(0)
    await db.league.update({ where: { id: leagueId }, data: { emergencyPaused: false } })
    await jobs.scheduleSeasonAction(leagueId, owner, action, now)
    await jobs.processSeasonActions(now)
    expect(await db.devyRights.findUnique({ where: { id: right.id } })).toMatchObject({
      state: 'DRAFTED_RIGHTS_HELD', promotedProPlayerId: null, rosterId: roster.generic,
    })
  }, 90000)

  it('enforces cancellation, native ownership and the closed season gate', async () => {
    const { db, jobs, leagueId, owner, now, season } = await create('salary_cap')
    await db.salaryCapLeagueConfig.create({ data: { leagueId } })
    const action = { kind: 'cap_expiration', season: 2026 } as const
    await expect(jobs.scheduleSeasonAction(leagueId, 'other', action, now)).rejects.toThrow()
    const job = await jobs.scheduleSeasonAction(leagueId, owner, action, now)
    await jobs.cancelSeasonAction(leagueId, owner, job.id)
    await jobs.processSeasonActions(now)
    expect((await jobs.listSeasonActions(leagueId))[0]?.status).toBe('cancelled')
    await jobs.scheduleSeasonAction(leagueId, owner, action, now)
    await jobs.processSeasonActions(now)
    expect((await jobs.listSeasonActions(leagueId))[0]?.status).toBe('review')
    await db.redraftSeason.update({ where: { id: season.id }, data: { status: 'complete' } })
    await jobs.scheduleSeasonAction(leagueId, owner, action, now)
    await jobs.processSeasonActions(now)
    expect(await db.salaryCapEventLog.count({ where: { leagueId } })).toBe(1)
  }, 90000)
})
