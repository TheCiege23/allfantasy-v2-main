import { resolveNativePickYears } from '@/lib/league-trade-engine/nativePickYears'
import { eligibilityYearsFromLeagueTaxiRules } from '@/lib/taxi/taxiEligibilitySync'
import { readRookieAuctionSettings } from '@/lib/live-draft-engine/auction/rookieAuctionSettings'
import { normalizeRookieOrderMethod } from '@/lib/draft-lottery/rookieOrderMethod'
/**
 * Dynasty settings service: effective settings, presets, upsert config, draft order audit.
 */
import { prisma } from '@/lib/prisma'
import { getRosterTemplate } from '@/lib/multi-sport/RosterTemplateService'
import { getScoringTemplate } from '@/lib/multi-sport/ScoringTemplateResolver'
import { getDynastyRosterPresetList } from './DynastyRosterPresets'
import { getDynastyScoringPresetList } from './DynastyScoringPresets'
import { getDynastyPlayoffPresetList } from './DynastyPlayoffPresets'
import {
  DYNASTY_DEFAULT_ROOKIE_DRAFT_ROUNDS,
  DYNASTY_DEFAULT_ROOKIE_DRAFT_TYPE,
  ROOKIE_PICK_ORDER_METHODS,
  dynastyDefaultRegularSeasonWeeksFor,
  isDynastyFootballSport,
} from './constants'
import type {
  DynastyLeagueConfigDto,
  DynastySettingsEffectiveDto,
  DynastyDraftOrderAuditEntryDto,
} from './types'
import type { SportType } from '@/lib/multi-sport/sport-types'
import {
  describeRookieDraftWindow,
  readExplicitAutoOpen,
  readRookieDraftCalendarSettings,
  resolveRookieDraftAutoOpen,
} from './rookieDraftCalendar'
import { commissionerHasRookieDraftAutoOpenPlan } from './rookieDraftAutoOpenPlan'

/**
 * What the scheduled opener will do for this league's rookie draft. The offseason "began" when next
 * season's setup shell was created; with none yet, the next offseason has not begun and will begin
 * after now.
 */
