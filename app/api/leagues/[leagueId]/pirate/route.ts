import { isPirateNativeBaseFormat } from '@/lib/pirate/creation'
import { normalizeBestBallSettings } from '@/lib/bestball/rules'
import { mapKeeperCreationFromWizard } from '@/lib/keeper/mapKeeperCreationFromWizard'
import { structuralPatchRefusal } from '@/lib/league/structuralSettingsLock'
import { pirateCommissionerPlan, readPirateCommissionerReport } from '@/lib/pirate/commissionerReport'
import { NextResponse, type NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLeagueMembership } from '@/lib/league-access'
import { assertLeagueCommissioner } from '@/lib/league/league-access'
import { prisma } from '@/lib/prisma'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { getPirateDashboard, piratePlayoffStealsStart, readPiratePlayoffNote, readPirateWeekAction, readPirateRosterProtections, seedPirateClaims } from '@/lib/pirate/service'
import { isPirateClaimTiming, isPirateLeague, isPirateProtectionLimit, isPirateTradePolicy, PIRATE_COOLDOWN_CEILING, PIRATE_MAX_STEALS_CEILING, readPirateRules } from '@/lib/pirate/rules'
import { formatRulesLockedResponse, logFormatRulesChange } from '@/lib/league/formatRulesGuard'

export const dynamic = 'force-dynamic'

