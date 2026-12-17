import 'server-only'

import { prisma } from '@/lib/prisma'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import type { LeagueSport } from '@prisma/client'
import { DEFAULT_END_WEEK_BY_SPORT, getGuillotineConfig, upsertGuillotineConfig } from './GuillotineLeagueConfig'
import { resolveGuillotineEndgame } from './endgameRules'
import { calendarFitMessage, calendarReturning, guillotineCalendarFit } from './calendarFit'
import { DAILY_WAIVER_DAYS, GUILLOTINE_MODE_KEY, readGuillotineMode } from './wipeout'
import { readGuillotineAdvanced } from './guillotineAdvancedSettings'
import { leagueHasPaidGuillotineRules } from './guillotinePaidAccess'
import { DEFAULT_ADVANCED, type GuillotineAdvanced } from './chopSchedule'
import { hasFirstChopHappened } from './guillotineFirstChopWeek'
import { normalizeGuillotineRulesPatch, paidFieldsChanged, RULE_DEFAULTS, AI_RECAP_AUTO_KEY, type GuillotineRuleField, type GuillotineRules } from './guillotineRules'
import { DEFAULT_FAAB_ON_CHOP_PERCENT, FAAB_ON_CHOP_KEY, FAAB_ON_CHOP_PERCENT_KEY, FAAB_RULES_CONFLICT_MESSAGE, movesChoppedFaab, readFaabOnChop, readFaabOnChopPercent } from './faabOnChop'
import { readAdvanced } from './chopSchedule'
import { hasGuillotineAiRecapPlan } from './weeklyRecap'
import { canChangeGuillotineBestBall, GUILLOTINE_BEST_BALL_KEY, readGuillotineBestBall } from './guillotineBestBall'
import { checkLeagueBestBallPool } from '@/lib/bestball/leaguePoolCheck'
import { isPeriodEndWeek, PERIOD_WEEKS_KEY, readPeriodWeeks, supportsTwoWeekPeriods } from './eliminationPeriods'
import { CHOP_SCORING_KEY, readChopScoring, ROTO_PRESET_KEY, rotoChopCategoryLabels, supportsRotoChops } from './rotoChop'
import { BYE_DAY_KEY, byeDayEnabled, byeDaySettingFor, supportsByeDay } from './byeDay'
import { CHOP_LIST_ORDER_KEY, DEFAULT_CHOP_LIST_ORDER, readChopListOrder } from './chopListOrder'
import { FREE_AGENCY_FROM_WEEK_KEY, readFreeAgencyFromWeek } from './freeAgencyFromWeek'
import { readGuillotineTrades, syncGuillotineTradeClose, writeGuillotineTradeRules } from './guillotineTrades'
import { firstRedemptionWeek, readRedemption, REDEMPTION_KEY } from './redemption'
import { redemptionLocked } from './reentryDraft'
import { reentrySeasonRef, resolveGuillySeasonScope, type GuillySeasonScope } from './guillySeasonScope'
import { CHOP_AUCTION_KEY, readChopAuctionRule } from './chopAuction'

/**
 * Read and save the "League rules" page (rules and tiers in ./guillotineRules.ts).
 *
 * Where each value lives, and why it is written there:
 *  - GuillotineLeagueConfig row: teams per chop, last chop week, tiebreakers, stat-correction wait,
 *    danger margin, release timing. When no row exists yet, `getGuillotineConfig` DERIVES one from
 *    League.settings, so the first save writes the whole derived config (as the first-chop editor
 *    does) — a bare upsert would create the row with schema defaults for everything else.
 *  - Endgame: `resolveGuillotineEndgame` reads `settings.guillotineEndgame` FIRST, ahead of the
 *    creation-time copies and the column, so that is the key written; the column and threshold are
 *    kept in step for the readers that use them (guillotineChopAudit reads the threshold).
 */

const ENDGAME_THRESHOLD = { last_team_standing: 1, final_two: 2, final_three: 3, final_four: 4 } as const

