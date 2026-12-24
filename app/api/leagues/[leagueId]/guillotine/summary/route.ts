/**
 * GET: Guillotine league home summary (survival standings, danger tiers, chopped history, assets).
 * Returns 404 when league is not a guillotine league.
 *
 * PATCH: commissioner-only edit of the first chop week (`{ eliminationStartWeek }`), of the chop
 * schedule and immunity (`{ advanced }`, AF Commissioner — lib/guillotine/chopSchedule.ts), of the scheduled
 * roster changes (`{ rosterSchedule }`, AF Commissioner — lib/guillotine/rosterSchedule.ts), or of the
 * league rules (`{ rules }`, lib/guillotine/guillotineRules.ts; `GET ?view=rules` reads them). It lives on
 * this existing path rather than its own route file because the app is at the route-count ceiling
 * (too_many_routes — see app/api/leagues/join/route.ts). Rules in lib/guillotine/guillotineFirstChopWeek.ts.
 *
 * POST: a chopped manager's "Who's next?" pick (`{ action: 'next_chop_pick', week, rosterId }`,
 * lib/guillotine/nextChopPick.ts). Any member; the store refuses a manager who is still alive. The second weekly
 * pick, "Top scorer" (`{ action: 'top_scorer_pick', week, rosterId }`, lib/guillotine/pickem.ts, 2026-12-03), takes
 * the same body and the same refusals.
 *
 * Commissioner decides (lib/guillotine/commissionerTiebreak.ts): `GET ?view=tiebreak` lists chop ties left to the
 * commissioner, and `POST { action: 'commissioner_tiebreak', key, rosterIds }` picks who goes. Commissioner only.
 *
 * Hall of Fame (lib/guillotine/hallOfFame.ts): `GET ?view=hall_of_fame` — records across every season. Any member.
 *
 * Undo a chop (lib/guillotine/chopUndo.ts): `GET ?view=undo` says whether the latest chop can be undone, and
 * `POST { action: 'undo_chop', week, chopInstead? }` undoes it. Commissioner only.
 *
 * The chop-night auction (lib/guillotine/chopAuctionRun.ts): `GET ?view=chop_auction` is the auction room's state
 * (polled; it also moves the clock), and `POST { action: 'chop_auction_bid', playerId, amount, dropPlayerId? }` bids.
 * Any member may watch; only a manager of a team still alive may bid.
 */

