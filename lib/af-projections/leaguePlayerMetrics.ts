import 'server-only'
import { nflWeeklyWithFactors } from './nflWeeklyFactors'
import type { UnpricedReason } from '@/lib/trade-value/unpricedReason'

import { loadAfNflWeek, nflComponentRates } from './nflLeagueWeek'
import { teamDefenseMetrics } from './teamDefenseMetrics'
import { liveFactorAdjustments, loadFactorTable } from './factors/factorTables'
import { extractSeasonAggregate } from './core'
import { prisma } from '@/lib/prisma'
import { sharedRead } from './sharedReadCache'
import { isSupportedSport } from '@/lib/sport-scope'
import { scoreNcaafProjection } from '@/lib/projections/ncaafLeagueScoring'
import { computeLeagueProjectedPoints, extractScoringSettings } from '@/lib/projections/leagueScoring'
import { resolveSportWeek } from '@/lib/season-week/seasonWeekService'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { boardPlayerValue, boardUnit, loadLeagueValueBoard, type LeagueValueBoard } from '@/lib/sport-values/leagueValueBoard'
import { categoryLeagueReason, isFantraxCampusProjectionLeague, isPointsGradedSport } from '@/lib/decision-os/trade/sportPointsValue'
import { leagueIdColumn, leagueIdOf, loadIdentityForKeys, resolveRosterIdsToKeys } from '@/lib/waivers/seasonRatePool'
import { isDynastyLeagueType, playerDynastyValue } from '@/lib/decision-os/trade/sportDynastyValue'
import { loadNcaafClassYears, loadNcaafRedraftBase, ncaafTradeScoringRules } from '@/lib/decision-os/trade/ncaafRedraftContext'
import { loadAfTradeMarketRows } from '@/lib/trade-market/afTradeMarketReads'
import { loadLeagueTradeValues } from '@/lib/league-values/leagueTradeValues'
import { valueBookFor } from '@/lib/core-app/valueBook'
import { normalizePlayerName } from '@/lib/player-identity/playerIdentityResolution'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { getDailySportNormalizer } from '@/lib/scoring-runtime/dailySportStatNormalization'
import {
  loadProjectionSchedule, projectionTeamKey, standardLeagueSeasonGames, type TeamProjectionSchedule,
} from './leagueProjectionSchedule'

type LeaguePlayerMetricRate = {
  playerId: string
  playerName: string
  position: string
  perGame: number
}

export type LeaguePlayerMetric = LeaguePlayerMetricRate & {
  rosterPlayerId?: string
  team?: string | null
  availabilityId?: string | null
  daily?: number | null
  remainingGames?: number | null
  positionCount?: number
  rank: number
  positionRank: number
  weekGames: number | null
  weekly: number | null
  weeklyUnavailableReason?: 'no_nba_roster'
  /** The learned factors that moved `weekly` / `daily`, when any applied (`lib/af-projections/factors`). */
  /** `unadjusted` holds weekly/daily before the factors, restored for a viewer without AF Intelligence. */
  afFactors?: { multiplier: number; reasons: string[]; unadjusted?: Record<string, number | null> }
  fullSeason: number | null
  fullSeasonBasis: 'stored_schedule' | 'standard_season' | null
  restOfSeason: number | null
  completedTradeSample?: number
  tradeValue: number | null
  tradeValueUnit: 'market points' | 'fantasy points over replacement' | 'category score over replacement' | null
  dynastyTradeValue: number | null
}

export type LeaguePlayerMetrics = {
  /** `sleeperId` is the player the roster id resolved to — the key a market chart lists him by. */
  rosterTradeQuotes?: Record<string, { value: number | null; reason?: UnpricedReason; sleeperId?: string }>
  leagueId: string
  sport: string
  season: number
  week: number | null
  unit: 'fantasy points' | 'category score'
  rows: LeaguePlayerMetric[]
}

function projectedTotal(rate: number, games: number | null | undefined): number | null {
  return games == null ? null : Math.round(rate * games * 100) / 100
}

