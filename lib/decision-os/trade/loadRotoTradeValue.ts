import 'server-only'

import { prisma } from '@/lib/prisma'
import { accumulateTeamTotals, type TeamStatTotals } from '@/lib/category-scoring'
import { settingsForScoringWeek } from '@/lib/category-scoring/leagueScoringType'
import { nativeCategoryScoringContext } from '@/lib/category-scoring/nativeCategoryScoringContext'
import { applyGamesLimits, readGamesLimits, slotSeats, type GamesLimitsSummary, type LimitLedgerEntry } from '@/lib/redraft/gamesLimits'
import { isMatchupComplete } from '@/lib/redraft/medianGame'
import { resolveDailySportWeekWindow } from '@/lib/season-week/dailySportSeasonStarts'
import { readDailyTradeProjections } from './dailyTradeSchedule'
import { valueRotoTrade } from './rotisserieTradeValue'

type ProjectionArgs = Parameters<typeof readDailyTradeProjections>[0]
type SettledStats = { statTotals?: TeamStatTotals; gamesLimits?: GamesLimitsSummary }
type RotoSnapshot = { categoryRecordMode?: string; redraftScoring?: { home?: SettledStats; away?: SettledStats } }

export async function loadRotoTradeValue(args: Pick<ProjectionArgs, 'league' | 'sides' | 'slots' | 'eligibility' | 'lockLineupForWindow'>) {
  const { league, sides } = args
  const unavailable = (gap: string) => ({ impact: null, gap })
  const rules = nativeCategoryScoringContext(league.settings, league.sport)
  if (rules?.mode !== 'roto') return unavailable('The league’s saved rotisserie scoring categories are unavailable.')
  const ids = new Set(sides.flatMap((side) => side.redraftRosterId ? [side.redraftRosterId] : []))
  if (ids.size < 2 || ids.size !== sides.length || ids.size !== league.leagueSize) {
    return unavailable('Rotisserie trade value needs a saved roster for every team in the standings.')
  }
  const runtime = await prisma.redraftSeason.findUnique({ where: { leagueId_season: { leagueId: league.id, season: league.season } },
    select: { id: true, currentWeek: true, totalWeeks: true, status: true } })
  if (!runtime || runtime.currentWeek < 1 || runtime.currentWeek > runtime.totalWeeks || runtime.totalWeeks > 60 ||
    ['complete', 'completed', 'setup', 'drafting'].includes(runtime.status)) {
    return unavailable('The league’s active rotisserie season and scoring periods could not be verified.')
  }
  const limits = readGamesLimits(league.settings, league.sport)
  const seats = slotSeats(league.sport, league.settings)
  const capSlots = Object.entries(limits?.gamesPlayedCaps ?? {})
  const prior = new Map<string, LimitLedgerEntry[]>()
  const history = new Map([...ids].map((id) => [id, new Map<number, SettledStats>()]))
  const rows = await prisma.redraftMatchup.findMany({ where: { seasonId: runtime.id, type: 'regular', week: { lte: runtime.totalWeeks } },
    select: { week: true, homeRosterId: true, awayRosterId: true, status: true, lineupSnapshots: true } })
  const future = new Map<number, Set<string>>()
  for (const row of rows) {
    const isFinal = isMatchupComplete(row)
    if (row.week >= runtime.currentWeek) {
      if (isFinal) return unavailable('The current rotisserie period and settled results are out of sync.')
      const teams = future.get(row.week) ?? new Set<string>()
      for (const id of [row.homeRosterId, row.awayRosterId]) if (id) teams.add(id)
      future.set(row.week, teams)
      continue
    }
    const snapshot = row.lineupSnapshots as RotoSnapshot | null
    const historical = nativeCategoryScoringContext(settingsForScoringWeek(league.settings, league.season, row.week), league.sport)
    if (!isFinal || snapshot?.categoryRecordMode !== 'roto' || historical?.mode !== 'roto' ||
      JSON.stringify(historical.categories) !== JSON.stringify(rules.categories)) {
      return unavailable('Every elapsed period needs settled roto results under the league’s current categories.')
    }
    for (const [id, side] of [[row.homeRosterId, 'home'], [row.awayRosterId, 'away']] as const) {
      if (!id) continue
      const stats = snapshot.redraftScoring?.[side]
      const periods = history.get(id)
      if (!periods || periods.has(row.week) || !stats?.statTotals || Object.values(stats.statTotals).some((value) => !Number.isFinite(value))) {
        return unavailable('The season’s settled team category totals are missing or duplicated.')
      }
      periods.set(row.week, stats)
    }
  }
  const firstWeek = rows.reduce((first, row) => Math.min(first, row.week), runtime.currentWeek)
  const actual = new Map<string, TeamStatTotals>()
  for (const [id, periods] of history) {
    if (periods.size !== runtime.currentWeek - firstWeek) return unavailable('The league is missing settled category totals for a team or scoring period.')
    actual.set(id, accumulateTeamTotals([...periods.values()].map((entry) => entry.statTotals!)))
    const usage = periods.get(runtime.currentWeek - 1)?.gamesLimits?.caps ?? []
    const ledger: LimitLedgerEntry[] = []
    for (const [slot, cap] of capSlots) {
      if (periods.size === 0) continue
      const saved = usage.find((entry) => entry.slot === slot)
      if (!saved || !Number.isFinite(saved.used) || saved.used < 0 || saved.cap !== cap * Math.max(1, seats.get(slot) ?? 1)) {
        return unavailable('Current games-played cap usage is missing for at least one team.')
      }
      ledger.push({ day: '1900-01-01', playerId: id, slot, positions: [], gamesPlayed: saved.used, stats: {} })
    }
    prior.set(id, ledger)
  }

  const periods: NonNullable<ProjectionArgs['periods']> = []
  for (let week = runtime.currentWeek; week <= runtime.totalWeeks; week++) {
    const teams = future.get(week)
    const window = resolveDailySportWeekWindow(league.sport, league.season, week)
    if (!teams || teams.size !== ids.size || [...teams].some((id) => !ids.has(id)) || !window) break
    periods.push({ week, ...window })
  }
  if (!periods.length) return unavailable('The saved league schedule is missing its current rotisserie scoring window.')
  const projection = await readDailyTradeProjections({ ...args, categories: true, deferOfferInStartedPeriod: true, periods,
    window: { start: periods[0]!.start, end: periods.at(-1)!.end } })
  if (!projection?.periods?.length) return unavailable('The league is missing the upcoming rotisserie scoring schedule.')

  const scenario = () => new Map([...ids].map((id) => [id, { projected: {} as TeamStatTotals, prior: [...prior.get(id)!] }]))
  const before = scenario()
  const after = scenario()
  let throughWeek = runtime.currentWeek - 1
  let tradeWeek: number | null = null
  for (const { week, scored, deferOffer } of projection.periods) {
    if (scored.length !== ids.size || new Set(scored.map(({ id }) => id)).size !== ids.size ||
      scored.some(({ id, before, after }) => !id || !ids.has(id) || !before || !after ||
        !Object.keys(before.totals).length || !Object.keys(after.totals).length)) break
    for (const row of scored) {
      for (const [output, score] of [[before, row.before!], [after, row.after!]] as const) {
        const totals = output.get(row.id!)!
        const stats = limits ? accumulateTeamTotals(applyGamesLimits({ sport: league.sport, limits,
          scoringMode: 'category', seats, prior: totals.prior, week: score.ledger }).stats) : score.totals
        totals.projected = accumulateTeamTotals([totals.projected, stats])
        if (capSlots.length) totals.prior.push(...score.ledger)
      }
    }
    throughWeek = week
    if (!deferOffer) tradeWeek ??= week
  }
  if (tradeWeek == null) {
    return unavailable('Complete player projections, eligible lineups and upcoming games are needed for every roto team.')
  }
  const impact = valueRotoTrade([...ids].map((id) => ({ id, actual: actual.get(id)!,
    before: before.get(id)!.projected, after: after.get(id)!.projected })), rules.categories)
  if (!impact) return unavailable('Projected standings points could not be calculated for all roto teams.')
  return { impact, throughWeek, tradeWeek, gap: throughWeek < runtime.totalWeeks
    ? `The projection stops after Week ${throughWeek}. Later periods are missing a complete schedule or player projections.` : undefined }
}
