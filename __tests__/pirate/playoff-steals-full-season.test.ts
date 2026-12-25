// @vitest-environment node
/**
 * A whole MLB Pirate season whose commissioner turns playoff steals on during the first playoff round, through the real
 * draft, scorer, bracket and finalizer. MLB because its final runs two weeks: the week inside a round has to open too.
 *
 * After each playoff week: which week the locks are open for, and which games paid a steal.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', async () => {
  const { inMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  return { prisma: inMemoryPrisma.client, default: inMemoryPrisma.client }
})
vi.mock('@/lib/events', () => ({
  getPlatformEvents: () => ({
    emit: async () => undefined,
    emitInTx: async (_tx: unknown, _type: string, args: { idempotencyKey?: string }) => ({ eventId: args.idempotencyKey ?? 'sim-event' }),
  }),
  EVENT: new Proxy({}, { get: (_t, key) => String(key) }),
}))

import { inMemoryPrisma } from '../helpers/inMemoryPrisma'
import { runRedraftFullSeasonSimulation, type FullSeasonSimResult, type SimHookContext } from '../helpers/redraftFullSeasonHarness'
import { piratePlayoffStealsStart, pirateWeekState, seedPirateClaims } from '@/lib/pirate/service'
import { isProtectionLocked, readPirateRules, type PiratePlayoffStart } from '@/lib/pirate/rules'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { LIVE_SCORE_SOURCES } from '@/lib/scores/liveSourceSelection'
import { RI_SCHEDULE_SLATE_SPORTS } from '@/lib/redraft/weekGames'
import { scheduleKeyPrefix } from '@/lib/sports-data/riScheduleCache'

type Row = Record<string, any>
const HOUR = 3_600_000
const p = inMemoryPrisma.client
const table = (name: string): Row[] => inMemoryPrisma.table(name)

describe('playoff steals switched on during the first playoff round — MLB, 12 teams, two-week final', () => {
  let sim: FullSeasonSimResult
  let start: PiratePlayoffStart | null | undefined
  /** What the league could do once each playoff week was over. */
  const weeks: Array<{ week: number; open: number; enabled: boolean; canLock: boolean; awarded: number }> = []

  const claims = (leagueId = sim.leagueId) => table('pirateClaim').filter((row) => row.leagueId === leagueId && row.playoffMatchupId)
  const firstPitch = (season: number, week: number) => new Date(resolveDailySportWeekWindow('MLB', season, week)!.start.getTime() + 18 * HOUR)

  async function loadSchedule(ctx: SimHookContext) {
    const { totalWeeks } = table('redraftSeason').find((row) => row.id === ctx.seasonId)!
    const cached = RI_SCHEDULE_SLATE_SPORTS.includes('MLB')
    const prefix = scheduleKeyPrefix('MLB', ctx.seasonYear)
    if (cached) await p.sportsDataCache.create({ data: { cacheKey: `${prefix}meta`, data: {} } })
    for (let week = 1; week <= totalWeeks; week++) {
      const startTime = firstPitch(ctx.seasonYear, week)
      const day = startTime.toISOString().slice(0, 10)
      const game = { sport: 'MLB', season: ctx.seasonYear, week, seasonType: 'regular', status: 'scheduled', homeTeam: 'BOS', awayTeam: 'NYY' }
      if (cached) {
        await p.sportsDataCache.create({ data: { cacheKey: prefix + day, data: { games: [
          { ...game, day, startTime: startTime.toISOString(), homeTeamId: '101', awayTeamId: '102' }] } } })
      } else {
        await p.sportsGame.create({ data: { ...game, startTime, source: LIVE_SCORE_SOURCES[0], fetchedAt: startTime } })
      }
    }
  }

  beforeAll(async () => {
    sim = await runRedraftFullSeasonSimulation(inMemoryPrisma, {
      sport: 'MLB', teamCount: 12, leagueType: 'pirate', leagueVariant: 'pirate',
      extraSettings: { conceptSetup: { pirate: { protectionLimit: 3 } } },
      beforeSeason: loadSchedule,
      afterPlayoffWeek: async (ctx) => {
        if (ctx.week === ctx.playoffStartWeek) {
          await seedPirateClaims(ctx.leagueId, p) // the regular season's steals, with playoff steals still off
          expect(claims(ctx.leagueId)).toEqual([])
          // The commissioner flips the switch with the first round's games played, as the save route does.
          const during = new Date(firstPitch(ctx.seasonYear, ctx.week).getTime() + 48 * HOUR)
          start = await piratePlayoffStealsStart(ctx.leagueId, during, p)
          const league = table('league').find((row) => row.id === ctx.leagueId)!
          league.settings = { ...league.settings, conceptRules: { ...league.settings.conceptRules, extensions: {
            ...league.settings.conceptRules?.extensions, pirate: { ...readPirateRules(league.settings), playoffClaims: true, playoffClaimsFrom: start } } } }
        }
        const awarded = await seedPirateClaims(ctx.leagueId, p)
        const state = await pirateWeekState(ctx.leagueId, p)
        const beforeNext = ctx.week + 1 <= state.season.totalWeeks ? new Date(firstPitch(ctx.seasonYear, ctx.week + 1).getTime() - HOUR) : new Date(8.64e15)
        weeks.push({ week: ctx.week, open: state.week, enabled: state.enabled, canLock: state.enabled && !isProtectionLocked(state.lockAt, beforeNext), awarded })
      },
    })
  }, 600_000)

  const playoffGames = () => {
    const rounds = new Map(table('redraftPlayoffRound').filter((row) => row.seasonId === sim.seasonId).map((row) => [row.id, row.roundNumber as number]))
    return table('redraftPlayoffMatchup').filter((row) => row.seasonId === sim.seasonId && row.homeRosterId && row.awayRosterId && row.status !== 'bye')
      .map((row) => ({ id: row.id as string, round: rounds.get(row.roundId)!, winner: row.winnerRosterId as string })).filter((game) => game.round < 100)
  }

  it('starts with the second round', () => {
    expect(start).toEqual({ season: sim.seasonYear, week: sim.shape.playoffStartWeek + 1 })
  })

  it('opens each next week’s locks before its first game, the final’s second week included', () => {
    const last = sim.shape.seasonWeeks
    expect(last - sim.shape.playoffStartWeek).toBe(3) // two one-week rounds, then a two-week final
    expect(weeks.slice(0, -1).map(({ week, open, canLock }) => ({ week, open, canLock })))
      .toEqual([0, 1, 2].map((n) => ({ week: sim.shape.playoffStartWeek + n, open: sim.shape.playoffStartWeek + n + 1, canLock: true })))
    expect(weeks.at(-1)).toMatchObject({ week: last, open: last, canLock: false })
  })

  it('pays the first round nothing and each later game once, to the team that won it', () => {
    expect(weeks[0]).toMatchObject({ awarded: 0 })
    const games = playoffGames()
    expect(games.filter((game) => game.round === 1).length).toBeGreaterThan(0)
    const paying = games.filter((game) => game.round > 1)
    expect(claims().map((claim) => claim.playoffMatchupId).sort()).toEqual(paying.map((game) => game.id).sort())
    for (const claim of claims()) expect(claim.winnerRosterId).toBe(paying.find((game) => game.id === claim.playoffMatchupId)!.winner)
  })

  it('dates each steal by the last week of its round', () => {
    const roundOf = new Map(playoffGames().map((game) => [game.id, game.round]))
    const lastWeek: Record<number, number> = { 2: sim.shape.playoffStartWeek + 1, 3: sim.shape.seasonWeeks }
    for (const claim of claims()) expect(claim.week).toBe(lastWeek[roundOf.get(claim.playoffMatchupId)!])
  })
})
