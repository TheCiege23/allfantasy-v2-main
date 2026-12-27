/**
 * GET/PATCH: Merged Devy / C2C league config. PROMPT 2/6.
 * Commissioner or league member can read; only commissioner can write.
 */

import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { isC2CLeague, getC2CConfig, upsertC2CConfig } from '@/lib/merged-devy-c2c/C2CLeagueConfig'
import { mirrorRookieDraftToDynasty,
  variantRookieRoundsRefusal, publishVariantConfigChange, readVariantConfigRules } from '@/lib/league-rules-explainer/variantConfigChange'
import { formatRulesLockedResponse, logFormatRulesChange } from '@/lib/league/formatRulesGuard'
import { applyTaxiSizeToRosterLayout, syncTaxiSize } from '@/lib/taxi/taxiSlotsSync'
import { faabBudgetRefusal, readFaabBudget } from '@/lib/waiver-wire/faabBudgetLimit'
import { prisma } from '@/lib/prisma'
import { campusSport } from '@/lib/c2c/campusLineup'
import { BASKETBALL_C2C_RULE, basketballC2CConflicts } from '@/lib/c2c/basketballC2CRules'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ leagueId: string }> }
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { leagueId } = await ctx.params
  if (!leagueId) return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 })

  const allowed = await canAccessLeagueDraft(leagueId, userId)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const isC2C = await isC2CLeague(leagueId)
  if (!isC2C) return NextResponse.json({ error: 'Not a C2C / Merged Devy league' }, { status: 404 })

  const config = await getC2CConfig(leagueId)
  if (!config) return NextResponse.json({ config: null })

  return NextResponse.json({
    config: {
      leagueId: config.leagueId,
      sport: config.sport,
      sportAdapterId: config.sportAdapterId,
      dynastyOnly: config.dynastyOnly,
      supportsMergedCollegeAndProAssets: config.supportsMergedCollegeAndProAssets,
      supportsCollegeScoring: config.supportsCollegeScoring,
      supportsBestBall: config.supportsBestBall,
      supportsSnakeDraft: config.supportsSnakeDraft,
      supportsLinearDraft: config.supportsLinearDraft,
      supportsTaxi: config.supportsTaxi,
      supportsFuturePicks: config.supportsFuturePicks,
      supportsTradeableCollegeAssets: config.supportsTradeableCollegeAssets,
      supportsTradeableCollegePicks: config.supportsTradeableCollegePicks,
      supportsTradeableRookiePicks: config.supportsTradeableRookiePicks,
      supportsPromotionRules: config.supportsPromotionRules,
      startupFormat: config.startupFormat,
      mergedStartupDraft: config.mergedStartupDraft,
      separateStartupCollegeDraft: config.separateStartupCollegeDraft,
      collegeRosterSize: config.collegeRosterSize,
      collegeActiveLineupSlots: config.collegeActiveLineupSlots,
      taxiSize: config.taxiSize,
      rookieDraftRounds: config.rookieDraftRounds,
      collegeDraftRounds: config.collegeDraftRounds,
      bestBallPro: config.bestBallPro,
      bestBallCollege: config.bestBallCollege,
      promotionTiming: config.promotionTiming,
      maxPromotionsPerYear: config.maxPromotionsPerYear,
      earlyDeclareBehavior: config.earlyDeclareBehavior,
      returnToSchoolHandling: config.returnToSchoolHandling,
      rookiePickTradeRules: config.rookiePickTradeRules,
      collegePickTradeRules: config.collegePickTradeRules,
      collegeScoringUntilDeadline: config.collegeScoringUntilDeadline,
      standingsModel: config.standingsModel,
      mergedRookieCollegeDraft: config.mergedRookieCollegeDraft,
      nflCollegeExcludeKDST: config.nflCollegeExcludeKDST,
      proLineupSlots: config.proLineupSlots,
      proBenchSize: config.proBenchSize,
      proIRSize: config.proIRSize,
      startupDraftType: config.startupDraftType,
      rookieDraftType: config.rookieDraftType,
      collegeDraftType: config.collegeDraftType,
      rookiePickOrderMethod: config.rookiePickOrderMethod,
      collegePickOrderMethod: config.collegePickOrderMethod,
      hybridProWeight: (config as any).hybridProWeight ?? 60,
      hybridPlayoffQualification: (config as any).hybridPlayoffQualification ?? 'weighted',
      hybridChampionshipTieBreaker: (config as any).hybridChampionshipTieBreaker ?? 'total_points',
      collegeFAEnabled: (config as any).collegeFAEnabled ?? false,
      collegeFAABSeparate: (config as any).collegeFAABSeparate ?? false,
      collegeFAABBudget: (config as any).collegeFAABBudget ?? null,
    },
  })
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

  const commissioner = await canCommissionerAct(leagueId, userId, 'league')
  if (!commissioner) return NextResponse.json({ error: 'Commissioner only' }, { status: 403 })

  const isC2C = await isC2CLeague(leagueId)
  if (!isC2C) return NextResponse.json({ error: 'Not a C2C / Merged Devy league' }, { status: 404 })
  const formatLocked = await formatRulesLockedResponse(leagueId)
  if (formatLocked) return formatLocked

  const body = await req.json().catch(() => ({}))
  if (body.standingsModel !== undefined && !['unified', 'separate', 'hybrid'].includes(body.standingsModel)) {
    return NextResponse.json({ error: 'Choose combined scoring, separate seasons, or weighted scoring.' }, { status: 400 })
  }
  if (body.hybridProWeight !== undefined && (typeof body.hybridProWeight !== 'number' || !Number.isFinite(body.hybridProWeight) || body.hybridProWeight < 0 || body.hybridProWeight > 100)) {
    return NextResponse.json({ error: 'Pro scoring weight must be between 0 and 100 percent.' }, { status: 400 })
  }
  const collegeBudget = body.collegeFAABBudget == null ? null : readFaabBudget(body.collegeFAABBudget)
  if (collegeBudget && !collegeBudget.ok) return NextResponse.json({ error: faabBudgetRefusal(0, 'The college FAAB budget') }, { status: 400 })
  const leagueRow = await prisma.league.findUnique({ where: { id: leagueId }, select: { leagueVariant: true, leagueType: true, sport: true } })
  if (leagueRow && campusSport(leagueRow) === 'basketball' && basketballC2CConflicts(body).length) {
    return NextResponse.json({ error: BASKETBALL_C2C_RULE, fields: basketballC2CConflicts(body) }, { status: 400 })
  }
  if (body.standingsModel !== undefined || body.hybridProWeight !== undefined) {
    const current = await getC2CConfig(leagueId)
    const changed = (body.standingsModel !== undefined && body.standingsModel !== current?.standingsModel) ||
      (body.hybridProWeight !== undefined && body.hybridProWeight !== current?.hybridProWeight)
    if (changed) {
      const season = await prisma.redraftSeason.findFirst({ where: { leagueId }, orderBy: { season: 'desc' }, select: { id: true, season: true } })
      if (season) {
        const [pro, college] = await Promise.all([
          prisma.redraftMatchup.count({ where: { seasonId: season.id, status: { in: ['active', 'final'] } } }),
          prisma.c2CCampusMatchup.count({ where: { campusSeason: { leagueId, season: season.season }, status: { in: ['active', 'final'] } } }),
        ])
        if (pro || college) return NextResponse.json({ error: 'Scoring is underway. Change the competition format before the next season starts.' }, { status: 409 })
      }
    }
  }
  // Fewer rookie rounds may not delete a pick someone traded for (variantRookieRoundsRefusal).
  const roundsRefusal = await variantRookieRoundsRefusal(leagueId, body)
  if (roundsRefusal) return NextResponse.json({ error: roundsRefusal, code: 'TRADED_PICKS_IN_REMOVED_ROUNDS' }, { status: 409 })
  // The popup's rookie-draft and taxi rules, before the write, for the "What changed" card.
  const rulesBefore = await readVariantConfigRules(leagueId)
  // The taxi size lineups are checked against is the roster layout's (lib/taxi/taxiSlotsSync.ts). First: it can refuse.
  const taxiRefusal = body.taxiSize !== undefined ? await applyTaxiSizeToRosterLayout(leagueId, body.taxiSize, userId) : null
  if (taxiRefusal) return NextResponse.json({ error: taxiRefusal }, { status: 400 })
  const updated = await upsertC2CConfig(leagueId, {
    ...(body.startupFormat !== undefined && { startupFormat: String(body.startupFormat) }),
    ...(body.mergedStartupDraft !== undefined && { mergedStartupDraft: Boolean(body.mergedStartupDraft) }),
    ...(body.separateStartupCollegeDraft !== undefined && { separateStartupCollegeDraft: Boolean(body.separateStartupCollegeDraft) }),
    ...(body.collegeRosterSize !== undefined && { collegeRosterSize: Number(body.collegeRosterSize) }),
    ...(body.collegeActiveLineupSlots !== undefined && { collegeActiveLineupSlots: body.collegeActiveLineupSlots }),
    ...(body.taxiSize !== undefined && { taxiSize: Number(body.taxiSize) }),
    ...(body.rookieDraftRounds !== undefined && { rookieDraftRounds: Number(body.rookieDraftRounds) }),
    ...(body.collegeDraftRounds !== undefined && { collegeDraftRounds: Number(body.collegeDraftRounds) }),
    ...(body.bestBallPro !== undefined && { bestBallPro: Boolean(body.bestBallPro) }),
    ...(body.bestBallCollege !== undefined && { bestBallCollege: Boolean(body.bestBallCollege) }),
    ...(body.promotionTiming !== undefined && { promotionTiming: String(body.promotionTiming) }),
    ...(body.maxPromotionsPerYear !== undefined && { maxPromotionsPerYear: body.maxPromotionsPerYear === null ? null : Number(body.maxPromotionsPerYear) }),
    ...(body.earlyDeclareBehavior !== undefined && { earlyDeclareBehavior: String(body.earlyDeclareBehavior) }),
    ...(body.returnToSchoolHandling !== undefined && { returnToSchoolHandling: String(body.returnToSchoolHandling) }),
    ...(body.rookiePickTradeRules !== undefined && { rookiePickTradeRules: String(body.rookiePickTradeRules) }),
    ...(body.collegePickTradeRules !== undefined && { collegePickTradeRules: String(body.collegePickTradeRules) }),
    ...(body.collegeScoringUntilDeadline !== undefined && { collegeScoringUntilDeadline: Boolean(body.collegeScoringUntilDeadline) }),
    ...(body.standingsModel !== undefined && { standingsModel: String(body.standingsModel) }),
    ...(body.mergedRookieCollegeDraft !== undefined && { mergedRookieCollegeDraft: Boolean(body.mergedRookieCollegeDraft) }),
    ...(body.nflCollegeExcludeKDST !== undefined && { nflCollegeExcludeKDST: Boolean(body.nflCollegeExcludeKDST) }),
    ...(body.proLineupSlots !== undefined && { proLineupSlots: body.proLineupSlots }),
    ...(body.proBenchSize !== undefined && { proBenchSize: Number(body.proBenchSize) }),
    ...(body.proIRSize !== undefined && { proIRSize: Number(body.proIRSize) }),
    ...(body.startupDraftType !== undefined && { startupDraftType: String(body.startupDraftType) }),
    ...(body.rookieDraftType !== undefined && { rookieDraftType: String(body.rookieDraftType) }),
    ...(body.collegeDraftType !== undefined && { collegeDraftType: String(body.collegeDraftType) }),
    ...(body.rookiePickOrderMethod !== undefined && { rookiePickOrderMethod: String(body.rookiePickOrderMethod) }),
    ...(body.collegePickOrderMethod !== undefined && { collegePickOrderMethod: String(body.collegePickOrderMethod) }),
    ...(body.hybridProWeight !== undefined && { hybridProWeight: Number(body.hybridProWeight) }),
    ...(body.hybridPlayoffQualification !== undefined && { hybridPlayoffQualification: String(body.hybridPlayoffQualification) }),
    ...(body.hybridChampionshipTieBreaker !== undefined && { hybridChampionshipTieBreaker: String(body.hybridChampionshipTieBreaker) }),
    ...(body.collegeFAEnabled !== undefined && { collegeFAEnabled: Boolean(body.collegeFAEnabled) }),
    ...(body.collegeFAABSeparate !== undefined && { collegeFAABSeparate: Boolean(body.collegeFAABSeparate) }),
    ...(body.collegeFAABBudget !== undefined && { collegeFAABBudget: collegeBudget?.ok ? collegeBudget.value : null }),
  })
  if (!updated) return NextResponse.json({ error: 'Update failed' }, { status: 500 })
  if (body.taxiSize !== undefined) await syncTaxiSize(leagueId, body.taxiSize)
  // The rookie draft is built from the dynasty config: its rounds and type go there too.
  await mirrorRookieDraftToDynasty(leagueId, body)
  await publishVariantConfigChange({ leagueId, actorUserId: userId, section: 'c2c', before: rulesBefore })
  await logFormatRulesChange({ leagueId, userId, format: 'c2c', fields: Object.keys(body) })
  return NextResponse.json({ ok: true, config: updated })
}
