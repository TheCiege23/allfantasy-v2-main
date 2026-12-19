// @vitest-environment node
/**
 * H4.2. One starter and one deliberately higher-scoring reserve per manager.
 * Only the schedule feed, outbound work and persistence are simulated. The same
 * scoring, finalization, standings, bracket and renewal code runs for each sport.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createInMemoryPrisma, rowsOf } from './inMemoryPrisma'
import { applyPlayoffShapeToSettings, redraftPlayoffShapeFor } from '@/lib/league-defaults/redraftPlayoffFit'
import { ensureRedraftSeason, ensureScheduleForNewSeason } from '@/lib/redraft/finalizeDraftToRedraftSeason'
import { recalculateMatchupsForSeasonWeek, buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { finalizeRedraftWeek } from '@/lib/redraft/weekFinalizer'
import { updateStandings } from '@/lib/redraft/standingsEngine'
import { advanceNflRedraftScheduleWeek } from '@/lib/schedule-runtime/resolveNflRedraftScheduleRuntime'
import { scoreActivePlayoffRound } from '@/lib/playoff-runtime/playoffRoundScoring'
import { loadSeasonRecapInput } from '@/lib/season-recap/loadSeasonRecapInput'
import { computeSeasonRecap } from '@/lib/season-recap/computeSeasonRecap'
import { rollPostseason } from '@/lib/season-week/rollSeasonWeek'
import { renewNativeRedraft } from '@/lib/redraft/offseason/renewNativeRedraft'
import { renewRedraftLeague } from '@/lib/redraft/offseason/renewRedraftLeague'

const state = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createInMemoryPrisma>, final: false }))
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
  state.db = createInMemoryPrisma()
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const fixtures = [
  ['NFL', 'QB', 'pass_td'], ['NBA', 'PG', 'pts'], ['SOCCER', 'FWD', 'goals'],
  ['NHL', 'C', 'g'], ['MLB', 'OF', 'r'], ['NCAAB', 'PG', 'pts'], ['NCAAF', 'QB', 'pass_td'],
] as const

it.each(fixtures)('%s weekly redraft corrects a result and renews once', async (sport, position, stat) => {
  const db = state.db
  const leagueId = 'weekly-' + sport
  const season = 2026
  const userId = 'manager-1'
  const teamCount = 6
  const shape = redraftPlayoffShapeFor({ leagueType: 'redraft', sport, leagueSize: teamCount })
  // College football has its own two-round finish in weeks 12 and 13.
  const weekly = { sportConfig: { lineupMode: 'weekly' } }
  const settings = shape ? applyPlayoffShapeToSettings(weekly, shape) : weekly
  await db.league.create({ data: {
    id: leagueId, name: leagueId, userId, sport, season, settings, leagueType: 'redraft', isDynasty: false,
    platform: 'allfantasy', platformLeagueId: leagueId, status: 'active', lifecycleState: 'drafting',
    rosterSize: 2, leagueSize: teamCount, playoffTeams: 4, playoffStartWeek: shape?.playoffStartWeek ?? 12, playoffWeeksPerRound: 1,
    playoffSeedingRule: 'record_then_points', playoffLowerBracket: 'consolation', medianGame: false,
  } })
  await db.leagueSettings.create({ data: { leagueId, draftOrderMethod: 'manual' } })
  const { season: row } = await ensureRedraftSeason(leagueId)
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
      players.push({ playerId, slot, slotType, rosterId: roster.id })
      await db.redraftRosterPlayer.create({ data: {
        playerId, playerName: playerId, sport, position, slotType, rosterId: roster.id, team: 'T' + slot,
        acquisitionType: 'draft', addedAt: new Date(),
      } })
    }
  }
  await db.draftSession.create({ data: { leagueId, status: 'completed', sportType: sport, draftType: 'snake', rounds: 2, teamCount, slotOrder: slots } })
  await db.league.update({ where: { id: leagueId }, data: { lifecycleState: 'in_season' } })
  await ensureScheduleForNewSeason({ seasonId, leagueId, sport: row.sport, totalWeeks: row.totalWeeks, playoffStartWeek: row.playoffStartWeek, medianGame: false })
  vi.setSystemTime(new Date('2027-08-01T16:00:00Z'))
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
    const advanced = await advanceNflRedraftScheduleWeek({ seasonId, action: 'advance_week', week, actorUserId: userId })
    expect(advanced.ok, JSON.stringify(advanced)).toBe(true)
    const saved = standings()
    for (const r of saved) expect(r).toMatchObject(records.get(r.id)!)
    expect(await seal(week)).toMatchObject({ alreadyFinal: true })
    await updateStandings(seasonId, week)
    expect(standings()).toEqual(saved)
    expect(notifyResults).toHaveBeenCalledTimes(week)
  }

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
    if (rowsOf(db, 'RedraftSeason')[0]!.status === 'complete') break
  }
  await roll()
  const champion = slots[teamCount - 1]!
  const bracket = rowsOf(db, 'RedraftPlayoffBracket')[0]!.structure
  expect(bracket.championRosterId).toBe(champion.rosterId)
  expect(bracket.finalStandings.filter((r: { champion: boolean }) => r.champion)).toMatchObject([{ rosterId: champion.rosterId, finish: 1 }])
  expect(new Set(bracket.finalStandings.map((r: { rosterId: string }) => r.rosterId)).size).toBe(teamCount)
  const titles = () => rowsOf(db, 'LeagueChampionship')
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
  const renew = () => sport === 'NBA'
    ? renewNativeRedraft({ leagueId, userId, expectedSeason: season, draftOrder: 'standings' })
    : renewRedraftLeague(leagueId, userId, { draftOrder: 'standings' })
  const renewal = await renew()
  expect(renewal).toMatchObject(sport === 'NBA' ? { alreadyRenewed: false } : { ok: true })
  expect(await renew()).toMatchObject(sport === 'NBA' ? { alreadyRenewed: true } : { ok: false, code: 'ALREADY_RENEWED' })
  expect(rowsOf(db, 'RedraftSeason')).toMatchObject([{ status: 'complete' }, { season: 2027, status: 'setup' }])
  const drafts = rowsOf(db, 'DraftSession').filter(d => d.status === 'pre_draft')
  expect(drafts).toHaveLength(1)
  expect(drafts[0]!.slotOrder).toHaveLength(teamCount)
  expect(new Set(drafts[0]!.slotOrder.map((slot: { rosterId: string }) => slot.rosterId)).size).toBe(teamCount)
  const next = rowsOf(db, 'RedraftRoster').filter(r => r.seasonId !== seasonId)
  expect(next).toHaveLength(teamCount)
  expect(next.map(r => r.ownerId).sort()).toEqual(slots.map(s => s.userId).sort())
  for (const r of next) expect(r).toMatchObject({ wins: 0, losses: 0, ties: 0, pointsFor: 0, playoffSeed: null })
  expect(rowsOf(db, 'RedraftRosterPlayer').filter(p => next.some(r => r.id === p.rosterId))).toHaveLength(0)
  expect(titles()).toMatchObject([{ leagueId, season, championUserId: champion.userId }])
  expect(await recap()).toEqual(finished)
  expect(await loadSeasonRecapInput(leagueId, season + 1)).toBeNull()
})
