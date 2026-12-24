/**
 * Pirate League, whole seasons across all seven sports through the real engines (audit 2026-12, "full-season test").
 *
 * The redraft full-season harness (`__tests__/helpers/redraftFullSeasonHarness.ts`) plays the league:
 * draft, every regular-season week (scoring, standings, the week-2 waiver claim and trade), playoffs,
 * champion, renewal. This file turns the league into a Pirate League and, between every two weeks, runs
 * the Pirate engines the way the crons and the managers do:
 *   - before each week locks, every manager protects their top three players (`savePirateProtections`);
 *   - after it is final, `seedPirateClaims` opens one claim per decided head-to-head game;
 *   - the winner picks the loser's best unprotected player and offers one back (`selectPirateClaim`);
 *   - the loser answers, by week: accepts, lets the window run out, counters and is accepted, counters
 *     and is declined (a one-way steal that leaves the winner over the roster limit), or the winner never
 *     picks at all; then `maintainPirateClaims` runs past every deadline, like the cron.
 *
 * Three NFL leagues: 12 teams (week 1 tied, so it opens no claims; a tie later in the season is not
 * possible here, because steals change the lineups the harness ties), 13 teams with the bye and league
 * median, and 13 teams with the extra matchup in place of the bye. The odd ones pin the audit's rule:
 * no claim for or against the bye team, and the extra game never opens a second claim.
 *
 * Six more leagues use 14 teams. Football uses numbered weeks. The other sports use dated
 * windows with games on two days. The settlement clock runs after the last synthetic game.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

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
import {
  runRedraftFullSeasonSimulation,
  type FullSeasonSimInput,
  type FullSeasonSimResult,
  type SimHookContext,
} from '../helpers/redraftFullSeasonHarness'
import {
  readPirateRosterProtections,
  maintainPirateClaims,
  passPirateClaim,
  respondToPirateClaim,
  savePirateProtections,
  seedPirateClaims,
  selectPirateClaim,
} from '@/lib/pirate/service'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { scheduleKeyPrefix } from '@/lib/sports-data/riScheduleCache'
import { LIVE_SCORE_SOURCES } from '@/lib/scores/liveSourceSelection'
import { RI_SCHEDULE_SLATE_SPORTS } from '@/lib/redraft/weekGames'
import { protectedIds } from '@/lib/pirate/rules'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'

type Row = Record<string, any>

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const PROTECTION_LIMIT = 3

/** What each week's claims do, in turn. Weeks 1–2 avoid the one-way steal: the harness's week-2 moves
 *  add and trade on those rosters, and a roster already over the limit may not add a free agent. */
type Scenario = 'accept' | 'timeout' | 'counter_accept' | 'counter_decline' | 'lapse'
const SCENARIOS: Scenario[] = ['accept', 'timeout', 'counter_accept', 'counter_decline', 'lapse']
const scenarioFor = (week: number): Scenario => SCENARIOS[(week - 1) % SCENARIOS.length]!

type WeekLog = {
  week: number
  at: Date
  scenario: Scenario
  /** Head-to-head games of the week, with the bye row (if any). */
  games: Row[]
  bye: string | null
  /** The extra matchup's chosen opponent, read off the bye row. */
  extraOpponent: string | null
  /** Protection sets for this week as they stood at the lock. */
  protections: Map<string, string[]>
  /** Claims right after they were seeded, and once the week's step finished. */
  seeded: Row[]
  settled: Row[]
  /** Live roster per team once the step finished. */
  rosters: Map<string, string[]>
  /** Notifications queued for an over-the-limit roster by the end of the step. */
  overflowReminders: Row[]
}

