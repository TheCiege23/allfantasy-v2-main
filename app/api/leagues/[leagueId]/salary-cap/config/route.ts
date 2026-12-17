/**
 * GET: Salary Cap league config. Returns 404 when not a salary cap league. PROMPT 339.
 * PATCH: the commissioner changes the league's cap rules after creation (lib/salary-cap/configPatch.ts).
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { isSalaryCapLeague, getSalaryCapConfig, upsertSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { parseSalaryCapRulesPatch } from '@/lib/salary-cap/configPatch'
import { DEFAULT_DEAD_MONEY_CURRENT_PERCENT, DEFAULT_PRACTICE_SQUAD_CAP_PERCENT, DEFAULT_PRACTICE_SQUAD_DEAD_PERCENT, tenderConfigFields } from '@/lib/salary-cap/contractTerms'

export const dynamic = 'force-dynamic'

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

  const isCap = await isSalaryCapLeague(leagueId)
  if (!isCap) return NextResponse.json({ error: 'Not a salary cap league' }, { status: 404 })

  const config = await getSalaryCapConfig(leagueId)
  if (!config) return NextResponse.json({ error: 'Config not found' }, { status: 500 })

  return NextResponse.json({
    leagueId: config.leagueId,
    mode: config.mode,
    startupCap: config.startupCap,
    capGrowthPercent: config.capGrowthPercent,
    contractMinYears: config.contractMinYears,
    contractMaxYears: config.contractMaxYears,
    rookieContractYears: config.rookieContractYears,
    minimumSalary: config.minimumSalary,
    deadMoneyEnabled: config.deadMoneyEnabled,
    deadMoneyPercentPerYear: config.deadMoneyPercentPerYear,
    rolloverEnabled: config.rolloverEnabled,
    rolloverMax: config.rolloverMax,
    capFloorEnabled: config.capFloorEnabled,
    capFloorAmount: config.capFloorAmount,
    extensionsEnabled: config.extensionsEnabled,
    franchiseTagEnabled: config.franchiseTagEnabled,
    rookieOptionEnabled: config.rookieOptionEnabled,
    startupDraftType: config.startupDraftType,
    futureDraftType: config.futureDraftType,
    auctionHoldback: config.auctionHoldback,
    weightedLotteryEnabled: config.weightedLotteryEnabled,
    lotteryOddsConfig: config.lotteryOddsConfig,
    compPickEnabled: config.compPickEnabled,
    compPickFormula: config.compPickFormula,
    offseasonPhase: config.offseasonPhase,
    offseasonPhaseEndsAt: config.offseasonPhaseEndsAt,
    bidDiscountPercentPerYear: config.bidDiscountPercentPerYear ?? 0,
    practiceSquadCapPercent: config.practiceSquadCapPercent ?? DEFAULT_PRACTICE_SQUAD_CAP_PERCENT,
    deadMoneyCurrentPercent: config.deadMoneyCurrentPercent ?? DEFAULT_DEAD_MONEY_CURRENT_PERCENT,
    practiceSquadDeadPercent: config.practiceSquadDeadPercent ?? DEFAULT_PRACTICE_SQUAD_DEAD_PERCENT,
    holdbackUntilDraftsFinish: config.holdbackUntilDraftsFinish ?? false,
    extensionWindowEndsAt: config.extensionWindowEndsAt ?? null,
    ...tenderConfigFields(config),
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

  const refused = await commissionerAccessResponse(leagueId, userId, 'league')
  if (refused) return refused

  if (!(await isSalaryCapLeague(leagueId))) return NextResponse.json({ error: 'Not a salary cap league' }, { status: 404 })
  const config = await getSalaryCapConfig(leagueId)
  if (!config) return NextResponse.json({ error: 'Config not found' }, { status: 500 })

  const body = await req.json().catch(() => null)
  const parsed = parseSalaryCapRulesPatch(body, {
    ...config,
    capFloorAmount: config.capFloorAmount ?? null,
  })
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (!Object.keys(parsed.patch).length) return NextResponse.json({ ok: true, changed: [] })

  await upsertSalaryCapConfig(leagueId, parsed.patch)
  // A lower cap (or a dead-money change) can put a team over: tell its manager now, not tomorrow.
  const { syncOverCapAlerts } = await import('@/lib/salary-cap/capNotifications')
  await syncOverCapAlerts(leagueId).catch((error) => console.warn('[salary-cap config] over-cap alerts failed', error))
  return NextResponse.json({ ok: true, changed: Object.keys(parsed.patch) })
}
