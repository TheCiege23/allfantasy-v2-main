import { formatRulesLockedResponse, logFormatRulesChange } from '@/lib/league/formatRulesGuard'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { validateCapPatch } from '@/lib/salary-cap/configPatch'
import { prisma } from '@/lib/prisma'
import { upsertSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
/**
 * GET: Salary Cap league config. Returns 404 when not a salary cap league. PROMPT 339.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { isSalaryCapLeague, getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'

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
  })
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  if (!await canCommissionerAct(leagueId, userId, 'league')) return NextResponse.json({ error: 'Commissioner access required.' }, { status: 403 })
  const locked = await formatRulesLockedResponse(leagueId)
  if (locked) return locked
  const body: unknown = await req.json().catch(() => null)
  try {
    const response = await prisma.$transaction(async tx => {
      const current = await getSalaryCapConfig(leagueId, tx)
      if (!current) return NextResponse.json({ error: 'Salary Cap league not found.' }, { status: 404 })
      let patch
      try { patch = validateCapPatch(current, body) } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 })
      }
      const saved = await upsertSalaryCapConfig(leagueId, current.configId ? patch : { ...current, ...patch }, tx)
      if (!saved) throw Error('Unable to save rules')
      await tx.salaryCapEventLog.create({ data: { leagueId, configId: saved.configId, eventType: 'rules_updated',
        metadata: { actorUserId: userId, fields: Object.keys(patch) } } })
      return NextResponse.json({ ok: true })
    }, { isolationLevel: 'Serializable' })
    if (response.ok && body && typeof body === 'object') {
      await logFormatRulesChange({ leagueId, userId, format: 'salary_cap', fields: Object.keys(body) })
    }
    return response
  } catch (e) {
    if ((e as { code?: string }).code === 'P2034') return NextResponse.json({ error: 'Rules changed. Refresh and try again.' }, { status: 409 })
    throw e
  }
}
