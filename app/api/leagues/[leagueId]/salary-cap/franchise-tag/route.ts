/**
 * POST: Apply franchise tag (commissioner or owner). PROMPT 339.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { isSalaryCapLeague } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { ContractMutationRefused, requireOwnedSalaryContract } from '@/lib/salary-cap/ContractMutationGuard'
import { prisma } from '@/lib/prisma'
import { applyFranchiseTag, getFranchiseTagEligibility } from '@/lib/salary-cap/FranchiseTagService'
import { getOrCreateLedger } from '@/lib/salary-cap/CapCalculationService'
import { getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  if (!(await canAccessLeagueDraft(leagueId, userId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const contractId = req.nextUrl.searchParams.get('contractId')
  if (!contractId) return NextResponse.json({ error: 'Choose a contract to check' }, { status: 400 })
  try {
    const { contract, config } = await requireOwnedSalaryContract(prisma, leagueId, contractId, userId)
    const preview = await getFranchiseTagEligibility(leagueId, contract.rosterId, contractId)
    return NextResponse.json({ ...preview, capYear: (config.season ?? new Date().getFullYear()) + 1 })
  } catch (error) {
    if (error instanceof ContractMutationRefused) return NextResponse.json({ error: error.message }, { status: error.status })
    throw error
  }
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

  const allowed = await canAccessLeagueDraft(leagueId, userId)
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const isCap = await isSalaryCapLeague(leagueId)
  if (!isCap) return NextResponse.json({ error: 'Not a salary cap league' }, { status: 404 })

  const body = await req.json().catch(() => ({}))
  const contractId = body.contractId
  if (!contractId) return NextResponse.json({ error: 'Body must include contractId' }, { status: 400 })

  const result = await applyFranchiseTag(leagueId, String(contractId), userId)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status ?? 400 })

  const config = await getSalaryCapConfig(leagueId)
  if (config) {
    const contract = await prisma.playerContract.findUnique({ where: { id: contractId }, select: { rosterId: true } })
    if (contract) {
      const capYear = config.season ?? new Date().getFullYear()
      await getOrCreateLedger(config, contract.rosterId, capYear)
    }
  }
  return NextResponse.json({ ok: true })
}
