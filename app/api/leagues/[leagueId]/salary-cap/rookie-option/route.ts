/** POST: keep a drafted rookie one more season (contract owner or commissioner). Body: { contractId }. */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { isSalaryCapLeague } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { applyRookieOption } from '@/lib/salary-cap/RookieOptionService'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  if (!(await canAccessLeagueDraft(leagueId, userId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!(await isSalaryCapLeague(leagueId))) return NextResponse.json({ error: 'Not a salary cap league' }, { status: 404 })
  const body = await req.json().catch(() => null)
  if (typeof body?.contractId !== 'string' || !body.contractId) return NextResponse.json({ error: 'Choose a contract' }, { status: 400 })
  const result = await applyRookieOption(leagueId, body.contractId, userId)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status ?? 400 })
  return NextResponse.json({ ok: true })
}
