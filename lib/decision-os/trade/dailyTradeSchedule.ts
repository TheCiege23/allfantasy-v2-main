import 'server-only'

import { prisma } from '@/lib/prisma'
import { readScoringScheduleWindow, type ScheduleGame } from '@/lib/sports-data/riScheduleCache'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { loadLiveTradeStarts, startsForFixture, type TradeStart } from './liveTradeStarts'
import { proTeamCode, type ProFantraxSport } from '@/lib/player-identity/proFantraxIdentityPlan'
import { soccerLeagueHintFromLeagueSettings } from '@/lib/player-data/leagueSoccerLeagueHint'
import { normalizeSoccerLeague, type RollingInsightsSoccerLeagueCode } from '@/lib/providers/rollingInsightsSoccerLeague'
import { capSlotKey, positionTokens } from '@/lib/redraft/gamesLimitsScoring'
import { readGamesLimits, type LimitLedgerEntry } from '@/lib/redraft/gamesLimits'
import { nativeCategoryScoringContext } from '@/lib/category-scoring/nativeCategoryScoringContext'
import { computeCategoryValue } from '@/lib/category-scoring/CategoryMatchupResolver'
import { readImportedCategoryRules } from './importedCategoryRules'
import { fillLineup, type ImpactPlayer, type SlotEligibility } from './rosterImpact'
import type { TradeAdviceLineup } from './tradeAdvice'

type Sport = ProFantraxSport | 'NCAAB'
export type ScheduledTradePlayer = ImpactPlayer & {
  statsPerTeamGame?: Record<string, number>
  appearanceShare?: number
  name?: string | null
}
type Group = { before: ScheduledTradePlayer[]; after: ScheduledTradePlayer[]; redraftRosterId?: string | null }

type PointsQualification = { stat: 'goalieAppearances' | 'outs'; count: number }

const round = (value: number) => Math.round(value * 100) / 100
export const tradeEasternDay = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)

const teamCode = (sport: Sport, name: string | null | undefined) => sport === 'NCAAB' ? normalizeMatchName(name)
  : proTeamCode(sport, name) ?? (sport === 'SOCCER' ? normalizeMatchName(name) : undefined)

function isEligibleFixture(game: ScheduleGame, sport: Sport, soccerLeague?: RollingInsightsSoccerLeagueCode | null, postseason = false) {
  const phases = postseason ? ['regular', 'reg', 'postseason', 'post'] : ['regular', 'reg']
  if (!phases.includes(String(game.seasonType)) || game.replacedBy || /postpon|cancel|replac|suspend/i.test(game.status ?? '')) return false
  if (sport !== 'SOCCER') return true
  const competition = normalizeSoccerLeague(game.competition)
  return competition != null && (!soccerLeague || competition === soccerLeague)
}
const lateFixture = (fixture: ScheduleGame, asOf: Date | undefined) => !asOf || fixture.day > tradeEasternDay(asOf) ||
  (fixture.day === tradeEasternDay(asOf) && fixture.startTime != null && Date.parse(fixture.startTime) > asOf.getTime())

