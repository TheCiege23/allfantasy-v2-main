/**
 * Commissioner cap charges and credits (lib/salary-cap/CapAdjustmentService.ts).
 * POST { requestId, rosterId, amount, capYear, reason } books one; DELETE { adjustmentId } undoes it. Both are logged.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { commissionerAccessResponse } from '@/lib/league/commissionerAccess'
import { isSalaryCapLeague } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { addCapAdjustment, reverseCapAdjustment } from '@/lib/salary-cap/CapAdjustmentService'
import type { ContractMutationResult } from '@/lib/salary-cap/ContractMutationGuard'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ leagueId: string }> }

async function commissionerAction(
  req: NextRequest, ctx: Ctx, act: (leagueId: string, body: Record<string, unknown>, userId: string) => Promise<ContractMutationResult>,
) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  const refused = await commissionerAccessResponse(leagueId, userId, 'league')
  if (refused) return refused
  if (!(await isSalaryCapLeague(leagueId))) return NextResponse.json({ error: 'Not a salary cap league' }, { status: 404 })
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Send the change to make' }, { status: 400 })
  const result = await act(leagueId, body, userId)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status ?? 400 })
  // The change is saved; a failed alert must not report it as refused.
  const { syncOverCapAlerts } = await import('@/lib/salary-cap/capNotifications')
  await syncOverCapAlerts(leagueId).catch(error => console.warn('[salary-cap adjustment] over-cap alerts failed', error))
  return NextResponse.json({ ok: true })
}

export async function POST(req: NextRequest, ctx: Ctx) {
  return commissionerAction(req, ctx, (leagueId, body, userId) => addCapAdjustment(leagueId, {
    requestId: body.requestId, rosterId: body.rosterId, amount: body.amount, capYear: body.capYear, reason: body.reason,
  }, userId))
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  return commissionerAction(req, ctx, (leagueId, body, userId) => reverseCapAdjustment(leagueId, body.adjustmentId, userId))
}
