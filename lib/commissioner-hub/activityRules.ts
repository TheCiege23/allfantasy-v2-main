import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { guillotineTradesAllowed } from '@/lib/league-contract/types'
import { resolveLeagueStage, type LeagueStageInput } from '@/lib/league-stage/leagueStage'
import { isBestBallLeagueRow, type BestBallLeagueFields } from '@/lib/core-app/leagueBestBall'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'
import { DEFAULT_IN_SEASON_IDLE_DAYS, readManagerFollowUpPolicy } from './followUpPolicy'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'

export const MANAGER_IDLE_MS = DEFAULT_IN_SEASON_IDLE_DAYS * 86_400_000

type ActivityLeague = LeagueStageInput & BestBallLeagueFields & {
  platform?: string | null
  scoring?: string | null
  guillotineMode?: boolean | null
  isDynasty?: boolean | null
  lockAllMoves?: boolean | null
  bbWaiversEnabled?: boolean | null
  bbFaEnabled?: boolean | null
}

/** The stage words (League.status, else lifecycleState; lower case, `_` for spaces) that mean games are being played. */
export const IN_SEASON_STAGES: readonly string[] = ['in_season', 'inseason', 'active', 'playoffs', 'postseason', 'post_season']

/** Is this league playing its season now? One test for the activity rules, the health score and its My Leagues badge. */
export function leagueInSeason(league: LeagueStageInput & { platform?: string | null }): boolean {
  const stage = resolveLeagueStage(league)?.replace(/[- ]/g, '_')
  const awaitingSeason = isNativePlatform(league.platform ?? null) && stage === 'active' && String(league.lifecycleState).toLowerCase() === 'post_draft'
  return !awaitingSeason && stage != null && IN_SEASON_STAGES.includes(stage)
}

export function commissionerActivityRules(league: ActivityLeague) {
  const stage = resolveLeagueStage(league)?.replace(/[- ]/g, '_')
  const native = isNativePlatform(league.platform ?? null)
  const inSeason = leagueInSeason(league)
  const guillotine = league.guillotineMode === true || /guillotine/i.test(`${league.leagueType ?? ''} ${league.leagueVariant ?? ''}`)
  const rosterIsAutomatic = isBestBallLeagueRow(league)
  const dynasty = league.isDynasty === true || [league.leagueType, league.leagueVariant].some((value) => /dynasty/i.test(value ?? ""))
  // King of the Hill with best ball lineups keeps its waivers and trades (lib/king-of-the-hill/bestBall.ts).
  const classicBestBall = rosterIsAutomatic && !guillotine && !dynasty && !isKingOfTheHillLeague(league) && native
  const tradesDisabled = league.lockAllMoves === true || classicBestBall
    || (native && !guillotineTradesAllowed({ ...league, guillotineMode: league.guillotineMode || league.leagueType === "guillotine" }))
  const waiversDisabled = league.lockAllMoves === true
    || (classicBestBall && league.bbWaiversEnabled !== true && league.bbFaEnabled !== true)
  const scoringFormat = weeklyFormat(league)
  const roto = scoringFormat === 'roto' || (typeof league.scoring === 'string' && /^roto(?:isserie)?$/i.test(league.scoring.trim()))
  const policy = readManagerFollowUpPolicy(league.settings)
  const offseason = ['offseason', 'off_season', 'complete', 'completed', 'renewal_pending'].includes(stage ?? '')
  const inactivityDays = inSeason ? policy.inSeasonDays : offseason ? policy.offseasonDays : 0
  return {
    inSeason,
    inactivityDays,
    roto,
    lineupsExpected: inSeason && !rosterIsAutomatic,
    inactivityExpected: inactivityDays > 0 && (!rosterIsAutomatic || !tradesDisabled || !waiversDisabled),
    tradesDisabled,
    waiversDisabled,
  }
}

export function isManagerInactive(lastActionAt: Date | null | undefined, now: Date, idleDays = DEFAULT_IN_SEASON_IDLE_DAYS): boolean {
  return lastActionAt != null && now.getTime() - lastActionAt.getTime() > idleDays * 86_400_000
}