export function simulateDailyTradeWindow(args: {
  sport: Sport; games: ScheduleGame[]; start: string; teamsByPlayer: ReadonlyMap<string, string>;
  players: ScheduledTradePlayer[]; slots: string[]; eligibility: SlotEligibility;
  starts?: TradeStart[]; asOf?: Date; knownPlayers?: ScheduledTradePlayer[]; soccerLeague?: RollingInsightsSoccerLeagueCode | null; lockLineupForWindow?: boolean; includePostseason?: boolean;
  pointsQualification?: PointsQualification; pitchingOutsCap?: number;
}) {
  const { sport, games, start, teamsByPlayer, players, slots, eligibility } = args
  if (!players.length || !slots.length || slots.some((slot) => !eligibility[slot]?.length) ||
    players.some((p) => p.projectedPoints == null || !Number.isFinite(p.projectedPoints) || !teamsByPlayer.has(p.playerId))) return null
  const namedPlayers = new Map<string, Set<string>>()
  for (const player of args.knownPlayers ?? players) {
    const club = teamsByPlayer.get(player.playerId)
    const name = normalizeMatchName(player.name)
    if (!club || !name) continue
    const key = `${club}:${name}`
    const matches = namedPlayers.get(key) ?? new Set<string>()
    matches.add(player.playerId)
    namedPlayers.set(key, matches)
  }
  const byDay = new Map<string, Map<string, { count: number; assignments: TradeStart[] }>>()
  const observedTeams = new Set<string>()
  const counted = new Set<string>()
  const competitionsByClub = new Map<string, Set<string>>()
  for (const game of games) {
    if (!game.day || game.day < start || !game.gameId || counted.has(game.gameId) ||
      !lateFixture(game, args.asOf) || !isEligibleFixture(game, sport, args.soccerLeague, args.includePostseason)) continue
    const home = teamCode(sport, game.homeTeam)
    const away = teamCode(sport, game.awayTeam)
    if (!home || !away || home === away) continue
    counted.add(game.gameId)
    const counts = byDay.get(game.day) ?? new Map<string, { count: number; assignments: TradeStart[] }>()
    const starts = args.starts?.length && (sport === 'NHL' || sport === 'MLB')
      ? startsForFixture(sport, game, games, args.starts).filter((row) => namedPlayers.get(`${row.team}:${normalizeMatchName(row.name)}`)?.size === 1)
      : []
    for (const team of [home, away]) {
      observedTeams.add(team)
      if (sport === 'SOCCER') {
        const competitions = competitionsByClub.get(team) ?? new Set<string>()
        competitions.add(normalizeSoccerLeague(game.competition)!)
        competitionsByClub.set(team, competitions)
      }
      const entry = counts.get(team) ?? { count: 0, assignments: [] }
      entry.count++
      entry.assignments.push(...starts.filter((row) => row.team === team))
      counts.set(team, entry)
    }
    byDay.set(game.day, counts)
  }
  if (players.some((player) => {
    const club = teamsByPlayer.get(player.playerId)!
    return !observedTeams.has(club) || (competitionsByClub.get(club)?.size ?? 0) > 1
  })) return null

  const totals: Record<string, number> = {}
  let points = 0
  let qualifyingPositionPoints = 0
  let goalieAppearances = 0
  let pitcherStarts = 0
  let starterGames = 0
  let lightNightGames = 0
  let possibleGoalieGames = 0
  const ledger: LimitLedgerEntry[] = []
  const daily = [...byDay].map(([day, counts]) => ({ day, counts, playing: players.flatMap((player) => {
      const club = counts.get(teamsByPlayer.get(player.playerId)!)
      if (!club) return []
      const isStarterRole = sport === 'NHL' && player.position === 'G' || sport === 'MLB' && player.position === 'SP'
      const share = isStarterRole ? player.appearanceShare : undefined
      const name = normalizeMatchName(player.name)
      const assignments = name && share != null && share > 0 ? club.assignments : []
      const namedGames = assignments.filter((row) => normalizeMatchName(row.name) === name).length
      const expected = share != null ? (club.count - assignments.length) * share + namedGames : club.count
      const multiplier = share != null && assignments.length && share > 0 ? expected / share : club.count
      return multiplier > 0 ? [{ ...player, projectedPoints: player.projectedPoints! * multiplier, games: club.count,
        multiplier, expected }] : []
    }) }))
  const periodPoints = new Map<string, number>()
  if (args.lockLineupForWindow) {
    for (const { playing } of daily) for (const player of playing) {
      periodPoints.set(player.playerId, (periodPoints.get(player.playerId) ?? 0) + player.projectedPoints)
    }
  }
  const fixed = args.lockLineupForWindow ? fillLineup(players.map((player) => ({ ...player,
    projectedPoints: periodPoints.get(player.playerId) ?? 0 })), slots, eligibility).assignments : null
  for (const { day, counts, playing } of daily.sort((a, b) => a.day.localeCompare(b.day))) {
    const canScorePitching = args.pitchingOutsCap == null || (totals.outs ?? 0) < args.pitchingOutsCap
    const assignments = fixed ?? fillLineup(playing, slots, eligibility).assignments
    const starterSlots = new Map(assignments.map(({ playerId, slot }) => [playerId, slot]))
    const goalieClubs = new Set<string>()
    for (const player of playing) {
      const slot = starterSlots.get(player.playerId)
      if (!slot) continue
      const assignedSlot = capSlotKey(slot, player.position)
      const pitcher = sport === 'MLB' && ['SP', 'RP', 'P'].includes(assignedSlot)
      if (pitcher && !canScorePitching) continue
      if (pitcher && args.pitchingOutsCap != null && !Number.isFinite(player.statsPerTeamGame?.outs)) return null
      points += player.projectedPoints
      starterGames += player.games
      if (sport === 'NHL' && counts.size <= 16) lightNightGames += player.games
      if (sport === 'NHL' && player.position === 'G') {
        goalieAppearances += player.appearanceShare == null ? 0 : player.expected
        goalieClubs.add(teamsByPlayer.get(player.playerId)!)
      }
      if (sport === 'MLB' && player.position === 'SP') pitcherStarts += player.appearanceShare == null ? 0 : player.expected
      const qualifyingPosition = args.pointsQualification?.stat === 'goalieAppearances' ? assignedSlot === 'G'
        : args.pointsQualification?.stat === 'outs' && pitcher
      if (qualifyingPosition) {
        const input = args.pointsQualification?.stat === 'goalieAppearances' ? player.appearanceShare : player.statsPerTeamGame?.outs
        if (input == null || !Number.isFinite(input)) return null
        qualifyingPositionPoints += player.projectedPoints
      }
      const stats: Record<string, number> = {}
      for (const [key, rate] of Object.entries(player.statsPerTeamGame ?? {})) {
        const amount = rate * player.multiplier
        stats[key] = amount
        totals[key] = (totals[key] ?? 0) + amount
      }
      ledger.push({ day, playerId: player.playerId, slot: assignedSlot, positions: positionTokens(player.position),
        gamesPlayed: player.expected, stats })
    }
    for (const club of goalieClubs) possibleGoalieGames += counts.get(club)?.count ?? 0
  }
  const projectedGoalieAppearances = Math.min(goalieAppearances, possibleGoalieGames)
  const { pointsQualification } = args
  const qualificationTotal = pointsQualification?.stat === 'outs' ? totals.outs ?? 0 : projectedGoalieAppearances
  const meetsPointsMinimum = pointsQualification ? qualificationTotal >= pointsQualification.count : null
  if (meetsPointsMinimum === false) points -= qualifyingPositionPoints
  return { points: round(points), pitcherStarts: round(pitcherStarts), goalieAppearances: round(projectedGoalieAppearances), possibleGoalieGames,
    starterGames, lightNightGames, totals, ledger, meetsPointsMinimum }
}