async function resolveEffectiveRookieDraftAutoOpen(leagueId: string, commissionerUserId: string | null, settings: unknown) {
  if (readExplicitAutoOpen(settings) !== null) {
    return resolveRookieDraftAutoOpen({ settings, commissionerPlan: false, offseasonStartedAt: new Date() })
  }
  // A display hint: a failed lookup shows the free default rather than failing the settings read.
  try {
    const [commissionerPlan, shell] = await Promise.all([
      commissionerHasRookieDraftAutoOpenPlan(commissionerUserId),
      prisma.redraftSeason.findFirst({
        where: { leagueId, status: 'setup' },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
    ])
    return resolveRookieDraftAutoOpen({ settings, commissionerPlan, offseasonStartedAt: shell?.createdAt ?? new Date() })
  } catch {
    return resolveRookieDraftAutoOpen({ settings, commissionerPlan: false, offseasonStartedAt: new Date() })
  }
}

/**
 * Get effective dynasty settings for a league (roster, scoring, playoff, rookie draft).
 * Returns merged League.settings + DynastyLeagueConfig with resolved roster/scoring summary.
 */
export async function getEffectiveDynastySettings(
  leagueId: string
): Promise<DynastySettingsEffectiveDto | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true,
      leagueSize: true,
      sport: true,
      settings: true,
      dynastyConfig: true,
      userId: true,
      tradeDeadlineWeek: true,
      taxiAllowNonRookies: true,
      taxiYearsLimit: true,
      leagueType: true,
    },
  })
  if (!league) return null

  const settings = (league.settings as Record<string, unknown>) ?? {}
  // The superflex/PPR fallbacks are football formats; MLB/NBA/NHL fall back to their own dynasty
  // roster template and standard scoring instead of being summarised as an NFL league.
  const football = isDynastyFootballSport(league.sport as string | null)
  const rosterFormatType =
    (settings.roster_format_type as string) ??
    (settings.roster_format as string) ??
    (football ? 'dynasty_superflex' : 'dynasty')
  const scoringFormatType =
    (settings.scoring_format_type as string) ??
    (settings.scoring_format as string) ??
    (football ? 'PPR' : 'standard')
  const playoffTeamCount = (settings.playoff_team_count as number) ?? 6
  const playoffStructure = (settings.playoff_structure as Record<string, unknown>) ?? {}
  const regularSeasonWeeks =
    (settings.regular_season_weeks as number) ??
    (league.dynastyConfig?.regularSeasonWeeks ?? dynastyDefaultRegularSeasonWeeksFor(league.sport as string | null))

  const sportType = (league.sport as SportType) ?? 'NFL'
  let rosterSummary: { slotName: string; count: number }[] = []
  let scoringPresetName = scoringFormatType

  try {
    const rosterTemplate = await getRosterTemplate(sportType, rosterFormatType)
    rosterSummary = rosterTemplate.slots
      .filter((s) => s.starterCount > 0 || s.benchCount > 0 || s.reserveCount > 0 || s.taxiCount > 0)
      .map((s) => ({
        slotName: s.slotName,
        count:
          s.starterCount +
          s.benchCount +
          s.reserveCount +
          (s.taxiCount > 0 ? s.taxiCount : 0),
      }))
      .filter((s) => s.count > 0)
  } catch {
    rosterSummary = []
  }

  try {
    const scoringTemplate = await getScoringTemplate(sportType, scoringFormatType)
    scoringPresetName = scoringTemplate.name
  } catch {
    // keep scoringFormatType as name
  }

  const config = league.dynastyConfig
  const rookieCalendar = readRookieDraftCalendarSettings(settings)
  const rookieAutoOpen = await resolveEffectiveRookieDraftAutoOpen(league.id, league.userId, settings)

  return {
    leagueSize: league.leagueSize ?? null,
    rosterFormatType,
    scoringFormatType,
    playoffTeamCount,
    playoffStructure,
    regularSeasonWeeks,
    rookiePickOrderMethod: normalizeRookieOrderMethod(config?.rookiePickOrderMethod ?? 'max_pf'),
    useMaxPfForNonPlayoff: config?.useMaxPfForNonPlayoff ?? true,
    rookieDraftRounds: config?.rookieDraftRounds ?? DYNASTY_DEFAULT_ROOKIE_DRAFT_ROUNDS,
    rookieDraftType: config?.rookieDraftType ?? DYNASTY_DEFAULT_ROOKIE_DRAFT_TYPE,
    rookieAuction: readRookieAuctionSettings(settings),
    divisionsEnabled: config?.divisionsEnabled ?? false,
    // The deadline the trade checks enforce (lib/trade-deadline/tradeDeadlineWindow.ts) is the league's own
    // column. The config's copy was the only one this page read and wrote, so a commissioner saw "no deadline"
    // while trades closed at the league's week, and a week typed here closed nothing (owner's test, 2026-12-01).
    tradeDeadlineWeek: league.tradeDeadlineWeek ?? null,
    waiverTypeRecommended: config?.waiverTypeRecommended ?? 'faab',
    futurePicksYearsOut: resolveNativePickYears(config?.futurePicksYearsOut ?? 3),
    rosterSummary,
    scoringPresetName,
    taxiSlots: config?.taxiSlots ?? 4,
    // What the taxi checks enforce (the league's columns), where the page has a choice for it. Devy and C2C set
    // their taxi rules on their own config, so only a plain dynasty league reads the columns.
    taxiEligibilityYears:
      (String(league.leagueType ?? '').toLowerCase() === 'dynasty' ? eligibilityYearsFromLeagueTaxiRules(league) : null) ??
      config?.taxiEligibilityYears ??
      1,
    taxiLockBehavior: config?.taxiLockBehavior ?? 'once_promoted_no_return',
    taxiInSeasonMoves: config?.taxiInSeasonMoves ?? true,
    taxiPostseasonMoves: config?.taxiPostseasonMoves ?? false,
    taxiScoringOn: config?.taxiScoringOn ?? false,
    taxiDeadlineWeek: config?.taxiDeadlineWeek ?? null,
    taxiPromotionDeadlineWeek: config?.taxiPromotionDeadlineWeek ?? null,
    rookieDraftAutoOpen: rookieAutoOpen.autoOpen,
    rookieDraftAutoOpenSource: rookieAutoOpen.source,
    rookieDraftCustomOpenDate: rookieCalendar.customOpenDate,
    rookieDraftAutoStartDays: rookieCalendar.autoStartDays,
    rookieDraftWindowLabel: describeRookieDraftWindow(league.sport as string | null),
  }
}

