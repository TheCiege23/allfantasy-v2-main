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
  it('reports roster disagreements and current bench-only teams without repairing or advancing', async () => {
    const { checkLeagueWeek } = await import('@/lib/season-week/checkLeagueWeek')
    const { db, owner, leagueId, season, team, game } = await create('redraft')
    const a = await team('away'), b = await team('home')
    await game(a.id, b.id, 2, 40, 30)
    await db.redraftRosterPlayer.updateMany({ where: { rosterId: a.id }, data: { slotType: 'bench' } })
    await db.roster.update({ where: { id: a.generic }, data: { playerData: { players: [] } } })
    expect(await checkLeagueWeek(leagueId, 'other')).toBeNull()
    expect(await checkLeagueWeek(leagueId, owner)).toEqual({ kind: 'weekly', week: 2, mismatched: 1,
      noStarters: 1, teams: 2, games: 1, unfinished: 0, providerPending: null })
    expect((await db.redraftSeason.findUniqueOrThrow({ where: { id: season.id } })).currentWeek).toBe(2)
    expect((await db.roster.findUniqueOrThrow({ where: { id: a.generic } })).playerData).toEqual({ players: [] })
  }, 90000)

  it('separates hosted progress and keeps ceremony content private', async () => {
    const { checkLeagueWeek } = await import('@/lib/season-week/checkLeagueWeek')
    const { db, owner, leagueId } = await create('survivor_guillotine', 'NBA')
    await db.survivorGuillotineLeague.create({ data: { leagueId, currentPeriod: 1, status: 'active',
      config: { ceremonyMode: 'hosted' }, periodState: { period: 1, ceremonyStarted: true, secret: true },
      periodCalendar: { '2': { scoringStartsAt: '2026-12-07T05:00:00Z' } } } })
    expect(await checkLeagueWeek(leagueId, owner)).toEqual({ kind: 'period', period: 1, hosted: true,
      started: true, next: '2026-12-07T05:00:00Z' })
  }, 90000)

  it('restricts owner choices to their own native completed sports and season', async () => {
    const { seasonChoices } = await import('@/lib/specialty-automation/seasonChoices')
    const a = await create('royal', 'NFL', true)
    const b = await create('redraft', 'NBA', true, a.owner)
    const c = await create('royal', 'NBA', true)
    await create('redraft', 'NFL', false, a.owner)
    await expect(seasonChoices(a.leagueId, c.owner, 2026)).rejects.toThrow()
    await expect(seasonChoices(a.leagueId, a.owner, 2027)).rejects.toThrow()
    const options = await seasonChoices(a.leagueId, a.owner, 2026)
    expect(options?.kind === 'royal_standings' && options.leagues.map(l => l.id).sort())
      .toEqual([a.leagueId, b.leagueId].sort())
  }, 90000)

  it('refuses a hand-scheduled crown release, and a job stored before it was retired releases nobody', async () => {
    // The crown releases a dethroned King's players itself (lib/king-of-the-hill/service.ts). A second
    // release by hand on top of that would drop three more players.
    const { db, jobs, leagueId, owner, now, team, game } = await create('koth')
    const a = await team('a'), b = await team('b')
    await game(a.id, b.id, 1, 102, 80)
    await game(a.id, b.id, 2, 70, 95)
    await db.leaguePlayerWeeklyScore.createMany({ data: a.players.map((playerId, i) => ({
      leagueId, playerId, rosterId: nativeRosterSeat(a.id), week: 2, seasonYear: 2026, source: 'allfantasy',
      isFinalized: true, isStarter: true, points: [30, 5, 20, 15][i]!,
    })) })
    const { seasonChoices } = await import('@/lib/specialty-automation/seasonChoices')
    expect(await seasonChoices(leagueId, owner, 2026)).toBeNull()
    const request = { kind: 'crown_release', season: 2026, week: 2, rule: 'top_three_to_waivers' } as const
    await expect(jobs.scheduleSeasonAction(leagueId, owner, request, now)).rejects.toThrow(/on its own/)
    expect(await jobs.listSeasonActions(leagueId)).toEqual([])
    // A job stored before the change: processed, sent to review with the reason, and nothing moves.
    await db.automationJob.create({ data: { leagueId, userId: owner, jobType: jobs.SEASON_JOB, scheduledFor: now,
      idempotencyKey: 'season-action-' + leagueId, status: 'scheduled', metadata: request, attemptCount: 0 } })
    expect(await jobs.processSeasonActions(now)).toMatchObject({ completed: 0, review: 1 })
    expect((await jobs.listSeasonActions(leagueId))[0]).toMatchObject({ status: 'review', lastError: expect.stringMatching(/on its own/) })
    expect(await db.waiverTransaction.count({ where: { leagueId } })).toBe(0)
    expect(await db.redraftRosterPlayer.count({ where: { rosterId: a.id, droppedAt: null } })).toBe(4)
    expect((await db.roster.findUnique({ where: { id: a.generic } }))?.playerData).toMatchObject({ players: a.players })
  }, 90000)

  it('keeps Vampire swaps out of Pirate leagues even after a final matchup', async () => {
    const { seasonChoices } = await import('@/lib/specialty-automation/seasonChoices')
    const { jobs, leagueId, owner, now, team, game } = await create('pirate')
    const a = await team('a'), b = await team('b')
    await game(a.id, b.id, 2, 90, 72)
    expect(await seasonChoices(leagueId, owner, 2026)).toBeNull()
    await expect(jobs.scheduleSeasonAction(leagueId, owner, {
      kind: 'vampire_swap', season: 2026, week: 2, vampireRosterId: a.id, opponentRosterId: b.id,
      takePlayerId: 'b1', givePlayerId: 'a1', rule: 'same_position_on_win',
    }, now)).rejects.toThrow('Action does not match this league format')
    expect(await jobs.listSeasonActions(leagueId)).toEqual([])
  }, 90000)

  it('holds a locked Vampire swap, then uses the confirmed pair and keeps prior ownership history', async () => {
    const { db, jobs, leagueId, owner, now, team, game } = await create('vampire')
    const a = await team('a'), b = await team('b')
    await game(a.id, b.id, 2, 90, 72)
    const request = { kind: 'vampire_swap', season: 2026, week: 2, vampireRosterId: a.id, opponentRosterId: b.id,
      takePlayerId: 'b1', givePlayerId: 'a1', rule: 'same_position_on_win' } as const
    await db.redraftRosterPlayer.updateMany({ where: { rosterId: b.id, playerId: 'b1' }, data: { isLocked: true } })
    const { seasonChoices } = await import('@/lib/specialty-automation/seasonChoices')
    const choices = await seasonChoices(leagueId, owner, 2026)
    expect(choices?.kind === 'vampire_swap' && choices.games).toEqual([{ week: 2, a: a.id, b: b.id }])
    expect(choices?.kind === 'vampire_swap' && choices.teams.find(t => t.id === b.id)?.players.map(p => p.playerId))
      .toEqual(['b2', 'b3', 'b4'])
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