export type GuillotineRulesView = {
  rules: GuillotineRules
  startWeek: number
  seasonWeeks: number
  /** The first chop has happened: the endgame is fixed for the season. */
  endgameLocked: boolean
  /** The draft has started: best ball lineups are fixed for the season. */
  bestBallLocked: boolean
  /** Two-week elimination periods can be chosen (MLB only, ./eliminationPeriods.ts). */
  periodWeeksAvailable: boolean
  /** The bye day can be chosen: a sport with games most days (./byeDay.ts). */
  byeDayAvailable: boolean
  /** Roto chops can be chosen: the sport has a category engine (NBA, MLB, NHL; ./rotoChop.ts). */
  rotoChopAvailable: boolean
  /** The categories a roto chop ranks by, for the page to list ("PTS · REB · AST …"). */
  rotoChopCategories: string[]
  /** The viewer can change the AF Commissioner fields — the same check the save enforces. */
  canEditPaid: boolean
  /** The league owner's plan includes Chimmy recaps (AF Pro or AF Commissioner), so `aiRecapAuto` takes effect. */
  aiRecapAvailable: boolean
  /**
   * The chop schedule, special weeks, immunity and FAAB after a chop (./chopSchedule.ts), as saved. The one Guilly
   * rules page edits them beside the rules, and saves them through `{ advanced }` (./guillotineAdvancedSettings.ts).
   */
  advanced: GuillotineAdvanced
  /** Teams in the league: what the rules page's season preview walks (./calendarFit.ts), as the save's check does. */
  teamCount: number
  /** The league's sport: the page's sport-specific suggestions (NFL bye weeks, a college chaos week; ./doubleChopSuggestions.ts). */
  sport: string
  /** Redemption's re-entry draft has run for its week (./reentryDraft.ts), so the rule is fixed. */
  redemptionLocked?: boolean
}

export { leagueHasPaidGuillotineRules } from './guillotinePaidAccess'

export async function readGuillotineRules(leagueId: string, userId: string): Promise<GuillotineRulesView | null> {
  return (await loadGuillotineRules(leagueId, userId))?.view ?? null
}

/**
 * The page's view, with the league's current Guilly season (./guillySeasonScope.ts) beside it. 2026-12-15: the
 * re-entry run record and the "week already chopped" check are per season, and the save below needs the same season
 * this view was read for. The season is not part of the view: nothing on the page shows it.
 */
async function loadGuillotineRules(leagueId: string, userId: string): Promise<{ view: GuillotineRulesView; scope: GuillySeasonScope | null } | null> {
  const [config, league, scope] = await Promise.all([
    getGuillotineConfig(leagueId),
    prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true, sport: true, settings: true, guillotineEndgame: true, status: true, lifecycleState: true } }),
    resolveGuillySeasonScope(leagueId),
  ])
  if (!config || !league) return null
  const sport = normalizeToSupportedSport(league.sport) as LeagueSport
  const seasonWeeks = DEFAULT_END_WEEK_BY_SPORT[sport] ?? 18
  const [endgameLocked, canEditPaid, aiRecapAvailable, teamCount] = await Promise.all([
    hasFirstChopHappened(leagueId).catch(() => false),
    leagueHasPaidGuillotineRules(leagueId),
    // The LEAGUE OWNER's plan: the automatic recap is written on it (./weeklyRecap.ts), whoever has this page open.
    league.userId ? hasGuillotineAiRecapPlan(league.userId).catch(() => false) : Promise.resolve(false),
    // The same count the calendar check below uses. Never fails the page: 0 simply draws no preview.
    Promise.resolve().then(() => prisma.roster.count({ where: { leagueId } })).then((n) => n ?? 0).catch(() => 0),
  ])
  const settings = (league.settings as Record<string, unknown> | null) ?? {}
  const view: GuillotineRulesView = {
    rules: {
      teamsPerChop: config.teamsPerChop,
      eliminationEndWeek: config.eliminationEndWeek ?? seasonWeeks,
      endgame: resolveGuillotineEndgame(league).format,
      tiebreakerOrder: config.tiebreakerOrder,
      statCorrectionHours: config.statCorrectionHours ?? RULE_DEFAULTS.statCorrectionHours,
      dangerMarginPoints: config.dangerMarginPoints ?? RULE_DEFAULTS.dangerMarginPoints,
      // `custom_time` has no editor yet; show it as the default rather than an option nobody can pick.
      rosterReleaseTiming: config.rosterReleaseTiming === 'immediate' ? 'immediate' : 'next_waiver_run',
      aiRecapAuto: settings[AI_RECAP_AUTO_KEY] !== false,
      faabOnChop: readFaabOnChop(settings),
      faabOnChopPercent: readFaabOnChopPercent(settings),
      bestBall: readGuillotineBestBall(settings),
      periodWeeks: readPeriodWeeks(settings),
      chopListOrder: readChopListOrder(settings),
      freeAgencyFromWeek: readFreeAgencyFromWeek(settings),
      tradesAllowed: readGuillotineTrades(settings).tradesAllowed,
      tradesCloseAtTeamsLeft: readGuillotineTrades(settings).tradesCloseAtTeamsLeft,
      chopScoring: readChopScoring(settings),
      mode: readGuillotineMode(settings),
      byeDay: byeDayEnabled(settings, sport),
      redemption: readRedemption(settings),
      chopAuction: readChopAuctionRule(settings),
    },
    startWeek: config.eliminationStartWeek,
    seasonWeeks,
    endgameLocked,
    // A league already on two weeks keeps the control, so it can always be put back to one.
    periodWeeksAvailable: supportsTwoWeekPeriods(sport) || readPeriodWeeks(settings) > 1,
    byeDayAvailable: supportsByeDay(sport),
    // A league already on roto keeps the control, so it can always be put back to points.
    rotoChopAvailable: supportsRotoChops(sport) || readChopScoring(settings) === 'roto',
    rotoChopCategories: rotoChopCategoryLabels({ [CHOP_SCORING_KEY]: 'roto', [ROTO_PRESET_KEY]: settings[ROTO_PRESET_KEY] }, sport),
    bestBallLocked: !canChangeGuillotineBestBall(league),
    canEditPaid,
    aiRecapAvailable,
    advanced: readAdvanced(settings),
    teamCount,
    sport,
    // This season's run only: last season's record no longer fixes the rule (./reentryDraft.ts).
    redemptionLocked: redemptionLocked(settings, readRedemption(settings), reentrySeasonRef(scope)),
  }
  return { view, scope }
}

