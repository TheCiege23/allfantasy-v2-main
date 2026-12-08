import 'server-only'

import { prisma } from '@/lib/prisma'
import { campusEligiblePositions, campusSeats, campusSport, collegePlayerIds } from '@/lib/c2c/campusLineup'
import { cfbWeeksByNflWeek } from '@/lib/c2c/campusWeeks'
import { getC2CConfig } from '@/lib/merged-devy-c2c/C2CLeagueConfig'
import { devyCollegeLineupSlots, isScoringDevyLeague } from '@/lib/c2c/collegeLineupLeague'
import { getDevyConfig } from '@/lib/devy/DevyLeagueConfig'
import { statedMedianGame } from '@/lib/core-app/medianGame'
import { isMatchupComplete } from '@/lib/redraft/medianGame'
import { cannotStart } from '@/lib/redraft/lineupValidation'
import { normalizeTeamToken } from '@/lib/sport-teams/collegeTeamIdentity'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { readScoringScheduleWindow } from '@/lib/sports-data/riScheduleCache'
import { readWeekGames } from '@/lib/redraft/weekGames'
import { fillLineup } from './rosterImpact'
import { loadNcaafRedraftBase } from './ncaafRedraftContext'
import { loadSportPointsBase } from './sportPointsContext'
import { meetsSampleBar } from './sportPointsValue'
import { readDailyTradeProjections, type ScheduledTradePlayer } from './dailyTradeSchedule'
import { simulateC2CDivision, type DivisionSample, type DivisionShift } from './c2cSeasonSim'
import type { TradeAdviceTeam } from './tradeAdvice'

type League = {
  id: string; sport: string; season: number; settings: unknown; platform: string; platformLeagueId: string;
  leagueVariant: string | null; leagueSize: number | null; leagueType: string | null; playoffStartWeek: number | null
}
type Side = { redraftRosterId: string; playerData: unknown; give: string[]; get: string[] }
const sides = ['Campus', 'Canton'] as const
type Division = typeof sides[number]
const object = (value: unknown) => value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export function splitC2CFinalScore({ total, snapshot, side, campusPlays }: {
  total: number | null; snapshot: unknown; side: 'home' | 'away'; campusPlays: boolean
}) {
  if (!finite(total)) return null
  const scoring = object(object(snapshot)?.redraftScoring)
  const college = object(object(scoring?.campus)?.[side])?.points
  if ((campusPlays && !finite(college)) || (!campusPlays && finite(college) && college !== 0)) return null
  const campus = finite(college) ? college : 0
  return { Campus: campus, Canton: Math.round((total - campus) * 100) / 100 }
}

function legalCampusLineups(args: { slotNames: string[]; eligibility: Record<string, readonly string[]>;
  groups: { before: ScheduledTradePlayer[]; after: ScheduledTradePlayer[] }[] }) {
  const { groups, slotNames, eligibility } = args
  return groups.every(({ before, after }) => {
    const a = fillLineup(before, slotNames, eligibility)
    const b = fillLineup(after, slotNames, eligibility)
    return !a.unknownSlots.length && !b.unknownSlots.length && b.unfilledSlots.length <= a.unfilledSlots.length
  })
}

