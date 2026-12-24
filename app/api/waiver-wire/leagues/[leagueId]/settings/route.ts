import { KOTH_FAAB_ONLY_CODE, KOTH_FAAB_ONLY_MESSAGE, kothRefusesWaiverType } from '@/lib/king-of-the-hill/waiverGuard'
import { requestedRosterIdFrom, resolveViewingRoster } from '@/lib/league/viewerTeams'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { getEffectiveLeagueWaiverSettings, upsertLeagueWaiverSettings } from "@/lib/waiver-wire"
import { faabBudgetRefusal, readFaabBudget } from "@/lib/waiver-wire/faabBudgetLimit"
import { buildWriteAuthorityEnvelope } from "@/lib/league/write-authority"
import { loadDailyTransactionPolicy } from "@/lib/waiver-wire/daily-schedule-gate"
import { loadWaiverPhasePolicy } from "@/lib/waiver-wire/season-phase-gate"
import { effectiveFaabRolloverRule, faabRolloverFamilyForLeague } from "@/lib/waiver-wire/faab-rollover"

export async function GET(_req: NextRequest, props: { params: Promise<{ leagueId: string }> }) {
  const params = await props.params
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const leagueId = params.leagueId
  // The team shown: the named one when the manager holds it, else their first (lib/league/viewerTeams.ts).
  const [league, viewing] = await Promise.all([
    (prisma as any).league.findFirst({ where: { id: leagueId }, select: { id: true, sport: true, leagueType: true, leagueVariant: true, userId: true, platform: true, isDynasty: true, settings: true } }),
    resolveViewingRoster(leagueId, userId, requestedRosterIdFrom(_req)),
  ])
  const rosterAsMember = viewing ? { id: viewing.rosterId } : null
  const hasAccess = league && (league.userId === userId || rosterAsMember)
  if (!hasAccess) return NextResponse.json({ error: "League not found" }, { status: 404 })

  const [settings, daily, phasePolicy] = await Promise.all([
    getEffectiveLeagueWaiverSettings(leagueId),
    loadDailyTransactionPolicy(leagueId).catch(() => null),
    loadWaiverPhasePolicy(leagueId, (rosterAsMember as { id?: string } | null)?.id ?? null).catch(() => null),
  ])
  const variant = (league as { leagueVariant?: string })?.leagueVariant ?? ""
  const formatType = (variant === "IDP" || variant === "DYNASTY_IDP" || variant === "idp") ? "IDP" : undefined
  return NextResponse.json({
    ...settings,
    sport: (league as { sport?: string })?.sport ?? null,
    formatType: formatType ?? undefined,
    // Today's mode under the per-day waiver schedule (null = no schedule). The page uses it to offer
    // an instant Add on a free-agent day, Sleeper-style, instead of the league type's claim flow.
    dailyPolicy: daily
      ? {
          mode: daily.policy.mode,
          claimsAllowed: daily.policy.claimsAllowed,
          immediateAddsAllowed: daily.policy.immediateAddsAllowed,
          immediateRefusal: daily.policy.immediateRefusal,
        }
      : null,
    // The season phase's rule for the viewer's team (lib/waiver-wire/season-phase-policy.ts), so the
    // page can say why a move is blocked before the server refuses it.
    phasePolicy,
    // The FAAB rollover rule a renewal applies when the commissioner has chosen none — keeper and dynasty
    // carry over, redraft resets (faabRolloverFamilyForLeague, lib/waiver-wire/faab-rollover.ts), the
    // same family the renew route applies, so the screens show what will happen.
    faabRolloverDefault: effectiveFaabRolloverRule(null, faabRolloverFamilyForLeague(league as { leagueType?: string | null; leagueVariant?: string | null; settings?: unknown; isDynasty?: boolean | null })),
    // Loaded with the rest of the waiver shell so the page can disclose SHADOW status before a
    // manager files a claim, not only in the toast afterwards.
    writeAuthority: buildWriteAuthorityEnvelope('waiver_claim', {
      platform: (league as { platform?: string })?.platform ?? null,
      settings: (league as { settings?: unknown })?.settings ?? null,
    }),
  })
}

export async function PUT(req: NextRequest, props: { params: Promise<{ leagueId: string }> }) {
  const params = await props.params
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const leagueId = params.leagueId
  // Waiver rules are league setup: the head commissioner, or a co-commissioner granted it
  // (lib/league/commissionerAccess.ts). This matched the league OWNER only, so a co-commissioner given league setup
  // was told the league did not exist (2026-11-16).
  const refused = await commissionerAccessResponse(leagueId, userId, "league")
  if (refused) return refused.status === 404 ? NextResponse.json({ error: "League not found" }, { status: 404 }) : refused
  const league = await (prisma as any).league.findFirst({
    where: { id: leagueId },
  })
  if (!league) return NextResponse.json({ error: "League not found" }, { status: 404 })

  const body = await req.json().catch(() => ({}))
  // A King of the Hill league stays on FAAB (lib/king-of-the-hill/waiverGuard.ts).
  if (kothRefusesWaiverType(league, body.waiverType)) {
    return NextResponse.json({ error: KOTH_FAAB_ONLY_MESSAGE, code: KOTH_FAAB_ONLY_CODE }, { status: 400 })
  }
  // The one FAAB budget limit (lib/waiver-wire/faabBudgetLimit.ts); this route passed the number straight through.
  let faabBudget = body.faabBudget
  if (faabBudget != null) {
    const budget = readFaabBudget(faabBudget)
    if (!budget.ok) return NextResponse.json({ error: faabBudgetRefusal() }, { status: 400 })
    faabBudget = budget.value
  }
  const settings = await upsertLeagueWaiverSettings(leagueId, {
    waiverType: body.waiverType,
    processingDayOfWeek: body.processingDayOfWeek,
    processingTimeUtc: body.processingTimeUtc,
    claimLimitPerPeriod: body.claimLimitPerPeriod,
    claimLimitPerWeek: body.claimLimitPerWeek,
    claimLimitPerRun: body.claimLimitPerRun,
    processingDays: body.processingDays,
    freeAgentWindowRules: body.freeAgentWindowRules,
    faabBudget,
    faabResetDate: body.faabResetDate,
    faabResetType: body.faabResetType,
    tiebreakRule: body.tiebreakRule,
    lockType: body.lockType,
    instantFaAfterClear: body.instantFaAfterClear,
    waiverEngineConfig: body.waiverEngineConfig,
    dropRestrictions: body.dropRestrictions,
    commissionerOverrideRules: body.commissionerOverrideRules,
  })
  return NextResponse.json(settings)
}