function pirateRun(input: FullSeasonSimInput) {
  const p = inMemoryPrisma.client
  const table = (name: string) => inMemoryPrisma.table(name)
  const logs: WeekLog[] = []
  let kickoff1 = 0
  const { sport } = input
  const starts = new Map<number, Date>()
  const kickoff = (week: number) => starts.get(week) ?? new Date(kickoff1 + (week - 1) * 7 * DAY_MS)

  const live = (rosterId: string) => table('redraftRosterPlayer').filter((r) => r.rosterId === rosterId && r.droppedAt == null)
  const ownerOf = (rosterId: string) => table('redraftRoster').find((r) => r.id === rosterId)!.ownerId as string
  const isStarter = (row: Row) => !/^(bn|bench|ir|taxi)$/i.test(String(row.slotType))
  /** The harness's own bench players: its week-2 waiver drop and trade name them. */
  const harnessBench = (playerId: string) => /-bn\d+$/.test(playerId)
  /** Best first: starters in draft order, then everyone else. */
  const ranked = (rosterId: string) =>
    live(rosterId).sort((a, b) => Number(isStarter(b)) - Number(isStarter(a)) || String(a.addedAt?.getTime?.() ?? 0).localeCompare(String(b.addedAt?.getTime?.() ?? 0)) || String(a.playerId).localeCompare(String(b.playerId)))
  const protectionsFor = (ctx: SimHookContext, week: number) =>
    new Map(table('pirateProtectionSet').filter((s) => s.leagueId === ctx.leagueId && s.week === week).map((s) => [s.rosterId as string, protectedIds(s as never)]))

  const protectAll = async (ctx: SimHookContext, week: number) => {
    if (week >= ctx.playoffStartWeek) return
    for (const rosterId of ctx.rosterIds) {
      const top = ranked(rosterId).filter((r) => !harnessBench(r.playerId)).slice(0, PROTECTION_LIMIT).map((r) => r.playerId as string)
      await savePirateProtections({ leagueId: ctx.leagueId, actorUserId: ownerOf(rosterId), rosterId, week, playerIds: top }, p)
    }
  }

  const beforeSeason = async (ctx: SimHookContext) => {
    kickoff1 = Date.now() + 2 * DAY_MS
    const season = table('redraftSeason').find((s) => s.id === ctx.seasonId)!
    const prefix = scheduleKeyPrefix(sport, ctx.seasonYear)
    const cached = RI_SCHEDULE_SLATE_SPORTS.includes(sport)
    if (cached) await p.sportsDataCache.create({ data: { cacheKey: prefix + 'meta', data: {} } })
    for (let week = 1; week <= season.totalWeeks; week++) {
      if (sport !== 'NFL') {
        // Seed the same calendar paths used by the scoring and lock engines.
        const window = resolveDailySportWeekWindow(sport, ctx.seasonYear, week)
        if (sport !== 'NCAAF' && !window) throw new Error('No scoring window for ' + sport + ' week ' + week)
        if (window) starts.set(week, new Date(window.start.getTime() + 18 * HOUR_MS))
        for (const offset of window ? [0, 3] : [0]) {
          const startTime = new Date(kickoff(week).getTime() + offset * DAY_MS)
          const day = startTime.toISOString().slice(0, 10)
          const game = { sport, season: ctx.seasonYear, week, seasonType: 'regular', status: 'scheduled',
            homeTeam: 'BOS', awayTeam: 'NYK', startTime }
          if (cached) {
            await p.sportsDataCache.create({ data: { cacheKey: prefix + day, data: { games: [
              { ...game, day, startTime: startTime.toISOString(), homeTeamId: '101', awayTeamId: '102' },
            ] } } })
          } else {
            await p.sportsGame.create({ data: { ...game, source: sport === 'NCAAF' ? 'cfbd' : LIVE_SCORE_SOURCES[0], fetchedAt: startTime } })
          }
        }
        continue
      }
      await p.fantasyScheduleGame.create({
        data: {
          sport: 'NFL', season: String(ctx.seasonYear), week, kickoffTime: kickoff(week), homeTeam: 'SIM', awayTeam: 'SIM2',
          providerGameId: `sim-${week}`, source: 'sim', expiresAt: new Date(Date.UTC(2100, 0, 1)),
        },
      })
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(kickoff(1).getTime() - DAY_MS)
    await protectAll(ctx, 1)
    const mine = ctx.rosterIds[0]!
    const privateView = await readPirateRosterProtections(ctx.leagueId, ownerOf(mine), 1, p)
    expect(privateView.byRoster).toEqual({ [mine]: protectionsFor(ctx, 1).get(mine) })
    vi.useRealTimers()
  }

  const afterRegularWeek = async (ctx: SimHookContext & { week: number }) => {
    const { week } = ctx
    if (week >= ctx.playoffStartWeek) return
    const at = new Date(kickoff(week).getTime() + 4 * DAY_MS)
    const scenario = scenarioFor(week)
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(at)
      const rows = table('redraftMatchup').filter((m) => m.seasonId === ctx.seasonId && m.week === week)
      const byeRow = rows.find((m) => !m.awayRosterId) ?? null
      const protections = protectionsFor(ctx, week)
      const published = await readPirateRosterProtections(ctx.leagueId, ownerOf(ctx.rosterIds[0]!), week, p)
      expect(published.byRoster).toEqual(Object.fromEntries(protections))
      await seedPirateClaims(ctx.leagueId, p)
      expect(await seedPirateClaims(ctx.leagueId, p)).toBe(0)
      const weekClaims = () => table('pirateClaim').filter((c) => c.leagueId === ctx.leagueId && c.week === week).sort((a, b) => String(a.id).localeCompare(String(b.id)))
      const seeded = weekClaims().map((c) => ({ ...c }))

      for (const claim of seeded) {
        if (scenario === 'lapse') continue
        const shield = new Set(protections.get(claim.loserRosterId) ?? [])
        const pick = ranked(claim.loserRosterId).find((r) => !shield.has(r.playerId) && !harnessBench(r.playerId))
        if (!pick) {
          await passPirateClaim({ claimId: claim.id, actorUserId: ownerOf(claim.winnerRosterId) }, p)
          continue
        }
        const winnerShield = new Set(protections.get(claim.winnerRosterId) ?? [])
        const winnerPool = ranked(claim.winnerRosterId).filter((r) => !harnessBench(r.playerId))
        const offer = winnerPool.at(-1)?.playerId ?? null
        await selectPirateClaim({ claimId: claim.id, actorUserId: ownerOf(claim.winnerRosterId), playerId: pick.playerId, offeredPlayerId: offer }, p)
        if (scenario === 'accept') {
          await respondToPirateClaim({ claimId: claim.id, actorUserId: ownerOf(claim.loserRosterId), action: 'accept' }, p)
        } else if (scenario === 'counter_accept' || scenario === 'counter_decline') {
          const ask = winnerPool.find((r) => !winnerShield.has(r.playerId) && r.playerId !== offer)
          if (!ask) continue
          await respondToPirateClaim({ claimId: claim.id, actorUserId: ownerOf(claim.loserRosterId), action: 'counter', counterPlayerId: ask.playerId }, p)
          await respondToPirateClaim({
            claimId: claim.id, actorUserId: ownerOf(claim.winnerRosterId),
            action: scenario === 'counter_accept' ? 'accept_counter' : 'decline_counter',
          }, p)
        }
      }

      // The cron, a day later: every window that was left to run has ended.
      vi.setSystemTime(new Date(at.getTime() + 25 * HOUR_MS))
      const settled = await maintainPirateClaims({ leagueId: ctx.leagueId, now: new Date() }, p)
      expect(settled.failed).toBe(0)
      expect(await maintainPirateClaims({ leagueId: ctx.leagueId }, p)).toMatchObject({ transferred: 0, failed: 0 })

      logs.push({
        week,
        at,
        scenario,
        games: rows.filter((m) => m.awayRosterId).map((m) => ({ ...m })),
        bye: byeRow?.homeRosterId ?? null,
        extraOpponent: byeRow?.lineupSnapshots?.extraMatchup?.opponentRosterId ?? null,
        protections,
        seeded,
        settled: weekClaims().map((c) => ({ ...c })),
        rosters: new Map(ctx.rosterIds.map((id) => [id, live(id).map((r) => r.playerId as string).sort()])),
        overflowReminders: table('notificationOutbox').filter((n) => n.leagueId === ctx.leagueId && n.eventType === 'pirate_overflow_due').map((n) => ({ ...n })),
      })

      await protectAll(ctx, week + 1)
    } finally {
      vi.useRealTimers()
    }
  }

  return { logs, beforeSeason, afterRegularWeek,
    footballKickoff: sport === 'NFL' || sport === 'NCAAF' ? kickoff : undefined }
}