export function rankLeaguePlayerRates(rates: readonly LeaguePlayerMetricRate[]): Array<LeaguePlayerMetricRate & {
  rank: number
  positionRank: number
}> {
  const ordered = [...rates].sort((a, b) =>
    b.perGame - a.perGame || a.playerName.localeCompare(b.playerName) || a.playerId.localeCompare(b.playerId),
  )
  const positions = new Map<string, number>()
  return ordered.map((row, index) => {
    const positionRank = (positions.get(row.position) ?? 0) + 1
    positions.set(row.position, positionRank)
    return { ...row, rank: index + 1, positionRank }
  })
}

export function totalsForLeaguePlayer(rate: number, schedule?: TeamProjectionSchedule) {
  return {
    weekGames: schedule?.weekGames ?? null,
    weekly: projectedTotal(rate, schedule?.weekGames),
    fullSeason: projectedTotal(rate, schedule?.seasonGames),
    restOfSeason: projectedTotal(rate, schedule?.remainingGames),
  }
}

function field(value: unknown, key: string): Record<string, unknown> | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return null
  const entry = (value as Record<string, unknown>)[key]
  return entry != null && typeof entry === 'object' && !Array.isArray(entry) ? entry as Record<string, unknown> : null
}

async function loadCollegeBasketballRates(season: number, settings: unknown): Promise<LeaguePlayerMetricRate[]> {
  const sport = 'NCAAB'
  if (categoryLeagueReason(settings, sport)) return []
  const normalize = getDailySportNormalizer(sport)
  const score = buildLeagueStatScorer({ sport, settings })
  if (!normalize || !score) return []
  const rows = await sharedRead('college-basketball-season-rows', String(season), SEASON_ROWS_TTL_MS, () =>
    readCollegeBasketballSeasonRows(season))
  return rows.flatMap((row) => {
    const { stats } = normalize(row.rates)
    if (Object.keys(stats).length === 0) return []
    delete stats.dbl_dbl
    delete stats.trpl_dbl
    const perGame = score(stats, row.position)
    return Number.isFinite(perGame)
      ? [{ playerId: row.playerId, playerName: row.playerName, position: row.position, perGame }]
      : []
  })
}

/** Everyone who is playing this season, with his per-game line. The same for every league, so read once. */
async function readCollegeBasketballSeasonRows(season: number) {
  const sport = 'NCAAB'
  const rows = await prisma.aFProjectionSnapshot.findMany({
    where: { sport, season, week: null, eventId: null },
    select: { playerId: true, playerName: true, position: true, adjustmentFactors: true },
  })
  const seasonLines = await prisma.fantasyStatLine.findMany({
    where: { sport, season: String(season), week: 0, source: 'rolling_insights' },
    select: { playerId: true, stats: true },
  })
  const active = new Set(seasonLines.filter((row) => extractSeasonAggregate(row.stats)).map((row) => row.playerId))
  return rows.flatMap((row) => {
    // College players change schools and leave the sport between seasons.
    // Only current-season evidence qualifies for this early-season fallback.
    const factors = row.adjustmentFactors
    if (!factors || typeof factors !== 'object' || Array.isArray(factors) || (factors.sourceSeason !== season && !active.has(row.playerId))) return []
    const rates = field(row.adjustmentFactors, 'perGameRates')
    return rates ? [{ playerId: row.playerId, playerName: row.playerName, position: row.position, rates }] : []
  })
}

type FootballSeasonRow = { playerId: string; playerName: string; position: string; rates: Record<string, number> }

/**
 * A football season's AF rate rows, the same for every league of that sport and season: read and filtered once,
 * then scored per league. /core's rail asks for every league the user holds on every render, and re-reading this
 * season per league held the web process at 100% (`./sharedReadCache.ts`). Treat the rows as read-only.
 * Fifteen minutes, because the rows are written once a day (07:50 UTC) and one college season is 14 MB.
 */
export const SEASON_ROWS_TTL_MS = 15 * 60_000

