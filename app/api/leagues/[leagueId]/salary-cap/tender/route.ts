/**
 * Restricted free agency (lib/salary-cap/TenderService.ts). POST { action, ... }:
 * `tender` { contractId } · `withdraw` { tenderId } · `offer` { tenderId, rosterId, salary, years } ·
 * `match` / `decline` { tenderId } · `cancel` { tenderId } (commissioner). The service checks who may act on which team.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAccessLeagueDraft } from '@/lib/live-draft-engine/auth'
import { isSalaryCapLeague } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { answerTenderOffer, cancelTenderOffer, offerOnTender, placeTender, withdrawTender, type TenderResult } from '@/lib/salary-cap/TenderService'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }) {
  const session = (await getServerSession(authOptions as any)) as { user?: { id?: string } } | null
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { leagueId } = await ctx.params
  if (!(await canAccessLeagueDraft(leagueId, userId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!(await isSalaryCapLeague(leagueId))) return NextResponse.json({ error: 'Not a salary cap league' }, { status: 404 })
  const body = await req.json().catch(() => null) as Record<string, unknown> | null

  const actions: Record<string, () => Promise<TenderResult>> = {
    tender: () => placeTender(leagueId, String(body?.contractId ?? ''), userId),
    withdraw: () => withdrawTender(leagueId, body?.tenderId, userId),
    offer: () => offerOnTender(leagueId, { tenderId: body?.tenderId, rosterId: body?.rosterId, salary: body?.salary, years: body?.years }, userId),
    match: () => answerTenderOffer(leagueId, body?.tenderId, true, userId),
    decline: () => answerTenderOffer(leagueId, body?.tenderId, false, userId),
    cancel: () => cancelTenderOffer(leagueId, body?.tenderId, userId),
  }
  const action = typeof body?.action === 'string' && Object.hasOwn(actions, body.action) ? actions[body.action] : null
  if (!action) return NextResponse.json({ error: 'Choose what to do' }, { status: 400 })

  const result = await action()
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status ?? 400 })
  if (result.notice) {
    // The change is saved; a failed alert must not report it as refused.
    const { notifyTender } = await import('@/lib/salary-cap/capNotifications')
    await notifyTender(leagueId, result.notice).catch(error => console.warn('[salary-cap tender] notification failed', error))
  }
  return NextResponse.json({ ok: true, outcome: result.notice?.kind ?? null })
}