/**
 * Get roster presets for dynasty (1QB, Superflex, 2QB, TEP, IDP).
 */
export function getDynastyRosterPresets(): ReturnType<typeof getDynastyRosterPresetList> {
  return getDynastyRosterPresetList()
}

/**
 * Get scoring presets for dynasty.
 */
export function getDynastyScoringPresets(): ReturnType<typeof getDynastyScoringPresetList> {
  return getDynastyScoringPresetList()
}

/**
 * Get playoff presets (4/6/8/10 team) for a sport.
 */
export function getDynastyPlayoffPresets(sport: string = 'NFL'): ReturnType<typeof getDynastyPlayoffPresetList> {
  return getDynastyPlayoffPresetList(sport)
}

/**
 * Upsert DynastyLeagueConfig for a league.
 */
export async function upsertDynastyConfig(
  leagueId: string,
  payload: Partial<{
    regularSeasonWeeks: number
    rookiePickOrderMethod: string
    useMaxPfForNonPlayoff: boolean
    rookieDraftRounds: number
    rookieDraftType: string
    divisionsEnabled: boolean
    tradeDeadlineWeek: number | null
    waiverTypeRecommended: string
    futurePicksYearsOut: number
    taxiSlots: number
    taxiEligibilityYears: number
    taxiLockBehavior: string
    taxiInSeasonMoves: boolean
    taxiPostseasonMoves: boolean
    taxiScoringOn: boolean
    taxiDeadlineWeek: number | null
    taxiPromotionDeadlineWeek: number | null
  }>
): Promise<DynastyLeagueConfigDto> {
  const existing = await prisma.dynastyLeagueConfig.findUnique({
    where: { leagueId },
  })

  // Only a brand-new config with no length supplied needs the sport, so only then is it read.
  const regularSeasonWeeks =
    payload.regularSeasonWeeks ??
    existing?.regularSeasonWeeks ??
    dynastyDefaultRegularSeasonWeeksFor(
      (await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true } }))?.sport ?? null,
    )

  const data = {
    regularSeasonWeeks,
    rookiePickOrderMethod: payload.rookiePickOrderMethod ?? existing?.rookiePickOrderMethod ?? 'max_pf',
    useMaxPfForNonPlayoff: payload.useMaxPfForNonPlayoff ?? existing?.useMaxPfForNonPlayoff ?? true,
    rookieDraftRounds: payload.rookieDraftRounds ?? existing?.rookieDraftRounds ?? DYNASTY_DEFAULT_ROOKIE_DRAFT_ROUNDS,
    rookieDraftType: payload.rookieDraftType ?? existing?.rookieDraftType ?? DYNASTY_DEFAULT_ROOKIE_DRAFT_TYPE,
    divisionsEnabled: payload.divisionsEnabled ?? existing?.divisionsEnabled ?? false,
    // `null` clears it: `??` kept the old week, so "no deadline" could never be saved.
    tradeDeadlineWeek: payload.tradeDeadlineWeek !== undefined ? payload.tradeDeadlineWeek : existing?.tradeDeadlineWeek ?? undefined,
    waiverTypeRecommended: payload.waiverTypeRecommended ?? existing?.waiverTypeRecommended ?? 'faab',
    futurePicksYearsOut: resolveNativePickYears(payload.futurePicksYearsOut ?? existing?.futurePicksYearsOut ?? 3),
    taxiSlots: payload.taxiSlots ?? existing?.taxiSlots ?? 4,
    taxiEligibilityYears: payload.taxiEligibilityYears ?? existing?.taxiEligibilityYears ?? 1,
    taxiLockBehavior: payload.taxiLockBehavior ?? existing?.taxiLockBehavior ?? 'once_promoted_no_return',
    taxiInSeasonMoves: payload.taxiInSeasonMoves ?? existing?.taxiInSeasonMoves ?? true,
    taxiPostseasonMoves: payload.taxiPostseasonMoves ?? existing?.taxiPostseasonMoves ?? false,
    // Taxi players never score (owner 2026-11-30): nothing turns this on.
    taxiScoringOn: false,
    taxiDeadlineWeek: payload.taxiDeadlineWeek !== undefined ? payload.taxiDeadlineWeek : existing?.taxiDeadlineWeek ?? undefined,
    taxiPromotionDeadlineWeek: payload.taxiPromotionDeadlineWeek !== undefined ? payload.taxiPromotionDeadlineWeek : existing?.taxiPromotionDeadlineWeek ?? undefined,
  }

  const config = await prisma.dynastyLeagueConfig.upsert({
    where: { leagueId },
    create: { leagueId, ...data },
    update: data,
  })

  return {
    leagueId: config.leagueId,
    regularSeasonWeeks: config.regularSeasonWeeks,
    rookiePickOrderMethod: config.rookiePickOrderMethod,
    useMaxPfForNonPlayoff: config.useMaxPfForNonPlayoff,
    rookieDraftRounds: config.rookieDraftRounds,
    rookieDraftType: config.rookieDraftType,
    divisionsEnabled: config.divisionsEnabled,
    tradeDeadlineWeek: config.tradeDeadlineWeek,
    waiverTypeRecommended: config.waiverTypeRecommended,
    futurePicksYearsOut: resolveNativePickYears(config.futurePicksYearsOut),
    taxiSlots: config.taxiSlots,
    taxiEligibilityYears: config.taxiEligibilityYears,
    taxiLockBehavior: config.taxiLockBehavior,
    taxiInSeasonMoves: config.taxiInSeasonMoves,
    taxiPostseasonMoves: config.taxiPostseasonMoves,
    taxiScoringOn: config.taxiScoringOn,
    taxiDeadlineWeek: config.taxiDeadlineWeek,
    taxiPromotionDeadlineWeek: config.taxiPromotionDeadlineWeek,
  }
}

/**
 * Log a commissioner draft order override (audit log).
 */
export async function logDraftOrderOverride(
  leagueId: string,
  configId: string,
  season: number,
  overridePayload: Record<string, unknown>,
  userId: string,
  reason?: string | null
): Promise<void> {
  await prisma.dynastyDraftOrderAuditLog.create({
    data: {
      leagueId,
      configId,
      season,
      overridePayload: overridePayload as object,
      userId,
      reason: reason ?? null,
    },
  })
}

/**
 * Get draft order audit log entries for a league (for commissioner UI).
 */
export async function getDraftOrderAuditLog(
  leagueId: string,
  limit: number = 50
): Promise<DynastyDraftOrderAuditEntryDto[]> {
  const logs = await prisma.dynastyDraftOrderAuditLog.findMany({
    where: { leagueId },
    orderBy: { createdAt: 'desc' },
    take: limit,
  })
  return logs.map((l) => ({
    id: l.id,
    season: l.season,
    userId: l.userId,
    reason: l.reason ?? null,
    createdAt: l.createdAt.toISOString(),
  }))
}

export { ROOKIE_PICK_ORDER_METHODS }