import { readGuillotineMode, wipeoutPeriodIndex, wipesForPeriod } from '@/lib/guillotine/wipeout'
import { assertCommissionerAccess, canCommissionerAct } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { isGuillotineLeague } from '@/lib/guillotine/GuillotineLeagueConfig'
import { buildWeeklySummary } from '@/lib/guillotine/GuillotineWeeklySummaryService'
import { getGuillotineConfig } from '@/lib/guillotine/GuillotineLeagueConfig'
import { getGuillotineEscapesForUser } from '@/lib/share/guillotineEscape'
import { findViewerRosterId, resolveGuillotineCalendarWeek, resolveGuillotineLiveWeek } from '@/lib/guillotine/guillotineCurrentWeek'
import { updateGuillotineFirstChopWeek } from '@/lib/guillotine/guillotineFirstChopWeek'
import { buildGuillotineHomeExtras } from '@/lib/league-specialty/guillotineHome'
import { getGuillotineSportConfig } from '@/lib/guillotine/sportConfig'
import { readGuillotineAdvanced, saveGuillotineAdvanced } from '@/lib/guillotine/guillotineAdvancedSettings'
import { readRosterScheduleView, saveRosterSchedule } from '@/lib/guillotine/rosterScheduleSave'
import { loadLastWordsState, removeLastWords, saveLastWords } from '@/lib/guillotine/lastWordsStore'
import { MAX_FAAB_AMOUNT, describeSchedule } from '@/lib/guillotine/chopSchedule'
import { formatFaab } from '@/lib/waiver-wire/faabBudgetLimit'
import { readGuillotineRules, saveGuillotineRules, leagueHasPaidGuillotineRules } from '@/lib/guillotine/guillotineRulesSave'
import { loadChopPreview } from '@/lib/guillotine/chopPreviewLoad'
import { readGuillotineBestBall } from '@/lib/guillotine/guillotineBestBall'
import { loadChopPlan, loadChopWatch } from '@/lib/guillotine/chopWatchLoad'
import { loadGuillotineField } from '@/lib/guillotine/guillotineField'
import { loadSurvivalOutlook } from '@/lib/guillotine/survivalOutlookLoad'
import { loadNextChopPickState, saveNextChopPick, saveTopScorerPick } from '@/lib/guillotine/nextChopPickStore'
import { loadRedemptionView } from '@/lib/guillotine/redemptionLoad'
import { loadHallOfFame } from '@/lib/guillotine/hallOfFameLoad'
import { decideCommissionerTiebreak, loadCommissionerTiebreaks } from '@/lib/guillotine/commissionerTiebreakLoad'
import { loadChopUndoState, undoLatestChop } from '@/lib/guillotine/chopUndoService'
import { readChopAuctionRule } from '@/lib/guillotine/chopAuction'
import { guillotineAdvancedSnapshot, guillotineRulesSnapshot } from '@/lib/league-rules-explainer/snapshot'
import { diffRuleSnapshots } from '@/lib/league-rules-explainer/changeKeys'
import { publishRuleChangesEvent } from '@/lib/league-rules-explainer/publishRuleChanges'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { providerLabel } from '@/lib/guillotine/importedLeagueGuard'
import { readPeriodWeeks } from '@/lib/guillotine/eliminationPeriods'
import { readChopListOrder } from '@/lib/guillotine/chopListOrder'
import { countAliveTeams, readGuillotineTrades } from '@/lib/guillotine/guillotineTrades'
import { readFreeAgencyFromWeek } from '@/lib/guillotine/freeAgencyFromWeek'
import { guillotineByeDayKey } from '@/lib/guillotine/byeDayLoad'
import { byeDayAwardShownAt } from '@/lib/guillotine/byeDay'
import { readChopScoring } from '@/lib/guillotine/rotoChop'
import { formatRulesLockedResponse, logFormatRulesChange } from '@/lib/league/formatRulesGuard'
import { loadTonightNeed } from '@/lib/guillotine/tonightNeedLoad'
import { isDailyLineupScoringEnabled } from '@/lib/redraft/dailyLineups'
import { resolveGuillotineEndgame } from '@/lib/guillotine/endgameRules'
import { readFaabOnChop, readFaabOnChopPercent } from '@/lib/guillotine/faabOnChop'
import { BYE_DAY_MAX_CORRECTION_HOURS, byeDayEnabled } from '@/lib/guillotine/byeDay'
import { isFirstComeLeague } from '@/lib/guillotine/releaseTiming'
import { rotoChopCategoryLabels } from '@/lib/guillotine/rotoChop'

export const dynamic = 'force-dynamic'