const PIRATE_SETTINGS = { conceptSetup: { pirate: { protectionLimit: PROTECTION_LIMIT } } }

function describePirateSeason(label: string, base: Omit<FullSeasonSimInput, 'leagueVariant' | 'extraSettings' | 'beforeSeason' | 'afterRegularWeek'>) {
  describe(label, () => {
    let sim: FullSeasonSimResult
    let logs: WeekLog[]
    const odd = base.teamCount % 2 === 1

    beforeAll(async () => {
      const run = pirateRun(base)
      logs = run.logs
      sim = await runRedraftFullSeasonSimulation(inMemoryPrisma, {
        ...base, leagueVariant: 'pirate', extraSettings: PIRATE_SETTINGS,
        footballKickoff: run.footballKickoff,
        beforeSeason: run.beforeSeason, afterRegularWeek: run.afterRegularWeek,
      })
    }, 600_000)
    afterAll(() => vi.useRealTimers())

    const decided = (m: Row) => m.homeScore != null && m.awayScore != null && m.homeScore !== m.awayScore
    const winnerOf = (m: Row) => (m.homeScore > m.awayScore ? m.homeRosterId : m.awayRosterId)
    const loserOf = (m: Row) => (m.homeScore > m.awayScore ? m.awayRosterId : m.homeRosterId)

    it('runs a claim step after every regular-season week before the playoffs', () => {
      const playoffStart = sim.shape.playoffStartWeek
      expect(logs.map((l) => l.week)).toEqual(Array.from({ length: Math.min(sim.regularSeasonWeeks, playoffStart - 1) }, (_, i) => i + 1))
    })

    it('opens exactly one claim per decided head-to-head game, for its winner against its loser', () => {
      for (const log of logs) {
        const games = log.games.filter(decided)
        expect(log.seeded.map((c) => c.matchupId).sort(), `week ${log.week}`).toEqual(games.map((g) => g.id).sort())
        for (const claim of log.seeded) {
          const game = games.find((g) => g.id === claim.matchupId)!
          expect(claim.winnerRosterId).toBe(winnerOf(game))
          expect(claim.loserRosterId).toBe(loserOf(game))
        }
      }
    })

    it('opens no claim in a week where every game tied', () => {
      for (const week of base.tieWeeks ?? []) {
        const log = logs.find((l) => l.week === week)!
        expect(log.games.length).toBeGreaterThan(0)
        expect(log.games.every((g) => !decided(g))).toBe(true)
        expect(log.seeded).toHaveLength(0)
      }
    })

    it(odd ? 'never opens a claim for or against the bye team, and a team is in at most one claim a week' : 'puts every team in at most one claim a week', () => {
      for (const log of logs) {
        const teams = log.seeded.flatMap((c) => [c.winnerRosterId, c.loserRosterId])
        expect(new Set(teams).size).toBe(teams.length)
        if (odd) {
          expect(log.bye).not.toBeNull()
          expect(teams).not.toContain(log.bye)
        } else {
          expect(log.bye).toBeNull()
        }
      }
    })

    if (base.extraMatchup?.enabled) {
      it('plays the extra matchup every week without opening a second claim from it', () => {
        const withExtra = logs.filter((l) => l.extraOpponent)
        expect(withExtra.length).toBeGreaterThan(0)
        for (const log of withExtra) {
          expect(log.seeded.length).toBeLessThanOrEqual(Math.floor(sim.rosterIds.length / 2))
          expect(log.seeded.some((c) => c.winnerRosterId === log.bye || c.loserRosterId === log.bye)).toBe(false)
        }
      })
    }

    it('settles every claim inside its week: nothing is left open when the next week locks', () => {
      for (const log of logs) {
        for (const claim of log.settled) expect(['transferred', 'passed'], `week ${log.week} ${claim.id} ${claim.resolutionNote}`).toContain(claim.status)
      }
    })

    it('ends each week the way its managers acted', () => {
      for (const log of logs) {
        if (!log.settled.length) continue
        const statuses = new Set(log.settled.map((c) => c.status))
        if (log.scenario === 'lapse') {
          expect([...statuses], `week ${log.week}`).toEqual(['passed'])
          expect(log.settled.every((c) => /selection deadline/i.test(c.resolutionNote ?? ''))).toBe(true)
          continue
        }
        const moved = log.settled.filter((c) => c.status === 'transferred')
        expect(moved.length, `week ${log.week}`).toBeGreaterThan(0)
        for (const claim of moved) {
          if (log.scenario === 'accept' || log.scenario === 'timeout') expect(claim.settledReturnPlayerId).toBe(claim.offeredPlayerId)
          if (log.scenario === 'timeout') expect(claim.resolutionNote).toMatch(/Automatic transfer after claim deadline/)
          if (log.scenario === 'counter_accept') expect(claim.settledReturnPlayerId).toBe(claim.counterPlayerId)
          if (log.scenario === 'counter_decline') expect(claim.settledReturnPlayerId).toBeNull()
        }
      }
    })

    it('moves the claimed player to the winner and the return player to the loser, and never a protected player', () => {
      for (const log of logs) {
        for (const claim of log.settled.filter((c) => c.status === 'transferred')) {
          expect(log.protections.get(claim.loserRosterId) ?? []).not.toContain(claim.playerId)
          const winner = log.rosters.get(claim.winnerRosterId)!
          const loser = log.rosters.get(claim.loserRosterId)!
          // Later claims the same week can move the same player on again; at the week's end it sits with
          // the last team that took it, never with two teams.
          const holders = [...log.rosters.entries()].filter(([, ids]) => ids.includes(claim.playerId)).map(([id]) => id)
          expect(holders).toHaveLength(1)
          if (!log.settled.some((c) => c !== claim && c.status === 'transferred' && (c.playerId === claim.playerId || c.settledReturnPlayerId === claim.playerId))) {
            expect(winner).toContain(claim.playerId)
            expect(loser).not.toContain(claim.playerId)
          }
          if (claim.settledReturnPlayerId) expect([...log.rosters.values()].filter((ids) => ids.includes(claim.settledReturnPlayerId)).length).toBe(1)
        }
      }
    })

    it('keeps every player on exactly one roster, and the league-wide player count fixed', () => {
      const total = sim.rosterIds.length * sim.draft.rounds
      for (const log of logs) {
        const all = [...log.rosters.values()].flat()
        expect(new Set(all).size, `week ${log.week}`).toBe(all.length)
        expect(all.length, `week ${log.week}`).toBe(total)
      }
    })

    it('lets a one-way steal take a roster over the limit, flags it, and reminds the manager instead of dropping anyone', () => {
      const max = resolveRedraftRosterConfig(base.sport, sim.league.settings).maxRosterSize
      const oneWay = logs.flatMap((l) => l.settled.filter((c) => c.status === 'transferred' && !c.settledReturnPlayerId).map((c) => ({ log: l, claim: c })))
      expect(oneWay.length).toBeGreaterThan(0)
      for (const { log, claim } of oneWay) {
        if (log.rosters.get(claim.winnerRosterId)!.length > max) {
          expect(claim.overflowGraceUntil).toBeInstanceOf(Date)
          expect(log.overflowReminders.some((n) => n.metadata?.pirateClaimId === claim.id)).toBe(true)
        }
      }
      // Only a one-way steal grows a roster: every roster still over the limit got there that way.
      const finalLog = logs.at(-1)!
      for (const [rosterId, ids] of finalLog.rosters) {
        if (ids.length <= max) continue
        expect(oneWay.some(({ claim }) => claim.winnerRosterId === rosterId)).toBe(true)
      }
    })

    it('opens no claim for a playoff game (playoff claims are off by default)', () => {
      const claims = inMemoryPrisma.table('pirateClaim').filter((c) => c.leagueId === sim.leagueId)
      expect(claims.length).toBeGreaterThan(0)
      expect(claims.every((c) => c.week < sim.shape.playoffStartWeek && c.playoffMatchupId == null)).toBe(true)
    })

    it('still scores every week on exactly the started slots, through all the roster changes', () => {
      for (const week of sim.weeks) {
        for (const check of week.scoreChecks) expect(check.engine, `week ${week.week} ${check.rosterId}`).toBeCloseTo(check.expected, 2)
      }
    })

    it('preserves the original player ownership when rescoring after a trade', () => {
      const { rescore, trade } = sim.moves
      for (const id of [trade.proposerSends, trade.receiverSends]) {
        const owners = (rows: Row[]) => rows.filter(row => row.playerId === id).map(row => row.rosterId).sort()
        expect(owners(rescore.playerRowsAfter)).toEqual(owners(rescore.playerRowsBefore))
      }
    })

    it('still plays the playoffs to a champion', () => {
      expect(sim.seasonAtEnd.status).toMatch(/complete/i)
      expect(sim.finalized.ok).toBe(true)
      if (!sim.finalized.ok) return
      const champions = sim.finalized.finalStandings.filter(team => team.champion)
      expect(champions).toHaveLength(1)
      expect(champions[0]!.rosterId).toBe(sim.finalized.championRosterId)
      expect(sim.renewal.ok).toBe(true)
      if (sim.renewal.ok) expect(sim.renewal.season).toBe(sim.seasonYear + 1)
    })
  })
}

