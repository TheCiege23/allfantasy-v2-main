// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'

const url = process.env.SEASON_REPLAY_DATABASE_URL ?? ''
const local = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\/season_replay$/.test(url) &&
  url === process.env.DATABASE_URL && url === process.env.DIRECT_URL

describe.skipIf(!local)('offseason replay on disposable PostgreSQL', () => {
  it('survives competing rollover requests, missing years and delayed retries', async () => {
    const { prisma: db } = await import('@/lib/prisma')
    const { runExpirationPhase, runRolloverPhase, advanceToNewSeason } =
      await import('@/lib/salary-cap/SalaryCapOffseasonCalendar')
    const leagueId = randomUUID()
    await db.appUser.create({ data: { id: leagueId, username: leagueId, updatedAt: new Date() } })
    await db.league.create({ data: {
      id: leagueId, userId: leagueId, platform: 'manual', platformLeagueId: leagueId, name: 'Cap replay',
      sport: 'NFL', season: 2026, leagueVariant: 'salary_cap', settings: { capStartYear: 2026 }, updatedAt: new Date(),
    } })
    const config = await db.salaryCapLeagueConfig.create({ data: {
      leagueId, startupCap: 200, capGrowthPercent: 5, rolloverEnabled: true, rolloverMax: 20,
    } })
    const key = { leagueId, configId: config.id, rosterId: 'team-a' }
    await db.salaryCapTeamLedger.create({ data: { ...key, capYear: 2026, capSpace: 32 } })
    const contract = { ...key, salary: 30, source: 'draft', yearSigned: 2025 }
    await db.playerContract.createMany({ data: [
      { ...contract, playerId: 'expired', yearsTotal: 1 },
      { ...contract, playerId: 'multi', yearsTotal: 4 },
    ] })
    expect(await runExpirationPhase(leagueId, 2026)).toEqual({ processed: 1 })
    expect(await runExpirationPhase(leagueId, 2026)).toEqual({ processed: 0 })
    await Promise.all([runRolloverPhase(leagueId, 2026), runRolloverPhase(leagueId, 2026)])
    await runRolloverPhase(leagueId, 2026)
    expect(await db.salaryCapTeamLedger.findMany({ where: { ...key, capYear: 2027 } }))
      .toMatchObject([{ totalCapHit: 30, rolloverUsed: 20, capSpace: 200 }])
    expect(await advanceToNewSeason(leagueId, 2027)).toEqual({ updated: 1 })
    expect(await advanceToNewSeason(leagueId, 2027)).toEqual({ updated: 0 })
    await runRolloverPhase(leagueId, 2026)
    expect(await db.playerContract.findFirst({ where: { ...key, playerId: 'multi' } })).toMatchObject({ contractYear: 3 })
    expect(await db.salaryCapLeagueConfig.findUnique({ where: { leagueId } })).toMatchObject({ offseasonPhase: 'in_season' })
    expect(await db.salaryCapEventLog.count({ where: { leagueId } })).toBe(3)
  }, 60000)

  it('recovers a missed declaration once without inventing a professional mapping', async () => {
    const { prisma: db } = await import('@/lib/prisma')
    const { runLifecycleAutomationSync } = await import('@/lib/devy/lifecycle/DevyLifecycleAutomation')
    const leagueId = randomUUID()
    await db.appUser.create({ data: { id: leagueId, username: leagueId, updatedAt: new Date() } })
    await db.league.create({ data: {
      id: leagueId, userId: leagueId, platform: 'manual', platformLeagueId: leagueId, name: 'Devy replay',
      sport: 'NFL', season: 2026, leagueType: 'devy', updatedAt: new Date(),
    } })
    const owner = await db.roster.create({ data: { leagueId, platformUserId: leagueId, playerData: { players: [] }, updatedAt: new Date() } })
    const player = await db.devyPlayer.create({ data: {
      name: 'Replay', normalizedName: leagueId, school: 'School', position: 'WR',
      draftYear: 2026, graduatedToNFL: true, draftStatus: 'drafted',
    } })
    const right = await db.devyRights.create({ data: {
      leagueId, rosterId: owner.id, devyPlayerId: player.id, state: 'NCAA_DEVY_TAXI', seasonYear: 2025,
    } })
    const tick = () => runLifecycleAutomationSync({ leagueId, sport: 'NFL', seasonYear: 2026,
      enableAutoPromotion: false, enableExpiration: false })
    const runs = await Promise.all([tick(), tick()])
    expect(runs.flatMap(r => r.errors)).toEqual([])
    expect(runs.reduce((n, r) => n + r.draftedSynced, 0)).toBe(1)
    expect(await tick()).toMatchObject({ draftedSynced: 0, declaredSynced: 0, errors: [] })
    expect(await db.devyRights.findUnique({ where: { id: right.id } })).toMatchObject({
      state: 'DRAFTED_RIGHTS_HELD', rosterId: owner.id, promotedProPlayerId: null,
    })
    expect((await db.devyLifecycleEvent.findMany({ where: { leagueId } })).map(e => e.eventType).sort())
      .toEqual(['declare_detected', 'draft_detected'])
  }, 60000)
})