async function projectCampus(args: {
  league: League; kind: 'football' | 'basketball'; slots: string[]; rosterSize: number; trade: Side[];
  weeks: number[]; football: Map<number, number[]>; windows: Map<number, { start: Date; end: Date }>; now: Date
}) {
  const { league, kind, slots, trade, now } = args
  if (!slots.length || !Number.isInteger(args.rosterSize) || args.rosterSize < slots.length) return null
  const college = new Set(trade.flatMap((row) => [...collegePlayerIds(row.playerData)]))
  if (!trade.some((side) => [...side.give, ...side.get].some((id) => college.has(id)))) {
    return { week: args.weeks[0]!, deltas: new Map(trade.map(({ redraftRosterId }) => [redraftRosterId, 0])) }
  }
  const holdings = await prisma.redraftRosterPlayer.findMany({ where: {
    rosterId: { in: trade.map((row) => row.redraftRosterId) }, droppedAt: null, playerId: { in: [...college] },
  }, select: { rosterId: true, playerId: true, playerName: true, position: true, team: true, injuryStatus: true } })
  const byId = new Map(holdings.map((row) => [row.playerId, row]))
  if (byId.size !== holdings.length || [...college].some((id) => !byId.has(id))) return null
  const projected = new Map<string, ScheduledTradePlayer>()
  const school = new Map<string, string>()
  if (kind === 'football') {
    const base = await loadNcaafRedraftBase({ id: league.id, platform: league.platform, campusOnly: true, settings: null })
    if (!base.ok || base.base.window.season !== league.season) return null
    const prospects = await prisma.devyPlayer.findMany({ where: { id: { in: [...college] },
      sport: 'NCAAF', graduatedToNFL: false, lastRosterYear: league.season }, select: { id: true, school: true } })
    for (const row of holdings) {
      const line = base.base.perGameByRosterId.get(row.playerId)
      const name = normalizeTeamToken(prospects.find((player) => player.id === row.playerId)?.school ?? row.team)
      if (!line || !name) continue
      school.set(row.playerId, name)
      projected.set(row.playerId, { playerId: row.playerId, name: row.playerName, position: line.position ?? row.position, projectedPoints: line.perGame })
    }
  } else {
    const base = await loadSportPointsBase({ sport: 'NCAAB', league: { ...league, settings: null },
      campusOnly: true, productionOnly: true, includeScheduleEvidence: true })
    if (!base.ok || base.ctx.window.season !== league.season) return null
    for (const row of holdings) {
      const id = /^espn:ncaab:(\d+)$/.exec(row.playerId)?.[1]
      const line = id ? base.ctx.rosterIndex?.get(id) : null
      if (line && meetsSampleBar(line)) projected.set(row.playerId, { playerId: line.id, name: line.name, position: line.position,
        projectedPoints: line.perGame, statsPerTeamGame: line.statsPerTeamGame })
    }
  }
  const eligible = Object.fromEntries(slots.map((slot) => [slot, campusEligiblePositions(slot, kind)]))
  const moves = trade.map((side) => {
    const before = [...collegePlayerIds(side.playerData)]
    const after = [...before.filter((id) => !side.give.includes(id)), ...side.get.filter((id) => college.has(id))]
    return { before, after }
  })
  if (moves.some(({ after }) => new Set(after).size !== after.length || after.length > args.rosterSize)) return null
  const pool = (ids: string[]) => ids.filter((id) => !cannotStart(byId.get(id)!))
  const groups = moves.map(({ before, after }) => ({ before: pool(before), after: pool(after) }))
  if (groups.some((group) => [...group.before, ...group.after].some((id) => !projected.has(id)))) return null
  const players = groups.map(({ before, after }) => ({
    before: before.map((id) => projected.get(id)!),
    after: after.map((id) => projected.get(id)!),
  }))
  if (!legalCampusLineups({ slotNames: slots, eligibility: eligible, groups: players })) return null
  for (const week of args.weeks.slice(0, 3)) {
    let deltas: number[] | null = null
    if (kind === 'basketball') {
      const window = args.windows.get(week)
      if (!window) continue
      const result = await readDailyTradeProjections({ league: { ...league, sport: 'NCAAB' }, window,
        sides: players, slots, eligibility: eligible, categories: false, now, requireUnstarted: true, lockLineupForWindow: true, includePostseason: true })
      if (result && result.scored.every(({ before, after }) => before && after)) {
        deltas = result.scored.map(({ before, after }) => after!.points - before!.points)
      }
    } else {
      const collegeWeeks = args.football.get(week) ?? []
      if (!collegeWeeks.length) continue
      const fixtures = (await Promise.all(collegeWeeks.map((period) =>
        readWeekGames(prisma, { sport: 'NCAAF', season: league.season, week: period, seasonType: 'regular', now })))).flat()
      if (!fixtures.length || fixtures.some((game) => game.seasonType !== 'regular' || !game.startTime || game.startTime <= now ||
        /postpon|cancel|suspend/i.test(game.status ?? ''))) continue
      const appearances = new Map<string, number>()
      for (const fixture of fixtures) for (const name of [fixture.homeTeam, fixture.awayTeam]) {
        const team = normalizeTeamToken(name)
        if (team) appearances.set(team, (appearances.get(team) ?? 0) + 1)
      }
      const used = groups.flatMap(({ before, after }) => [...before, ...after])
      if (used.some((id) => !appearances.has(school.get(id)!))) continue
      const score = (ids: string[]) => fillLineup(ids.map((id) => {
        const player = projected.get(id)!
        return { ...player, projectedPoints: player.projectedPoints! * appearances.get(school.get(id)!)! }
      }), slots, eligible).points
      deltas = groups.map(({ before, after }) => score(after) - score(before))
    }
    if (deltas) return { week, deltas: new Map(trade.map((row, index) => [row.redraftRosterId, deltas[index]!])) }
  }
  return null
}

