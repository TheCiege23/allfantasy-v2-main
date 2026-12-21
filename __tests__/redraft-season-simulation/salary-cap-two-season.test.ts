// @vitest-environment node
/**
 * H4.2. One starter and one deliberately higher-scoring reserve per manager.
 * Only the schedule feed, outbound work and persistence are simulated. The same
 * scoring, finalization, standings, bracket and renewal code runs for each sport.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resetEventInfrastructure, resetPlatformEvents } from '@/lib/events'
import { createInMemoryPrisma, rowsOf } from './inMemoryPrisma'
import { applyPlayoffShapeToSettings, redraftPlayoffShapeFor } from '@/lib/league-defaults/redraftPlayoffFit'
import { ensureRedraftSeason, ensureScheduleForNewSeason } from '@/lib/redraft/finalizeDraftToRedraftSeason'
import { recalculateMatchupsForSeasonWeek, buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { finalizeRedraftWeek } from '@/lib/redraft/weekFinalizer'
import { updateStandings } from '@/lib/redraft/standingsEngine'
import { scoreActivePlayoffRound } from '@/lib/playoff-runtime/playoffRoundScoring'
import { loadSeasonRecapInput } from '@/lib/season-recap/loadSeasonRecapInput'
import { computeSeasonRecap } from '@/lib/season-recap/computeSeasonRecap'
import { rollSeasonWeeks, rollPostseason } from '@/lib/season-week/rollSeasonWeek'
import { ensureDynastyNextSeason } from '@/lib/redraft/offseason/startDynastyNewSeason'
import { applySalaryCapRenewal } from '@/lib/salary-cap/SalaryCapOffseasonCalendar'

import { recordDerivedDailySportSeasonStart, recordVerifiedSoccerGameweeks, clearDerivedDailySportSeasonStarts, clearVerifiedSoccerGameweeks } from '@/lib/season-week/dailySportSeasonStarts'

// Simulate unpublished 2027 openers without changing the production calendar.
vi.mock('@/lib/season-week/deriveDailySportSeasonStart', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/season-week/deriveDailySportSeasonStart')>()
  return { ...actual, ensureDailySportSeasonStart: async (...args: Parameters<typeof actual.ensureDailySportSeasonStart>) => {
    const sport = String(args[0])
    if (args[1] !== 2027 || !['NBA', 'NHL', 'NCAAB', 'SOCCER'].includes(sport)) return actual.ensureDailySportSeasonStart(...args)
    const opener = sport === 'SOCCER' ? '2027-08-20' : sport === 'NCAAB' ? '2027-11-01' : '2027-10-12'
    if (sport === 'SOCCER') {
      const starts = Array.from({ length: 38 }, (_, i) => new Date(Date.UTC(2027, 7, 20 + 7 * i)).toISOString().slice(0, 10))
      expect(recordVerifiedSoccerGameweeks(2027, starts)).toBe(true)
    } else recordDerivedDailySportSeasonStart(sport, 2027, opener + 'T00:00:00.000Z')
    return { opener, source: 'schedule', estimated: false, detail: 'fixture' }
  } }
})

const state = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createInMemoryPrisma>, final: false, week: 1 }))
vi.mock('@/lib/season-week/seasonWeekService', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/season-week/seasonWeekService')>(),
  resolveSeasonWeekForRedraftSeason: async () => ({
    ok: true, phase: 'regular', sportWeek: state.week, sportWeekComplete: state.final,
  }),
}))
vi.mock('@/lib/prisma', () => ({ get prisma() { return state.db }, get default() { return state.db } }))
vi.mock('@/lib/redraft/weekGames', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/redraft/weekGames')>(),
  readWeekGames: async () => [{ status: state.final ? 'final' : 'scheduled', source: 'fixture' }],
}))
vi.mock('@/lib/sports-data/riScheduleCache', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/sports-data/riScheduleCache')>(),
  readScoringScheduleWindow: async () => ({ games: [{ status: state.final ? 'final' : 'scheduled', seasonType: 'regular' }] }),
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-01-01T16:00:00Z'))
  resetPlatformEvents()
  resetEventInfrastructure()
  state.db = createInMemoryPrisma()
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  clearDerivedDailySportSeasonStarts()
  clearVerifiedSoccerGameweeks()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const fixtures = [
  ['NFL', 'QB', 'pass_td'], ['NBA', 'PG', 'pts'], ['SOCCER', 'FWD', 'goals'],
  ['NHL', 'C', 'g'], ['MLB', 'OF', 'r'], ['NCAAB', 'PG', 'pts'], ['NCAAF', 'QB', 'pass_td'],
] as const

it.each(fixtures)('%s corrects weekly results and records two dynasty champions with cap renewal', async (sport, position, stat) => {
  const db = state.db
  const leagueId = 'weekly-' + sport
  const season = 2026
  const userId = 'manager-1'
  const teamCount = 6
  const shape = redraftPlayoffShapeFor({ leagueType: 'redraft', sport, leagueSize: teamCount })
  // College football has its own two-round finish in weeks 12 and 13.
  const weekly = { capStartYear: 2026, sportConfig: { lineupMode: 'weekly' } }
  const settings = shape ? applyPlayoffShapeToSettings(weekly, shape) : weekly
  await db.league.create({ data: {
    id: leagueId, name: leagueId, userId, sport, season, settings, leagueType: 'salary_cap', isDynasty: true,
    platform: 'allfantasy', platformLeagueId: leagueId, status: 'active', lifecycleState: 'drafting',
    rosterSize: 2, leagueSize: teamCount, playoffTeams: 4, playoffStartWeek: shape?.playoffStartWeek ?? 12, playoffWeeksPerRound: 1,
    playoffSeedingRule: 'record_then_points', playoffLowerBracket: 'consolation', medianGame: false,
  } })
  await db.leagueSettings.create({ data: { leagueId, draftOrderMethod: 'manual' } })
  const { season: row } = await ensureRedraftSeason(leagueId)
  const cfg = await db.salaryCapLeagueConfig.create({ data: { leagueId, startupCap: 200, capGrowthPercent: 5, rolloverEnabled: false } })
  const seasonId = row.id
  const slots: { slot: number; rosterId: string; displayName: string; userId: string }[] = []
  const players: { playerId: string; slot: number; slotType: string; rosterId: string }[] = []
  for (let slot = 1; slot <= teamCount; slot++) {
    const ownerId = 'manager-' + slot
    const teamName = 'Team ' + slot
    const roster = await db.redraftRoster.create({ data: {
      leagueId, seasonId, ownerId, teamName, ownerName: teamName, faabBalance: 100, waiverPriority: slot,
    } })
    const playerData = { lineup_sections: {
      starters: [{ playerId: position + '-' + slot, position }],
      bench: [{ playerId: 'BN-' + slot, position }],
    } }
    const generic = await db.roster.create({ data: { leagueId, platformUserId: ownerId, redraftRosterId: roster.id, playerData } })
    await db.leagueTeam.create({ data: {
      leagueId, externalId: generic.id, teamName, ownerName: teamName, claimedByUserId: ownerId,
      platformUserId: ownerId, isCommissioner: slot === 1,
    } })
    slots.push({ slot, rosterId: roster.id, displayName: teamName, userId: ownerId })
    for (const slotType of [position, 'BN']) {
      const playerId = slotType + '-' + slot
      await db.playerContract.create({ data: { leagueId, configId: cfg.id, rosterId: generic.id, playerId,
        yearSigned: season, contractYear: 1, yearsTotal: 2, status: 'active', salary: 10, source: 'startup_auction' } })
      players.push({ playerId, slot, slotType, rosterId: roster.id })
      await db.redraftRosterPlayer.create({ data: {
        playerId, playerName: playerId, sport, position, slotType, rosterId: roster.id, team: 'T' + slot,
        acquisitionType: 'draft', droppedAt: null, addedAt: new Date(),
      } })
    }
  }
  await db.draftSession.create({ data: { leagueId, status: 'completed', sportType: sport, draftType: 'auction', rounds: 2, teamCount, slotOrder: slots } })
  await db.league.update({ where: { id: leagueId }, data: { lifecycleState: 'in_season' } })
  await ensureScheduleForNewSeason({ seasonId, leagueId, sport: row.sport, totalWeeks: row.totalWeeks, playoffStartWeek: row.playoffStartWeek, medianGame: false })

  for (const season of [2026, 2027]) {
    const row = rowsOf(db, 'RedraftSeason').find(s => s.season === season)!
    const seasonId = row.id
    if (season === 2027) {
      for (const slot of slots) {
        const team = rowsOf(db, 'RedraftRoster').find(r => r.seasonId === seasonId && r.ownerId === slot.userId)!
        slot.rosterId = team.id
        for (const p of players.filter(p => p.slot === slot.slot)) p.rosterId = team.id
      }
      state.week = 1
      state.final = false
      const held = await rollSeasonWeeks({ prisma: db as any })
      expect(held.dynastyKickoff, JSON.stringify(held)).toMatchObject([{ seasonId, action: 'held', detail: 'SALARY_CAP_ROOKIE_DRAFT_REQUIRED' }])
      // The PostgreSQL rehearsal drives the room. Reproduce its completed-board handoff here.
      const generic = rowsOf(db, 'Roster')
      const order = slots.map(s => ({ ...s, rosterId: generic.find(r => r.platformUserId === s.userId)!.id }))
      const rookie = await db.draftSession.create({ data: {
        leagueId, status: 'completed', draftModeLabel: 'rookie', sportType: sport,
        draftType: 'linear', rounds: 1, teamCount, slotOrder: order,
      } })
      for (const s of order) {
        const playerId = 'rookie-' + s.slot
        await db.draftPick.create({ data: { sessionId: rookie.id, overall: s.slot, round: 1, slot: s.slot,
          rosterId: s.rosterId, playerId, playerName: playerId, position, team: 'FA' } })
      }
      const kickoff = await rollSeasonWeeks({ prisma: db as any })
      expect(kickoff.dynastyKickoff, JSON.stringify(kickoff)).toMatchObject([{ seasonId, action: 'activated' }])
    }
    vi.setSystemTime(new Date((season + 1) + '-08-01T16:00:00Z'))
    const unit = buildLeagueStatScorer({ sport, settings })!({ [stat]: 1 }, position)
    expect(unit).toBeGreaterThan(0)
    const notifyResults = vi.fn(async () => undefined)
    const noop = async () => undefined
    const seal = (week: number) => finalizeRedraftWeek({ seasonId, week }, {
      notifyResults, enqueueTankingScan: noop, writeStoryline: noop, notifyRebuildPlans: noop,
      notifyPlayoffStatus: noop, resolvePredictions: noop,
    })
    const standings = () => rowsOf(db, 'RedraftRoster').filter(r => r.seasonId === seasonId)
      .map(({ id, wins, losses, ties, pointsFor, pointsAgainst, playoffSeed }) => ({ id, wins, losses, ties, pointsFor, pointsAgainst, playoffSeed }))
    const records = new Map(slots.map(s => [s.rosterId, { wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0 }]))
    const games = (week: number) => rowsOf(db, 'RedraftMatchup').filter(m => m.seasonId === seasonId && m.week === week)
    const scores = async (week: number, isFinalized: boolean) => {
      await db.playerWeeklyScore.createMany({ data: players.map(({ slot, slotType, playerId }) => ({
        sport, season, week, playerId, isFinalized, stats: { [stat]: slotType === 'BN' ? 99 : slot },
      })) })
    }
    for (let week = 1; week < row.playoffStartWeek; week++) {
      state.week = week
      await scores(week, false)
      const expected = new Map(slots.map(s => [s.rosterId, s.slot * unit]))
      if (week === 2) {
        state.final = false
        expect(await seal(week)).toMatchObject({ refusal: 'games_not_final', finalized: false })
        await recalculateMatchupsForSeasonWeek(seasonId, week)
        const first = games(week)[0]!
        const loser = first.homeScore < first.awayScore ? first.homeRosterId : first.awayRosterId
        expect(first.homeScore).not.toBe(first.awayScore)
        const starter = players.find(p => p.rosterId === loser && p.slotType !== 'BN')!
        await db.playerWeeklyScore.updateMany({ where: { sport, season, week, playerId: starter.playerId }, data: { stats: { [stat]: 10 } } })
        expected.set(loser, 10 * unit)
      }
      state.final = true
      const result = await seal(week)
      expect(result.finalized, JSON.stringify(result)).toBe(true)
      expect(games(week)).toHaveLength(teamCount / 2)
      for (const m of games(week)) {
        expect(m).toMatchObject({ status: 'final', homeScore: expected.get(m.homeRosterId), awayScore: expected.get(m.awayRosterId) })
        for (const [id, own, opponent] of [[m.homeRosterId, m.homeScore, m.awayScore], [m.awayRosterId, m.awayScore, m.homeScore]]) {
          const record = records.get(id)!
          record[own > opponent ? 'wins' : 'losses']++
          record.pointsFor += own
          record.pointsAgainst += opponent
        }
      }
      const advanced = await rollSeasonWeeks({ prisma: db as any })
      expect(advanced.advanced, JSON.stringify(advanced)).toBe(1)
      expect((await rollSeasonWeeks({ prisma: db as any })).advanced).toBe(0)
      const saved = standings()
      for (const r of saved) expect(r).toMatchObject(records.get(r.id)!)
      expect(await seal(week)).toMatchObject({ alreadyFinal: true })
      await updateStandings(seasonId, week)
      expect(standings()).toEqual(saved)
      expect(notifyResults).toHaveBeenCalledTimes(week)
    }

    const finalized = rowsOf(db, 'DomainEvent').filter(e => e.seasonId === seasonId && e.type === 'competition.matchup.finalized')
    expect(finalized).toHaveLength((row.playoffStartWeek - 1) * teamCount / 2)
    expect(finalized.every(e => e.leagueConcept === 'salary_cap')).toBe(true)
    const seeded = standings()
    const field = [...seeded].sort((a, b) => b.wins - a.wins || b.pointsFor - a.pointsFor || a.pointsAgainst - b.pointsAgainst).slice(0, 4)
    const seeds = rowsOf(db, 'RedraftPlayoffSeed').filter(s => s.seasonId === seasonId).sort((a, b) => a.seed - b.seed)
    expect(seeds.map(s => s.rosterId)).toEqual(field.map(team => team.id))
    const roll = () => rollPostseason({ prisma: db as any })
    for (let week = row.playoffStartWeek; week <= row.totalWeeks; week++) {
      await scores(week, true)
      // The playoff rows are already sealed above. Replay scoring before advancing the round.
      const score = () => scoreActivePlayoffRound({ seasonId, calendarWeek: week }, {
        prisma: db as any, finalizeWeek: async () => ({ finalized: true }) as any,
      })
      await score()
      const playoffResults = () => rowsOf(db, 'RedraftPlayoffMatchup').map(m =>
        [m.id, m.homeScore, m.awayScore, m.winnerRosterId, m.status])
      const savedResults = playoffResults()
      await score()
      expect(playoffResults()).toEqual(savedResults)
      await updateStandings(seasonId, week)
      expect(standings()).toEqual(seeded)
      for (let pass = 0; pass < 4; pass++) {
        if ((await roll()).outcomes.find(o => o.seasonId === seasonId)?.step !== 'advanced_round') break
      }
      if (rowsOf(db, 'RedraftSeason').find(s => s.id === seasonId)!.status === 'complete') break
    }
    await roll()
    const champion = slots[teamCount - 1]!
    const bracket = rowsOf(db, 'RedraftPlayoffBracket').at(-1)!.structure
    expect(bracket.championRosterId).toBe(champion.rosterId)
    expect(bracket.finalStandings.filter((r: { champion: boolean }) => r.champion)).toMatchObject([{ rosterId: champion.rosterId, finish: 1 }])
    expect(new Set(bracket.finalStandings.map((r: { rosterId: string }) => r.rosterId)).size).toBe(teamCount)
    const titles = () => rowsOf(db, 'LeagueChampionship').filter(t => t.season === season)
    expect(titles()).toMatchObject([{ leagueId, season, championUserId: champion.userId }])
    const recap = async () => {
      const input = await loadSeasonRecapInput(leagueId, season)
      expect(input).not.toBeNull()
      const { champion, runnerUp, teamLines } = computeSeasonRecap(input!)
      return { champion, runnerUp, teamLines }
    }
    const finished = await recap()
    expect(finished.champion?.name).toBe(champion.displayName)
    expect(finished.teamLines).toHaveLength(teamCount)

    const renew = () => db.$transaction((tx: import('@prisma/client').Prisma.TransactionClient) => applySalaryCapRenewal(tx, leagueId, season, season + 1))
    expect(await renew()).not.toBeNull()
    expect(await renew()).toBeNull()
    if (season === 2026) {
      const next = await ensureDynastyNextSeason(leagueId, seasonId)
      expect(next?.season).toBe(2027)
      const nextTeams = rowsOf(db, 'RedraftRoster').filter(r => r.seasonId === next?.id)
      const carried = rowsOf(db, 'RedraftRosterPlayer').filter(p => nextTeams.some(r => r.id === p.rosterId))
      expect(carried.map(p => p.playerId).sort()).toEqual(players.map(p => p.playerId).sort())
      expect(await recap()).toEqual(finished)
    }
  }
  expect(rowsOf(db, 'LeagueChampionship')).toHaveLength(2)
  expect(rowsOf(db, 'PlayerContract').filter(c => c.status === 'expired')).toHaveLength(teamCount * 2)
}, 180000)
