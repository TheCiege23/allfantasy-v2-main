import 'server-only'

/**
 * Server half of ./tonightNeed.ts, for a surface that does not already hold the Chop page's summary — the lineup
 * screen (`GET /api/leagues/[id]/guillotine/summary?view=tonight`). It assembles exactly the parts of that summary
 * the survival board reads, from the same loaders (Chop Watch, the chop plan, the survival outlook with tonight's
 * games, the field), and hands them to the same pure function the Chop page runs, so the two cannot disagree.
 *
 * Reads Postgres only (the outlook's slate and AF projections are stored). Never throws: anything it cannot read
 * leaves the card off.
 */
import { prisma } from '@/lib/prisma'
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { findViewerRosterId, resolveGuillotineCalendarWeek, resolveGuillotineLiveWeek } from './guillotineCurrentWeek'
import { loadChopPlan, loadChopWatch } from './chopWatchLoad'
import { loadSurvivalOutlook } from './survivalOutlookLoad'
import { loadGuillotineField } from './guillotineField'
import { readChopScoring } from './rotoChop'
import { readChopListOrder } from './chopListOrder'
import { readGuillotineMode } from './wipeout'
import { isDailyLineupScoringEnabled } from '@/lib/redraft/dailyLineups'
import { tonightNeedFromSummary, type TonightNeed, type TonightSummary } from './tonightNeed'

type Deps = {
  loadWatch?: typeof loadChopWatch
  loadPlan?: typeof loadChopPlan
  loadOutlook?: typeof loadSurvivalOutlook
  loadField?: typeof loadGuillotineField
  now?: Date
}

export async function loadTonightNeed(leagueId: string, userId: string, deps: Deps = {}): Promise<TonightNeed | null> {
  try {
    const [config, league, myRosterId] = await Promise.all([
      getGuillotineConfig(leagueId),
      prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, sport: true } }),
      findViewerRosterId(leagueId, userId).catch(() => null),
    ])
    if (!config || !league || !myRosterId) return null
    // A weekly-lineup league, or a roto chop, has no "tonight" to answer in points: say nothing, read nothing more.
    if (!isDailyLineupScoringEnabled(league.settings, league.sport) || readChopScoring(league.settings) === 'roto') return null
    const week = await resolveGuillotineLiveWeek(leagueId, config)
    const [watch, chopPlan, outlook, calendarWeek] = await Promise.all([
      (deps.loadWatch ?? loadChopWatch)(leagueId, week).catch(() => null),
      (deps.loadPlan ?? loadChopPlan)(leagueId, week).catch(() => null),
      (deps.loadOutlook ?? loadSurvivalOutlook)(leagueId, week, deps.now ?? new Date(), { tonight: true }).catch(() => null),
      resolveGuillotineCalendarWeek(leagueId).catch(() => null),
    ])
    if (!outlook) return null
    // Before anyone scores there is no live line; the board then lists the field level, ranked by projection.
    const field = watch?.dangerTiers?.length ? null : await (deps.loadField ?? loadGuillotineField)(leagueId).catch(() => [])
    const summary: TonightSummary = {
      weekOrPeriod: week,
      myRosterId,
      dangerTiers: watch?.dangerTiers ?? [],
      field,
      chopWatch: watch ? { week: watch.week, chopCount: watch.chopCount, chopLine: watch.chopLine } : null,
      chopPlan,
      outlook,
      calendarWeek,
      home: { scores: watch?.scores ?? {} },
      config: {
        eliminationStartWeek: config.eliminationStartWeek,
        teamsPerChop: config.teamsPerChop,
        chopListOrder: readChopListOrder(league.settings),
        chopScoring: readChopScoring(league.settings),
        mode: readGuillotineMode(league.settings),
        dailyGames: true,
        dailyLineups: true,
      },
    }
    return tonightNeedFromSummary(summary)
  } catch {
    return null
  }
}