function loadFootballSeasonRows(sport: string, season: number): Promise<FootballSeasonRow[]> {
  return sharedRead('football-season-rows', `${sport}:${season}`, SEASON_ROWS_TTL_MS, () => readFootballSeasonRows(sport, season))
}

async function readFootballSeasonRows(sport: string, season: number): Promise<FootballSeasonRow[]> {
  const rows = await prisma.aFProjectionSnapshot.findMany({
    where: { sport, season, week: null, eventId: null },
    select: { playerId: true, playerName: true, position: true, adjustmentFactors: true },
  })
  const previousCollege = sport === 'NCAAF' ? rows.filter((row) => {
    const f = row.adjustmentFactors
    return !f || typeof f !== 'object' || Array.isArray(f) || f.sourceSeason !== season
  }).map((row) => row.playerId) : []
  const oldKeys = new Set(previousCollege)
  const returning = new Set<string>()
  if (previousCollege.length) {
    const [played, enrolled] = await Promise.all([
      prisma.fantasyStatLine.findMany({ where: { sport, season: String(season), week: 0, playerId: { in: previousCollege },
        stats: { path: ['regular_season', 'games_played'], gt: 0 } }, select: { playerId: true } }),
      prisma.devyPlayer.findMany({ where: { sport, cfbdId: { in: previousCollege }, lastRosterYear: season, draftStatus: 'college', graduatedToNFL: false },
        select: { cfbdId: true } }),
    ])
    for (const p of played) returning.add(p.playerId)
    for (const p of enrolled) if (p.cfbdId) returning.add(p.cfbdId)
  }
  const verifiedKeys = rows.filter(row => {
    const factors = row.adjustmentFactors
    return factors && typeof factors === 'object' && !Array.isArray(factors) && typeof factors.verifiedBoxVersion === 'string'
  }).map(row => row.playerId)
  const identities = sport === 'NCAAF' && verifiedKeys.length ? await prisma.playerIdentityMap.findMany({
    where: { sport, id: { in: verifiedKeys }, cfbdId: { not: null } }, select: { id: true, cfbdId: true },
  }) : []
  const currentKeys = new Set(rows.filter(row => !oldKeys.has(row.playerId) || returning.has(row.playerId)).map(row => row.playerId))
  const replaced = new Set(identities.filter(identity => identity.cfbdId && currentKeys.has(identity.cfbdId)).map(identity => identity.id))
  return rows.flatMap((row) => {
    if (!currentKeys.has(row.playerId) || replaced.has(row.playerId)) return []
    const factors = row.adjustmentFactors
    const rates = sport === 'NFL' && factors && typeof factors === 'object' && !Array.isArray(factors)
      ? nflComponentRates(factors) : field(factors, 'perGameRates')
    if (!rates) return []
    return [{ playerId: row.playerId, playerName: row.playerName, position: row.position, rates: rates as Record<string, number> }]
  })
}

async function loadFootballRates(league: {
  sport: string
  season: number
  platform: string | null
  settings: unknown
}, only?: ReadonlyMap<string, unknown>): Promise<LeaguePlayerMetricRate[]> {
  const { sport, season } = league
  const scoring = sport === 'NCAAF' ? ncaafTradeScoringRules(league) : extractScoringSettings(league.settings)
  if (!scoring) return []
  const rows = await loadFootballSeasonRows(sport, season)
  return rows.flatMap((row) => {
    if (only && !only.has(row.playerId)) return []
    const scored = sport === 'NCAAF' ? scoreNcaafProjection(row.rates, scoring, row.position) : computeLeagueProjectedPoints(row.rates, scoring)
    if (!scored || !Number.isFinite(scored.points)) return []
    return [{ playerId: row.playerId, playerName: row.playerName, position: row.position, perGame: scored.points }]
  })
}