type TradeWindow = { start: Date; end: Date; kickoff?: { start: number; end: number } }

type DailyTradeWindow = {
  league: { id: string; sport: string; season: number; settings: unknown; leagueSize: number | null; platform: string; platformLeagueId: string }; sides: Group[]; slots: string[]; eligibility: SlotEligibility;
  categories: boolean; now?: Date; window?: TradeWindow; includeReports?: boolean; requireUnstarted?: boolean;
  periods?: (TradeWindow & { week: number })[];
  deferOfferInStartedPeriod?: boolean;
  lockLineupForWindow?: boolean; includePostseason?: boolean;
  pointsQualification?: PointsQualification; usageLimitsExcluded?: boolean; pitchingOutsCap?: number;
}

export async function readDailyTradeProjections(args: DailyTradeWindow) {
  const { league, sides, slots, eligibility } = args
  const sport = league.sport
  if (!['NHL', 'MLB', 'NBA', 'SOCCER', 'NCAAB'].includes(sport) || !sides.length) return null
  const dailySport = sport as Sport
  const now = args.now ?? new Date()
  const today = tradeEasternDay(now)
  const start = args.window?.start ?? new Date(today + 'T00:00:00Z')
  const end = args.window?.end ?? new Date(start.getTime() + 7 * 86_400_000)
  const firstDay = start.toISOString().slice(0, 10)
  const lastDay = new Date(end.getTime() - 86_400_000).toISOString().slice(0, 10)
  const reportThrough = new Date(Math.min(Date.parse(lastDay), Date.parse(today) + 7 * 86_400_000)).toISOString().slice(0, 10)
  const ids = [...new Set(sides.flatMap((side) => [...side.before, ...side.after].map((player) => player.playerId)))]
  if (!ids.length) return null
  const [calendar, identities, reported] = await Promise.all([
    readScoringScheduleWindow(prisma, { sport, season: league.season, window: { start, end } }).catch(() => null),
    Promise.resolve().then(() => prisma.playerIdentityMap.findMany({ where: { sport, id: { in: ids } },
      select: { id: true, currentTeam: true } })).catch(() => []),
    args.includeReports !== false && firstDay <= reportThrough && (sport === 'NHL' || sport === 'MLB')
      ? loadLiveTradeStarts(sport, firstDay, reportThrough, today).catch(() => []) : [],
  ])
  if (!calendar?.games.length) return null
  const soccerLeague = sport === 'SOCCER' ? soccerLeagueHintFromLeagueSettings(league.settings) : null
  const validGames = (window: TradeWindow) => {
    const from = window.start.toISOString().slice(0, 10)
    const to = window.end.toISOString().slice(0, 10)
    const games = calendar.games.filter((game) => game.day >= from && game.day < to)
    if (!window.kickoff) return games
    const { start, end } = window.kickoff
    if (games.some((game) => isEligibleFixture(game, dailySport, soccerLeague, args.includePostseason) &&
      !Number.isFinite(Date.parse(game.startTime ?? '')))) return null
    return games.filter((game) => {
      const time = Date.parse(game.startTime ?? '')
      return time >= start && time < end
    })
  }
  const gamesForWindow = validGames({ start, end, kickoff: args.window?.kickoff })
  if (!gamesForWindow || (args.requireUnstarted && gamesForWindow.some((game) =>
    !lateFixture(game, now) && isEligibleFixture(game, dailySport, soccerLeague, args.includePostseason)))) return null
  const teamsByPlayer = new Map<string, string>()
  for (const { id, currentTeam } of identities) {
    const code = teamCode(dailySport, currentTeam)
    if (code) teamsByPlayer.set(id, code)
  }
  const knownPlayers = sides.flatMap((side) => [...side.before, ...side.after])
  const evaluate = (games: ScheduleGame[], since: string, deferOffer = false) => {
    const score = (players: ScheduledTradePlayer[]) => simulateDailyTradeWindow({ sport: dailySport, games,
      start: since, teamsByPlayer, players, slots, eligibility, starts: reported, asOf: deferOffer ? undefined : now, knownPlayers, soccerLeague,
      lockLineupForWindow: args.lockLineupForWindow, includePostseason: args.includePostseason,
      pointsQualification: args.pointsQualification, pitchingOutsCap: args.pitchingOutsCap })
    return sides.map((side) => {
      const before = score(side.before)
      return { id: side.redraftRosterId, before, after: deferOffer || side.before === side.after ? before : score(side.after) }
    })
  }
  const periods = args.periods?.map((period) => {
    const { week, start } = period
    const from = start.toISOString().slice(0, 10)
    const games = validGames(period) ?? []
    const deferOffer = Boolean(args.deferOfferInStartedPeriod && games.some((game) =>
      !lateFixture(game, now) && isEligibleFixture(game, dailySport, soccerLeague, args.includePostseason)))
    return { week, deferOffer, scored: evaluate(games, from, deferOffer) }
  })
  return { scored: periods?.[0]?.scored ?? evaluate(gamesForWindow, firstDay), periods, firstDay, lastDay, teamsByPlayer, reported }
}