/** A "before" read for the What-changed event: any failure means no event, never a failed save. */
async function bestEffort<T>(read: () => Promise<T> | T): Promise<T | null> {
  try {
    return (await read()) ?? null
  } catch {
    return null
  }
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const allowed = await canAccessLeagueDraft(leagueId, userId)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const isGuillotine = await isGuillotineLeague(leagueId)
  if (!isGuillotine) return NextResponse.json({ error: 'Not a Guilly league' }, { status: 404 })

  // `?view=rules`: the commissioner's "League rules" page (lib/guillotine/guillotineRules.ts).
  if (req.nextUrl.searchParams?.get('view') === 'rules') {
    try {
      await assertCommissionerAccess(leagueId, userId, 'view')
    } catch {
      return NextResponse.json({ error: 'Only the commissioner can edit league rules.' }, { status: 403 })
    }
    const view = await readGuillotineRules(leagueId, userId)
    if (!view) return NextResponse.json({ error: 'Not a guillotine league' }, { status: 404 })
    // Scheduled roster changes ride along so the page needs one request. A failed read hides the section.
    const roster = await bestEffort(() => readRosterScheduleView(leagueId))
    return NextResponse.json({ ...view, roster })
  }

  // `?view=tiebreak`: chop ties left to the commissioner (lib/guillotine/commissionerTiebreak.ts). Free — the step
  // is in every league's default tiebreak order.
  if (req.nextUrl.searchParams?.get('view') === 'tiebreak') {
    if (!(await canCommissionerAct(leagueId, userId, 'view'))) {
      return NextResponse.json({ error: 'Only the commissioner can decide a chop tie.' }, { status: 403 })
    }
    return NextResponse.json({ ties: await loadCommissionerTiebreaks(leagueId) })
  }

  // `?view=undo`: whether the latest chop can be undone, and who could be chopped instead (lib/guillotine/chopUndo.ts).
  if (req.nextUrl.searchParams?.get('view') === 'undo') {
    if (!(await canCommissionerAct(leagueId, userId, 'view'))) {
      return NextResponse.json({ error: 'Only the commissioner can undo a chop.' }, { status: 403 })
    }
    return NextResponse.json(await loadChopUndoState(leagueId))
  }

  // `?view=hall_of_fame`: the league's records across every season (lib/guillotine/hallOfFame.ts). Any member.
  // Computed at read time from stored rows; reads only.
  if (req.nextUrl.searchParams?.get('view') === 'hall_of_fame') {
    try {
      return NextResponse.json({ hallOfFame: await loadHallOfFame(leagueId) })
    } catch {
      return NextResponse.json({ error: 'Hall of Fame not available' }, { status: 500 })
    }
  }

  // `?view=chop_auction`: the chop-night auction room (lib/guillotine/chopAuctionRun.ts). Any member; reading it moves
  // the auction's clock when a lot is due, so the room never waits for the cron.
  if (req.nextUrl.searchParams?.get('view') === 'chop_auction') {
    const { loadChopAuctionView } = await import('@/lib/guillotine/chopAuctionRun')
    const view = await loadChopAuctionView(leagueId, userId)
    if (!view) return NextResponse.json({ error: 'No chop-night auction in this league yet.' }, { status: 404 })
    return NextResponse.json(view, { headers: { 'Cache-Control': 'no-store' } })
  }

  // `?view=preview`: the commissioner's chop-week preview (lib/guillotine/chopPreview.ts). AF Commissioner,
  // by the same check as the paid league rules. Reads only — nothing is chopped, moved or posted.
  if (req.nextUrl.searchParams?.get('view') === 'preview') {
    try {
      await assertCommissionerAccess(leagueId, userId, 'view')
    } catch {
      return NextResponse.json({ error: 'Only the commissioner can preview the chop.' }, { status: 403 })
    }
    if (!(await leagueHasPaidGuillotineRules(leagueId))) {
      return NextResponse.json({ error: 'The chop preview is part of AF Commissioner.', code: 'feature_not_entitled', upgradePath: '/commissioner-upgrade' }, { status: 402 })
    }
    const preview = await loadChopPreview(leagueId)
    return 'error' in preview ? NextResponse.json(preview, { status: 409 }) : NextResponse.json(preview)
  }

  // `?view=tonight`: "What you need tonight" for the viewer, in a daily-lineup league on a game day
  // (lib/guillotine/tonightNeed.ts) — the lineup screen's card. `{ tonight: null }` whenever there is nothing to say.
  if (req.nextUrl.searchParams?.get('view') === 'tonight') {
    return NextResponse.json({ tonight: await loadTonightNeed(leagueId, userId) })
  }

  // No `?week=` means the week being PLAYED: the one after the last settled chop (guillotineLiveWeek).
  // It used to mean week 1 all season, then the last chopped week all season.
  const config = await getGuillotineConfig(leagueId)
  const weekParam = req.nextUrl.searchParams?.get('week')
  const weekOrPeriod = weekParam
    ? Math.max(1, parseInt(weekParam, 10)) || 1
    : await resolveGuillotineLiveWeek(leagueId, config)

  // `?outlook=1` (the Matchup tab's survival board only): players and games left and the projection for
  // them, per team (lib/guillotine/survivalOutlookLoad.ts). The current week only. Never fails the summary.
  const wantOutlook = !weekParam && req.nextUrl.searchParams?.get('outlook') === '1'
  const [summary, myEscapes, myRosterId, home, advanced, watch, outlook, calendarWeek, chopPlan, firstCome] = await Promise.all([
    buildWeeklySummary({ leagueId, weekOrPeriod, includeDanger: true }),
    // Your escapes from chops that happened — shareable moments (2026-09-14). Never fails the summary.
    getGuillotineEscapesForUser(leagueId, userId).catch(() => []),
    // So a surface can say "you" without a second request. Never fails the summary.
    findViewerRosterId(leagueId, userId).catch(() => null),
    // The specialty home's hero/chop-line extras (presentation only). Never fails the summary.
    config
      ? Promise.resolve()
          .then(() => buildGuillotineHomeExtras(leagueId, String(config.sport), weekOrPeriod))
          .catch(() => null)
      : Promise.resolve(null),
    readGuillotineAdvanced(leagueId).catch(() => null),
    // Chop Watch (lib/guillotine/chopWatch.ts): this week's chop line, live, by the chop's own rules.
    // The current week only — a past week's line is the one its chop already settled.
    weekParam ? Promise.resolve(null) : loadChopWatch(leagueId, weekOrPeriod),
    // `tonight`: a daily-lineup league's outlook also counts today's games ("What you need tonight").
    wantOutlook ? loadSurvivalOutlook(leagueId, weekOrPeriod, new Date(), { tonight: true }).catch(() => null) : Promise.resolve(null),
    // The league's calendar week (the native runner moves it with the sport). It differs from
    // `weekOrPeriod` before chops start: a league that drafted mid-week, or whose commissioner set a later
    // first chop, plays weeks that do not count, and a surface must be able to say so.
    resolveGuillotineCalendarWeek(leagueId).catch(() => null),
    // How many teams this week chops, before anyone scores and in a no-chop week too (chopWatchLoad.ts).
    weekParam ? Promise.resolve(null) : loadChopPlan(leagueId, weekOrPeriod).catch(() => null),
    // First-come leagues have no waiver run, so their chopped players are free agents at once.
    isFirstComeLeague(leagueId),
  ])
  // 🛑 The week being played with no live line (before the first score, or a no-chop week): the summary's
  // own tiers rank LAST week's season totals with one team always in the chop zone (getLiveDangerTiers), so
  // they would tell a team it is on the block in a week nobody can be chopped. List the field level instead.
  if (!weekParam && !watch && summary) (summary as { dangerTiers?: unknown[] }).dangerTiers = []
  // For the commissioner only: may they change the AF Commissioner guillotine rules? The SAME check
  // the chop-rules and league-rules saves enforce, so no page shows an editor the save will refuse.
  const canEditPaidRules = (await canCommissionerAct(leagueId, userId, 'view').catch(() => false))
    ? await leagueHasPaidGuillotineRules(leagueId)
    : null

  if (!summary) return NextResponse.json({ error: 'Summary not available' }, { status: 500 })

  // Who is in the field when there is no chop line yet (lib/guillotine/guillotineField.ts): after the draft
  // and before anyone scores, so no surface reads "no chop line" as "no season". Empty before the draft.
  const noLine = !(watch?.dangerTiers?.length) && !((summary as { dangerTiers?: unknown[] }).dangerTiers?.length)
  const field = noLine ? await loadGuillotineField(leagueId).catch(() => null) : null

  // "Who's next?" for chopped managers. Never fails the summary.
  const nextChopPick = await loadNextChopPickState(leagueId, myRosterId).catch(() => null)
  // Chopped managers' last words (lib/guillotine/lastWords.ts). Never fails the summary either.
  const lastWords = await loadLastWordsState(leagueId, myRosterId).catch(() => null)
  // Redemption (lib/guillotine/redemption.ts): who is in line to come back. Null when off. Never fails the summary.
  const redemption = await loadRedemptionView(leagueId, myRosterId).catch(() => null)
  // 2 in an MLB two-week league (lib/guillotine/eliminationPeriods.ts): the home's tiebreak copy says "last period".
  const leagueRow = await (async () => prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, sport: true, season: true, guillotineEndgame: true } }))().catch(() => null)
  const leagueSettings = leagueRow?.settings
  // The chop-night auction (lib/guillotine/chopAuctionRun.ts): a card while one runs, or for a day after. Null when off.
  const chopAuction = readChopAuctionRule(leagueSettings).enabled
    ? await import('@/lib/guillotine/chopAuctionRun').then((m) => m.loadChopAuctionCard(leagueId, leagueSettings)).catch(() => null)
    : null
  // This calendar week's bye day, if it opens with one (lib/guillotine/byeDay.ts): the Chop page says so on the day.
  const byeDayKey = leagueRow?.season && calendarWeek
    ? await guillotineByeDayKey({ leagueId, sport: leagueRow.sport, settings: leagueSettings, season: leagueRow.season, week: calendarWeek }).catch(() => null)
    : null
  // The award is the league's first run once the hold ends, so a later run time of the commissioner's is the time shown.
  const byeDayNextRun = byeDayKey
    ? await (async () => prisma.leagueWaiverState.findUnique({ where: { leagueId }, select: { nextRunAt: true } }))().catch(() => null)
    : null
  const periodWeeks = readPeriodWeeks(leagueSettings)
  // Wipeout (lib/guillotine/wipeout.ts): no team leaves, and the bottom N lose their rosters, N growing each period.
  const mode = readGuillotineMode(leagueSettings)
  // The week comes from the live line, else from this week's plan (before anyone scores). Nobody leaves a Wipeout
  // league, so the field is every team in it.
  const wipeWeek = watch?.week ?? chopPlan?.week ?? null
  const wipeCount =
    mode === 'wipeout' && wipeWeek != null && config
      ? // A week set to "no chop" wipes nobody (lib/guillotine/wipeoutRun.ts).
        advanced?.overrides[wipeWeek] === 0
        ? 0
        : wipesForPeriod(
          Math.max(1, wipeoutPeriodIndex(wipeWeek, config.eliminationStartWeek, periodWeeks)),
          watch?.dangerTiers.length ?? (await countAliveTeams(leagueId).catch(() => 0)) ?? 0,
        )
      : null
  // Trades (lib/guillotine/guillotineTrades.ts): shown on the home so a manager knows before making an offer.
  const tradeRules = readGuillotineTrades(leagueSettings)
  const trades = tradeRules.tradesAllowed
    ? { ...tradeRules, teamsLeft: await countAliveTeams(leagueId).catch(() => null) }
    : { ...tradeRules, teamsLeft: null }

  return NextResponse.json({
    ...summary,
    nextChopPick,
    redemption,
    chopAuction,
    // `canRemove`: the commissioner can take one down. The POST checks again; this only draws the button.
    lastWords: lastWords ? { ...lastWords, canRemove: canEditPaidRules !== null } : null,
    ...(watch ? { dangerTiers: watch.dangerTiers } : {}),
    chopWatch: watch ? { live: true, week: watch.week, chopCount: wipeCount ?? watch.chopCount, chopLine: watch.chopLine } : null,
    chopPlan: chopPlan && wipeCount != null ? { ...chopPlan, chopCount: wipeCount } : chopPlan,
    myEscapes,
    myRosterId,
    ...(field ? { field } : {}),
    calendarWeek,
    byeDay: byeDayKey ? { date: byeDayKey, awardAt: byeDayAwardShownAt(byeDayKey, byeDayNextRun?.nextRunAt).toISOString() } : null,
    // A roto chop ranks categories, not points: a fantasy-point projection would forecast the wrong race (./rotoChop.ts).
    ...(wantOutlook ? { outlook: readChopScoring(leagueSettings) === 'roto' ? null : outlook } : {}),
    home: home && watch ? { ...home, scores: watch.scores } : home,
    config: config
      ? {
          eliminationStartWeek: config.eliminationStartWeek,
          eliminationEndWeek: config.eliminationEndWeek,
          teamsPerChop: config.teamsPerChop,
          tiebreakerOrder: config.tiebreakerOrder,
          dangerMarginPoints: config.dangerMarginPoints,
          // What happens, not what was saved (lib/guillotine/releaseTiming.ts).
          rosterReleaseTiming: firstCome ? 'immediate' : config.rosterReleaseTiming,
          // The league's own wait, capped when a bye day follows the chop, as the weekly driver runs it.
          statCorrectionHours: byeDayEnabled(leagueSettings, leagueRow?.sport ?? config.sport)
            ? Math.min(config.statCorrectionHours ?? BYE_DAY_MAX_CORRECTION_HOURS, BYE_DAY_MAX_CORRECTION_HOURS)
            : config.statCorrectionHours,
          advanced,
          scheduleLines: advanced ? describeSchedule(advanced, config.teamsPerChop, config.eliminationStartWeek) : [],
          canEditPaidRules,
          periodWeeks,
          trades,
          // From this week chopped players skip waivers (lib/guillotine/freeAgencyFromWeek.ts); null = never.
          freeAgencyFromWeek: readFreeAgencyFromWeek(leagueSettings),
          // Which end of the Chop page's list the chop zone sits at (lib/guillotine/chopListOrder.ts).
          chopListOrder: readChopListOrder(leagueSettings),
          // 'roto': the scores on the Chop page are roto totals for the period (lib/guillotine/rotoChop.ts).
          chopScoring: readChopScoring(leagueSettings),
          // 'wipeout': the bottom teams lose their rosters but stay in (lib/guillotine/wipeout.ts).
          mode,
          // Best ball: lineups set themselves, so the Chop page offers no "Set lineup" (guillotineBestBall.ts).
          bestBall: readGuillotineBestBall(leagueSettings),
          // A sport whose players play several games a week (lib/guillotine/sportConfig.ts): the Chop page then
          // flags rivals near the line with more games left than the viewer.
          dailyGames: getGuillotineSportConfig(String(config.sport))?.dailyGames === true,
          // Daily lineups (lib/redraft/dailyLineups.ts): the Chop page then shows "What you need tonight" on game days.
          dailyLineups: isDailyLineupScoringEnabled(leagueSettings, leagueRow?.sport ?? config.sport),
          // For the "How this league works" walkthrough (lib/guillotine/walkthroughModel.ts): the league's own rules.
          endgame: leagueRow ? resolveGuillotineEndgame(leagueRow).format : null,
          faabOnChop: readFaabOnChop(leagueSettings),
          faabOnChopPercent: readFaabOnChopPercent(leagueSettings),
          byeDay: byeDayEnabled(leagueSettings, leagueRow?.sport ?? config.sport),
          rotoCategories: readChopScoring(leagueSettings) === 'roto' ? rotoChopCategoryLabels(leagueSettings, leagueRow?.sport ?? config.sport) : [],
        }
      : null,
  })
}