for (const sport of ['NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const) {
  describePirateSeason('Pirate League full season — ' + sport + ', 14 teams', { sport, teamCount: 14 })
}

describePirateSeason('Pirate League full season — NFL, 12 teams, a tied opening week', { sport: 'NFL', teamCount: 12, tieWeeks: [1] })
describePirateSeason('Pirate League full season — NFL, 13 teams (odd: bye + league median)', { sport: 'NFL', teamCount: 13 })
describePirateSeason('Pirate League full season — NFL, 13 teams (odd: extra matchup instead of the bye)', {
  sport: 'NFL',
  teamCount: 13,
  medianGame: false,
  extraMatchup: { enabled: true, opponent: 'top_scorer', scoring: 'leftover_only' },
})

/*
 * The same season on the league types a Pirate League is really stored under. Every run above plays
 * `leagueType: 'redraft'` with the variant `pirate`, which no real league has: creation stores Pirate Redraft as
 * `pirate` and Pirate Keeper as `keeper` (createCanonicalLeagueInTransaction.ts). Rules that name league types read
 * that column, so a rule that forgot `pirate` passed every run above. The extra matchup was one: it could be saved
 * for a Pirate League and was then skipped as "format not supported" each week.
 *
 * The keeper run plays the season only. Its rollover here is the redraft reset; carrying keepers into the next
 * season is covered by the keeper suites (__tests__/keeper) and the renewal route tests.
 */
describePirateSeason('Pirate Redraft as stored (league type pirate) — NFL, 13 teams, extra matchup instead of the bye', {
  sport: 'NFL',
  teamCount: 13,
  leagueType: 'pirate',
  medianGame: false,
  extraMatchup: { enabled: true, opponent: 'top_scorer', scoring: 'leftover_only' },
})
describePirateSeason('Pirate Redraft as stored (league type pirate) — NHL, 14 teams', { sport: 'NHL', teamCount: 14, leagueType: 'pirate' })
describePirateSeason('Pirate Keeper as stored (league type keeper) — NBA, 14 teams', { sport: 'NBA', teamCount: 14, leagueType: 'keeper' })
// The leftover team's week with nothing riding on it: league median off and no extra matchup.
describePirateSeason('Pirate Redraft as stored (league type pirate) — NFL, 13 teams, a plain bye (no league median, no extra matchup)', {
  sport: 'NFL',
  teamCount: 13,
  leagueType: 'pirate',
  medianGame: false,
})