export async function loadDailyTradeSchedule(args: DailyTradeWindow): Promise<Array<TradeAdviceLineup['schedule']>> {
  const { league, sides, categories } = args
  const { sport } = league
  const result = await readDailyTradeProjections(args)
  if (!result) return []
  const { scored, firstDay, lastDay, teamsByPlayer, reported } = result
  const limits = readGamesLimits(league.settings, sport)
  const categoryRules = categories ? nativeCategoryScoringContext(league.settings, sport) : null
  const leagueCategories = categoryRules?.categories ?? (categories ? readImportedCategoryRules(league).value?.categories ?? [] : [])
  // Weekly limits are context here because part of the league period may already be played.
  const qualification = args.pointsQualification
  let threshold: string | null = null
  if (qualification) {
    const description = qualification.stat === 'outs' ? `${qualification.count / 3} innings pitched` : `${qualification.count} goalie appearances`
    threshold = `League minimum per scoring period · ${description}.`
  } else if (args.pitchingOutsCap != null) {
    threshold = `Scoring-period pitching cap · ${args.pitchingOutsCap} outs. Stats count through the day the cap is reached.`
  } else if (args.usageLimitsExcluded) {
    threshold = 'Category lineup totals are shown before the league’s usage limits.'
  } else if (sport === 'NHL' && limits?.goalieMinStarts != null) {
    threshold = `League goalie minimum · ${limits.goalieMinStarts} per week.`
  } else if (sport === 'MLB' && (limits?.inningsMin != null || limits?.inningsMax != null)) {
    threshold = [limits.inningsMin == null ? '' : `${limits.inningsMin} innings minimum`,
      limits.inningsMax == null ? '' : `${limits.inningsMax} innings maximum`].filter(Boolean).join(' · ')
  } else if (limits) {
    threshold = 'Games-played limits apply under league rules.'
  }
  return scored.map(({ before: a, after: b }, index) => {
    if (!a || !b) return undefined
    const metrics = [{ label: 'Playable starter games', before: a.starterGames, after: b.starterGames }]
    if (!categories) metrics.push({ label: 'Projected fantasy points', before: a.points, after: b.points })

    if (sport === 'NHL') metrics.push(
      { label: 'Starter games on lighter schedule days', before: a.lightNightGames, after: b.lightNightGames },
      { label: 'Expected goalie appearances', before: a.goalieAppearances, after: b.goalieAppearances },
      { label: 'Possible goalie games', before: a.possibleGoalieGames, after: b.possibleGoalieGames },
    )
    if (sport === 'MLB') {
      const pa = (totals: Record<string, number>) => totals.pa ?? ((totals.ab ?? 0) + (totals.bb ?? 0) + (totals.hbp ?? 0) + (totals.sf ?? 0) + (totals.sh ?? 0))
      metrics.push({ label: 'Projected plate appearances', before: round(pa(a.totals)), after: round(pa(b.totals)) },
        { label: 'Expected starting-pitcher appearances', before: a.pitcherStarts, after: b.pitcherStarts },
        { label: 'Projected innings pitched', before: round((a.totals.outs ?? 0) / 3), after: round((b.totals.outs ?? 0) / 3) })
    }
    for (const definition of leagueCategories) {
      const computation = definition.computation
      if (computation.kind === 'ratio' && (!(a.totals[computation.denominatorStatKey] > 0) || !(b.totals[computation.denominatorStatKey] > 0))) continue
      if (computation.kind === 'sum' && !(computation.statKey in a.totals) && !(computation.statKey in b.totals)) continue
      const before = computeCategoryValue(a.totals, definition)
      const after = computeCategoryValue(b.totals, definition)
      if (before != null && after != null) metrics.push({ label: definition.label, before: round(before), after: round(after) })
    }
    const group = sides[index]!
    const namesByTeam = new Set([...group.before, ...group.after].flatMap((player) => {
      const team = teamsByPlayer.get(player.playerId)
      const name = normalizeMatchName(player.name)
      return team && name ? [team + ':' + name] : []
    }))
    const reportedStarts = reported.filter((row) => namesByTeam.has(row.team + ':' + normalizeMatchName(row.name)))
      .map(({ name, day, team, status, source }) => ({ name, day, team, status, source }))
    const minimumResult = qualification && a.meetsPointsMinimum !== b.meetsPointsMinimum
      ? b.meetsPointsMinimum ? ' The lineup projects to reach the league minimum after the trade.'
        : ' The lineup projects to fall short of the league minimum after the trade.'
      : qualification ? ' Points apply the league minimum to projected usage.' : ''
    return { start: firstDay, end: lastDay, threshold, metrics, reportedStarts,
      ...(!categories && (qualification || args.pitchingOutsCap != null) ? { pointsRulesApplied: true } : {}),
      basis: `Saved schedule and league-scored player rates. Reported starts are used where matched. Projected and probable assignments can change.${minimumResult}` }
  })
}