async function loadRecordedTeams(sport: string, season: number, playerIds: string[]): Promise<Map<string, string>> {
  if (sport === 'SOCCER' || sport === 'NCAAB') {
    const rows = await prisma.playerGameStat.findMany({
      where: { sportType: sport, season, playerId: { in: playerIds }, team: { not: null }, gameDate: { not: null } },
      orderBy: [{ gameDate: 'desc' }, { id: 'asc' }],
      distinct: ['playerId'],
      select: { playerId: true, team: true },
    })
    return new Map(rows.flatMap((row): Array<[string, string]> => row.team ? [[row.playerId, row.team]] : []))
  }
  const rows = await prisma.fantasyStatLine.findMany({
    where: { sport, season: String(season), week: 0, playerId: { in: playerIds }, team: { not: null } },
    select: { playerId: true, team: true },
  })
  const candidates = new Map<string, string | null>()
  for (const { playerId, team } of rows) {
    if (!team) continue
    const prior = candidates.get(playerId)
    candidates.set(playerId, candidates.has(playerId) && prior !== team ? null : team)
  }
  return new Map([...candidates].flatMap(([id, team]): Array<[string, string]> => team ? [[id, team]] : []))
}

/**
 * League-scored AF player board. Callers must already have authorized access
 * to the league. The sport and season are always read from that league.
 */


