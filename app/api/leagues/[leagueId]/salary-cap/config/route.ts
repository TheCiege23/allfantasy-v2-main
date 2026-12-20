import { prisma } from '@/lib/prisma'
import { retentionLimit, rosterFundingProblem } from '@/lib/salary-cap/financialPolicy'
import { getOrCreateLedger, getEffectiveCap } from '@/lib/salary-cap/CapCalculationService'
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
    retentionAllowance: config.retentionAllowance ?? 0,
      retentionDeadline: config.retentionDeadline?.toISOString() ?? null,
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

  try {
    await prisma.$transaction(async tx => {
      const current = await getSalaryCapConfig(leagueId, tx)
      if (!current) throw new Error('Missing cap configuration.')
      const verified = parseSalaryCapRulesPatch(body, { ...current, capFloorAmount: current.capFloorAmount ?? null })
      if (!verified.ok) throw new Error(verified.error)
      if (current.season && (verified.patch.startupCap != null || verified.patch.capGrowthPercent != null)) {
        const saved = await tx.league.findUniqueOrThrow({ where: { id: leagueId }, select: { settings: true } })
        const previous = current.capHistory ?? [{ year: current.capStartYear ?? current.season, base: current.startupCap, growth: current.capGrowthPercent }]
        const capPolicyHistory = [...previous.filter(p => p.year < current.season!), {
          year: current.season, base: verified.patch.startupCap ?? getEffectiveCap(current, current.season, 0),
          growth: verified.patch.capGrowthPercent ?? current.capGrowthPercent,
        }]
        await tx.league.update({ where: { id: leagueId }, data: { settings: { ...(saved.settings as object), capPolicyHistory } } })
      }
      const next = await upsertSalaryCapConfig(leagueId, verified.patch, tx)
      if (!next?.configId || !next.season) throw new Error('Missing season or salary rules.')
      const league = await tx.league.findUniqueOrThrow({ where: { id: leagueId }, select: { lifecycleState: true } })
      const draft = await tx.draftSession.findFirst({ where: { leagueId }, orderBy: { createdAt: 'desc' }, select: { rounds: true, status: true } })
      const offseason = ['completed', 'offseason'].includes(String(league.lifecycleState))
      if (draft && ['in_progress','paused'].includes(draft.status)) throw new Error('Finish the active draft before changing contract rules.')
      const impossible = rosterFundingProblem(next.startupCap, next.auctionHoldback, draft?.rounds ?? 0, next.minimumSalary)
      if (impossible) throw new Error(impossible)
      const rosters = await tx.roster.findMany({ where: { leagueId }, select: { id: true } })
      const { pickReserves } = await import('@/lib/salary-cap/pickReserves')
      const reserves = await pickReserves(tx, next, rosters.map(team => team.id))
      const contracts = await tx.playerContract.findMany({ where: { leagueId }, select: { yearSigned: true, yearsTotal: true } })
      const last = Math.max(next.season + 1, ...reserves.map(r => r.year), ...contracts.map(c => c.yearSigned + c.yearsTotal - 1))
      if (last - next.season > 50) throw new Error('Review invalid contract dates before editing rules.')
      for (const team of rosters) for (let year = next.season; year <= last; year++) {
        const row = await getOrCreateLedger(next, team.id, year, tx)
        const cap = getEffectiveCap(next, year, row.rolloverUsed)
        const limit = retentionLimit(cap, next.retentionAllowance ?? 0, offseason && year === next.season, next.retentionDeadline ?? null)
        const reserved = reserves.find(r => r.year === year && r.rosterId === team.id)?.amount ?? 0
        if (reserved && row.totalCapHit + row.deadMoneyHit + reserved > cap)
          throw new Error('Team ' + team.id + ' cannot cover its rookie picks in ' + year)
        if (row.totalCapHit + row.deadMoneyHit > limit) throw new Error('Team ' + team.id + ' exceeds the ' + year + ' limit by $' + (row.totalCapHit + row.deadMoneyHit - limit))
      }
      await tx.salaryCapEventLog.create({ data: { leagueId, configId: next.configId, eventType: 'rules_changed',
        metadata: { actorUserId: userId, season: next.season, changes: JSON.parse(JSON.stringify(verified.patch)) } } })
    }, { isolationLevel: 'Serializable', timeout: 30000 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error && !('code' in err) ? err.message : 'Could not save rules. Refresh the cap sheet and retry.' }, { status: 409 })
  }
  // A lower cap (or a dead-money change) can put a team over: tell its manager now, not tomorrow.
  const { syncOverCapAlerts } = await import('@/lib/salary-cap/capNotifications')
  await syncOverCapAlerts(leagueId).catch((error) => console.warn('[salary-cap config] over-cap alerts failed', error))
  return NextResponse.json({ ok: true, changed: Object.keys(parsed.patch) })
}