export type SaveRulesResult =
  | { ok: true; view: GuillotineRulesView }
  | { ok: false; status: 400 | 402 | 404 | 409; error: string; field?: GuillotineRuleField | null; fields?: GuillotineRuleField[] }

export async function saveGuillotineRules(leagueId: string, userId: string, raw: unknown): Promise<SaveRulesResult> {
  const loaded = await loadGuillotineRules(leagueId, userId)
  if (!loaded) return { ok: false, status: 404, error: 'Not a guillotine league' }
  const current = loaded.view
  const scope = loaded.scope

  const n = normalizeGuillotineRulesPatch(raw, { startWeek: current.startWeek, seasonWeeks: current.seasonWeeks, periodWeeks: current.rules.periodWeeks })
  if (!n.ok) return { ok: false, status: 400, error: n.error.message, field: n.error.field }
  const patch = n.value

  const paid = paidFieldsChanged(patch, current.rules)
  if (paid.length > 0 && !current.canEditPaid) {
    return { ok: false, status: 402, error: 'These rules are part of AF Commissioner.', fields: paid }
  }
  if (patch.endgame !== undefined && patch.endgame !== current.rules.endgame && current.endgameLocked) {
    return {
      ok: false,
      status: 409,
      error: 'The first chop has happened, so how the season ends is fixed for this season.',
      field: 'endgame',
    }
  }

  /*
   * Two-week periods (./eliminationPeriods.ts): every sport, and fixed once a chop has happened — the
   * periods are paired from the first chop week, so switching mid-season would re-pair weeks already scored.
   */
  if (patch.periodWeeks !== undefined && patch.periodWeeks !== current.rules.periodWeeks) {
    if (current.endgameLocked) {
      return { ok: false, status: 409, error: 'The first chop has happened, so the elimination period is fixed for this season.', field: 'periodWeeks' }
    }
    if (patch.periodWeeks != null && patch.periodWeeks > 1 && !current.periodWeeksAvailable) {
      return { ok: false, status: 400, error: 'Multi-week elimination periods are not available for this league.', field: 'periodWeeks' }
    }
  }

  /*
   * Roto chops (./rotoChop.ts): only where the sport has categories, and fixed once a chop has happened — a
   * season chopped half on points and half on roto has no single standing to explain.
   */
  /*
   * The bye day (./byeDay.ts): daily sports only, and fixed once a chop has happened, so no week already followed by a
   * bye day is ever scored again without one (or with one it never had).
   */
  if (patch.byeDay !== undefined && patch.byeDay !== current.rules.byeDay) {
    if (current.endgameLocked) {
      return { ok: false, status: 409, error: 'The first chop has happened, so the bye day is fixed for this season.', field: 'byeDay' }
    }
    if (!current.byeDayAvailable) {
      return { ok: false, status: 400, error: 'A bye day is for sports with games most days: basketball, baseball and hockey.', field: 'byeDay' }
    }
  }
  if (patch.mode !== undefined && patch.mode !== current.rules.mode && current.endgameLocked) {
    return { ok: false, status: 409, error: 'The first chop period has run, so Chop or Wipeout is fixed for this season.', field: 'mode' }
  }
  if (patch.chopScoring !== undefined && patch.chopScoring !== current.rules.chopScoring) {
    if (current.endgameLocked) {
      return { ok: false, status: 409, error: 'The first chop has happened, so how chops are decided is fixed for this season.', field: 'chopScoring' }
    }
    if (patch.chopScoring === 'roto' && !current.rotoChopAvailable) {
      return { ok: false, status: 400, error: 'Roto chops are available for basketball, baseball and hockey leagues.', field: 'chopScoring' }
    }
  }
  // Redemption (./redemption.ts) is fixed once its re-entry draft has run (./reentryDraft.ts), and a new comeback week
  // must be one the chop engine has not already scored — that week's draft could never open.
  if (patch.redemption !== undefined && JSON.stringify(patch.redemption) !== JSON.stringify(current.rules.redemption)) {
    const leagueRow = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    // 2026-12-15: both checks are for THIS season. A run recorded last season, and last season's final week, used to
    // refuse the change for a league that had been renewed and had not chopped anyone yet.
    if (redemptionLocked(leagueRow?.settings, current.rules.redemption, reentrySeasonRef(scope))) {
      return { ok: false, status: 409, error: 'The re-entry draft has already run for this season, so Redemption is fixed.', field: 'redemption' }
    }
    if (patch.redemption.enabled && patch.redemption.week != null) {
      // `currentScoringPeriod` is the last period the chop engine recorded this season, keyed by its last week, so a
      // week on or before it is in a period that has already been chopped, whatever the period length.
      if (scope && patch.redemption.week <= scope.currentScoringPeriod) {
        return { ok: false, status: 400, error: `Week ${patch.redemption.week} has already been chopped. Choose a later week for Redemption.`, field: 'redemption' }
      }
    }
  }
  // 2026-12-15: a longer chop period moves the first chop later, and a comeback set inside the first period has
  // nobody to bring back, so its re-entry draft would never open. Refused here when only the period changes; a
  // redemption week sent in the same save was already checked against the new length (./guillotineRules.ts).
  if (patch.periodWeeks !== undefined && patch.periodWeeks !== current.rules.periodWeeks && patch.redemption === undefined) {
    const saved = current.rules.redemption
    const firstWeek = firstRedemptionWeek(current.startWeek, patch.periodWeeks)
    if (saved?.enabled && saved.week != null && saved.week < firstWeek) {
      return {
        ok: false,
        status: 400,
        error: `Redemption is set for week ${saved.week}, before the first chop of a ${patch.periodWeeks}-week period (the end of week ${firstWeek - 1}). Move Redemption to week ${firstWeek} or later, or turn it off.`,
        field: 'periodWeeks',
      }
    }
  }
  // Redemption (./redemption.ts): the comeback week must sit inside the chop window this league ends up with.
  // Checked on either change, so moving the last chop week earlier cannot strand a comeback after it.
  const nextRedemption = patch.redemption ?? current.rules.redemption
  if ((patch.redemption !== undefined || patch.eliminationEndWeek !== undefined) && nextRedemption?.enabled && nextRedemption.week != null) {
    const endWeek = patch.eliminationEndWeek ?? current.rules.eliminationEndWeek
    if (nextRedemption.week > endWeek) {
      return { ok: false, status: 400, error: `The redemption week must be on or before the last chop week (week ${endWeek}).`, field: 'redemption' }
    }
  }
  /*
   * The chop-night auction (./chopAuction.ts): fixed once a chop has happened, like the other chop rules — a season
   * half auctioned and half claimed on waivers would treat the same release two ways. FAAB leagues only.
   */
  if (patch.chopAuction !== undefined && JSON.stringify(patch.chopAuction) !== JSON.stringify(current.rules.chopAuction)) {
    if (current.endgameLocked) {
      return { ok: false, status: 409, error: 'The first chop has happened, so the chop-night auction is fixed for this season.', field: 'chopAuction' }
    }
    if (patch.chopAuction.enabled) {
      const { getEffectiveLeagueWaiverSettings } = await import('@/lib/waiver-wire/settings-service')
      const eff = await getEffectiveLeagueWaiverSettings(leagueId).catch(() => null)
      if (eff && eff.normalizedWaiverType !== 'faab') {
        return { ok: false, status: 400, error: 'The chop-night auction is bid in FAAB, so it needs FAAB waivers. Switch the league to FAAB first.', field: 'chopAuction' }
      }
    }
  }
  if (patch.bestBall !== undefined && patch.bestBall !== current.rules.bestBall && current.bestBallLocked) {
    return {
      ok: false,
      status: 409,
      error: 'The draft has started, so best ball lineups are fixed for this season.',
      field: 'bestBall',
    }
  }

  /*
   * Switching best ball lineups ON: every team's starter seats will then be filled from what it
   * drafted, so the league's seats must fit the sport's player pool at its size
   * (lib/bestball/poolCapacity.ts) — a 35-team NFL league cannot fill a K seat for every team.
   */
  if (patch.bestBall === true && !current.rules.bestBall) {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { sport: true, settings: true, leagueSize: true } })
    const teamCount = league?.leagueSize ?? (await prisma.roster.count({ where: { leagueId } })) ?? 0
    const pool = league && teamCount > 0 ? checkLeagueBestBallPool(league, { teamCount, assumeBestBall: true }) : null
    if (pool && pool.refusals.length > 0) return { ok: false, status: 400, error: pool.refusals[0]!.message, field: 'bestBall' }
  }

  // The calendar must still reach a champion with the patched end week, chops a week and endgame
  // (lib/guillotine/calendarFit.ts). Checked against the league's chop schedule and team count.
  // A Wipeout league eliminates nobody, so there is no field to shrink and nothing for the calendar to fit.
  // 2026-12-16: a team that comes back through Redemption needs another chop, so switching Redemption on is checked too.
  const wipeoutAfter = (patch.mode ?? current.rules.mode) === 'wipeout'
  const redemptionMoved = patch.redemption !== undefined && JSON.stringify(patch.redemption) !== JSON.stringify(current.rules.redemption)
  if (!wipeoutAfter && (redemptionMoved || patch.eliminationEndWeek !== undefined || patch.teamsPerChop !== undefined || patch.endgame !== undefined || patch.periodWeeks !== undefined || patch.mode !== undefined)) {
    const nextEndgame = resolveGuillotineEndgame({ settings: { guillotineEndgame: patch.endgame ?? current.rules.endgame } })
    // The count `readGuillotineRules` took above. It reads 0 when that count failed, and then this asks again, so
    // a count that cannot be made still fails the save rather than skipping the check.
    const teamCount = current.teamCount > 0 ? current.teamCount : ((await prisma.roster.count({ where: { leagueId } })) ?? 0)
    const advanced = teamCount > 0 ? await readGuillotineAdvanced(leagueId) : null
    const calendar = {
      teamCount,
      startWeek: current.startWeek,
      endWeek: patch.eliminationEndWeek ?? current.rules.eliminationEndWeek,
      baseChops: patch.teamsPerChop ?? current.rules.teamsPerChop,
      advanced: advanced ?? DEFAULT_ADVANCED,
      threshold: nextEndgame.threshold,
      finalPeriods: nextEndgame.cumulativePeriods,
      periodWeeks: patch.periodWeeks ?? current.rules.periodWeeks,
      returning: calendarReturning(nextRedemption),
    }
    const deadWeek = Object.keys(calendar.advanced.overrides).map(Number).find((w) => !isPeriodEndWeek(w, calendar.startWeek, calendar.periodWeeks))
    if (deadWeek != null) {
      return { ok: false, status: 400, error: `Week ${deadWeek} has its own chop count under Chop rules, and with multi-week periods only the last week of a period can chop. Move or clear it first.`, field: 'periodWeeks' }
    }
    const fit = teamCount > 0 ? guillotineCalendarFit(calendar) : null
    if (fit && !fit.fits) {
      return { ok: false, status: 400, error: calendarFitMessage(calendar, fit), field: patch.eliminationEndWeek !== undefined ? 'eliminationEndWeek' : patch.teamsPerChop !== undefined ? 'teamsPerChop' : patch.endgame !== undefined ? 'endgame' : redemptionMoved ? 'redemption' : 'periodWeeks' }
    }
  }

  const { endgame, aiRecapAuto, faabOnChop, faabOnChopPercent, bestBall, periodWeeks, chopListOrder, freeAgencyFromWeek, tradesAllowed, tradesCloseAtTeamsLeft, chopScoring, byeDay, redemption, chopAuction, mode, ...configPatch } = patch
  if (Object.keys(configPatch).length > 0) {
    const row = await prisma.guillotineLeagueConfig.findUnique({ where: { leagueId }, select: { id: true } })
    if (row) {
      await upsertGuillotineConfig(leagueId, configPatch)
    } else {
      const derived = await getGuillotineConfig(leagueId)
      if (!derived) return { ok: false, status: 404, error: 'Not a guillotine league' }
      await upsertGuillotineConfig(leagueId, {
        eliminationStartWeek: derived.eliminationStartWeek,
        eliminationEndWeek: derived.eliminationEndWeek,
        teamsPerChop: derived.teamsPerChop,
        correctionWindow: derived.correctionWindow,
        customCutoffDayOfWeek: derived.customCutoffDayOfWeek,
        customCutoffTimeUtc: derived.customCutoffTimeUtc,
        statCorrectionHours: derived.statCorrectionHours,
        tiebreakerOrder: derived.tiebreakerOrder,
        dangerMarginPoints: derived.dangerMarginPoints,
        rosterReleaseTiming: derived.rosterReleaseTiming,
        commissionerOverride: derived.commissionerOverride,
        ...configPatch,
      })
    }
  }

  const endgameChanged = endgame !== undefined && endgame !== current.rules.endgame
  const recapChanged = aiRecapAuto !== undefined && aiRecapAuto !== current.rules.aiRecapAuto
  const faabChanged = faabOnChop !== undefined && faabOnChop !== current.rules.faabOnChop
  const bestBallChanged = bestBall !== undefined && bestBall !== current.rules.bestBall
  const periodChanged = periodWeeks !== undefined && periodWeeks !== current.rules.periodWeeks
  const chopScoringChanged = chopScoring !== undefined && chopScoring !== current.rules.chopScoring
  const byeDayChanged = byeDay !== undefined && byeDay !== current.rules.byeDay
  const modeChanged = mode !== undefined && mode !== current.rules.mode
  const listOrderChanged = chopListOrder !== undefined && chopListOrder !== current.rules.chopListOrder
  const faabPercentChanged = faabOnChopPercent !== undefined && faabOnChopPercent !== current.rules.faabOnChopPercent
  const freeAgencyChanged = freeAgencyFromWeek !== undefined && freeAgencyFromWeek !== current.rules.freeAgencyFromWeek
  const redemptionChanged = redemption !== undefined && JSON.stringify(redemption) !== JSON.stringify(current.rules.redemption)
  const chopAuctionChanged = chopAuction !== undefined && JSON.stringify(chopAuction) !== JSON.stringify(current.rules.chopAuction)
  const tradesChanged =
    (tradesAllowed !== undefined && tradesAllowed !== current.rules.tradesAllowed) ||
    (tradesCloseAtTeamsLeft !== undefined && tradesCloseAtTeamsLeft !== current.rules.tradesCloseAtTeamsLeft)
  if (endgameChanged || recapChanged || faabChanged || faabPercentChanged || bestBallChanged || periodChanged || listOrderChanged || freeAgencyChanged || tradesChanged || chopScoringChanged || byeDayChanged || redemptionChanged || chopAuctionChanged || modeChanged) {
    // League.settings is shared by every settings writer: take the row lock (as chop rules do).
    const conflict = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
      const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
      // Split and "FAAB after a chop" cannot be on together (faabOnChop.ts); checked under the lock.
      if (faabChanged && faabOnChop && movesChoppedFaab(faabOnChop) && readAdvanced(row?.settings).faab.mode !== 'unchanged') return true
      let settings: Record<string, unknown> = { ...((row?.settings as Record<string, unknown> | null) ?? {}) }
      if (tradesChanged) settings = writeGuillotineTradeRules(settings, { tradesAllowed, tradesCloseAtTeamsLeft })
      if (endgameChanged) settings.guillotineEndgame = endgame
      if (recapChanged) settings[AI_RECAP_AUTO_KEY] = aiRecapAuto
      if (faabChanged) settings[FAAB_ON_CHOP_KEY] = faabOnChop
      // The default (all of it) is removed rather than stored, as the list order is.
      if (faabPercentChanged) {
        if (faabOnChopPercent === DEFAULT_FAAB_ON_CHOP_PERCENT) delete settings[FAAB_ON_CHOP_PERCENT_KEY]
        else settings[FAAB_ON_CHOP_PERCENT_KEY] = faabOnChopPercent
      }
      if (bestBallChanged) settings[GUILLOTINE_BEST_BALL_KEY] = bestBall
      // The default is removed rather than stored, so a league that never chose reads the default wherever it changes.
      if (listOrderChanged) {
        if (chopListOrder === DEFAULT_CHOP_LIST_ORDER) delete settings[CHOP_LIST_ORDER_KEY]
        else settings[CHOP_LIST_ORDER_KEY] = chopListOrder
      }
      // "Never" is the default and is removed rather than stored (./freeAgencyFromWeek.ts).
      if (freeAgencyChanged) {
        if (freeAgencyFromWeek == null) delete settings[FREE_AGENCY_FROM_WEEK_KEY]
        else settings[FREE_AGENCY_FROM_WEEK_KEY] = freeAgencyFromWeek
      }
      // One week is the default: the key is removed rather than stored, so the league reads as before.
      if (periodChanged) {
        if (periodWeeks > 1) settings[PERIOD_WEEKS_KEY] = periodWeeks
        else delete settings[PERIOD_WEEKS_KEY]
      }
      // Stored either way (off is a choice, not the absence of one): ./byeDay.ts.
      if (byeDayChanged && byeDay !== undefined) settings[BYE_DAY_KEY] = byeDaySettingFor(byeDay, 1)
      // Chop is the default: the key is removed rather than stored (./wipeout.ts).
      if (modeChanged) {
        if (mode === 'wipeout') settings[GUILLOTINE_MODE_KEY] = 'wipeout'
        else delete settings[GUILLOTINE_MODE_KEY]
      }
      // Off is the default: the key is removed rather than stored (./redemption.ts).
      if (redemptionChanged && redemption) {
        if (redemption.enabled) settings[REDEMPTION_KEY] = { enabled: true, week: redemption.week, lookbackWeeks: redemption.lookbackWeeks, returningTeams: redemption.returningTeams, pickSeconds: redemption.pickSeconds }
        else delete settings[REDEMPTION_KEY]
      }
      // Off is the default: the key is removed rather than stored (./chopAuction.ts).
      if (chopAuctionChanged && chopAuction) {
        if (chopAuction.enabled) settings[CHOP_AUCTION_KEY] = { enabled: true, minutesPerPlayer: chopAuction.minutesPerPlayer, startDelayMinutes: chopAuction.startDelayMinutes }
        else delete settings[CHOP_AUCTION_KEY]
      }
      // Points is the default: the key is removed rather than stored.
      if (chopScoringChanged) {
        if (chopScoring === 'roto') settings[CHOP_SCORING_KEY] = 'roto'
        else delete settings[CHOP_SCORING_KEY]
      }
      await tx.league.update({
        where: { id: leagueId },
        data: {
          settings: settings as object,
          ...(endgameChanged && endgame ? { guillotineEndgame: endgame, guillotineEndgameThreshold: ENDGAME_THRESHOLD[endgame] } : {}),
        },
      })
      return false
    })
    if (conflict) return { ok: false, status: 409, error: FAAB_RULES_CONFLICT_MESSAGE, field: 'faabOnChop' }
    // Wipeout runs waivers every day, so a wiped team can rebuild before its next lineup lock (./wipeout.ts).
    if (modeChanged && mode === 'wipeout') {
      await prisma.leagueWaiverSettings.updateMany({ where: { leagueId }, data: { processingDays: [...DAILY_WAIVER_DAYS] } })
    }
    // A new line, or trades switched on with few teams left, takes effect now (./guillotineTrades.ts).
    if (tradesChanged) await syncGuillotineTradeClose(leagueId)
  }

  const view = await readGuillotineRules(leagueId, userId)
  return view ? { ok: true, view } : { ok: false, status: 404, error: 'Not a guillotine league' }
}