export async function loadC2CTradeSeason(args: {
  league: League; trade: Side[]; projectCanton: (week: number) => Promise<number[] | null>; now?: Date
}) {
  const { league, trade, projectCanton } = args
  const now = args.now ?? new Date()
  const scoringDevy = isScoringDevyLeague(league)
  const kind = campusSport(league) ?? (scoringDevy ? 'football' : null)
  if (!kind || trade.length !== 2) return null
  const [config, season, legacy] = await Promise.all([
    scoringDevy ? getDevyConfig(league.id).then((devy) => devy && ({
      collegeScoringSystem: 'ppr', bestBallCollege: false, standingsModel: 'separate' as const,
      collegeActiveLineupSlots: devyCollegeLineupSlots(league.settings),
      collegeRosterSize: devy.devySlotCount + (devy.devyIRSlots ?? 0),
    })) : getC2CConfig(league.id),
    prisma.redraftSeason.findUnique({ where: { leagueId_season: { leagueId: league.id, season: league.season } },
      select: { id: true, currentWeek: true, playoffStartWeek: true, medianGame: true, rosters: { select: { id: true } } } }),
    prisma.c2CLeague.findUnique({ where: { leagueId: league.id }, select: { id: true } }),
  ])
  if (!config || config.collegeScoringSystem !== (kind === 'football' ? 'ppr' : 'points') || config.bestBallCollege || !season || legacy ||
    (kind === 'basketball' && config.standingsModel !== 'unified')) return null
  const end = season.playoffStartWeek - 1
  if (!Number.isInteger(end) || end < 1 || end > 60 || (league.playoffStartWeek && league.playoffStartWeek !== season.playoffStartWeek)) return null
  const ids = new Set(season.rosters.map(({ id }) => id))
  if (ids.size < 2 || ids.size !== season.rosters.length || trade.some((side) => !ids.has(side.redraftRosterId))) return null
  const separate = config.standingsModel === 'separate'
  const rows = await prisma.redraftMatchup.findMany({ where: { seasonId: season.id, type: 'regular', isMedianMatchup: false, week: { lte: end } },
    select: { id: true, week: true, status: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true, lineupSnapshots: true } })
  const weeks = Array.from({ length: end }, (_, index) => index + 1)
  const football = new Map<number, number[]>()
  const windows = new Map<number, { start: Date; end: Date }>()
  const campusWeeks = new Set<number>()
  if (kind === 'football' && !separate) {
    const [nfl, college] = await Promise.all([
      prisma.sportsGame.findMany({ where: { sport: { in: ['NFL', 'nfl'] }, season: league.season,
        OR: [{ seasonType: 'regular' }, { seasonType: null }] }, select: { week: true, startTime: true } }),
      prisma.sportsGame.findMany({ where: { sport: 'NCAAF', season: league.season, source: 'cfbd', seasonType: 'regular' },
        select: { week: true, startTime: true } }),
    ])
    const nflWeeks = new Set(nfl.map(({ week }) => week))
    if (!college.length || weeks.some((week) => !nflWeeks.has(week))) return null
    for (const [week, periods] of cfbWeeksByNflWeek(nfl, college)) {
      football.set(week, periods)
      campusWeeks.add(week)
    }
  } else if (kind === 'basketball') {
    for (const week of weeks) {
      const window = resolveDailySportWeekWindow('NBA', league.season, week)
      if (!window) return null
      windows.set(week, window)
    }
    const slate = await readScoringScheduleWindow(prisma, { sport: 'NCAAB', season: league.season,
      window: { start: windows.get(1)!.start, end: windows.get(end)!.end } })
    if (!slate?.games.length) return null
    const days = new Set(slate.games.filter((game) => ['regular', 'reg', 'postseason', 'post'].includes(game.seasonType ?? '') &&
      !game.replacedBy && !/cancel|postpon|suspend/i.test(game.status ?? '')).map((game) => game.day))
    for (const [week, window] of windows) {
      const first = window.start.toISOString().slice(0, 10)
      const last = window.end.toISOString().slice(0, 10)
      if ([...days].some((day) => day >= first && day < last)) campusWeeks.add(week)
    }
  }
  const history: Record<Division, DivisionSample[]> = { Campus: [], Canton: [] }
  const played: number[] = []
  const remaining: number[] = []
  for (const week of weeks) {
    const slate = rows.filter((row) => row.week === week)
    const teams = slate.flatMap((row) => [row.homeRosterId, row.awayRosterId].filter((id): id is string => id != null))
    if (teams.length !== ids.size || new Set(teams).size !== ids.size || teams.some((id) => !ids.has(id))) return null
    const finals = slate.filter(isMatchupComplete)
    if (finals.length !== slate.length) {
      if (week < season.currentWeek || finals.length || slate.some((row) => row.status !== 'scheduled')) return null
      remaining.push(week)
      continue
    }
    played.push(week)
    for (const row of finals) for (const side of ['home', 'away'] as const) {
      const id = side === 'home' ? row.homeRosterId : row.awayRosterId
      if (!id) continue
      const score = splitC2CFinalScore({ total: side === 'home' ? row.homeScore : row.awayScore, snapshot: row.lineupSnapshots,
        side, campusPlays: campusWeeks.has(week) })
      if (!score) return null
      history.Canton.push({ rosterId: id, week, points: score.Canton })
      if (campusWeeks.has(week)) history.Campus.push({ rosterId: id, week, points: score.Campus })
    }
  }
  let campusDone = played.filter((week) => campusWeeks.has(week))
  let campusRemaining = remaining.filter((week) => campusWeeks.has(week))
  let competition: Parameters<typeof simulateC2CDivision>[0]['competition']
  if (separate) {
    const campusSeason = await prisma.c2CCampusSeason.findUnique({
      where: { leagueId_season: { leagueId: league.id, season: league.season } },
      select: { redraftSeasonId: true, regularSeasonWeeks: true, playoffTeams: true,
        matchups: { where: { kind: { in: ['regular', 'bye'] } },
          select: { week: true, status: true, kind: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true } } },
    }).catch(() => null)
    if (campusSeason?.redraftSeasonId === season.id && campusSeason.regularSeasonWeeks > 0 && campusSeason.regularSeasonWeeks <= 16) {
      const finished: number[] = []
      const upcoming: number[] = []
      const samples: DivisionSample[] = []
      let complete = true
      for (let week = 1; week <= campusSeason.regularSeasonWeeks; week++) {
        const slate = campusSeason.matchups.filter((game) => game.week === week)
        const unique = new Map<string, number>()
        const done = slate.length > 0 && slate.every((game) => game.status === 'final')
        if (!done && (!slate.length || slate.some((game) => game.status !== 'scheduled'))) { complete = false; break }
        for (const game of slate) {
          for (const [id, points] of [[game.homeRosterId, game.homeScore], [game.awayRosterId, game.awayScore]] as const) {
            if (id == null) continue
            if (!ids.has(id) || (done && (!finite(points) || (unique.has(id) && unique.get(id) !== points)))) complete = false
            unique.set(id, points)
          }
        }
        if (unique.size !== ids.size || !complete) { complete = false; break }
        if (done) {
          finished.push(week)
          for (const [rosterId, points] of unique) samples.push({ rosterId, week, points })
        } else upcoming.push(week)
      }
      if (complete && campusSeason.matchups.every((row) => row.week >= 1 && row.week <= campusSeason.regularSeasonWeeks)) {
        history.Campus = samples
        campusDone = finished
        campusRemaining = upcoming
        for (const week of upcoming) football.set(week, [week])
        competition = { games: campusSeason.matchups, playoffTeams: campusSeason.playoffTeams,
          medianGame: statedMedianGame(league.settings) ?? season.medianGame === true }
      }
    }
  }
  const cantonShift = async (): Promise<DivisionShift | null> => {
    for (const week of remaining.slice(0, 3)) {
      if (kind === 'football') {
        const fixtures = await readWeekGames(prisma, { sport: 'NFL', season: league.season, week, seasonType: 'regular', now })
        if (!fixtures.length || fixtures.some((fixture) => !fixture.startTime || fixture.startTime <= now)) continue
      }
      const deltas = await projectCanton(week)
      if (deltas?.length === trade.length && deltas.every(finite)) {
        return { week, deltas: new Map(trade.map((side, index) => [side.redraftRosterId, deltas[index]!])) }
      }
    }
    return null
  }
  const [campus, canton] = await Promise.all([
    campusRemaining.length ? projectCampus({ league, kind, slots: campusSeats(config.collegeActiveLineupSlots),
      trade, rosterSize: config.collegeRosterSize, weeks: campusRemaining, football, windows, now }).catch(() => null) : null,
    cantonShift().catch(() => null),
  ])
  const records: Record<Division, DivisionShift | null> = { Campus: campus, Canton: canton }
  const result = new Map<string, NonNullable<TradeAdviceTeam['divisionForecasts']>>(trade.map((row) => [row.redraftRosterId, []]))
  for (const division of sides) {
    const campusSide = division === 'Campus'
    const done = campusSide ? campusDone : played
    const ahead = campusSide ? campusRemaining : remaining
    const shift = records[division]
    const projections = simulateC2CDivision({ leagueId: league.id + ':' + league.season + ':' + division, rosterIds: [...ids],
      history: history[division], playedWeeks: done, remainingWeeks: ahead, shift, ...(campusSide && competition ? { competition } : {}) })
    for (const row of trade) {
      const metrics = projections?.get(row.redraftRosterId)
      if (!metrics) continue
      result.get(row.redraftRosterId)!.push({ division, ...metrics, throughWeek: ahead.at(-1) ?? done.at(-1)!, tradeWeek: shift?.week ?? null,
        standingsModel: config.standingsModel })
    }
  }
  return result
}