const PICK_MESSAGES: Record<'not_chopped' | 'closed' | 'not_alive', { status: number; error: string }> = {
  not_chopped: { status: 403, error: 'Only a manager whose team has been chopped can pick.' },
  closed: { status: 409, error: 'That week has started, so picks for it are closed.' },
  not_alive: { status: 400, error: 'Pick a team that is still alive.' },
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })
  if (!(await canAccessLeagueDraft(leagueId, userId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!(await isGuillotineLeague(leagueId))) return NextResponse.json({ error: 'Not a Guilly league' }, { status: 404 })

  const body = (await req.json().catch(() => null)) as { action?: unknown; week?: unknown; rosterId?: unknown; key?: unknown; rosterIds?: unknown; chopInstead?: unknown; text?: unknown } | null
  // A chopped manager's last words (`{ action: 'last_words', text }`, lib/guillotine/lastWordsStore.ts).
  if (body?.action === 'last_words') {
    const viewerRosterId = await findViewerRosterId(leagueId, userId).catch(() => null)
    const saved = await saveLastWords({ leagueId, viewerRosterId, userId, text: body.text })
    if (!saved.ok) return NextResponse.json({ error: saved.error, code: saved.code }, { status: saved.status })
    return NextResponse.json({ ok: true, lastWords: await loadLastWordsState(leagueId, viewerRosterId) })
  }
  // The commissioner takes a team's last words down (`{ action: 'remove_last_words', rosterId }`).
  if (body?.action === 'remove_last_words') {
    if (!(await canCommissionerAct(leagueId, userId, 'league'))) {
      return NextResponse.json({ error: 'Only the commissioner can remove last words.' }, { status: 403 })
    }
    const removed = await removeLastWords({ leagueId, rosterId: body.rosterId, userId })
    if (!removed.ok) return NextResponse.json({ error: removed.error }, { status: removed.status })
    return NextResponse.json({ ok: true, lastWords: await loadLastWordsState(leagueId, await findViewerRosterId(leagueId, userId).catch(() => null)) })
  }
  // A bid in the chop-night auction (`{ action: 'chop_auction_bid', playerId, amount, dropPlayerId? }`).
  if (body?.action === 'chop_auction_bid') {
    const b = body as { playerId?: unknown; amount?: unknown; dropPlayerId?: unknown }
    const { placeChopAuctionBid } = await import('@/lib/guillotine/chopAuctionRun')
    const placed = await placeChopAuctionBid({ leagueId, userId, playerId: b.playerId, amount: b.amount, dropPlayerId: b.dropPlayerId })
    if (!placed.ok) return NextResponse.json({ error: placed.error, code: placed.code }, { status: placed.status })
    return NextResponse.json({ ok: true, auction: placed.view })
  }
  // The commissioner picks who goes in a tied chop (`{ action: 'commissioner_tiebreak', key, rosterIds }`).
  if (body?.action === 'commissioner_tiebreak') {
    if (!(await canCommissionerAct(leagueId, userId, 'league'))) {
      return NextResponse.json({ error: 'Only the commissioner can decide a chop tie.' }, { status: 403 })
    }
    const decided = await decideCommissionerTiebreak({ leagueId, userId, key: body.key, rosterIds: body.rosterIds })
    if (!decided.ok) return NextResponse.json({ error: decided.error }, { status: decided.status })
    return NextResponse.json({ ok: true, ties: await loadCommissionerTiebreaks(leagueId) })
  }
  // The commissioner undoes the latest chop (`{ action: 'undo_chop', week, chopInstead? }`).
  if (body?.action === 'undo_chop') {
    if (!(await canCommissionerAct(leagueId, userId, 'league'))) {
      return NextResponse.json({ error: 'Only the commissioner can undo a chop.' }, { status: 403 })
    }
    const undone = await undoLatestChop({ leagueId, userId, week: body.week, chopInstead: body.chopInstead })
    if (!undone.ok) return NextResponse.json({ error: undone.error, blockers: undone.blockers ?? [] }, { status: undone.status })
    return NextResponse.json({ ...undone, undo: await loadChopUndoState(leagueId) })
  }
  const isPick = body?.action === 'next_chop_pick' || body?.action === 'top_scorer_pick'
  if (!isPick || typeof body?.rosterId !== 'string' || !body.rosterId || !Number.isInteger(body.week)) {
    return NextResponse.json({ error: 'Send { action: "next_chop_pick" or "top_scorer_pick", week, rosterId }.' }, { status: 400 })
  }
  const viewerRosterId = await findViewerRosterId(leagueId, userId).catch(() => null)
  const pickInput = { leagueId, viewerRosterId, userId, week: body.week as number, pickedRosterId: body.rosterId }
  const saved = body.action === 'top_scorer_pick' ? await saveTopScorerPick(pickInput) : await saveNextChopPick(pickInput)
  if (!saved.ok) return NextResponse.json({ error: PICK_MESSAGES[saved.reason].error, code: saved.reason }, { status: PICK_MESSAGES[saved.reason].status })
  return NextResponse.json({ ok: true, nextChopPick: await loadNextChopPickState(leagueId, viewerRosterId) })
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  try {
    await assertCommissionerAccess(leagueId, userId, 'league')
  } catch {
    return NextResponse.json({ error: 'Only the commissioner can change the first chop week.' }, { status: 403 })
  }

  if (!(await isGuillotineLeague(leagueId))) {
    return NextResponse.json({ error: 'Not a Guilly league' }, { status: 404 })
  }
  // An imported league's chops and rules are its provider's (lib/guillotine/importedLeagueGuard.ts).
  const platformRow = await prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true } })
  if (platformRow && !isNativePlatform(platformRow.platform)) {
    return NextResponse.json(
      { error: `This league was imported, so its Guilly rules and chops are set on ${providerLabel(platformRow.platform)}.`, code: 'imported_league' },
      { status: 409 },
    )
  }

  const formatLocked = await formatRulesLockedResponse(leagueId)
  if (formatLocked) return formatLocked
  const body = (await req.json().catch(() => null)) as { eliminationStartWeek?: unknown; advanced?: unknown; rules?: unknown; rosterSchedule?: unknown } | null
  if (body && 'rosterSchedule' in body) {
    try {
      const saved = await saveRosterSchedule(leagueId, userId, body.rosterSchedule)
      if (!saved.ok) {
        const status = saved.error === 'not_entitled' ? 402 : saved.error === 'not_found' ? 404 : saved.error === 'busy' ? 409 : 400
        return NextResponse.json({ error: saved.message, code: saved.error }, { status })
      }
      await logFormatRulesChange({ leagueId, userId, format: 'guillotine', fields: ['rosterSchedule'] })
      return NextResponse.json({ ok: true, roster: saved.view })
    } catch (e) {
      console.error('[guillotine/summary PATCH rosterSchedule]', e instanceof Error ? e.message : 'unknown error')
      return NextResponse.json({ error: 'Could not save the roster changes' }, { status: 500 })
    }
  }
  if (body && 'rules' in body) {
    try {
      const before = await bestEffort(() => readGuillotineRules(leagueId, userId))
      const saved = await saveGuillotineRules(leagueId, userId, body.rules)
      if (!saved.ok) {
        return NextResponse.json({ error: saved.error, field: saved.field ?? null, fields: saved.fields ?? [] }, { status: saved.status })
      }
      // Before/after for the league home's "What changed" card (lib/league-rules-explainer).
      if (before) {
        await publishRuleChangesEvent({
          leagueId,
          actorUserId: userId,
          section: 'guillotine-rules',
          changes: diffRuleSnapshots(guillotineRulesSnapshot(before.rules), guillotineRulesSnapshot(saved.view.rules)),
        })
      }
      await logFormatRulesChange({ leagueId, userId, format: 'guillotine', fields: ['rules'] })
      return NextResponse.json({ ok: true, ...saved.view })
    } catch (e) {
      console.error('[guillotine/summary PATCH rules]', e instanceof Error ? e.message : 'unknown error')
      return NextResponse.json({ error: 'Could not save the league rules' }, { status: 500 })
    }
  }
  if (body && 'advanced' in body) {
    const before = await bestEffort(() => readGuillotineAdvanced(leagueId))
    const saved = await saveGuillotineAdvanced(leagueId, userId, body.advanced)
    if (!saved.ok) {
      const status = saved.error === 'not_entitled' ? 402 : saved.error === 'not_found' ? 404 : saved.error === 'faab_conflict' ? 409 : 400
      const message =
        saved.error === 'not_entitled'
          ? 'Chop schedules, immunity and FAAB after a chop are part of AF Commissioner.'
          : saved.error === 'bad_faab'
            ? `FAAB after a chop must be a whole dollar amount up to ${formatFaab(MAX_FAAB_AMOUNT)}.`
            : saved.error === 'bad_remaining'
              ? 'Each "teams left" rule needs its own number of teams, from 2 up, and up to 4 chops.'
              : saved.error === 'bad_bonus'
                ? `The top scorer's bonus must be a whole dollar amount up to ${formatFaab(MAX_FAAB_AMOUNT)}.`
            : ('message' in saved && saved.message) || saved.error
      return NextResponse.json({ error: message, code: saved.error }, { status })
    }
    if (before) {
      await publishRuleChangesEvent({
        leagueId,
        actorUserId: userId,
        section: 'guillotine-chop-rules',
        changes: diffRuleSnapshots(guillotineAdvancedSnapshot(before), guillotineAdvancedSnapshot(saved.value)),
      })
    }
    await logFormatRulesChange({ leagueId, userId, format: 'guillotine', fields: ['chopSchedule'] })
    const config = await getGuillotineConfig(leagueId)
    return NextResponse.json({ ok: true, advanced: saved.value, scheduleLines: config ? describeSchedule(saved.value, config.teamsPerChop, config.eliminationStartWeek) : [] })
  }
  if (!body || !('eliminationStartWeek' in body)) {
    return NextResponse.json({ error: 'eliminationStartWeek is required' }, { status: 400 })
  }

  try {
    const beforeConfig = await bestEffort(() => getGuillotineConfig(leagueId))
    const result = await updateGuillotineFirstChopWeek(leagueId, body.eliminationStartWeek)
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
    if (beforeConfig) {
      await publishRuleChangesEvent({
        leagueId,
        actorUserId: userId,
        section: 'guillotine-first-chop',
        changes: diffRuleSnapshots(
          { chopStartWeek: beforeConfig.eliminationStartWeek, chopEndWeek: beforeConfig.eliminationEndWeek ?? null },
          { chopStartWeek: result.eliminationStartWeek, chopEndWeek: result.eliminationEndWeek ?? null },
        ),
      })
    }
    await logFormatRulesChange({ leagueId, userId, format: 'guillotine', fields: ['eliminationStartWeek'] })
    return NextResponse.json({
      ok: true,
      config: {
        eliminationStartWeek: result.eliminationStartWeek,
        eliminationEndWeek: result.eliminationEndWeek,
      },
      // The opening double chops move with the first chop week, so the page shows the schedule as saved.
      ...(result.advanced ? { advanced: result.advanced } : {}),
    })
  } catch (e) {
    console.error('[guillotine/summary PATCH]', e)
    return NextResponse.json({ error: 'Could not save the first chop week' }, { status: 500 })
  }
}