export async function loadLeaguePlayerMetrics(args: {
  leagueId: string
  week?: number | null
  day?: string | null
  position?: string | null
  playerName?: string | null
  searchName?: string
  playerIds?: readonly string[]
  rosterIds?: readonly string[]
  /**
   * For a caller that shows no ranking: score the `rosterIds` players only, not the whole season (NFL; ignored for
   * other sports). Their numbers are the same, but `rank`, `positionRank` and `positionCount` then count this roster.
   * The roster's team defenses come with them, which the ranked season has none of (`teamDefenseMetrics`).
   */
  rosterOnly?: boolean
  limit?: number
  now?: Date
  valueBoard?: Promise<LeagueValueBoard>
  includeTradeValues?: boolean
  includePlayerPool?: boolean
  /**
   * False for a viewer whose plan does not include AF Intelligence: the learned factors are not applied, so the
   * weekly and daily numbers — and anything a caller sums from them — are the plain ones. Default true (crons,
   * shared boards); the response gate (lib/core-app/afIntelligenceWithhold.ts) still reverts each row for those.
   */
  afIntelligence?: boolean
}): Promise<LeaguePlayerMetrics | null> {
  const league = await prisma.league.findUnique({
    where: { id: args.leagueId },
    select: { id: true, sport: true, season: true, settings: true, platform: true, platformLeagueId: true, leagueType: true },
  })
  if (!league || !isSupportedSport(league.sport) || !league.season) return null
  const { id: leagueId, sport, season } = league
  const now = args.now ?? new Date()
  /*
   * The NFL week is one shared read every league waits for, and it needs only the season and the week. Started here,
   * beside this league's own reads, instead of after the last of them (2026-12-26). A failure is still thrown below,
   * where it is awaited.
   */
  const nflWeekRead = sport === 'NFL' && args.week != null ? loadAfNflWeek({ season: String(season), week: args.week }) : null
  nflWeekRead?.catch(() => undefined)
  const projectionOnly = isFantraxCampusProjectionLeague(sport, league)
  const includePlayerPool = Boolean(args.includePlayerPool && sport === 'NBA' && projectionOnly)
  const boardForLeague = async () => {
    const supplied = await args.valueBoard
    if (!projectionOnly) return supplied ?? loadLeagueValueBoard(leagueId)
    if (supplied?.kind === 'ok' && supplied.projectionOnly) return supplied
    return loadLeagueValueBoard(leagueId, {}, { projectionOnly: true })
  }
  const rosterOnly = Boolean(args.rosterOnly && args.rosterIds && sport === 'NFL')
  const [board, footballRates, resolution] = await Promise.all([
    isPointsGradedSport(sport) ? boardForLeague() : Promise.resolve(null),
    (sport === 'NFL' && !rosterOnly) || sport === 'NCAAF'
      ? loadFootballRates({ ...league, season })
      : Promise.resolve([]),
    args.week == null ? resolveSportWeek(sport, season, { now }).catch(() => null) : Promise.resolve(null),
  ])
  const activeBoard = board?.kind === 'ok' && board.ctx.window.season === season ? board : null
  const inferredWeek = resolution?.ok && resolution.seasonType === 'regular'
    ? (resolution.state === 'played' ? resolution.nextSportWeek : resolution.sportWeek)
    : null
  const week = args.week ?? inferredWeek
  const unit = activeBoard ? boardUnit(activeBoard.ctx) : 'fantasy points'
  let rates = activeBoard
    ? activeBoard.ctx.board.flatMap((player) => Number.isFinite(player.perGame) ? [{
      playerId: player.id, playerName: player.name, position: player.position, perGame: player.perGame,
    }] : [])
    : sport === 'NCAAB' ? await loadCollegeBasketballRates(season, league.settings) : footballRates
  const projectedKeys = sport === 'NCAAF' ? new Set(rates.map(row => row.playerId)) : undefined
  const rosterKeys = new Map<string, string>()
  if (args.rosterIds) {
    const namespace = leagueIdColumn(league.platform, sport)
    const column = sport === 'NFL' && namespace === 'rollingInsightsId' ? 'sleeperId' : namespace
    const linked = column ? await resolveRosterIdsToKeys(prisma, sport, column, args.rosterIds, projectedKeys) : new Map<string, string>()
    for (const id of args.rosterIds) {
      const key = activeBoard?.ctx.rosterIndex?.get(id)?.id ?? linked.get(id)
      if (key) rosterKeys.set(key, id)
    }
  }
  if (rosterOnly) rates = await loadFootballRates({ ...league, season }, rosterKeys)
  const wantedIds = args.playerIds ? new Set(args.playerIds) : null
  const wantedName = args.playerName ? normalizePlayerName(args.playerName) : null
  // A transfer can have two projected school records. Resolve the imported name or
  // the current canonical name against the selected league's actual roster first.
  let namedRosterKeys: Set<string> | null = null
  if (wantedName && league.platform === 'fantrax' && (sport === 'NCAAB' || sport === 'NCAAF')) {
    const matches = await prisma.$queryRaw<Array<{ rosterId: string }>>`
      SELECT DISTINCT ids.id AS "rosterId" FROM rosters r
      CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(r."playerData"->'players') = 'array'
        THEN r."playerData"->'players' ELSE '[]'::jsonb END) AS ids(id)
      LEFT JOIN "PlayerIdentityMap" p ON p.sport = ${sport} AND p."fantraxId" = ids.id
      WHERE r."leagueId" = ${leagueId} AND (
        lower(trim(r."playerData"->'player_metadata'->ids.id->>'name')) = lower(trim(${args.playerName}::text))
        OR p."normalizedName" = ${wantedName} OR lower(trim(p."canonicalName")) = lower(trim(${args.playerName}::text))
      )`
    if (matches.length) {
      const linked = await resolveRosterIdsToKeys(prisma, sport, 'fantraxId', matches.map(row => row.rosterId), projectedKeys)
      namedRosterKeys = new Set(linked.values())
    }
  }
  const searchName = args.searchName ? normalizePlayerName(args.searchName) : null
  const wantedPosition = args.position?.trim().toUpperCase()
  const positionCounts = new Map<string, number>()
  for (const row of rates) positionCounts.set(row.position, (positionCounts.get(row.position) ?? 0) + 1)
  const maxRows = args.rosterIds?.length ?? args.playerIds?.length ?? (includePlayerPool ? 1000 : 200)
  const selected = rankLeaguePlayerRates(rates).filter((row) =>
    (!args.rosterIds || rosterKeys.has(row.playerId)) && (!wantedIds || wantedIds.has(row.playerId)) &&
    (namedRosterKeys ? namedRosterKeys.has(row.playerId) : wantedName == null || normalizePlayerName(row.playerName) === wantedName) &&
    (!searchName || normalizePlayerName(row.playerName).includes(searchName)) &&
    (!wantedPosition || wantedPosition === 'ALL' || row.position === wantedPosition),
  ).slice(0, Math.max(1, Math.min(maxRows, args.limit ?? (includePlayerPool ? maxRows : 100))))
  const independentQuotes = sport === 'NFL' && args.includeTradeValues !== false && Boolean(args.rosterIds?.length)
  if (!selected.length && !independentQuotes) return { leagueId, sport, season, week, unit, rows: [] }

  const playerIds = selected.map((row) => row.playerId)
  const [identity, schedule, recordedTeams] = await Promise.all([
    loadIdentityForKeys(prisma, sport, independentQuotes ? [...new Set([...playerIds, ...rosterKeys.keys()])] : playerIds),
    loadProjectionSchedule({ sport, season, week, now, day: args.day }).catch(() => new Map<string, TeamProjectionSchedule>()),
    loadRecordedTeams(sport, season, playerIds).catch(() => new Map<string, string>()),
  ])
  const nflRoster = new Map<string, string>()
  if (independentQuotes) {
    for (const [key, rosterId] of rosterKeys) {
      const id = leagueIdOf(identity.get(key), 'sleeperId')
      if (id) nflRoster.set(rosterId, id)
    }
    const space = leagueIdColumn(league.platform, sport)
    if (space === 'sleeperId' || space === 'rollingInsightsId') {
      for (const id of args.rosterIds ?? []) if (/^\d+$/.test(id) && !nflRoster.has(id)) nflRoster.set(id, id)
    }
  }
  const [nflValues, collegeBase, specialists] = await Promise.all([
    args.includeTradeValues !== false && sport === 'NFL'
      ? loadAfTradeMarketRows(
        prisma,
        [...nflRoster.values(), ...selected.flatMap((row) => leagueIdOf(identity.get(row.playerId), 'sleeperId') ?? [])],
        valueBookFor(league.settings, league.leagueType),
        now, true,
      )
      : Promise.resolve(null),
    args.includeTradeValues !== false && sport === 'NCAAF' && (league.leagueType?.toLowerCase() === 'redraft' || isDynastyLeagueType(league.leagueType))
      ? loadNcaafRedraftBase(league).catch(() => null)
      : Promise.resolve(null),
    args.includeTradeValues !== false && sport === 'NFL' && league.platform === 'sleeper' && league.platformLeagueId
      ? loadLeagueTradeValues({ prisma, platformLeagueId: league.platformLeagueId, isDynasty: valueBookFor(league.settings, league.leagueType).format === 'DYNASTY' }).catch(() => null)
      : Promise.resolve(null),
  ])
  const college = collegeBase?.ok && collegeBase.base.window.season === season ? collegeBase.base : null
  const replacements = college
    ? await college.replacementFor([...new Set(selected.map((row) => row.position))])
    : null
  const nflWeek = sport === 'NFL' && week != null ? await (nflWeekRead ?? loadAfNflWeek({ season: String(season), week })) : null
  const nflScoring = sport === 'NFL' ? extractScoringSettings(league.settings) : null
  const idColumn = leagueIdColumn(league.platform, sport)
  const classYears = college && isDynastyLeagueType(league.leagueType)
    ? await loadNcaafClassYears(league.platform, college.rostered.map((p) => p.rosterPlayerId), season) : null
  const nbaPeriodDay = sport === 'NBA' ? args.day ?? (week == null ? easternCalendarDay(now)
    : resolveDailySportWeekWindow(sport, season, week)?.start.toISOString().slice(0, 10)) : null
  const rows = selected.map((row) => {
    const linked = identity.get(row.playerId)
    const knownTeam = projectionTeamKey(sport, linked?.team ?? null)
    const statTeam = projectionTeamKey(sport, recordedTeams.get(row.playerId) ?? null)
    const nbaEvidence = sport === 'NBA' ? activeBoard?.byId.get(row.playerId) : undefined
    const inactiveSince = nbaPeriodDay ? nbaEvidence?.verifiedNbaInactiveSince : undefined
    const noNbaRoster = Boolean(nbaPeriodDay && inactiveSince && nbaPeriodDay >= inactiveSince)
    const scheduledTeam = statTeam && schedule.has(statTeam) ? statTeam : knownTeam && schedule.has(knownTeam) ? knownTeam : statTeam ?? knownTeam
    const team = noNbaRoster ? null : nbaEvidence?.verifiedNbaTeam ?? scheduledTeam
    const value = args.includeTradeValues !== false && activeBoard
      ? boardPlayerValue(activeBoard, { playerId: row.playerId, ...(activeBoard.ctx.requireProviderId ? { rosterPlayerId: activeBoard.byId.get(row.playerId)?.rosterAlias } : {}) })
      : null
    const nflId = nflValues ? leagueIdOf(linked, 'sleeperId') : null
    const nflValue = nflId ? nflValues?.get(nflId)?.marketValue ?? specialists?.bySleeperId?.get(nflId)?.value : null
    const collegeId = college && idColumn ? leagueIdOf(linked, idColumn) : null
    const collegeLine = collegeId ? college?.perGameByRosterId.get(collegeId) : null
    const collegeReplacement = replacements?.get(collegeLine?.position ?? row.position)
    const collegeValue = college && college.window.weeks > 0 && collegeLine && collegeReplacement
      ? Math.max(0, collegeLine.perGame - collegeReplacement.perGame) * college.window.weeks * (1 + (collegeLine.tradeMarket?.percent ?? 0) / 100)
      : null
    const classYear = collegeId ? classYears?.get(collegeId) : null
    const collegeDynasty = college && collegeLine && collegeReplacement && classYear != null
      ? playerDynastyValue({ sport: 'NCAAF', player: { ...collegeLine, position: collegeLine.position ?? row.position },
        collegeSeasons: 5 - classYear, replacementPerGame: collegeReplacement.perGame, gamesRemaining: college.window.weeks })
      : null
    const tradeValue = value?.available ? value.data.value : nflValue ?? collegeValue
    const tradeValueUnit: LeaguePlayerMetric['tradeValueUnit'] = tradeValue == null
      ? null
      : nflValue != null ? 'market points' : unit === 'category score' ? 'category score over replacement' : 'fantasy points over replacement'
    const totals = totalsForLeaguePlayer(row.perGame, team ? schedule.get(team) : undefined)
    let nflFactors: LeaguePlayerMetric['afFactors'] | undefined
    if (sport === 'NFL') {
      const line = nflWeek?.get(leagueIdOf(linked, 'sleeperId') ?? '')
      totals.weekGames = line?.weekGames ?? null
      totals.weekly = computeLeagueProjectedPoints(line?.componentStats, nflScoring)?.points ?? null
      /*
       * The NFL week already carries AF's learned factors (`applyNflFactors`, upstream of the scored components). League
       * scoring is linear in those components, so the number before the factors is weekly ÷ multiplier — kept as
       * `unadjusted` so a viewer without AF Intelligence gets it back (here, or at the response gate), and the reasons
       * travel with the number to every screen that shows it.
       */
      const priced = nflWeeklyWithFactors(totals.weekly, line?.afFactors, args.afIntelligence !== false)
      totals.weekly = priced.weekly
      nflFactors = priced.afFactors
    }
    const standardGames = team ? standardLeagueSeasonGames(sport) : null
    const fullSeason = totals.fullSeason ?? projectedTotal(row.perGame, standardGames)
    const fullSeasonBasis: LeaguePlayerMetric['fullSeasonBasis'] = totals.fullSeason != null
      ? 'stored_schedule'
      : fullSeason != null ? 'standard_season' : null
    return {
      ...row,
      ...totals,
      ...(nflFactors ? { afFactors: nflFactors } : {}),
      ...(noNbaRoster ? { weeklyUnavailableReason: 'no_nba_roster' as const } : {}),
      positionCount: positionCounts.get(row.position),
      remainingGames: team ? schedule.get(team)?.remainingGames ?? null : null,
      ...(args.day ? { daily: projectedTotal(row.perGame, team ? schedule.get(team)?.dayGames ?? null : null) } : {}),
      ...(includePlayerPool ? {
        rosterPlayerId: leagueIdOf(linked, 'fantraxId') ?? undefined,
        availabilityId: leagueIdOf(linked, 'sleeperNbaId'),
        team: team ?? null,
      } : args.rosterIds ? { rosterPlayerId: rosterKeys.get(row.playerId), team: nbaEvidence?.verifiedNbaTeam ?? recordedTeams.get(row.playerId) ?? linked?.team ?? null,
        availabilityId: sport === 'NBA' || sport === 'NFL' ? leagueIdOf(linked, sport === 'NBA' ? 'sleeperNbaId' : 'sleeperId') : null } : args.searchName ? {
        rosterPlayerId: idColumn ? leagueIdOf(linked, sport === 'NFL' && idColumn === 'rollingInsightsId' ? 'sleeperId' : idColumn) ?? undefined : undefined,
      } : {}),
      fullSeason,
      fullSeasonBasis,
      tradeValue,
      tradeValueUnit,
      completedTradeSample: value?.available ? value.data.completedTradeSample : nflId ? nflValues?.get(nflId)?.sampleSize : collegeLine?.tradeMarket?.trades,
      dynastyTradeValue: value?.available ? value.data.dynastyValue : collegeDynasty,
    }
  })
  /*
   * The learned projection factors (`lib/af-projections/factors`) on the week / day ahead for the daily sports — the
   * same adjustment the My Team daily outlook applies, so Chimmy and every screen reading these metrics quote one
   * number. Game lines in these sports are keyed on the identity id, which is `row.playerId`. Season-long totals are
   * left alone: a streak or a back-to-back is about the next games, not the season. NFL lines are adjusted in
   * `loadAfNflWeek`, upstream of `weekly`.
   */
  if (sport !== 'NFL' && unit === 'fantasy points' && args.afIntelligence !== false) {
    const table = await loadFactorTable(prisma, sport, now).catch(() => null)
    const adjustments = table
      ? await liveFactorAdjustments(prisma, {
          sport, table, now,
          players: rows.filter((r) => r.weekly != null || r.daily != null).map((r) => ({ key: r.playerId, gameLogId: r.playerId, next: { atMs: now.getTime(), drop: ['rest', 'opponent'] as const } })),
        }).catch(() => new Map())
      : new Map()
    for (const r of rows as Array<(typeof rows)[number] & { afFactors?: { multiplier: number; reasons: string[]; unadjusted?: Record<string, number | null> } }>) {
      const adj = adjustments.get(r.playerId)
      if (!adj) continue
      const unadjusted = { weekly: r.weekly ?? null, daily: r.daily ?? null }
      if (r.weekly != null) r.weekly = Math.round(r.weekly * adj.multiplier * 100) / 100
      if (r.daily != null) r.daily = Math.round(r.daily * adj.multiplier * 100) / 100
      r.afFactors = { multiplier: adj.multiplier, reasons: adj.reasons, unadjusted }
    }
  }
  const defenses = rosterOnly && week != null
    ? await teamDefenseMetrics({ platform: league.platform, settings: league.settings, season, rosterIds: args.rosterIds!, schedule, ranked: rows.length })
    : []
  const rosterTradeQuotes = independentQuotes ? Object.fromEntries([...nflRoster].map(([rosterId, id]) =>
    [rosterId, { value: nflValues?.get(id)?.marketValue ?? specialists?.bySleeperId?.get(id)?.value ?? null,
      reason: specialists?.unpricedReasonBySleeperId?.get(id), sleeperId: id }])) : undefined
  return { leagueId, sport, season, week, unit, rows: defenses.length ? [...rows, ...defenses] : rows, ...(rosterTradeQuotes ? { rosterTradeQuotes } : {}) }
}