async function userId() {
  const session = (await getServerSession(authOptions as never)) as { user?: { id?: string } } | null
  return session?.user?.id ?? null
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const actor = await userId()
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  const access = await resolveLeagueMembership(leagueId, actor)
  if (!access.ok) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  try {
    const view = req.nextUrl.searchParams.get('view')
    if (view === 'roster_protections') {
      const rawWeek = req.nextUrl.searchParams.get('week')
      const week = rawWeek === null ? null : Number(rawWeek)
      if (week !== null && (!Number.isSafeInteger(week) || week < 1)) return NextResponse.json({ error: 'Invalid week' }, { status: 400 })
      return NextResponse.json(await readPirateRosterProtections(leagueId, actor, week))
    }
    if (view === 'commissioner_report') {
      const gate = await assertLeagueCommissioner(leagueId, actor, 'league')
      if (!gate.ok) return NextResponse.json({ error: 'Commissioner access required.' }, { status: gate.status })
      if (!isPirateLeague(gate.league)) return NextResponse.json({ error: 'Pirate League not found.' }, { status: 404 })
      if (!await pirateCommissionerPlan(prisma, actor)) return NextResponse.json({ error: 'AF Commissioner is required for Pirate reports.' }, { status: 403 })
      const requested = req.nextUrl.searchParams.get('protections')
      const limit = requested == null ? readPirateRules(gate.league.settings).protectionLimit : Number(requested)
      if (requested != null && !isPirateProtectionLimit(limit)) {
        return NextResponse.json({ error: 'Choose 2 to 5 protections to preview.' }, { status: 400 })
      }
      return NextResponse.json(await readPirateCommissionerReport(prisma, leagueId, limit))
    }
    if (view === 'week') {
      const league = await prisma.league.findUnique({
        where: { id: leagueId }, select: { season: true, leagueType: true, leagueVariant: true },
      })
      if (!league || !isPirateLeague(league)) return NextResponse.json({ error: 'Pirate League not found.' }, { status: 404 })
      const [previousChampion, crowned, action] = await Promise.all([
        prisma.leagueSeason.findFirst({
          where: { leagueId, championName: { not: null }, ...(league.season ? { season: { lt: league.season } } : {}) },
          orderBy: { season: 'desc' }, select: { season: true, championName: true },
        }),
        // This season's champion, on record as soon as the title game has a winner (recordTitleWinnerOnceDecided).
        // The Deck only ever named a past season's, so a finished season crowned nobody here until renewal.
        league.season
          ? prisma.leagueChampionship.findUnique({
              where: { leagueId_season: { leagueId, season: league.season } }, select: { season: true, teamName: true },
            })
          : null,
        readPirateWeekAction(leagueId, actor),
      ])
      const champion = crowned?.teamName ? { season: crowned.season, championName: crowned.teamName } : null
      return NextResponse.json({ previousChampion, champion, action })
    }
    if (view === 'rules') {
      const league = await prisma.league.findUnique({
        where: { id: leagueId },
        select: { leagueType: true, leagueVariant: true, settings: true, lifecycleState: true },
      })
      if (!league || !isPirateLeague(league)) return NextResponse.json({ error: 'Pirate League not found.' }, { status: 404 })
      const rules = readPirateRules(league.settings)
      return NextResponse.json({
        rules,
        playoffStealsNote: rules.playoffClaimsFrom ? await readPiratePlayoffNote(leagueId, rules) : null,
        ...(league.lifecycleState ? {
          baseFormat: isPirateNativeBaseFormat(league.leagueType) ? league.leagueType : 'redraft',
          canChangeBase: league.lifecycleState === 'setup',
        } : {}),
      })
    }
    await seedPirateClaims(leagueId)
    return NextResponse.json(await getPirateDashboard(leagueId, actor))
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Pirate League unavailable' }, { status: 400 })
  }
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const actor = await userId()
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  const gate = await assertLeagueCommissioner(leagueId, actor, 'league')
  if (!gate.ok) return NextResponse.json({ error: 'Forbidden' }, { status: gate.status })
  if (!isPirateLeague(gate.league)) return NextResponse.json({ error: 'Not a Pirate League' }, { status: 400 })
  const formatLocked = await formatRulesLockedResponse(leagueId)
  if (formatLocked) return formatLocked
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const current = readPirateRules(gate.league.settings)
  const protectionLimit = body.protectionLimit == null ? current.protectionLimit : Number(body.protectionLimit)
  const claimHours = body.claimHours == null ? current.claimHours : Number(body.claimHours)
  const selectionHours = body.selectionHours == null ? current.selectionHours : Number(body.selectionHours)
  const overflowGraceHours = body.overflowGraceHours == null ? current.overflowGraceHours : Number(body.overflowGraceHours)
  const maxStealsPerSeason = body.maxStealsPerSeason == null ? current.maxStealsPerSeason : Number(body.maxStealsPerSeason)
  const stealCooldownWeeks = body.stealCooldownWeeks == null ? current.stealCooldownWeeks : Number(body.stealCooldownWeeks)
  if (!isPirateProtectionLimit(protectionLimit, current.protectionLimit) ||
      !Number.isInteger(maxStealsPerSeason) || maxStealsPerSeason < 0 || maxStealsPerSeason > PIRATE_MAX_STEALS_CEILING ||
      !Number.isInteger(stealCooldownWeeks) || stealCooldownWeeks < 0 || stealCooldownWeeks > PIRATE_COOLDOWN_CEILING ||
      !Number.isInteger(claimHours) || claimHours < 1 || claimHours > 72 ||
      !Number.isInteger(selectionHours) || selectionHours < 1 || selectionHours > 72 ||
      !Number.isInteger(overflowGraceHours) || overflowGraceHours < 0 || overflowGraceHours > 72 ||
      (body.playoffClaims != null && typeof body.playoffClaims !== 'boolean') ||
      (body.tradePolicy != null && !isPirateTradePolicy(body.tradePolicy)) ||
      (body.claimTiming != null && !isPirateClaimTiming(body.claimTiming)) ||
      ['exchangeRequiresConsent', 'forfeitIllegalLineup', 'keepLastWeekLocks', 'autoReverseCorrections', 'standingsLocks', 'recoveryProtection', 'stolenPlayersCanBeKept', 'weeklyCommissionerSummary'].some((field) => body[field] != null && typeof body[field] !== 'boolean')) {
    return NextResponse.json({ error: 'Invalid Pirate League settings' }, { status: 400 })
  }
  if (body.weeklyCommissionerSummary === true && !current.weeklyCommissionerSummary &&
      !await pirateCommissionerPlan(prisma, actor)) {
    return NextResponse.json({ error: 'AF Commissioner is required for weekly Pirate summaries.' }, { status: 403 })
  }
  // Turning a balance rule on, or tightening it, is AF Commissioner. Loosening one or turning it off never is.
  const addsBalanceRule = (body.standingsLocks === true && !current.standingsLocks)
    || (maxStealsPerSeason > 0 && maxStealsPerSeason !== current.maxStealsPerSeason)
    || (stealCooldownWeeks > 0 && stealCooldownWeeks !== current.stealCooldownWeeks)
  if (addsBalanceRule && !await pirateCommissionerPlan(prisma, actor)) {
    return NextResponse.json({ error: 'AF Commissioner is required for the rules that keep teams even.' }, { status: 403 })
  }
  const settings = gate.league.settings && typeof gate.league.settings === 'object' && !Array.isArray(gate.league.settings)
    ? gate.league.settings as Record<string, unknown> : {}
  const conceptRules = settings.conceptRules && typeof settings.conceptRules === 'object' && !Array.isArray(settings.conceptRules)
    ? settings.conceptRules as Record<string, unknown> : {}
  const extensions = conceptRules.extensions && typeof conceptRules.extensions === 'object' && !Array.isArray(conceptRules.extensions)
    ? conceptRules.extensions as Record<string, unknown> : {}
  // While playoff steals are off, locks are closed. Switched on mid-playoffs, they start with the next round nobody
  // has begun, so every team can set locks first. The server decides where that is; a request cannot name it.
  const playoffClaims = typeof body.playoffClaims === 'boolean' ? body.playoffClaims : current.playoffClaims
  const switchedOn = playoffClaims && !current.playoffClaims
  const pirate = {
    protectionLimit, claimHours, selectionHours, overflowGraceHours, maxStealsPerSeason, stealCooldownWeeks,
    exchangeRequiresConsent: typeof body.exchangeRequiresConsent === 'boolean' ? body.exchangeRequiresConsent : current.exchangeRequiresConsent,
    playoffClaims,
    playoffClaimsFrom: switchedOn ? await piratePlayoffStealsStart(leagueId) : playoffClaims ? current.playoffClaimsFrom : null,
    tradePolicy: isPirateTradePolicy(body.tradePolicy) ? body.tradePolicy : current.tradePolicy,
    claimTiming: isPirateClaimTiming(body.claimTiming) ? body.claimTiming : current.claimTiming,
    recoveryProtection: typeof body.recoveryProtection === 'boolean' ? body.recoveryProtection : current.recoveryProtection,
    stolenPlayersCanBeKept: typeof body.stolenPlayersCanBeKept === 'boolean' ? body.stolenPlayersCanBeKept : current.stolenPlayersCanBeKept,
    weeklyCommissionerSummary: typeof body.weeklyCommissionerSummary === 'boolean' ? body.weeklyCommissionerSummary : current.weeklyCommissionerSummary,
    forfeitIllegalLineup: typeof body.forfeitIllegalLineup === 'boolean' ? body.forfeitIllegalLineup : current.forfeitIllegalLineup,
    keepLastWeekLocks: typeof body.keepLastWeekLocks === 'boolean' ? body.keepLastWeekLocks : current.keepLastWeekLocks,
    autoReverseCorrections: typeof body.autoReverseCorrections === 'boolean' ? body.autoReverseCorrections : current.autoReverseCorrections,
    standingsLocks: typeof body.standingsLocks === 'boolean' ? body.standingsLocks : current.standingsLocks,
  }
  const previousBase = isPirateNativeBaseFormat(gate.league.leagueType) ? gate.league.leagueType : 'redraft'
  if (body.baseFormat != null && !isPirateNativeBaseFormat(body.baseFormat)) {
    return NextResponse.json({ error: 'Choose Pirate Redraft, Best Ball, or Keeper.' }, { status: 400 })
  }
  const baseFormat = isPirateNativeBaseFormat(body.baseFormat) ? body.baseFormat : previousBase
  const revised = { ...settings, conceptRules: { ...conceptRules, extensions: { ...extensions, pirate } } }
  if (baseFormat !== previousBase) {
    const leagueType = baseFormat === 'redraft' ? 'pirate' : baseFormat
    const locked = await structuralPatchRefusal(leagueId, { leagueType }, gate.league)
    if (locked) return NextResponse.json({ error: 'Pirate format can change before the first draft starts.' }, { status: 409 })
    const draft = await prisma.draftSession.findFirst({ where: { leagueId }, orderBy: { createdAt: 'desc' }, select: { draftType: true } })
    const draftType = draft?.draftType ?? 'snake'
    const keeper = baseFormat === 'keeper'
      ? mapKeeperCreationFromWizard({ draftType, sport: gate.league.sport, settings: revised })
      : null
    const bestBall = baseFormat === 'best_ball' ? normalizeBestBallSettings({
      sport: gate.league.sport, teamCount: gate.league.leagueSize ?? 12, draftType, newLeague: true,
      conceptSetup: { bestBall: {
        scoringPeriod: 'weekly', matchupFormat: 'h2h', playoffFormat: 'bracket', contestStructure: 'season_long',
        tradesEnabled: true, waiversEnabled: true, tournamentEnabled: false,
      } },
    }) : null
    const setup = settings.conceptSetup && typeof settings.conceptSetup === 'object' && !Array.isArray(settings.conceptSetup)
      ? settings.conceptSetup as Record<string, unknown> : {}
    const stored = { ...revised, leagueType, best_ball_settings: bestBall,
      conceptSetup: { ...setup, pirate: { ...pirate, baseFormat } } }
    await prisma.$transaction(async (tx) => {
      await tx.league.update({
        where: { id: leagueId },
        data: { ...(keeper?.league ?? { keeperCount: 0 }), leagueType, bestBallMode: Boolean(bestBall),
          bestBallVariant: bestBall ? 'standard' : null, bbScoringPeriod: bestBall?.scoringPeriod ?? null,
          bbMatchupFormat: bestBall?.matchupFormat ?? null, bbTradesEnabled: bestBall?.tradesEnabled,
          bbWaiversEnabled: bestBall?.waiversEnabled, bbFaEnabled: bestBall?.waiversEnabled,
          leagueVariant: 'pirate', settings: stored as Prisma.InputJsonValue },
      })
      await tx.draftSession.updateMany({ where: { leagueId, status: { in: ['pre_draft', 'configuring', 'configured'] } },
        data: { keeperConfig: keeper ? toPrismaJsonInput(keeper.draftKeeperConfig) : Prisma.DbNull },
      })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  } else {
    await prisma.league.update({ where: { id: leagueId }, data: { settings: revised as Prisma.InputJsonValue } })
  }
  await logFormatRulesChange({ leagueId, userId: actor, format: 'pirate', fields: Object.keys(body).filter((k) => (k in pirate && k !== 'playoffClaimsFrom') || k === 'baseFormat') })
  return NextResponse.json({ rules: pirate, baseFormat, canChangeBase: gate.league.lifecycleState === 'setup',
    playoffStealsNote: pirate.playoffClaimsFrom ? await readPiratePlayoffNote(leagueId, pirate) : null })
}
